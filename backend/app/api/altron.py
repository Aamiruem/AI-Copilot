"""ALTRON API: its own settings, conversations, memory, execution log and a status made of real checks.
Answers themselves come from /api/jarvis/ask (mode advisor or commander), which uses this store."""

import time
from typing import Literal

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, text
from sqlalchemy.orm import Session

from ..db import get_db
from ..jarvis import altron_core, brain, engines, voice
from ..llm.providers import setup_problem
from ..models import (AltronChat, AltronLog, AltronMemory, AltronTurn, Memory, User, Workflow, dumps, iso, loads,
                      now_utc)
from ..security.auth import current_user
from ..security.secret_text import REFUSAL, looks_secret
from ..services import control
from ..services.audit import record
from ..security.rate_limit import RateLimiter
from ..tools import ToolError, web
from .jarvis import VoicePrefs, _own

router = APIRouter(prefix="/api/altron", tags=["altron"])
page_limiter = RateLimiter(20)


# ------------------------------------------------------------------ settings
class AltronVoice(VoicePrefs):
    wake_word: str = Field(default="altron", min_length=2, max_length=60, pattern=r"^[A-Za-z][A-Za-z ,]*$")


class SettingsIn(BaseModel):
    voice: AltronVoice | None = None
    paused: bool | None = None
    keep_history: bool | None = None


def _settings(s) -> dict:
    return {"voice": brain.voice_prefs(s), "paused": s.paused, "keep_history": s.keep_history}


@router.get("/settings")
def get_settings(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return _settings(altron_core.settings_of(db, user.id))


@router.put("/settings")
def put_settings(req: SettingsIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    s = altron_core.settings_of(db, user.id)
    if req.voice is not None:
        s.voice_prefs = dumps(req.voice.model_dump())
    if req.keep_history is not None:
        s.keep_history = req.keep_history
    changed = req.paused is not None and req.paused != s.paused
    if changed:
        s.paused = req.paused
    s.updated_at = now_utc()
    db.commit()
    if changed:
        word = "switched off" if s.paused else "switched on"
        record(db, "altron.power", word, user.email, user.id)
        altron_core.log(db, user.id, "security", f"ALTRON {word}")
    return _settings(s)


# ------------------------------------------------------------------ status: every line is measured now
@router.get("/status")
def status(user: User = Depends(current_user), db: Session = Depends(get_db)):
    t = time.perf_counter()
    db.execute(text("SELECT 1"))
    db_ms = round((time.perf_counter() - t) * 1000, 1)
    cloud = engines.cloud_provider()
    local, _ = ([], "") if cloud else engines.local_models()
    brain_now = (f"{cloud.name} · {cloud.model}" if cloud else f"{local[0]['name']} on this computer" if local
                 else setup_problem() or "No AI model is connected.")

    def count(model, *where) -> int:
        return db.query(func.count(model.id)).filter(model.user_id == user.id, *where).scalar() or 0

    sched = next(w for w in control.workers() if w["name"] == "workflows")
    return {
        "database": {"ok": True, "ms": db_ms},
        "brain": {"ok": bool(cloud or local), "detail": brain_now},
        "voice": {"ok": voice.available(),
                  "detail": "Natural voice ready" if voice.available() else "Only the browser's own voice"},
        "automation": {"ok": sched["state"] == "running", "detail": f"Scheduler {sched['state']}",
                       "active": count(Workflow, Workflow.enabled.is_(True)),
                       "scheduled": count(Workflow, Workflow.enabled.is_(True), Workflow.trigger != "manual")},
        "paused": altron_core.settings_of(db, user.id).paused,
        "counts": {"chats": count(AltronChat), "memories": count(AltronMemory), "log": count(AltronLog)},
    }


# ------------------------------------------------------------------ conversations
class ChatIn(BaseModel):
    title: str = Field(default="", max_length=120)


class TurnIn(BaseModel):
    question: str = Field(min_length=1, max_length=8000)
    reply: str = Field(default="", max_length=60000)
    data: dict = Field(default_factory=dict)  # topic, actions that ran, sources: shown again when the chat is opened


def _chat(c: AltronChat) -> dict:
    return {"id": c.id, "title": c.title or "New conversation", "created_at": iso(c.created_at),
            "updated_at": iso(c.updated_at)}


def _turn(t: AltronTurn) -> dict:
    return {"id": t.id, "question": t.question, "reply": t.reply, "data": loads(t.data, {}),
            "created_at": iso(t.created_at)}


@router.get("/chats")
def list_chats(q: str = Query(default="", max_length=200), user: User = Depends(current_user),
               db: Session = Depends(get_db)):
    rows = db.query(AltronChat).filter(AltronChat.user_id == user.id)
    if q.strip():
        has = db.query(AltronTurn.chat_id).filter(
            AltronTurn.user_id == user.id,
            or_(AltronTurn.question.icontains(q.strip(), autoescape=True),
                AltronTurn.reply.icontains(q.strip(), autoescape=True)))
        rows = rows.filter(or_(AltronChat.title.icontains(q.strip(), autoescape=True), AltronChat.id.in_(has)))
    return [_chat(c) for c in rows.order_by(AltronChat.updated_at.desc()).limit(200)]


@router.post("/chats", status_code=201)
def new_chat(req: ChatIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = AltronChat(user_id=user.id, title=altron_core.safe(req.title.strip()))
    db.add(c)
    db.commit()
    return _chat(c)


@router.get("/chats/{cid}")
def get_chat(cid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = _own(db, AltronChat, user, cid)
    last = (db.query(AltronTurn).filter(AltronTurn.chat_id == c.id).order_by(AltronTurn.created_at.desc())
            .limit(200).all())
    return {**_chat(c), "turns": [_turn(t) for t in reversed(last)]}


@router.patch("/chats/{cid}")
def rename_chat(cid: str, req: ChatIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = _own(db, AltronChat, user, cid)
    if not req.title.strip():
        raise HTTPException(422, "Give the conversation a name.")
    c.title = altron_core.safe(req.title.strip())
    db.commit()
    return _chat(c)


@router.delete("/chats/{cid}")
def delete_chat(cid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = _own(db, AltronChat, user, cid)
    db.query(AltronTurn).filter(AltronTurn.chat_id == c.id).delete(synchronize_session=False)
    db.delete(c)
    db.commit()
    return {"deleted": cid}


@router.post("/chats/{cid}/turns", status_code=201)
def add_turn(cid: str, req: TurnIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = _own(db, AltronChat, user, cid)
    if not altron_core.settings_of(db, user.id).keep_history:
        raise HTTPException(409, "Saving conversations is switched off in ALTRON's settings.")
    data = altron_core.safe(dumps(req.data))
    t = AltronTurn(user_id=user.id, chat_id=c.id, question=altron_core.safe(req.question),
                   reply=altron_core.safe(req.reply), data=data if len(data) <= 40000 and data.startswith("{") else "{}")
    db.add(t)
    c.title = c.title or t.question[:80]
    c.updated_at = now_utc()
    db.commit()
    return _turn(t)


@router.delete("/chats/{cid}/turns/{tid}")
def delete_turn(cid: str, tid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    t = _own(db, AltronTurn, user, tid)
    if t.chat_id != cid:
        raise HTTPException(404, "Not found.")
    db.delete(t)
    db.commit()
    return {"deleted": tid}


# ------------------------------------------------------------------ browser: the words of a public web page
class PageIn(BaseModel):
    url: str = Field(min_length=4, max_length=2000)


@router.post("/page")
async def read_page(req: PageIn, user: User = Depends(current_user)):
    """Public pages only: web.safe_get refuses private addresses, also after a redirect."""
    if not page_limiter.allow(f"altron-page:{user.id}"):
        raise HTTPException(429, "Too many pages at once. Give me a moment.")
    url = req.url.strip()
    try:
        r = await web.safe_get(url if "://" in url else f"https://{url}")
    except ToolError as e:
        raise HTTPException(422, str(e)) from e
    except (httpx.HTTPError, httpx.InvalidURL, ValueError) as e:
        raise HTTPException(502, "That page did not answer.") from e
    kind = r.headers.get("content-type", "")
    if r.status_code >= 400:
        raise HTTPException(502, f"The page answered with error {r.status_code}.")
    if "html" in kind:
        title, words = web.html_to_text(r.text)
    elif kind.startswith("text/") or "json" in kind:
        title, words = "", r.text
    else:
        raise HTTPException(422, "That address is a file, not a page with text.")
    if not words:
        raise HTTPException(422, "I found no text on that page. It may need a sign-in or build itself with scripts.")
    return {"url": str(r.url), "title": title[:200], "text": words[:16000], "cut": len(words) > 16000}


# ------------------------------------------------------------------ memory
class MemoryIn(BaseModel):
    content: str = Field(min_length=3, max_length=2000)
    kind: Literal["fact", "preference", "instruction"] = "fact"


def _memory(m: AltronMemory) -> dict:
    return {"id": m.id, "kind": m.kind, "content": m.content, "created_at": iso(m.created_at)}


def _remember(db: Session, user: User, kind: str, content: str) -> AltronMemory | None:
    """None when ALTRON already knows it."""
    altron_core.settings_of(db, user.id)  # first use copies the notes that exist already; do that before adding one
    if db.query(AltronMemory).filter(AltronMemory.user_id == user.id, AltronMemory.content == content).first():
        return None
    m = AltronMemory(user_id=user.id, kind=kind, content=content)
    db.add(m)
    return m


@router.get("/memories")
def list_memories(user: User = Depends(current_user), db: Session = Depends(get_db)):
    altron_core.settings_of(db, user.id)
    return [_memory(m) for m in db.query(AltronMemory).filter(AltronMemory.user_id == user.id)
            .order_by(AltronMemory.created_at.desc())]


@router.post("/memories", status_code=201)
def add_memory(req: MemoryIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if looks_secret(req.content):
        raise HTTPException(422, REFUSAL)
    m = _remember(db, user, req.kind, req.content.strip())
    if m is None:
        raise HTTPException(409, "ALTRON already remembers that.")
    db.commit()
    return _memory(m)


@router.post("/memories/import")
def import_memories(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Copy the notes JARVIS and the app keep into ALTRON's memory; those stay as they are."""
    n = 0
    for m in db.query(Memory).filter(Memory.user_id == user.id).all():
        n += _remember(db, user, m.kind, m.content) is not None
    db.commit()
    return {"added": n}


@router.put("/memories/{mid}")
def edit_memory(mid: str, req: MemoryIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    m = _own(db, AltronMemory, user, mid)
    if looks_secret(req.content):
        raise HTTPException(422, REFUSAL)
    m.kind, m.content = req.kind, req.content.strip()
    db.commit()
    return _memory(m)


@router.delete("/memories/{mid}")
def delete_memory(mid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    db.delete(_own(db, AltronMemory, user, mid))
    db.commit()
    return {"deleted": mid}


# ------------------------------------------------------------------ execution log
class LogIn(BaseModel):
    kind: Literal["answer", "action", "approval", "voice", "error", "stop"]
    title: str = Field(min_length=1, max_length=4000)
    detail: str = Field(default="", max_length=8000)
    ok: bool = True
    ms: int = Field(default=0, ge=0, le=86_400_000)


def _line(r: AltronLog) -> dict:
    return {"id": r.id, "kind": r.kind, "title": r.title, "detail": r.detail, "ok": r.ok, "ms": r.ms,
            "created_at": iso(r.created_at)}


@router.get("/log")
def list_log(kind: str = Query(default="", max_length=12), q: str = Query(default="", max_length=200),
             limit: int = Query(default=200, ge=1, le=1000), user: User = Depends(current_user),
             db: Session = Depends(get_db)):
    rows = db.query(AltronLog).filter(AltronLog.user_id == user.id)
    if kind == "failed":
        rows = rows.filter(AltronLog.ok.is_(False))
    elif kind:
        rows = rows.filter(AltronLog.kind == kind)
    if q.strip():
        rows = rows.filter(or_(AltronLog.title.icontains(q.strip(), autoescape=True),
                               AltronLog.detail.icontains(q.strip(), autoescape=True)))
    return [_line(r) for r in rows.order_by(AltronLog.created_at.desc()).limit(limit)]


@router.post("/log", status_code=201)
def add_log(req: LogIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return _line(altron_core.log(db, user.id, req.kind, req.title, req.detail, req.ok, req.ms))


@router.delete("/log")
def clear_log(user: User = Depends(current_user), db: Session = Depends(get_db)):
    n = db.query(AltronLog).filter(AltronLog.user_id == user.id).delete(synchronize_session=False)
    db.commit()
    record(db, "altron.log_cleared", f"{n} lines", user.email, user.id)
    return {"deleted": n}
