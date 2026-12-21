"""Connecting Gmail on ALTRON's Inbox tab: checked by signing in, stored encrypted, private to who connected it."""
import imaplib

import pytest

from app.config import settings
from app.db import SessionLocal
from app.jarvis import computer, mailbox
from app.models import SystemState, User
from app.services import mail_connection
from tests.conftest import make_user

URL = "/api/jarvis/mail/connection"
GOOD = {"address": "someone@gmail.com", "app_password": "abcd efgh ijkl mnop"}


class FakeImap:
    drafts: list = []
    logins: list = []

    def __init__(self, *_a, **_k):
        pass

    def login(self, address, password):
        self.logins.append(address)
        if (address, password) != ("someone@gmail.com", "abcdefghijklmnop"):
            raise imaplib.IMAP4.error("AUTHENTICATIONFAILED")

    def logout(self):
        pass

    def list(self):
        return "OK", [b'(\\HasNoChildren) "/" "INBOX"', b'(\\Drafts \\HasNoChildren) "/" "[Gmail]/Entw&APw-rfe"']

    def append(self, folder, flags, _date, raw):
        self.drafts.append((folder, flags, raw))
        return "OK", []


def promote(u):
    with SessionLocal() as db:
        db.get(User, u["user"]["id"]).role = "admin"
        db.commit()
    return u["headers"]


@pytest.fixture()
def gmail(monkeypatch):
    for f in mail_connection.FIELDS:
        monkeypatch.setattr(settings, f, "")
    monkeypatch.setattr(mailbox.imaplib, "IMAP4_SSL", FakeImap)
    FakeImap.drafts, FakeImap.logins = [], []
    yield
    with SessionLocal() as db:
        row = db.get(SystemState, mail_connection.STATE_KEY)
        if row:
            db.delete(row)
            db.commit()
    mail_connection._restore()


def test_connect_is_checked_encrypted_private_and_survives_a_restart(client, gmail):
    owner, other, plain = promote(make_user(client)), promote(make_user(client)), make_user(client)["headers"]
    assert client.get("/api/jarvis/mail/status", headers=owner).json()["can_connect"]
    assert not client.get("/api/jarvis/mail/status", headers=plain).json()["can_connect"]
    assert client.put(URL, headers=plain, json=GOOD).status_code == 403

    r = client.put(URL, headers=owner, json={**GOOD, "app_password": "my-normal-password"})
    assert r.status_code == 400 and "not a Google app password" in r.json()["detail"]
    assert not FakeImap.logins  # a normal password is never sent to Gmail
    r = client.put(URL, headers=owner, json={**GOOD, "app_password": "wxyz wxyz wxyz wxyz"})
    assert r.status_code == 400 and "Gmail refused" in r.json()["detail"]
    assert not mailbox.configured()

    r = client.put(URL, headers=owner, json=GOOD)
    assert r.status_code == 200 and r.json()["enabled"] and r.json()["in_app"]
    assert "abcdefghijklmnop" not in r.text
    with SessionLocal() as db:
        stored = db.get(SystemState, mail_connection.STATE_KEY).value
    assert "abcdefghijklmnop" not in stored and "someone@gmail.com" not in stored

    # another administrator, and someone who signs up with the mailbox's own address, get nothing
    squatter = make_user(client, "someone@gmail.com")["headers"]
    for h in (other, squatter):
        s = client.get("/api/jarvis/mail/status", headers=h).json()
        assert not s["enabled"] and not s["can_connect"] and s["address"] == ""
        assert client.get("/api/jarvis/mail/inbox", headers=h).status_code == 403
    assert client.put(URL, headers=other, json=GOOD).status_code == 409
    assert client.delete(URL, headers=other).status_code == 403

    mail_connection._restore()  # a restart ...
    assert not mailbox.configured()
    with SessionLocal() as db:
        mail_connection.load(db)
    assert client.get("/api/jarvis/mail/status", headers=owner).json()["enabled"]

    assert client.delete(URL, headers=owner).json()["configured"] is False


def test_blocked_mail_port_keeps_the_message_in_drafts_and_never_says_sent(gmail, monkeypatch):
    monkeypatch.setattr(settings, "jarvis_mail_address", "someone@gmail.com")
    monkeypatch.setattr(settings, "jarvis_mail_app_password", "abcdefghijklmnop")

    def blocked(*_a, **_k):
        raise TimeoutError("timed out")
    monkeypatch.setattr(mailbox.smtplib, "SMTP_SSL", blocked)
    with pytest.raises(mailbox.MailError, match="was not sent.*Gmail Drafts"):
        mailbox.send_new("friend@example.com", "Hello", "Text")
    folder, flags, raw = FakeImap.drafts[0]
    assert folder == '"[Gmail]/Entw&APw-rfe"' and flags == "(\\Draft)" and b"friend@example.com" in raw


def test_hosted_server_says_where_pc_control_works(monkeypatch):
    monkeypatch.setattr(computer.pcinfo, "hosted", lambda: True)
    a = computer.access("127.0.0.1")
    assert not a["enabled"] and not a["local"] and "online site" in a["reason"] and "backend/.env" not in a["reason"]
