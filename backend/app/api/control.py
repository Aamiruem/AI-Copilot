"""Command Center and Control Center API: commands, live overview, health, emergency stop, circuit breakers,
operational limits, voice settings, bulk task controls, restart, custom agents and the execution timeline."""
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..agents import custom
from ..db import get_db
from ..models import AgentConfig, Approval, AuditEvent, Conversation, CustomAgent, Job, Notification, User, iso
from ..security.auth import current_user
from ..security.rate_limit import RateLimiter
from ..security.rbac import has, require
from ..services import command, control
from ..services.audit import record
from ..services.jobs import JobError, job_dict

router = APIRouter(prefix="/api", tags=["control"])
command_limiter = RateLimiter(60)


# ------------------------------------------------------------------ command center
class CommandIn(BaseModel):
    text: str = Field(max_length=4000)
    tz_offset_minutes: int = Field(default=330, ge=-720, le=840)
    conversation_id: str | None = None
    source: Literal["text", "voice"] = "text"


@router.post("/command")
def run_command(body: CommandIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not command_limiter.allow(f"cmd:{user.id}"):
        raise HTTPException(429, "Too many commands: wait a moment.")
    s = control.get_settings(db, user.id)
    try:
        out = command.execute(db, user.id, body.text, tz_minutes=body.tz_offset_minutes, wake_word=s.wake_word,
                              conversation_id=body.conversation_id)
    except (ValueError, JobError) as exc:
        return {"intent": "error", "ok": False, "message": str(exc)}
    if out["intent"] not in {"chat", "empty", "status", "open"}:
        record(db, f"command.{out['intent']}", f"{body.source}: {body.text[:200]}", actor=user.email, user_id=user.id)
    return out


@router.get("/command-center")
def command_center(user: User = Depends(current_user), db: Session = Depends(get_db)):
    def jobs(statuses, limit=8, order=Job.created_at.desc()):
        return [job_dict(j) for j in db.query(Job).filter(Job.user_id == user.id, Job.status.in_(statuses))
                .order_by(order).limit(limit)]

    counts = dict(db.query(Job.status, func.count(Job.id)).filter(Job.user_id == user.id).group_by(Job.status).all())
    convs = (db.query(Conversation).filter(Conversation.user_id == user.id)
             .order_by(Conversation.updated_at.desc()).limit(6))
    unread = db.query(func.count(Notification.id)).filter(Notification.user_id == user.id,
                                                         Notification.read.is_(False)).scalar()
    approvals = db.query(func.count(Approval.id)).filter(Approval.user_id == user.id,
                                                        Approval.status == "pending").scalar()
    return {"counts": counts, "active": jobs(("running",)), "pending": jobs(("queued", "paused"), order=Job.priority),
            "completed": jobs(("completed",), 6, Job.finished_at.desc()), "failed": jobs(("failed", "cancelled"), 6),
            "conversations": [{"id": c.id, "title": c.title, "updated_at": iso(c.updated_at)} for c in convs],
            "unread_notifications": unread or 0, "pending_approvals": approvals or 0,
            "halt": control.halt_state(), "workers": control.workers(),
            "settings": control.settings_dict(control.get_settings(db, user.id))}


@router.get("/control/timeline")
def timeline(limit: int = Query(default=80, le=300), user: User = Depends(current_user),
             db: Session = Depends(get_db)):
    """Your own execution timeline and system log: commands, tasks, approvals, agents and settings changes."""
    rows = (db.query(AuditEvent).filter(AuditEvent.user_id == user.id).order_by(AuditEvent.created_at.desc())
            .limit(limit))
    return [{"id": r.id, "event": r.event, "detail": r.detail, "actor": r.actor, "created_at": iso(r.created_at)}
            for r in rows]


# ------------------------------------------------------------------ health + system controls
@router.get("/control/health")
def health(user: User = Depends(current_user), db: Session = Depends(get_db)):
    out = control.health(db)
    out["can_control"] = has(user, "system.control")
    return out


class StopIn(BaseModel):
    reason: str = Field(default="Emergency stop from the Control Center", max_length=300)


@router.post("/control/emergency-stop", dependencies=[Depends(require("system.control"))])
def emergency_stop(body: StopIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    out = control.emergency_stop(db, user.email, body.reason)
    record(db, "system.emergency_stop", f"{body.reason}; cancelled={out['cancelled_running']}", actor=user.email,
           user_id=user.id)
    from ..services.notifications import notify_admins

    notify_admins(db, "system.halt", "Emergency stop activated", f"By {user.email}: {body.reason}", link="control")
    return out


@router.post("/control/resume", dependencies=[Depends(require("system.control"))])
def resume(user: User = Depends(current_user), db: Session = Depends(get_db)):
    out = control.resume_operations(db, user.email)
    record(db, "system.resumed", "Background work resumed", actor=user.email, user_id=user.id)
    return out


@router.post("/control/breakers/{name}/reset", dependencies=[Depends(require("system.control"))])
def reset_breaker(name: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    match = next((b for b in control._breakers.values() if b.name == name), None)
    if match is None:
        raise HTTPException(404, "Unknown circuit breaker")
    match.reset()
    record(db, "system.breaker_reset", name, actor=user.email, user_id=user.id)
    return match.info()


# ------------------------------------------------------------------ settings (limits + voice)
class SettingsIn(BaseModel):
    max_active_jobs: int | None = None
    daily_job_limit: int | None = None
    wake_word: str | None = None
    voice_lang: str | None = None
    speak_replies: bool | None = None
    hands_free: bool | None = None
    speech_rate: float | None = None


@router.get("/control/settings")
def get_settings(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return control.settings_dict(control.get_settings(db, user.id))


@router.put("/control/settings")
def put_settings(body: SettingsIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        out = control.update_settings(db, user.id, body.model_dump(exclude_none=True))
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    record(db, "control.settings", ", ".join(f"{k}={v}" for k, v in body.model_dump(exclude_none=True).items()),
           actor=user.email, user_id=user.id)
    return out


# ------------------------------------------------------------------ task controls
class BulkIn(BaseModel):
    op: Literal["pause_all", "resume_all", "cancel_all", "retry_failed"]


@router.post("/control/tasks/bulk")
def bulk(body: BulkIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        out = control.bulk(db, user.id, body.op)
    except ValueError as exc:
        raise HTTPException(429, str(exc)) from exc
    record(db, f"tasks.{body.op}", f"affected={out['affected']}", actor=user.email, user_id=user.id)
    return out


@router.post("/control/tasks/{job_id}/restart", status_code=201)
def restart(job_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    job = db.get(Job, job_id)
    if job is None or job.user_id != user.id:
        raise HTTPException(404, "Task not found")
    try:
        new = control.restart(db, user.id, job)
    except (ValueError, JobError) as exc:
        raise HTTPException(409, str(exc)) from exc
    record(db, "job.restarted", f"from={job.id}; new={new.id}", actor=user.email, user_id=user.id)
    return job_dict(new)


# ------------------------------------------------------------------ custom agents
class AgentIn(BaseModel):
    name: str | None = Field(default=None, max_length=80)
    description: str | None = Field(default=None, max_length=200)
    prompt: str | None = Field(default=None, max_length=6000)
    tools: list[str] | None = None
    keywords: list[str] | None = None


@router.get("/control/agents/tools")
def agent_tools(user: User = Depends(current_user)):
    from ..tools.base import REGISTRY

    return [{"name": t, "description": (REGISTRY[t].description if t in REGISTRY else "")[:200],
             "category": getattr(REGISTRY.get(t), "category", ""), "risk": getattr(REGISTRY.get(t), "risk", "")}
            for t in custom.allowed_tools()]


@router.get("/control/agents")
def list_custom_agents(user: User = Depends(current_user), db: Session = Depends(get_db)):
    configs = {c.agent_id: c for c in db.query(AgentConfig).all()}
    return [custom.agent_dict(a, configs[a.id].enabled if a.id in configs else True)
            for a in db.query(CustomAgent).order_by(CustomAgent.created_at)]


@router.post("/control/agents", status_code=201, dependencies=[Depends(require("agents.manage"))])
def create_agent(body: AgentIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        row = custom.create(db, body.model_dump(), user.email)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    record(db, "agent.created", f"{row.id}: {row.name}", actor=user.email, user_id=user.id)
    return custom.agent_dict(row)


@router.put("/control/agents/{agent_id}", dependencies=[Depends(require("agents.manage"))])
def update_agent(agent_id: str, body: AgentIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    row = db.get(CustomAgent, agent_id)
    if row is None:
        raise HTTPException(404, "Custom agent not found")
    try:
        row = custom.update(db, row, body.model_dump())
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    record(db, "agent.updated", row.id, actor=user.email, user_id=user.id)
    return custom.agent_dict(row)


@router.delete("/control/agents/{agent_id}", status_code=204, dependencies=[Depends(require("agents.manage"))])
def delete_agent(agent_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    row = db.get(CustomAgent, agent_id)
    if row is None:
        raise HTTPException(404, "Custom agent not found")
    custom.delete(db, row)
    record(db, "agent.deleted", agent_id, actor=user.email, user_id=user.id)
