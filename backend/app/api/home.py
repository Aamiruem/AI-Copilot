"""JARVIS home page: one summary call for every widget, personal notes, and clear-history.

Everything here is the signed-in user's own data. The summary only reads; clearing history needs an explicit
confirmation word and never touches the audit log (security record) or files.
"""
from datetime import timedelta
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import (Approval, AuditEvent, Conversation, Job, KnowledgeDoc, Message, Note, Notification, Run, Task, User,
                      Workflow, iso, now_utc)
from ..services.audit import record
from ..security.auth import current_user
from ..tools.files import user_root

router = APIRouter(prefix="/api", tags=["home"])

FINISHED = ("completed", "failed", "cancelled")


# ------------------------------------------------------------------ notes
class NoteIn(BaseModel):
    text: str = Field(min_length=1, max_length=4000)
    pinned: bool = False


class NotePatch(BaseModel):
    text: str | None = Field(default=None, min_length=1, max_length=4000)
    pinned: bool | None = None


def note_dict(n: Note) -> dict:
    return {"id": n.id, "text": n.text, "pinned": n.pinned, "created_at": iso(n.created_at),
            "updated_at": iso(n.updated_at)}


def _note(db: Session, note_id: str, user: User) -> Note:
    n = db.get(Note, note_id)
    if n is None or n.user_id != user.id:
        raise HTTPException(404, "Note not found")
    return n


@router.get("/notes")
def list_notes(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = (db.query(Note).filter(Note.user_id == user.id)
            .order_by(Note.pinned.desc(), Note.updated_at.desc()).limit(200).all())
    return [note_dict(n) for n in rows]


@router.post("/notes", status_code=201)
def create_note(req: NoteIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    n = Note(user_id=user.id, text=req.text.strip(), pinned=req.pinned)
    db.add(n)
    db.commit()
    return note_dict(n)


@router.patch("/notes/{note_id}")
def update_note(note_id: str, req: NotePatch, user: User = Depends(current_user), db: Session = Depends(get_db)):
    n = _note(db, note_id, user)
    if req.text is not None:
        n.text = req.text.strip()
    if req.pinned is not None:
        n.pinned = req.pinned
    n.updated_at = now_utc()
    db.commit()
    return note_dict(n)


@router.delete("/notes/{note_id}")
def delete_note(note_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    db.delete(_note(db, note_id, user))
    db.commit()
    return {"deleted": note_id}


# ------------------------------------------------------------------ summary
def _files(user_id: str, limit: int = 8) -> list[dict]:
    root = user_root(user_id)
    out = []
    try:
        for p in root.rglob("*"):
            if p.is_file() and ".runs" not in p.relative_to(root).parts:
                st = p.stat()
                out.append({"path": p.relative_to(root).as_posix(), "size": st.st_size, "modified": st.st_mtime})
    except OSError:
        return []
    out.sort(key=lambda f: f["modified"], reverse=True)
    return out[:limit]


def _job(j: Job) -> dict:
    return {"id": j.id, "title": j.title, "agent": j.agent, "status": j.status, "priority": j.priority,
            "created_at": iso(j.created_at), "started_at": iso(j.started_at), "finished_at": iso(j.finished_at),
            "error": (j.error or "")[:300], "conversation_id": j.conversation_id}


@router.get("/home/summary")
def summary(user: User = Depends(current_user), db: Session = Depends(get_db)):
    now = now_utc()
    week = now - timedelta(days=7)
    convs = (db.query(Conversation).filter(Conversation.user_id == user.id, Conversation.archived.is_(False))
             .order_by(Conversation.updated_at.desc()).limit(8).all())
    projects = (db.query(Conversation.project, func.count(Conversation.id), func.max(Conversation.updated_at))
                .filter(Conversation.user_id == user.id, Conversation.project.isnot(None),
                        Conversation.archived.is_(False))
                .group_by(Conversation.project).order_by(func.max(Conversation.updated_at).desc()).limit(6).all())
    docs = (db.query(KnowledgeDoc).filter(KnowledgeDoc.user_id == user.id)
            .order_by(KnowledgeDoc.created_at.desc()).limit(6).all())
    flows = (db.query(Workflow).filter(Workflow.user_id == user.id)
             .order_by(Workflow.next_run_at.is_(None), Workflow.next_run_at, Workflow.created_at.desc()).limit(6).all())
    jobs = db.query(Job).filter(Job.user_id == user.id)
    job_counts = dict(jobs.with_entities(Job.status, func.count(Job.id)).group_by(Job.status).all())
    recent_jobs = jobs.order_by(Job.created_at.desc()).limit(10).all()
    generated = (db.query(Message, Conversation.title)
                 .join(Conversation, Conversation.id == Message.conversation_id)
                 .filter(Conversation.user_id == user.id, Message.role == "assistant")
                 .order_by(Message.created_at.desc()).limit(6).all())
    activity = (db.query(AuditEvent).filter(AuditEvent.user_id == user.id)
                .order_by(AuditEvent.created_at.desc()).limit(40).all())
    tasks = db.query(Task).filter(Task.user_id == user.id)
    task_counts = dict(tasks.with_entities(Task.status, func.count(Task.id)).group_by(Task.status).all())
    runs_week = db.query(Run).filter(Run.user_id == user.id, Run.created_at >= week)
    tokens = runs_week.with_entities(func.coalesce(func.sum(Run.prompt_tokens + Run.completion_tokens), 0)).scalar()
    return {
        "generated_at": iso(now),
        "conversations": [{"id": c.id, "title": c.title, "project": c.project, "pinned": c.pinned,
                           "updated_at": iso(c.updated_at)} for c in convs],
        "projects": [{"name": name, "count": n, "updated_at": iso(at)} for name, n, at in projects if name],
        "documents": [{"id": d.id, "title": d.title, "source": d.source, "filename": d.filename, "mime": d.mime,
                       "size_bytes": d.size_bytes, "chunks": d.chunk_count, "created_at": iso(d.created_at)}
                      for d in docs],
        "automations": [{"id": w.id, "name": w.name, "trigger": w.trigger, "daily_time": w.daily_time,
                         "interval_minutes": w.interval_minutes, "enabled": w.enabled,
                         "next_run_at": iso(w.next_run_at), "last_run_at": iso(w.last_run_at)} for w in flows],
        "jobs": {"counts": job_counts, "recent": [_job(j) for j in recent_jobs]},
        "generated": [{"id": m.id, "conversation_id": m.conversation_id, "title": title,
                       "snippet": " ".join(m.content.split())[:220], "agent": m.agent, "created_at": iso(m.created_at)}
                      for m, title in generated],
        "files": _files(user.id),
        "activity": [{"id": e.id, "event": e.event, "detail": e.detail[:300], "created_at": iso(e.created_at)}
                     for e in activity],
        # `due` is the person's own local time as they typed it, so the browser decides what is late
        "tasks": {"open": task_counts.get("open", 0), "done": task_counts.get("done", 0),
                  "due": [{"id": t.id, "title": t.title, "due": t.due} for t in
                          tasks.filter(Task.status == "open", Task.due != "").order_by(Task.due).limit(50)]},
        "notifications_unread": db.query(func.count(Notification.id))
        .filter(Notification.user_id == user.id, Notification.read.is_(False)).scalar() or 0,
        "approvals_pending": db.query(func.count(Approval.id))
        .filter(Approval.user_id == user.id, Approval.status == "pending").scalar() or 0,
        "stats": {
            "conversations_week": db.query(func.count(Conversation.id))
            .filter(Conversation.user_id == user.id, Conversation.created_at >= week).scalar() or 0,
            "messages_week": db.query(func.count(Message.id))
            .join(Conversation, Conversation.id == Message.conversation_id)
            .filter(Conversation.user_id == user.id, Message.role == "user", Message.created_at >= week).scalar() or 0,
            "runs_week": runs_week.count(),
            "jobs_completed_week": jobs.filter(Job.status == "completed", Job.finished_at >= week).count(),
            "tokens_week": int(tokens or 0),
            "tasks_created_week": tasks.filter(Task.created_at >= week).count(),
        },
    }


# ------------------------------------------------------------------ clear history
class ClearIn(BaseModel):
    scope: Literal["conversations", "agent_runs", "notifications"]
    confirm: str = Field(max_length=20)


@router.post("/home/clear")
def clear_history(req: ClearIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Delete one kind of history. The audit log is a security record and is never cleared here."""
    if req.confirm != "clear":
        raise HTTPException(400, 'Send confirm="clear" to delete this history.')
    if req.scope == "conversations":
        rows = db.query(Conversation).filter(Conversation.user_id == user.id).all()
        for c in rows:
            db.delete(c)
        count = len(rows)
    elif req.scope == "agent_runs":
        count = (db.query(Job).filter(Job.user_id == user.id, Job.status.in_(FINISHED))
                 .delete(synchronize_session=False))
    else:
        count = db.query(Notification).filter(Notification.user_id == user.id).delete(synchronize_session=False)
    db.commit()
    record(db, "history.cleared", f"scope={req.scope}; count={count}", actor=user.email, user_id=user.id)
    return {"scope": req.scope, "deleted": count}
