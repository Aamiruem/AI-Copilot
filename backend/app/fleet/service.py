"""Multi-Agent Control Center service: roster, permissions, live status, lifecycle, metrics and approvals.

Truthfulness rules this module follows:
- An agent is "working" only while it is executing a step or a task right now; "waiting" only when it has queued
  work; "awaiting approval" only when one of its tool calls is waiting for a person. Nothing is simulated.
- Permissions are enforced at the moment a tool is called (Roster.gate), not only shown in the UI.
- Locked tools (those that always require human approval) can never be pre-approved.
"""
from __future__ import annotations

import logging
from collections import Counter
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import case, func, or_
from sqlalchemy.orm import Session

from ..agents.orchestrator import ACTIVE_STEPS, ACTIVE_WORK, Roster
from ..agents.registry import AgentSpec
from ..models import (AgentMessage, Approval, AuditEvent, FleetAgentState, FleetPermission, Job, Run, iso, loads,
                      now_utc)
from ..security.policy import READ, needs_approval
from ..services import mailer
from ..services.audit import record
from ..tools import REGISTRY
from .catalog import AGENTS, BY_ID, CATEGORIES, CATEGORY_OF, GROUPS, LEAD, PREFIX, REVIEWER, consequence

log = logging.getLogger("copilot.fleet")

STATES = ("active", "paused", "stopped")
LEVELS = ("standard", "restricted", "read_only")
ACCESS = ("grant", "approval", "deny", "preapproved")
PAUSED_MARK = "Waiting: the agent is paused."
STOPPED_MARK = "Cancelled: the agent was stopped by an operator."


class FleetError(ValueError):
    pass


def _aware(dt: datetime | None) -> datetime | None:
    if dt is not None and dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt


# ------------------------------------------------------------------ state + permissions
def states(db: Session) -> dict[str, FleetAgentState]:
    rows = {r.agent_id: r for r in db.query(FleetAgentState).all()}
    return {a.id: rows.get(a.id) or FleetAgentState(agent_id=a.id, state="active", level="standard", model="",
                                                     note="", updated_by="", cleared_at=None)
            for a in AGENTS}


def state_row(db: Session, agent_id: str) -> FleetAgentState:
    row = db.get(FleetAgentState, agent_id)
    if row is None:
        row = FleetAgentState(agent_id=agent_id, state="active", level="standard", model="", note="", updated_by="")
        db.add(row)
        db.flush()
    return row


def is_live(p: FleetPermission, now: datetime | None = None) -> bool:
    now = now or now_utc()
    exp = _aware(p.expires_at)
    return p.revoked_at is None and (exp is None or exp > now)


def live_overrides(db: Session, agent_id: str | None = None) -> list[FleetPermission]:
    q = db.query(FleetPermission).filter(FleetPermission.revoked_at.is_(None))
    if agent_id:
        q = q.filter(FleetPermission.agent_id == agent_id)
    now = now_utc()
    return [p for p in q.order_by(FleetPermission.created_at).all() if is_live(p, now)]


def locked(tool_name: str) -> bool:
    tool = REGISTRY.get(tool_name)
    return bool(tool and needs_approval(tool))


def effective_tools(agent_id: str, level: str, overrides: list[FleetPermission]) -> dict[str, dict]:
    """tool -> {source, access, expires_at, locked, risk} for one agent, after role, level and overrides."""
    a = BY_ID[agent_id]
    out: dict[str, dict] = {t: {"source": "role", "expires_at": None} for t in a.tools if t in REGISTRY}
    approval: dict[str, str | None] = {}
    preapproved: dict[str, str | None] = {}
    for p in overrides:
        if p.agent_id != agent_id or p.tool not in REGISTRY:
            continue
        if p.access == "grant":
            out[p.tool] = {"source": "temporary grant", "expires_at": iso(p.expires_at)}
        elif p.access == "deny":
            out.pop(p.tool, None)
        elif p.access == "approval":
            approval[p.tool] = iso(p.expires_at)
        elif p.access == "preapproved":
            preapproved[p.tool] = iso(p.expires_at)
    result = {}
    for name, info in out.items():
        tool = REGISTRY[name]
        if level == "read_only" and tool.risk != READ:
            continue
        is_locked = needs_approval(tool)
        if is_locked:
            access = "locked"
        elif name in approval or (level == "restricted" and tool.risk != READ):
            access = "preapproved" if name in preapproved else "approval"
        else:
            access = "allowed"
        result[name] = {**info, "access": access, "locked": is_locked, "risk": tool.risk,
                        "approval_until": approval.get(name), "preapproved_until": preapproved.get(name)}
    return result


def build_roster(db: Session) -> Roster:
    """The fleet as the orchestrator sees it for one run: effective tools, enabled agents, models and the gate."""
    st = states(db)
    overrides = live_overrides(db)
    eff = {a.id: effective_tools(a.id, st[a.id].level, overrides) for a in AGENTS}
    specs = {a.id: AgentSpec(a.id, a.name, a.summary, a.prompt, tuple(eff[a.id]), a.keywords, "available")
             for a in AGENTS}
    expiry = {(p.agent_id, p.tool, p.access): _aware(p.expires_at) for p in overrides}

    def still(agent_id: str, tool: str, access: str) -> bool:
        exp = expiry.get((agent_id, tool, access))
        return (agent_id, tool, access) in expiry and (exp is None or exp > now_utc())

    def gate(agent: AgentSpec, tool: Any, args: dict) -> str:
        info = eff.get(agent.id, {}).get(tool.name)
        if info is None or (info["source"] == "temporary grant" and not still(agent.id, tool.name, "grant")):
            return "deny"
        if needs_approval(tool, args):  # locked tools always wait for a person
            return "approve"
        if info["access"] in ("approval", "preapproved"):
            return "allow" if still(agent.id, tool.name, "preapproved") else "approve"
        return "allow"

    return Roster(agents=specs, enabled={k for k, s in st.items() if s.state == "active"}, lead=LEAD,
                  reviewer=REVIEWER, default=LEAD, models={k: s.model for k, s in st.items() if s.model}, gate=gate,
                  planner_exclude={LEAD, REVIEWER}, always_review=True)


def blocked_agents(db: Session) -> set[str]:
    """Agents that must not start new tasks (paused or stopped)."""
    return {r.agent_id for r in db.query(FleetAgentState).filter(FleetAgentState.state != "active").all()}


# ------------------------------------------------------------------ live status
def _fleet_jobs(db: Session, user_id: str):
    return db.query(Job).filter(Job.user_id == user_id, Job.agent.like(f"{PREFIX}%"))


def statuses(db: Session, user_id: str) -> dict[str, dict]:
    st = states(db)
    open_jobs = _fleet_jobs(db, user_id).filter(Job.status.in_(("queued", "paused", "running"))).all()
    pending = (db.query(Approval.agent, func.count()).filter(Approval.user_id == user_id, Approval.status == "pending",
                                                              Approval.agent.like(f"{PREFIX}%"))
               .group_by(Approval.agent).all())
    pending_by = dict(pending)
    since = now_utc() - timedelta(hours=24)
    recent = (_fleet_jobs(db, user_id).filter(Job.status.in_(("completed", "failed")), Job.finished_at >= since)
              .order_by(Job.finished_at.desc()).all())
    last_finished: dict[str, Job] = {}
    for j in recent:
        last_finished.setdefault(j.agent, j)
    out = {}
    for a in AGENTS:
        s = st[a.id]
        mine = [j for j in open_jobs if j.agent == a.id]
        running = [j for j in mine if j.status == "running"]
        queued = [j for j in mine if j.status in ("queued", "paused")]
        steps = ACTIVE_STEPS.get((user_id, a.id), 0)
        last = last_finished.get(a.id)
        failed = bool(last and last.status == "failed" and (
            s.cleared_at is None or _aware(last.finished_at) > _aware(s.cleared_at)))
        if s.state == "stopped":
            status = "stopped"
        elif running or steps:
            status = "working"
        elif pending_by.get(a.id):
            status = "awaiting_approval"
        elif s.state == "paused":
            status = "paused"
        elif queued:
            status = "waiting"
        elif failed:
            status = "failed"
        else:
            status = "idle"
        current = (running[0].title if running else ACTIVE_WORK.get((user_id, a.id))
                   or (f"Queued: {queued[0].title}" if queued else ""))
        out[a.id] = {"status": status, "state": s.state, "running": len(running) + steps, "queued": len(queued),
                     "pending_approvals": pending_by.get(a.id, 0), "current_task": current or "",
                     "last_error": last.error[:300] if failed and last else ""}
    return out


def activity(db: Session, user_id: str) -> dict[str, dict]:
    """Per agent: how much it has done and when it last did something (this user's work)."""
    msgs = (db.query(AgentMessage.source, func.count(), func.max(AgentMessage.created_at))
            .filter(AgentMessage.user_id == user_id, AgentMessage.source.like(f"{PREFIX}%"),
                    AgentMessage.type.in_(("result", "review", "synthesis")))
            .group_by(AgentMessage.source).all())
    tools = (db.query(AuditEvent.actor, func.count(), func.max(AuditEvent.created_at))
             .filter(AuditEvent.user_id == user_id, AuditEvent.event == "tool.executed",
                     AuditEvent.actor.like(f"{PREFIX}%")).group_by(AuditEvent.actor).all())
    jobs = (db.query(Job.agent, func.count(), func.max(Job.finished_at))
            .filter(Job.user_id == user_id, Job.agent.like(f"{PREFIX}%"), Job.status.in_(("completed", "failed")))
            .group_by(Job.agent).all())
    out: dict[str, dict] = {a.id: {"steps": 0, "tool_calls": 0, "tasks": 0, "last": None} for a in AGENTS}

    def bump(agent: str, key: str, n: int, at: datetime | None) -> None:
        if agent in out:
            out[agent][key] += n
            at = _aware(at)
            if at and (out[agent]["last"] is None or at > out[agent]["last"]):
                out[agent]["last"] = at

    for agent, n, at in msgs:
        bump(agent, "steps", n, at)
    for agent, n, at in tools:
        bump(agent, "tool_calls", n, at)
    for agent, n, at in jobs:
        bump(agent, "tasks", n, at)
    for v in out.values():
        v["count"] = v["steps"] + v["tool_calls"] + v["tasks"]
        v["last"] = iso(v["last"])
    return out


def card(a, st: FleetAgentState, live: dict, act: dict, eff: dict, overrides: list[FleetPermission]) -> dict:
    mine = [p for p in overrides if p.agent_id == a.id]
    gated = sum(1 for t in eff.values() if t["access"] in ("approval", "locked"))
    return {
        "number": a.number, "id": a.id, "name": a.name, "icon": a.icon, "group": a.group, "summary": a.summary,
        "responsibilities": list(a.responsibilities), "model_kind": a.model_kind, "model": st.model or "",
        "level": st.level, "note": st.note, "guardrail": a.guardrail, **live,
        "tools": [{"name": k, **v} for k, v in eff.items()],
        "permission": {"level": st.level, "tools": len(eff), "gated": gated, "overrides": len(mine),
                       "indicator": "read-only" if st.level == "read_only" else (
                           "restricted" if st.level == "restricted" or gated else "standard")},
        "activity_count": act["count"], "activity": act, "last_activity": act["last"],
    }


def overview(db: Session, user_id: str) -> dict:
    from ..llm import get_provider
    from ..services import control

    st = states(db)
    live = statuses(db, user_id)
    act = activity(db, user_id)
    overrides = live_overrides(db)
    cards = [card(a, st[a.id], live[a.id], act[a.id], effective_tools(a.id, st[a.id].level, overrides), overrides)
             for a in AGENTS]
    count = {k: sum(1 for c in cards if c["status"] == k) for k in
             ("working", "idle", "waiting", "awaiting_approval", "failed", "paused", "stopped")}
    jobs = _fleet_jobs(db, user_id)
    provider = get_provider()
    pending = (db.query(func.count()).select_from(Approval)
               .filter(Approval.user_id == user_id, Approval.status == "pending",
                       Approval.agent.like(f"{PREFIX}%")).scalar() or 0)
    return {
        "agents": cards,
        "groups": [{"id": gid, "label": label, "description": desc, "agents": [c["id"] for c in cards
                                                                               if c["group"] == gid]}
                   for gid, (label, desc) in GROUPS.items()],
        "kpis": {"total": len(cards), "active": sum(1 for c in cards if c["state"] == "active"),
                 "idle": count["idle"], "busy": count["working"], "waiting": count["waiting"],
                 "awaiting_approval": count["awaiting_approval"], "failed": count["failed"],
                 "paused": count["paused"], "stopped": count["stopped"],
                 "running_tasks": jobs.filter(Job.status == "running").count(),
                 "queued_tasks": jobs.filter(Job.status.in_(("queued", "paused"))).count(),
                 "completed_tasks": jobs.filter(Job.status == "completed").count(),
                 "failed_tasks": jobs.filter(Job.status == "failed").count()},
        "pending_approvals": pending,
        "system": {"halted": control.is_halted(), "llm": {"available": provider.available, "provider": provider.name,
                                                          "model": provider.model}},
        "checked_at": iso(now_utc()),
    }


# ------------------------------------------------------------------ agent detail
def agent_metrics(db: Session, user_id: str, agent_id: str) -> dict:
    jobs = _fleet_jobs(db, user_id).filter(Job.agent == agent_id)
    by_status = dict(jobs.with_entities(Job.status, func.count()).group_by(Job.status).all())
    done = jobs.filter(Job.status == "completed", Job.started_at.isnot(None), Job.finished_at.isnot(None)).all()
    durations = [(_aware(j.finished_at) - _aware(j.started_at)).total_seconds() for j in done]
    results = (db.query(AgentMessage).filter(AgentMessage.user_id == user_id, AgentMessage.source == agent_id,
                                             AgentMessage.type == "result")
               .order_by(AgentMessage.created_at.desc()).limit(500).all())
    ms = [loads(m.payload, {}).get("ms", 0) for m in results]
    tokens = sum(sum((loads(m.payload, {}).get("tokens") or {}).values()) for m in results)
    tools_q = db.query(AuditEvent).filter(AuditEvent.user_id == user_id, AuditEvent.actor == agent_id)
    executed = tools_q.filter(AuditEvent.event == "tool.executed").count()
    denied = tools_q.filter(AuditEvent.event == "tool.denied").count()
    approvals = dict(db.query(Approval.status, func.count()).filter(Approval.user_id == user_id,
                                                                     Approval.agent == agent_id)
                     .group_by(Approval.status).all())
    completed, failed = by_status.get("completed", 0), by_status.get("failed", 0)
    finished = completed + failed
    return {"tasks": by_status, "tasks_finished": finished,
            "success_rate": round(completed / finished * 100, 1) if finished else None,
            "avg_task_seconds": round(sum(durations) / len(durations), 1) if durations else None,
            "steps": len(results), "avg_step_ms": round(sum(ms) / len(ms)) if ms else None, "tokens": tokens,
            "tool_calls": executed, "tool_denied": denied, "approvals": approvals}


def agent_logs(db: Session, user_id: str, agent_id: str | None = None, q: str = "", limit: int = 100) -> list[dict]:
    query = db.query(AuditEvent).filter(or_(AuditEvent.user_id == user_id, AuditEvent.event.like("fleet.%")))
    if agent_id:
        query = query.filter(or_(AuditEvent.actor == agent_id, AuditEvent.detail.contains(f"agent={agent_id};")))
    else:
        query = query.filter(or_(AuditEvent.actor.like(f"{PREFIX}%"), AuditEvent.event.like("fleet.%"),
                                 AuditEvent.detail.contains(f"agent={PREFIX}")))
    if q:
        like = f"%{q[:80]}%"
        query = query.filter(or_(AuditEvent.event.ilike(like), AuditEvent.detail.ilike(like),
                                 AuditEvent.actor.ilike(like)))
    rows = query.order_by(AuditEvent.created_at.desc()).limit(max(1, min(limit, 500))).all()
    return [{"id": r.id, "event": r.event, "actor": r.actor, "detail": r.detail, "created_at": iso(r.created_at),
             "level": "error" if any(k in r.event for k in ("failed", "denied", "error")) else (
                 "warning" if any(k in r.event for k in ("approval", "paused", "stopped", "revoked")) else "info")}
            for r in rows]


def messages(db: Session, user_id: str, agent_id: str | None = None, run_id: str | None = None,
             limit: int = 150) -> list[dict]:
    q = db.query(AgentMessage).filter(AgentMessage.user_id == user_id)
    if agent_id:
        q = q.filter(or_(AgentMessage.source == agent_id, AgentMessage.target == agent_id))
    else:
        q = q.filter(or_(AgentMessage.source.like(f"{PREFIX}%"), AgentMessage.target.like(f"{PREFIX}%")))
    if run_id:
        q = q.filter(AgentMessage.run_id == run_id)
    rows = q.order_by(AgentMessage.created_at.desc()).limit(max(1, min(limit, 500))).all()
    return [{"id": m.id, "run_id": m.run_id, "task_id": m.task_id, "source": m.source, "target": m.target,
             "type": m.type, "status": m.status, "content": m.content[:1500], "payload": loads(m.payload, {}),
             "created_at": iso(m.created_at)} for m in rows]


# ------------------------------------------------------------------ tasks
def task_dict(j: Job, run: Run | None = None) -> dict:
    return {"id": j.id, "title": j.title, "prompt": j.prompt[:2000], "agent": j.agent, "priority": j.priority,
            "status": j.status, "attempts": j.attempts, "max_attempts": j.max_attempts,
            "depends_on": loads(j.depends_on, []), "result": j.result[:6000], "error": j.error[:1000],
            "run_id": j.run_id, "conversation_id": j.conversation_id, "created_at": iso(j.created_at),
            "started_at": iso(j.started_at), "finished_at": iso(j.finished_at),
            "plan": loads(run.plan, []) if run else [], "run_status": run.status if run else None,
            "run_agents": [a for a in (run.agents.split(",") if run and run.agents else []) if a],
            "duration_ms": run.duration_ms if run else None}


def submit(db: Session, user_id: str, *, agent_id: str, prompt: str, title: str = "", priority: int = 5,
           depends_on: list[str] | None = None) -> Job:
    from ..services import control
    from ..services.jobs import manager

    if agent_id not in BY_ID:
        raise FleetError("Unknown agent.")
    state = states(db)[agent_id].state
    if state == "stopped":
        raise FleetError(f"{BY_ID[agent_id].name} is stopped. Start it before assigning work.")
    control.check_job_limits(db, user_id)
    clean_title = (title.strip() or " ".join(prompt.split())[:80] or "Task")[:200]
    job = manager.submit(db, user_id, title=clean_title, prompt=prompt.strip(), agent=agent_id, priority=priority,
                         depends_on=depends_on or [])
    if state == "paused":
        job.status, job.error = "paused", PAUSED_MARK
        db.commit()
        manager._publish(job)  # noqa: SLF001 - same module family; keeps the live queue in sync
    record(db, "agent_task.assigned", f"agent={agent_id}; task={job.id}; priority={priority}", actor="user",
           user_id=user_id)
    return job


# ------------------------------------------------------------------ lifecycle
def lifecycle(db: Session, agent_id: str, action: str, actor: str) -> dict:
    from ..services.jobs import manager

    if agent_id not in BY_ID:
        raise FleetError("Unknown agent.")
    row = state_row(db, agent_id)
    q = db.query(Job).filter(Job.agent == agent_id)
    affected = 0
    if action in ("start", "resume"):
        row.state = "active"
        for j in q.filter(Job.status == "paused", Job.error == PAUSED_MARK).all():
            j.status, j.error = "queued", ""
            affected += 1
    elif action == "pause":
        if row.state == "stopped":
            raise FleetError("A stopped agent cannot be paused; start it first.")
        row.state = "paused"
        for j in q.filter(Job.status == "queued").all():
            j.status, j.error = "paused", PAUSED_MARK
            affected += 1
    elif action in ("stop", "restart"):
        row.state = "stopped" if action == "stop" else "active"
        db.commit()
        for j in q.filter(Job.status == "running").all():
            try:
                manager.cancel(db, j)  # the running task is cancelled cleanly and recorded as cancelled
                affected += 1
            except ValueError:
                pass
        if action == "stop":
            for j in q.filter(Job.status.in_(("queued", "paused"))).all():
                j.status, j.error, j.finished_at = "cancelled", STOPPED_MARK, datetime.now(UTC)
                affected += 1
        else:
            row.cleared_at = now_utc()  # a restart clears the failed state
    else:
        raise FleetError("Unknown action.")
    row.updated_by, row.updated_at = actor, now_utc()
    db.commit()
    for j in q.filter(Job.status.in_(("queued", "paused", "cancelled"))).order_by(Job.created_at.desc()).limit(50):
        manager._publish(j)  # noqa: SLF001
    manager.wake()
    record(db, f"fleet.agent.{action}", f"agent={agent_id}; tasks_affected={affected}", actor=actor)
    return {"agent": agent_id, "state": row.state, "tasks_affected": affected}


def configure(db: Session, agent_id: str, data: dict, actor: str, allowed_models: set[str]) -> FleetAgentState:
    if agent_id not in BY_ID:
        raise FleetError("Unknown agent.")
    row = state_row(db, agent_id)
    changes = []
    if data.get("model") is not None:
        model = str(data["model"]).strip()
        if model and model not in allowed_models:
            raise FleetError("That model is not configured on this server.")
        row.model = model
        changes.append(f"model={model or 'default'}")
    if data.get("level") is not None:
        if data["level"] not in LEVELS:
            raise FleetError("Unknown permission level.")
        row.level = data["level"]
        changes.append(f"level={row.level}")
    if data.get("note") is not None:
        row.note = str(data["note"])[:300]
        changes.append("note")
    row.updated_by, row.updated_at = actor, now_utc()
    db.commit()
    record(db, "fleet.agent.configured", f"agent={agent_id}; {', '.join(changes) or 'no change'}", actor=actor)
    return row


# ------------------------------------------------------------------ permissions
def permission_dict(p: FleetPermission) -> dict:
    return {"id": p.id, "agent_id": p.agent_id, "tool": p.tool, "access": p.access, "reason": p.reason,
            "granted_by": p.granted_by, "expires_at": iso(p.expires_at), "revoked_at": iso(p.revoked_at),
            "revoked_by": p.revoked_by, "created_at": iso(p.created_at), "live": is_live(p)}


def grant(db: Session, *, agent_id: str, tool: str, access: str, hours: float | None, reason: str,
          actor: str) -> FleetPermission:
    if agent_id not in BY_ID:
        raise FleetError("Unknown agent.")
    if tool not in REGISTRY:
        raise FleetError("Unknown tool.")
    if access not in ACCESS:
        raise FleetError("Unknown access type.")
    in_role = tool in BY_ID[agent_id].tools
    if access == "grant":
        if in_role:
            raise FleetError("This tool is already part of the agent's role.")
        if not hours:
            raise FleetError("A tool outside the agent's role can only be granted temporarily: set a duration.")
    if access == "preapproved":
        if locked(tool):
            raise FleetError("Locked tools always wait for your approval and cannot be pre-approved.")
        if not hours:
            raise FleetError("Pre-approval must expire: set a duration.")
    if access in ("approval", "deny", "preapproved") and not in_role and not any(
            p.access == "grant" and p.tool == tool for p in live_overrides(db, agent_id)):
        raise FleetError("The agent does not have this tool.")
    if hours is not None and not 0 < hours <= 24 * 30:
        raise FleetError("Duration must be between a few minutes and 30 days.")
    for old in live_overrides(db, agent_id):  # one live override per (agent, tool, access)
        if old.tool == tool and old.access == access:
            old.revoked_at, old.revoked_by = now_utc(), f"{actor} (replaced)"
    p = FleetPermission(agent_id=agent_id, tool=tool, access=access, reason=reason.strip()[:300], granted_by=actor,
                        expires_at=now_utc() + timedelta(hours=hours) if hours else None)
    db.add(p)
    db.commit()
    record(db, f"fleet.permission.{access}",
           f"agent={agent_id}; tool={tool}; expires={iso(p.expires_at) or 'never'}; reason={p.reason[:120]}",
           actor=actor)
    return p


def revoke(db: Session, perm: FleetPermission, actor: str) -> FleetPermission:
    if perm.revoked_at is not None:
        raise FleetError("Already revoked.")
    perm.revoked_at, perm.revoked_by = now_utc(), actor
    db.commit()
    record(db, "fleet.permission.revoked", f"agent={perm.agent_id}; tool={perm.tool}; access={perm.access}",
           actor=actor)
    return perm


def permissions(db: Session) -> dict:
    st = states(db)
    overrides = live_overrides(db)
    history = db.query(FleetPermission).order_by(FleetPermission.created_at.desc()).limit(200).all()
    return {"agents": [{"id": a.id, "number": a.number, "name": a.name, "icon": a.icon, "level": st[a.id].level,
                        "role_tools": list(a.tools),
                        "tools": [{"name": k, **v} for k, v in effective_tools(a.id, st[a.id].level,
                                                                                overrides).items()]}
                       for a in AGENTS],
            "overrides": [permission_dict(p) for p in history], "levels": list(LEVELS),
            "locked_tools": sorted(t for t in REGISTRY if locked(t))}


# ------------------------------------------------------------------ approvals
def approval_dict(db: Session, a: Approval) -> dict:
    from ..services import approvals as approval_service

    base = approval_service.as_dict(a)
    agent = BY_ID.get(a.agent)
    tool = REGISTRY.get(a.tool)
    job = db.query(Job).filter(Job.run_id == a.run_id).first() if a.run_id else None
    return {**base, "agent_name": agent.name if agent else a.agent, "agent_number": agent.number if agent else None,
            "agent_icon": agent.icon if agent else "Bot", "locked": locked(a.tool),
            "tool_description": tool.description if tool else "", "consequence": consequence(a.tool, base["risk"]),
            "task": {"id": job.id, "title": job.title} if job else None,
            "can_preapprove": not locked(a.tool) and tool is not None}


async def decide(db: Session, a: Approval, decision: str, hours: float | None, note: str, actor: str) -> dict:
    """once | temporary | deny. 'temporary' also pre-approves this agent+tool for `hours` (never for locked tools).
    After an approved action runs, its outcome is added to the task that asked for it."""
    from ..services import approvals as approval_service
    from ..services.jobs import manager

    if a.status != "pending":
        raise FleetError(f"This request was already {a.status}.")
    if decision == "temporary":
        grant(db, agent_id=a.agent, tool=a.tool, access="preapproved", hours=hours or 1,
              reason=f"Approved from request {a.id[:8]}", actor=actor)
    elif decision not in ("once", "deny"):
        raise FleetError("Unknown decision.")
    item = await approval_service.decide(db, a, decision != "deny", note)
    job = db.query(Job).filter(Job.run_id == item.run_id).first() if item.run_id else None
    if job is not None:
        if item.status == "rejected":
            line = f"🚫 `{item.tool}` was denied by {actor}; it did not run."
        else:
            line = f"{'✅' if item.status == 'executed' else '❌'} `{item.tool}` approved by {actor}: {item.status}." + (
                f"\n\n```\n{item.result[:3000]}\n```" if item.result else "")
        job.result = f"{job.result}\n\n---\n{line}"
        db.commit()
        manager._publish(job)  # noqa: SLF001
    return approval_dict(db, item)


# ------------------------------------------------------------------ tool registry
async def tool_availability() -> dict[str, dict]:
    import asyncio

    from ..config import settings
    from ..jarvis import vision
    from ..models import McpServer

    search_ok = settings.search_provider == "duckduckgo" or (
        settings.search_provider == "tavily" and bool(settings.tavily_api_key))
    try:
        vis = await asyncio.wait_for(asyncio.to_thread(vision.status), timeout=4)
    except Exception:  # noqa: BLE001 - a slow vision probe must not block the registry
        vis = {"available": False, "hint": "Could not check the vision model."}
    from ..db import SessionLocal

    with SessionLocal() as db:
        mcp = db.query(McpServer).filter(McpServer.enabled.is_(True)).count()
    try:
        import psutil  # noqa: F401
        psutil_ok = True
    except ImportError:
        psutil_ok = False
    out = {name: {"available": True, "detail": "Built in"} for name in REGISTRY}
    for name in ("web_search", "web_fetch", "seo_audit"):
        out[name] = {"available": search_ok or name != "web_search",
                     "detail": settings.search_provider if search_ok else "Set SEARCH_PROVIDER to enable web search."}
    out["send_email"] = {"available": mailer.configured(),
                         "detail": "Email is set up" if mailer.configured() else
                         "Connect email on the Admin page, under Sign-in options."}
    for name in ("mcp_list_tools", "mcp_call"):
        out[name] = {"available": mcp > 0, "detail": f"{mcp} MCP server(s) connected" if mcp else
                     "No MCP server connected (Integrations → MCP)."}
    out["analyze_image"] = {"available": bool(vis.get("available")),
                            "detail": vis.get("local_model") or vis.get("cloud_model") or vis.get("hint") or ""}
    out["system_status"] = {"available": True, "detail": "CPU/memory/disk via psutil" if psutil_ok else
                            "Database, model and workers (install psutil for CPU/memory)"}
    out["run_python"] = {"available": True, "detail": "Sandboxed; every run needs your approval" if locked(
        "run_python") else "Sandboxed"}
    return out


async def tool_registry(db: Session, user_id: str) -> dict:
    st = states(db)
    overrides = live_overrides(db)
    eff = {a.id: effective_tools(a.id, st[a.id].level, overrides) for a in AGENTS}
    avail = await tool_availability()
    executed = db.query(AuditEvent).filter(AuditEvent.user_id == user_id, AuditEvent.event == "tool.executed")
    counts = {name: executed.filter(AuditEvent.detail.contains(f"tool={name};")).count() for name in REGISTRY}

    def tool_row(name: str) -> dict:
        t = REGISTRY[name]
        agents = [{"id": a.id, "number": a.number, "name": a.name, "access": eff[a.id][name]["access"]}
                  for a in AGENTS if name in eff[a.id]]
        level = "locked" if locked(name) else ("read" if t.risk == READ else "restricted")
        return {"name": name, "description": t.description, "risk": t.risk, "locked": locked(name),
                "permission_level": level, "agents": agents, "executions": counts.get(name, 0),
                **avail.get(name, {"available": True, "detail": ""})}

    cats = []
    for cid, label, icon, tools, note in CATEGORIES:
        rows = [tool_row(n) for n in tools if n in REGISTRY]
        cats.append({"id": cid, "label": label, "icon": icon, "note": note, "tools": rows,
                     "connected": any(r["available"] for r in rows)})
    uncategorised = [tool_row(n) for n in REGISTRY if n not in CATEGORY_OF]
    if uncategorised:
        cats.append({"id": "other", "label": "Other", "icon": "Wrench", "note": "", "tools": uncategorised,
                     "connected": True})
    return {"categories": cats}


def tool_history(db: Session, user_id: str, tool: str, limit: int = 50) -> list[dict]:
    rows = (db.query(AuditEvent).filter(AuditEvent.user_id == user_id,
                                        AuditEvent.event.in_(("tool.executed", "tool.denied")),
                                        AuditEvent.detail.contains(f"tool={tool};") | AuditEvent.detail.endswith(
                                            f"tool={tool}"))
            .order_by(AuditEvent.created_at.desc()).limit(limit).all())
    return [{"event": r.event, "actor": r.actor, "detail": r.detail, "created_at": iso(r.created_at)} for r in rows]


# ------------------------------------------------------------------ analytics
def analytics(db: Session, user_id: str, days: int = 14) -> dict:
    since = now_utc() - timedelta(days=days)
    jobs = _fleet_jobs(db, user_id).filter(Job.created_at >= since).all()
    per_day: dict[str, dict[str, int]] = {}
    for j in jobs:
        d = _aware(j.created_at).date().isoformat()
        per_day.setdefault(d, {"completed": 0, "failed": 0, "other": 0})
        per_day[d][j.status if j.status in ("completed", "failed") else "other"] += 1
    days_list = [(now_utc() - timedelta(days=i)).date().isoformat() for i in range(days - 1, -1, -1)]
    agents = []
    for a in AGENTS:
        m = agent_metrics(db, user_id, a.id)
        agents.append({"id": a.id, "number": a.number, "name": a.name, "icon": a.icon, **m})
    return {"days": [{"date": d, **per_day.get(d, {"completed": 0, "failed": 0, "other": 0})} for d in days_list],
            "agents": agents}


def runs(db: Session, user_id: str, limit: int = 30) -> list[dict]:
    jobs = _fleet_jobs(db, user_id).order_by(Job.created_at.desc()).limit(limit).all()
    run_ids = [j.run_id for j in jobs if j.run_id]
    by_id = {r.id: r for r in db.query(Run).filter(Run.id.in_(run_ids)).all()} if run_ids else {}
    return [task_dict(j, by_id.get(j.run_id)) for j in jobs]


# ------------------------------------------------------------------ topology (agent network map)
def topology(db: Session, user_id: str, listing: dict, days: int = 7) -> dict:
    """The live agent network: agents, the models they run on, MCP servers and the knowledge base, joined by the
    traffic that really flowed between them. Health comes from recorded failures, never from guesses."""
    from ..config import settings
    from ..models import AutopilotModelCall, KnowledgeChunk, KnowledgeDoc, McpServer

    ov = overview(db, user_id)
    since = now_utc() - timedelta(days=days)
    day = now_utc() - timedelta(hours=24)
    nodes: list[dict] = []
    links: list[dict] = []

    def node(nid: str, label: str, kind: str, issues: list[str], warn: list[str] | None = None, **extra: Any) -> None:
        health = "critical" if issues else ("warning" if warn else "healthy")
        nodes.append({"id": nid, "label": label, "type": kind, "health": health, "issues": issues + (warn or []),
                      **extra})

    # models: configured ones, with the last 24 h of recorded calls
    calls = (db.query(AutopilotModelCall.model, func.count(), func.sum(case((AutopilotModelCall.ok.is_(False), 1), else_=0)),
                      func.avg(AutopilotModelCall.latency_ms))
             .filter(AutopilotModelCall.user_id == user_id, AutopilotModelCall.at >= day)
             .group_by(AutopilotModelCall.model).all())
    stats = {m: {"calls": n, "errors": int(e or 0), "avg_ms": int(ms or 0)} for m, n, e, ms in calls}
    # agent steps also run on a model: the orchestrator records which one in each result message
    steps = (db.query(AgentMessage.payload).filter(AgentMessage.user_id == user_id, AgentMessage.type == "result",
                                                   AgentMessage.created_at >= day).limit(2000).all())
    for (raw,) in steps:
        pl = loads(raw, {})
        if pl.get("model"):
            s = stats.setdefault(pl["model"], {"calls": 0, "errors": 0, "avg_ms": 0})
            s["avg_ms"] = round((s["avg_ms"] * s["calls"] + int(pl.get("ms") or 0)) / (s["calls"] + 1))
            s["calls"] += 1
    default = listing.get("default")
    models = listing.get("models") or []
    if not models:
        node("model:demo", "No model (demo)", "model", [], ["No AI model is configured; answers are placeholders."],
             calls=0)
    for m in models:
        s = stats.get(m["id"], {"calls": 0, "errors": 0, "avg_ms": 0})
        bad = s["errors"] and s["errors"] >= max(2, s["calls"] // 2)
        node(f"model:{m['id']}", m["id"], "model",
             [f"{s['errors']} of {s['calls']} calls failed in 24 h"] if bad else [],
             [f"{s['errors']} failed call(s) in 24 h"] if s["errors"] and not bad else [],
             source=m.get("source", ""), model_kind=m.get("kind", ""), calls=s["calls"], avg_ms=s["avg_ms"],
             default=m["id"] == default)

    # agents: every agent is listed; the map shows the hub plus agents that did something or need attention
    traffic = (db.query(AgentMessage.source, AgentMessage.target, func.count())
               .filter(AgentMessage.user_id == user_id, AgentMessage.created_at >= since)
               .group_by(AgentMessage.source, AgentMessage.target).all())
    agents = ov["agents"]
    model_ids = {m["id"] for m in models}
    for a in agents:
        issues, warn = [], []
        if a["status"] == "failed":
            issues.append(f"Last task failed: {a.get('last_error') or 'see logs'}"[:200])
        if a["status"] == "stopped":
            warn.append("Stopped by an operator")
        if a["status"] == "paused":
            warn.append("Paused")
        if a.get("pending_approvals"):
            warn.append(f"{a['pending_approvals']} action(s) awaiting approval")
        model = a.get("model") or default or ""
        if a.get("model") and models and a["model"] not in model_ids:
            issues.append(f"Assigned model {a['model']} is not available on this server")
        node(a["id"], a["name"], "agent", issues, warn, number=a["number"], group=a["group"], icon=a["icon"],
             status=a["status"], current_task=a.get("current_task", ""), activity=a["activity_count"],
             last_activity=iso(a["last_activity"]) if isinstance(a["last_activity"], datetime) else a["last_activity"],
             model=model)
        if model and (f"model:{model}" in {n["id"] for n in nodes}):
            links.append({"source": a["id"], "target": f"model:{model}", "kind": "uses", "count": 0})
    for src, dst, n in traffic:
        if src != dst:
            links.append({"source": src, "target": dst, "kind": "message", "count": n})

    # MCP servers
    for s in db.query(McpServer).filter(McpServer.enabled.is_(True)).all():
        issues = [f"{s.status}: {(s.last_error or 'unreachable')[:160]}"] if s.status in ("offline", "error") else []
        warn = ["Not checked yet"] if s.status == "unknown" else []
        node(f"mcp:{s.id}", s.name, "mcp", issues, warn, latency_ms=s.latency_ms, transport=s.transport)
        links.append({"source": f"{PREFIX}orchestrator", "target": f"mcp:{s.id}", "kind": "tools", "count": 0})

    # knowledge base (RAG)
    docs = db.query(func.count(KnowledgeDoc.id)).filter(KnowledgeDoc.user_id == user_id).scalar() or 0
    chunks = db.query(func.count(KnowledgeChunk.id)).filter(KnowledgeChunk.user_id == user_id).scalar() or 0
    embedded = (db.query(func.count(KnowledgeChunk.id))
                .filter(KnowledgeChunk.user_id == user_id, KnowledgeChunk.embedding.isnot(None)).scalar() or 0)
    rag_warn = []
    if not settings.embedding_model:
        rag_warn.append("Embeddings are off, so search is keyword-only")
    elif chunks and embedded < chunks:
        rag_warn.append(f"{chunks - embedded} of {chunks} chunks have no embedding")
    node("rag", "Knowledge (RAG)", "rag", [], rag_warn, docs=docs, chunks=chunks, embedded=embedded,
         embedding_model=settings.embedding_model or "")
    links.append({"source": f"{PREFIX}orchestrator", "target": "rag", "kind": "retrieval", "count": 0})

    # flow numbers for the status panel
    msgs_24h = (db.query(func.count(AgentMessage.id))
                .filter(AgentMessage.user_id == user_id, AgentMessage.created_at >= day).scalar() or 0)
    results = (db.query(AgentMessage.payload).filter(AgentMessage.user_id == user_id, AgentMessage.type == "result",
                                                     AgentMessage.created_at >= since).limit(500).all())
    ms = [loads(p, {}).get("ms", 0) for (p,) in results]
    ms = [m for m in ms if m]
    counts = Counter(n["health"] for n in nodes)
    return {
        "nodes": nodes, "links": links,
        "summary": {"healthy": counts.get("healthy", 0), "warning": counts.get("warning", 0),
                    "critical": counts.get("critical", 0), "agents": len(agents), "models": len(models),
                    "mcp": sum(1 for n in nodes if n["type"] == "mcp")},
        "flow": {"messages_24h": msgs_24h, "messages_window": sum(n for _, _, n in traffic),
                 "model_calls_24h": sum(s["calls"] for s in stats.values()),
                 "model_errors_24h": sum(s["errors"] for s in stats.values()),
                 "avg_step_ms": round(sum(ms) / len(ms)) if ms else None, "window_days": days},
        "system": ov["system"], "kpis": ov["kpis"], "checked_at": iso(now_utc()),
    }


def _pct(values: list[int], q: float) -> int:
    if not values:
        return 0
    v = sorted(values)
    return int(v[min(len(v) - 1, max(0, round(q * (len(v) - 1))))])


def observability(db: Session, user_id: str, hours: int = 24) -> dict:
    """Per-agent telemetry measured from the orchestrator's own message log: every delegated step, its real
    duration (ms), tokens and model, and steps that never reported back (failed or still running)."""
    now = datetime.now(UTC)
    since = now - timedelta(hours=hours)
    stale = now - timedelta(minutes=15)  # a delegation older than this without a result counts as failed
    rows = (db.query(AgentMessage.source, AgentMessage.target, AgentMessage.type, AgentMessage.task_id,
                     AgentMessage.payload, AgentMessage.created_at)
            .filter(AgentMessage.user_id == user_id, AgentMessage.created_at >= since,
                    AgentMessage.type.in_(("delegate", "result", "review")))
            .order_by(AgentMessage.created_at).limit(20_000).all())
    buckets = max(1, min(hours, 48))
    width = timedelta(hours=hours) / buckets
    per: dict[str, dict] = {}

    def slot(agent: str) -> dict:
        return per.setdefault(agent, {"delegated": 0, "completed": 0, "ms": [], "tokens": 0, "models": Counter(),
                                      "series": [0] * buckets, "ms_series": [[] for _ in range(buckets)],
                                      "last": None, "pending": {}})

    for src, dst, kind, task_id, raw, at in rows:
        at = at if at.tzinfo else at.replace(tzinfo=UTC)
        b = min(buckets - 1, int((at - since) / width))
        if kind == "delegate":
            s = slot(dst)
            s["delegated"] += 1
            s["pending"][task_id] = at
            continue
        s = slot(src)
        s["pending"].pop(task_id, None)
        s["completed"] += 1
        s["series"][b] += 1
        s["last"] = at
        pl = loads(raw, {}) or {}
        ms = int(pl.get("ms") or 0)
        if ms:
            s["ms"].append(ms)
            s["ms_series"][b].append(ms)
        tok = pl.get("tokens") or {}
        s["tokens"] += sum(int(v or 0) for v in tok.values()) if isinstance(tok, dict) else int(tok or 0)
        if pl.get("model"):
            s["models"][pl["model"]] += 1

    agents, all_ms, done, failed_total, running_total = [], [], 0, 0, 0
    for aid, s in per.items():
        failed = sum(1 for at in s["pending"].values() if at < stale)
        running = len(s["pending"]) - failed
        spec = BY_ID.get(aid)
        finished = s["completed"] + failed
        agents.append({
            "id": aid, "name": spec.name if spec else aid, "number": spec.number if spec else None,
            "steps": s["completed"], "delegated": s["delegated"], "failed": failed, "running": running,
            "error_rate": round(failed / finished * 100, 1) if finished else 0.0,
            "avg_ms": round(sum(s["ms"]) / len(s["ms"])) if s["ms"] else 0,
            "p95_ms": _pct(s["ms"], 0.95), "tokens": s["tokens"],
            "model": s["models"].most_common(1)[0][0] if s["models"] else "",
            "throughput": s["series"],
            "latency": [round(sum(v) / len(v)) if v else 0 for v in s["ms_series"]],
            "last_activity": iso(s["last"]) if s["last"] else None,
            "health": "failing" if failed and failed >= s["completed"] else "degraded" if failed else
                      "active" if running else "ok",
        })
        all_ms += s["ms"]
        done += s["completed"]
        failed_total += failed
        running_total += running
    agents.sort(key=lambda a: (-(a["steps"] + a["running"] + a["failed"]), a["name"]))
    finished = done + failed_total
    return {
        "hours": hours, "buckets": buckets, "since": iso(since),
        "summary": {"agents_active": len(agents), "steps": done, "failed": failed_total, "running": running_total,
                    "success_rate": round(done / finished * 100, 1) if finished else None,
                    "avg_ms": round(sum(all_ms) / len(all_ms)) if all_ms else 0, "p95_ms": _pct(all_ms, 0.95),
                    "tokens": sum(a["tokens"] for a in agents)},
        "agents": agents,
    }

