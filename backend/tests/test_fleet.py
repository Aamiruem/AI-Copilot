"""Multi-Agent Control Center: 27 agents, least-privilege tools, permission gate, lifecycle, approvals, telemetry."""
import json
from datetime import timedelta

import pytest
from conftest import ScriptedProvider, call, make_user, text, wait_for

from app.agents.orchestrator import Orchestrator
from app.fleet import service as fleet
from app.fleet.catalog import AGENTS, BY_ID, CATEGORIES, LEAD, REVIEWER
from app.models import AgentMessage, Approval, FleetAgentState, FleetPermission, Job, User, now_utc
from app.services import chat_service
from app.tools import REGISTRY


class Recorder:
    def __init__(self):
        self.events = []

    async def __call__(self, kind, data):
        self.events.append((kind, data))


def admin(client, db):
    u = make_user(client)
    db.get(User, u["user"]["id"]).role = "admin"
    db.commit()
    return u


@pytest.fixture(autouse=True)
def clean_fleet(db):
    db.query(FleetPermission).delete()
    db.query(FleetAgentState).delete()
    db.commit()
    yield
    db.query(FleetPermission).delete()
    db.query(FleetAgentState).delete()
    db.commit()


def test_catalog_has_exactly_27_least_privilege_agents():
    assert len(AGENTS) == 27 and [a.number for a in AGENTS] == list(range(1, 28))
    assert len({a.icon for a in AGENTS}) == 27  # every agent has its own icon
    all_tools = set(REGISTRY)
    for a in AGENTS:
        assert set(a.tools) <= all_tools, a.id
        assert set(a.tools) != all_tools  # nobody gets every tool
        assert len(a.tools) <= 8 and a.responsibilities
    lead = BY_ID[LEAD]
    assert not any(fleet.locked(t) for t in lead.tools) and len(lead.tools) <= 2  # no unrestricted orchestrator
    assert {c[1] for c in CATEGORIES} >= {"Web Search", "File Reading", "Document Processing", "Image Processing",
                                          "Audio Processing", "Video Processing", "Code Execution",
                                          "Database Access", "API Access", "Browser Automation", "Data Analysis",
                                          "Email Integration", "Calendar Integration", "Deployment Tools",
                                          "System Monitoring"}


def test_overview_is_real_and_idle_by_default(client):
    u = make_user(client)
    data = client.get("/api/fleet/overview", headers=u["headers"]).json()
    assert data["kpis"]["total"] == 27 and data["kpis"]["busy"] == 0 and data["kpis"]["idle"] == 27
    assert all(c["status"] == "idle" and c["current_task"] == "" for c in data["agents"])
    assert data["me"]["can_manage"] == (u["user"]["role"] in {"super_admin", "admin", "developer", "operator"})
    assert len(data["groups"]) == 8 and sum(len(g["agents"]) for g in data["groups"]) == 27


def test_gate_enforces_role_levels_and_overrides(db):
    gate = fleet.build_roster(db).gate
    spec = fleet.build_roster(db).agents["ma-coding"]
    assert gate(spec, REGISTRY["read_file"], {}) == "allow"
    assert gate(spec, REGISTRY["write_file"], {}) == "allow"
    assert gate(spec, REGISTRY["run_python"], {}) == "approve"  # locked
    assert gate(spec, REGISTRY["send_email"], {}) == "deny"  # not in the role

    fleet.configure(db, "ma-coding", {"level": "restricted"}, "t@example.com", set())
    r = fleet.build_roster(db)
    assert r.gate(r.agents["ma-coding"], REGISTRY["write_file"], {}) == "approve"
    assert r.gate(r.agents["ma-coding"], REGISTRY["read_file"], {}) == "allow"
    fleet.grant(db, agent_id="ma-coding", tool="write_file", access="preapproved", hours=1, reason="",
                actor="t@example.com")
    r = fleet.build_roster(db)
    assert r.gate(r.agents["ma-coding"], REGISTRY["write_file"], {}) == "allow"

    fleet.configure(db, "ma-coding", {"level": "read_only"}, "t@example.com", set())
    r = fleet.build_roster(db)
    assert "write_file" not in r.agents["ma-coding"].tools
    assert r.gate(r.agents["ma-coding"], REGISTRY["write_file"], {}) == "deny"

    p = fleet.grant(db, agent_id="ma-math", tool="web_search", access="grant", hours=2, reason="lookup",
                    actor="t@example.com")
    r = fleet.build_roster(db)
    assert r.gate(r.agents["ma-math"], REGISTRY["web_search"], {}) == "allow"
    p.expires_at = now_utc() - timedelta(minutes=1)
    db.commit()
    r = fleet.build_roster(db)
    assert r.gate(r.agents["ma-math"], REGISTRY["web_search"], {}) == "deny"  # expired grants stop working

    fleet.grant(db, agent_id="ma-math", tool="calculator", access="deny", hours=None, reason="", actor="t")
    r = fleet.build_roster(db)
    assert r.gate(r.agents["ma-math"], REGISTRY["calculator"], {}) == "deny"


def test_permission_rules(client, db):
    h = admin(client, db)["headers"]
    bad = [
        {"agent_id": "ma-coding", "tool": "read_file", "access": "grant", "hours": 1},  # already in role
        {"agent_id": "ma-math", "tool": "web_search", "access": "grant"},  # out-of-role must be temporary
        {"agent_id": "ma-coding", "tool": "run_python", "access": "preapproved", "hours": 1},  # locked
        {"agent_id": "ma-math", "tool": "send_email", "access": "deny"},  # the agent never had it
    ]
    for body in bad:
        assert client.post("/api/fleet/permissions", headers=h, json=body).status_code == 409, body
    r = client.post("/api/fleet/permissions", headers=h,
                    json={"agent_id": "ma-math", "tool": "web_search", "access": "grant", "hours": 4,
                          "reason": "needs a constant"})
    assert r.status_code == 201 and r.json()["expires_at"]
    pid = r.json()["id"]
    detail = client.get("/api/fleet/agents/ma-math", headers=h).json()
    assert any(t["name"] == "web_search" and t["source"] == "temporary grant" for t in detail["tools"])
    assert client.delete(f"/api/fleet/permissions/{pid}", headers=h).json()["revoked_at"]
    assert client.delete(f"/api/fleet/permissions/{pid}", headers=h).status_code == 409
    detail = client.get("/api/fleet/agents/ma-math", headers=h).json()
    assert not any(t["name"] == "web_search" for t in detail["tools"])
    logs = client.get("/api/fleet/logs?agent=ma-math", headers=h).json()
    assert {"fleet.permission.grant", "fleet.permission.revoked"} <= {e["event"] for e in logs}
    # ordinary users can read but not change permissions
    u = make_user(client)["headers"]
    assert client.get("/api/fleet/permissions", headers=u).status_code == 200
    assert client.post("/api/fleet/permissions", headers=u, json={"agent_id": "ma-math", "tool": "calculator",
                                                                    "access": "deny"}).status_code == 403


def test_lifecycle_pause_resume_stop_restart(client, db):
    a = admin(client, db)
    h = a["headers"]
    assert client.post("/api/fleet/agents/ma-writing/action", headers=make_user(client)["headers"],
                       json={"action": "pause"}).status_code == 403
    assert client.post("/api/fleet/agents/ma-writing/action", headers=h, json={"action": "pause"}).json()["state"] == \
        "paused"
    t = client.post("/api/fleet/tasks", headers=h, json={"agent": "ma-writing", "prompt": "Write a haiku"}).json()
    assert t["status"] == "paused"  # waits while the agent is paused
    card = next(c for c in client.get("/api/fleet/overview", headers=h).json()["agents"] if c["id"] == "ma-writing")
    assert card["status"] == "paused" and card["queued"] == 1

    r = client.post("/api/fleet/agents/ma-writing/action", headers=h, json={"action": "resume"}).json()
    assert r["state"] == "active" and r["tasks_affected"] == 1
    wait_for(lambda: client.get("/api/fleet/tasks?agent=ma-writing", headers=h).json()[0]["status"] == "completed")

    client.post("/api/fleet/agents/ma-writing/action", headers=h, json={"action": "stop"})
    r = client.post("/api/fleet/tasks", headers=h, json={"agent": "ma-writing", "prompt": "Another"})
    assert r.status_code == 409 and "stopped" in r.json()["detail"]
    card = next(c for c in client.get("/api/fleet/overview", headers=h).json()["agents"] if c["id"] == "ma-writing")
    assert card["status"] == "stopped"

    # a failed task marks the agent failed until a restart clears it
    db.add(Job(user_id=a["user"]["id"], title="broken", prompt="x", agent="ma-data", status="failed",
               error="boom", finished_at=now_utc()))
    db.commit()
    card = next(c for c in client.get("/api/fleet/overview", headers=h).json()["agents"] if c["id"] == "ma-data")
    assert card["status"] == "failed" and card["last_error"] == "boom"
    client.post("/api/fleet/agents/ma-data/action", headers=h, json={"action": "restart"})
    card = next(c for c in client.get("/api/fleet/overview", headers=h).json()["agents"] if c["id"] == "ma-data")
    assert card["status"] == "idle"
    events = {e["event"] for e in client.get("/api/fleet/logs", headers=h).json()}
    assert {"fleet.agent.pause", "fleet.agent.resume", "fleet.agent.stop", "fleet.agent.restart"} <= events


def test_global_command_routes_to_fleet_specialists_in_demo_mode(client):
    u = make_user(client)
    h = u["headers"]
    preview = client.post("/api/fleet/preview", headers=h, json={"text": "Debug this python script"}).json()
    assert preview["matches"] and all(m["id"].startswith("ma-") for m in preview["matches"])
    t = client.post("/api/fleet/dispatch", headers=h, json={"text": "Debug this python script for me"}).json()
    assert t["agent"] == LEAD
    done = wait_for(lambda: next((x for x in client.get("/api/fleet/tasks", headers=h).json()
                                  if x["id"] == t["id"] and x["status"] == "completed"), None))
    assert done["plan"] and done["plan"][0]["agent"] in {"ma-python", "ma-coding"}
    assert "demo mode" in done["result"]
    assert client.get("/api/fleet/runs", headers=h).json()[0]["id"] == t["id"]
    # other users never see it
    assert client.get("/api/fleet/tasks", headers=make_user(client)["headers"]).json() == []


async def test_lead_plans_across_fleet_and_verification_reviews(db, user):
    plan = {"intent": "build", "domain": "code", "urgency": "normal", "complexity": "moderate", "clarify": [],
            "analysis": {}, "steps": [{"id": "s1", "agent": "ma-research", "task": "find the API", "depends_on": []},
                                      {"id": "s2", "agent": "ma-coding", "task": "write client", "depends_on": ["s1"]},
                                      {"id": "s3", "agent": "general", "task": "chat agent", "depends_on": []}]}
    provider = ScriptedProvider([text(json.dumps(plan)), text("API is X"), text("client code"),
                                 text('{"verdict": "pass", "issues": []}'), text("final answer")])
    roster = fleet.build_roster(db)
    uid = user["user"]["id"]
    outcome = await Orchestrator(provider, db, Recorder(), run_id="fleet-r1", conversation_id=None, user_id=uid,
                                 roster=roster).run("Build an API client", requested_agent=LEAD)
    assert outcome.agents == ["ma-research", "ma-coding"]  # the chat's "general" agent is not on this roster
    assert outcome.review == {"verdict": "pass", "issues": []}
    msgs = db.query(AgentMessage).filter(AgentMessage.run_id == "fleet-r1").all()
    assert {(m.source, m.target) for m in msgs if m.type == "delegate"} >= {(LEAD, "ma-research"),
                                                                             (LEAD, "ma-coding"), (LEAD, REVIEWER)}
    assert any(m.source == REVIEWER and m.type == "review" for m in msgs)
    roster_text = provider.calls[0]["messages"][0]["content"]
    assert "ma-coding" in roster_text and f"- {LEAD}:" not in roster_text and f"- {REVIEWER}:" not in roster_text


async def test_denied_and_gated_tools_inside_fleet_run(db, user):
    uid = user["user"]["id"]
    provider = ScriptedProvider([call("send_email", {"to": "a@b.co", "subject": "s", "body": "b"}),
                                 call("run_python", {"code": "print(1)"}, cid="c2"), text("done"),
                                 text('{"verdict": "pass", "issues": []}')])
    outcome = await Orchestrator(provider, db, Recorder(), run_id="fleet-r2", conversation_id=None, user_id=uid,
                                 roster=fleet.build_roster(db)).run("run it", requested_agent="ma-coding")
    tool_msgs = [m for m in provider.calls[2]["messages"] if m.get("role") == "tool"]  # the full conversation
    assert "not available" in tool_msgs[0]["content"]  # send_email is not a coding tool
    assert "PENDING_APPROVAL" in tool_msgs[1]["content"]  # run_python is locked
    [aid] = outcome.pending_approvals
    assert db.get(Approval, aid).agent == "ma-coding"


def test_approval_center_once_temporary_and_deny(client, db, monkeypatch):
    a = admin(client, db)
    h = a["headers"]
    fleet.configure(db, "ma-writing", {"level": "restricted"}, "t", set())
    provider = ScriptedProvider([call("write_file", {"path": "note.md", "content": "hi"}), text("asked"),
                                 text('{"verdict": "pass", "issues": []}')])
    monkeypatch.setattr(chat_service, "get_provider", lambda *_: provider)
    t = client.post("/api/fleet/tasks", headers=h, json={"agent": "ma-writing", "prompt": "save a note"}).json()
    wait_for(lambda: client.get("/api/fleet/tasks?agent=ma-writing", headers=h).json()[0]["status"] == "completed")
    [ap] = client.get("/api/fleet/approvals?status=pending", headers=h).json()
    assert ap["agent_name"] == "Content and Writing Specialist" and ap["consequence"] and ap["can_preapprove"]
    assert ap["task"]["id"] == t["id"] and ap["locked"] is False
    card = next(c for c in client.get("/api/fleet/overview", headers=h).json()["agents"] if c["id"] == "ma-writing")
    assert card["status"] == "awaiting_approval"

    r = client.post(f"/api/fleet/approvals/{ap['id']}/decide", headers=h, json={"decision": "temporary", "hours": 2})
    assert r.status_code == 200 and r.json()["status"] == "executed"
    task = client.get("/api/fleet/tasks?agent=ma-writing", headers=h).json()[0]
    assert "approved by" in task["result"]
    perms = client.get("/api/fleet/agents/ma-writing", headers=h).json()["permissions"]
    assert any(p["access"] == "preapproved" and p["live"] for p in perms)
    assert client.post(f"/api/fleet/approvals/{ap['id']}/decide", headers=h,
                       json={"decision": "deny"}).status_code == 409


def test_tool_registry_and_models(client, db):
    h = admin(client, db)["headers"]
    reg = client.get("/api/fleet/tools", headers=h).json()["categories"]
    by = {c["label"]: c for c in reg}
    assert by["Video Processing"]["tools"] == [] and by["Video Processing"]["connected"] is False
    assert by["Video Processing"]["note"]
    run_py = next(t for t in by["Code Execution"]["tools"] if t["name"] == "run_python")
    assert run_py["locked"] and {"ma-coding", "ma-python"} <= {x["id"] for x in run_py["agents"]}
    web = next(t for t in by["Web Search"]["tools"] if t["name"] == "web_search")
    assert web["available"] is False  # SEARCH_PROVIDER=none in tests: shown as not connected
    models = client.get("/api/fleet/models", headers=h).json()
    assert models["models"] == [] and len(models["assignments"]) == 27
    r = client.put("/api/fleet/agents/ma-math/config", headers=h, json={"model": "not-a-real-model"})
    assert r.status_code == 409


def test_workflows_accept_fleet_agents(client):
    h = make_user(client)["headers"]
    r = client.post("/api/workflows", headers=h, json={"name": "Fleet flow", "trigger": "manual",
                                                       "steps": [{"agent": "ma-research", "prompt": "Find X"},
                                                                 {"agent": "ma-writing", "prompt": "Summarise"}]})
    assert r.status_code == 201, r.text


def test_topology_shows_real_traffic_and_failures(client, db):
    u = make_user(client)
    h = u["headers"]
    empty = client.get("/api/fleet/topology", headers=h).json()
    agents = [n for n in empty["nodes"] if n["type"] == "agent"]
    assert len(agents) == 27 and all(n["health"] == "healthy" for n in agents)
    assert not [lk for lk in empty["links"] if lk["kind"] == "message"]  # no invented traffic
    assert any(n["type"] == "rag" for n in empty["nodes"])
    for i in range(3):
        db.add(AgentMessage(user_id=u["user"]["id"], run_id="r1", task_id=f"r1:{i}", parent_task_id="r1",
                            source="ma-orchestrator", target="ma-research", type="delegate", content="go"))
    db.add(Job(user_id=u["user"]["id"], title="Broken", prompt="x", agent="ma-research", status="failed", error="boom",
               started_at=now_utc() - timedelta(minutes=2), finished_at=now_utc()))
    db.commit()
    t = client.get("/api/fleet/topology", headers=h).json()
    msg = [lk for lk in t["links"] if lk["kind"] == "message"]
    assert msg == [{"source": "ma-orchestrator", "target": "ma-research", "kind": "message", "count": 3}]
    research = next(n for n in t["nodes"] if n["id"] == "ma-research")
    assert research["health"] == "critical" and "boom" in research["issues"][0]
    assert t["summary"]["critical"] >= 1 and t["flow"]["messages_24h"] == 3


def test_topology_with_configured_models_marks_failing_ones(client, db):
    from app.models import AutopilotModelCall

    u = make_user(client)
    uid = u["user"]["id"]
    for ok in (False, False, True):
        db.add(AutopilotModelCall(user_id=uid, task="coding", model="m-bad", ok=ok, latency_ms=100))
    db.add(AgentMessage(user_id=uid, run_id="r2", task_id="r2:1", parent_task_id="r2", source="ma-research",
                        target="ma-orchestrator", type="result", content="ok",
                        payload=json.dumps({"ms": 500, "model": "m-good"})))
    db.commit()
    listing = {"provider": "openai", "default": "m-good",
               "models": [{"id": "m-good", "source": "default", "kind": "advanced"},
                          {"id": "m-bad", "source": "configured", "kind": "fast"}]}
    t = fleet.topology(db, uid, listing)
    models = {n["id"]: n for n in t["nodes"] if n["type"] == "model"}
    assert models["model:m-good"]["health"] == "healthy" and models["model:m-good"]["default"] is True
    assert models["model:m-good"]["calls"] == 1 and models["model:m-good"]["avg_ms"] == 500  # agent steps count
    assert models["model:m-bad"]["health"] == "critical" and models["model:m-bad"]["calls"] == 3
    assert any(lk["kind"] == "uses" and lk["target"] == "model:m-good" for lk in t["links"])


def test_observability_measures_real_agent_steps(client, db):
    u = make_user(client)
    uid, h = u["user"]["id"], u["headers"]
    empty = client.get("/api/fleet/observability", headers=h).json()
    assert empty["agents"] == [] and empty["summary"]["success_rate"] is None  # nothing invented
    old = now_utc() - timedelta(hours=1)
    for i, ms in enumerate((100, 300)):  # two finished steps for the researcher
        db.add(AgentMessage(user_id=uid, run_id="r", task_id=f"r:{i}", parent_task_id="r", source="ma-orchestrator",
                            target="ma-research", type="delegate", content="go", created_at=old))
        db.add(AgentMessage(user_id=uid, run_id="r", task_id=f"r:{i}", parent_task_id="r", source="ma-research",
                            target="ma-orchestrator", type="result", content="ok", created_at=old,
                            payload=json.dumps({"ms": ms, "tokens": {"in": 10, "out": 5}, "model": "m1"})))
    db.add(AgentMessage(user_id=uid, run_id="r", task_id="r:9", parent_task_id="r", source="ma-orchestrator",
                        target="ma-research", type="delegate", content="never answered", created_at=old))
    db.add(AgentMessage(user_id=uid, run_id="s", task_id="s:1", parent_task_id="s", source="ma-orchestrator",
                        target="ma-coding", type="delegate", content="working on it"))
    db.commit()
    o = client.get("/api/fleet/observability", headers=h).json()
    research = next(a for a in o["agents"] if a["id"] == "ma-research")
    assert research["steps"] == 2 and research["failed"] == 1 and research["avg_ms"] == 200
    assert research["p95_ms"] == 300 and research["tokens"] == 30 and research["model"] == "m1"
    assert research["error_rate"] == 33.3 and research["health"] == "degraded" and sum(research["throughput"]) == 2
    coder = next(a for a in o["agents"] if a["id"] == "ma-coding")
    assert coder["running"] == 1 and coder["health"] == "active"
    assert o["summary"]["steps"] == 2 and o["summary"]["failed"] == 1 and o["summary"]["running"] == 1
