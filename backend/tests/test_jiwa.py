"""JIWA: its greeting and setup report (developer tools and the desktop app added, counts still add up), the brief's
twelve agents mapped to measured state, the system pulse, answers in JIWA's own voice (persona passed to the brain,
ULTRON's "Sir" removed) and the "Hey JIWA" wake word."""
import json

from conftest import make_user

from app import desktop_agents
from app.api import jiwa
from app.jarvis import brain
from app.ultron import commands


def test_greeting_and_setup_report_add_tools_and_desktop(client, monkeypatch):
    monkeypatch.setattr(desktop_agents, "jiwa_status", lambda: (_ for _ in ()).throw(AssertionError("not local")))
    h = make_user(client)["headers"]
    b = client.get("/api/jiwa/boot", headers=h).json()
    assert b["greeting"].startswith("Hello, Test! I am JIWA, your intelligent AI operating system.")
    assert "What would you like me to accomplish today?" in b["greeting"] and "Sir" not in b["greeting"]
    titles = [s["title"] for s in b["report"]["sections"]]
    assert titles.index("Software") + 1 == titles.index("Developer tools · Cloud server")
    assert "Desktop control" in titles and "Safety" in titles
    checks = {c["check"]: c for s in b["report"]["sections"] for c in s["checks"]}
    assert {"Git", "npm", "VS Code", "Docker"} <= set(checks)
    # the test client is not this PC: the desktop app is reported as PC-only, never probed
    assert checks["Jiwa desktop app"]["status"] == "warn" and "your PC" in checks["Jiwa desktop app"]["detail"]
    r = b["report"]
    assert r["ok"] + r["warn"] + r["fail"] == r["total"] == sum(len(s["checks"]) for s in r["sections"])
    quick = client.get("/api/jiwa/boot", params={"check": False}, headers=h).json()
    assert quick["report"] is None and "ready for initialization" in quick["greeting"]


def test_tool_check_reports_missing_tools_with_a_fix(monkeypatch):
    monkeypatch.setattr(jiwa.shutil, "which", lambda cmd: None)
    row = jiwa._tool("Git", "git", ["--version"], "Install Git.")
    assert row == {"check": "Git", "status": "warn", "detail": "not found", "fix": "Install Git."}
    monkeypatch.setattr(jiwa.shutil, "which", lambda cmd: "C:/x/code.cmd")
    assert jiwa._tool("VS Code", "code", None, "x") == {"check": "VS Code", "status": "ok", "detail": "installed",
                                                        "fix": ""}


def test_desktop_check_on_this_pc(monkeypatch):
    states = iter([{"installed": False, "dir": "C:/jiwa"}, {"installed": True, "running": False},
                   {"installed": True, "running": True, "instant": True}])
    monkeypatch.setattr(desktop_agents, "jiwa_status", lambda: next(states))
    assert jiwa._desktop(True)["fix"].startswith("Clone github.com/AryaBandhu/jiwa")
    assert jiwa._desktop(True)["detail"] == "installed, not running"
    assert jiwa._desktop(True) == {"check": "Jiwa desktop app", "status": "ok", "detail": "running, instant commands"}


def test_twelve_agents_share_measured_state(client, monkeypatch):
    from app.jarvis import engines

    h = make_user(client)["headers"]
    monkeypatch.setattr(engines, "cloud_provider", lambda model="": None)
    monkeypatch.setattr(engines, "local_models", lambda force=False: ([], "offline"))
    r = client.get("/api/jiwa/agents", headers=h).json()
    by = {a["id"]: a for a in r["agents"]}
    assert list(by) == ["core", "research", "coder", "debug", "data", "ml", "voice", "computer", "security",
                        "productivity", "document", "creative"] and r["total"] == 12
    # no language model: the thinking agents say what blocks them instead of what they would do
    assert by["core"]["state"] == by["debug"]["state"] == by["document"]["state"] == "offline"
    assert "AI Models" in by["debug"]["detail"] and by["computer"]["state"] == "limited"
    assert by["security"]["state"] == "online" and by["computer"]["view"] == "jiwa"
    assert r["greeting"].startswith("JIWA CORE ONLINE.") and "ULTRON" not in r["greeting"]


def test_pulse(client):
    h = make_user(client)["headers"]
    p = client.get("/api/jiwa/pulse", headers=h).json()
    assert p["where"] == "Cloud server" and 0 <= p["cpu"] <= 100 and p["memory"]["total_gb"] > 0
    assert client.get("/api/jiwa/pulse").status_code == 401


def test_jiwa_answers_in_its_own_voice(client, monkeypatch):
    seen = []

    async def fake_ask(db, user, text, history, ctx=None, mode="", topic="", spoken=False, on_delta=None, **kw):
        seen.append(mode)
        if on_delta:
            await on_delta("Namaste!")
        return {"reply": "Namaste!", "lang": "hi"}

    monkeypatch.setattr(brain, "ask", fake_ask)
    h = make_user(client)["headers"]
    r = client.post("/api/jiwa/command/stream", json={"text": "Hey JIWA, kaise ho?"}, headers=h)
    events = [json.loads(line) for line in r.text.splitlines() if line.strip()]
    assert events[-1]["type"] == "done" and events[-1]["result"]["reply"] == "Namaste!"
    assert {"type": "delta", "text": "Namaste!"} in events
    wake = client.post("/api/jiwa/command", json={"text": "Hey JIWA"}, headers=h).json()
    assert wake["kind"] == "wake" and wake["reply"] == "Online. What do you need?"
    client.post("/api/ultron/command", json={"text": "how are you"}, headers=h)
    assert seen == ["jiwa", "ultron"]  # each page's brain persona; ULTRON is unchanged
    assert client.post("/api/ultron/command", json={"text": "ultron"}, headers=h).json()["reply"] == (
        "Online, Sir. What do you need?")


def test_wake_word_and_plain_voice():
    for said in ("Hey JIWA, open VS Code", "jiwa open VS Code", "Hi Jeeva, open VS Code", "ok jiva open VS Code"):
        assert commands.strip_wake(said) == "open VS Code", said
    out = commands.in_voice({"reply": "Sir, I handled 2 tasks: 2 completed. 1. Opening Notepad, Sir. 2. Sir, you have "
                             "3 unread emails.", "parts": [{"reply": "Opening Notepad, Sir."}]}, "jiwa")
    assert out["reply"] == "I handled 2 tasks: 2 completed. 1. Opening Notepad. 2. You have 3 unread emails."
    assert out["parts"][0]["reply"] == "Opening Notepad."
    same = {"reply": "Opening Notepad, Sir."}
    assert commands.in_voice(dict(same), "ultron") == same
