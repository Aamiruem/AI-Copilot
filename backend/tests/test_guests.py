"""Using the app without an account: private, limited, temporary, and never the server's owner."""
import asyncio
from datetime import UTC, datetime, timedelta

import pytest

from app import hosting
from app.config import settings
from app.db import SessionLocal
from app.models import User
from app.security import guests
from app.tools.base import REGISTRY, ToolContext, ToolError, invoke

from conftest import make_user


@pytest.fixture()
def guest(client, monkeypatch):
    monkeypatch.setattr(settings, "allow_guests", True)
    for limiter in (guests.new_guests, guests.changes, guests.all_changes):
        limiter.reset()
    r = client.post("/api/auth/guest")
    assert r.status_code == 201, r.text
    data = r.json()
    return {**data, "headers": {"Authorization": f"Bearer {data['access_token']}"}}


def test_off_unless_the_owner_allows_it(client, monkeypatch):
    monkeypatch.setattr(settings, "allow_guests", False)
    assert client.post("/api/auth/guest").status_code == 403
    assert client.get("/api/auth/config").json()["guest_enabled"] is False


def test_a_guest_works_in_private(client, guest):
    assert guest["user"]["role_label"] == "Guest" and guest["user"]["permissions"] == []
    note = client.post("/api/notes", json={"text": "mine"}, headers=guest["headers"])
    assert note.status_code == 201, note.text
    other = make_user(client)
    assert "mine" not in client.get("/api/notes", headers=other["headers"]).text
    assert client.post("/api/auth/refresh", json={"refresh_token": guest["refresh_token"]}).status_code == 200


@pytest.mark.parametrize("method,path", [
    ("post", "/api/mcp/servers"), ("put", "/api/jarvis/mail/connection"), ("post", "/api/jarvis/computer/launch"),
    ("post", "/api/social/accounts"), ("post", "/api/cyber/targets"), ("post", "/api/pc-relay/call"),
    ("post", "/api/auth/password"), ("post", "/api/conversations/x/share"), ("post", "/api/travel/bookings/x/book"),
    ("post", "/api/autopilot/projects/x/exec"), ("post", "/api/desktop-agents/jiwa/command")])
def test_what_leaves_the_app_needs_an_account(client, guest, method, path):
    r = getattr(client, method)(path, json={}, headers=guest["headers"])
    assert r.status_code == 403 and r.json()["detail"] == guests.NEEDS_ACCOUNT


def test_a_guest_cannot_see_admin_pages_and_is_slowed_down(client, guest):
    assert client.get("/api/admin/users", headers=guest["headers"]).status_code == 403
    codes = [client.post("/api/notes", json={"text": str(i)}, headers=guest["headers"]).status_code
             for i in range(42)]
    assert codes[0] == 201 and codes[-1] == 429


def test_code_and_email_tools_refuse_even_after_approval(client, guest, monkeypatch):
    def run(tool, args, user_id):
        with SessionLocal() as db:
            return asyncio.run(invoke(REGISTRY[tool], args, ToolContext(db=db, user_id=user_id)))

    for tool, args in (("run_python", {"code": "print(1)"}),
                       ("send_email", {"to": "a@example.com", "subject": "s", "body": "b"})):
        with pytest.raises(ToolError, match="Guests cannot"):
            run(tool, args, guest["user"]["id"])
    member = make_user(client)["user"]["id"]
    with SessionLocal() as db:
        db.get(User, member).role = "user"
        db.commit()
    assert "42" in run("run_python", {"code": "print(6*7)"}, member)
    monkeypatch.setattr(hosting, "SERVERLESS", True)  # online, code would run beside the server's secrets
    with pytest.raises(ToolError, match="Developer or Admin"):
        run("run_python", {"code": "print(6*7)"}, member)


def test_guests_are_never_the_first_user_and_end_with_their_session(client, guest):
    gid = guest["user"]["id"]
    with SessionLocal() as db:
        members = db.query(User).filter(User.role != "guest").count()
        assert guests.no_owner_yet(db) is (members == 0)
        db.get(User, gid).created_at = datetime.now(UTC) - timedelta(hours=2)
        db.commit()
        guests.remove_finished(db)
        assert db.query(User).filter(User.id == gid).count() == 1  # still signed in
    client.post("/api/auth/logout", json={"refresh_token": guest["refresh_token"]})
    with SessionLocal() as db:
        assert guests.remove_finished(db) >= 1
        assert db.query(User).filter(User.id == gid).count() == 0
        assert db.query(User).filter(User.role != "guest").count() == members


def test_only_guests_on_a_server_means_no_owner(tmp_path):
    from sqlalchemy import create_engine
    from sqlalchemy.orm import Session

    from app.models import Base

    engine = create_engine(f"sqlite:///{tmp_path / 'new.db'}")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        assert guests.create(db).role == "guest" and guests.no_owner_yet(db)
    engine.dispose()
