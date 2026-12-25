"""Shared chat pipeline used by the REST endpoint, the WebSocket stream and background jobs."""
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
from . import chat_models
from .audit import record
from .chat_context import compose as compose_task

log = logging.getLogger("copilot.chat")

Sink = Callable[[dict[str, Any]], Awaitable[None]]

# Runs in progress in this process: run_id -> (user_id, task). Used by Stop (WebSocket "stop" / REST cancel).
ACTIVE_RUNS: dict[str, tuple[str | None, asyncio.Task]] = {}
STOPPED_NOTE = "⏹️ Stopped before finishing. No further actions were taken."


def _history(db: Session, conversation_id: str) -> list[dict[str, str]]:
    rows = (db.query(Message).filter(Message.conversation_id == conversation_id)
            .order_by(Message.created_at.desc()).limit(settings.history_messages).all())
    return [{"role": m.role, "content": m.content} for m in reversed(rows) if m.role in {"user", "assistant"}]


class ConversationNotFound(LookupError):
    pass


def cancel_run(run_id: str, user_id: str | None) -> bool:
    """Stop a run owned by `user_id`. Returns False when no such run is in progress in this process."""
    entry = ACTIVE_RUNS.get(run_id)
    if entry is None or entry[0] != user_id or entry[1].done():
        return False
    entry[1].cancel()
    return True


def _plain(text: str) -> str:
    """The question without the "📎 Attached: …" note the chat adds."""
    return text.split("\n\n📎 Attached:")[0].strip()


def _drop_last_exchange(db: Session, conv: Conversation, message: str, edit: bool = False) -> None:
    """Regenerate: remove the last user message (if it is this question) and everything after it.
    Edit: remove the last user message and its answer whatever the new text is."""
    msgs = list(conv.messages)
    last_user = next((i for i in range(len(msgs) - 1, -1, -1) if msgs[i].role == "user"), None)
    if last_user is None or (not edit and _plain(msgs[last_user].content) != _plain(message)):
        return
    for m in msgs[last_user:]:
        db.delete(m)
    db.commit()
    db.expire(conv, ["messages"])


async def execute_chat(db: Session, req: ChatRequest, user_id: str | None, sink: Sink | None = None,
                       title: str | None = None, interactive: bool = True) -> ChatResponse:
    """Run one orchestrated request for `user_id`. Raises ConversationNotFound for foreign/missing ids.

    interactive=False (background jobs) never stops to ask clarifying questions: nobody is there to answer.
    """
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
    else:
        if req.regenerate or req.edit:
            _drop_last_exchange(db, conv, req.message, edit=req.edit)
        if conv.archived:  # writing in an archived conversation brings it back
            conv.archived = False
            db.commit()
    history = _history(db, conv.id)
    # ask clarifying questions at most once in a row: if the last run asked, this message is the answer
    last_run = (db.query(Run.status).filter(Run.conversation_id == conv.id).order_by(Run.created_at.desc()).first()
                if req.conversation_id else None)
    allow_clarify = interactive and not (last_run and last_run[0] == "needs_clarification")

    run = Run(id=new_id(), user_id=user_id, conversation_id=conv.id, request=req.message[:4000])
    db.add(run)
    task_text, stored, _attached = compose_task(db, user_id, req)  # "+" menu: mode, attachments, photo, sources
    db.add(Message(conversation_id=conv.id, run_id=run.id, role="user", content=stored, agent="user"))
    db.commit()

    events: list[dict[str, Any]] = []
    streamed: list[str] = []  # the answer text streamed so far (kept if the user presses Stop)

    async def send(event: dict[str, Any]) -> None:
        if sink:
            try:
                await sink(event)
            except Exception:  # noqa: BLE001 - a dropped client must not abort the run
                log.debug("event sink failed", exc_info=True)

    async def emit(event_type: str, data: dict[str, Any]) -> None:
        event = {"type": event_type, "run_id": run.id, "data": data, "ts": iso(now_utc())}
        events.append(event)
        db.add(RunEvent(run_id=run.id, user_id=user_id, type=event_type, data=dumps(data)))
        db.commit()
        await send(event)

    async def on_token(text: str, reset: bool) -> None:
        # streamed tokens go to the live client only; the full answer is stored once, at the end
        if reset:
            streamed.clear()
        else:
            streamed.append(text)
        await send({"type": "token", "run_id": run.id, "data": {"reset": True} if reset else {"text": text}})

    chosen = req.model if req.model and req.model in await chat_models.allowed() else None
    provider = get_provider(chosen)
    started = time.perf_counter()
    task = asyncio.current_task()
    if task is not None:
        ACTIVE_RUNS[run.id] = (user_id, task)
    await emit("run_started", {"conversation_id": conv.id, "request": req.message[:200],
                               "provider": provider.name, "model": provider.model})
    roster = None
    if req.agent.startswith("ma-"):  # a Multi-Agent Control Center task: the 27-agent fleet, its permissions
        from ..fleet.service import build_roster

        roster = build_roster(db)
    orchestrator = Orchestrator(provider, db, emit, run_id=run.id, conversation_id=conv.id, user_id=user_id,
                                provider_factory=(lambda _m: provider) if chosen else get_provider,
                                language=req.language,
                                on_token=on_token if sink else None, roster=roster, auto_route=not chosen)
    try:
        outcome = await orchestrator.run(task_text, req.agent, history, allow_clarify=allow_clarify)
    except asyncio.CancelledError:
        db.rollback()
        partial = "".join(streamed).strip()
        stopped = Message(id=new_id(), conversation_id=conv.id, run_id=run.id, role="assistant",
                          agent="orchestrator", content=f"{partial}\n\n---\n{STOPPED_NOTE}" if partial else STOPPED_NOTE)
        db.add(stopped)
        run.status, run.error, run.finished_at = "cancelled", "Stopped by user.", datetime.now(UTC)
        run.duration_ms = round((time.perf_counter() - started) * 1000, 1)
        db.commit()
        record(db, "run.cancelled", f"run={run.id}", actor="user", user_id=user_id)
        try:  # tell the live client which message now holds the (partial) answer
            await emit("final", {"response": stopped.content, "agent": "orchestrator", "agents": [],
                                 "status": "cancelled", "pending_approvals": [], "duration_ms": run.duration_ms,
                                 "conversation_id": conv.id, "message_id": stopped.id, "usage": None})
        except Exception:  # noqa: BLE001
            log.debug("could not report cancellation", exc_info=True)
        raise
    except Exception as exc:  # noqa: BLE001
        log.exception("Run %s crashed", run.id)
        outcome = RunOutcome(response=f"⚠️ The run failed unexpectedly ({type(exc).__name__}). Details were logged.",
                             primary_agent="general", agents=[], plan=[], status="failed", error=str(exc))
    finally:
        ACTIVE_RUNS.pop(run.id, None)

    answer = Message(id=new_id(), conversation_id=conv.id, run_id=run.id, role="assistant",
                     content=outcome.response, agent=outcome.primary_agent)
    db.add(answer)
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
                         "duration_ms": run.duration_ms, "conversation_id": conv.id, "message_id": answer.id,
                         "usage": {"prompt_tokens": run.prompt_tokens, "completion_tokens": run.completion_tokens,
                                   "est_cost": run.est_cost}, "review": outcome.review,
                         "understanding": outcome.understanding,
                         "safety": outcome.safety["kind"] if outcome.safety else None})
    return ChatResponse(conversation_id=conv.id, run_id=run.id, message_id=answer.id, response=outcome.response,
                        agent=outcome.primary_agent, agents=outcome.agents, status=outcome.status,
                        pending_approvals=outcome.pending_approvals, events=events)
