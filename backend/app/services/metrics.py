"""Dashboard metrics."""
from collections import Counter
from datetime import datetime, timedelta, UTC

from sqlalchemy import func
from sqlalchemy.orm import Session

from ..models import Approval, Job, KnowledgeDoc, Run, RunEvent, Task, iso, loads


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


def collect(db: Session, user_id: str) -> dict:
    now = datetime.now(UTC)
    day_ago = now - timedelta(hours=24)
    recent_runs = db.query(Run).filter(Run.user_id == user_id, Run.created_at >= day_ago).all()
    finished = [r for r in recent_runs if r.status in {"completed", "failed"}]
    completed = sum(1 for r in finished if r.status == "completed")

    buckets = [0] * 12  # runs per 2-hour bucket over the last 24h
    for r in recent_runs:
        hours = (now - _aware(r.created_at)).total_seconds() / 3600
        idx = 11 - min(11, int(hours // 2))
        buckets[idx] += 1

    usage: Counter[str] = Counter()
    for (agents,) in db.query(Run.agents).filter(Run.user_id == user_id).order_by(Run.created_at.desc()).limit(1000):
        usage.update(a for a in (agents or "").split(",") if a)

    events = db.query(RunEvent).filter(RunEvent.user_id == user_id, RunEvent.type.in_(
        ["plan", "step_started", "tool_call", "tool_result", "approval_required", "final", "error", "tool_denied"]
    )).order_by(RunEvent.id.desc()).limit(25).all()

    return {
        "runs_24h": len(recent_runs),
        "runs_total": db.query(func.count(Run.id)).filter(Run.user_id == user_id).scalar() or 0,
        "success_rate": round(100 * completed / len(finished), 1) if finished else None,
        "avg_duration_ms": round(sum(r.duration_ms for r in finished) / len(finished)) if finished else None,
        "tool_calls_24h": sum(r.tool_calls for r in recent_runs),
        "pending_approvals": db.query(func.count(Approval.id)).filter(Approval.user_id == user_id,
                                                                    Approval.status == "pending").scalar() or 0,
        "open_tasks": db.query(func.count(Task.id)).filter(Task.user_id == user_id, Task.status == "open").scalar() or 0,
        "active_jobs": db.query(func.count(Job.id)).filter(Job.user_id == user_id,
                                                         Job.status.in_(["queued", "running", "paused"])).scalar() or 0,
        "knowledge_docs": db.query(func.count(KnowledgeDoc.id)).filter(KnowledgeDoc.user_id == user_id).scalar() or 0,
        "runs_series": buckets,
        "agent_usage": dict(usage),
        "recent_events": [{"id": e.id, "run_id": e.run_id, "type": e.type, "data": loads(e.data, {}),
                           "ts": iso(e.created_at)} for e in events],
    }
