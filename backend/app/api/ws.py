"""WebSocket endpoint that streams orchestration events live.

Protocol (JSON messages):
  client -> {"type": "auth", "api_key": "..."}            (must be first, within 10 s)
  server -> {"type": "ready"}
  client -> {"type": "chat", "message": "...", "agent": "auto", "conversation_id": null}
  server -> {"type": "<event>", "run_id": ..., "data": {...}, "ts": ...}   (many)
  server -> {"type": "final", ...}                         (end of run)
"""
import asyncio
import logging

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from pydantic import ValidationError

from ..agents import AGENTS
from ..db import SessionLocal
from ..schemas import ChatRequest
from ..security.auth import verify_key
from ..security.rate_limit import chat_limiter
from ..services.chat_service import execute_chat

router = APIRouter()
log = logging.getLogger("copilot.ws")


@router.websocket("/ws/chat")
async def chat_socket(ws: WebSocket):
    await ws.accept()
    try:
        auth = await asyncio.wait_for(ws.receive_json(), timeout=10)
    except (TimeoutError, WebSocketDisconnect, ValueError):
        await ws.close(code=4401)
        return
    if auth.get("type") != "auth" or not verify_key(auth.get("api_key")):
        await ws.send_json({"type": "error", "data": {"message": "Unauthorized"}})
        await ws.close(code=4401)
        return
    await ws.send_json({"type": "ready"})

    client = f"ws:{ws.client.host if ws.client else 'unknown'}"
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
            if not chat_limiter.allow(client):
                await ws.send_json({"type": "error", "data": {"message": "Rate limit exceeded."}})
                continue
            db = SessionLocal()
            try:
                await execute_chat(db, req, sink=ws.send_json)
            finally:
                db.close()
    except WebSocketDisconnect:
        return
    except Exception:  # noqa: BLE001
        log.exception("WebSocket session failed")
        try:
            await ws.close(code=1011)
        except RuntimeError:
            pass
