"""Jiwa workflows: saved lists of steps that the Jiwa desktop app carries out on this PC, one after another.

A step is one of
- command: a sentence for Jiwa ("Notepad kholo"). The run waits until Jiwa reports how it ended, may try again, and
  then stops or goes on, as the step says;
- wait: a pause in seconds;
- approve: the run waits for Continue on the page.
Text may hold inputs such as {{topic}}, filled in when the workflow starts. A workflow starts by hand, every N minutes,
or at a time on chosen weekdays (this PC's clock).

Safety: the routes keep the desktop-agent gate (computer control on, this machine only, desktop.agents). Commands go
through Jiwa's own command pipe, so Jiwa's approvals and "you took over" pause still apply; a step that Jiwa paused or
only answered never counts as done. One workflow runs at a time, and Stop or the emergency stop ends it. A run that
is late by more than LATE (the PC was off) is skipped, so nothing starts by surprise hours later.

Autopilot's backend and the PC bridge are separate programs on one database, so runs are coordinated through their
rows (`beat`, `stop`, `answer`), not through memory. Only the backend runs the schedule.
"""
from __future__ import annotations

import asyncio
import logging
import re
import threading
import time
from datetime import UTC, datetime, timedelta

from sqlalchemy import update
from sqlalchemy.orm import Session

from . import desktop_agents as agents
from .db import SessionLocal
from .desktop_agents import AgentError
from .models import JiwaFlow, JiwaFlowRun, User, dumps, iso, loads, new_id, now_utc

log = logging.getLogger("copilot.jiwa_flows")
MAX_STEPS = 20
MAX_FLOWS = 50
KEEP_RUNS = 100
MIN_INTERVAL = 15  # minutes
LATE = timedelta(minutes=10)
STALE = 90  # seconds without a sign of life: the program that ran it is gone
POLL = 0.7
START_WAIT = 60  # Jiwa may need this long to open on a slow PC
BUSY_WAIT = 60  # a person may be using Jiwa when a workflow wants it
APPROVAL_WAIT = 15 * 60
INPUT = re.compile(r"\{\{\s*([a-z][a-z0-9_]{0,31})\s*\}\}")
ACTIVE = ("running", "waiting")


class _Stopped(Exception):
    """The run was stopped; the message says by what."""


# ---------------------------------------------------------------- definitions
def input_names(steps: list[dict]) -> list[str]:
    return list(dict.fromkeys(n for s in steps for n in INPUT.findall(s.get("text", ""))))


def _clean_inputs(values: dict, names: list[str]) -> dict[str, str]:
    return {n: " ".join(str(values.get(n) or "").split())[:500] for n in names}


def next_run(flow: JiwaFlow, now: datetime | None = None) -> datetime | None:
    """When the workflow starts next (UTC); None when it is manual or paused. Times are this PC's local time."""
    now = now or now_utc()
    if not flow.enabled or flow.trigger == "manual":
        return None
    if flow.trigger == "interval":
        return now + timedelta(minutes=max(MIN_INTERVAL, flow.interval_minutes))
    hour, minute = (int(x) for x in flow.daily_time.split(":"))
    days = loads(flow.weekdays, []) or list(range(7))
    local = now.astimezone().replace(tzinfo=None)  # wall clock; the zone is applied per day, so DST stays right
    for ahead in range(8):
        day = (local + timedelta(days=ahead)).replace(hour=hour, minute=minute, second=0, microsecond=0)
        if day > local and day.weekday() in days:
            return day.astimezone(UTC)
    return None


def as_dict(f: JiwaFlow) -> dict:
    steps = loads(f.steps, [])
    return {"id": f.id, "name": f.name, "steps": steps, "inputs": loads(f.inputs, {}),
            "input_names": input_names(steps), "trigger": f.trigger, "interval_minutes": f.interval_minutes,
            "daily_time": f.daily_time, "weekdays": loads(f.weekdays, []), "enabled": f.enabled,
            "next_run_at": iso(f.next_run_at), "last_run_at": iso(f.last_run_at), "last_status": f.last_status,
            "runs_count": f.runs_count}


def run_dict(r: JiwaFlowRun) -> dict:
    return {"id": r.id, "flow_id": r.flow_id, "name": r.name, "reason": r.reason, "status": r.status,
            "message": r.message, "steps": loads(r.log, []), "started_at": iso(r.started_at),
            "ended_at": iso(r.ended_at)}


def _own(db: Session, owner: str, flow_id: str) -> JiwaFlow:
    f = db.get(JiwaFlow, flow_id)
    if f is None or f.owner != owner:
        raise AgentError("That workflow no longer exists.", 404)
    return f


def _own_run(db: Session, owner: str, run_id: str) -> JiwaFlowRun:
    r = db.get(JiwaFlowRun, run_id)
    if r is None or r.owner != owner:
        raise AgentError("That run no longer exists.", 404)
    return r


def save(db: Session, owner: str, data: dict, flow_id: str = "") -> JiwaFlow:
    """Create or change a workflow. `data` was validated by the route (api/jiwa_flows.py)."""
    steps = data["steps"]
    names = input_names(steps)
    inputs = _clean_inputs(data["inputs"], names)
    missing = [n for n in names if not inputs[n]]
    if data["trigger"] != "manual" and missing:
        raise AgentError(f"A scheduled workflow runs without you, so give a value for: {', '.join(missing)}.", 422)
    if flow_id:
        f = _own(db, owner, flow_id)
    else:
        if db.query(JiwaFlow).filter(JiwaFlow.owner == owner).count() >= MAX_FLOWS:
            raise AgentError(f"You can keep up to {MAX_FLOWS} workflows. Delete one first.", 409)
        f = JiwaFlow(owner=owner)
        db.add(f)
    f.name, f.steps, f.inputs = data["name"], dumps(steps), dumps(inputs)
    f.trigger, f.interval_minutes, f.daily_time = data["trigger"], data["interval_minutes"], data["daily_time"]
    f.weekdays, f.enabled = dumps(sorted(set(data["weekdays"]))), data["enabled"]
    f.next_run_at = next_run(f)
    f.updated_at = now_utc()
    db.commit()
    return f


def delete(db: Session, owner: str, flow_id: str) -> None:
    f = _own(db, owner, flow_id)
    if any(r.flow_id == f.id for r in active_runs(db)):
        raise AgentError("This workflow is running. Stop it first.", 409)
    db.delete(f)  # its past runs stay in the history
    db.commit()


# ---------------------------------------------------------------- runs
def _count(db: Session, r: JiwaFlowRun) -> None:
    f = db.get(JiwaFlow, r.flow_id)
    if f:
        f.last_status = r.status


def active_runs(db: Session) -> list[JiwaFlowRun]:
    """Runs really in progress, oldest first. A run whose program died (restart, crash) is closed here."""
    out = []
    rows = db.query(JiwaFlowRun).filter(JiwaFlowRun.status.in_(ACTIVE)).order_by(JiwaFlowRun.started_at,
                                                                                 JiwaFlowRun.id)
    for r in rows.all():
        if time.time() - r.beat < STALE:
            out.append(r)
            continue
        steps = loads(r.log, [])
        for s in steps:
            s["state"] = {"running": "stopped", "waiting": "stopped", "pending": "skipped"}.get(s["state"], s["state"])
        r.status, r.message = "interrupted", "Autopilot restarted during this run."
        r.log, r.ended_at = dumps(steps), now_utc()
        _count(db, r)
        db.commit()
    return out


def overview(db: Session, owner: str) -> dict:
    active = [r for r in active_runs(db) if r.owner == owner]
    flows = db.query(JiwaFlow).filter(JiwaFlow.owner == owner).order_by(JiwaFlow.name).all()
    runs = db.query(JiwaFlowRun).filter(JiwaFlowRun.owner == owner).order_by(JiwaFlowRun.started_at.desc()).limit(20)
    return {"flows": [as_dict(f) for f in flows], "active": run_dict(active[0]) if active else None,
            "runs": [run_dict(r) for r in runs], "templates": TEMPLATES}


def _log_steps(steps: list[dict], values: dict) -> list[dict]:
    def fill(text: str) -> str:
        return INPUT.sub(lambda m: values.get(m.group(1), ""), text)

    return [{**s, "text": fill(s.get("text", "")), "state": "pending", "result": "", "tries": 0, "seconds": 0}
            for s in steps]


BUSY = "Jiwa is already running a workflow. Stop it or wait until it ends."


def start(db: Session, owner: str, flow_id: str, inputs: dict | None = None, reason: str = "manual") -> JiwaFlowRun:
    f = _own(db, owner, flow_id)
    steps = loads(f.steps, [])
    names = input_names(steps)
    values = {**loads(f.inputs, {}), **{k: v for k, v in _clean_inputs(inputs or {}, names).items() if v}}
    missing = [n for n in names if not values.get(n)]
    if missing:
        raise AgentError(f"Fill in: {', '.join(missing)}.", 422)
    if active_runs(db):
        raise AgentError(BUSY, 409)
    now = now_utc()
    r = JiwaFlowRun(id=new_id(), flow_id=f.id, owner=owner, name=f.name, reason=reason, status="running",
                    log=dumps(_log_steps(steps, values)), beat=time.time(), started_at=now)
    db.add(r)
    db.commit()
    if active_runs(db)[0].id != r.id:  # the bridge and the backend started one at the same moment: the later one yields
        db.delete(r)
        db.commit()
        raise AgentError(BUSY, 409)
    f.last_run_at, f.last_status, f.runs_count = now, "running", f.runs_count + 1
    db.commit()
    _prune(db, owner)
    threading.Thread(target=_drive, args=(r.id,), name=f"jiwa-flow-{r.id[:8]}", daemon=True).start()
    return r


def _prune(db: Session, owner: str) -> None:
    old = db.query(JiwaFlowRun).filter(JiwaFlowRun.owner == owner, JiwaFlowRun.status.not_in(ACTIVE)).order_by(
        JiwaFlowRun.started_at.desc()).offset(KEEP_RUNS).limit(500).all()
    for r in old:
        db.delete(r)
    if old:
        db.commit()


def stop(db: Session, owner: str, run_id: str) -> JiwaFlowRun:
    r = _own_run(db, owner, run_id)
    if r.status in ACTIVE:
        db.execute(update(JiwaFlowRun).where(JiwaFlowRun.id == r.id).values(stop=True))
        db.commit()
        agents._jiwa_talk("stop")  # let go of the screen now, not at the next check
        db.refresh(r)
    return r


def answer(db: Session, owner: str, run_id: str, yes: bool) -> JiwaFlowRun:
    r = _own_run(db, owner, run_id)
    if r.status != "waiting":
        raise AgentError("This run is not waiting for you.", 409)
    db.execute(update(JiwaFlowRun).where(JiwaFlowRun.id == r.id).values(answer="yes" if yes else "no"))
    db.commit()
    db.refresh(r)
    return r


# ---------------------------------------------------------------- the runner (one thread per run)
class _Run:
    def __init__(self, run_id: str):
        self.id = run_id
        with SessionLocal() as db:
            self.steps = loads(db.get(JiwaFlowRun, run_id).log, [])

    def write(self, **values) -> None:
        with SessionLocal() as db:
            db.execute(update(JiwaFlowRun).where(JiwaFlowRun.id == self.id).values(
                log=dumps(self.steps), beat=time.time(), **values))
            if values.get("status", ACTIVE[0]) not in ACTIVE:  # the ending and the workflow's last status, together
                _count(db, db.get(JiwaFlowRun, self.id))
            db.commit()

    def check(self) -> str:
        """Sign of life, and the reasons to stop. Returns the answer given to an approve step ('' when none)."""
        from .services import control

        with SessionLocal() as db:
            db.execute(update(JiwaFlowRun).where(JiwaFlowRun.id == self.id).values(beat=time.time()))
            db.commit()
            stop_asked, given = db.query(JiwaFlowRun.stop, JiwaFlowRun.answer).filter(JiwaFlowRun.id == self.id).one()
        if stop_asked:
            raise _Stopped("You stopped it.")
        if control.is_halted():
            raise _Stopped("The emergency stop is on.")
        return given

    def sleep(self, seconds: float) -> None:
        until = time.monotonic() + seconds
        while (left := until - time.monotonic()) > 0:
            self.check()
            time.sleep(min(POLL, left))


def _status() -> dict | None:
    """Jiwa's own report, asked a few times: its pipe can be busy for a moment."""
    for _ in range(3):
        s = agents._jiwa_talk("status")
        if s is not None:
            return s
        time.sleep(0.2)
    return None


def _ready(run: _Run) -> None:
    """Wait until Jiwa is open and free. Raises AgentError when it is not in time, or too old to report back."""
    s = _status()
    if s is None:
        agents._jiwa_launch("--login")  # in the tray, without covering what is on screen
        until = time.monotonic() + START_WAIT
        while (s := _status()) is None:
            if time.monotonic() > until:
                raise AgentError("Jiwa did not open in time.")
            run.sleep(1)
    until = time.monotonic() + BUSY_WAIT
    while True:
        if s is None:
            raise AgentError("Jiwa was closed.")
        if "task" not in s:
            raise AgentError("This Jiwa is an older copy that cannot report back. Close Jiwa and open it again.")
        if not s["busy"] and not s["review"]:
            return
        if time.monotonic() > until:
            raise AgentError("Jiwa was busy with something else.")
        run.sleep(1)
        s = _status()


def _command(run: _Run, step: dict) -> tuple[str, str]:
    """One command, from sending it to Jiwa's report: (done | answered | failed | stopped, what Jiwa said)."""
    try:
        _ready(run)
    except AgentError as exc:
        return "failed", str(exc)
    sent = agents._jiwa_talk("do", step["text"])
    if not sent or not sent.get("ok"):
        return "failed", "Jiwa did not take the command."
    left, asked, last = float(step["timeout"]), 0.0, time.monotonic()
    while True:
        run.sleep(POLL)
        s = _status()
        if s is None:
            return "failed", "Jiwa was closed."
        task = s["task"]
        if task["id"] != sent.get("id"):
            return "stopped", "Jiwa was given another command."
        if task["state"] not in ("queued", "running"):
            return task["state"], task["text"]
        # Time spent on Jiwa's own question to the user does not count against the step, within reason.
        now = time.monotonic()
        note = "Jiwa is asking for your approval in its bar." if s["review"] else ""
        if s["review"]:
            asked += now - last
        else:
            left -= now - last
        last = now
        if note != step["result"]:
            step["result"] = note
            run.write()
        if left <= 0 or asked > APPROVAL_WAIT:
            agents._jiwa_talk("stop")
            if left <= 0:
                return "failed", f"Not finished after {step['timeout']} seconds, so it was stopped."
            return "failed", "Nobody answered Jiwa's question."


def _approve(run: _Run, step: dict) -> str:
    step["state"] = "waiting"
    run.write(status="waiting", answer="")
    until = time.monotonic() + APPROVAL_WAIT
    while not (given := run.check()):
        if time.monotonic() > until:
            raise _Stopped("Nobody approved it within 15 minutes.")
        time.sleep(POLL)
    if given == "no":
        raise _Stopped("You chose not to continue.")
    run.write(status="running", answer="")
    return "You approved it."


def _step(run: _Run, step: dict) -> bool:
    """Carry out one step; True when the run may go on."""
    began = time.monotonic()
    step["state"] = "running"
    run.write()
    state, text = "done", ""
    try:
        if step["kind"] == "wait":
            run.sleep(step["seconds_to_wait"])
        elif step["kind"] == "approve":
            text = _approve(run, step)
        else:
            for attempt in range(step["retries"] + 1):
                step["tries"], step["result"] = attempt + 1, ""
                run.write()
                state, text = _command(run, step)
                if state in ("done", "stopped"):
                    break
                if attempt < step["retries"]:
                    run.sleep(2)
            if state == "answered":
                state, text = "failed", f"Jiwa answered without doing it: {text}" if text else "Jiwa did nothing."
    finally:
        step["seconds"] = round(time.monotonic() - began, 1)
    step["state"], step["result"] = state, text
    run.write()
    if state == "stopped":  # the person took over, or pressed Stop in Jiwa: never carry on by itself
        raise _Stopped(text or "Jiwa was stopped.")
    return state == "done" or step["on_fail"] == "continue"


def _drive(run_id: str) -> None:
    run = None
    status, message = "failed", "Something went wrong."
    try:
        run = _Run(run_id)
        for i, step in enumerate(run.steps):
            run.check()
            if not _step(run, step):
                message = f"Step {i + 1} did not work: {step['result']}"
                break
        else:
            bad = sum(s["state"] == "failed" for s in run.steps)
            status = "done"
            message = f"Finished, but {bad} step{'s' if bad > 1 else ''} did not work." if bad else "All steps finished."
    except _Stopped as exc:
        status, message = "stopped", str(exc)
        agents._jiwa_talk("stop")
    except AgentError as exc:
        message = str(exc)
    except Exception:  # noqa: BLE001 - the run must always get an ending
        log.exception("Jiwa workflow run %s failed", run_id)
    if run is None:
        return
    for s in run.steps:
        if s["state"] == "pending":
            s["state"] = "skipped"
        elif s["state"] in ("running", "waiting"):
            s["state"] = "stopped" if status == "stopped" else "failed"
    try:
        run.write(status=status, message=message[:500], ended_at=now_utc())
        _finished(run_id)
    except Exception:  # noqa: BLE001
        log.exception("Jiwa workflow run %s could not be saved", run_id)


def _finished(run_id: str) -> None:
    """Log the run and tell its owner how a scheduled run went (you see a manual one on the page)."""
    from .services.audit import record
    from .services.notifications import notify

    with SessionLocal() as db:
        r = db.get(JiwaFlowRun, run_id)
        record(db, "desktop.jiwa.flow", f"{r.name}: {r.status}. {r.message}", r.owner)
        if r.reason != "manual":
            user = db.query(User).filter(User.email == r.owner).first()
            notify(db, user.id if user else None, "job.completed" if r.status == "done" else "job.failed",
                   f"Jiwa workflow “{r.name}”: {r.status}", r.message, "jiwa")


# ---------------------------------------------------------------- schedule
def _may_run(db: Session, owner: str) -> bool:
    """A local account must still hold the permission. An owner without one here came through the PC bridge, which
    checked them with the online server when they saved the workflow."""
    from .security.rbac import has

    user = db.query(User).filter(User.email == owner).first()
    return user is None or (user.is_active and has(user, "desktop.agents"))


def run_due(now: datetime | None = None) -> int:
    """Start the workflows whose time has come. Returns how many started."""
    from .jarvis import computer

    if not computer.access("127.0.0.1")["enabled"]:
        return 0
    now, started = now or now_utc(), 0
    with SessionLocal() as db:
        due = db.query(JiwaFlow).filter(JiwaFlow.enabled.is_(True), JiwaFlow.next_run_at.is_not(None),
                                        JiwaFlow.next_run_at <= now).order_by(JiwaFlow.next_run_at).all()
        for f in due:
            planned = f.next_run_at if f.next_run_at.tzinfo else f.next_run_at.replace(tzinfo=UTC)
            f.next_run_at = next_run(f, now)
            db.commit()
            problem = ""
            if now - planned > LATE:
                problem = "This PC or Autopilot was off at the planned time."
            elif not _may_run(db, f.owner):
                problem = "The account may no longer run desktop agents."
            else:
                try:
                    start(db, f.owner, f.id, reason="schedule")
                    started += 1
                except AgentError as exc:
                    problem = str(exc)
            if problem:
                at = now_utc()
                db.add(JiwaFlowRun(flow_id=f.id, owner=f.owner, name=f.name, reason="schedule", status="skipped",
                                   message=problem, log="[]", started_at=at, ended_at=at))
                f.last_status = "skipped"
                db.commit()
    return started


class Scheduler:
    def __init__(self, interval: float = 20.0):
        self.interval = interval
        self._task: asyncio.Task | None = None

    async def start(self) -> None:
        self._task = asyncio.create_task(self._loop(), name="jiwa-flow-scheduler")

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
            await asyncio.gather(self._task, return_exceptions=True)

    async def _loop(self) -> None:
        from .services import control

        while True:
            try:
                if not control.is_halted():
                    await asyncio.to_thread(run_due)
            except Exception:  # noqa: BLE001
                log.exception("Jiwa workflow schedule error")
            await asyncio.sleep(self.interval)


scheduler = Scheduler()


# ---------------------------------------------------------------- ready-made examples (Jiwa's local phrases)
def _say(text: str, **over) -> dict:
    return {"kind": "command", "text": text, "seconds_to_wait": 5, "timeout": 90, "retries": 0, "on_fail": "stop",
            **over}


def _template(tid: str, name: str, description: str, steps: list[dict], **over) -> dict:
    return {"id": tid, "name": name, "description": description, "steps": steps, "inputs": {}, "trigger": "manual",
            "interval_minutes": 60, "daily_time": "09:00", "weekdays": [], "enabled": True, **over}


TEMPLATES = [
    _template("workday", "Start my work day", "Opens Chrome, then Notepad for today's plan, on weekdays at 9:30.",
              [_say("Chrome kholo", on_fail="continue"), _say("", kind="wait", seconds_to_wait=3),
               _say("Notepad kholo", retries=1)],
              trigger="daily", daily_time="09:30", weekdays=[0, 1, 2, 3, 4]),
    _template("note", "Quick note", "Opens Notepad and types the note you give when you start it.",
              [_say("Notepad kholo", retries=1), _say("", kind="wait", seconds_to_wait=3), _say("likho {{note}}")]),
    _template("music", "Play study music", "Searches YouTube for the music you name.",
              [_say("YouTube par {{music}} search karo")], inputs={"music": "lofi study music"}),
    _template("research", "Research a topic",
              "Searches Google, waits for your OK, then searches YouTube for the same topic.",
              [_say("Google par {{topic}} search karo"),
               _say("Read the results, then continue to the videos", kind="approve"),
               _say("YouTube par {{topic}} search karo")]),
]
