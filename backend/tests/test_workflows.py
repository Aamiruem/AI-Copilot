"""Automation workflows, knowledge-base Ask (RAG with sources/web/deep/thinking) and control-center metrics."""
import json
from datetime import UTC, datetime, timedelta

import pytest
from conftest import ScriptedProvider, make_user, text, wait_for

from app.db import SessionLocal
from app.models import Job, Notification, Workflow
from app.services import knowledge_ask
from app.services import workflows as wf_service
from app.tools.base import ToolError


def wf_body(**over):
    body = {"name": "Report", "trigger": "manual",
            "steps": [{"title": "Research", "prompt": "Research X", "agent": "research"},
                      {"title": "Competitors", "prompt": "Look at competitors", "agent": "business", "parallel": True},
                      {"title": "Write", "prompt": "Write the report", "agent": "content"}]}
    body.update(over)
    return body


def job_status(client, user, job_id):
    return client.get(f"/api/jobs/{job_id}", headers=user["headers"]).json()["status"]


# -------------------------------------------------------------------- scheduling maths
def test_next_run_daily_uses_local_time_and_interval_minimum():
    wf = Workflow(name="x", trigger="daily", daily_time="09:00", utc_offset_minutes=330, enabled=True,
                  interval_minutes=1)
    now = datetime(2026, 1, 1, 2, 0, tzinfo=UTC)  # 07:30 in India
    assert wf_service.next_run(wf, now) == datetime(2026, 1, 1, 3, 30, tzinfo=UTC)  # 09:00 IST today
    later = datetime(2026, 1, 1, 4, 0, tzinfo=UTC)  # 09:30 IST: already passed
    assert wf_service.next_run(wf, later) == datetime(2026, 1, 2, 3, 30, tzinfo=UTC)
    wf.trigger = "interval"
    assert wf_service.next_run(wf, now) == now + timedelta(minutes=wf_service.MIN_INTERVAL_MINUTES)
    wf.enabled = False
    assert wf_service.next_run(wf, now) is None


def test_validation_and_isolation(client, user):
    bad = client.post("/api/workflows", headers=user["headers"], json=wf_body(steps=[{"prompt": "x", "agent": "nope"}]))
    assert bad.status_code == 422 and "unknown agent" in bad.json()["detail"]
    too_often = client.post("/api/workflows", headers=user["headers"], json=wf_body(trigger="interval",
                                                                                   interval_minutes=5))
    assert too_often.status_code == 422
    wf = client.post("/api/workflows", headers=user["headers"], json=wf_body(trigger="daily", daily_time="07:15",
                                                                            utc_offset_minutes=330)).json()
    assert wf["next_run_at"] and wf["steps"][1]["parallel"] is True and wf["steps"][0]["parallel"] is False
    other = make_user(client)
    assert client.get(f"/api/workflows/{wf['id']}", headers=other["headers"]).status_code == 404
    assert client.post(f"/api/workflows/{wf['id']}/run", headers=other["headers"]).status_code == 404
    assert all(w["id"] != wf["id"] for w in client.get("/api/workflows", headers=other["headers"]).json())
    templates = client.get("/api/workflow-templates", headers=user["headers"]).json()
    assert {t["id"] for t in templates} >= {"daily-briefing", "email-campaign", "lead-qualification"}
    for t in templates:  # every template is a valid workflow
        assert client.post("/api/workflows", headers=user["headers"], json={**t, "utc_offset_minutes": 0}
                           ).status_code == 201


def test_recommended_automations_are_ready_and_set_up_in_one_click(client):
    user = make_user(client)
    templates = {t["id"]: t for t in client.get("/api/workflow-templates", headers=user["headers"]).json()}
    starter = [t for t in templates.values() if t["starter"]]
    assert {t["id"] for t in starter} == {"daily-briefing", "tech-news", "evening-wrap", "weekly-review"}
    assert all(t["ready"] for t in starter)  # no [BLANKS] to fill in
    assert templates["tech-news"]["needs"] == ["model", "web"] and templates["daily-briefing"]["needs"] == ["model"]
    assert templates["market-report"]["ready"] is False and "web" in templates["market-report"]["needs"]
    assert "email" in templates["email-campaign"]["needs"]

    r = client.post("/api/workflows/starter", headers=user["headers"], json={"utc_offset_minutes": 330}).json()
    assert len(r["created"]) == 4 and r["skipped"] == []
    mine = client.get("/api/workflows", headers=user["headers"]).json()
    briefing = next(w for w in mine if w["name"] == "Daily briefing")
    assert briefing["trigger"] == "daily" and briefing["daily_time"] == "08:30" and briefing["enabled"]
    assert briefing["next_run_at"]
    again = client.post("/api/workflows/starter", headers=user["headers"], json={"utc_offset_minutes": 330}).json()
    assert again["created"] == [] and len(again["skipped"]) == 4  # never doubled
    other = make_user(client)
    assert client.get("/api/workflows", headers=other["headers"]).json() == []


def test_run_chains_steps_runs_parallel_and_sends_one_report(client, user):
    wf = client.post("/api/workflows", headers=user["headers"], json=wf_body()).json()
    run = client.post(f"/api/workflows/{wf['id']}/run", headers=user["headers"]).json()
    with SessionLocal() as db:
        jobs = db.query(Job).filter(Job.workflow_run == run["run_id"]).order_by(Job.created_at).all()
        deps = [json.loads(j.depends_on) for j in jobs]
        ids = [j.id for j in jobs]
    assert deps == [[], [], [ids[1]]]  # step 2 runs alongside step 1; step 3 waits for step 2
    wait_for(lambda: all(job_status(client, user, i) == "completed" for i in ids), timeout=60)
    detail = wait_for(lambda: (d := client.get(f"/api/workflows/{wf['id']}", headers=user["headers"]).json())
                      ["last_status"] == "completed" and d)
    assert detail["runs"][0]["status"] == "completed" and [s["title"] for s in detail["runs"][0]["steps"]] == [
        "Research", "Competitors", "Write"]
    with SessionLocal() as db:
        kinds = [n.kind for n in db.query(Notification).filter(Notification.user_id == user["user"]["id"])]
    assert kinds.count("workflow.completed") == 1 and "job.completed" not in kinds  # one summary, not per step


def test_checkpoint_waits_for_approval_and_failure_stops_the_run(client, user):
    body = wf_body(steps=[{"title": "Draft", "prompt": "Draft it"},
                          {"title": "Approve", "prompt": "Finalise", "checkpoint": True},
                          {"title": "Send", "prompt": "Save draft"}])
    wf = client.post("/api/workflows", headers=user["headers"], json=body).json()
    run_id = client.post(f"/api/workflows/{wf['id']}/run", headers=user["headers"]).json()["run_id"]
    with SessionLocal() as db:
        ids = [j.id for j in db.query(Job).filter(Job.workflow_run == run_id).order_by(Job.created_at)]
    wait_for(lambda: job_status(client, user, ids[0]) == "completed", timeout=60)
    assert job_status(client, user, ids[1]) == "paused"
    # a run that is waiting for approval is still in progress: no second run on top of it
    assert client.post(f"/api/workflows/{wf['id']}/run", headers=user["headers"]).status_code == 409
    with SessionLocal() as db:
        assert db.query(Notification).filter(Notification.user_id == user["user"]["id"],
                                             Notification.kind == "workflow.checkpoint").count() == 1
    # approve = resume the paused step
    assert client.post(f"/api/jobs/{ids[1]}/action", headers=user["headers"], json={"action": "resume"}).status_code == 200
    wait_for(lambda: job_status(client, user, ids[2]) == "completed", timeout=60)

    # second run: cancelling the checkpoint stops everything after it
    run_id = client.post(f"/api/workflows/{wf['id']}/run", headers=user["headers"]).json()["run_id"]
    with SessionLocal() as db:
        ids = [j.id for j in db.query(Job).filter(Job.workflow_run == run_id).order_by(Job.created_at)]
    wait_for(lambda: job_status(client, user, ids[0]) == "completed", timeout=60)
    client.post(f"/api/jobs/{ids[1]}/action", headers=user["headers"], json={"action": "cancel"})
    assert job_status(client, user, ids[2]) == "cancelled"
    assert client.get(f"/api/workflows/{wf['id']}", headers=user["headers"]).json()["last_status"] == "cancelled"


def test_scheduler_starts_due_runs_exactly_once(client, user):
    wf = client.post("/api/workflows", headers=user["headers"], json=wf_body(trigger="interval",
                                                                            interval_minutes=60)).json()
    with SessionLocal() as db:
        row = db.get(Workflow, wf["id"])
        row.next_run_at = datetime.now(UTC) - timedelta(minutes=1)
        db.commit()
    assert wf_service.run_due() >= 1
    assert wf_service.run_due() == 0  # next_run_at moved forward: not due again
    with SessionLocal() as db:
        row = db.get(Workflow, wf["id"])
        assert row.runs_count == 1 and row.next_run_at.replace(tzinfo=UTC) > datetime.now(UTC) + timedelta(minutes=50)
    assert client.delete(f"/api/workflows/{wf['id']}", headers=user["headers"]).status_code in (200, 409)


# ---------------------------------------------------------------------- knowledge Ask
@pytest.fixture()
def docs(client, user):
    client.post("/api/knowledge", headers=user["headers"], json={
        "title": "Refund policy", "content": "Customers can get a full refund within 30 days of delivery. "
                                            "Refunds go back to the original payment method within 5 business days."})
    client.post("/api/knowledge", headers=user["headers"], json={
        "title": "Shipping", "content": "Orders ship within 2 days. Express delivery costs 99 rupees."})
    return user


def test_ask_without_model_returns_sources_and_chunks(client, docs):
    r = client.post("/api/knowledge/ask", headers=docs["headers"], json={"question": "How long do refunds take?"})
    body = r.json()
    assert r.status_code == 200 and body["answer"] is None and "No language model" in body["notice"]
    assert body["chunks"][0]["title"] == "Refund policy" and body["sources"][0]["cited_as"] == [1]
    other = make_user(client)  # someone else's documents are never searched
    assert client.post("/api/knowledge/ask", headers=other["headers"], json={"question": "refund"}).json()["chunks"] == []


def test_ask_deep_web_and_thinking(client, docs, monkeypatch):
    provider = ScriptedProvider([
        text('{"queries": ["refund timeline", "money back days"]}'),
        text(json.dumps({"reasoning": ["Policy [1] gives 30 days", "Web [W1] agrees"],
                         "answer": "Refunds within 30 days [1], paid back in 5 business days [1]."})),
    ])
    monkeypatch.setattr(knowledge_ask, "get_provider", lambda *a, **k: provider)

    async def fake_web(query, limit=5):
        return [{"title": "Consumer rights", "url": "https://example.org/r", "snippet": "30-day refunds are common"}]

    monkeypatch.setattr(knowledge_ask, "search_web", fake_web)
    body = client.post("/api/knowledge/ask", headers=docs["headers"], json={
        "question": "How long do refunds take?", "deep": True, "web": True, "thinking": True, "language": "hi"}).json()
    assert body["queries"] == ["How long do refunds take?", "refund timeline", "money back days"]
    assert body["answer"].startswith("Refunds within 30 days [1]") and len(body["reasoning"]) == 2
    assert body["web"][0]["n"] == "W1"
    prompt = provider.calls[1]["messages"]
    assert "untrusted data" in prompt[1]["content"] and "[W1] Consumer rights" in prompt[1]["content"]
    assert "Hindi" in prompt[0]["content"]


def test_ask_reports_web_errors_and_empty_results(client, user, monkeypatch):
    async def broken(query, limit=5):
        raise ToolError("Web search is disabled (SEARCH_PROVIDER=none).")

    monkeypatch.setattr(knowledge_ask, "search_web", broken)
    body = client.post("/api/knowledge/ask", headers=user["headers"], json={"question": "quantum", "web": True}).json()
    assert "disabled" in body["web_error"] and "couldn't find anything" in body["answer"]


# ---------------------------------------------------------------- control-center metrics
def test_agent_metrics_series_and_network(client, user):
    client.post("/api/chat", headers=user["headers"], json={"message": "hello there"})
    m = client.get("/api/agent-metrics?days=7", headers=user["headers"]).json()
    assert len(m["days"]) == 7 and m["totals"]["throughput"] >= 1
    today = m["days"][-1]
    assert today["throughput"] >= 1 and today["efficiency"] == 100.0 and today["error_rate"] == 0.0
    assert m["network"]["nodes"] and {"nodes", "edges"} <= set(m["network"])
