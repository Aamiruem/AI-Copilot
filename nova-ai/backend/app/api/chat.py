"""Streaming chat endpoint (Server-Sent Events).

Event stream:
  meta      {conversation_id, user_message_id, agent, title}
  citations [{index, filename, page, score, snippet, document_id}]
  token     {t: "..."}                    (many)
  done      {message_id, latency_ms, model, usage}
  error     {detail}
"""
import asyncio
import json
import logging
import time
import uuid

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.agents.supervisor import route
from app.api.deps import get_current_user, rate_limit
from app.core.config import get_settings
from app.database.session import SessionLocal, get_db
from app.models import Conversation, Document, Message, UsageEvent, User
from app.rag.pipeline import build_context, rewrite_query
from app.rag.retrieval import hybrid_search
from app.schemas import ChatIn
from app.services.llm import LLMError, Usage, get_llm

router = APIRouter(tags=["chat"])
log = logging.getLogger(__name__)


def sse(event: str, data) -> str:
    return f"event: {event}\ndata: {json.dumps(data, default=str)}\n\n"


async def _load_conversation(db: AsyncSession, user: User, cid: uuid.UUID | None, first_msg: str) -> Conversation:
    if cid:
        conv = await db.get(Conversation, cid)
        if conv is None or conv.user_id != user.id:
            raise HTTPException(404, "Conversation not found")
        return conv
    title = first_msg.strip().splitlines()[0][:60] or "New chat"
    conv = Conversation(user_id=user.id, title=title)
    db.add(conv)
    await db.flush()
    return conv


@router.post("/chat/stream", dependencies=[Depends(rate_limit)])
async def chat_stream(body: ChatIn, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    s = get_settings()
    conv = await _load_conversation(db, user, body.conversation_id, body.message)

    if body.replace_from_message_id:  # edit & resend / regenerate: drop that message and later
        pivot = await db.get(Message, body.replace_from_message_id)
        if pivot is None or pivot.conversation_id != conv.id:
            raise HTTPException(404, "Message not found")
        await db.execute(delete(Message).where(Message.conversation_id == conv.id,
                                               Message.created_at >= pivot.created_at))

    rows = (await db.execute(select(Message).where(Message.conversation_id == conv.id)
                             .order_by(Message.created_at.desc()).limit(20))).scalars().all()
    history = [{"role": m.role, "content": m.content} for m in reversed(rows)]

    user_msg = Message(conversation_id=conv.id, role="user", content=body.message)
    db.add(user_msg)
    await db.commit()
    conv_id, user_id, title = conv.id, user.id, conv.title

    has_docs = False
    if body.use_knowledge_base:
        q = select(Document.id).where(Document.user_id == user_id, Document.status == "ready")
        if body.document_ids:
            q = q.where(Document.id.in_(body.document_ids))
        has_docs = (await db.execute(q.limit(1))).first() is not None

    async def generate():
        started = time.perf_counter()
        answer, citations, usage = [], [], Usage()
        agent_name = "general"
        try:
            hits = []
            if has_docs:
                query = await rewrite_query(body.message, history)
                hits = await hybrid_search([query], str(user_id),
                                           [str(d) for d in body.document_ids] if body.document_ids else None)
            agent = route(body.message, has_context=bool(hits))
            agent_name = agent.name
            yield sse("meta", {"conversation_id": conv_id, "user_message_id": user_msg.id,
                               "agent": agent.label, "title": title})

            system = f"{s.system_prompt}\n\n{agent.prompt}"
            if hits:
                context, citations = build_context(hits)
                system += f"\n\nContext passages:\n{context}"
                yield sse("citations", citations)
            elif has_docs:
                system += ("\n\nThe user's knowledge base had no relevant passages for this question. "
                           "If the question is about their documents, say the information is not present.")

            messages = [{"role": "system", "content": system}, *history,
                        {"role": "user", "content": body.message}]
            async for delta in get_llm().stream(messages, model=body.model,
                                                temperature=body.temperature, usage=usage):
                answer.append(delta)
                yield sse("token", {"t": delta})
        except LLMError as e:
            log.error("llm error: %s", e)
            yield sse("error", {"detail": "The AI model is unavailable right now. Please try again."})
        except Exception:
            log.exception("chat failed")
            yield sse("error", {"detail": "Something went wrong while generating the answer."})
        finally:
            latency = round((time.perf_counter() - started) * 1000)
            text = "".join(answer)
            msg_id = None
            if text:
                # shield: still persist a partial answer if the client pressed Stop
                msg_id = await asyncio.shield(_persist(conv_id, user_id, text, citations, agent_name,
                                                       usage, latency))
        if msg_id:
            yield sse("done", {"message_id": msg_id, "latency_ms": latency, "model": usage.model,
                               "usage": {"prompt": usage.prompt_tokens, "completion": usage.completion_tokens}})

    return StreamingResponse(generate(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


async def _persist(conv_id, user_id, text, citations, agent, usage: Usage, latency) -> uuid.UUID:
    async with SessionLocal() as db:
        msg = Message(conversation_id=conv_id, role="assistant", content=text, citations=citations,
                      meta={"agent": agent, "model": usage.model, "latency_ms": latency,
                            "prompt_tokens": usage.prompt_tokens, "completion_tokens": usage.completion_tokens})
        db.add(msg)
        db.add(UsageEvent(user_id=user_id, kind="chat", model=usage.model, agent=agent,
                          prompt_tokens=usage.prompt_tokens, completion_tokens=usage.completion_tokens,
                          latency_ms=latency, retrieved=len(citations)))
        conv = await db.get(Conversation, conv_id)
        if conv:
            from app.models import utcnow
            conv.updated_at = utcnow()
        await db.commit()
        return msg.id
