"""Connect ALTRON's mailbox (Gmail) from inside the app, without editing server files.

An administrator enters a Gmail address and a Google app password on ALTRON's Inbox tab. The server signs in to Gmail
with them first; when that works they are stored encrypted and used at once. Only the account that connected the
mailbox may read it (jarvis/mailbox.py checks the owner on every call). The password never goes back to the browser.
"""
from __future__ import annotations

import logging
import re

from sqlalchemy.orm import Session

from ..config import settings
from ..jarvis import mailbox
from ..models import SystemState, User, dumps, loads, now_utc
from ..security.secrets import SecretsError, decrypt_map, encrypt_map

log = logging.getLogger("copilot.mail")
STATE_KEY = "mail_connection"
APP_PASSWORD_RX = re.compile(r"[A-Za-z]{16}")
FIELDS = ("jarvis_mail_address", "jarvis_mail_app_password", "jarvis_mail_owners")
_environment: dict[str, str] = {}  # the server's own values, kept while a mailbox connected in the app is in use


def _apply(address: str, password: str, owner: str) -> None:
    if not _environment:
        _environment.update({f: getattr(settings, f) for f in FIELDS})
    # the owner is the Autopilot account that connected it, not whoever signs up with the mailbox address
    settings.jarvis_mail_address, settings.jarvis_mail_app_password = address, password
    settings.jarvis_mail_owners = owner


def _restore() -> None:
    for name, value in _environment.items():
        setattr(settings, name, value)
    _environment.clear()


def load(db: Session) -> None:
    """At startup: use the mailbox connected in the app, if there is one."""
    row = db.get(SystemState, STATE_KEY)
    data = loads(row.value, {}) if row else {}
    if not data.get("secret"):
        return
    try:
        _apply(**decrypt_map(data["secret"]))
    except (SecretsError, TypeError) as exc:
        log.warning("The mailbox connected in the app cannot be used (%s); connect it again in ALTRON.", exc)


def saved_in_app() -> bool:
    return bool(_environment)


def connect(db: Session, address: str, password: str, user: User) -> None:
    if mailbox.configured() and not mailbox.may_use(user.email):
        raise mailbox.MailError("Another account has already connected a mailbox on this server.", 409)
    password = "".join(password.split())  # Google shows it in four groups
    if settings.jarvis_mail_imap_host == "imap.gmail.com" and not APP_PASSWORD_RX.fullmatch(password):
        # do not send what is probably the normal Google password: Gmail always refuses it here
        raise mailbox.MailError("That is not a Google app password. It has 16 letters, a to z. Your normal Google "
                                "password does not work here.")
    mailbox.check_login(address, password)
    row = db.get(SystemState, STATE_KEY) or SystemState(key=STATE_KEY)
    row.value = dumps({"secret": encrypt_map({"address": address, "password": password, "owner": user.email})})
    row.updated_by, row.updated_at = user.email, now_utc()
    db.add(row)
    db.commit()
    _apply(address, password, user.email)


def disconnect(db: Session, user: User) -> None:
    mailbox.require(user.email)
    row = db.get(SystemState, STATE_KEY)
    if row:
        db.delete(row)
        db.commit()
    _restore()
