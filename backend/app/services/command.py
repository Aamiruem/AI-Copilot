"""Command understanding for the Command Center: one sentence (typed or spoken) -> a real operation.

Control intents are recognised deterministically (fast, predictable, tolerant of misspellings and a few Hindi
words) and executed on the real task queue. Everything else is a normal request for the orchestrator, which plans
it, picks agents and tools, and asks for approval before risky actions.
"""
from __future__ import annotations

import difflib
import re
from datetime import UTC, datetime, timedelta

from sqlalchemy.orm import Session

from ..models import Conversation, Job, Task
from . import control

WAKE = ("hey", "hi", "ok", "okay", "please", "jarvis", "altron", "aamir", "aamir ai")
VERBS = {
    "stop": "stop", "cancel": "stop", "abort": "stop", "halt": "stop", "kill": "stop", "terminate": "stop",
    "pause": "pause", "hold": "pause",
    "resume": "continue", "continue": "continue", "unpause": "continue",
    "retry": "retry", "rerun": "retry",
    "status": "status", "progress": "status",
    "remind": "remind",
    "open": "open", "show": "open", "goto": "open",
}
HINDI = {"रोको": "stop", "रुको": "stop", "बंद": "stop", "जारी": "continue", "स्थिति": "status", "याद": "remind"}
PAGES = {
    "dashboard": "overview", "overview": "overview", "home": "overview", "chat": "workspace", "ai chat": "workspace",
    "tasks": "jobs", "background tasks": "jobs", "automation": "jobs", "jobs": "jobs", "reminders": "tasks",
    "approvals": "approvals", "knowledge": "knowledge", "knowledge base": "knowledge", "memory": "memory",
    "agents": "agents", "ai agents": "agents", "control center": "control", "control": "control",
    "command center": "command", "notifications": "notifications", "settings": "settings", "analytics": "analytics",
    "ml studio": "ml", "machine learning": "ml", "support": "support", "social": "social", "social media": "social",
    "travel": "travel", "bookings": "travel-bookings", "my bookings": "travel-bookings", "flights": "travel-search",
    "help": "help", "profile": "profile", "activity log": "audit", "audit": "audit", "models": "models",
    "mcp": "mcp", "integrations": "integrations",
}
BACKGROUND = re.compile(r"\b(in the background|in background|as a background task|background task|run later|"
                        r"queue it|while i (am )?away)\b", re.I)


def normalize(text: str, wake_word: str = "") -> str:
    t = " ".join((text or "").strip().split())
    t = re.sub(r"^[\s,.!?]+|[\s,.!?]+$", "", t)
    words = [w for w in {*WAKE, *re.split(r"[\s,]+", (wake_word or "").lower())} if w]  # "jarvis, altron"
    changed = True
    while changed:  # strip leading wake words / politeness: "hey jarvis, please stop" -> "stop"
        changed = False
        for w in sorted(words, key=len, reverse=True):
            if re.match(rf"^{re.escape(w)}\b[\s,]*", t, re.I):
                t = re.sub(rf"^{re.escape(w)}\b[\s,]*", "", t, flags=re.I)
                changed = True
    return t


def _verb(t: str) -> str | None:
    low = t.lower()
    for word, intent in HINDI.items():
        if word in t:
            return intent
    if re.match(r"^(go to|switch to|take me to)\b", low):
        return "open"
    if re.match(r"^(what('?s| is) (running|happening|going on|the (status|progress))|how are (my )?tasks|kya chal raha)",
                low):
        return "status"
    if re.match(r"^(carry on|keep going|pick up where|continue (the )?(previous|last))", low):
        return "continue"
    first = re.split(r"\W+", low, maxsplit=1)[0] if low else ""
    if first in VERBS:
        return VERBS[first]
    # typo tolerance only for short command-like phrases ("stpo", "statsu all"), never for real words or requests
    if len(first) < 4 or len(low.split()) > 4 or first in COMMON_WORDS:
        return None
    close = difflib.get_close_matches(first, VERBS.keys(), n=1, cutoff=0.7)
    return VERBS[close[0]] if close else None


COMMON_WORDS = {"start", "stat", "stats", "state", "stay", "store", "story", "stock", "post", "posts", "pass", "past",
                "paste", "pose", "rose", "resolve", "reset", "rest", "result", "results", "return", "review", "show",
                "shop", "stack", "step", "stops", "contact", "content", "context", "open", "remove", "rename",
                "remember", "retire", "write", "plan", "summarise", "summarize",
                # question words: "what is the status?" must never fuzzy-match "halt" (= stop)
                "what", "when", "where", "which", "whose", "why", "how", "who"}


def _due(text: str, now: datetime, tz_minutes: int) -> tuple[str, str]:
    """Pull a due time out of "remind me to X in 20 minutes / tomorrow at 9 am / at 6:30 pm". Returns (title, iso)."""
    local_now = now + timedelta(minutes=tz_minutes)
    tz = f"{'+' if tz_minutes >= 0 else '-'}{abs(tz_minutes) // 60:02d}:{abs(tz_minutes) % 60:02d}"
    due_local = None
    m = re.search(r"\bin (\d{1,3}) (minute|min|hour|hr|day)s?\b", text, re.I)
    if m:
        n, unit = int(m.group(1)), m.group(2).lower()
        delta = {"minute": timedelta(minutes=n), "min": timedelta(minutes=n), "hour": timedelta(hours=n),
                 "hr": timedelta(hours=n), "day": timedelta(days=n)}[unit]
        due_local = local_now + delta
        text = text[:m.start()] + text[m.end():]
    else:
        day = local_now.date()
        if re.search(r"\btomorrow\b", text, re.I):
            day = day + timedelta(days=1)
            text = re.sub(r"\btomorrow\b", "", text, flags=re.I)
        t = re.search(r"\bat (\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b", text, re.I)
        if t:
            h, mi, ap = int(t.group(1)), int(t.group(2) or 0), (t.group(3) or "").lower()
            if ap == "pm" and h < 12:
                h += 12
            if ap == "am" and h == 12:
                h = 0
            if h < 24 and mi < 60:
                due_local = datetime(day.year, day.month, day.day, h, mi, tzinfo=UTC)
                if due_local <= local_now and day == local_now.date():
                    due_local += timedelta(days=1)
            text = text[:t.start()] + text[t.end():]
        elif day != local_now.date():
            due_local = datetime(day.year, day.month, day.day, 9, 0, tzinfo=UTC)
    title = re.sub(r"^(remind me( to)?|reminder( to)?|याद दिलाना)\s*", "", " ".join(text.split()), flags=re.I)
    title = title.strip(" ,.") or "Reminder"
    iso = due_local.strftime("%Y-%m-%dT%H:%M") + tz if due_local else ""
    return title[:300], iso


def _status(db: Session, user_id: str) -> tuple[str, dict]:
    counts = {s: db.query(Job).filter(Job.user_id == user_id, Job.status == s).count()
              for s in ("running", "queued", "paused", "failed")}
    running = [j.title for j in db.query(Job).filter(Job.user_id == user_id, Job.status == "running").limit(3)]
    parts = [f"{counts['running']} running", f"{counts['queued']} queued", f"{counts['paused']} paused",
             f"{counts['failed']} failed"]
    msg = "Background tasks: " + ", ".join(parts) + "."
    if running:
        msg += " Now running: " + "; ".join(running) + "."
    if control.is_halted():
        msg += " Emergency stop is ON, so nothing new will start."
    return msg, counts


def execute(db: Session, user_id: str, raw: str, *, tz_minutes: int = 330, wake_word: str = "",
            conversation_id: str | None = None) -> dict:
    text = normalize(raw, wake_word)
    if not text:
        return {"intent": "empty", "message": "I'm listening — say or type what you need.", "ok": True}
    verb = _verb(text)
    rest = re.sub(r"^\S+\s*", "", text)
    if verb == "stop":
        out = control.bulk(db, user_id, "cancel_all")
        return {"intent": "stop", "ok": True, "cancel_stream": True, "data": out,
                "message": f"Stopped. Cancelled {out['affected']} background task(s) and the current answer."
                if out["affected"] else "Stopped the current answer. No background tasks were active."}
    if verb == "pause":
        out = control.bulk(db, user_id, "pause_all")
        return {"intent": "pause", "ok": True, "data": out,
                "message": f"Paused {out['affected']} queued task(s). Say 'continue' to resume."
                if out["affected"] else "Nothing was waiting in the queue to pause (running tasks can be stopped)."}
    if verb == "continue":
        if db.query(Job).filter(Job.user_id == user_id, Job.status == "paused").count():
            out = control.bulk(db, user_id, "resume_all")
            return {"intent": "continue", "ok": True, "data": out, "message": f"Resumed {out['affected']} task(s)."}
        last = (db.query(Job).filter(Job.user_id == user_id, Job.status.in_(("failed", "cancelled")),
                                     Job.created_at >= datetime.now(UTC) - timedelta(days=7))
                .order_by(Job.created_at.desc()).first())
        if last:
            from .jobs import manager

            control.check_job_limits(db, user_id, 0)
            manager.retry(db, last)
            return {"intent": "continue", "ok": True, "data": {"job_id": last.id},
                    "message": f"Continuing your last unfinished task: {last.title}."}
        conv = (db.query(Conversation).filter(Conversation.user_id == user_id)
                .order_by(Conversation.updated_at.desc()).first())
        if conv:
            return {"intent": "continue", "ok": True, "navigate": "workspace", "conversation_id": conv.id,
                    "message": f"Opening your last conversation: {conv.title}."}
        return {"intent": "continue", "ok": True, "message": "There is no previous task to continue."}
    if verb == "retry":
        out = control.bulk(db, user_id, "retry_failed")
        return {"intent": "retry", "ok": True, "data": out, "message": f"Retrying {out['affected']} failed task(s)."}
    if verb == "status":
        msg, counts = _status(db, user_id)
        return {"intent": "status", "ok": True, "data": counts, "message": msg}
    if verb == "remind":
        title, due = _due(text, datetime.now(UTC), tz_minutes)
        task = Task(user_id=user_id, title=title, due=due, created_by="command")
        db.add(task)
        db.commit()
        return {"intent": "remind", "ok": True, "data": {"task_id": task.id, "title": title, "due": due},
                "message": f"Reminder set: {title}" + (f" — {due.replace('T', ' ')[:16]}." if due else ".")}
    if verb == "open":
        target = re.sub(r"^(to|the|my|page)\s+", "", rest.lower()).strip(" .")
        target = re.sub(r"\s+(page|screen|section)$", "", target)
        page = PAGES.get(target) or next((PAGES[k] for k in difflib.get_close_matches(target, PAGES, n=1, cutoff=0.75)),
                                         None)
        if page:
            return {"intent": "open", "ok": True, "navigate": page, "message": f"Opening {target}."}
        # not a page: treat as a normal request below
    if BACKGROUND.search(text):
        prompt = BACKGROUND.sub("", text).strip(" ,.") or text
        from .jobs import manager

        control.check_job_limits(db, user_id)
        job = manager.submit(db, user_id, title=prompt[:120], prompt=prompt)
        return {"intent": "background", "ok": True, "data": {"job_id": job.id},
                "message": f"Started in the background: {job.title}. I'll notify you when it finishes."}
    return {"intent": "chat", "ok": True, "run_chat": True, "prompt": text, "conversation_id": conversation_id,
            "message": ""}
