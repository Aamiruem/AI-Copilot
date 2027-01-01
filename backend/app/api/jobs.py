"""Concurrent task manager, notifications and admin endpoints."""
import os
import platform
import sys
import time

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, text
from sqlalchemy.orm import Session

from ..agents import AGENTS
from ..config import settings
from ..db import get_db
from ..llm import get_provider
from ..models import AuditEvent, Job, Notification, NotificationPref, Run, User, dumps, now_utc
from ..schemas import AdminUserUpdate, JobAction, JobBatchCreate, JobCreate, JobPriority
from ..security import otp
from ..security.auth import current_user, revoke_all_for_user
from ..security.rbac import PRIVILEGED, ROLE_LABELS, ROLES, assignable_roles, has, permissions_for, require
from ..services.audit import as_dict as audit_dict
from ..services.audit import record
from ..services.events import bus
from ..services.jobs import JobError, job_dict, manager
from ..services import mailer
from ..services.notifications import KINDS, preferences
from ..services.notifications import as_dict as notification_dict
from .auth import user_dict

router = APIRouter(prefix="/api", tags=["jobs"])
STARTED_AT = time.time()


def _own_job(db: Session, user: User, job_id: str) -> Job:
    job = db.get(Job, job_id)
    if not job or job.user_id != user.id:
        raise HTTPException(404, "Job not found")
    return job


def _check_agent(agent: str) -> None:
    if agent != "auto" and agent not in AGENTS:
        raise HTTPException(400, f"Unknown agent '{agent}'.")


def _limits(db: Session, user: User, n: int) -> None:
    from ..services import control

    try:
        control.check_job_limits(db, user.id, n)
    except ValueError as exc:
        raise HTTPException(429, str(exc)) from exc


# ------------------------------------------------------------------- jobs
@router.get("/jobs")
def list_jobs(status: str | None = Query(default=None, pattern="^(queued|paused|running|completed|failed|cancelled)$"),
              limit: int = Query(default=100, ge=1, le=500), user: User = Depends(current_user),
              db: Session = Depends(get_db)):
    q = db.query(Job).filter(Job.user_id == user.id)
    if status:
        q = q.filter(Job.status == status)
    return [job_dict(j) for j in q.order_by(Job.created_at.desc()).limit(limit)]


@router.post("/jobs", status_code=201)
def create_job(req: JobCreate, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _check_agent(req.agent)
    _limits(db, user, 1)
    try:
        job = manager.submit(db, user.id, title=req.title, prompt=req.prompt, agent=req.agent,
                             priority=req.priority, depends_on=req.depends_on)
    except JobError as exc:
        raise HTTPException(400, str(exc)) from exc
    record(db, "job.submitted", f"job={job.id}; agent={job.agent}", actor=user.email, user_id=user.id)
    return job_dict(job)


@router.post("/jobs/batch", status_code=201)
def create_jobs(req: JobBatchCreate, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Submit several tasks at once. `depends_on` may reference earlier jobs in the batch as "$0", "$1", ..."""
    created: list[Job] = []
    for spec in req.jobs:
        _check_agent(spec.agent)
    _limits(db, user, len(req.jobs))
    for i, spec in enumerate(req.jobs):
        deps = []
        for d in spec.depends_on:
            if d.startswith("$"):
                idx = int(d[1:]) if d[1:].isdigit() else -1
                if not 0 <= idx < i:
                    raise HTTPException(400, f"Job {i}: '{d}' must reference an earlier job in this batch.")
                deps.append(created[idx].id)
            else:
                deps.append(d)
        try:
            created.append(manager.submit(db, user.id, title=spec.title, prompt=spec.prompt, agent=spec.agent,
                                          priority=spec.priority, depends_on=deps))
        except JobError as exc:
            raise HTTPException(400, f"Job {i}: {exc}") from exc
    record(db, "job.batch_submitted", f"count={len(created)}", actor=user.email, user_id=user.id)
    return [job_dict(j) for j in created]


@router.get("/jobs/{job_id}")
def get_job(job_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return job_dict(_own_job(db, user, job_id))


@router.post("/jobs/{job_id}/action")
def job_action(job_id: str, req: JobAction, user: User = Depends(current_user), db: Session = Depends(get_db)):
    job = _own_job(db, user, job_id)
    try:
        getattr(manager, req.action)(db, job)
    except JobError as exc:
        raise HTTPException(409, str(exc)) from exc
    record(db, f"job.{req.action}", f"job={job.id}", actor=user.email, user_id=user.id)
    db.refresh(job)
    return job_dict(job)


@router.patch("/jobs/{job_id}")
def job_priority(job_id: str, req: JobPriority, user: User = Depends(current_user), db: Session = Depends(get_db)):
    job = _own_job(db, user, job_id)
    if job.status not in {"queued", "paused"}:
        raise HTTPException(409, "Priority can only change before a job starts.")
    return job_dict(manager.set_priority(db, job, req.priority))


@router.get("/jobs-stats")
def job_stats(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = dict(db.query(Job.status, func.count(Job.id)).filter(Job.user_id == user.id).group_by(Job.status).all())
    return {"by_status": rows, "concurrency": manager.concurrency,
            "running_now": sum(1 for j in manager.running_ids if (db.get(Job, j) or Job()).user_id == user.id)}


# ---------------------------------------------------------- notifications
@router.get("/notifications")
def list_notifications(unread: bool = False, user: User = Depends(current_user), db: Session = Depends(get_db)):
    q = db.query(Notification).filter(Notification.user_id == user.id)
    if unread:
        q = q.filter(Notification.read.is_(False))
    return [notification_dict(n) for n in q.order_by(Notification.created_at.desc()).limit(100)]


@router.post("/notifications/read-all")
def read_all(user: User = Depends(current_user), db: Session = Depends(get_db)):
    n = db.query(Notification).filter(Notification.user_id == user.id, Notification.read.is_(False)) \
        .update({"read": True})
    db.commit()
    return {"updated": n}


class NotificationPrefs(BaseModel):
    muted: list[str] = Field(default_factory=list, max_length=50)
    email: list[str] = Field(default_factory=list, max_length=50)
    browser: bool = True


@router.get("/notifications/preferences")
def get_preferences(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return {**preferences(db, user.id), "email_available": mailer.configured(), "email_to": user.email,
            "kinds": [{"kind": k, "label": label, "description": desc} for k, (label, desc) in KINDS.items()]}


@router.put("/notifications/preferences")
def set_preferences(req: NotificationPrefs, user: User = Depends(current_user), db: Session = Depends(get_db)):
    unknown = sorted((set(req.muted) | set(req.email)) - set(KINDS))
    if unknown:
        raise HTTPException(422, f"Unknown notification kinds: {', '.join(unknown)}")
    pref = db.get(NotificationPref, user.id) or NotificationPref(user_id=user.id)
    pref.muted, pref.email, pref.browser = dumps(sorted(set(req.muted))), dumps(sorted(set(req.email))), req.browser
    pref.updated_at = now_utc()
    db.add(pref)
    db.commit()
    return get_preferences(user, db)


@router.delete("/notifications")
def clear_notifications(read_only: bool = True, user: User = Depends(current_user), db: Session = Depends(get_db)):
    q = db.query(Notification).filter(Notification.user_id == user.id)
    if read_only:
        q = q.filter(Notification.read.is_(True))
    deleted = q.delete(synchronize_session=False)
    db.commit()
    return {"deleted": deleted}


@router.delete("/notifications/{notification_id}", status_code=204)
def delete_notification(notification_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    n = db.get(Notification, notification_id)
    if not n or n.user_id != user.id:
        raise HTTPException(404, "Notification not found")
    db.delete(n)
    db.commit()


@router.post("/notifications/{notification_id}/read")
def read_one(notification_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    n = db.get(Notification, notification_id)
    if not n or n.user_id != user.id:
        raise HTTPException(404, "Notification not found")
    n.read = True
    db.commit()
    return notification_dict(n)


# ------------------------------------------------------------------ admin
@router.get("/admin/users", dependencies=[Depends(require("users.view"))])
def admin_users(db: Session = Depends(get_db)):
    return [user_dict(u) for u in db.query(User).filter(User.role != "guest").order_by(User.created_at).all()]


@router.get("/admin/roles")
def admin_roles(user: User = Depends(require("users.view"))):
    return {"roles": [{"id": r, "label": ROLE_LABELS[r], "permissions": permissions_for(r)} for r in ROLES],
            "assignable": assignable_roles(user)}


@router.patch("/admin/users/{user_id}")
def admin_update_user(user_id: str, req: AdminUserUpdate, admin: User = Depends(require("users.manage")),
                      db: Session = Depends(get_db)):
    target = db.get(User, user_id)
    if not target:
        raise HTTPException(404, "User not found")
    if target.id == admin.id and ((req.role is not None and req.role != admin.role) or req.is_active is False):
        raise HTTPException(400, "You cannot change your own role or disable your own account.")
    touches_privileged = target.role in PRIVILEGED or (req.role is not None and req.role in PRIVILEGED)
    if touches_privileged and not has(admin, "roles.assign_privileged"):
        raise HTTPException(403, "Only a Super Admin can change administrators or grant admin roles.")
    if target.role == "super_admin" and (req.is_active is False or (req.role and req.role != "super_admin")):
        others = db.query(User).filter(User.role == "super_admin", User.is_active.is_(True),
                                       User.id != target.id).count()
        if others == 0:
            raise HTTPException(400, "At least one active Super Admin must remain.")
    if req.role is not None:
        target.role = req.role
    if req.is_active is not None:
        target.is_active = req.is_active
        if not req.is_active:
            revoke_all_for_user(db, target.id)
    if req.reset_mfa:
        if target.id == admin.id:
            raise HTTPException(400, "Turn off your own two-step verification from your Profile.")
        target.mfa_enabled, target.mfa_secret, target.mfa_recovery, target.mfa_last_step = False, "", "[]", 0
        revoke_all_for_user(db, target.id)
    db.commit()
    record(db, "admin.user_updated", f"target={target.id}; role={target.role}; active={target.is_active}"
           + ("; mfa_reset" if req.reset_mfa else ""), actor=admin.email, user_id=admin.id)
    return user_dict(target)


@router.get("/admin/system", dependencies=[Depends(require("system.view"))])
def admin_system(db: Session = Depends(get_db)):
    t0 = time.perf_counter()
    try:
        db.execute(text("SELECT 1"))
        db_ok, db_error = True, ""
    except Exception as exc:  # noqa: BLE001
        db_ok, db_error = False, type(exc).__name__
    db_ms = round((time.perf_counter() - t0) * 1000, 1)
    provider = get_provider()
    jobs = dict(db.query(Job.status, func.count(Job.id)).group_by(Job.status).all())
    return {
        "uptime_seconds": round(time.time() - STARTED_AT),
        "database": {"ok": db_ok, "latency_ms": db_ms, "engine": db.get_bind().dialect.name, "error": db_error},
        "worker": {"concurrency": manager.concurrency, "running": len(manager.running_ids), "jobs": jobs},
        "model": {"provider": provider.name, "model": provider.model, "available": provider.available},
        "users": db.query(func.count(User.id)).scalar(),
        "runs_total": db.query(func.count(Run.id)).scalar(),
        "live_connections": bus.subscriber_count(),
        "runtime": {"python": sys.version.split()[0], "platform": platform.platform(), "pid": os.getpid(),
                    "cpu_count": os.cpu_count()},
        "environment": settings.environment,
        "otp_delivery_7d": otp.stats(db),
    }


@router.get("/admin/audit", dependencies=[Depends(require("system.view"))])
def admin_audit(limit: int = Query(default=200, ge=1, le=1000), db: Session = Depends(get_db)):
    return [audit_dict(e) for e in db.query(AuditEvent).order_by(AuditEvent.created_at.desc()).limit(limit)]
