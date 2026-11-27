"""Shared chat pipeline used by both the REST endpoint and the WebSocket stream."""
import asyncio
import logging
import time
from collections.abc import Awaitable, Callable
from datetime import datetime, UTC
from typing import Any

from sqlalchemy.orm import Session

from ..agents import Orchestrator, RunOutcome
from ..config import settings
from ..llm import get_provider
from ..models import Conversation, Message, Run, RunEvent, dumps, iso, new_id, now_utc
from ..schemas import ChatRequest, ChatResponse
from .audit import record

log = logging.getLogger("copilot.chat")

Sink = Callable[[dict[str, Any]], Awaitable[None]]


def _history(db: Session, conversation_id: str) -> list[dict[str, str]]:
    rows = (db.query(Message).filter(Message.conversation_id == conversation_id)
            .order_by(Message.created_at.desc()).limit(settings.history_messages).all())
    return [{"role": m.role, "content": m.content} for m in reversed(rows) if m.role in {"user", "assistant"}]


class ConversationNotFound(LookupError):
    pass


async def execute_chat(db: Session, req: ChatRequest, user_id: str | None, sink: Sink | None = None,
                       title: str | None = None) -> ChatResponse:
    """Run one orchestrated request for `user_id`. Raises ConversationNotFound for foreign/missing ids."""
    conv = None
    if req.conversation_id:
        conv = db.get(Conversation, req.conversation_id)
        if conv is None or conv.user_id != user_id:
            raise ConversationNotFound(req.conversation_id)
    if conv is None:
        conv = Conversation(user_id=user_id,
                            title=(title or req.message.strip().splitlines()[0])[:80] or "New conversation")
        db.add(conv)
        db.commit()
    history = _history(db, conv.id)

    run = Run(id=new_id(), user_id=user_id, conversation_id=conv.id, request=req.message[:4000])
    db.add(run)
    db.add(Message(conversation_id=conv.id, run_id=run.id, role="user", content=req.message, agent="user"))
    db.commit()

    events: list[dict[str, Any]] = []

    async def emit(event_type: str, data: dict[str, Any]) -> None:
        event = {"type": event_type, "run_id": run.id, "data": data, "ts": iso(now_utc())}
        events.append(event)
        db.add(RunEvent(run_id=run.id, user_id=user_id, type=event_type, data=dumps(data)))
        db.commit()
        if sink:
            try:
                await sink(event)
            except Exception:  # noqa: BLE001 - a dropped client must not abort the run
                log.debug("event sink failed", exc_info=True)

    provider = get_provider()
    started = time.perf_counter()
    await emit("run_started", {"conversation_id": conv.id, "request": req.message[:200],
                               "provider": provider.name, "model": provider.model})
    orchestrator = Orchestrator(provider, db, emit, run_id=run.id, conversation_id=conv.id, user_id=user_id,
                                provider_factory=get_provider)
    try:
        outcome = await orchestrator.run(req.message, req.agent, history)
    except asyncio.CancelledError:
        run.status, run.error, run.finished_at = "cancelled", "Cancelled by user.", datetime.now(UTC)
        db.add(Message(conversation_id=conv.id, run_id=run.id, role="assistant", agent="orchestrator",
                       content="⏹️ This task was cancelled before it finished. No further actions were taken."))
        db.commit()
        raise
    except Exception as exc:  # noqa: BLE001
        log.exception("Run %s crashed", run.id)
        outcome = RunOutcome(response=f"⚠️ The run failed unexpectedly ({type(exc).__name__}). Details were logged.",
                             primary_agent="general", agents=[], plan=[], status="failed", error=str(exc))

    db.add(Message(conversation_id=conv.id, run_id=run.id, role="assistant", content=outcome.response,
                   agent=outcome.primary_agent))
    run.status = outcome.status
    run.plan = dumps(outcome.plan)
    run.agents = ",".join(outcome.agents)
    run.tool_calls = outcome.tool_calls
    run.prompt_tokens = outcome.usage.get("prompt_tokens", 0)
    run.completion_tokens = outcome.usage.get("completion_tokens", 0)
    run.est_cost = round(run.prompt_tokens / 1000 * settings.llm_cost_input_per_1k
                         + run.completion_tokens / 1000 * settings.llm_cost_output_per_1k, 6)
    run.error = outcome.error[:2000]
    run.duration_ms = round((time.perf_counter() - started) * 1000, 1)
    run.finished_at = datetime.now(UTC)
    conv.updated_at = run.finished_at
    db.commit()
    record(db, "run.finished", f"run={run.id}; status={run.status}; agents={run.agents}; tools={run.tool_calls}",
           actor="orchestrator", user_id=user_id)

    await emit("final", {"response": outcome.response, "agent": outcome.primary_agent, "agents": outcome.agents,
                         "status": outcome.status, "pending_approvals": outcome.pending_approvals,
                         "duration_ms": run.duration_ms, "conversation_id": conv.id,
                         "usage": {"prompt_tokens": run.prompt_tokens, "completion_tokens": run.completion_tokens,
                                   "est_cost": run.est_cost}, "review": outcome.review})
    return ChatResponse(conversation_id=conv.id, run_id=run.id, response=outcome.response,
                        agent=outcome.primary_agent, agents=outcome.agents, status=outcome.status,
                        pending_approvals=outcome.pending_approvals, events=events)
