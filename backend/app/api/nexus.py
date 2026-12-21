"""Alexa (Nexus): the Alexa page's API.

Alexa runs on the same engine as ULTRON and JIWA (command router, execution modes, memory, knowledge base,
multitasking) with its own identity. On top of that this module adds what the Alexa brief asks for: wake-word
handling ("Alexa", "Hey Nexus", "Hello Nexus"), reminders at a clock time ("remind me tomorrow at 9 AM to ..."),
saved as tasks and read back before Alexa says they exist, and a dashboard built only from the user's own records.
Nothing here is sample data.
"""
from __future__ import annotations

import json
import re
from collections import Counter
from datetime import UTC, date, datetime, time, timedelta

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import StreamingResponse
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..jarvis import brain, computer, engines, voice
from ..models import (Approval, Conversation, Job, KnowledgeDoc, Memory, Message, Notification, Task, UltronLog, User,
                      iso)
from ..security.auth import current_user
from ..services import control
from ..ultron import boot, commands
from .ultron import CommandIn, _history, _host, _limit, stream_reply

router = APIRouter(prefix="/api/nexus", tags=["alexa"])

WAKE = re.compile(r"^\s*(?:(?:hey|hello|hi|ok|okay)\s+)?(?:alexa|nexus)\b[\s,!?.:-]*", re.I)
DAYS = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
_DAY = r"(?P<day>day after tomorrow|today|tonight|tomorrow|(?:on\s+|next\s+)?(?:" + "|".join(DAYS) + r"))\b"
_TIME = r"(?P<h>\d{1,2})(?:[:.](?P<m>\d{2}))?\s*(?P<ap>[ap]\.?m\.?(?![a-z]))?"
# "tomorrow at 9 am" and "at 6 pm tomorrow": the longer match wins, so neither half is lost
_WHEN = (re.compile(rf"\b{_DAY}(?:\s+(?:at\s+)?{_TIME})?", re.I), re.compile(rf"\bat\s+{_TIME}(?:\s+{_DAY})?", re.I))
REMIND = re.compile(r"^(?:please\s+)?(?:set\s+a\s+reminder|remind\s+me|add\s+a\s+reminder)\b[\s,:]*(?P<rest>.+)$", re.I)
SWAP = {"my": "your", "me": "you", "i": "you", "myself": "yourself", "mine": "yours"}


def strip_wake(text: str) -> str:
    """ "Hey Nexus, open Chrome" -> "open Chrome". The wake word alone becomes ""."""
    return WAKE.sub("", text or "", count=1).strip()


def _second_person(text: str) -> str:
    return re.sub(r"\b(my|me|i|myself|mine)\b", lambda m: SWAP[m.group(1).lower()], text, flags=re.I)


def parse_reminder(text: str, now_local: datetime) -> dict | None:
    """ "remind me tomorrow at 9 AM to prepare for my interview" -> {title, due_local}. None when there is no clock
    time or day in it (then "remind me to X in 10 minutes" goes to the existing timer skill)."""
    m = REMIND.match(text.strip().rstrip(".!"))
    if not m:
        return None
    rest = m.group("rest")
    if re.search(r"\bin\s+\d+\s*(?:sec|min|hour|hr)", rest, re.I):
        return None
    found = [m for rx in _WHEN if (m := rx.search(rest))]
    if not found:
        return None
    w = max(found, key=lambda m: m.end() - m.start())
    g = w.groupdict()
    day = re.sub(r"^(?:on|next)\s+", "", (g.get("day") or "").lower()).strip()
    hour, minute, ap = g.get("h"), g.get("m"), (g.get("ap") or "").replace(".", "").lower()
    if hour is not None:
        hour, minute = int(hour), int(minute or 0)
        if hour > 23 or minute > 59 or (ap and not 1 <= hour <= 12):
            return None
        if ap == "pm" and hour < 12:
            hour += 12
        elif ap == "am" and hour == 12:
            hour = 0
        elif not ap and day == "tonight" and hour < 12:
            hour += 12
    else:
        hour, minute = (20, 0) if day == "tonight" else (9, 0)
    today = now_local.date()
    if day in ("", "today", "tonight"):
        target = today
    elif day == "tomorrow":
        target = today + timedelta(days=1)
    elif day == "day after tomorrow":
        target = today + timedelta(days=2)
    else:
        ahead = (DAYS.index(day) - today.weekday()) % 7 or 7
        target = today + timedelta(days=ahead)
    due = datetime.combine(target, time(hour, minute))
    if due <= now_local.replace(tzinfo=None):
        if day:  # "today at 8 am" said at 10 am: in the past, so say so instead of guessing
            return {"title": "", "due_local": due, "past": True}
        due += timedelta(days=1)  # "at 7" said at 8 pm: tomorrow at 7
    title = (rest[:w.start()] + " " + rest[w.end():]).strip(" ,.")
    title = re.sub(r"^(?:to|that|about)\s+", "", title, flags=re.I).strip(" ,.")
    if not title:
        return None
    return {"title": _second_person(title)[:300], "due_local": due, "past": False}


def _when_text(due_local: datetime, now_local: datetime) -> str:
    clock = due_local.strftime("%I:%M %p").lstrip("0")
    if due_local.date() == now_local.date():
        return f"today at {clock}"
    if due_local.date() == now_local.date() + timedelta(days=1):
        return f"tomorrow at {clock}"
    return f"{due_local:%A %d %B} at {clock}"


def save_reminder(db: Session, user: User, text: str) -> dict | None:
    """A reminder request becomes a task with a due time, read back from the database before Alexa confirms it."""
    tz = brain.get_settings(db, user.id).tz_offset_min
    now_local = datetime.now(UTC) + timedelta(minutes=tz)
    r = parse_reminder(text, now_local)
    if r is None:
        return None
    if r["past"]:
        return {"kind": "chat", "status": "failed", "hud": "", "reply": (
            f"That time, {_when_text(r['due_local'], now_local)}, has already passed. Tell me a later time.")}
    due_utc = (r["due_local"] - timedelta(minutes=tz)).replace(tzinfo=UTC)
    task = Task(user_id=user.id, title=r["title"], due=due_utc.isoformat(), created_by="alexa",
                notes=f"Set by voice: {text[:200]}")
    db.add(task)
    db.commit()
    saved = db.get(Task, task.id)
    if not saved:
        return {"kind": "chat", "status": "failed", "hud": "", "reply": "I could not save that reminder. Try again."}
    when = _when_text(r["due_local"], now_local)
    return {"kind": "chat", "status": "done", "hud": "", "reply": f"Done. I'll remind you to {saved.title} {when}. "
            "It is saved in your reminders.", "reminder": {"id": saved.id, "title": saved.title, "due": saved.due},
            "actions": [{"type": "reminder", "id": saved.id, "title": saved.title, "due": saved.due}]}


def _greeting(user: User, tz: int, model: str) -> str:
    hour = (datetime.now(UTC) + timedelta(minutes=tz)).hour
    part = "Good morning" if hour < 12 else "Good afternoon" if hour < 17 else "Good evening"
    name = boot.first_name(user)
    who = f"{part}{', ' + name if name != 'Sir' else ''}. I'm Alexa, your personal AI assistant."
    if not model:
        return f"{who} I can run instant commands now; connect a language model on the AI Models page for full answers."
    return f"{who} How can I help you today?"


def _model() -> str:
    cloud = engines.cloud_provider()
    if cloud:
        return getattr(cloud, "model", "") or "cloud model"
    local, _ = engines.local_models()
    return local[0]["name"] if local else ""


@router.get("/boot")
def boot_view(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Alexa's greeting and the model it answers with. Read-only."""
    s = brain.get_settings(db, user.id)
    model = _model()
    return {"owner": boot.first_name(user), "greeting": _greeting(user, s.tz_offset_min, model), "model": model,
            "voice": brain.voice_prefs(s)}


def _aware(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


def _due(text: str) -> datetime | None:
    try:
        d = datetime.fromisoformat((text or "").replace("Z", "+00:00"))
    except ValueError:
        return None
    return d if d.tzinfo else d.replace(tzinfo=UTC)


@router.get("/dashboard")
def dashboard(request: Request, days: int = Query(14, ge=7, le=30), user: User = Depends(current_user),
              db: Session = Depends(get_db)):
    """Everything on Alexa's dashboard, counted from this account's own records: requests to the assistants, work
    finished, memories, documents, reminders, approvals, recent activity and connected services."""
    tz = brain.get_settings(db, user.id).tz_offset_min
    shift = timedelta(minutes=tz)
    now = datetime.now(UTC)
    today = (now + shift).date()
    first = today - timedelta(days=days - 1)
    since = datetime.combine(first - timedelta(days=days), time.min, UTC) - shift  # this window and the one before

    def local_day(dt: datetime | None) -> date | None:
        dt = _aware(dt)
        return (dt + shift).date() if dt else None

    asks = [local_day(r[0]) for r in db.query(UltronLog.created_at)
            .filter(UltronLog.user_id == user.id, UltronLog.created_at >= since)]
    asks += [local_day(r[0]) for r in db.query(Message.created_at).join(Conversation)
             .filter(Conversation.user_id == user.id, Message.role == "user", Message.created_at >= since)]
    done = [local_day(r[0]) for r in db.query(Job.finished_at)
            .filter(Job.user_id == user.id, Job.status == "completed", Job.finished_at >= since)]
    done += [local_day(r[0]) for r in db.query(Task.done_at)
             .filter(Task.user_id == user.id, Task.status == "done", Task.done_at >= since)]
    a_count, d_count = Counter(asks), Counter(done)
    window = [first + timedelta(days=i) for i in range(days)]
    before = [first - timedelta(days=days - i) for i in range(days)]
    series = [{"day": d.isoformat(), "requests": a_count[d], "finished": d_count[d]} for d in window]
    prev = {"requests": sum(a_count[d] for d in before), "finished": sum(d_count[d] for d in before)}

    open_tasks = db.query(Task).filter(Task.user_id == user.id, Task.status != "done").all()
    timed = sorted(((t, _due(t.due)) for t in open_tasks if _due(t.due)), key=lambda x: x[1])
    reminders = [{"id": t.id, "title": t.title, "due": d.isoformat(), "overdue": d < now, "by": t.created_by}
                 for t, d in timed[:8]]

    jobs = dict(db.query(Job.status, func.count()).filter(Job.user_id == user.id).group_by(Job.status).all())
    kinds = Counter(k for (k,) in db.query(UltronLog.kind).filter(UltronLog.user_id == user.id,
                                                                   UltronLog.created_at >= since + timedelta(days=days)))
    top = kinds.most_common(5)
    other = sum(kinds.values()) - sum(n for _, n in top)
    by_kind = [{"kind": k or "chat", "count": n} for k, n in top] + ([{"kind": "other", "count": other}] if other else [])

    recent = (db.query(UltronLog).filter(UltronLog.user_id == user.id)
              .order_by(UltronLog.created_at.desc()).limit(8).all())
    pc = computer.access(_host(request))
    model = _model()
    docs = db.query(KnowledgeDoc).filter(or_(KnowledgeDoc.user_id == user.id, KnowledgeDoc.user_id.is_(None))).count()
    services = [
        {"name": "Language model", "ok": bool(model), "detail": model or "not connected: AI Models page"},
        {"name": "Natural voice", "ok": voice.available(), "detail": "neural voice ready" if voice.available()
         else "browser voice in use"},
        {"name": "Knowledge base", "ok": docs > 0, "detail": f"{docs} document{'s' if docs != 1 else ''}"},
        {"name": "PC control", "ok": pc["enabled"], "detail": "this PC" if pc["enabled"] else pc["reason"]},
        {"name": "Echo skill", "ok": bool(settings.alexa_skill_id), "detail": "configured" if settings.alexa_skill_id
         else "not set up (docs/ALEXA.md)"},
        {"name": "Emergency stop", "ok": not control.is_halted(), "detail": "on: actions blocked"
         if control.is_halted() else "off"},
    ]
    return {
        "days": days, "today": today.isoformat(), "series": series,
        "totals": {"requests": sum(s["requests"] for s in series), "finished": sum(s["finished"] for s in series)},
        "previous": prev,
        "counts": {
            "memories": db.query(Memory).filter(Memory.user_id == user.id).count(),
            "documents": docs,
            "reminders": len(timed),
            "open_tasks": len(open_tasks),
            "approvals": db.query(Approval).filter(Approval.user_id == user.id, Approval.status == "pending").count(),
            "unread": db.query(Notification).filter(Notification.user_id == user.id,
                                                    Notification.read.is_(False)).count(),
            "running": jobs.get("running", 0) + jobs.get("queued", 0),
        },
        "jobs": [{"status": k, "count": jobs.get(k, 0)} for k in ("completed", "running", "queued", "failed",
                                                                  "cancelled") if jobs.get(k, 0)],
        "by_kind": by_kind,
        "reminders": reminders,
        "recent": [{"id": r.id, "at": iso(r.created_at), "text": r.text, "kind": r.kind, "status": r.status,
                    "source": r.source} for r in recent],
        "services": services,
    }


def _instant(db: Session, user: User, body: CommandIn) -> tuple[str, dict | None]:
    """The text without its wake word, and the answer when Alexa can give it at once (the wake word alone, or a
    reminder at a day or clock time). Both are written to the activity log like every other command."""
    text = strip_wake(body.text)
    if not text:
        out = {"kind": "wake", "status": "ok", "hud": "COGNITION", "reply": "Yes? I'm listening."}
    elif r := save_reminder(db, user, text):
        out = r
    else:
        return text, None
    commands._log(db, user.id, body.source, out["kind"] if out["kind"] == "wake" else "reminder", body.text,
                  out["reply"], "failed" if out["status"] == "failed" else "ok", out["hud"])
    return text, out


@router.post("/command")
async def command(body: CommandIn, request: Request, user: User = Depends(current_user),
                  db: Session = Depends(get_db)):
    _limit(user)
    text, out = _instant(db, user, body)
    if out:
        return out
    return await commands.handle(db, user, text, _host(request), body.source, _history(body), body.focus,
                                 commands.Live(spoken=body.source == "voice", persona="alexa"))


def _one(result: dict) -> StreamingResponse:
    async def lines():
        yield json.dumps({"type": "done", "result": result}, default=str) + "\n"

    return StreamingResponse(lines(), media_type="application/x-ndjson")


@router.post("/command/stream")
async def command_stream(body: CommandIn, request: Request, user: User = Depends(current_user),
                         db: Session = Depends(get_db)):
    """Same NDJSON stream as /api/ultron/command/stream, answered by Alexa. Reminders and the bare wake word answer
    at once with a single "done" line."""
    _limit(user)
    text, out = _instant(db, user, body)
    if out:
        return _one(out)
    return stream_reply(body.model_copy(update={"text": text}), user, _host(request), "alexa")
