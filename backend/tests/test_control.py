"""Command Center & Control Center: commands, emergency stop, limits, bulk controls, breakers, custom agents."""
import asyncio
from datetime import UTC, datetime, timedelta

import httpx
import pytest

from app.agents import AGENTS
from app.config import settings
from app.llm import LLMError, providers
from app.models import Job, Task, User
from app.services import command, control
from app.services.jobs import manager
from conftest import make_user


def admin(client, db):
    u = make_user(client)
    row = db.get(User, u["user"]["id"])
    row.role = "admin"
    db.commit()
    return u


@pytest.fixture(autouse=True)
def _clear_halt():
    control._halted.update({"on": False})
    yield
    control._halted.update({"on": False})


# ------------------------------------------------------------------ circuit breaker
def test_circuit_breaker_opens_fails_fast_and_recovers():
    cb = control.CircuitBreaker("unit", threshold=3, cooldown=0.05)
    for _ in range(3):
        cb.before()
        cb.failure("boom")
    assert cb.state == "open"
    with pytest.raises(control.CircuitOpen):
        cb.before()
    import time

    time.sleep(0.06)
    cb.before()  # half-open trial allowed
    assert cb.state == "half_open"
    cb.failure("still down")
    assert cb.state == "open"
    time.sleep(0.06)
    cb.before()
    cb.success()
    assert cb.state == "closed" and cb.failures == 0


def test_llm_calls_trip_the_breaker_then_fail_fast(monkeypatch):
    calls = []

    def handler(req):
        calls.append(req)
        return httpx.Response(503, text="overloaded")

    monkeypatch.setattr(providers, "TRANSPORT", httpx.MockTransport(handler))
    monkeypatch.setattr(settings, "llm_max_retries", 0)
    control._breakers.pop("LLM: FlakyLLM", None)
    for _ in range(5):
        with pytest.raises(LLMError):
            asyncio.run(providers.post_json("https://llm.example/v1", {}, {}, "FlakyLLM"))
    assert len(calls) == 5
    with pytest.raises(LLMError, match="failing repeatedly"):
        asyncio.run(providers.post_json("https://llm.example/v1", {}, {}, "FlakyLLM"))
    assert len(calls) == 5  # no network call while the circuit is open
    assert any(b["name"] == "LLM: FlakyLLM" and b["state"] == "open" for b in control.breakers())


# ------------------------------------------------------------------ command understanding
def test_normalize_and_intents():
    assert command.normalize("Hey Jarvis, please stop everything") == "stop everything"
    assert command._verb("stpo the current operation") == "stop"  # misspelling
    assert command._verb("what's running right now") == "status"
    # the home page's example chip: "what" once fuzzy-matched "halt" and stopped the answer instead
    assert command._verb(command.normalize("What is the status?")) == "status"
    assert command._verb("what is the time") is None
    assert command._verb("continue the previous task") == "continue"
    assert command._verb("रोको") == "stop"
    assert command._verb("write a poem about rain") is None
    title, due = command._due("remind me to call the bank tomorrow at 9 am", datetime(2026, 11, 29, 6, 0, tzinfo=UTC), 330)
    assert title == "call the bank" and due == "2026-11-30T09:00+05:30"
    title, due = command._due("remind me to stretch in 20 minutes", datetime(2026, 11, 29, 6, 0, tzinfo=UTC), 330)
    assert title == "stretch" and due == "2026-11-29T11:50+05:30"


def test_command_endpoint_runs_real_operations(client, user, db):
    h = user["headers"]
    r = client.post("/api/command", headers=h, json={"text": "Jarvis remind me to submit the report at 6 pm"}).json()
    assert r["intent"] == "remind" and db.get(Task, r["data"]["task_id"]).title == "submit the report"
    nav = client.post("/api/command", headers=h, json={"text": "open the control center"}).json()
    assert nav["intent"] == "open" and nav["navigate"] == "control"
    chat = client.post("/api/command", headers=h, json={"text": "explain RAG in two lines"}).json()
    assert chat["intent"] == "chat" and chat["run_chat"] and chat["prompt"] == "explain RAG in two lines"
    bg = client.post("/api/command", headers=h, json={"text": "summarise AI news in the background"}).json()
    assert bg["intent"] == "background" and db.get(Job, bg["data"]["job_id"]).prompt == "summarise AI news"
    st = client.post("/api/command", headers=h, json={"text": "status"}).json()
    assert st["intent"] == "status" and "Background tasks" in st["message"]
    stop = client.post("/api/command", headers=h, json={"text": "stop"}).json()
    assert stop["intent"] == "stop" and stop["cancel_stream"]
    tl = client.get("/api/control/timeline", headers=h).json()
    assert any(e["event"] == "command.remind" for e in tl)


# ------------------------------------------------------------------ queue controls
def _queued(db, user, n=2, status="queued"):
    jobs = [Job(user_id=user["user"]["id"], title=f"T{i}", prompt="x", status=status) for i in range(n)]
    db.add_all(jobs)
    db.commit()
    return jobs


def test_bulk_pause_resume_cancel_and_restart(client, user, db):
    h = user["headers"]
    control._halted["on"] = True  # keep the dispatcher from starting the jobs during the test
    jobs = _queued(db, user, 2)
    r = client.post("/api/control/tasks/bulk", headers=h, json={"op": "pause_all"}).json()
    assert r["affected"] == 2
    db.expire_all()
    assert {db.get(Job, j.id).status for j in jobs} == {"paused"}
    assert client.post("/api/control/tasks/bulk", headers=h, json={"op": "resume_all"}).json()["affected"] == 2
    assert client.post("/api/control/tasks/bulk", headers=h, json={"op": "cancel_all"}).json()["affected"] == 2
    db.expire_all()
    assert {db.get(Job, j.id).status for j in jobs} == {"cancelled"}
    control._halted["on"] = False
    new = client.post(f"/api/control/tasks/{jobs[0].id}/restart", headers=h)
    assert new.status_code == 201 and new.json()["id"] != jobs[0].id and new.json()["prompt"] == "x"
    other = make_user(client)
    assert client.post(f"/api/control/tasks/{jobs[0].id}/restart", headers=other["headers"]).status_code == 404


def test_daily_limit_blocks_new_background_tasks(client, user):
    h = user["headers"]
    assert client.put("/api/control/settings", headers=h, json={"daily_job_limit": 1}).status_code == 200
    assert client.post("/api/jobs", headers=h, json={"title": "a", "prompt": "a"}).status_code == 201
    r = client.post("/api/jobs", headers=h, json={"title": "b", "prompt": "b"})
    assert r.status_code == 429 and "Daily limit" in r.json()["detail"]
    bad = client.put("/api/control/settings", headers=h, json={"wake_word": "j4rvis!"})
    assert bad.status_code == 422


# ------------------------------------------------------------------ emergency stop
def test_emergency_stop_blocks_work_and_needs_permission(client, user, db):
    assert client.post("/api/control/emergency-stop", headers=user["headers"], json={}).status_code == 403
    boss = admin(client, db)
    r = client.post("/api/control/emergency-stop", headers=boss["headers"], json={"reason": "drill"})
    assert r.status_code == 200 and r.json()["on"] is True
    assert control.is_halted()
    blocked = client.post("/api/jobs", headers=user["headers"], json={"title": "x", "prompt": "x"})
    assert blocked.status_code == 429 and "Emergency stop" in blocked.json()["detail"]
    _queued(db, user, 1)
    assert manager.dispatch_once() == 0  # nothing starts while halted
    health = client.get("/api/control/health", headers=user["headers"]).json()
    assert health["status"] == "halted" and health["halt"]["reason"] == "drill" and not health["can_control"]
    assert client.post("/api/control/resume", headers=boss["headers"]).json()["on"] is False
    assert not control.is_halted()


def test_health_reports_real_resources_and_workers(client, user):
    h = client.get("/api/control/health", headers=user["headers"]).json()
    assert h["database"]["ok"] and isinstance(h["workers"], list)
    names = {w["name"]: w for w in h["workers"]}
    assert names["workflows"]["state"] == "disabled"  # WORKFLOW_SCHEDULER_SECONDS=0 in tests
    assert h["resources"]["available"] is False or 0 <= h["resources"]["memory_percent"] <= 100
    cc = client.get("/api/command-center", headers=user["headers"]).json()
    assert {"counts", "active", "pending", "completed", "failed", "conversations", "halt", "settings"} <= set(cc)


# ------------------------------------------------------------------ custom agents
def test_custom_agent_lifecycle(client, user, db):
    boss = admin(client, db)
    body = {"name": "Interview Coach", "description": "Mock interviews",
            "prompt": "You run realistic mock technical interviews for AI/ML roles and give specific feedback.",
            "tools": ["web_search"], "keywords": ["interview", "mock interview"]}
    assert client.post("/api/control/agents", headers=user["headers"], json=body).status_code == 403
    bad = client.post("/api/control/agents", headers=boss["headers"], json={**body, "tools": ["rm_rf_everything"]})
    assert bad.status_code == 422
    r = client.post("/api/control/agents", headers=boss["headers"], json=body)
    assert r.status_code == 201, r.text
    agent_id = r.json()["id"]
    assert agent_id == "custom-interview-coach" and agent_id in AGENTS
    center = client.get("/api/agent-center", headers=user["headers"]).json()
    assert any(a["id"] == agent_id for a in center)
    off = client.patch(f"/api/admin/agents/{agent_id}", headers=boss["headers"], json={"enabled": False})
    assert off.status_code == 200 and off.json()["enabled"] is False
    upd = client.put(f"/api/control/agents/{agent_id}", headers=boss["headers"], json={"keywords": ["hiring"]})
    assert upd.json()["keywords"] == ["hiring"] and AGENTS[agent_id].keywords == ("hiring",)
    assert client.delete(f"/api/control/agents/{agent_id}", headers=boss["headers"]).status_code == 204
    assert agent_id not in AGENTS
    tools = client.get("/api/control/agents/tools", headers=user["headers"]).json()
    assert any(t["name"] == "web_search" for t in tools)


def test_restart_requires_finished_task(client, user, db):
    control._halted["on"] = True
    job = _queued(db, user, 1)[0]
    r = client.post(f"/api/control/tasks/{job.id}/restart", headers=user["headers"])
    assert r.status_code == 409
    job.status, job.finished_at = "failed", datetime.now(UTC) - timedelta(minutes=1)
    db.commit()
    control._halted["on"] = False
    assert client.post(f"/api/control/tasks/{job.id}/restart", headers=user["headers"]).status_code == 201


def test_several_wake_words_including_altron():
    assert command.normalize("Hey Altron, stop all running tasks") == "stop all running tasks"
    assert command.normalize("friday open notes", wake_word="jarvis, friday") == "open notes"
    assert command.normalize("jarvis what time is it", wake_word="jarvis, friday") == "what time is it"
