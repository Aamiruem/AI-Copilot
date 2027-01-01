"""Persistent notifications, pushed live over the user's event socket, filtered by user preferences.

Preferences: muted kinds are not stored at all; email kinds are also sent by email (SMTP, best effort,
in the background); browser alerts are shown by the web app while it is open.
"""
import logging
import re
import threading

from sqlalchemy.orm import Session

from ..config import settings
from ..models import Notification, NotificationPref, User, iso, loads
from . import mailer
from .events import bus

log = logging.getLogger("copilot.notifications")

# Every kind the platform emits, for the preferences screen.
KINDS = {
    "approval.required": ("Approval needed", "An agent is waiting for you to approve a sensitive action."),
    "job.completed": ("Task completed", "A background task finished successfully."),
    "job.failed": ("Task failed", "A background task failed after all retries."),
    "mcp.offline": ("MCP server offline", "A connected MCP server stopped responding (administrators)."),
    "pc.alert": ("PC alerts", "Your computer's memory, processor, drive or battery needs attention (administrators)."),
    "altron.automation": ("ALTRON automations", "What ALTRON did on this PC at the time you set."),
    "jarvis.reminder": ("Reminders", "The time you set on a task has come."),
    "jarvis.digest": ("Daily briefing", "Your briefing at the time you chose in JARVIS."),
    "system": ("System updates", "Platform announcements and maintenance notices."),
}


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


def preferences(db: Session, user_id: str) -> dict:
    pref = db.get(NotificationPref, user_id)
    return {"muted": loads(pref.muted, []) if pref else [], "email": loads(pref.email, []) if pref else [],
            "browser": pref.browser if pref else True}


def _email_async(to: str, title: str, body: str) -> None:
    def worker() -> None:
        try:
            mailer.send([to], f"[{settings.app_name}] {title}", f"{title}\n\n{body}\n\n— {settings.app_name} notifications. "
                                                     "Change which alerts you receive under Notifications > Preferences.")
        except mailer.MailError as exc:
            log.warning("Email alert to user failed: %s", exc)

    threading.Thread(target=worker, name="notify-email", daemon=True).start()


def notify(db: Session, user_id: str | None, kind: str, title: str, body: str = "", link: str = "") -> None:
    if not user_id:
        return
    prefs = preferences(db, user_id)
    if kind in prefs["muted"]:
        return
    n = Notification(user_id=user_id, kind=kind, title=title[:200], body=plain(body), link=link)
    db.add(n)
    db.commit()
    bus.publish(user_id, {"type": "notification", "data": as_dict(n)})
    if kind in prefs["email"] and mailer.configured():
        user = db.get(User, user_id)
        if user is not None:
            _email_async(user.email, n.title, n.body)


def notify_admins(db: Session, kind: str, title: str, body: str = "", link: str = "",
                  permission: str = "system.view") -> None:
    """Notify every active user whose role holds `permission`."""
    from ..security.rbac import PERMISSIONS

    roles = PERMISSIONS.get(permission, set())
    for admin in db.query(User).filter(User.role.in_(roles), User.is_active.is_(True)).all():
        notify(db, admin.id, kind, title, body, link)
