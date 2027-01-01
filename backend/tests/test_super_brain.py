"""ALTRON's Super Brain: reading a request, recall, project, specialists, habits, automations and the live panel."""

from datetime import UTC, datetime, timedelta

import pytest

from app.api import altron as altron_api
from app.fleet.catalog import BY_ID
from app.jarvis import computer, pcdaily, super_brain
from app.models import AltronLog, AltronMemory, Job, User, Workflow
from app.services import control
from tests.conftest import make_user
from tests.test_altron_core import ask
from tests.test_jarvis import FakeLLM, fake_engines  # noqa: F401 - pytest fixture

A = "/api/altron"


def uid(db, u) -> str:
    return db.query(User).filter(User.email == u["email"]).one().id


@pytest.fixture()
def on_pc(monkeypatch, tmp_path):
    """Stand-in Downloads and Desktop; never the real folders."""
    monkeypatch.setattr(computer, "require", lambda host: None)
    monkeypatch.setattr(computer, "_permit", lambda *a, **k: None)
    monkeypatch.setattr(computer, "UNDO_DIR", tmp_path / "undo")
    folders = {"downloads": tmp_path / "Downloads", "desktop": tmp_path / "Desktop", "documents": tmp_path / "Documents"}
    for f in folders.values():
        f.mkdir()
    monkeypatch.setattr(computer, "roots", lambda: folders)
    return folders


# ------------------------------------------------------------------ reading
@pytest.mark.parametrize(("text", "tone"), [
    ("I'm tired today.", "tired"), ("main thak gaya", "tired"), ("i am not tired", ""), ("this still doesn't work, fix it", "frustrated"),
    ("there is too much work and I feel overwhelmed", "stressed"), ("I feel low today", "sad"), ("I don't understand this", "confused"),
    ("awesome, it works", "happy"), ("open chrome", ""), ("what is the boiling point of water", ""),
])
def test_tone_is_read_from_the_words(text, tone):
    assert super_brain.read(text)["tone"] == tone


def test_urgency_length_and_the_honest_limits():
    r = super_brain.read("urgent: give me a short answer")
    assert r["urgent"] and r["length"] == "short"
    assert super_brain.read("explain it step by step")["length"] == "detailed"
    g = super_brain.guidance(r)
    assert "never claim to have feelings" in g and "at most two sentences" in g and "a guess" in g


@pytest.mark.parametrize(("text", "agent"), [
    ("debug this python function", "coding"), ("is this link phishing", "security"), ("find duplicate files", "files"),
    ("write a caption for my post", "communication"), ("tell me a joke", ""),
])
def test_the_specialist_that_fits(text, agent):
    assert super_brain.agent_for(text) == agent


def test_recall_keeps_rules_and_the_best_matches():
    rows = [AltronMemory(kind="fact", content=f"Random thing number {i}") for i in range(60)]
    rows[3].content, rows[5].kind, rows[5].content = "My bakery website uses Django", "instruction", "Answer in Hindi"
    got = [m.content for m in super_brain.recall(rows, "how is the bakery website going", 10)]
    assert len(got) == 10 and "My bakery website uses Django" in got and "Answer in Hindi" in got
    assert super_brain.recall(rows[:5], "x") == rows[:5]


# ------------------------------------------------------------------ answers
def test_the_reading_reaches_the_model_and_the_page(client, user, fake_engines):  # noqa: F811
    cloud = fake_engines["cloud"] = FakeLLM("gemini", "g-1", "Rest first.")
    out = ask(client, user["headers"], "I'm tired today and my report is not finished", mode="advisor")
    assert out["reading"]["tone"] == "tired" and out["reading"]["project"] is False
    assert "worn out" in cloud.calls[-1][0]["content"]
    assert "reading" not in ask(client, user["headers"], "I'm tired today and my report is not finished", mode="")


def test_remember_and_continue_my_project(client, user, fake_engines):  # noqa: F811
    cloud = fake_engines["cloud"] = FakeLLM("gemini", "g-1", "The menu is next.")
    h = user["headers"]
    assert ask(client, h, "Continue my project.")["intent"] == "project_unknown"
    assert ask(client, h, "remember my project is a website for my bakery")["intent"] == "memory_save"
    assert client.get(f"{A}/memories", headers=h).json()[0]["kind"] == "project"
    out = ask(client, h, "Continue my project.")
    assert out["reply"] == "The menu is next." and out["reading"]["project"]
    assert "a website for my bakery" in cloud.calls[-1][0]["content"]
    assert ask(client, h, "remember my project is password: hunter2secret!")["intent"] == "memory_refused"


def test_remember_this_project_uses_the_conversation(client, user):
    out = ask(client, user["headers"], "remember this project",
              history=[{"role": "user", "content": "Build a shop app in Flutter"}, {"role": "assistant", "content": "Sure."}])
    assert "shop app in Flutter" in out["reply"]


def test_daily_tasks_come_from_real_records(client, user):
    out = ask(client, user["headers"], "Handle my daily tasks.")
    assert out["intent"] == "daily" and "no open task" in out["reply"]


def test_a_chosen_model_answers_and_never_weakens_privacy(client, user, fake_engines, monkeypatch):  # noqa: F811
    from app.jarvis import engines

    groq = FakeLLM("groq", "groq-1", "From Groq.")
    monkeypatch.setattr(engines, "connected_providers", lambda: {"groq": groq})
    h = user["headers"]
    assert ask(client, h, "write a poem about rain", mode="advisor", engine="groq")["reply"] == "From Groq."
    assert ask(client, h, "write a poem about rain", mode="advisor", engine="claude")["intent"] == "engine_missing"
    client.put("/api/jarvis/settings", json={"policy": "local_only"}, headers=h)
    assert ask(client, h, "write a poem about rain", mode="advisor", engine="groq")["intent"] == "engine_blocked"
    assert client.post("/api/jarvis/ask", json={"text": "hi", "engine": "nope"}, headers=h).status_code == 422


# ------------------------------------------------------------------ live, brain, stop
def test_the_new_routes_need_a_sign_in(client):
    for path in ("live", "brain", "memories/search?q=tea", "automations/pc"):
        assert client.get(f"{A}/{path}").status_code == 401
    for path in ("stop", "automations/plan", "automations", "read-file"):
        assert client.post(f"{A}/{path}", json={"text": "check my pc every day"}).status_code == 401


def test_live_and_stop_touch_only_my_tasks(client, user, db):
    other = make_user(client)
    for who, status in ((user, "paused"), (user, "completed"), (other, "paused")):
        db.add(Job(user_id=uid(db, who), title=f"Job {status}", prompt="x", agent="ma-research", status=status))
    db.add(AltronMemory(user_id=uid(db, user), kind="project", content="The bakery site"))
    db.commit()
    v = client.get(f"{A}/live", headers=user["headers"]).json()
    assert v["task_count"] == 1 and v["tasks"][0]["status"] == "paused"
    assert v["memory"]["project"] == "The bakery site" and v["halted"] is False
    assert client.post(f"{A}/stop", headers=user["headers"]).json() == {"stopped": 1}
    assert client.get(f"{A}/live", headers=user["headers"]).json()["task_count"] == 0
    assert client.get(f"{A}/live", headers=other["headers"]).json()["task_count"] == 1


def test_brain_shows_twelve_agents_with_their_real_record(client, user, db):
    db.add(Job(user_id=uid(db, user), title="t", prompt="x", agent="ma-research", status="completed"))
    db.commit()
    v = client.get(f"{A}/brain", headers=user["headers"]).json()
    by = {a["id"]: a for a in v["agents"]}
    assert len(by) == 12 and by["research"]["done"] == 1 and by["coding"]["done"] == 0 and by["pc"]["page"] == "pc"
    assert set(v["parts"]) == {"reasoning", "emotion", "context", "prediction", "checking"}
    assert {a["fleet"] for a in by.values() if a["fleet"]} <= set(BY_ID)  # each is one the fleet can really start


def test_habits_are_suggested_and_never_run(client, user, db):
    me, now = uid(db, user), datetime.now(UTC)
    for d in range(3):
        at = now - timedelta(days=d, minutes=5)
        db.add(AltronLog(user_id=me, kind="action", title="open chrome", ok=True, created_at=at))
        db.add(AltronLog(user_id=me, kind="action", title="Altron, open gmail", ok=True, created_at=at + timedelta(minutes=1)))
    for i in range(2):
        db.add(AltronLog(user_id=me, kind="action", title="open photoshop", ok=False, created_at=now - timedelta(hours=i + 1)))
    db.commit()
    items = client.get(f"{A}/brain", headers=user["headers"]).json()["items"]
    assert items[0]["kind"] == "chain" and items[0]["fill"] == "When I say get started, open chrome and open gmail"
    assert any(i["kind"] == "failing" and "photoshop" in i["text"] for i in items)


# ------------------------------------------------------------------ memory search, files
def test_memory_search_by_words_and_by_meaning(client, user, monkeypatch):
    h = user["headers"]
    monkeypatch.setattr(altron_api, "embeddings_enabled", lambda: False)
    for c in ("I drink green tea", "My car is red"):
        client.post(f"{A}/memories", json={"content": c, "kind": "result"}, headers=h)
    r = client.get(f"{A}/memories/search?q=tea", headers=h).json()
    assert r["how"] == "words" and [m["content"] for m in r["items"]] == ["I drink green tea"]

    sent = []

    async def embed(texts):
        sent.extend(texts)
        return [[1.0, 0.0] if "tea" in t or "drink" in t or "beverage" in t else [0.0, 1.0] for t in texts]

    monkeypatch.setattr(altron_api, "embeddings_enabled", lambda: True)
    monkeypatch.setattr(altron_api, "embed", embed)
    monkeypatch.setattr(altron_api, "_vectors", {})
    r = client.get(f"{A}/memories/search?q=favourite beverage", headers=h).json()
    assert r["how"] == "meaning" and [m["content"] for m in r["items"]] == ["I drink green tea"]
    client.put("/api/jarvis/settings", json={"policy": "local_only"}, headers=h)
    sent.clear()
    assert client.get(f"{A}/memories/search?q=tea", headers=h).json()["how"] == "words" and not sent


def test_a_file_is_read_and_not_stored(client, user):
    h = user["headers"]
    r = client.post(f"{A}/read-file", files={"file": ("../../notes.txt", b"The plan is ready")}, headers=h)
    assert r.status_code == 200 and r.json()["name"] == "notes.txt" and "plan is ready" in r.json()["text"]
    assert client.post(f"{A}/read-file", files={"file": ("x.exe", b"MZ\x00\x01")}, headers=h).status_code == 422


# ------------------------------------------------------------------ automations
@pytest.mark.parametrize(("text", "do", "when"), [
    ("ALTRON, create an automation that organizes my downloads every evening.", "tidy_downloads", "every day at 19:00"),
    ("tidy my desktop every evening at 7:30", "tidy_desktop", "every day at 19:30"),
    ("check my pc every 2 hours", "pc_health", "every 2 hours"),
    ("summarise the AI news every morning at 9 am", "workflow", "every day at 09:00"),
    ("find new tenders every week", "workflow", "every week"),
    ("write a report about my sales", "workflow", "when you start it"),
])
def test_a_sentence_becomes_a_plan(text, do, when):
    p = super_brain.plan_automation(text)
    assert (p["do"], super_brain.when_text(p)) == (do, when)


def test_plans_that_are_refused_or_wait_for_a_yes():
    for bad in ("post a photo every monday", "check my pc every 2 minutes", "every day at 25:00 check my pc", "every day"):
        with pytest.raises(super_brain.PlanError):
            super_brain.plan_automation(bad)
    assert super_brain.plan_automation("email my client a report every day")["checkpoint"]
    assert not super_brain.plan_automation("summarise the news every day")["checkpoint"]


def test_a_workflow_is_previewed_then_made(client, user, db):
    h, body = user["headers"], {"text": "email my client a report every day at 6 pm", "offset": 330}
    p = client.post(f"{A}/automations/plan", json=body, headers=h).json()
    assert p["steps"][0] == "Wait for your yes" and db.query(Workflow).filter(Workflow.user_id == uid(db, user)).count() == 0
    made = client.post(f"{A}/automations", json=body, headers=h)
    assert made.status_code == 201 and "18:00" in made.json()["say"]
    w = db.query(Workflow).filter(Workflow.user_id == uid(db, user)).one()
    assert w.trigger == "daily" and w.daily_time == "18:00" and w.utc_offset_minutes == 330


def test_downloads_are_sorted_at_the_time_and_can_be_undone(client, user, db, on_pc):
    import os

    h, me = user["headers"], uid(db, user)
    f = on_pc["downloads"] / "photo.jpg"
    f.write_bytes(b"x")
    os.utime(f, (1_600_000_000, 1_600_000_000))
    body = {"text": "create an automation that organizes my downloads every evening", "offset": 330}
    p = client.post(f"{A}/automations/plan", json=body, headers=h).json()
    assert "1 file." in p["notes"][0] and client.get(f"{A}/automations/pc", headers=h).json() == []
    job = client.post(f"{A}/automations", json=body, headers=h).json()
    row = client.get(f"{A}/automations/pc", headers=h).json()[0]
    due = datetime.fromisoformat(row["next"])
    assert (due + timedelta(minutes=330)).strftime("%H:%M") == "19:00"

    assert pcdaily.run_due(db, due - timedelta(minutes=1)) == 0 and f.exists()
    control.emergency_stop(db, "test", "test")
    assert pcdaily.run_due(db, due) == 0 and f.exists()
    control.resume_operations(db, "test")
    assert pcdaily.run_due(db, due) == 1 and not f.exists()
    assert pcdaily.run_due(db, due) == 0  # never twice
    row = client.get(f"{A}/automations/pc", headers=h).json()[0]
    assert "sorted 1 file" in row["said"] and row["next"] > due.isoformat()
    assert db.query(AltronLog).filter(AltronLog.user_id == me, AltronLog.detail.contains("sorted 1 file")).count() == 1
    assert computer.undo_history(me)["items"][0]["moved"] == 1

    other = make_user(client)["headers"]
    assert client.get(f"{A}/automations/pc", headers=other).json() == []
    assert client.delete(f"{A}/automations/pc/{job['id']}", headers=other).status_code == 404
    assert client.post(f"{A}/automations/pc/{job['id']}", json={"on": False}, headers=h).json()[0]["on"] is False
    assert pcdaily.run_due(db, due + timedelta(days=5)) == 0
    assert client.delete("/api/auth/me/data", headers=h).json()["deleted"]["altron_pc_jobs"] == 1


def test_this_pcs_folders_cannot_be_scheduled_from_elsewhere(client, user):
    r = client.post(f"{A}/automations", json={"text": "organize my downloads every evening"}, headers=user["headers"])
    assert r.status_code == 403
