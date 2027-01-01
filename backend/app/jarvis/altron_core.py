"""ALTRON's own side of the brain: its settings, its memory and its execution log, apart from JARVIS's.

`brain.ask` uses these when a request comes from ALTRON (advisor or commander mode)."""
from __future__ import annotations

import json

from sqlalchemy.orm import Session

from ..models import AltronLog, AltronMemory, AltronSettings, JarvisSettings, Memory
from ..security.secret_text import HIDDEN, looks_secret, redact

MODES = ("advisor", "commander")
KEEP_LOG = 1000
PAUSED = "ALTRON is switched off. Switch it on in ALTRON, Security Center, and ask me again."


def settings_of(db: Session, user_id: str) -> AltronSettings:
    """Made on first use, with the voice and the notes the person already had; from then on ALTRON's are its own."""
    row = db.get(AltronSettings, user_id)
    if row is None:
        old = db.get(JarvisSettings, user_id)
        try:
            voice = json.loads(old.voice_prefs or "{}") if old else {}
        except ValueError:
            voice = {}
        row = AltronSettings(user_id=user_id, voice_prefs=json.dumps({**voice, "wake_word": "altron"}))
        db.add(row)
        for m in db.query(Memory).filter(Memory.user_id == user_id).order_by(Memory.created_at):
            db.add(AltronMemory(user_id=user_id, kind=m.kind, content=m.content, created_at=m.created_at))
        db.commit()
    return row


def log(db: Session, user_id: str, kind: str, title: str, detail: str = "", ok: bool = True, ms: int = 0) -> AltronLog:
    """One line in ALTRON's execution log. Passwords and keys never get in."""
    row = AltronLog(user_id=user_id, kind=kind, title=safe(title)[:300], detail=safe(detail)[:2000], ok=ok, ms=ms)
    db.add(row)
    db.commit()
    old = [i for (i,) in db.query(AltronLog.id).filter(AltronLog.user_id == user_id)
           .order_by(AltronLog.created_at.desc()).offset(KEEP_LOG).limit(200)]
    if old:
        db.query(AltronLog).filter(AltronLog.id.in_(old)).delete(synchronize_session=False)
        db.commit()
    return row


def safe(text: str) -> str:
    """The text without passwords and keys; when one cannot be cut out, nothing of it is kept."""
    out, _ = redact(text)
    return HIDDEN if looks_secret(out) else out
