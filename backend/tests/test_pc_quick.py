"""Everyday PC commands done with no AI: only when the whole sentence is one, and never while STOP is on."""
import pytest

from app import pc_quick
from app.pc_quick import run  # the real one: conftest switches it off for every other test


@pytest.fixture
def pc(monkeypatch):
    did = []
    monkeypatch.setattr(pc_quick.sys, "platform", "win32")
    monkeypatch.setattr(pc_quick.control, "is_halted", lambda: False)
    monkeypatch.setattr(pc_quick, "_open", lambda url: did.append(url))
    for name in ("set_volume", "volume_step", "media", "set_brightness", "lock"):
        monkeypatch.setattr(pc_quick.system, name, lambda *a, n=name: did.append((n, *a)) or "ok")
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
    "write about volume 40", "explain recursion", "open chrome", "how do I lock the pc", "play a game with me",
    "open notepad and type hello", "delete my downloads", "what is the best time to post", "time", "",
])
def test_leaves_the_rest_alone(pc, text):
    assert run(text) is None and pc == []


def test_time_and_stop(pc, monkeypatch):
    assert run("What time is it?")["reply"].startswith("It is ")
    assert run("aaj kya date hai")["reply"].startswith("Today is ")
    monkeypatch.setattr(pc_quick.control, "is_halted", lambda: True)
    assert run("volume 100") is None and pc == []
