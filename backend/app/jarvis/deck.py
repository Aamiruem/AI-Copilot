"""The command center's panels: today's schedule, the best next step, what waits for a yes, connected services, weather.

Everything is read from what Autopilot really knows. No calendar is connected, so the schedule holds tasks with a time,
booked appointments and interview dates."""

import re

from sqlalchemy.orm import Session

from ..life import day as life_day
from ..life.core import local_now, today
from ..models import Approval, SocialAccount
from ..services import approvals

NOW_RX = re.compile(r"^Now: (-?[\d.]+)°C .*?\), (.+?), humidity (\d+)%", re.M)
PLACE_RX = re.compile(r"^Weather for (.+?) \(local time")


def schedule(db: Session, user_id: str) -> list[dict]:
    """The rest of today, soonest first; entries without a time come last."""
    now = local_now(db, user_id).strftime("%H:%M")
    events = life_day.fixed_events(db, user_id, today(db, user_id))
    return [{"time": e["start"], "title": e["title"], "kind": e["kind"], "ref": e["ref"]}
            for e in events if not e["start"] or e["end"] >= now][:6]


def next_step(db: Session, user_id: str) -> dict | None:
    n = life_day.now_next(db, user_id)
    if not n["task"]:
        return None
    return {"id": n["task"]["id"], "title": n["task"]["title"], "why": ", ".join(n["reasons"]), "say": n["reply"]}


def waiting(db: Session, user_id: str) -> list[dict]:
    rows = (db.query(Approval).filter(Approval.user_id == user_id, Approval.status == "pending")
            .order_by(Approval.created_at.desc()).limit(5).all())
    return [approvals.as_dict(a) for a in rows]


def services(db: Session, user, mail_connected: bool) -> list[dict]:
    """Connected ones first. `view` is the page that connects or manages the service."""
    from ..api.routes import integrations

    skip = {"llm", "llm_fallback", "embeddings"}  # the model panel shows these
    out = [{"id": i["key"], "name": i["name"], "on": i["connected"], "detail": i["detail"], "view": i["view"] or "integrations"}
           for i in integrations(user=user, db=db) if i["key"] not in skip]
    out.append({"id": "mailbox", "name": "Mailbox", "on": mail_connected, "detail": "Read and answer email", "view": "altron"})
    seen: dict[str, bool] = {}
    for a in db.query(SocialAccount).filter(SocialAccount.user_id == user.id).all():
        seen[a.platform] = seen.get(a.platform, False) or a.status == "connected"
    out += [{"id": f"social-{p}", "name": p.replace("_", " ").title(), "on": ok, "detail": "Social account", "view": "social"}
            for p, ok in sorted(seen.items())]
    return sorted(out, key=lambda x: not x["on"])


def build(db: Session, user, mail_connected: bool) -> dict:
    return {"schedule": schedule(db, user.id), "next": next_step(db, user.id), "waiting": waiting(db, user.id),
            "services": services(db, user, mail_connected)}


async def weather(location: str) -> dict:
    if not (location or "").strip():
        return {"ok": False, "place": "", "reason": "Set your city in JARVIS settings."}
    from ..tools import ToolError
    from ..tools.weather import get_weather

    try:
        text = await get_weather(None, location)
    except ToolError as exc:
        return {"ok": False, "place": location, "reason": str(exc)}
    now, place = NOW_RX.search(text), PLACE_RX.search(text)
    if not now:
        return {"ok": False, "place": location, "reason": text[:160]}
    return {"ok": True, "place": place.group(1).split(",")[0] if place else location, "temp": round(float(now.group(1))),
            "sky": now.group(2), "humidity": int(now.group(3)), "credit": "Open-Meteo.com (CC BY 4.0)"}
