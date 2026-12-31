"""Everyday PC commands done with no AI: only when the whole sentence is one, and never while STOP is on."""
import pytest

from app import pc_apps, pc_quick
from app.pc_quick import run  # the real one: conftest switches it off for every other test


APPS = ["Calculator", "File Explorer", "Git Bash", "Git CMD", "Google Chrome", "LinkedIn", "Microsoft Edge", "Notepad",
        "Visual Studio Code", "VLC media player", "VLC media player skinned", "WhatsApp"]


@pytest.fixture
def pc(monkeypatch):
    did = []
    monkeypatch.setattr(pc_quick.sys, "platform", "win32")
    monkeypatch.setattr(pc_quick.control, "is_halted", lambda: False)
    monkeypatch.setattr(pc_quick, "_open", lambda url: did.append(url))
    for name in ("set_volume", "volume_step", "media", "set_brightness", "lock", "combo", "size_window"):
        monkeypatch.setattr(pc_quick.system, name, lambda *a, n=name: did.append((n, *a)) or "ok")
    monkeypatch.setattr(pc_apps, "installed", lambda: [{"name": n, "id": n} for n in APPS])
    monkeypatch.setattr(pc_apps, "start", lambda app: did.append(("app", app["name"])))
    return did


@pytest.mark.parametrize(("text", "did"), [
    ("volume 100", ("set_volume", 100)),
    ("set volume to 40%", ("set_volume", 40)),
    ("full volume", ("set_volume", 100)),
    ("Volume badhao", ("volume_step", True, 5)),
    ("volume kam karo", ("volume_step", False, 5)),
    ("mute", ("media", "volume_mute")),
    ("brightness 60", ("set_brightness", 60)),
    ("next song", ("media", "media_next")),
    ("lock the pc", ("lock",)),
    ("open wifi settings", "ms-settings:network-wifi"),
    ("wifi settings kholo", "ms-settings:network-wifi"),
    ("open YouTube", "https://www.youtube.com/"),
    ("gmail kholo", "https://mail.google.com/"),
    ("open chrome and search weather in delhi", "https://www.google.com/search?q=weather+in+delhi"),
    ("play arijit songs on youtube", "https://www.youtube.com/results?search_query=arijit+songs"),
    ("search a&b=c on youtube", "https://www.youtube.com/results?search_query=a%26b%3Dc"),
])
def test_does_it(pc, text, did):
    out = run(text)
    assert out["status"] == "ok" and pc == [did]


@pytest.mark.parametrize("text", [
    "write about volume 40", "explain recursion", "open the report", "how do I lock the pc", "play a game with me",
    "open notepad and type hello", "delete my downloads", "what is the best time to post", "time", "",
])
def test_leaves_the_rest_alone(pc, text):
    assert run(text) is None and pc == []


@pytest.mark.parametrize(("text", "opened"), [
    ("open chrome", ["Google Chrome"]),
    ("launch Microsoft Edge", ["Microsoft Edge"]),
    ("vs code kholo", ["Visual Studio Code"]),
    ("run calc", ["Calculator"]),
    ("open whatsap", ["WhatsApp"]),
    ("open the linkedin app", ["LinkedIn"]),
    ("open vlc", ["VLC media player"]),
    ("open chrome, notepad and calculator", ["Google Chrome", "Notepad", "Calculator"]),
])
def test_opens_installed_apps(pc, text, opened):
    assert run(text)["status"] == "ok" and pc == [("app", n) for n in opened]


def test_asks_which_app_and_opens_nothing_half_known(pc):
    out = run("open git")
    assert out["status"] == "pending" and "Git Bash, Git CMD" in out["reply"]
    assert run("open notepad and my secret plan") is None and pc == []


def test_app_list_leaves_out_links_documents_and_uninstallers(monkeypatch):
    rows = [{"Name": n, "AppID": i} for n, i in [
        ("Notepad", "Notepad!App"), ("notepad", "copy"), ("Git FAQs", "https://gitforwindows.org/faq"),
        ("Notes", "C:\\x\\notes.html"), ("Uninstall Zoom", "zoom.un"), ("", "x")]]
    done = type("Done", (), {"stdout": pc_apps.json.dumps(rows).encode()})
    monkeypatch.setattr(pc_apps.subprocess, "run", lambda *a, **k: done)
    assert pc_apps._read() == [{"name": "Notepad", "id": "Notepad!App"}]


def test_time_and_stop(pc, monkeypatch):
    assert run("What time is it?")["reply"].startswith("It is ")
    assert run("aaj kya date hai")["reply"].startswith("Today is ")
    monkeypatch.setattr(pc_quick.control, "is_halted", lambda: True)
    assert run("volume 100") is None and pc == []


@pytest.mark.parametrize(("text", "did"), [
    ("show desktop", ("combo", 0x5B, 0x44)),
    ("minimise all windows", ("combo", 0x5B, 0x44)),
    ("take a screenshot", ("combo", 0x5B, 0x2C)),
    ("screenshot lo", ("combo", 0x5B, 0x2C)),
    ("open my downloads", "shell:Downloads"),
    ("documents folder kholo", "shell:Personal"),
    ("copy", ("combo", 0x11, 0x43)),
    ("paste karo", ("combo", 0x11, 0x56)),
    ("save this file", ("combo", 0x11, 0x53)),
    ("undo", ("combo", 0x11, 0x5A)),
    ("switch window", ("combo", 0x12, 0x09)),
    ("full screen", ("combo", 0x7A)),
    ("snap left", ("combo", 0x5B, 0x25)),
    ("maximize this window", ("size_window", 3)),
    ("minimise", ("size_window", 6)),
])
def test_desktop_screenshot_and_folders(pc, text, did):
    assert run(text)["status"] == "ok" and pc == [did]


@pytest.mark.parametrize("text", ["save my work to drive", "copy this to notepad", "undo my last email", "cut the video",
                                  "restore my files", "paste the report into word", "move left arm"])
def test_longer_requests_never_become_a_key_press(pc, text):
    assert run(text) is None and pc == []


@pytest.mark.parametrize(("text", "asked"), [
    ("battery status", "battery"), ("how is my pc", "system status"), ("how much storage is left", "how much storage"),
    ("ram kitni hai", "ram usage"), ("check my pc", "system status"),
])
def test_says_how_this_pc_is_doing(pc, monkeypatch, text, asked):
    monkeypatch.setattr(pc_quick.pcinfo, "answer", lambda q: {"reply": q})
    assert run(text)["reply"] == asked
    assert pc_quick.pcinfo.match(asked)  # pcinfo really knows this question


@pytest.mark.parametrize("text", ["what is memory", "how much ram do i need", "explain cpu usage", "computer science"])
def test_questions_about_computers_are_for_the_ai(pc, text):
    assert run(text) is None and pc == []


def test_todays_date_in_any_apostrophe(pc):
    assert run("tell me today’s date")["reply"].startswith("Today is ")
