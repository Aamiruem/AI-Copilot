"""WebSocket endpoints.

Both sockets authenticate with the first message: {"type": "auth", "token": "<access token>"} (within 10 s).
Tokens are never placed in the URL, so they don't end up in proxy or server logs.

/ws/chat   — run a chat task and stream its orchestration events:
             client -> {"type": "chat", "message": "...", "agent": "auto", "conversation_id": null}
             server -> {"type": "<event>", "run_id", "data", "ts"} ... {"type": "final", ...}
/ws/events — live per-user feed: job status changes, job run events, notifications.
"""
import asyncio
import logging

import anyio

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from pydantic import ValidationError

from ..agents import AGENTS
from ..db import SessionLocal
from ..models import User
from ..schemas import ChatRequest
from ..security.auth import AuthError, user_from_token
from ..security.rate_limit import chat_limiter
from ..services.chat_service import ConversationNotFound, execute_chat
from ..services.events import bus

router = APIRouter()
log = logging.getLogger("copilot.ws")


async def _authenticate(ws: WebSocket) -> User | None:
    await ws.accept()
    try:
        msg = await asyncio.wait_for(ws.receive_json(), timeout=10)
    except (TimeoutError, WebSocketDisconnect, ValueError):
        await ws.close(code=4401)
        return None
    db = SessionLocal()
    try:
        if msg.get("type") != "auth":
            raise AuthError("Authenticate first.")
        user = user_from_token(db, msg.get("token"))
        db.expunge(user)
    except (AuthError, Exception) as exc:  # noqa: BLE001 - includes 503 when auth is unconfigured
        await ws.send_json({"type": "error", "data": {"message": str(getattr(exc, "detail", exc)) or "Unauthorized"}})
        await ws.close(code=4401)
        return None
    finally:
        db.close()
    await ws.send_json({"type": "ready", "data": {"user_id": user.id}})
    return user


@router.websocket("/ws/chat")
async def chat_socket(ws: WebSocket):
    user = await _authenticate(ws)
    if user is None:
        return
    try:
        while True:
            payload = await ws.receive_json()
            if payload.get("type") == "ping":
                await ws.send_json({"type": "pong"})
                continue
            if payload.get("type") != "chat":
                continue
            try:
                req = ChatRequest(message=payload.get("message", ""), agent=payload.get("agent") or "auto",
                                  conversation_id=payload.get("conversation_id"))
            except ValidationError:
                await ws.send_json({"type": "error", "data": {"message": "Invalid chat request."}})
                continue
            if req.agent != "auto" and req.agent not in AGENTS:
                await ws.send_json({"type": "error", "data": {"message": f"Unknown agent '{req.agent}'."}})
                continue
            if not chat_limiter.allow(f"user:{user.id}"):
                await ws.send_json({"type": "error", "data": {"message": "Rate limit exceeded."}})
                continue
            db = SessionLocal()
            try:
                await execute_chat(db, req, user.id, sink=ws.send_json)
            except ConversationNotFound:
                await ws.send_json({"type": "error", "data": {"message": "Conversation not found."}})
            finally:
                db.close()
    except WebSocketDisconnect:
        return
    except Exception:  # noqa: BLE001
        log.exception("Chat socket failed")
        try:
            await ws.close(code=1011)
        except RuntimeError:
            pass


@router.websocket("/ws/events")
async def events_socket(ws: WebSocket):
    user = await _authenticate(ws)
    if user is None:
        return
    queue = bus.subscribe(user.id)
    try:
        # Structured concurrency (anyio task group): when either side ends, the other is cancelled
        # cooperatively, and server shutdown cancellation propagates cleanly.
        async with anyio.create_task_group() as tg:

            async def pump() -> None:
                while True:
                    await ws.send_json(await queue.get())

            async def drain() -> None:  # keep reading so disconnects are noticed; answer pings
                try:
                    while True:
                        msg = await ws.receive_json()
                        if msg.get("type") == "ping":
                            await ws.send_json({"type": "pong"})
                except (WebSocketDisconnect, RuntimeError):
                    pass
                finally:
                    tg.cancel_scope.cancel()

            tg.start_soon(pump)
            tg.start_soon(drain)
    finally:
        bus.unsubscribe(user.id, queue)
