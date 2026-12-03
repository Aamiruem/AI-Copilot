"""AI Chat page services: real capability status, projects, read-only share links and saved responses.

Every query is scoped to the signed-in user. The one public endpoint (GET /api/shared/{token}) only serves a
conversation its owner explicitly shared, only while the link exists, and never returns ids or the owner.
"""
import asyncio
import re
import secrets

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..agents import AGENTS
from ..config import settings
from ..db import get_db
from ..jarvis import vision
from ..jarvis import voice as neural_voice
from ..llm import get_provider
from ..models import Conversation, Message, SavedResponse, User, iso, now_utc
from ..security.auth import current_user
from ..security.rate_limit import RateLimiter
from ..services import chat_models
from ..services.audit import record
from ..tools import REGISTRY

router = APIRouter(prefix="/api", tags=["ai-chat"])
shared_limiter = RateLimiter(60)  # public share-link reads per IP per minute


def _owned_conversation(db: Session, conversation_id: str, user: User) -> Conversation:
    conv = db.get(Conversation, conversation_id)
    if conv is None or conv.user_id != user.id:
        raise HTTPException(404, "Conversation not found")
    return conv


# ------------------------------------------------------------ capabilities
def _cap(available: bool, detail: str, setup: str = "") -> dict:
    return {"available": bool(available), "detail": detail, "setup": "" if available else setup}


@router.get("/chat/capabilities")
async def capabilities(user: User = Depends(current_user)):
    """What the chat can really do on this server right now. The chat page shows a tool as available only when
    this says so, and shows the setup step otherwise."""
    provider = get_provider()
    models = await chat_models.listing()
    vis = await asyncio.to_thread(vision.status)
    search_ok = settings.search_provider == "duckduckgo" or (
        settings.search_provider == "tavily" and bool(settings.tavily_api_key))
    python_ok = "run_python" in REGISTRY
    auto_run = "run_python" in settings.auto_approve_set
    vision_model = vis.get("local_model") or vis.get("cloud_model") or ""
    return {
        "model": {
            "available": provider.available, "provider": provider.name if provider.available else "demo",
            "default": models.get("default"), "models": models.get("models", []), "note": models.get("note", ""),
        },
        "tools": {
            "web_search": _cap(search_ok, settings.search_provider if search_ok else "Not configured",
                               "Set SEARCH_PROVIDER=duckduckgo (no key) or tavily with TAVILY_API_KEY."),
            "deep_research": _cap(search_ok and provider.available, "Multi-search report with sources",
                                  "Needs a language model and web search."),
            "file_analysis": _cap(True, "PDF, Word, Excel, PowerPoint, CSV, text and Markdown"),
            "data_analysis": _cap(True, "Tables, statistics and charts"),
            "code_execution": _cap(python_ok, "Runs Python in a sandbox" + (
                "" if auto_run else " after you approve each run"), "The run_python tool is not installed."),
            "document_creation": _cap(provider.available, "Documents and slide decks",
                                      "Needs a language model."),
            "translation": _cap(provider.available, "Any of 24 languages", "Needs a language model."),
            "math": _cap(True, "Step-by-step with LaTeX"),
            "diagrams": _cap(True, "Mermaid flowcharts, sequences, mind maps"),
            "vision": _cap(bool(vis.get("available")), vision_model or "On-device text reading only",
                           vis.get("hint") or "Connect a vision-capable model."),
            "image_generation": _cap(False, "Not connected",
                                     "No image-generation provider is connected to this server yet."),
            "neural_voice": _cap(neural_voice.available(), "Neural text-to-speech",
                                 "pip install edge-tts in the backend to enable neural voices."),
            "speech_to_text": _cap(True, "Whisper, on your device"),
        },
    }


# ----------------------------------------------------------------- projects
@router.get("/chat/projects")
def projects(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """The user's project names with how many active conversations each holds."""
    rows = (db.query(Conversation.project, func.count(Conversation.id))
            .filter(Conversation.user_id == user.id, Conversation.project.isnot(None),
                    Conversation.archived.is_(False))
            .group_by(Conversation.project).order_by(Conversation.project).all())
    return [{"name": name, "count": n} for name, n in rows if name]


# -------------------------------------------------------------- share links
@router.post("/conversations/{conversation_id}/share")
def share(conversation_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Create (or return the existing) read-only link to a conversation."""
    conv = _owned_conversation(db, conversation_id, user)
    if not conv.share_token:
        conv.share_token = secrets.token_urlsafe(24)
        conv.shared_at = now_utc()
        db.commit()
        record(db, "conversation.shared", f"id={conv.id}", actor=user.email, user_id=user.id)
    return {"token": conv.share_token, "shared_at": iso(conv.shared_at)}


@router.delete("/conversations/{conversation_id}/share")
def unshare(conversation_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Revoke the link: anyone holding it loses access immediately."""
    conv = _owned_conversation(db, conversation_id, user)
    if conv.share_token:
        conv.share_token, conv.shared_at = None, None
        db.commit()
        record(db, "conversation.unshared", f"id={conv.id}", actor=user.email, user_id=user.id)
    return {"shared": False}


@router.get("/shared/{token}")
def shared(token: str, request: Request, db: Session = Depends(get_db)):
    """Public, read-only view of a shared conversation (no sign-in). Only the title and the messages."""
    ip = request.client.host if request.client else "unknown"
    if not shared_limiter.allow(f"shared:{ip}"):
        raise HTTPException(429, "Too many requests. Try again in a minute.")
    if not re.fullmatch(r"[A-Za-z0-9_-]{16,64}", token):
        raise HTTPException(404, "This link is not valid or was turned off.")
    conv = db.query(Conversation).filter(Conversation.share_token == token).first()
    if conv is None:
        raise HTTPException(404, "This link is not valid or was turned off.")
    names = {a.id: a.name for a in AGENTS.values()}
    return {"title": conv.title, "shared_at": iso(conv.shared_at), "app": settings.app_name,
            "messages": [{"role": m.role, "content": m.content, "created_at": iso(m.created_at),
                          "agent": names.get(m.agent, settings.app_name) if m.role == "assistant" else ""}
                         for m in conv.messages]}


# --------------------------------------------------------- saved responses
def _saved_row(s: SavedResponse) -> dict:
    return {"id": s.id, "message_id": s.message_id, "conversation_id": s.conversation_id, "title": s.title,
            "content": s.content, "agent": s.agent, "created_at": iso(s.created_at)}


class SaveIn(BaseModel):
    message_id: str = Field(min_length=1, max_length=36)
    title: str = Field(default="", max_length=200)


@router.get("/chat/saved")
def saved_list(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = (db.query(SavedResponse).filter(SavedResponse.user_id == user.id)
            .order_by(SavedResponse.created_at.desc()).limit(300).all())
    return [_saved_row(s) for s in rows]


@router.post("/chat/saved", status_code=201)
def save_response(req: SaveIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Save a copy of one of the user's answers (saving the same answer twice returns the first copy)."""
    msg = db.get(Message, req.message_id)
    if msg is None or msg.role != "assistant" or msg.conversation.user_id != user.id:
        raise HTTPException(404, "Message not found")
    existing = db.query(SavedResponse).filter(SavedResponse.user_id == user.id,
                                              SavedResponse.message_id == msg.id).first()
    if existing:
        return _saved_row(existing)
    first_line = re.sub(r"[#*_`>]+", "", msg.content.strip().split("\n", 1)[0]).strip()
    item = SavedResponse(user_id=user.id, message_id=msg.id, conversation_id=msg.conversation_id,
                         title=(req.title.strip() or first_line or msg.conversation.title)[:200],
                         content=msg.content, agent=msg.agent)
    db.add(item)
    db.commit()
    return _saved_row(item)


@router.delete("/chat/saved")
def unsave_all(confirm: str = "", user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Delete every saved response (privacy settings). Requires ?confirm=delete-all."""
    if confirm != "delete-all":
        raise HTTPException(400, "Add ?confirm=delete-all to delete every saved response.")
    n = db.query(SavedResponse).filter(SavedResponse.user_id == user.id).delete()
    db.commit()
    record(db, "saved_responses.deleted_all", f"count={n}", actor=user.email, user_id=user.id)
    return {"deleted": n}


@router.delete("/chat/saved/{saved_id}")
def unsave(saved_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    item = db.get(SavedResponse, saved_id)
    if item is None or item.user_id != user.id:
        raise HTTPException(404, "Saved response not found")
    db.delete(item)
    db.commit()
    return {"deleted": saved_id}
