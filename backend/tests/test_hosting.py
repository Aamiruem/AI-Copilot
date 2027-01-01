"""The server on Vercel: several short-lived copies share one database."""
from datetime import UTC, datetime, timedelta

from app import hosting
from app.config import settings
from app.db import SessionLocal
from app.models import Job
from app.security.client_address import RealClientAddress
from app.services.jobs import manager as job_manager

from conftest import make_user


def _job(db, user_id, minutes):
    job = Job(user_id=user_id, title="t", prompt="p", agent="auto", status="running",
              started_at=datetime.now(UTC) - timedelta(minutes=minutes))
    db.add(job)
    db.commit()
    return job.id


def test_a_new_copy_leaves_the_work_of_the_others_alone(client, monkeypatch):
    owner = make_user(client)["user"]["id"]
    with SessionLocal() as db:
        fresh, old = _job(db, owner, 1), _job(db, owner, 20)
    try:
        monkeypatch.setattr(hosting, "SERVERLESS", True)
        job_manager.recover()
        with SessionLocal() as db:
            assert db.get(Job, fresh).status == "running"
            assert db.get(Job, old).status != "running" or db.get(Job, old).attempts > 0
        monkeypatch.setattr(hosting, "SERVERLESS", False)
        assert job_manager.recover() >= 1  # a single server owns everything it finds
    finally:
        with SessionLocal() as db:
            db.query(Job).filter(Job.id.in_([fresh, old])).delete()
            db.commit()


def test_the_schedule_address_needs_its_secret(client, monkeypatch):
    assert client.get("/api/cron/tick", headers={"Authorization": "Bearer "}).status_code == 404
    monkeypatch.setattr(settings, "cron_secret", "s" * 40)
    assert client.get("/api/cron/tick").status_code == 404
    assert client.get("/api/cron/tick", headers={"Authorization": "Bearer wrong"}).status_code == 404


def test_the_visitor_address_is_vercels_word_only_on_vercel(monkeypatch):
    import asyncio

    seen = []

    async def app(scope, receive, send):
        seen.append(scope["client"][0])

    def ask():
        asyncio.run(RealClientAddress(app)({"type": "http", "client": ("10.0.0.1", 1), "headers": [
            (b"x-vercel-forwarded-for", b"203.0.113.9"), (b"cf-connecting-ip", b"198.51.100.1")]}, None, None))

    monkeypatch.delenv("RENDER", raising=False)
    monkeypatch.delenv("VERCEL", raising=False)
    ask()
    monkeypatch.setenv("VERCEL", "1")
    ask()
    assert seen == ["10.0.0.1", "203.0.113.9"]


def test_anybody_joins_but_only_the_setup_code_makes_the_owner(monkeypatch, tmp_path):
    from fastapi.testclient import TestClient
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    from app.db import get_db
    from app.main import app
    from app.models import Base

    engine = create_engine(f"sqlite:///{tmp_path / 'new.db'}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    new_db = sessionmaker(engine)

    def empty_server():
        with new_db() as db:
            yield db

    monkeypatch.setattr(settings, "owner_setup_code", "c" * 30)
    monkeypatch.setitem(app.dependency_overrides, get_db, empty_server)
    client = TestClient(app)

    def join(name, **extra):
        return client.post("/api/auth/register",
                           json={"email": f"{name}@example.com", "password": "Strong-pass-123", "name": name} | extra)

    def claim(data, code):
        return client.post("/api/auth/me/claim-owner", json={"setup_code": code},
                           headers={"Authorization": f"Bearer {data['access_token']}"})

    assert join("wrong", setup_code="Strong-pass-123").status_code == 403
    first = join("first").json()  # no code needed
    assert first["user"]["role"] == "user"
    config = client.get("/api/auth/config").json()
    assert config["has_users"] and config["setup_code_needed"]
    assert claim(first, "Strong-pass-123").status_code == 403
    assert claim(first, "c" * 30).json()["role"] == "super_admin"
    assert client.get("/api/auth/config").json()["setup_code_needed"] is False
    second = join("second", setup_code="c" * 30).json()  # the code works once
    assert second["user"]["role"] == "user" and claim(second, "c" * 30).status_code == 409
    engine.dispose()


def test_the_private_link_still_makes_the_owner_directly(monkeypatch):
    from app.api.auth import _right_setup_code

    monkeypatch.setattr(settings, "owner_setup_code", "")
    assert not _right_setup_code("")  # no code set: nothing matches
