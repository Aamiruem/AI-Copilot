"""Desktop agents (Jiwa and Freefall pages): local-only gate, permission, fixed programs, key hand-off, confirm, stop."""
import base64
import sys
import time
import textwrap

import pytest

from app import desktop_agents as agents
from app.config import settings
from app.db import SessionLocal
from app.jarvis import computer
from app.models import User

from conftest import make_user, wait_for

URL = "/api/desktop-agents"

# Stands in for `python -m freefall.cli run ...`: prints Freefall-style lines, then asks one confirmation.
FAKE_CLI = textwrap.dedent('''
    import os, sys, time
    args = sys.argv[1:]
    print("[  0.000] freefall 0.3.0 | mode=" + ("live" if "--live" in args else "dry-run"))
    print("[  0.001] args: " + " ".join(a for a in args if not a.startswith("--text=")))
    print("[  0.002] key=" + ("yes" if os.environ.get("GEMINI_API_KEY") == "test-gemini-key" else "no")
          + " jwt=" + ("leaked" if "JWT_SECRET" in os.environ else "hidden"))
    if "--voice" in args:
        print("[  0.020] voice: microphone -> VAD -> gemini:test")
        if os.environ.get("FAKE_HEAR"):
            print("[  0.500] voice intent: 'open notepad'")
        else:
            time.sleep(60)  # Freefall's microphone: listens until it hears a command
    task = next((a[7:] for a in args if a.startswith("--text=")), "")
    print("[  0.010] task: " + task)
    if task == "wait":
        time.sleep(60)
    answer = input("\\n[confirm] click Send  (sends a message). Run it? [y/N] ")
    print("[  0.900] result: done, answer=" + answer.strip())
''')


@pytest.fixture()
def desk(client, monkeypatch, tmp_path):
    """Computer control on, the test client counted as this machine, an admin, fake Jiwa and Freefall folders."""
    monkeypatch.setattr(settings, "jarvis_allow_computer_control", True)
    monkeypatch.setattr(computer, "LOOPBACK", computer.LOOPBACK | {"testclient"})
    monkeypatch.setenv("JWT_SECRET", "must-not-reach-the-agent-" + "x" * 30)
    jiwa = tmp_path / "jiwa"
    exe = jiwa / "node_modules" / "electron" / "dist" / "electron.exe"
    exe.parent.mkdir(parents=True)
    exe.write_bytes(b"")
    (jiwa / "package.json").write_text("{}")
    ff = tmp_path / "freefall"
    (ff / "freefall").mkdir(parents=True)
    (ff / "pyproject.toml").write_text("[project]\nname='freefall'\n")
    (ff / "freefall" / "__init__.py").write_text("")
    (ff / "freefall" / "cli.py").write_text(FAKE_CLI)
    monkeypatch.setattr(agents, "jiwa_paths", lambda: (jiwa, exe))
    monkeypatch.setattr(agents, "_jiwa_main", lambda: [])
    monkeypatch.setattr(agents, "_jiwa_talk", lambda op, text="": None)  # never reach a real Jiwa on this PC
    monkeypatch.setattr(agents, "freefall_paths", lambda: (ff, __import__("pathlib").Path(sys.executable)))
    monkeypatch.setattr(agents, "gemini_key", lambda: "test-gemini-key")

    async def models(key, refresh=False):
        return {"planner": "gemini-test-flash", "stt": "gemini-test-lite"}

    monkeypatch.setattr(agents, "pick_models", models)
    monkeypatch.setattr(agents, "release_input", lambda: [])
    monkeypatch.setattr(agents, "_run", None)
    u = make_user(client)
    with SessionLocal() as db:
        db.get(User, u["user"]["id"]).role = "admin"
        db.commit()
    yield {"h": u["headers"], "jiwa": jiwa, "exe": exe}
    run = agents._run
    if run and run.running:
        agents.freefall_stop()


def test_off_by_default_local_only_and_permission_gated(client, monkeypatch):
    u = make_user(client)
    a = client.get(f"{URL}/status", headers=u["headers"]).json()
    assert a["access"]["enabled"] is False and "jiwa" not in a
    assert client.post(f"{URL}/jiwa/open", headers=u["headers"]).status_code == 403
    monkeypatch.setattr(settings, "jarvis_allow_computer_control", True)  # on, but the caller is not this machine
    r = client.post(f"{URL}/freefall/run", headers=u["headers"], json={"task": "x"})
    assert r.status_code == 403 and "own computer" in r.json()["detail"]
    monkeypatch.setattr(computer, "LOOPBACK", computer.LOOPBACK | {"testclient"})
    with SessionLocal() as db:
        db.get(User, u["user"]["id"]).role = "user"  # this machine, but a plain user role
        db.commit()
    a = client.get(f"{URL}/status", headers=u["headers"]).json()["access"]
    assert a["enabled"] is False and "role" in a["reason"]
    assert client.post(f"{URL}/jiwa/command", headers=u["headers"], json={"text": "hi"}).status_code == 403
    assert client.get(f"{URL}/status").status_code == 401


def test_jiwa_runs_its_own_electron_with_an_encoded_command(client, desk, monkeypatch):
    launched = []
    monkeypatch.setattr(agents.subprocess, "Popen", lambda args, **kw: launched.append((args, kw)))
    st = client.get(f"{URL}/status", headers=desk["h"]).json()
    assert st["jiwa"]["installed"] is True and st["jiwa"]["running"] is False and st["jiwa"]["key"] is True
    text = "--jiwa-quit Notepad kholo और लिखो"
    r = client.post(f"{URL}/jiwa/command", headers=desk["h"], json={"text": text})
    assert r.status_code == 200, r.text
    args, kw = launched[-1]
    link = ["-r", str(agents.JIWA_LINK)] if agents.WIN else []  # the pipe is loaded into Jiwa, not written into it
    assert args[:-1] == [str(desk["exe"]), *link, str(desk["jiwa"])]
    flag = args[-1]
    assert flag.startswith("--jiwa-do=")  # the text is one encoded flag: it cannot become --jiwa-quit
    padded = flag[len("--jiwa-do="):] + "=" * (-len(flag) % 4)
    assert base64.urlsafe_b64decode(padded).decode() == text
    assert kw["env"]["GEMINI_API_KEY"] == "test-gemini-key" and "JWT_SECRET" not in kw["env"]
    assert "shell" not in kw
    client.post(f"{URL}/jiwa/listen", headers=desk["h"])
    assert launched[-1][0][-2:] == [str(desk["jiwa"]), "--jiwa-listen"]
    assert client.post(f"{URL}/jiwa/close", headers=desk["h"]).json()["message"] == "Jiwa is not running."
    assert len(launched) == 2  # nothing started just to close it
    assert client.post(f"{URL}/jiwa/command", headers=desk["h"], json={"text": ""}).status_code == 422


def test_floating_bar_switch(client, desk, monkeypatch):
    def press():
        return client.post(f"{URL}/jiwa/bar", headers=desk["h"])

    assert press().status_code == 409 and "Open it first" in press().json()["detail"]
    monkeypatch.setattr(agents, "_jiwa_talk", lambda op, text="": {"ok": False, "error": "unknown"})  # an older link
    assert press().status_code == 409 and "open it again" in press().json()["detail"]
    monkeypatch.setattr(agents, "_jiwa_talk", lambda op, text="": {"ok": op in ("bar", "status"), "bar": True})
    monkeypatch.setattr(agents, "_jiwa_main", lambda: [type("P", (), {"pid": 1})()])
    assert press().status_code == 200
    assert client.get(f"{URL}/status", headers=desk["h"]).json()["jiwa"]["bar"] is True


def test_running_jiwa_gets_commands_over_its_pipe_without_a_new_process(client, desk, monkeypatch):
    sent, launched = [], []

    def talk(op, text=""):
        if op == "status":  # the instant engine already finished it
            return {"ok": True, "task": {"id": 7, "state": "done", "text": "Done", "ms": 140, "instant": True}}
        sent.append((op, text))
        return {"ok": True, "id": 7} if op == "do" else {"ok": True}

    monkeypatch.setattr(agents, "_jiwa_talk", talk)
    monkeypatch.setattr(agents, "_jiwa_main", lambda: [type("P", (), {"pid": 4242})()])
    monkeypatch.setattr(agents.subprocess, "Popen", lambda args, **kw: launched.append(args))
    assert client.get(f"{URL}/status", headers=desk["h"]).json()["jiwa"]["instant"] is True
    r = client.post(f"{URL}/jiwa/command", headers=desk["h"], json={"text": "  calculator   kholo "})
    assert r.status_code == 200, r.text
    assert r.json()["message"] == "Done in 140 ms" and r.json()["task"]["instant"] is True
    for action in ("listen", "stop", "settings", "open"):
        assert client.post(f"{URL}/jiwa/{action}", headers=desk["h"]).status_code == 200
    assert sent == [("do", "calculator kholo"), ("listen", ""), ("stop", ""), ("settings", ""),
                    ("open", "")]
    assert launched == []  # the running Jiwa took every command; no second Electron was started


def test_jiwa_command_reports_running_when_the_ai_path_takes_longer(monkeypatch):
    monkeypatch.setattr(agents, "_jiwa_talk", lambda op, text="": {"ok": True, "id": 3} if op == "do" else
                        {"ok": True, "task": {"id": 3, "state": "running", "text": ""}})
    out = agents.jiwa_command("write a poem in notepad", wait=0.1)
    assert out["task"] == {"state": "running", "id": 3} and out["message"].startswith("Jiwa is working on")
    # A newer command took over: stop watching at once.
    monkeypatch.setattr(agents, "_jiwa_talk", lambda op, text="": {"ok": True, "id": 3} if op == "do" else
                        {"ok": True, "task": {"id": 4, "state": "running"}})
    assert agents.jiwa_command("x", wait=5)["task"] == {"state": "running", "id": 3}


def test_jiwa_pipe_is_windows_only_and_fails_closed(monkeypatch):
    monkeypatch.setattr(agents, "WIN", False)
    assert agents._jiwa_pipe("ping") is False


def test_jiwa_not_installed(client, desk, tmp_path, monkeypatch):
    monkeypatch.setattr(agents, "jiwa_paths", lambda: (tmp_path / "nope", tmp_path / "nope" / "electron.exe"))
    assert client.get(f"{URL}/status", headers=desk["h"]).json()["jiwa"]["installed"] is False
    r = client.post(f"{URL}/jiwa/open", headers=desk["h"])
    assert r.status_code == 404 and "not installed" in r.json()["detail"]


def test_freefall_run_streams_output_and_waits_for_the_users_answer(client, desk):
    r = client.post(f"{URL}/freefall/run", headers=desk["h"], json={"task": "--live open notepad", "live": False})
    assert r.status_code == 200, r.text
    assert r.json()["state"] == "running" and r.json()["live"] is False

    def asking():
        run = client.get(f"{URL}/freefall/run", headers=desk["h"]).json()["run"]
        return run if run["confirm"] else None

    run = wait_for(asking)
    assert run["confirm"]["text"] == "click Send (sends a message)."
    text = "\n".join(ln["text"] for ln in run["lines"])
    assert "mode=dry-run" in text and "--dry-run" in text and "--live" not in text.split("args:")[1].split("\n")[0]
    assert "--provider gemini:gemini-test-flash" in text and "--stt gemini:gemini-test-lite" in text
    assert "key=yes jwt=hidden" in text
    assert "task: --live open notepad" in text  # the task stays text, never a flag
    assert client.post(f"{URL}/freefall/run", headers=desk["h"], json={"task": "again"}).status_code == 409
    since = run["last"]
    assert client.post(f"{URL}/freefall/answer", headers=desk["h"], json={"yes": False}).status_code == 200
    done = wait_for(lambda: (v := client.get(f"{URL}/freefall/run", headers=desk["h"]).json()["run"])["state"]
                    != "running" and v)
    assert done["state"] == "done" and done["result"] == "done, answer=n"
    assert client.get(f"{URL}/freefall/run?since={since}", headers=desk["h"]).json()["run"]["lines"][0]["n"] > since
    st = client.get(f"{URL}/status", headers=desk["h"]).json()["freefall"]
    assert st["running"] is False and st["history"][0]["result"] == "done, answer=n"
    assert client.post(f"{URL}/freefall/answer", headers=desk["h"], json={"yes": True}).status_code == 409


def test_freefall_live_flag_stop_and_key_required(client, desk, monkeypatch):
    r = client.post(f"{URL}/freefall/run", headers=desk["h"], json={"task": "wait", "live": True})
    assert r.status_code == 200 and r.json()["live"] is True
    wait_for(lambda: any("task: wait" in ln["text"] for ln in
                         client.get(f"{URL}/freefall/run", headers=desk["h"]).json()["run"]["lines"]))
    text = "\n".join(ln["text"] for ln in client.get(f"{URL}/freefall/run", headers=desk["h"]).json()["run"]["lines"])
    assert "mode=live" in text and "--yes-live" in text
    out = client.post(f"{URL}/freefall/stop", headers=desk["h"]).json()
    assert out["lines"][-1]["text"].startswith("› Stopped from Autopilot")
    wait_for(lambda: client.get(f"{URL}/freefall/run", headers=desk["h"]).json()["run"]["state"] == "stopped")
    assert client.post(f"{URL}/freefall/stop", headers=desk["h"]).status_code == 409
    assert client.post(f"{URL}/freefall/run", headers=desk["h"], json={"task": ""}).status_code == 422
    monkeypatch.setattr(agents, "gemini_key", lambda: "")
    r = client.post(f"{URL}/freefall/run", headers=desk["h"], json={"task": "open notepad"})
    assert r.status_code == 409 and "AI Models" in r.json()["detail"]


def test_voice_run_that_hears_no_task_stops_listening(client, desk, monkeypatch):
    monkeypatch.setattr(agents, "VOICE_WAIT", 1.5)
    r = client.post(f"{URL}/freefall/run", headers=desk["h"], json={"voice": True})
    assert r.status_code == 200 and r.json()["voice"] is True
    run = wait_for(lambda: (v := client.get(f"{URL}/freefall/run", headers=desk["h"]).json()["run"])["state"]
                   != "running" and any("No task heard" in ln["text"] for ln in v["lines"]) and v, timeout=20)
    assert run["state"] == "stopped"
    # a run that hears its task keeps going (here: to the confirmation)
    monkeypatch.setenv("FAKE_HEAR", "1")
    client.post(f"{URL}/freefall/run", headers=desk["h"], json={"voice": True})
    wait_for(lambda: client.get(f"{URL}/freefall/run", headers=desk["h"]).json()["run"]["confirm"], timeout=20)
    __import__("time").sleep(2)
    assert client.get(f"{URL}/freefall/run", headers=desk["h"]).json()["run"]["state"] == "running"


def test_stop_reaches_a_run_the_other_autopilot_process_started(client, desk):
    import subprocess

    ff = agents.freefall_paths()[0]
    other = subprocess.Popen([sys.executable, "-u", "-m", "freefall.cli", "run", "--text=wait"], cwd=str(ff),
                             stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        assert wait_for(lambda: client.get(f"{URL}/status", headers=desk["h"]).json()["freefall"]["elsewhere"],
                        timeout=20)
        r = client.post(f"{URL}/freefall/run", headers=desk["h"], json={"task": "open notepad"})
        assert r.status_code == 409 and "another Autopilot window" in r.json()["detail"]
        out = client.post(f"{URL}/freefall/stop", headers=desk["h"])
        assert out.status_code == 200 and out.json()["stopped_elsewhere"] == 1
        assert other.wait(timeout=10) is not None
        assert client.get(f"{URL}/status", headers=desk["h"]).json()["freefall"]["elsewhere"] is False
    finally:
        if other.poll() is None:
            other.kill()


def test_gemini_key_and_child_env(monkeypatch):
    monkeypatch.setattr(settings, "llm_base_url", "http://localhost:11434/v1")
    monkeypatch.setattr(settings, "llm_api_key", "ollama")
    monkeypatch.setattr(settings, "llm_fallback_base_url", "")
    assert agents.gemini_key() == ""  # Autopilot's model is not Gemini: nothing to hand over
    monkeypatch.setattr(settings, "llm_fallback_base_url", "https://generativelanguage.googleapis.com/v1beta/openai/")
    monkeypatch.setattr(settings, "llm_fallback_api_key", " AIzaFallback ")
    assert agents.gemini_key() == "AIzaFallback"
    monkeypatch.setenv("MY_SERVICE_TOKEN", "t")
    monkeypatch.setenv("ELECTRON_RUN_AS_NODE", "1")
    env = agents.child_env("k")
    assert env["GEMINI_API_KEY"] == "k" and "MY_SERVICE_TOKEN" not in env and "ELECTRON_RUN_AS_NODE" not in env
    assert "PATH" in {k.upper() for k in env}


def test_log_lines_are_labelled():
    run = agents.Run(task="t", live=False, voice=False, planner="p", stt="s")
    run.feed("[  0.531] cmd 1.2  move 640 360\n[  0.531]   gate: allow | obs=500\r\n[  0.6] say: \"hi\"\n")
    run.feed("[  0.750] result: done after 1 turn(s)\n\nPer-action clocks (ms): obs\n1.1  press win  437\nlog: runs\\x.jsonl\npartial")
    kinds = [(ln["kind"], ln["text"]) for ln in run.lines][:4]
    assert kinds == [("cmd", "cmd 1.2  move 640 360"), ("detail", "  gate: allow | obs=500"), ("say", 'say: "hi"'),
                     ("result", "result: done after 1 turn(s)")]
    assert [ln["kind"] for ln in run.lines][4:] == ["detail"] * 3  # the timing report is plumbing
    assert run.result == "done after 1 turn(s)" and run.partial == "partial"


def test_freefall_hands_tasks_jiwa_understands_to_its_instant_engine(client, desk, monkeypatch):
    sent = []

    def talk(op, text=""):
        if op == "plan":
            return {"ok": True, "instant": text.startswith("notepad"), "steps": ["Open notepad", "Type"]}
        if op == "status":
            return {"ok": True, "task": {"id": 5, "state": "done", "text": "Done", "ms": 90, "instant": True}}
        sent.append((op, text))
        return {"ok": True, "id": 5}

    monkeypatch.setattr(agents, "_jiwa_talk", talk)
    monkeypatch.setattr(agents, "_history", __import__("collections").deque(maxlen=20))
    # A dry run only shows the plan: nothing is sent to Jiwa and no Freefall process starts.
    r = client.post(f"{URL}/freefall/run", headers=desk["h"], json={"task": "notepad kholo aur hi likho"})
    assert r.status_code == 200, r.text
    run = r.json()
    assert run["state"] == "done" and run["planner"] == "instant (Jiwa)" and sent == []
    assert [ln["text"] for ln in run["lines"] if ln["text"].startswith("instant ")] == [
        "instant 1: Open notepad", "instant 2: Type"]
    # Drive hands it to Jiwa and reports Jiwa's result.
    r = client.post(f"{URL}/freefall/run", headers=desk["h"], json={"task": "notepad kholo aur hi likho", "live": True})
    assert r.json()["state"] == "done" and "Done in 90 ms" in r.json()["lines"][-1]["text"]
    assert sent == [("do", "notepad kholo aur hi likho")]
    hist = client.get(f"{URL}/status", headers=desk["h"]).json()["freefall"]["history"]
    assert len(hist) == 2
    # Opting out, or a task Jiwa does not understand, goes to Freefall's planner as before.
    r = client.post(f"{URL}/freefall/run", headers=desk["h"], json={"task": "notepad kholo", "instant": False})
    assert r.json()["planner"] == "gemini-test-flash"
    agents.freefall_stop()
    r = client.post(f"{URL}/freefall/run", headers=desk["h"], json={"task": "summarise this page"})
    assert r.json()["planner"] == "gemini-test-flash"


def test_model_check_warms_in_the_background(monkeypatch):
    import asyncio

    calls = []

    async def fake(key, refresh=False):
        calls.append(key)
        agents._models.update(fp=__import__("hashlib").sha256(key.encode()).hexdigest()[:16], at=time.time(),
                              planner="p", stt="s")
        return dict(agents._models)

    monkeypatch.setattr(agents, "pick_models", fake)
    monkeypatch.setattr(agents, "_models", {"fp": "", "at": 0.0, "planner": "", "stt": ""})

    async def go():
        agents.warm_models("k")
        agents.warm_models("k")  # already warming: not twice
        await agents._warming
        agents.warm_models("k")  # fresh now: nothing to do

    asyncio.run(go())
    assert calls == ["k"]
    agents.warm_models("")  # no key, no loop: never raises


def test_app_list_needs_pc_control(client, user):
    assert client.get("/api/desktop-agents/apps").status_code == 401
    assert client.get("/api/desktop-agents/apps", headers=user["headers"]).status_code == 403


def test_instant_route_does_it_or_says_not_instant_and_respects_the_stop(client, desk, monkeypatch):
    monkeypatch.setattr(agents, "jiwa_instant", lambda text: {"reply": "ok", "status": "ok"} if text == "mute" else None)
    post = lambda text: client.post(f"{URL}/jiwa/instant", headers=desk["h"], json={"text": text})  # noqa: E731
    assert post("mute").json() == {"instant": True, "reply": "ok", "status": "ok"}
    assert post("fill in this form").json() == {"instant": False}
    monkeypatch.setattr("app.api.desktop_agents.control.is_halted", lambda: True)
    assert post("mute").status_code == 409


def test_status_shows_what_jiwa_is_doing(monkeypatch):
    task = {"id": 7, "state": "done", "text": "", "ms": 90, "instant": True}
    monkeypatch.setattr(agents, "_jiwa_main", lambda: [type("P", (), {"pid": 1})()])
    monkeypatch.setattr(agents, "jiwa_paths", lambda: (agents.Path(__file__).parent, agents.Path(__file__)))
    monkeypatch.setattr(agents.Path, "is_file", lambda self: True)
    monkeypatch.setattr(agents, "gemini_key", lambda: "")
    monkeypatch.setattr(agents, "_jiwa_talk", lambda op, text="": {"ok": True, "review": {"q": "send?"}, "task": task})
    out = agents.jiwa_status()
    assert out["instant"] and out["asking"] and out["task"] == {"id": 7, "state": "done", "text": "", "ms": 90}


@pytest.mark.parametrize(("said", "plain"), [
    ("Notepad kholo aur Hello Jiwa likho", "open Notepad and type Hello Jiwa"),
    ("notepad khol do aur usme namaste likh do", "open notepad and type namaste"),
    ("notepad kholo", "notepad kholo"), ("ek kahani likho", "ek kahani likho"),
])
def test_open_and_type_in_hinglish_takes_the_instant_path(said, plain):
    assert agents._plain_english(said) == plain


# (status, seconds) each model answers with; anything else is "no longer available"
def _models_answer(monkeypatch, table):
    import asyncio

    async def probe(client, key, model):
        return table.get(model, (404, 0.1))

    monkeypatch.setattr(agents, "_probe", probe)
    monkeypatch.setattr(agents, "_warming", None)
    monkeypatch.setattr(agents, "_models", {"fp": "", "at": 0.0, "planner": "", "careful": "", "stt": ""})
    return lambda: asyncio.run(agents.pick_models("k"))


def test_the_model_is_picked_by_how_fast_it_reads_a_screen(monkeypatch):
    pick = _models_answer(monkeypatch, {"gemini-3.8-flash": (503, 1), "gemini-3.5-flash": (200, 11.2),
                                        "gemini-2.5-flash": (200, 3.4), "gemini-3.1-flash-lite": (200, 0.9)})
    m = pick()
    assert (m["planner"], m["careful"], m["stt"]) == ("gemini-3.1-flash-lite", "gemini-2.5-flash", "gemini-3.1-flash-lite")
    assert agents.planner_for(m, "fast") == "gemini-3.1-flash-lite"
    assert agents.planner_for(m, "careful") == "gemini-2.5-flash"
    assert agents.planner_for({"planner": "p"}, "careful") == "p"


def test_the_best_model_wins_when_it_is_quick_and_the_quickest_when_none_is(monkeypatch):
    assert _models_answer(monkeypatch, {"gemini-3.8-flash": (200, 1.4), "gemini-3.1-flash-lite": (200, 0.8)})()[
        "planner"] == "gemini-3.8-flash"
    m = _models_answer(monkeypatch, {"gemini-3.8-flash": (200, 9), "gemini-3.5-flash": (200, 7)})()
    assert m["planner"] == m["careful"] == "gemini-3.5-flash"


@pytest.mark.parametrize(("code", "status", "words"), [(429, 429, "free limit"), (0, 502, "did not answer"),
                                                       (503, 502, "did not answer"), (403, 502, "refused")])
def test_why_no_model_can_be_used(monkeypatch, code, status, words):
    names = (*agents.PLANNER_PREFS, *agents.STT_PREFS)
    with pytest.raises(agents.AgentError, match=words) as e:
        _models_answer(monkeypatch, dict.fromkeys(names, (code, 1)))()
    assert e.value.status == status


def test_thinking_levels_match_what_each_model_takes():
    assert agents._least_thinking("gemini-2.5-flash") == {"thinkingBudget": 0}
    assert agents._least_thinking("gemini-3.8-flash") == {"thinkingLevel": "low"}
    assert agents._least_thinking("gemini-3.1-flash-lite") == {"thinkingLevel": "minimal"}


def test_careful_runs_use_the_better_model(client, desk, monkeypatch):
    async def models(key, refresh=False):
        return {"planner": "gemini-quick", "careful": "gemini-better", "stt": "s"}

    monkeypatch.setattr(agents, "pick_models", models)
    r = client.post(f"{URL}/freefall/run", headers=desk["h"], json={"task": "wait", "speed": "careful"})
    assert r.status_code == 200 and r.json()["planner"] == "gemini-better"
    client.post(f"{URL}/freefall/stop", headers=desk["h"])
    assert client.post(f"{URL}/freefall/run", headers=desk["h"], json={"task": "x", "speed": "warp"}).status_code == 422
