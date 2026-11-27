"""Persistent notifications, also pushed live over the user's event socket."""
from sqlalchemy.orm import Session

from ..models import Notification, iso
from .events import bus


def as_dict(n: Notification) -> dict:
    return {"id": n.id, "kind": n.kind, "title": n.title, "body": n.body, "link": n.link, "read": n.read,
            "created_at": iso(n.created_at)}


def notify(db: Session, user_id: str | None, kind: str, title: str, body: str = "", link: str = "") -> None:
    if not user_id:
        return
    n = Notification(user_id=user_id, kind=kind, title=title[:200], body=body[:2000], link=link)
    db.add(n)
    db.commit()
    bus.publish(user_id, {"type": "notification", "data": as_dict(n)})
