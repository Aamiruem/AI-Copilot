"""Connecting a Gemini key from the AI Models page: checked first, stored encrypted, used at once, reversible."""
import json

import httpx
import pytest

from app.config import settings
from app.db import SessionLocal
from app.llm import get_provider, providers
from app.models import AuditEvent, SystemState, User
from app.services import ai_connection
from tests.conftest import make_user

KEY = "AIzaSyTest-key_not-real-0000000WXYZ"
URL = "/api/admin/ai-connection"


def gemini(monkeypatch, reply):
    """A fake Google endpoint: reply(model) -> (status, body)."""
    def handler(request: httpx.Request):
        assert request.headers["authorization"] == f"Bearer {KEY}"
        status, body = reply(json.loads(request.content)["model"])
        return httpx.Response(status, json=body)
    monkeypatch.setattr(providers, "TRANSPORT", httpx.MockTransport(handler))


def ok(_model):
    return 200, {"choices": [{"message": {"content": "ok"}}]}


@pytest.fixture()
def admin(client):
    u = make_user(client)
    with SessionLocal() as db:
        db.get(User, u["user"]["id"]).role = "admin"
        db.commit()
    yield u["headers"]
    with SessionLocal() as db:
        ai_connection.disconnect(db)


def test_connect_use_restart_and_disconnect(client, admin, monkeypatch):
    gemini(monkeypatch, ok)
    assert client.get(URL, headers=admin).json()["connected"] is False
    r = client.put(URL, headers=admin, json={"key": KEY})
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["connected"] and out["source"] == "app" and out["key_hint"] == "WXYZ" and not out["limited"]
    assert out["model"] == "gemini-2.5-flash" and settings.embedding_model == "gemini-embedding-001"
    assert client.get("/health").json()["model_available"] is True

    # the key is not readable anywhere: not in responses, the database or the audit trail
    assert KEY not in r.text + client.get(URL, headers=admin).text + client.get("/api/system", headers=admin).text
    with SessionLocal() as db:
        assert KEY not in db.get(SystemState, ai_connection.STATE_KEY).value
        assert all(KEY not in e.detail for e in db.query(AuditEvent).filter(AuditEvent.event.like("admin.ai_%")))

    ai_connection._restore()  # what a restart does: only the environment's values are left ...
    assert not get_provider().available
    with SessionLocal() as db:
        ai_connection.load(db)  # ... until startup loads the saved key
    assert get_provider().available and settings.llm_api_key == KEY

    r = client.delete(URL, headers=admin)
    assert r.json()["connected"] is False and settings.llm_provider == "demo" and settings.llm_api_key != KEY


def test_a_model_closed_to_this_key_is_skipped(client, admin, monkeypatch):
    gemini(monkeypatch, lambda m: (404, {"error": "no longer available"}) if m == "gemini-2.5-flash" else ok(m))
    out = client.put(URL, headers=admin, json={"key": KEY}).json()
    assert out["model"] == "gemini-3.5-flash-lite" and "gemini-2.5-flash" not in out["models"]


@pytest.mark.parametrize(("status", "body", "says"), [
    (400, {"error": {"message": "API key not valid."}}, "did not accept this key"),
    (503, {}, "try again in a minute"),
    (404, {}, "none of the Gemini models"),
])
def test_a_key_that_fails_changes_nothing(client, admin, monkeypatch, status, body, says):
    gemini(monkeypatch, lambda _m: (status, body))
    r = client.put(URL, headers=admin, json={"key": KEY})
    assert r.status_code == 400 and says in r.json()["detail"]
    assert not get_provider().available and client.get(URL, headers=admin).json()["key_hint"] == ""


def test_a_key_over_its_free_limit_is_saved_and_says_so(client, admin, monkeypatch):
    gemini(monkeypatch, lambda _m: (429, {}))
    out = client.put(URL, headers=admin, json={"key": KEY}).json()
    assert out["connected"] and out["limited"]


def test_only_administrators(client, monkeypatch):
    make_user(client)  # the very first account becomes Super Admin
    u = make_user(client)
    for call in (client.get(URL, headers=u["headers"]), client.put(URL, headers=u["headers"], json={"key": KEY}),
                 client.delete(URL, headers=u["headers"])):
        assert call.status_code == 403
