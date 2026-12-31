"""JARVIS's hands: spoken mouse and keyboard steps. The Windows calls are replaced, so no real mouse moves here."""
import time
from types import SimpleNamespace

import pytest

from app import pc_apps, pcbridge
from app.db import SessionLocal
from app.jarvis import computer, hands
from app.jarvis.computer import ControlError
from app.jarvis.hands import HandsIn, best, risky
from app.models import AuditEvent, User
from app.pc_relay import allowed
from conftest import make_user

URL = "/api/jarvis/computer/hands"


def el(name, kind="Button", box=(100, 100, 40, 20)):
    return {"name": name, "type": kind, "box": box}


@pytest.fixture()
def pc(monkeypatch):
    """A pretend desktop: window 1 is Notepad, 2 the JARVIS page, 3 WhatsApp, 4 a terminal."""
    s = {"pos": (500, 400), "front": 1, "clicks": [], "keys": [], "typed": "", "wheel": 0, "shown": [], "named": [],
         "under": el("Text", "Edit"), "titles": {1: "Notes - Notepad", 2: "JARVIS · Autopilot", 3: "WhatsApp", 4: "Terminal"},
         "programs": {1: "notepad.exe", 2: "chrome.exe", 3: "whatsapp.exe", 4: "windowsterminal.exe"}}
    monkeypatch.setattr(hands, "WIN", True)
    monkeypatch.setattr(hands, "GLIDE", 0.02)
    monkeypatch.setattr(hands, "_last", 0)
    monkeypatch.setattr(hands, "_spot", None)
    fakes = {
        "_aware": lambda: None, "_pos": lambda: s["pos"], "_put": lambda x, y: s.update(pos=(x, y)),
        "_bounds": lambda: (0, 0, 1000, 800), "_primary": lambda: (1000, 800), "_button": lambda k: s["clicks"].append((k, s["pos"])),
        "_wheel": lambda n: s.update(wheel=s["wheel"] + n), "_keys": lambda k: s["keys"].append("+".join(k)),
        "_char": lambda c: s.update(typed=s["typed"] + c), "_front": lambda: s["front"], "_title": lambda w: s["titles"].get(w, ""),
        "_program": lambda w: s["programs"].get(w, ""), "_windows": lambda: [s["front"], *(w for w in s["titles"] if w != s["front"])],
        "_raise": lambda w: s.update(front=w) or True, "_show": lambda w, how: s["shown"].append((w, how)),
        "_named": lambda w, want: s["named"], "_one": lambda **q: s["under"],
    }
    for name, fn in fakes.items():
        monkeypatch.setattr(hands, name, fn)
    return s


def do(**k):
    return hands.do(HandsIn(**k))


def test_the_arrow_moves_and_stays_on_the_screen(pc):
    assert do(kind="move", dir="left", px=100)["say"] == "Moved left." and pc["pos"] == (400, 400)
    do(kind="move", dir="up", px=4000)
    assert pc["pos"] == (400, 0)
    do(kind="goto", place="center")
    assert pc["pos"] == (500, 400)


def test_the_persons_own_hand_wins(pc, monkeypatch):
    def nudged(x, y):
        pc["pos"] = (900, 700)
    monkeypatch.setattr(hands, "_put", nudged)
    monkeypatch.setattr(hands, "GLIDE", 0.1)
    with pytest.raises(ControlError, match="You moved the mouse"):
        do(kind="move", dir="left", px=100)


def test_stop_ends_a_running_step(pc, monkeypatch):
    monkeypatch.setattr(hands, "_char", lambda c: hands._halt.set())
    with pytest.raises(ControlError, match="Stopped"):
        do(kind="type", text="hello")


def test_click_by_name_and_a_yes_for_sending(pc):
    pc["named"] = [el("File name", "Text"), el("File", "MenuItem", (10, 10, 40, 20))]
    assert do(kind="find", name="file")["say"] == "Clicked “File”." and pc["clicks"] == [("left", (30, 20))]
    pc["named"] = [el("Send now")]
    r = do(kind="find", name="send")
    assert r["ask"] == "Click “Send now” in “Notes - Notepad”" and len(pc["clicks"]) == 1 and pc["pos"] == (120, 110)
    assert do(kind="find", name="send", sure=True)["done"] and pc["clicks"][-1] == ("left", (120, 110))
    pc["named"] = []
    with pytest.raises(ControlError, match="can't find"):
        do(kind="find", name="nothing")


def test_a_confirmed_click_goes_back_to_where_it_was_asked(pc):
    pc["under"] = el("Delete all")
    assert "Delete all" in do(kind="click")["ask"]
    pc["pos"] = (50, 50)  # the person went to press Yes
    do(kind="click", sure=True)
    assert pc["clicks"] == [("left", (500, 400))]
    pc["under"] = None  # Windows can't tell what is there
    assert "can't read" in do(kind="click")["ask"]


@pytest.mark.parametrize("item,act,want", [
    (el("Send"), "left", True), (el("Buy now"), "left", True), (el("Send"), "right", False), (None, "left", True),
    (el("Sender list"), "left", False), (el("Report.docx", "ListItem"), "double", False), (el("setup.exe", "ListItem"), "double", True),
    (el("Send feedback", "TabItem"), "left", False), (el("हटाएं"), "left", True), (el("Reply", "Edit"), "left", False),
])
def test_which_clicks_need_a_yes(item, act, want):
    assert risky(item, act) is want


def test_best_match():
    items = [el("Save as copy"), el("Save", "Text"), el("Save"), el("Unsaved")]
    assert best(items, "save") is items[2] and best(items, "copy") is items[0] and best(items, "saved") is None


@pytest.mark.parametrize("line,names", [
    ("812;", []), ("0;", []), ("9;U2F2ZQ==|Button|1|2|30|10", ["Save"]), ("9;U2F2ZQ==|Button|1|2|30|10;T0s=|Text|1|2|3|4", ["Save", "OK"]),
])
def test_reading_the_answer_of_the_window_reader(monkeypatch, line, names):
    eyes = hands._Eyes()
    eyes.proc = SimpleNamespace(poll=lambda: None, stdin=SimpleNamespace(write=lambda b: None, flush=lambda: None))
    monkeypatch.setattr(eyes, "_read", lambda wait: line)
    assert [i["name"] for i in eyes.ask(do="find", hwnd=1, want="x")] == names


def test_typing_never_goes_into_the_jarvis_page(pc):
    pc["front"] = 2
    do(kind="type", text="hello\nyou")
    assert pc["front"] == 1 and pc["typed"] == "hello you"
    pc["front"], pc["titles"] = 2, {2: "JARVIS · Autopilot"}
    with pytest.raises(ControlError, match="no other window"):
        do(kind="type", text="hello")


def test_typing_stops_when_another_window_comes_up(pc, monkeypatch):
    monkeypatch.setattr(hands, "_char", lambda c: pc.update(typed=pc["typed"] + c, front=3))
    with pytest.raises(ControlError, match="stopped typing"):
        do(kind="type", text="secret")
    assert pc["typed"] == "s"


def test_keys(pc):
    assert do(kind="key", key="enter")["done"] and do(kind="key", key="ctrl+s")["done"] and pc["keys"] == ["enter", "ctrl+s"]
    pc["under"] = el("Don't save")
    assert "ask" in do(kind="key", key="enter")
    pc["under"] = el("Text", "Edit")
    for front in (3, 4):  # Enter sends a message or runs a command
        pc["front"] = front
        assert "ask" in do(kind="key", key="enter") and do(kind="key", key="enter", sure=True)["done"]
    assert "ask" in do(kind="key", key="ctrl+v")
    for bad in ("win+r", "alt+f4", "ctrl+alt+delete", "x"):
        with pytest.raises(ControlError, match="don't press"):
            do(kind="key", key=bad)


def test_windows_apps_and_search(pc, monkeypatch):
    assert "Close" in do(kind="window", op="close")["ask"] and pc["shown"] == []
    do(kind="window", op="close", sure=True)
    do(kind="window", op="minimize")
    assert pc["shown"] == [(1, "close"), (1, "minimize")]
    assert "WhatsApp" in do(kind="window", op="switch")["say"] and pc["front"] == 3
    monkeypatch.setattr(pc_apps, "find", lambda n: [{"name": "Paint", "id": "p"}] if n == "paint" else [])
    monkeypatch.setattr(pc_apps, "start", lambda a: pc["titles"].update({5: "Paint"}) or pc.update(front=2))
    assert do(kind="open", name="paint")["say"] == "Opened Paint." and pc["front"] == 5  # brought to the front
    with pytest.raises(ControlError, match="can't find an app"):
        do(kind="open", name="powershell -c evil")
    urls = []
    monkeypatch.setattr(hands.webbrowser, "open", lambda u: urls.append(u) or pc["titles"].update({2: "cats & dogs - YouTube"}))
    pc["front"] = 2
    do(kind="search", q="cats & dogs", site="youtube")
    assert urls == ["https://www.youtube.com/results?search_query=cats+%26+dogs"]


@pytest.fixture()
def person(client, monkeypatch):
    monkeypatch.setattr(hands.sys.modules["app.config"].settings, "jarvis_allow_computer_control", True)
    monkeypatch.setattr(hands.sys.modules["app.jarvis.computer"], "LOOPBACK", {"127.0.0.1", "testclient"})
    u = make_user(client)
    with SessionLocal() as db:
        db.get(User, u["user"]["id"]).role = "admin"
        db.commit()
    return u


def test_the_route_checks_steps_and_never_logs_typed_text(client, person, pc):
    r = client.post(URL, headers=person["headers"], json={"kind": "type", "text": "my secret words"})
    assert r.status_code == 200 and pc["typed"] == "my secret words"
    with SessionLocal() as db:
        notes = [e.detail for e in db.query(AuditEvent).filter(AuditEvent.event == "jarvis.computer.hands")]
    assert "type 15 characters" in notes and not any("secret" in n for n in notes)
    for bad in ({"kind": "type"}, {"kind": "shell", "text": "x"}, {"kind": "move", "px": 99999}, {"kind": "scroll", "times": 500}):
        assert client.post(URL, headers=person["headers"], json=bad).status_code == 422


def test_who_may_use_it(client, person, pc, monkeypatch):
    assert client.post(URL, json={"kind": "click"}).status_code == 401
    monkeypatch.setattr(hands.sys.modules["app.config"].settings, "jarvis_allow_computer_control", False)
    assert client.post(URL, headers=person["headers"], json={"kind": "click"}).status_code == 403
    assert client.get("/api/jarvis/computer/screen", headers=person["headers"]).status_code == 403
    assert pc["clicks"] == []


def test_other_devices_can_not_reach_it():
    paths = pcbridge.app.openapi()["paths"]
    for method, path in (("POST", "/computer/hands"), ("POST", "/computer/hands/stop"), ("GET", "/computer/screen")):
        assert f"/bridge/desk{path}" in paths and not allowed(method, path)


def test_another_window_coming_up_is_not_the_app_that_was_opened(pc, monkeypatch):
    monkeypatch.setattr(hands, "_app_opened", lambda app, old, wait, real=hands._app_opened: real(app, old, 0.3))
    monkeypatch.setattr(pc_apps, "find", lambda n: [{"name": "Word", "id": "w"}])
    pc["programs"][6] = "chrome.exe"
    monkeypatch.setattr(pc_apps, "start", lambda a: pc["titles"].update({6: "Word tips - Chrome"}) or pc.update(front=6))
    with pytest.raises(ControlError, match="did not come to the front"):
        do(kind="open", name="word")


@pytest.mark.parametrize(("title", "program", "app", "want"), [
    ("Calculator", "applicationframehost.exe", "Calculator", True), ("Untitled - Notepad", "notepad.exe", "Notepad", True),
    ("Inbox - Microsoft\u200b Edge", "msedge.exe", "Microsoft Edge", True), ("News", "chrome.exe", "Google Chrome", True),
    ("WhatsApp", "chrome.exe", "WhatsApp", True), ("WhatsApp help", "chrome.exe", "WhatsApp", False),
    ("", "notepad.exe", "Notepad", False), ("My notes", "winword.exe", "Paint", False),
])
def test_which_window_belongs_to_an_app(pc, title, program, app, want):
    pc["titles"][9], pc["programs"][9] = title, program
    assert hands._is_app(9, app) is want


def test_the_picture_is_of_the_monitor_with_the_arrow(monkeypatch):
    import base64
    import io

    from PIL import Image, ImageGrab

    asked = {}

    def grab(bbox, all_screens):
        asked.update(bbox=bbox, all=all_screens)
        return Image.new("RGB", (bbox[2] - bbox[0], bbox[3] - bbox[1]), "white")

    monkeypatch.setattr(ImageGrab, "grab", grab)
    monkeypatch.setattr(hands, "WIN", True)
    monkeypatch.setattr(hands, "_aware", lambda: None)
    monkeypatch.setattr(hands, "_pos", lambda: (1366 + 960, 540))  # in the middle of the second monitor
    monkeypatch.setattr(hands, "_screen_of", lambda x, y: (1366, 0, 3286, 1080))
    s = hands.screen()
    assert asked == {"bbox": (1366, 0, 3286, 1080), "all": True} and (s["w"], s["h"]) == (1280, 720)
    im = Image.open(io.BytesIO(base64.b64decode(s["image"].split(",")[1])))
    assert im.getpixel((642, 366))[0] > 200 and im.getpixel((656, 360))[0] < 160  # the ring is around the arrow


# ------------------------------------------------------------------ screenshots, music and power
@pytest.fixture()
def power(pc, monkeypatch):
    done = []
    monkeypatch.setattr(hands, "_turn", done.append)
    monkeypatch.setattr(hands, "POWER_WAIT", 0.05)
    yield done
    hands._cancel_power()


def test_a_shutdown_needs_a_yes_and_can_be_cancelled(power, monkeypatch):
    assert do(kind="power", power="shutdown") == {"done": False, "ask": "Shut down this computer"}
    time.sleep(0.1)
    assert power == [] and "No shutdown" in do(kind="power", power="cancel")["say"]
    assert "Shutting down in" in do(kind="power", power="shutdown", sure=True)["say"]
    assert "stays on" in do(kind="power", power="cancel")["say"]
    time.sleep(0.1)
    assert power == []
    monkeypatch.setattr("app.desktop_agents.release_input", lambda: [])
    do(kind="power", power="restart", sure=True)
    assert hands.stop()["kept_on"] is True  # any stop keeps the computer on
    do(kind="power", power="restart", sure=True)
    time.sleep(0.2)
    assert power == ["restart"]


def test_locking_is_done_at_once(power):
    assert do(kind="power", power="lock")["say"] == "Locked." and power == ["lock"]


def test_windows_is_never_told_to_force_programs_closed(monkeypatch):
    ran = []
    monkeypatch.setattr(hands.subprocess, "Popen", lambda cmd, **k: ran.append(cmd))
    hands._turn("shutdown")
    hands._turn("restart")
    assert ran == [["shutdown", "/s", "/t", "0"], ["shutdown", "/r", "/t", "0"]]


def test_a_screenshot_is_saved_and_music_keys_are_pressed(pc, monkeypatch, tmp_path):
    from PIL import Image

    monkeypatch.setattr(hands, "_pictures", lambda: tmp_path / "Screenshots")
    monkeypatch.setattr(hands, "_grab", lambda: Image.new("RGB", (30, 20)))
    said = do(kind="shot")["say"]
    [file] = (tmp_path / "Screenshots").iterdir()
    assert file.name in said and Image.open(file).size == (30, 20)
    do(kind="media", media="louder", times=3)
    do(kind="media", media="next", times=3)
    assert pc["keys"] == ["volumeup"] * 3 + ["nexttrack"]


def test_only_web_addresses_are_opened(pc, monkeypatch):
    opened = []
    monkeypatch.setattr(hands.webbrowser, "open", opened.append)
    step = HandsIn(kind="url", url="https://www.youtube.com/watch?v=abc")
    assert hands.do(step)["say"] == "Opened www.youtube.com." and opened == ["https://www.youtube.com/watch?v=abc"]
    assert step.note() == "url www.youtube.com"
    for bad in ("", "file:///C:/x.exe", "calc.exe", "http://x.com", "https://a b", "ms-settings:"):
        with pytest.raises(ValueError):
            HandsIn(kind="url", url=bad)


def test_a_new_file_never_replaces_one_and_is_not_run(monkeypatch, tmp_path):
    monkeypatch.setattr(computer, "roots", lambda: {"documents": tmp_path})
    shown = []
    monkeypatch.setattr(computer, "_show_file", lambda p: shown.append(p.name) or "Notepad")
    assert computer.save_new("../../hello world.py", "print(1)")["name"] == "hello_world.py"
    assert computer.save_new("hello world.py", "print(2)")["name"] == "hello_world_2.py"
    assert (tmp_path / "JARVIS" / "hello_world.py").read_text() == "print(1)" and len(shown) == 2
    assert computer.save_new("con.txt", "x")["name"] == "con_file.txt"
    for bad in ("run.bat", "a.exe", "x.ps1", ".py"):
        with pytest.raises(ControlError):
            computer.save_new(bad, "x")
