"""JARVIS home page: notes, editable tasks, the summary feed, clear-history and honest system readings."""
from conftest import make_user

from app.models import Conversation, Job, Message, Notification, User
from app.services import control


def test_notes_crud_is_private_to_each_user(client, user):
    h = user["headers"]
    a = client.post("/api/notes", json={"text": "  Buy milk  "}, headers=h)
    assert a.status_code == 201 and a.json()["text"] == "Buy milk"
    b = client.post("/api/notes", json={"text": "Pinned idea", "pinned": True}, headers=h).json()
    assert [n["text"] for n in client.get("/api/notes", headers=h).json()] == ["Pinned idea", "Buy milk"]
    edited = client.patch(f"/api/notes/{a.json()['id']}", json={"text": "Buy oat milk"}, headers=h).json()
    assert edited["text"] == "Buy oat milk"
    assert client.post("/api/notes", json={"text": ""}, headers=h).status_code == 422
    other = make_user(client)["headers"]
    assert client.get("/api/notes", headers=other).json() == []
    assert client.patch(f"/api/notes/{b['id']}", json={"pinned": False}, headers=other).status_code == 404
    assert client.delete(f"/api/notes/{b['id']}", headers=other).status_code == 404
    assert client.delete(f"/api/notes/{b['id']}", headers=h).json() == {"deleted": b["id"]}
    assert len(client.get("/api/notes", headers=h).json()) == 1


def test_tasks_can_be_edited_completed_and_deleted(client, user):
    h = user["headers"]
    t = client.post("/api/tasks", json={"title": "Draft report", "due": "2026-12-05"}, headers=h).json()
    out = client.patch(f"/api/tasks/{t['id']}", json={"title": "Draft Q4 report", "notes": "with charts",
                                                      "due": "2026-12-06T10:00", "priority": "high"}, headers=h).json()
    assert (out["title"], out["notes"], out["due"], out["priority"]) == ("Draft Q4 report", "with charts",
                                                                         "2026-12-06T10:00", "high")
    assert client.patch(f"/api/tasks/{t['id']}", json={"priority": "urgent"}, headers=h).status_code == 422
    assert client.patch(f"/api/tasks/{t['id']}", json={"status": "done"}, headers=h).json()["status"] == "done"
    assert client.delete(f"/api/tasks/{t['id']}", headers=h).status_code == 200


def test_summary_reports_only_real_records(client, user, db):
    h = user["headers"]
    empty = client.get("/api/home/summary", headers=h).json()
    assert empty["conversations"] == [] and empty["jobs"]["recent"] == [] and empty["stats"]["runs_week"] == 0
    assert empty["tasks"] == {"open": 0, "done": 0, "due": []}
    uid = user["user"]["id"]
    conv = Conversation(user_id=uid, title="Trip plan", project="Travel")
    db.add(conv)
    db.flush()
    db.add_all([Message(conversation_id=conv.id, role="user", content="Plan a trip"),
                Message(conversation_id=conv.id, role="assistant", content="Day 1:   visit the   museum")])
    db.add(Job(user_id=uid, title="Nightly digest", prompt="x", agent="auto", status="completed"))
    db.commit()
    client.post("/api/tasks", json={"title": "Pack", "due": "2026-12-30T18:00"}, headers=h)
    s = client.get("/api/home/summary", headers=h).json()
    assert s["conversations"][0]["title"] == "Trip plan"
    assert s["projects"] == [{"name": "Travel", "count": 1, "updated_at": s["projects"][0]["updated_at"]}]
    assert s["generated"][0]["snippet"] == "Day 1: visit the museum"
    assert s["jobs"]["counts"] == {"completed": 1} and s["jobs"]["recent"][0]["title"] == "Nightly digest"
    assert [(t["title"], t["due"]) for t in s["tasks"]["due"]] == [("Pack", "2026-12-30T18:00")]
    assert s["tasks"]["open"] == 1 and s["stats"]["messages_week"] == 1 and s["stats"]["conversations_week"] == 1
    # another user sees none of it
    assert client.get("/api/home/summary", headers=make_user(client)["headers"]).json()["conversations"] == []


def test_clear_history_needs_confirmation_and_keeps_the_audit_log(client, user, db):
    h = user["headers"]
    uid = user["user"]["id"]
    db.add_all([Conversation(user_id=uid, title="a"), Notification(user_id=uid, kind="x", title="t"),
                Job(user_id=uid, title="done", prompt="p", agent="auto", status="completed"),
                Job(user_id=uid, title="waiting", prompt="p", agent="auto", status="queued")])
    db.commit()
    assert client.post("/api/home/clear", json={"scope": "conversations", "confirm": "yes"}, headers=h).status_code == 400
    assert client.post("/api/home/clear", json={"scope": "files", "confirm": "clear"}, headers=h).status_code == 422
    assert client.post("/api/home/clear", json={"scope": "conversations", "confirm": "clear"},
                       headers=h).json()["deleted"] == 1
    assert client.post("/api/home/clear", json={"scope": "agent_runs", "confirm": "clear"},
                       headers=h).json()["deleted"] == 1  # the queued job is not history yet
    assert db.query(Job).filter(Job.user_id == uid).one().title == "waiting"
    assert client.post("/api/home/clear", json={"scope": "notifications", "confirm": "clear"},
                       headers=h).json()["deleted"] >= 1
    events = [e["event"] for e in client.get("/api/home/summary", headers=h).json()["activity"]]
    assert events.count("history.cleared") == 3


def test_health_reports_gpu_honestly(client, user, monkeypatch):
    control._gpu_cache.update(at=0.0, value=None)
    monkeypatch.setattr("shutil.which", lambda name: None)
    gpu = client.get("/api/control/health", headers=user["headers"]).json()["resources"]["gpu"]
    assert gpu == {"available": False, "reason": "No GPU reading: nvidia-smi is not installed on the server."}
    control._gpu_cache.update(at=0.0, value=None)


def test_deleting_my_data_includes_notes(client, user, db):
    h = user["headers"]
    client.post("/api/notes", json={"text": "secret"}, headers=h)
    out = client.delete("/api/auth/me/data", headers=h).json()
    assert out["deleted"]["notes"] == 1
    assert db.get(User, user["user"]["id"]) is not None
