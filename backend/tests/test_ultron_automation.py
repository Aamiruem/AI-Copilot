"""ULTRON AI Automation: fifteen agents with measured states and fixes, orchestrator jobs per user, emergency stop."""
from conftest import make_user

from app.db import SessionLocal
from app.models import SocialAccount
from app.services import control

STATES = {"online", "limited", "offline", "halted"}


def test_fifteen_agents_report_measured_states_with_a_fix_when_not_ready(client):
    u = make_user(client)
    r = client.get("/api/ultron/automation", headers=u["headers"])
    assert r.status_code == 200, r.text
    hub = r.json()
    ids = [a["id"] for a in hub["agents"]]
    assert len(ids) == 15 and len(set(ids)) == 15
    assert {"whatsapp", "social", "video", "audio", "email", "computer", "security"} <= set(ids)
    for a in hub["agents"]:
        assert a["state"] in STATES and a["name"] and a["duty"] and a["view"]
        if a["state"] in ("limited", "offline"):
            assert a["fix"], a  # every agent that is not ready says what to do
    by = {a["id"]: a for a in hub["agents"]}
    assert by["whatsapp"]["state"] == "limited" and "WHATSAPP_TOKEN" in by["whatsapp"]["fix"]  # sandbox, nothing sent
    assert by["email"]["state"] == "offline" and "app password" in by["email"]["fix"]
    assert by["social"]["state"] == "limited"
    assert hub["ready"] == sum(a["state"] == "online" for a in hub["agents"]) and hub["total"] == 15
    assert len(hub["recipes"]) >= 5 and all("[" not in x["prompt"] for x in hub["recipes"])

    with SessionLocal() as db:  # a connected social account makes the social agent ready
        db.add(SocialAccount(user_id=u["user"]["id"], platform="linkedin", label="Me", status="connected"))
        db.commit()
    social = next(a for a in client.get("/api/ultron/automation", headers=u["headers"]).json()["agents"]
                  if a["id"] == "social")
    assert social["state"] == "online" and "1 account connected" in social["detail"]


def test_emergency_stop_halts_the_agents_that_act(client):
    u = make_user(client)
    with SessionLocal() as db:
        control.emergency_stop(db, "test", "test")
    try:
        by = {a["id"]: a for a in client.get("/api/ultron/automation", headers=u["headers"]).json()["agents"]}
        assert by["whatsapp"]["state"] == "halted" and by["computer"]["state"] == "halted"
        assert by["voice"]["state"] != "halted" and by["security"]["state"] == "online"
    finally:
        with SessionLocal() as db:
            control.resume_operations(db, "test")


def test_jobs_go_to_the_orchestrator_and_stay_private(client):
    a, b = make_user(client), make_user(client)
    assert client.post("/api/ultron/automation/run", json={"text": "hi"}, headers=a["headers"]).status_code == 422
    r = client.post("/api/ultron/automation/run", json={"text": "Manage my day and list my open tasks"},
                    headers=a["headers"])
    assert r.status_code == 201, r.text
    job = r.json()
    assert job["agent"] == "ma-orchestrator" and job["title"].startswith("Manage my day")
    mine = client.get("/api/ultron/automation/jobs", headers=a["headers"]).json()
    assert job["id"] in [j["id"] for j in mine]
    assert job["id"] not in [j["id"] for j in client.get("/api/ultron/automation/jobs", headers=b["headers"]).json()]


def test_inbox_jobs_need_the_mailbox_and_agents_can_read_it(client):
    from app.agents.registry import AGENTS
    from app.fleet.catalog import BY_ID
    from app.tools.base import REGISTRY
    from app.ultron import automation

    assert automation.needs_inbox("Summarise my recent emails")
    assert automation.needs_inbox("check my Gmail inbox")
    assert not automation.needs_inbox("Write an email to my landlord about the leak")
    assert "read_inbox" in REGISTRY and REGISTRY["read_inbox"].risk == "read"
    assert "read_inbox" in BY_ID["ma-writing"].tools and len(BY_ID["ma-writing"].tools) <= 8
    assert "read_inbox" in AGENTS["email"].tools

    u = make_user(client)
    r = client.post("/api/ultron/automation/run", json={"text": "Summarise my recent emails"}, headers=u["headers"])
    assert r.status_code == 409 and "Email Agent" in r.json()["detail"]
