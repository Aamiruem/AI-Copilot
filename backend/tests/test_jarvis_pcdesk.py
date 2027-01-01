"""PC Intelligence's controls: permissions hold everywhere, files stay in the person's folders and can be undone, the
terminal runs only its list. Folders are temporary and Windows' own switches are replaced, so nothing here is changed."""

import json
import subprocess
import sys
import time

import pytest
from fastapi.testclient import TestClient

from app import pcbridge
from app.db import SessionLocal
from app.jarvis import computer, hands, pcdesk, pcfiles, pcinfo, pcrules, pcterm
from app.jarvis.computer import ControlError
from app.jarvis.pcfiles import FileIn
from app.jarvis.pcterm import TermIn
from app.models import User
from conftest import make_user

URL = "/api/jarvis/computer"


@pytest.fixture()
def pc(monkeypatch, tmp_path):
    for name in ("downloads", "documents"):
        (tmp_path / name).mkdir()
    places = {n: tmp_path / n for n in ("downloads", "documents")}
    app = tmp_path / "shop"
    (app / "backend" / "app").mkdir(parents=True)
    (app / "package.json").write_text(json.dumps({"scripts": {"dev": "vite", "hello": "x"}}))
    (app / "backend" / "app" / "main.py").write_text("app = FastAPI()")
    (app / "hi.py").write_text("print('hello from the project')")
    (app / "wait.py").write_text("import time\nprint('Local: http://localhost:1/', flush=True)\ntime.sleep(60)")
    monkeypatch.setattr(pcrules, "FILE", tmp_path / "rules.json")
    monkeypatch.setattr(pcfiles, "JOURNAL", tmp_path / "undo.json")
    monkeypatch.setattr(pcfiles, "places", lambda: places)
    monkeypatch.setattr(pcterm, "DIR", tmp_path / "runs")
    monkeypatch.setattr(pcterm, "_vscode", lambda: [app, tmp_path / "gone"])
    monkeypatch.setitem(pcterm._projects, "rows", [])
    monkeypatch.setattr(pcterm, "_python", lambda cwd: sys.executable)
    monkeypatch.setattr(computer.settings, "jarvis_allow_computer_control", True)
    monkeypatch.setattr(computer, "LOOPBACK", computer.LOOPBACK | {"testclient"})
    monkeypatch.setattr(pcinfo, "hosted", lambda: False)
    return tmp_path


def refused(fn, *a):
    with pytest.raises(ControlError) as e:
        fn(*a)
    return e.value


# ------------------------------------------------------------------ files
def test_finds_the_newest_of_a_kind_and_skips_hidden_and_library_folders(pc):
    d = pc / "downloads"
    for i, name in enumerate(("old bill.pdf", "photo.jpg", "New Bill.pdf", ".secret.pdf")):
        (d / name).write_text("x")
        __import__("os").utime(d / name, (1e9 + i, 1e9 + i))
    (d / "node_modules").mkdir()
    (d / "node_modules" / "bill.pdf").write_text("x")
    r = pcfiles.find(kind="pdf")
    assert [x["name"] for x in r["results"]] == ["New Bill.pdf", "old bill.pdf"]
    assert [x["name"] for x in pcfiles.find("bill old")["results"]] == ["old bill.pdf"]
    assert [x["name"] for x in pcfiles.find(ext="jpg")["results"]] == ["photo.jpg"]


def test_every_change_can_be_undone_and_nothing_is_overwritten(pc):
    d, docs = pc / "downloads", pc / "documents"
    (d / "a.txt").write_text("mine")
    (docs / "a.txt").write_text("other")
    assert "as “a (1).txt”" in pcfiles.act(FileIn(act="move", folder="downloads", path="a.txt", to="documents"))["say"]
    assert (docs / "a.txt").read_text() == "other" and not (d / "a.txt").exists()
    pcfiles.undo()
    assert (d / "a.txt").read_text() == "mine"
    pcfiles.act(FileIn(act="rename", folder="downloads", path="a.txt", name="bill.exe"))
    assert (d / "bill.exe.txt").exists()  # the ending stays, so a file never turns into a program
    pcfiles.undo()
    pcfiles.act(FileIn(act="copy", folder="downloads", path="a.txt", to="documents"))
    copy = next(p for p in docs.iterdir() if p.name != "a.txt")
    copy.write_text("changed since")
    assert refused(pcfiles.undo).status == 409 and copy.exists()
    pcfiles.act(FileIn(act="folder", folder="documents", name="New project"))
    assert refused(pcfiles.act, FileIn(act="folder", folder="documents", name="New project")).status == 409
    (docs / "New project" / "x").write_text("1")
    assert refused(pcfiles.undo).status == 409 and (docs / "New project" / "x").exists()


def test_never_leaves_the_folders_and_never_starts_a_program(pc, monkeypatch):
    (pc / "outside.txt").write_text("x")
    for path in ("../outside.txt", str(pc / "outside.txt"), "", "."):
        assert refused(pcfiles.act, FileIn(act="open", folder="downloads", path=path)).status == 403
    for name in ("a/b", "..", "CON", "x:y", ".hidden", "  "):
        refused(pcfiles.act, FileIn(act="folder", folder="downloads", name=name))
    did = []
    monkeypatch.setattr(pcfiles, "_start", lambda p: did.append(("start", p.name)))
    monkeypatch.setattr(pcfiles, "_explorer", lambda p: did.append(("show", p.name)))
    for name in ("setup.exe", "run.PS1", "page.lnk", "notes.txt"):
        (pc / "downloads" / name).write_text("x")
        pcfiles.act(FileIn(act="open", folder="downloads", path=name))
    assert did == [("show", "setup.exe"), ("show", "run.PS1"), ("show", "page.lnk"), ("start", "notes.txt")]


# ------------------------------------------------------------------ terminal
@pytest.mark.parametrize(
    "command",
    [
        "rm -rf .",
        "del x",
        "git status; whoami",
        "git status && calc",
        "git log --output=x",
        "git diff --ext-diff",
        "git -c a=b status",
        "git push --force",
        "git pull --upload-pack=x",
        "git push origin a:b",
        "git commit --amend",
        "npm run missing",
        "npm exec x",
        "npm install --global x",
        "npm install ../evil",
        "python -c print(1)",
        "python ../outside.py",
        "python -m http.server",
        "pip install --index-url http://x y",
        "pip install git+https://x/y",
        "ping -t host",
        "ping a & calc",
        "powershell ls",
        "cmd /c dir",
        "format c:",
        "shutdown /s",
        "whoami > x",
        "$(calc)",
        "`calc`",
    ],
)
def test_refuses_what_is_not_on_the_list(pc, command):
    assert refused(pcterm.plan, command, pc / "shop").status in (404, 422)


def test_reading_runs_at_once_and_changing_needs_a_yes(pc):
    app = pc / "shop"
    assert pcterm.plan("git status", app)[1] is False and pcterm.plan("whoami", app) == (["whoami"], False)
    assert pcterm.plan('git commit -m "fix the bill"', app)[0][-1] == "fix the bill"
    asked = pcterm.run(TermIn(command="python hi.py"))
    assert asked["done"] is False and "python hi.py" in asked["ask"] and pcterm.runs() == []
    out = pcterm.run(TermIn(command="python hi.py", sure=True))
    assert out["run"]["output"] == "hello from the project" and out["run"]["code"] == 0
    assert pcterm.runs()[0]["id"] == out["run"]["id"]


def test_keys_stay_out_and_a_running_command_can_be_stopped_later(pc, monkeypatch):
    monkeypatch.setenv("LLM_API_KEY", "do-not-show")
    (pc / "shop" / "env.py").write_text("import os\nprint(os.environ.get('LLM_API_KEY'))")
    assert pcterm.run(TermIn(command="python env.py", sure=True))["run"]["output"] == "None"
    monkeypatch.setattr(pcterm, "WAIT", 1.5)
    run = pcterm.run(TermIn(command="python wait.py", sure=True))["run"]
    assert run["running"] is True and run["url"] == ""  # the address in the text does not answer, so it is not shown
    pcterm._procs.clear()  # as after a restart of Autopilot
    assert pcterm.view(run["id"])["running"] is True
    assert pcterm.stop(run["id"])["run"]["running"] is False
    assert pcterm.stop_servers()["say"] == "No command of mine is running."
    assert refused(pcterm.view, "../../etc").status == 404


def test_an_old_number_given_to_another_program_is_never_stopped(pc):
    pcterm.DIR.mkdir()
    rid = "a" * 12
    (pcterm.DIR / f"{rid}.json").write_text(
        json.dumps(
            {
                "id": rid,
                "pid": __import__("os").getpid(),
                "born": time.time() - 9e5,
                "command": "x",
                "project": "shop",
                "sub": "",
                "at": "2026",
            }
        )
    )
    assert pcterm.stop(rid)["say"] == "It had already ended."


def test_finds_the_servers_of_a_project_and_remembers_the_yes(pc, monkeypatch):
    p = pcterm.project("shop")
    assert [(s["kind"], s["command"], s["sub"]) for s in p["servers"]] == [
        ("frontend", "npm run dev", ""),
        ("backend", "python -m uvicorn app.main:app --port 8000", "backend"),
    ]
    assert refused(pcterm.project, "bank").status == 404
    monkeypatch.setattr(pcterm, "_open", lambda port: False)
    started = []

    class Fake:
        pid = 2**30

        def __init__(self, args, **k):
            started.append((args, k["cwd"].name))

        def wait(self, t):
            return 0

    monkeypatch.setattr(pcterm.subprocess, "Popen", Fake)
    ask = TermIn(server="backend")
    assert pcterm.run(ask)["done"] is False
    pcterm.run(TermIn(server="backend", sure=True))
    assert pcterm.run(ask)["done"] is True and len(started) == 2 and started[0][1] == "backend"
    key = pcrules.status()["trusted"][0]["key"]
    pcrules.forget(key)
    assert pcterm.run(ask)["done"] is False
    monkeypatch.setattr(pcterm, "_open", lambda port: True)
    assert "already in use" in str(refused(pcterm.run, ask))


# ------------------------------------------------------------------ controls and permissions
def test_exact_levels_and_a_yes_before_a_radio_goes_off(pc, monkeypatch):
    asked = []

    def ask(wait=0, **q):
        asked.append(q)
        return {
            "levels": {"volume": 95, "muted": False, "brightness": None, "wifi": True, "bluetooth": True},
            "volume": {"volume": q.get("value"), "muted": False},
            "radio": {"state": q.get("value")},
            "brightness": {"error": "Not supported"},
        }[q["do"]]

    monkeypatch.setattr(pcdesk, "WIN", True)
    monkeypatch.setattr(pcdesk._helper, "ask", ask)
    s = pcdesk.SetIn
    assert pcdesk.set_level(s(what="volume", value=40))["say"] == "Volume 40%."
    assert pcdesk.set_level(s(what="volume", by=10))["volume"] == 100
    assert refused(pcdesk.set_level, s(what="brightness", by=10)).status == 409
    assert "monitor" in str(refused(pcdesk.set_level, s(what="brightness", value=10)))
    n = len(asked)
    assert pcdesk.set_level(s(what="wifi", value=0))["done"] is False and len(asked) == n
    assert pcdesk.set_level(s(what="wifi", value=0, sure=True))["wifi"] is False
    assert pcdesk.set_level(s(what="bluetooth", value=1))["say"] == "Bluetooth is on."


def test_a_switched_off_permission_holds_for_every_way_in(pc, monkeypatch):
    monkeypatch.setattr(hands, "WIN", True)
    monkeypatch.setattr(pcdesk, "WIN", True)
    monkeypatch.setattr(hands, "_aware", lambda: None)  # GitHub runs this on Linux, without user32
    monkeypatch.setattr(hands, "_pos", lambda: (0, 0))
    for rule in pcrules.RULES:
        pcrules.switch(rule, False)
    H = hands.HandsIn
    for fn, arg in (
        (hands.do, H(kind="click")),
        (hands.do, H(kind="open", name="x")),
        (hands.do, H(kind="power", power="lock")),
        (hands.do, H(kind="media")),
        (computer.launch, "notepad"),
        (computer.close_program, "chrome.exe"),
        (pcfiles.act, FileIn(act="folder", name="x")),
        (pcfiles.find, "x"),
        (pcterm.run, TermIn(command="whoami")),
        (pcdesk.set_level, pcdesk.SetIn(what="volume", value=1)),
        (pcdesk.focus, "x"),
        (pcterm.open_project, ""),
    ):
        e = refused(fn, arg)
        assert e.status == 403 and "Permissions" in str(e)
    assert hands.do(H(kind="power", power="cancel"))["done"] is True  # keeping the PC on always works


def test_the_routes_need_the_right_and_write_down_what_was_done(client, pc, monkeypatch):
    a, b = make_user(client), make_user(client)
    with SessionLocal() as db:
        db.get(User, a["user"]["id"]).role = "admin"
        db.commit()
    a = a["headers"]
    assert client.get(f"{URL}/permissions", headers=b["headers"]).status_code == 403  # a role without the right
    monkeypatch.setattr(pcfiles, "_start", lambda p: None)
    assert client.get(f"{URL}/permissions").status_code == 401
    r = client.post(f"{URL}/file", headers=a, json={"act": "folder", "folder": "documents", "name": "Trip"})
    assert r.status_code == 200, r.text
    assert client.get(f"{URL}/find?kind=folder", headers=a).json()["results"][0]["name"] == "Trip"
    assert client.get(f"{URL}/file/last", headers=a).json()["last"]["say"].startswith("Created")
    assert client.post(f"{URL}/file/undo", headers=a).status_code == 200
    assert client.post(f"{URL}/terminal", headers=a, json={"command": "format c:"}).status_code == 422
    assert client.post(f"{URL}/permissions", headers=a, json={"rule": "files", "on": False}).status_code == 200
    assert client.get(f"{URL}/find?q=trip", headers=a).status_code == 403
    items = client.get(f"{URL}/activity", headers=a).json()["items"]
    assert [i["kind"] for i in items] == ["Permission", "File", "File"]
    with SessionLocal() as db:
        db.get(User, b["user"]["id"]).role = "admin"
        db.commit()
    assert client.get(f"{URL}/activity", headers=b["headers"]).json()["items"] == []  # only your own commands
    monkeypatch.setattr(computer.settings, "jarvis_allow_computer_control", False)
    assert client.get(f"{URL}/permissions", headers=a).status_code == 403


def test_the_bridge_has_them_too_but_not_for_other_devices(monkeypatch):
    monkeypatch.setattr(pcinfo, "LOOPBACK", pcinfo.LOOPBACK | {"testclient"})
    monkeypatch.setattr(computer, "LOOPBACK", computer.LOOPBACK | {"testclient"})
    monkeypatch.setattr(computer.settings, "jarvis_allow_computer_control", True)
    with TestClient(pcbridge.app, base_url="http://127.0.0.1:8765") as c:
        for path in ("terminal", "permissions", "controls", "activity"):
            assert c.get(f"/bridge/desk/computer/{path}").status_code == 401  # there, and only after a sign-in
    from app.pc_relay import allowed

    for method, path in (
        ("POST", "/computer/terminal"),
        ("POST", "/computer/file"),
        ("POST", "/computer/controls"),
        ("GET", "/computer/find"),
    ):
        assert not allowed(method, path)


def test_makes_a_starter_project_and_never_writes_into_an_existing_one(pc, monkeypatch):
    monkeypatch.setattr(pcterm.shutil, "which", lambda n: None)
    docs = pcfiles.places()["documents"]
    say = pcterm.new_project("python", "Shop bot")
    assert "Shop bot" in say and "VS Code" not in say
    ran = subprocess.run([sys.executable, str(docs / "Shop bot" / "main.py")], capture_output=True, text=True, timeout=30)
    assert ran.stdout.strip() == "Hello from Shop bot"
    assert refused(pcterm.new_project, "python", "Shop bot").status == 409
    assert refused(pcterm.new_project, "python", "..\\x").status
    assert "<h1>My website project</h1>" in (pcterm.new_project("web"), (docs / "My website project" / "index.html").read_text())[1]
    pcrules.switch("files", False)
    assert refused(pcterm.new_project, "python").status == 403
