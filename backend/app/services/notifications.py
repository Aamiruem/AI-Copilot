"""Persistent notifications, also pushed live over the user's event socket."""
import re

from sqlalchemy.orm import Session

from ..models import Notification, iso
from .events import bus


def as_dict(n: Notification) -> dict:
    return {"id": n.id, "kind": n.kind, "title": n.title, "body": n.body, "link": n.link, "read": n.read,
            "created_at": iso(n.created_at)}


def plain(text: str, limit: int = 280) -> str:
    """Markdown -> short plain text for notification previews."""
    text = re.sub(r"```.*?```", " ", text, flags=re.S)
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", lambda m: m.group(1), text)
    text = re.sub(r"(?m)^\s*(#{1,6}|>)\s*", "", text)  # headings / quotes at line start
    text = re.sub(r"\*\*|__|`|(?<!\w)\*(?!\s)|(?<!\s)\*(?!\w)", "", text)  # bold, code, *emphasis*; keeps snake_case
    text = re.sub(r"\s+", " ", text).strip()
    return text[: limit - 1] + "…" if len(text) > limit else text


def notify(db: Session, user_id: str | None, kind: str, title: str, body: str = "", link: str = "") -> None:
    if not user_id:
        return
    n = Notification(user_id=user_id, kind=kind, title=title[:200], body=plain(body), link=link)
    db.add(n)
    db.commit()
    bus.publish(user_id, {"type": "notification", "data": as_dict(n)})
