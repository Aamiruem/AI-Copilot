"""Jiwa workflows: steps wait for Jiwa's own report, retries, approvals, stop, inputs, schedule, and the PC bridge."""
from datetime import UTC, datetime, timedelta

import pytest

from app import desktop_agents as agents
from app import jiwa_flows as flows
from app.config import settings
from app.db import SessionLocal
from app.jarvis import computer
from app.models import JiwaFlow, JiwaFlowRun, Notification, User

from conftest import make_user, wait_for

URL = "/api/desktop-agents/jiwa"


class FakeJiwa:
    """Answers like Jiwa's command pipe. `script` maps a command to the endings it gives, one per attempt."""

    def __init__(self):
        self.open, self.sent, self.stops, self.launched = True, [], 0, []
        self.script: dict[str, list] = {}
        self.busy = self.review = False
        self.task = {"id": 0, "state": "idle", "text": ""}

    def talk(self, op, text=""):
        if not self.open:
            return None
        if op == "status":
            return {"ok": True, "busy": self.busy, "review": self.review, "voice": False, "task": dict(self.task)}
        if op == "stop":
            self.stops += 1
        if op == "do":
            self.sent.append(text)
            endings = self.script.get(text)
            state, said = endings.pop(0) if endings else ("done", "Done")
            self.task = {"id": self.task["id"] + 1, "state": state, "text": said}
            return {"ok": True, "id": self.task["id"]}
        return {"ok": True}

    def launch(self, *flags):
        self.launched.append(flags)
        self.open = True


@pytest.fixture()
def jiwa(client, monkeypatch):
    fake = FakeJiwa()
    monkeypatch.setattr(settings, "jarvis_allow_computer_control", True)
    monkeypatch.setattr(computer, "LOOPBACK", computer.LOOPBACK | {"testclient"})
    monkeypatch.setattr(agents, "_jiwa_talk", fake.talk)
    monkeypatch.setattr(agents, "_jiwa_launch", fake.launch)
    monkeypatch.setattr(flows, "POLL", 0.02)
    u = make_user(client)
    with SessionLocal() as db:
        db.query(JiwaFlowRun).delete()
        db.query(JiwaFlow).delete()
        db.get(User, u["user"]["id"]).role = "admin"
        db.commit()
    fake.h, fake.email, fake.user_id = u["headers"], u["user"]["email"], u["user"]["id"]
    yield fake
    with SessionLocal() as db:
        for r in db.query(JiwaFlowRun).filter(JiwaFlowRun.status.in_(flows.ACTIVE)):
            r.stop = True
        db.commit()
    wait_for(lambda: not _active())


def _active():
    with SessionLocal() as db:
        return db.query(JiwaFlowRun).filter(JiwaFlowRun.status.in_(flows.ACTIVE)).count()


def make(client, jiwa, steps, **over):
    r = client.post(f"{URL}/flows", headers=jiwa.h, json={"name": "Test", "steps": steps, **over})
    assert r.status_code == 200, r.text
    return r.json()


def run(client, jiwa, flow, **inputs):
    r = client.post(f"{URL}/flows/{flow['id']}/run", headers=jiwa.h, json={"inputs": inputs})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def view(client, jiwa, run_id):
    return next(r for r in client.get(f"{URL}/flows", headers=jiwa.h).json()["runs"] if r["id"] == run_id)


def ended(client, jiwa, run_id):
    return wait_for(lambda: (v := view(client, jiwa, run_id))["status"] not in flows.ACTIVE and v)


def test_needs_the_same_gate_as_the_desktop_agents_and_is_private(client, jiwa, monkeypatch):
    flow = make(client, jiwa, [{"text": "Notepad kholo"}])
    other = make_user(client)
    assert client.get(f"{URL}/flows", headers=other["headers"]).status_code == 403  # a plain user role
    with SessionLocal() as db:
        db.get(User, other["user"]["id"]).role = "admin"
        db.commit()
    assert client.get(f"{URL}/flows", headers=other["headers"]).json()["flows"] == []
    assert client.post(f"{URL}/flows/{flow['id']}/run", headers=other["headers"], json={}).status_code == 404
    assert client.post(f"{URL}/flows/{flow['id']}/delete", headers=other["headers"]).status_code == 404
    monkeypatch.setattr(settings, "jarvis_allow_computer_control", False)
    assert client.post(f"{URL}/flows/{flow['id']}/run", headers=jiwa.h, json={}).status_code == 403
    assert client.get(f"{URL}/flows").status_code == 401
    assert jiwa.sent == []


def test_runs_steps_in_order_with_inputs_and_keeps_the_history(client, jiwa):
    flow = make(client, jiwa, [{"text": "Notepad  kholo"}, {"kind": "wait", "seconds_to_wait": 1},
                               {"text": "likho {{note}} for {{who}}"}], inputs={"who": "Asha", "old": "x"})
    assert flow["input_names"] == ["note", "who"] and flow["inputs"] == {"note": "", "who": "Asha"}
    r = client.post(f"{URL}/flows/{flow['id']}/run", headers=jiwa.h, json={})
    assert r.status_code == 422 and "note" in r.json()["detail"]
    done = ended(client, jiwa, run(client, jiwa, flow, note="call {{who}} back"))
    assert done["status"] == "done" and [s["state"] for s in done["steps"]] == ["done"] * 3
    # a value is text: braces inside it are not filled in again
    assert jiwa.sent == ["Notepad kholo", "likho call {{who}} back for Asha"]
    f = client.get(f"{URL}/flows", headers=jiwa.h).json()["flows"][0]
    assert f["runs_count"] == 1 and f["last_status"] == "done"


def test_a_failed_or_only_answered_step_stops_the_run_and_retries_first(client, jiwa):
    jiwa.script = {"a": [("failed", "Not found"), ("done", "Done")], "b": [("answered", "I can't see it.")]}
    flow = make(client, jiwa, [{"text": "a", "retries": 1}, {"text": "b"}, {"text": "c"}])
    done = ended(client, jiwa, run(client, jiwa, flow))
    assert jiwa.sent == ["a", "a", "b"]
    assert done["status"] == "failed" and "Step 2" in done["message"] and "can't see it" in done["message"]
    assert [s["state"] for s in done["steps"]] == ["done", "failed", "skipped"] and done["steps"][0]["tries"] == 2

    jiwa.script = {"b": [("failed", "No")]}
    flow = make(client, jiwa, [{"text": "b", "on_fail": "continue"}, {"text": "c"}])
    done = ended(client, jiwa, run(client, jiwa, flow))
    assert done["status"] == "done" and "1 step did not work" in done["message"]


def test_taking_over_in_jiwa_ends_the_run_without_retrying(client, jiwa):
    jiwa.script = {"a": [("stopped", "Paused. You took over.")]}
    flow = make(client, jiwa, [{"text": "a", "retries": 3, "on_fail": "continue"}, {"text": "b"}])
    done = ended(client, jiwa, run(client, jiwa, flow))
    assert done["status"] == "stopped" and "took over" in done["message"] and jiwa.sent == ["a"]


def test_approve_step_waits_for_the_person(client, jiwa):
    flow = make(client, jiwa, [{"kind": "approve", "text": "Look first"}, {"text": "go"}])
    for yes, status, sent in ((True, "done", ["go"]), (False, "stopped", ["go"])):
        rid = run(client, jiwa, flow)
        wait_for(lambda rid=rid: view(client, jiwa, rid)["status"] == "waiting")
        r = client.post(f"{URL}/flow-runs/{rid}/answer", headers=jiwa.h, json={"yes": yes})
        assert r.status_code == 200
        assert ended(client, jiwa, rid)["status"] == status and jiwa.sent == sent
    assert client.post(f"{URL}/flow-runs/{rid}/answer", headers=jiwa.h, json={"yes": True}).status_code == 409


def test_one_at_a_time_and_stop_reaches_jiwa(client, jiwa):
    jiwa.script = {"long": [("running", "")]}
    flow = make(client, jiwa, [{"text": "long"}, {"text": "never"}])
    rid = run(client, jiwa, flow)
    wait_for(lambda: jiwa.sent)
    assert client.post(f"{URL}/flows/{flow['id']}/run", headers=jiwa.h, json={}).status_code == 409
    assert client.post(f"{URL}/flows/{flow['id']}/delete", headers=jiwa.h).status_code == 409
    assert client.get(f"{URL}/flows", headers=jiwa.h).json()["active"]["id"] == rid
    assert client.post(f"{URL}/flow-runs/{rid}/stop", headers=jiwa.h).status_code == 200
    done = ended(client, jiwa, rid)
    assert done["status"] == "stopped" and [s["state"] for s in done["steps"]] == ["stopped", "skipped"]
    assert jiwa.stops >= 1 and jiwa.sent == ["long"]
    assert client.post(f"{URL}/flows/{flow['id']}/delete", headers=jiwa.h).json() == {"ok": True}


def test_a_step_that_takes_too_long_is_stopped_but_jiwas_question_does_not_count(client, jiwa, monkeypatch):
    jiwa.script = {"slow": [("running", "")]}
    flow = make(client, jiwa, [{"text": "slow", "timeout": 10}])
    with SessionLocal() as db:  # shorter than the page allows, to keep the test quick
        f = db.get(JiwaFlow, flow["id"])
        f.steps = f.steps.replace('"timeout": 10', '"timeout": 0.3')
        db.commit()
    jiwa.review = False
    rid = run(client, jiwa, flow)
    wait_for(lambda: jiwa.sent)
    jiwa.review = True
    wait_for(lambda: "approval" in view(client, jiwa, rid)["steps"][0]["result"] or _active() == 0)
    if _active():
        jiwa.review = False
    done = ended(client, jiwa, rid)
    assert done["status"] == "failed" and "Not finished" in done["message"] and jiwa.stops >= 1


def test_opens_jiwa_in_the_tray_and_refuses_an_old_copy(client, jiwa):
    jiwa.open = False
    flow = make(client, jiwa, [{"text": "a"}])
    assert ended(client, jiwa, run(client, jiwa, flow))["status"] == "done"
    assert jiwa.launched == [("--login",)]
    old = jiwa.talk
    agents._jiwa_talk = lambda op, text="": {"ok": False} if op == "status" else old(op, text)
    done = ended(client, jiwa, run(client, jiwa, flow))
    assert done["status"] == "failed" and "older copy" in done["message"] and jiwa.sent == ["a"]


def test_a_run_cut_off_by_a_restart_is_closed(client, jiwa):
    flow = make(client, jiwa, [{"text": "a"}])
    with SessionLocal() as db:
        db.add(JiwaFlowRun(id="dead", flow_id=flow["id"], owner=jiwa.email, name="Test", status="running", beat=1.0,
                           log='[{"kind": "command", "text": "a", "state": "running", "result": ""}]'))
        db.commit()
    data = client.get(f"{URL}/flows", headers=jiwa.h).json()
    assert data["active"] is None and data["runs"][0]["status"] == "interrupted"
    assert data["runs"][0]["steps"][0]["state"] == "stopped"


def test_validation(client, jiwa):
    bad = [{"steps": []}, {"steps": [{"text": "  "}]}, {"steps": [{"text": "a"}], "trigger": "daily", "daily_time": "25:00"},
           {"steps": [{"text": "a"}], "weekdays": [7]}, {"steps": [{"text": "a", "retries": 9}]},
           {"steps": [{"text": "a"}], "trigger": "interval", "interval_minutes": 1},
           {"steps": [{"text": "say {{x}}"}], "trigger": "daily"}]  # nobody is there to fill it in
    for body in bad:
        assert client.post(f"{URL}/flows", headers=jiwa.h, json={"name": "n", **body}).status_code == 422, body
    for t in client.get(f"{URL}/flows", headers=jiwa.h).json()["templates"]:  # every example can be saved as it is
        body = {k: v for k, v in t.items() if k not in ("id", "description")}
        assert client.post(f"{URL}/flows", headers=jiwa.h, json=body).status_code == 200, t["id"]


def test_next_run_uses_this_pcs_clock_and_the_chosen_days():
    f = JiwaFlow(trigger="daily", daily_time="09:30", weekdays="[0, 1]", enabled=True, interval_minutes=60)
    wednesday = datetime(2026, 12, 23, 12, 0).astimezone()
    nxt = flows.next_run(f, wednesday.astimezone(UTC)).astimezone()
    assert (nxt.weekday(), nxt.hour, nxt.minute, nxt.day) == (0, 9, 30, 28)
    f.weekdays = "[]"
    assert flows.next_run(f, wednesday.astimezone(UTC)).astimezone().day == 24
    f.enabled = False
    assert flows.next_run(f) is None


def test_schedule_starts_once_reports_and_skips_what_is_late(client, jiwa):
    flow = make(client, jiwa, [{"text": "a"}], trigger="interval", interval_minutes=30)
    due = datetime.fromisoformat(flow["next_run_at"]) + timedelta(seconds=5)
    assert flows.run_due(due - timedelta(minutes=1)) == 0
    assert flows.run_due(due) == 1 and flows.run_due(due) == 0
    wait_for(lambda: jiwa.sent and not _active())
    latest = client.get(f"{URL}/flows", headers=jiwa.h).json()["runs"][0]
    assert latest["reason"] == "schedule" and latest["status"] == "done"

    def told():
        with SessionLocal() as db:
            return db.query(Notification).filter(Notification.user_id == jiwa.user_id,
                                                 Notification.title.contains("Jiwa workflow")).count()
    wait_for(lambda: told() == 1)
    assert flows.run_due(due + timedelta(hours=5)) == 0  # the PC was off: not started hours later
    latest = client.get(f"{URL}/flows", headers=jiwa.h).json()["runs"][0]
    assert latest["status"] == "skipped" and "was off" in latest["message"] and jiwa.sent == ["a"]
    with SessionLocal() as db:  # the owner lost the permission
        db.get(User, jiwa.user_id).role = "user"
        due = db.get(JiwaFlow, flow["id"]).next_run_at.replace(tzinfo=UTC)
        db.commit()
    assert flows.run_due(due) == 0 and jiwa.sent == ["a"]


def test_the_pc_bridge_serves_the_same_workflows(client, jiwa, monkeypatch):
    from fastapi.testclient import TestClient

    from app import pcbridge
    from app.jarvis import pcinfo

    monkeypatch.setattr(pcinfo, "LOOPBACK", pcinfo.LOOPBACK | {"testclient"})
    flow = make(client, jiwa, [{"text": "a"}])

    async def signed_in(request):
        return {"email": jiwa.email.upper(), "permissions": ["desktop.agents"]}

    monkeypatch.setattr(pcbridge, "_signed_in", signed_in)
    c = TestClient(pcbridge.app, base_url="http://127.0.0.1:8765")
    data = c.get("/bridge/desk/jiwa/flows").json()
    assert [f["id"] for f in data["flows"]] == [flow["id"]]
    r = c.post(f"/bridge/desk/jiwa/flows/{flow['id']}/run", json={})
    assert r.status_code == 200, r.text
    assert ended(client, jiwa, r.json()["id"])["status"] == "done"
