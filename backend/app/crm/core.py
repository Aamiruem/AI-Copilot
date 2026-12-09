"""CRM settings, business hours and shared helpers."""
from __future__ import annotations

import re
from datetime import UTC, datetime, timedelta

from sqlalchemy.orm import Session

from ..models import CrmSettings, User, dumps, iso, loads

SLA_DEFAULT = {"critical": 1, "high": 4, "medium": 24, "low": 72}  # hours to first resolution step
HOURS_DEFAULT = {"days": [0, 1, 2, 3, 4, 5], "start": "09:30", "end": "18:30"}  # Mon-Sat
AUTO_MODES = {"off", "draft", "auto"}


class CrmError(ValueError):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


def aware(dt: datetime | None) -> datetime | None:
    return dt if dt is None or dt.tzinfo else dt.replace(tzinfo=UTC)


def now() -> datetime:
    return datetime.now(UTC)


def get_settings(db: Session, user_id: str) -> CrmSettings:
    s = db.get(CrmSettings, user_id)
    if s is None:
        s = CrmSettings(user_id=user_id, business_hours=dumps(HOURS_DEFAULT), sla_hours=dumps(SLA_DEFAULT))
        db.add(s)
        db.commit()
    return s


def settings_dict(s: CrmSettings) -> dict:
    from ..support import telephony
    from . import media, whatsapp

    return {"auto_reply": s.auto_reply, "min_confidence": s.min_confidence, "greeting": s.greeting,
            "away_message": s.away_message, "business_hours": {**HOURS_DEFAULT, **loads(s.business_hours, {})},
            "utc_offset_minutes": s.utc_offset_minutes, "sla_hours": {**SLA_DEFAULT, **loads(s.sla_hours, {})},
            "follow_up_hours": s.follow_up_hours, "wa_phone_number_id": s.wa_phone_number_id,
            "whatsapp": whatsapp.status(), "automation_paused": s.automation_paused, "paused_by": s.paused_by,
            "voice_notes": media.stt_status(), "calls": telephony.status_detail(),
            "updated_at": iso(s.updated_at)}


def _hhmm(v: str) -> int:
    if not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", v or ""):
        raise CrmError("Times must be HH:MM (24-hour).")
    h, m = v.split(":")
    return int(h) * 60 + int(m)


def update_settings(db: Session, user_id: str, data: dict) -> dict:
    s = get_settings(db, user_id)
    if data.get("auto_reply") is not None:
        if data["auto_reply"] not in AUTO_MODES:
            raise CrmError("auto_reply must be off, draft or auto.")
        s.auto_reply = data["auto_reply"]
    if data.get("automation_paused") is not None:
        s.automation_paused = bool(data["automation_paused"])
        s.paused_by = str(data.get("_actor") or "")[:160] if s.automation_paused else ""
    if data.get("min_confidence") is not None:
        s.min_confidence = max(0.5, min(float(data["min_confidence"]), 0.99))
    for k in ("greeting", "away_message"):
        if data.get(k) is not None:
            setattr(s, k, str(data[k]).strip()[:1000])
    if data.get("business_hours") is not None:
        bh = {**HOURS_DEFAULT, **data["business_hours"]}
        if _hhmm(bh["start"]) >= _hhmm(bh["end"]):
            raise CrmError("Business hours must end after they start.")
        bh["days"] = sorted({int(d) for d in bh.get("days", []) if 0 <= int(d) <= 6})
        s.business_hours = dumps({k: bh[k] for k in ("days", "start", "end")})
    if data.get("sla_hours") is not None:
        s.sla_hours = dumps({k: max(1, min(int(v), 720)) for k, v in data["sla_hours"].items() if k in SLA_DEFAULT})
    if data.get("utc_offset_minutes") is not None:
        s.utc_offset_minutes = max(-720, min(int(data["utc_offset_minutes"]), 840))
    if data.get("follow_up_hours") is not None:
        s.follow_up_hours = max(1, min(int(data["follow_up_hours"]), 720))
    if data.get("wa_phone_number_id") is not None:
        pnid = str(data["wa_phone_number_id"]).strip()
        if pnid and not re.fullmatch(r"\d{5,30}", pnid):
            raise CrmError("The WhatsApp phone number ID is the numeric ID from Meta's WhatsApp Manager.")
        if pnid:
            other = db.query(CrmSettings).filter(CrmSettings.wa_phone_number_id == pnid,
                                                 CrmSettings.user_id != user_id).first()
            if other:
                raise CrmError("That WhatsApp number is already connected to another workspace.", 409)
        s.wa_phone_number_id = pnid
    s.updated_at = now()
    db.commit()
    return settings_dict(s)


def local(dt: datetime, s: CrmSettings) -> datetime:
    return aware(dt) + timedelta(minutes=s.utc_offset_minutes)


def in_business_hours(s: CrmSettings, when: datetime | None = None) -> bool:
    bh = {**HOURS_DEFAULT, **loads(s.business_hours, {})}
    t = local(when or now(), s)
    minutes = t.hour * 60 + t.minute
    return t.weekday() in bh["days"] and _hhmm(bh["start"]) <= minutes < _hhmm(bh["end"])


def sla_due(s: CrmSettings, priority: str, start: datetime | None = None) -> datetime:
    hours = {**SLA_DEFAULT, **loads(s.sla_hours, {})}.get(priority, SLA_DEFAULT["medium"])
    return aware(start or now()) + timedelta(hours=hours)


def actor_name(user: User) -> str:
    return (user.name or user.email)[:160]
