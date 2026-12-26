"""Automation workflows: trigger -> agent steps (sequential or parallel) -> approval checkpoints -> report.

A run is compiled into ordinary jobs (services/jobs.py), so it gets everything jobs already have: concurrency
limits, prerequisite results passed to the next step, retries, live status and recovery after a restart.
- A step runs after the previous step (its result is passed on), or in parallel with it (`parallel`).
- A checkpoint step starts *paused*: it waits until a person resumes it in Automation (that is the approval).
- If a step fails, the rest of the run is cancelled; one summary notification is sent when the run ends.
- The scheduler starts due runs every 30 s; a conditional update on next_run_at means several API replicas
  never start the same run twice.
"""
from __future__ import annotations

import asyncio
import logging
from datetime import UTC, datetime, timedelta

from sqlalchemy.orm import Session

from ..agents import AGENTS
from ..fleet.catalog import BY_ID as FLEET_AGENTS
from ..db import SessionLocal
from ..models import Job, Workflow, dumps, iso, loads, new_id
from .audit import record
from .notifications import notify

log = logging.getLogger("copilot.workflows")
MAX_STEPS = 8
MIN_INTERVAL_MINUTES = 15
TERMINAL = {"completed", "failed", "cancelled"}


class WorkflowError(ValueError):
    pass


def _aware(dt: datetime | None) -> datetime | None:
    return dt if dt is None or dt.tzinfo else dt.replace(tzinfo=UTC)


def next_run(wf: Workflow, now: datetime | None = None) -> datetime | None:
    """When the workflow should next start (UTC), or None for manual workflows."""
    now = now or datetime.now(UTC)
    if not wf.enabled or wf.trigger == "manual":
        return None
    if wf.trigger == "interval":
        return now + timedelta(minutes=max(MIN_INTERVAL_MINUTES, wf.interval_minutes))
    hour, minute = (int(x) for x in wf.daily_time.split(":"))
    offset = timedelta(minutes=wf.utc_offset_minutes)
    local_now = now + offset
    candidate = local_now.replace(hour=hour, minute=minute, second=0, microsecond=0)
    if candidate <= local_now:
        candidate += timedelta(days=1)
    return candidate - offset


def validate_steps(steps: list[dict]) -> list[dict]:
    if not steps:
        raise WorkflowError("Add at least one step.")
    if len(steps) > MAX_STEPS:
        raise WorkflowError(f"A workflow can have at most {MAX_STEPS} steps.")
    clean = []
    for i, s in enumerate(steps):
        agent = s.get("agent") or "auto"
        if agent != "auto" and agent not in AGENTS and agent not in FLEET_AGENTS:
            raise WorkflowError(f"Step {i + 1}: unknown agent '{agent}'.")
        prompt = str(s.get("prompt") or "").strip()
        if not prompt:
            raise WorkflowError(f"Step {i + 1}: write what the agent should do.")
        clean.append({"title": (str(s.get("title") or "").strip() or f"Step {i + 1}")[:120], "prompt": prompt[:6000],
                      "agent": agent, "checkpoint": bool(s.get("checkpoint")),
                      "parallel": bool(s.get("parallel")) and i > 0})
    return clean


def as_dict(wf: Workflow) -> dict:
    return {"id": wf.id, "name": wf.name, "description": wf.description, "trigger": wf.trigger,
            "interval_minutes": wf.interval_minutes, "daily_time": wf.daily_time,
            "utc_offset_minutes": wf.utc_offset_minutes, "steps": loads(wf.steps, []), "notify": wf.notify,
            "enabled": wf.enabled, "next_run_at": iso(wf.next_run_at), "last_run_at": iso(wf.last_run_at),
            "last_run_id": wf.last_run_id, "last_status": wf.last_status, "runs_count": wf.runs_count,
            "created_at": iso(wf.created_at), "updated_at": iso(wf.updated_at)}


def start_run(db: Session, wf: Workflow, reason: str = "manual") -> str:
    """Create the jobs for one run of `wf` and wake the job manager. Returns the run id."""
    from .jobs import manager  # local import: jobs imports this module for its finish hook

    steps = loads(wf.steps, [])
    if not steps:
        raise WorkflowError("This workflow has no steps.")
    run_id = new_id()
    jobs: list[Job] = []
    prev_deps: list[str] = []
    for i, step in enumerate(steps):
        deps = list(prev_deps) if step.get("parallel") else ([jobs[-1].id] if jobs else [])
        job = Job(id=new_id(), user_id=wf.user_id, title=f"{wf.name} · {step['title']}"[:200],
                  prompt=(f"[Automation workflow “{wf.name}”, step {i + 1} of {len(steps)}: {step['title']}]\n"
                          f"{step['prompt']}"),
                  agent=step.get("agent") or "auto", priority=4, depends_on=dumps(deps),
                  status="paused" if step.get("checkpoint") else "queued", workflow_id=wf.id, workflow_run=run_id)
        db.add(job)
        jobs.append(job)
        prev_deps = deps
    wf.last_run_at, wf.last_run_id, wf.last_status = datetime.now(UTC), run_id, "running"
    wf.runs_count += 1
    db.commit()
    for j in jobs:
        manager._publish(j)
    manager.wake()
    record(db, "workflow.run_started", f"workflow={wf.id}; run={run_id}; reason={reason}; steps={len(jobs)}",
           actor="automation", user_id=wf.user_id)
    # a checkpoint that is first in line needs the person right away
    for j in jobs:
        if j.status == "paused" and not loads(j.depends_on, []):
            notify(db, wf.user_id, "workflow.checkpoint", f"Approval needed: {j.title}",
                   "Resume this step in Automation to let the workflow continue.", link="jobs")
    return run_id


def on_job_finished(db: Session, job: Job) -> None:
    """Called by the job manager whenever a workflow step reaches a final state."""
    from .jobs import manager

    run_jobs = (db.query(Job).filter(Job.workflow_run == job.workflow_run).order_by(Job.created_at).all())
    if job.status in {"failed", "cancelled"}:
        for other in run_jobs:  # stop the rest of the run (paused checkpoints would otherwise wait forever)
            if other.status in {"queued", "paused"}:
                other.status, other.finished_at = "cancelled", datetime.now(UTC)
                other.error = f"Workflow stopped: step “{job.title}” {job.status}."
                manager._publish(other)
        db.commit()
    elif job.status == "completed":
        states = {j.id: j.status for j in run_jobs}
        for other in run_jobs:
            deps = loads(other.depends_on, [])
            if (other.status == "paused" and job.id in deps
                    and all(states.get(d) == "completed" for d in deps)):
                notify(db, job.user_id, "workflow.checkpoint", f"Approval needed: {other.title}",
                       f"The previous step finished:\n{job.result[:400]}\n\nResume this step in Automation to "
                       "continue, or cancel it.", link="jobs")
    if not all(j.status in TERMINAL for j in run_jobs):
        return
    wf = db.get(Workflow, job.workflow_id) if job.workflow_id else None
    status = "completed" if all(j.status == "completed" for j in run_jobs) else (
        "failed" if any(j.status == "failed" for j in run_jobs) else "cancelled")
    if wf is not None and wf.last_run_id == job.workflow_run:
        wf.last_status = status
        db.commit()
    if wf is None or not wf.notify:
        return
    final = run_jobs[-1]
    if status == "completed":
        notify(db, wf.user_id, "workflow.completed", f"Workflow report: {wf.name}", final.result[:1500], link="jobs")
    else:
        failed = next((j for j in run_jobs if j.status == "failed"), None)
        notify(db, wf.user_id, "workflow.failed", f"Workflow {status}: {wf.name}",
               (failed.error if failed else "A step was cancelled.")[:600], link="jobs")


def run_summaries(db: Session, wf: Workflow, limit: int = 10) -> list[dict]:
    jobs = (db.query(Job).filter(Job.workflow_id == wf.id).order_by(Job.created_at.desc()).limit(limit * MAX_STEPS)
            .all())
    runs: dict[str, list[Job]] = {}
    for j in jobs:
        runs.setdefault(j.workflow_run, []).append(j)
    out = []
    for run_id, steps in list(runs.items())[:limit]:
        steps.sort(key=lambda j: j.created_at)
        statuses = [s.status for s in steps]
        status = ("completed" if all(s == "completed" for s in statuses) else
                  "failed" if "failed" in statuses else
                  "cancelled" if all(s in TERMINAL for s in statuses) else
                  "waiting_approval" if "paused" in statuses and "running" not in statuses else "running")
        out.append({"run_id": run_id, "status": status, "started_at": iso(steps[0].created_at),
                    "finished_at": iso(max((s.finished_at for s in steps if s.finished_at), default=None))
                    if status in TERMINAL else None,
                    "steps": [{"job_id": s.id, "title": s.title.split(" · ", 1)[-1], "status": s.status,
                               "agent": s.agent, "result": s.result[:600], "error": s.error[:300],
                               "conversation_id": s.conversation_id} for s in steps]})
    return out


# ----------------------------------------------------------------- scheduler
def run_due(session_factory=SessionLocal, now: datetime | None = None) -> int:
    now = now or datetime.now(UTC)
    started = 0
    with session_factory() as db:
        due = (db.query(Workflow).filter(Workflow.enabled.is_(True), Workflow.trigger != "manual",
                                         Workflow.next_run_at.is_not(None), Workflow.next_run_at <= now)
               .limit(50).all())
        for wf in due:
            old = wf.next_run_at
            claimed = (db.query(Workflow).filter(Workflow.id == wf.id, Workflow.next_run_at == old)
                       .update({"next_run_at": next_run(wf, now)}, synchronize_session=False))
            db.commit()
            if claimed != 1:
                continue  # another replica took it
            db.refresh(wf)
            try:
                start_run(db, wf, reason="schedule")
                started += 1
            except Exception:  # noqa: BLE001 - one broken workflow must not stop the others
                log.exception("Scheduled workflow %s failed to start", wf.id)
    return started


class Scheduler:
    def __init__(self, interval: float = 30.0):
        self.interval = interval
        self._task: asyncio.Task | None = None

    async def start(self) -> None:
        self._task = asyncio.create_task(self._loop(), name="workflow-scheduler")

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
            await asyncio.gather(self._task, return_exceptions=True)

    async def _loop(self) -> None:
        from . import control

        while True:
            error = ""
            try:
                if not control.is_halted():
                    await asyncio.to_thread(run_due)
            except Exception as exc:  # noqa: BLE001
                error = str(exc)
                log.exception("Workflow scheduler error")
            control.beat("workflows", self.interval, error)
            await asyncio.sleep(self.interval)


scheduler = Scheduler()


# ----------------------------------------------------------------- templates
# Ready-to-run automations (no blanks to fill in). "Set up recommended automations" creates these in one click.
STARTER = [
    {"id": "daily-briefing", "name": "Daily briefing", "trigger": "daily", "daily_time": "08:30",
     "description": "Every morning: your open reminders, today's priorities and a short plan for the day.",
     "steps": [{"title": "Collect open tasks", "agent": "scheduling",
                "prompt": "List my open tasks and reminders with their due dates (use the current date)."},
               {"title": "Write the briefing", "agent": "scheduling",
                "prompt": "Write a short daily briefing: overdue items first, today's top 3 priorities, and a "
                          "time-blocked plan. Keep it under 200 words."}]},
    {"id": "tech-news", "name": "Morning AI & tech news", "trigger": "daily", "daily_time": "09:00",
     "description": "The five most important AI and technology stories of the last 24 hours, with sources.",
     "steps": [{"title": "Find today's stories", "agent": "research",
                "prompt": "Search the web for the most important AI and technology news from the last 24 hours. "
                          "Pick the five that matter most. For each: a one-line headline, two sentences on why it "
                          "matters, and the source URL you actually read. Never invent a story or a link."}]},
    {"id": "evening-wrap", "name": "Evening wrap-up", "trigger": "daily", "daily_time": "20:00",
     "description": "Every evening: what got done today, what is still open and the three things for tomorrow.",
     "steps": [{"title": "Review the day", "agent": "scheduling",
                "prompt": "Check the current date, list my tasks and write a short evening wrap-up: what was "
                          "completed today, what is overdue, and the three most important things for tomorrow. "
                          "Under 150 words. Do not create or complete any task."}]},
    {"id": "weekly-review", "name": "Weekly review", "trigger": "interval", "interval_minutes": 10080,
     "description": "Once a week: progress, overdue items and a simple plan for the week ahead.",
     "steps": [{"title": "Look back", "agent": "scheduling",
                "prompt": "Check the current date and list my tasks. Summarise the past week: what was finished, "
                          "what slipped and any pattern worth noticing."},
               {"title": "Plan the week", "agent": "scheduling",
                "prompt": "Write a plan for the coming week: the top five priorities in order, one per day, and "
                          "anything that should be dropped. Keep it practical and under 200 words."}]},
]
TEMPLATES = [
    {"id": "market-report", "name": "Weekly market research report", "trigger": "interval",
     "interval_minutes": 10080,
     "description": "Research, competitor analysis and a written report, every week.",
     "steps": [{"title": "Research the market", "agent": "research",
                "prompt": "Research the latest news and trends for [YOUR INDUSTRY] in [YOUR REGION] from the past "
                          "week. Cite sources with URLs."},
               {"title": "Analyse competitors", "agent": "business", "parallel": True,
                "prompt": "Summarise what [COMPETITOR 1] and [COMPETITOR 2] announced or changed recently, with "
                          "sources."},
               {"title": "Write the report", "agent": "content",
                "prompt": "Combine the research and competitor analysis into a one-page report: key changes, "
                          "opportunities, risks and three recommended actions."}]},
    {"id": "email-campaign", "name": "Email campaign with approval", "trigger": "manual",
     "description": "Plan a campaign, stop for your approval, then draft the emails (sending is always approved).",
     "steps": [{"title": "Plan the campaign", "agent": "content",
                "prompt": "Plan an email campaign for [PRODUCT / OFFER] aimed at [AUDIENCE]: goal, 3 subject lines, "
                          "key message and call to action."},
               {"title": "Approve the plan", "agent": "content", "checkpoint": True,
                "prompt": "Turn the approved plan into the final email copy (subject + body, under 180 words)."},
               {"title": "Save drafts", "agent": "email",
                "prompt": "Save the final email as a draft addressed to [RECIPIENT EMAIL]. Do not send it."}]},
    {"id": "support-followup", "name": "Customer support follow-up", "trigger": "manual",
     "description": "Answer common customer questions from your policies and create follow-up tasks.",
     "steps": [{"title": "Draft replies", "agent": "ecommerce",
                "prompt": "Using the store policies in my knowledge base, draft replies to these customer "
                          "questions: [PASTE QUESTIONS]. Mark anything the policies do not cover."},
               {"title": "Create follow-ups", "agent": "scheduling",
                "prompt": "Create a follow-up reminder for each question that needs a human answer."}]},
    {"id": "seo-monitor", "name": "Website SEO monitor", "trigger": "interval", "interval_minutes": 1440,
     "description": "Audit your website every day and report what to fix first.",
     "steps": [{"title": "Audit the page", "agent": "seo", "prompt": "Run an SEO audit of [https://your-site.com]."},
               {"title": "Prioritise fixes", "agent": "seo",
                "prompt": "From the audit, list the 5 most important fixes in priority order, each with the exact "
                          "change to make."}]},
    {"id": "lead-qualification", "name": "Lead qualification", "trigger": "manual",
     "description": "Score leads, draft personalised follow-ups and stop for your review before anything is sent.",
     "steps": [{"title": "Score the leads", "agent": "business",
                "prompt": "Qualify these leads (budget, need, timeline, fit) and rank them hot / warm / cold: "
                          "[PASTE LEADS, or use the CRM connected through MCP]."},
               {"title": "Review the ranking", "agent": "email", "checkpoint": True,
                "prompt": "Draft a short, personalised follow-up email for each hot lead and save them as drafts."}]},
]

# What each automation needs connected before it can do its job, by the tools its agents use.
NEEDS_BY_AGENT = {"research": ["web"], "business": ["web"], "seo": ["web"], "content": ["web"], "browser": ["web"],
                  "email": ["email"]}


def labelled(templates: list[dict]) -> list[dict]:
    """Templates with `ready` (no [BLANKS] to fill in), `needs` (model, web, email) and `starter`."""
    starter = {t["id"] for t in STARTER}
    out = []
    for t in templates:
        needs = ["model"]
        for step in t["steps"]:
            needs += [n for n in NEEDS_BY_AGENT.get(step.get("agent", ""), []) if n not in needs]
        ready = not any("[" in step["prompt"] for step in t["steps"])
        out.append({**t, "ready": ready, "needs": needs, "starter": t["id"] in starter})
    return out


def all_templates() -> list[dict]:
    return labelled(STARTER + TEMPLATES)
