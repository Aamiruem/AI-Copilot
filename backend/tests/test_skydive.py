"""SkyDive AI: greeting + setup report, measured health lights, modules that point at real pages, the three
permission levels, the global STOP / Resume (admins only for platform work), and answers as persona "skydive"."""
import json
import threading
import time

import pytest

from app import desktop_agents
from app.jarvis import brain, engines
from app.models import User
from app.services import control
from app.ultron import commands
from conftest import make_user


@pytest.fixture(autouse=True)
def _clear_halt():
    control._halted.update({"on": False})
    yield
    control._halted.update({"on": False})


def admin(client, db):
    u = make_user(client)
    row = db.get(User, u["user"]["id"])
    row.role = "admin"
    db.commit()
    return u


def test_greeting_and_report(client, monkeypatch):
    monkeypatch.setattr(desktop_agents, "jiwa_status", lambda: (_ for _ in ()).throw(AssertionError("not local")))
    h = make_user(client)["headers"]
    b = client.get("/api/skydive/boot", headers=h).json()
    assert b["greeting"].startswith("Hello, Test! SkyDive AI is online.") and "Sir" not in b["greeting"]
    r = b["report"]
    assert r["ok"] + r["warn"] + r["fail"] == r["total"] == sum(len(s["checks"]) for s in r["sections"])
    assert "Desktop control" in [s["title"] for s in r["sections"]]
    assert client.get("/api/skydive/boot", params={"check": False}, headers=h).json()["report"] is None
    assert client.get("/api/skydive/boot").status_code == 401


def test_health_is_measured(client, monkeypatch):
    monkeypatch.setattr(engines, "cloud_provider", lambda model="": None)
    monkeypatch.setattr(engines, "local_models", lambda force=False: ([], "offline"))
    h = make_user(client)["headers"]
    out = client.get("/api/skydive/health", headers=h).json()
    by = {s["id"]: s for s in out["services"]}
    assert by["database"]["ok"] and " ms" in by["database"]["detail"]
    assert not by["ai"]["ok"] and "AI Models" in by["ai"]["detail"]
    assert by["jiwa"]["detail"] == "on your PC only" and not by["desktop"]["ok"]
    assert by["stop"]["ok"] and out["ok"] == sum(s["ok"] for s in out["services"])
    assert out["counts"]["documents"] == 0 and out["where"] == "Cloud server"


def test_modules_point_at_pages(client):
    h = make_user(client)["headers"]
    mods = client.get("/api/skydive/modules", headers=h).json()["modules"]
    views = {m["id"]: m["view"] for m in mods}
    assert views["documents"] == "knowledge" and views["desktop"] == "jiwa" and views["data"] == "ml"
    assert len(mods) == 14 and all(m["state"] in ("ready", "setup", "limited") for m in mods)


def test_permission_levels(client, db):
    h = make_user(client)["headers"]
    p = client.get("/api/skydive/permissions", headers=h).json()
    assert [lv["id"] for lv in p["levels"]] == ["auto", "approval", "restricted"]
    assert p["can_stop_all"] is False and p["computer"] is False
    assert client.get("/api/skydive/permissions", headers=admin(client, db)["headers"]).json()["can_stop_all"]


def test_stop_and_resume(client, db):
    user = make_user(client)["headers"]
    # a member off this PC has nothing to stop and may not halt the platform
    assert client.post("/api/skydive/stop", json={}, headers=user).status_code == 403
    assert not control.is_halted()
    h = admin(client, db)["headers"]
    out = client.post("/api/skydive/stop", json={}, headers=h).json()
    assert out["halted"] and control.is_halted() and out["message"].startswith("Stopped: all background work")
    by = {s["id"]: s for s in client.get("/api/skydive/health", headers=h).json()["services"]}
    assert not by["stop"]["ok"]
    assert client.post("/api/skydive/resume", headers=user).status_code == 403
    assert client.post("/api/skydive/resume", headers=h).json()["on"] is False and not control.is_halted()


def test_answers_as_skydive(client, monkeypatch):
    seen = []

    async def fake_ask(db, user, text, history, ctx=None, mode="", topic="", spoken=False, on_delta=None, **kw):
        seen.append(mode)
        if on_delta:
            await on_delta("Hi!")
        return {"reply": "Hi!", "lang": "en"}

    monkeypatch.setattr(brain, "ask", fake_ask)
    h = make_user(client)["headers"]
    r = client.post("/api/skydive/command/stream", json={"text": "Hey SkyDive, how are you?"}, headers=h)
    events = [json.loads(line) for line in r.text.splitlines() if line.strip()]
    assert events[-1]["type"] == "done" and events[-1]["result"]["reply"] == "Hi!"
    wake = client.post("/api/skydive/command", json={"text": "Hey Sky Dive"}, headers=h).json()
    assert wake["kind"] == "wake" and "Sir" not in wake["reply"]
    assert seen == ["skydive"] and "skydive" in brain.PERSONAS and "SKYDIVE PERSONA" in brain.ALTRON_MODES["skydive"]
    assert commands.strip_wake("skydive open chrome") == "open chrome"


def test_desktop_work_goes_to_jiwa_when_every_step_is_instant(client, db, monkeypatch):
    from app.config import settings
    from app.jarvis import computer

    monkeypatch.setattr(settings, "jarvis_allow_computer_control", True)
    monkeypatch.setattr(computer, "LOOPBACK", computer.LOOPBACK | {"testclient"})
    plans = {"wifi settings kholo": ["Open wifi settings"],
             "open chrome and search weather": ["Search google.com in chrome"],
             "what time is it": ["Time"]}
    sent = []

    def talk(op, text=""):
        assert op == "plan"
        steps = plans.get(text)
        return {"ok": True, "instant": bool(steps), "steps": steps or []}

    def command(text, wait=1.5):
        sent.append(text)
        said = "It's 11:50 am" if text == "what time is it" else "Done · Open wifi settings · 120 ms"
        return {"ok": True, "message": "Done", "task": {"state": "done", "text": said, "ms": 120, "instant": True}}

    async def no_ai(*a, **kw):
        raise AssertionError("the AI must not be asked")

    monkeypatch.setattr(desktop_agents, "_jiwa_talk", talk)
    monkeypatch.setattr(desktop_agents, "jiwa_command", command)
    h = admin(client, db)["headers"]
    monkeypatch.setattr(brain, "ask", no_ai)
    r = client.post("/api/skydive/command", json={"text": "Hey SkyDive, wifi settings kholo"}, headers=h).json()
    assert r["desktop"] and r["status"] == "ok" and r["reply"].startswith("Done on your PC in 120 ms.")
    assert "1. Open wifi settings" in r["reply"] and sent == ["wifi settings kholo"]
    t = client.post("/api/skydive/command/stream", json={"text": "what time is it"}, headers=h)
    done = [json.loads(x) for x in t.text.splitlines() if x.strip()]
    assert len(done) == 1 and done[0]["result"]["reply"] == "It's 11:50 am"
    log = client.get("/api/ultron/log", headers=h).json()["items"]
    assert {x["kind"] for x in log} == {"desktop"}

    # anything Jiwa cannot do instantly goes to the AI, and STOP turns the route off
    seen = []

    async def fake_ask(db, user, text, history, ctx=None, mode="", topic="", spoken=False, on_delta=None, **kw):
        seen.append(text)
        return {"reply": "ok", "lang": "en"}

    monkeypatch.setattr(brain, "ask", fake_ask)
    client.post("/api/skydive/command", json={"text": "explain recursion"}, headers=h)
    control._halted.update({"on": True})
    client.post("/api/skydive/command", json={"text": "wifi settings kholo"}, headers=h)
    assert sent == ["wifi settings kholo", "what time is it"] and "explain recursion" in seen[0]


def test_members_without_desktop_permission_never_drive_the_pc(client, monkeypatch):
    from app.config import settings
    from app.jarvis import computer

    monkeypatch.setattr(settings, "jarvis_allow_computer_control", True)
    monkeypatch.setattr(computer, "LOOPBACK", computer.LOOPBACK | {"testclient"})
    monkeypatch.setattr(desktop_agents, "_jiwa_talk", lambda op, text="": (_ for _ in ()).throw(AssertionError(op)))

    async def fake_ask(db, user, text, history, ctx=None, mode="", topic="", spoken=False, on_delta=None, **kw):
        return {"reply": "ok", "lang": "en"}

    monkeypatch.setattr(brain, "ask", fake_ask)
    h = make_user(client)["headers"]
    assert client.post("/api/skydive/command", json={"text": "notepad kholo"}, headers=h).status_code == 200


def test_closed_jiwa_is_started_in_the_tray_once_a_minute(monkeypatch, tmp_path):
    exe = tmp_path / "electron.exe"
    exe.write_bytes(b"")
    (tmp_path / "package.json").write_text("{}")
    launched, up = [], {"on": False}
    monkeypatch.setattr(desktop_agents, "WIN", True)
    monkeypatch.setattr(desktop_agents, "jiwa_paths", lambda: (tmp_path, exe))
    monkeypatch.setattr(desktop_agents, "_jiwa_main", lambda: [])
    monkeypatch.setattr(desktop_agents, "_woke", {"at": -1e9})

    def launch(*flags):
        launched.append(flags)
        up["on"] = True

    def talk(op, text=""):
        if not up["on"]:
            return None
        return {"ok": True} if op == "ping" else {"ok": True, "instant": True, "steps": ["Time"]}

    monkeypatch.setattr(desktop_agents, "_jiwa_launch", launch)
    monkeypatch.setattr(desktop_agents, "_jiwa_talk", talk)
    monkeypatch.setattr(desktop_agents, "jiwa_command", lambda text, wait=1.5: {
        "ok": True, "task": {"state": "done", "text": "It's 9:00 am", "ms": 50}})
    out = desktop_agents.jiwa_instant("Hey SkyDive, what time is it")
    assert launched == [("--login",)] and out["reply"] == "It's 9:00 am"
    up["on"] = False
    desktop_agents._woke["at"] -= 30
    assert desktop_agents.jiwa_instant("what time is it") is None and len(launched) == 1  # not again this minute


def test_a_question_never_waits_for_a_closed_jiwa(monkeypatch):
    waited = []
    monkeypatch.setattr(desktop_agents, "_jiwa_talk", lambda op, text="": None)
    monkeypatch.setattr(desktop_agents, "_jiwa_wake", lambda wait=15.0: bool(waited.append(threading.current_thread().name)))
    assert desktop_agents.jiwa_instant("Explain recursion") is None
    for t in threading.enumerate():
        if t.name == "jiwa-wake":
            t.join(5)
    assert waited == ["jiwa-wake"]  # started in the background
    assert desktop_agents.jiwa_instant("open notepad") is None
    assert waited[1:] == [threading.current_thread().name]  # a PC command does wait for it


def test_wake_starts_jiwa_only_when_it_is_closed(monkeypatch, tmp_path):
    exe = tmp_path / "electron.exe"
    monkeypatch.setattr(desktop_agents, "jiwa_paths", lambda: (tmp_path, exe))
    monkeypatch.setattr(desktop_agents, "_jiwa_pipe", lambda op, text="": False)
    monkeypatch.setattr(desktop_agents, "_jiwa_wake", lambda wait=15.0: True)
    assert desktop_agents.jiwa_wake()["ok"] is False  # not installed
    exe.write_bytes(b"")
    (tmp_path / "package.json").write_text("{}")
    assert desktop_agents.jiwa_wake() == {"ok": True, "running": True, "message": "Jiwa is ready."}


def test_a_question_does_not_wait_behind_a_running_pc_command(monkeypatch):
    monkeypatch.setattr(desktop_agents, "_jiwa_talk", lambda op, text="": pytest.fail("must not be asked"))
    with desktop_agents._one_at_a_time:
        assert desktop_agents.jiwa_instant("Explain recursion") is None


def test_a_pc_command_waits_while_jiwa_is_still_starting(monkeypatch):
    pings = []
    monkeypatch.setattr(desktop_agents, "WIN", True)
    monkeypatch.setattr(desktop_agents, "_woke", {"at": time.monotonic()})  # started a moment ago
    monkeypatch.setattr(desktop_agents, "_jiwa_launch", lambda *f: pytest.fail("must not start twice"))
    monkeypatch.setattr(desktop_agents, "_jiwa_pipe", lambda op, text="": bool(pings.append(op)) or len(pings) > 2)
    assert desktop_agents._jiwa_wake() is True and len(pings) == 3
