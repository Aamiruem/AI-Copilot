"""Health checks, model list, analytics."""
from fastapi import APIRouter, Depends
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.agents.supervisor import AGENTS
from app.api.deps import get_current_user, require_role
from app.core.config import get_settings
from app.database.session import get_db
from app.models import Conversation, Document, Message, UsageEvent, User

router = APIRouter(tags=["system"])


@router.get("/health")
async def health():
    return {"status": "ok"}


@router.get("/health/ready")
async def ready(db: AsyncSession = Depends(get_db)):
    await db.execute(text("SELECT 1"))
    return {"status": "ready", "database": "ok"}


@router.get("/models")
async def models(user: User = Depends(get_current_user)):
    s = get_settings()
    return {"default": s.llm_model, "available": list(dict.fromkeys([s.llm_model, *s.llm_fallback_models])),
            "agents": [{"name": a.name, "label": a.label} for a in AGENTS.values()]}


async def _stats(db: AsyncSession, user_id=None) -> dict:
    def scoped(q, col):
        return q.where(col == user_id) if user_id else q
    conv = await db.scalar(scoped(select(func.count(Conversation.id)), Conversation.user_id))
    msgs = await db.scalar(scoped(select(func.count(Message.id)).join(Conversation), Conversation.user_id))
    docs = await db.scalar(scoped(select(func.count(Document.id)), Document.user_id))
    agg = (await db.execute(scoped(select(
        func.count(UsageEvent.id), func.coalesce(func.sum(UsageEvent.prompt_tokens), 0),
        func.coalesce(func.sum(UsageEvent.completion_tokens), 0), func.coalesce(func.avg(UsageEvent.latency_ms), 0),
        func.coalesce(func.avg(UsageEvent.retrieved), 0)), UsageEvent.user_id))).one()
    by_agent = (await db.execute(scoped(select(UsageEvent.agent, func.count()).group_by(UsageEvent.agent),
                                        UsageEvent.user_id))).all()
    by_model = (await db.execute(scoped(select(UsageEvent.model, func.count()).group_by(UsageEvent.model),
                                        UsageEvent.user_id))).all()
    return {"conversations": conv, "messages": msgs, "documents": docs, "responses": agg[0],
            "prompt_tokens": int(agg[1]), "completion_tokens": int(agg[2]),
            "avg_latency_ms": round(float(agg[3])), "avg_chunks_retrieved": round(float(agg[4]), 2),
            "by_agent": {a or "general": n for a, n in by_agent}, "by_model": {m or "?": n for m, n in by_model}}


@router.get("/analytics/me")
async def my_analytics(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    return await _stats(db, user.id)


@router.get("/admin/stats")
async def admin_stats(_: User = Depends(require_role("admin")), db: AsyncSession = Depends(get_db)):
    data = await _stats(db)
    data["users"] = await db.scalar(select(func.count(User.id)))
    return data
