"""Orchestrator behaviour with a scripted (fake) language model."""
import json

import pytest
from conftest import ScriptedProvider, call, text

from app.agents import AGENTS, Orchestrator
from app.agents.orchestrator import extract_json
from app.config import settings
from app.models import Approval
from app.services import chat_service
from app.tools.files import user_root


class Recorder:
    def __init__(self):
        self.events = []

    async def __call__(self, kind, data):
        self.events.append((kind, data))

    def kinds(self):
        return [k for k, _ in self.events]


def test_extract_json_handles_fences_and_chatter():
    assert extract_json('Sure!\n```json\n{"steps": []}\n```') == {"steps": []}
    assert extract_json('Plan: {"a": {"b": 1}} trailing') == {"a": {"b": 1}}
    assert extract_json("no json here") is None


async def test_planner_dependent_steps_tools_review_and_synthesis(db):
    plan = {"intent": "research then code", "steps": [
        {"id": "s1", "agent": "research", "task": "Find the formula"},
        {"id": "s2", "agent": "coding", "task": "Write it to a file", "depends_on": ["s1"]}]}
    provider = ScriptedProvider([
        text(json.dumps(plan)),                                         # planner
        text("Formula: area = pi * r^2"),                               # research step (no tools)
        call("write_file", {"path": "area.py", "content": "import math\n"}),  # coding step tool call
        text("Saved area.py"),                                          # coding final
        text('{"verdict": "revise", "issues": ["No unit test for r=0"]}'),  # QA reviewer
        text("FINAL: researched and saved area.py"),                     # synthesis
    ])
    rec = Recorder()
    outcome = await Orchestrator(provider, db, rec, run_id="r1", conversation_id=None).run("area of circle code")
    assert outcome.agents == ["research", "coding"]
    assert outcome.response.startswith("FINAL")
    assert (user_root(None) / "area.py").exists()
    kinds = rec.kinds()
    assert kinds.index("plan") < kinds.index("tool_call") < kinds.index("tool_result") < kinds.index("review")
    assert [d["phase"] for k, d in rec.events if k == "phase"] == ["understand", "plan", "delegate", "execute", "verify"]
    # the dependent step receives its prerequisite's output as context
    assert "Formula: area" in provider.calls[2]["messages"][-1]["content"]
    # QA issues are passed to the synthesiser
    assert outcome.review == {"verdict": "revise", "issues": ["No unit test for r=0"]}
    assert "No unit test for r=0" in provider.calls[5]["messages"][-1]["content"]
    # structured agent-to-agent messages were recorded
    msgs = [(d["source"], d["target"], d["type"]) for k, d in rec.events if k == "agent_message"]
    assert ("orchestrator", "research", "delegate") in msgs and ("coding", "orchestrator", "result") in msgs
    assert ("testing", "orchestrator", "review") in msgs and ("orchestrator", "user", "synthesis") in msgs


async def test_least_privilege_denies_unlisted_tool(db):
    provider = ScriptedProvider([call("delete_file", {"path": "x"}), text("ok")])
    rec = Recorder()
    await Orchestrator(provider, db, rec, run_id="r2", conversation_id=None).run("hi", requested_agent="general")
    assert "tool_denied" in rec.kinds()
    tool_msg = provider.calls[1]["messages"][-1]
    assert tool_msg["role"] == "tool" and "not available" in tool_msg["content"]


async def test_gated_tool_creates_approval_and_does_not_execute(db):
    target = user_root(None) / "keep.txt"
    target.write_text("important")
    provider = ScriptedProvider([call("delete_file", {"path": "keep.txt"}), text("Waiting for approval.")])
    rec = Recorder()
    outcome = await Orchestrator(provider, db, rec, run_id="r3", conversation_id=None).run(
        "delete keep.txt", requested_agent="file")
    assert target.exists(), "gated action must not run before approval"
    assert len(outcome.pending_approvals) == 1
    assert "awaiting your approval" in outcome.response
    assert db.get(Approval, outcome.pending_approvals[0]).status == "pending"


async def test_tool_loop_is_bounded(db):
    provider = ScriptedProvider([call("get_datetime", {}, cid=f"c{i}") for i in range(50)])
    outcome = await Orchestrator(provider, db, Recorder(), run_id="r4", conversation_id=None).run(
        "time?", requested_agent="general")
    assert outcome.tool_calls == settings.max_tool_iterations


def test_approval_flow_end_to_end(client, user, monkeypatch):
    HEADERS = user["headers"]
    target = user_root(user["user"]["id"]) / "old.log"
    target.write_text("x")
    provider = ScriptedProvider([call("delete_file", {"path": "old.log"}), text("Requested deletion.")])
    monkeypatch.setattr(chat_service, "get_provider", lambda: provider)

    body = client.post("/api/chat", headers=HEADERS, json={"message": "delete old.log", "agent": "file"}).json()
    [approval_id] = body["pending_approvals"]
    assert target.exists()

    pending = client.get("/api/approvals", headers=HEADERS, params={"status": "pending"}).json()
    assert any(a["id"] == approval_id and a["tool"] == "delete_file" for a in pending)

    decided = client.post(f"/api/approvals/{approval_id}/decision", headers=HEADERS, json={"approved": True}).json()
    assert decided["status"] == "executed"
    assert not target.exists()
    again = client.post(f"/api/approvals/{approval_id}/decision", headers=HEADERS, json={"approved": True})
    assert again.status_code == 409

    convo = client.get(f"/api/conversations/{body['conversation_id']}", headers=HEADERS).json()
    assert "executed" in convo["messages"][-1]["content"]


def test_rejected_approval_never_executes(client, user, monkeypatch):
    HEADERS = user["headers"]
    target = user_root(user["user"]["id"]) / "keep2.txt"
    target.write_text("x")
    provider = ScriptedProvider([call("delete_file", {"path": "keep2.txt"}), text("ok")])
    monkeypatch.setattr(chat_service, "get_provider", lambda: provider)
    body = client.post("/api/chat", headers=HEADERS, json={"message": "delete keep2", "agent": "file"}).json()
    r = client.post(f"/api/approvals/{body['pending_approvals'][0]}/decision", headers=HEADERS,
                    json={"approved": False}).json()
    assert r["status"] == "rejected" and target.exists()


@pytest.mark.parametrize("agent_id", list(AGENTS))
def test_every_agent_tool_exists(agent_id):
    from app.tools import REGISTRY
    assert all(t in REGISTRY for t in AGENTS[agent_id].tools)
