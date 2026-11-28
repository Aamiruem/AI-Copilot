"""Universal search (incl. natural-language filters) and notification preferences."""
import asyncio
from datetime import UTC, datetime, timedelta

from conftest import make_user

from app.models import Conversation, Job, KnowledgeDoc, Memory, Message, Notification, Task
from app.services import search as search_service
from app.services.notifications import notify
from app.tools import REGISTRY, ToolContext, invoke


def test_parse_natural_language_filters():
    now = datetime(2026, 11, 28, 15, 0, tzinfo=UTC)
    f = search_service.parse("Find all failed tasks from yesterday and explain why they failed", now=now)
    assert f.status == "failed" and f.period == "yesterday"
    assert f.since == datetime(2026, 11, 27, tzinfo=UTC) and f.until == datetime(2026, 11, 28, tzinfo=UTC)
    assert set(f.types) == {"jobs", "tasks"} and f.terms == []

    f = search_service.parse("pricing documents last week", now=now)
    assert f.types == ("knowledge",) and f.terms == ["pricing"] and f.period == "last 7 days"
    # timezone: UTC+5:30 user (JS offset -330) -> local yesterday starts at 18:30 UTC two days ago
    f = search_service.parse("yesterday", tz_offset_minutes=-330, now=now)
    assert f.since == datetime(2026, 11, 26, 18, 30, tzinfo=UTC)


def _seed(db, user_id):
    now = datetime.now(UTC)
    yesterday = now - timedelta(days=1)
    db.add_all([
        Job(user_id=user_id, title="Sync invoices", prompt="sync", status="failed", error="Stripe API 401: bad key",
            created_at=yesterday, finished_at=yesterday),
        Job(user_id=user_id, title="Weekly report", prompt="report", status="completed", result="done",
            created_at=yesterday, finished_at=yesterday),
        Job(user_id=user_id, title="Old failure", prompt="x", status="failed", error="timeout",
            created_at=now - timedelta(days=5), finished_at=now - timedelta(days=5)),
        Task(user_id=user_id, title="Call the invoice team", notes="about pricing"),
        Memory(user_id=user_id, content="Prefers invoices in EUR"),
    ])
    conv = Conversation(user_id=user_id, title="Planning chat")
    db.add(conv)
    db.flush()
    db.add(Message(conversation_id=conv.id, role="user", content="Let's discuss invoice automation"))
    db.add(KnowledgeDoc(user_id=user_id, title="Invoice policy", content="Invoices are due in 30 days."))
    db.commit()
    return conv


def test_search_api_finds_records_with_references(client, db):
    u = make_user(client)
    other = make_user(client)
    conv = _seed(db, u["user"]["id"])

    r = client.get("/api/search", params={"q": "failed tasks from yesterday"}, headers=u["headers"])
    assert r.status_code == 200, r.text
    data = r.json()
    jobs = [x for x in data["results"] if x["type"] == "jobs"]
    assert [j["title"] for j in jobs] == ["Sync invoices"]  # old failure and completed job excluded
    assert "Stripe API 401" in jobs[0]["snippet"] and jobs[0]["view"] == "jobs"

    data = client.get("/api/search", params={"q": "invoice"}, headers=u["headers"]).json()
    kinds = {x["type"] for x in data["results"]}
    assert {"jobs", "tasks", "conversations", "knowledge", "memories"} <= kinds
    assert next(x for x in data["results"] if x["type"] == "conversations")["id"] == conv.id

    assert client.get("/api/search", params={"q": "invoice"}, headers=other["headers"]).json()["results"] == []
    assert client.get("/api/search", params={"q": ""}, headers=u["headers"]).status_code == 422


def test_search_workspace_tool_cites_references(client, db):
    u = make_user(client)
    _seed(db, u["user"]["id"])
    out = asyncio.run(invoke(REGISTRY["search_workspace"], {"query": "failed tasks from yesterday"},
                             ToolContext(db=db, user_id=u["user"]["id"])))
    assert "[jobs:" in out and "Stripe API 401" in out and "Old failure" not in out


def test_notification_delete_clear_and_preferences(client, db):
    u = make_user(client)
    uid, h = u["user"]["id"], u["headers"]
    notify(db, uid, "job.completed", "Done 1")
    notify(db, uid, "job.failed", "Failed 1")
    items = client.get("/api/notifications", headers=h).json()
    assert len(items) == 2

    assert client.delete(f"/api/notifications/{items[0]['id']}", headers=h).status_code == 204
    client.post(f"/api/notifications/{items[1]['id']}/read", headers=h)
    assert client.delete("/api/notifications", headers=h).json() == {"deleted": 1}  # read only by default
    assert client.get("/api/notifications", headers=h).json() == []

    prefs = client.get("/api/notifications/preferences", headers=h).json()
    assert prefs["muted"] == [] and prefs["browser"] is True
    assert {k["kind"] for k in prefs["kinds"]} >= {"job.completed", "job.failed", "approval.required"}
    r = client.put("/api/notifications/preferences", json={"muted": ["job.completed"], "email": [], "browser": False},
                   headers=h)
    assert r.status_code == 200 and r.json()["muted"] == ["job.completed"] and r.json()["browser"] is False
    assert client.put("/api/notifications/preferences", json={"muted": ["nope"]}, headers=h).status_code == 422

    notify(db, uid, "job.completed", "Muted")
    notify(db, uid, "job.failed", "Still delivered")
    titles = [n.title for n in db.query(Notification).filter(Notification.user_id == uid)]
    assert titles == ["Still delivered"]
    other = make_user(client)
    assert client.delete(f"/api/notifications/{db.query(Notification).filter(Notification.user_id == uid).first().id}",
                         headers=other["headers"]).status_code == 404


def test_integrations_status_reports_real_configuration_without_secrets(client, db):
    u = make_user(client)
    items = client.get("/api/integrations", headers=u["headers"]).json()
    by_key = {i["key"]: i for i in items}
    assert {"llm", "llm_fallback", "embeddings", "web_search", "email", "mcp"} <= set(by_key)
    assert by_key["llm"]["connected"] is False  # tests run in demo mode
    assert by_key["web_search"]["connected"] is False  # SEARCH_PROVIDER=none in tests
    assert "test-jwt-secret" not in str(items)
    system = client.get("/api/system", headers=u["headers"]).json()
    assert system["model_settings"]["base_url"] == ""  # endpoint hidden from non-admins / demo
