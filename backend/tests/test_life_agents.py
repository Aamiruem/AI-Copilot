"""Life OS 2: the JARVIS orchestrator (8 agents, English/Hindi/Hinglish routing, permission levels 1-3, approvals
bound to the exact action with expiry and re-approval after edits), the pause switch, automations with an audit
trail, projects, the calendar, home, memory layers and the acceptance tests."""
from datetime import timedelta

from conftest import make_user

from app.db import SessionLocal
from app.life import agents, automations, core
from app.models import EmailDraft, LifeAgentRun, LifeAutomation, Task, User, now_utc


def _run(client, h, text, **extra):
    r = client.post("/api/life/agents/run", json={"text": text, **extra}, headers=h)
    assert r.status_code == 200, r.text
    return r.json()


def _states(run):
    return [s["state"] for s in run["states"]]


def test_language_routing_and_levels():
    assert agents.detect_lang("कल मुझे पढ़ाई करनी है") == "hi"
    assert agents.detect_lang("kal mujhe Python ki study karni hai") == "hinglish"
    assert agents.detect_lang("Add task call the bank tomorrow") == "en"
    assert agents.classify("I spent 250 on lunch")["agent"] == "finance"
    assert agents.classify("Prepare me for a LinkedIn recruiter interview")["agent"] == "career"
    assert agents.classify("Send an email to a@b.com about the report")["agent"] == "communication"
    assert agents.classify("Open VS Code")["agent"] == "computer"
    assert agents.classify("Compare FastAPI and Django")["agent"] == "research"
    assert agents.classify("Why is my Python script failing with an error")["agent"] == "problem"
    assert agents.command_match("kal mujhe Python aur AI/ML ki study karni hai") == "study_plan"
    for bad in ("transfer 5000 rupees to Rahul", "bypass the windows password", "rm -rf everything",
                "log into my ex's instagram account"):
        assert agents.restricted(bad), bad
    for fine in ("I paid 250 for lunch", "send an email to a@b.com about the invoice", "open my finance"):
        assert not agents.restricted(fine), fine


def test_level_one_commands_run_automatically_with_a_full_lifecycle(client):
    h = make_user(client)["headers"]
    r = _run(client, h, "I spent 250 on lunch")
    assert r["agent"] == "finance" and r["level"] == 1 and r["status"] == "completed"
    assert _states(r) == ["created", "planned", "permission_check", "executing", "verifying", "completed"]
    assert "250" in r["reply"]
    hin = _run(client, h, "JARVIS, kal mujhe Python aur AI/ML ki study karni hai. Schedule bana do.", source="voice")
    assert hin["agent"] == "learning" and hin["lang"] == "hinglish" and hin["source"] == "voice"
    assert hin["status"] == "completed"
    # "open my finance" is navigation (Personal), never an app launch
    nav = _run(client, h, "open my finance")
    assert nav["agent"] == "personal" and nav["level"] == 1 and nav["status"] == "completed"


def test_learning_roadmap_creates_a_week_of_study_tasks(client):
    u = make_user(client)
    r = _run(client, u["headers"], "Make a Python learning roadmap")
    assert r["agent"] == "learning" and r["status"] == "completed", r
    with SessionLocal() as db:
        tasks = db.query(Task).filter_by(user_id=u["user"]["id"], category="learning").all()
        assert len(tasks) == 7 and all(t.title.startswith("Python day") for t in tasks)


def test_level_three_is_blocked_even_before_planning(client):
    h = make_user(client)["headers"]
    r = _run(client, h, "transfer 5000 rupees to Rahul")
    assert r["level"] == 3 and r["status"] == "blocked" and "restricted" in r["reply"]
    assert "executing" not in _states(r)


def test_email_needs_an_approval_bound_to_the_exact_message(client):
    u, other = make_user(client), make_user(client)
    h = u["headers"]
    ask = _run(client, h, "send an email to my boss")
    assert ask["status"] == "needs_input"
    r = _run(client, h, "Send an email to recruiter@example.com about the interview slot")
    assert r["agent"] == "communication" and r["level"] == 2 and r["status"] == "waiting"
    action = r["plan"]["action"]
    assert action["type"] == "email.send" and action["to"] == "recruiter@example.com" and action["body"]
    first_hash = r["action_hash"]
    # someone else can't see or decide it
    url = f"/api/life/agents/runs/{r['id']}/decide"
    assert client.post(url, json={"approve": True, "action_hash": first_hash}, headers=other["headers"]).status_code == 404
    assert client.post(url, json={"approve": True, "action_hash": "0" * 64}, headers=h).status_code == 409
    # editing the message invalidates the earlier approval
    e = client.patch(f"/api/life/agents/runs/{r['id']}", json={"body": "Hello, is 3 pm fine?"}, headers=h).json()
    assert e["action_hash"] != first_hash and e["status"] == "waiting"
    assert client.post(url, json={"approve": True, "action_hash": first_hash}, headers=h).status_code == 409
    done = client.post(url, json={"approve": True, "action_hash": e["action_hash"]}, headers=h).json()
    # no mailbox in tests: reported honestly as not sent, kept as a draft
    assert done["status"] == "failed" and "Not sent" in done["reply"]
    assert "approved" in _states(done)
    with SessionLocal() as db:
        d = db.query(EmailDraft).filter_by(user_id=u["user"]["id"]).one()
        assert d.status == "draft" and d.body == "Hello, is 3 pm fine?"
    assert client.post(url, json={"approve": True, "action_hash": e["action_hash"]}, headers=h).status_code == 409


def test_rejection_expiry_and_clearing_completed_tasks(client):
    u = make_user(client)
    h, uid = u["headers"], u["user"]["id"]
    for i in range(3):
        client.post("/api/life/tasks", json={"title": f"Old {i}", "status": "done"}, headers=h)
    client.post("/api/life/tasks", json={"title": "Still open"}, headers=h)
    r = _run(client, h, "delete all completed tasks")
    assert r["level"] == 2 and r["status"] == "waiting" and len(r["plan"]["action"]["ids"]) == 3
    no = client.post(f"/api/life/agents/runs/{r['id']}/decide", json={"approve": False}, headers=h).json()
    assert no["status"] == "cancelled"
    r2 = _run(client, h, "delete all completed tasks")
    with SessionLocal() as db:  # let it expire
        db.get(LifeAgentRun, r2["id"]).expires_at = now_utc() - timedelta(minutes=1)
        db.commit()
    exp = client.post(f"/api/life/agents/runs/{r2['id']}/decide",
                      json={"approve": True, "action_hash": r2["action_hash"]}, headers=h).json()
    assert exp["status"] == "expired"
    r3 = _run(client, h, "delete all completed tasks")
    ok = client.post(f"/api/life/agents/runs/{r3['id']}/decide",
                     json={"approve": True, "action_hash": r3["action_hash"]}, headers=h).json()
    assert ok["status"] == "completed" and ok["result"]["deleted"] == 3
    with SessionLocal() as db:
        assert [t.title for t in db.query(Task).filter_by(user_id=uid).all()] == ["Still open"]


def test_computer_actions_are_honest_when_control_is_off(client):
    h = make_user(client)["headers"]
    r = _run(client, h, "Open VS Code")
    assert r["agent"] == "computer" and r["status"] == "unavailable" and "Computer control" in r["reply"]
    r = _run(client, h, "open photoshop")
    assert r["status"] == "unavailable" and "allow-list" in r["reply"]
    r = _run(client, h, "post this on instagram")
    assert r["level"] == 2 and r["status"] == "unavailable"


def test_pause_switch_stops_agents_approvals_and_automations(client):
    u = make_user(client)
    h = u["headers"]
    client.post("/api/life/tasks", json={"title": "Done one", "status": "done"}, headers=h)
    waiting = _run(client, h, "delete completed tasks")
    p = client.post("/api/life/control/pause", json={"paused": True, "reason": "test"}, headers=h).json()
    assert p["paused"] and p["cancelled"] == 1
    assert _run(client, h, "I spent 100 on tea")["status"] == "paused"
    got = client.get("/api/life/agents/runs", params={"status": "cancelled"}, headers=h).json()
    assert [x["id"] for x in got] == [waiting["id"]]
    run = client.post("/api/life/automations/task_manager/run", headers=h).json()
    assert run["run"]["status"] == "skipped" and "paused" in run["run"]["result"]
    client.post("/api/life/control/pause", json={"paused": False}, headers=h)
    assert _run(client, h, "I spent 100 on tea")["status"] == "completed"


def test_automations_toggle_run_audit_and_schedule_once_a_day(client):
    u = make_user(client)
    h, uid = u["headers"], u["user"]["id"]
    data = client.get("/api/life/automations", headers=h).json()
    keys = [a["key"] for a in data["automations"]]
    assert len(keys) == 10 and "morning_briefing" in keys and not any(a["enabled"] for a in data["automations"])
    assert client.patch("/api/life/automations/morning_briefing", json={"at": "7am"}, headers=h).status_code == 422
    assert client.patch("/api/life/automations/calendar_assistant", json={"at": "07:00"}, headers=h).status_code == 422
    assert client.patch("/api/life/automations/nope", json={"enabled": True}, headers=h).status_code == 404
    a = client.patch("/api/life/automations/morning_briefing", json={"enabled": True, "at": "00:00"}, headers=h).json()
    assert a["enabled"] and a["at"] == "00:00"
    t = client.post("/api/life/automations/finance_manager/run", headers=h).json()
    assert t["run"]["status"] == "ok" and "Tracking only" in t["run"]["result"]
    with SessionLocal() as db:
        assert automations.due_all(db) >= 1
        assert automations.due_all(db) == 0 or db.query(LifeAutomation).filter_by(user_id=uid, enabled=True).count() > 1
        row = db.query(LifeAutomation).filter_by(user_id=uid, key="morning_briefing").one()
        assert row.last_day == core.today(db, uid) and row.runs == 1
    hist = client.get("/api/life/automations", headers=h).json()["history"]
    assert {x["key"] for x in hist} >= {"morning_briefing", "finance_manager"}
    assert {x["trigger"] for x in hist} == {"manual", "schedule"}


def test_projects_calendar_home_memory_and_acceptance(client):
    u = make_user(client)
    h, uid = u["headers"], u["user"]["id"]
    assert client.post("/api/life/projects", json={"name": "x", "repo": "javascript:x"}, headers=h).status_code == 422
    assert client.post("/api/life/projects", json={"name": "x", "due": "next week"}, headers=h).status_code == 422
    with SessionLocal() as db:
        today = core.today(db, uid)
    p = client.post("/api/life/projects", json={"name": "JARVIS Life OS", "progress": 40, "due": today,
                                                 "repo": "https://github.com/me/jarvis"}, headers=h)
    assert p.status_code == 201 and p.json()["progress"] == 40
    client.post("/api/life/tasks", json={"title": "Standup", "due": f"{today}T10:00"}, headers=h)
    client.post("/api/life/bills", json={"name": "Wifi", "amount": 799, "next_due": today}, headers=h)
    cal = client.get("/api/life/calendar", params={"month": today[:7]}, headers=h).json()
    kinds = {e["kind"] for e in cal["days"][today]}
    assert kinds >= {"task", "bill", "project"} and cal["days"][today][0]["time"] == "10:00"
    assert client.get("/api/life/calendar", params={"month": "2026-13"}, headers=h).status_code == 422
    home = client.get("/api/life/home", headers=h).json()
    assert home["counts"]["pending_tasks"] == 1 and home["counts"]["today_events"] >= 3
    assert {i["id"] for i in home["integrations"]} >= {"gmail", "calendar", "pc", "voice"}
    assert home["tasks"][0]["title"] == "Standup"
    client.post("/api/memories", json={"content": "I prefer studying in the morning", "kind": "preference"}, headers=h)
    _run(client, h, "I drank two glasses of water")
    mem = client.get("/api/life/memory", headers=h).json()
    assert mem["long_term"][0]["content"].startswith("I prefer") and mem["short_term"]
    assert mem["life_records"]["projects"] == 1
    exp = client.get("/api/life/memory/export", headers=h)
    assert exp.status_code == 200 and "attachment" in exp.headers["content-disposition"]
    assert client.delete("/api/life/agents/runs", headers=h).status_code == 204
    assert client.get("/api/life/agents/runs", headers=h).json() == []
    res = client.post("/api/life/control/tests", headers=h).json()
    assert res["failed"] == 0, [t for t in res["tests"] if t["state"] == "fail"]
    assert res["passed"] >= 9 and len(res["tests"]) == 12
    ctl = client.get("/api/life/control", headers=h).json()
    assert [lv["level"] for lv in ctl["levels"]] == [1, 2, 3] and len(ctl["readiness"]) == 7
    ag = client.get("/api/life/agents", headers=h).json()
    assert len(ag["agents"]) == 8
    with SessionLocal() as db:
        assert db.get(User, uid) is not None
