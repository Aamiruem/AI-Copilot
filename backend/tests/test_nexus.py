"""Alexa (Nexus): wake words, reminders at a day or clock time saved as tasks before Alexa confirms them, answers in
Alexa's own voice through the shared engine, and a dashboard counted only from the user's own records."""
import json
from datetime import datetime

from conftest import make_user

from app.api import nexus
from app.jarvis import brain

NOW = datetime(2026, 12, 21, 10, 30)  # a Monday, 10:30


def test_wake_words():
    for said in ("Alexa, open Chrome", "Hey Nexus open Chrome", "hello nexus, open Chrome", "OK Alexa: open Chrome"):
        assert nexus.strip_wake(said) == "open Chrome", said
    assert nexus.strip_wake("Hey Nexus") == "" and nexus.strip_wake("open Alexa's page") == "open Alexa's page"


def test_reminder_phrases():
    r = nexus.parse_reminder("Remind me tomorrow at 9 AM to prepare for my interview.", NOW)
    assert r == {"title": "prepare for your interview", "due_local": datetime(2026, 12, 22, 9, 0), "past": False}
    r = nexus.parse_reminder("remind me to call mom at 6:15 pm tomorrow", NOW)
    assert r["title"] == "call mom" and r["due_local"] == datetime(2026, 12, 22, 18, 15)
    assert nexus.parse_reminder("remind me to stretch at 7", NOW)["due_local"] == datetime(2026, 12, 22, 7, 0)
    assert nexus.parse_reminder("remind me on friday to pay rent", NOW)["due_local"] == datetime(2026, 12, 25, 9, 0)
    assert nexus.parse_reminder("remind me next monday at 10 am to plan", NOW)["due_local"] == datetime(2026, 12, 28,
                                                                                                         10, 0)
    assert nexus.parse_reminder("remind me tonight at 8 to read", NOW)["due_local"] == datetime(2026, 12, 21, 20, 0)
    assert nexus.parse_reminder("remind me today at 8 am to run", NOW)["past"] is True
    # no day or clock time: the existing timer skill handles these
    assert nexus.parse_reminder("remind me to drink water in 10 minutes", NOW) is None
    assert nexus.parse_reminder("remind me to buy milk", NOW) is None
    assert nexus.parse_reminder("what time is it", NOW) is None
    assert nexus.parse_reminder("remind me at 25 to x", NOW) is None


def test_reminder_is_saved_and_read_back(client):
    h = make_user(client)["headers"]
    r = client.post("/api/nexus/command", json={"text": "Alexa, remind me tomorrow at 9 AM to prepare for my interview"},
                    headers=h).json()
    assert r["status"] == "done" and r["reply"].startswith("Done. I'll remind you to prepare for your interview tomorrow")
    tasks = client.get("/api/tasks", headers=h).json()
    saved = next(t for t in tasks if t["id"] == r["reminder"]["id"])
    assert saved["title"] == "prepare for your interview" and saved["due"] == r["reminder"]["due"]
    # the stream answers at once with one "done" line, and the dashboard lists it
    s = client.post("/api/nexus/command/stream", json={"text": "remind me on friday at 5 pm to submit the report"},
                    headers=h)
    events = [json.loads(line) for line in s.text.splitlines() if line.strip()]
    assert len(events) == 1 and events[0]["result"]["status"] == "done"
    d = client.get("/api/nexus/dashboard", headers=h).json()
    assert [x["title"] for x in d["reminders"]] == ["prepare for your interview", "submit the report"]
    assert d["counts"]["reminders"] == 2 and d["recent"][0]["kind"] == "reminder"


def test_alexa_answers_in_its_own_voice(client, monkeypatch):
    seen = []

    async def fake_ask(db, user, text, history, ctx=None, mode="", topic="", spoken=False, on_delta=None, **kw):
        seen.append((mode, text))
        if on_delta:
            await on_delta("Hello!")
        return {"reply": "Hello!"}

    monkeypatch.setattr(brain, "ask", fake_ask)
    h = make_user(client)["headers"]
    r = client.post("/api/nexus/command/stream", json={"text": "Hey Nexus, how are you doing today?"}, headers=h)
    events = [json.loads(line) for line in r.text.splitlines() if line.strip()]
    assert events[-1]["type"] == "done" and events[-1]["result"]["reply"] == "Hello!"
    assert seen == [("alexa", "how are you doing today?")]
    wake = client.post("/api/nexus/command", json={"text": "Hello Nexus"}, headers=h).json()
    assert wake["kind"] == "wake" and wake["reply"] == "Yes? I'm listening."
    assert "ALEXA PERSONA" in brain.ALTRON_MODES["alexa"] and "alexa" in brain.PERSONAS


def test_dashboard_counts_only_real_records(client):
    h = make_user(client)["headers"]
    d = client.get("/api/nexus/dashboard", params={"days": 7}, headers=h).json()
    assert len(d["series"]) == 7 and d["series"][-1]["day"] == d["today"]
    assert d["totals"] == {"requests": 0, "finished": 0} and d["reminders"] == [] and d["recent"] == []
    assert {s["name"] for s in d["services"]} >= {"Language model", "Knowledge base", "PC control", "Echo skill"}
    client.post("/api/memories", json={"content": "I prefer short answers", "kind": "preference"}, headers=h)
    client.post("/api/nexus/command", json={"text": "Alexa"}, headers=h)
    d = client.get("/api/nexus/dashboard", params={"days": 7}, headers=h).json()
    assert d["counts"]["memories"] == 1 and d["totals"]["requests"] == 1 and d["series"][-1]["requests"] == 1
    other = make_user(client)["headers"]  # a second account (unique email: the test database is shared)
    assert client.get("/api/nexus/dashboard", headers=other).json()["counts"]["memories"] == 0
    assert client.get("/api/nexus/dashboard").status_code == 401


def test_boot(client):
    h = make_user(client)["headers"]
    b = client.get("/api/nexus/boot", headers=h).json()
    assert "I'm Alexa, your personal AI assistant." in b["greeting"] and "Sir" not in b["greeting"]
    assert "wake_word" in b["voice"]
