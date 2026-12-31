"""Pilot's commands and safety rules, app use and temporary files. The mouse, the windows and the AI model are stand-ins."""

import os
import time

import pytest
from fastapi.testclient import TestClient

from app.db import SessionLocal
from app.jarvis import engines, hands, pccare, pcrules, pilot
from app.jarvis.computer import ControlError
from app.jarvis.hands import HandsIn
from app.models import User
from conftest import make_user


def test_the_models_lines_become_steps_and_everything_else_is_ignored():
    said = 'I will open it.\nclick "Save as (Button)" right\npress Ctrl + S\npress win+r\ntype "say \\"hi\\""'
    out = pilot.parse_all(said + "\nformat c:\nwait 9000")
    assert out == [
        {"step": {"kind": "find", "name": "Save as", "act": "right"}},
        {"step": {"kind": "key", "key": "ctrl+s"}},
        {"step": {"kind": "type", "text": 'say "hi"'}},
        {"wait": 3000},
    ]
    # the screen is read again after something opens
    assert pilot.parse_all('open "Calculator"\nclick "One"') == [{"step": {"kind": "open", "name": "Calculator"}}]
    assert pilot.parse('open "youtube.com"')["step"] == {"kind": "url", "url": "https://youtube.com"}
    assert pilot.parse('open "notes.txt"')["step"]["kind"] == "open"
    assert pilot.parse('search "lo-fi music" youtube')["step"] == {"kind": "search", "q": "lo-fi music", "site": "youtube"}
    assert pilot.parse('done "5."') == {"done": "5."}


@pytest.fixture()
def pc(monkeypatch, tmp_path):
    w = {"title": "Notes - Notepad", "pos": (100, 100), "did": [], "items": [], "focus": {"name": "Text", "type": "Edit"}}
    monkeypatch.setattr(pcrules, "FILE", tmp_path / "rules.json")
    monkeypatch.setattr(hands, "WIN", True)
    monkeypatch.setattr(hands, "_aware", lambda: None)
    monkeypatch.setattr(hands, "_target", lambda: 7)
    monkeypatch.setattr(hands, "_title", lambda h: w["title"])
    monkeypatch.setattr(hands, "_pos", lambda: w["pos"])
    monkeypatch.setattr(hands, "_named", lambda h, want: w["items"])
    monkeypatch.setattr(hands, "_one", lambda **q: w["focus"])
    monkeypatch.setattr(hands, "_type", lambda t: w["did"].append(t) or "Typed.")
    monkeypatch.setattr(hands.webbrowser, "open", lambda u: w["did"].append(u))
    monkeypatch.setattr(pilot, "_watch", lambda: None)
    pilot.begin()
    yield w
    pilot.end()


def step(**k):
    return hands.do(HandsIn(pilot=True, **k))


def refused(fn, *a, **k) -> str:
    with pytest.raises(ControlError) as e:
        fn(*a, **k)
    return str(e.value)


def test_reads_names_only_and_hides_cards_and_codes(pc):
    pc["items"] = [{"name": n, "type": t} for n, t in (
        ("Save", "Button"), ("Save", "Button"),
        ("Card 4111 1111 1111 1111", "Text"), ("Your code is 482913", "Text"),
        ("Total 482913", "Text"), ("x", "Thumb"))]
    assert pilot.look() == {"window": "Notes - Notepad", "items": [
        "Save (Button)", "Card (number hidden) (Text)", "Your code is (code hidden) (Text)", "Total 482913 (Text)"]}


def test_stays_out_of_banking_and_password_boxes(pc):
    pc["title"] = "HDFC NetBanking - Google Chrome"
    assert "stays out" in refused(pilot.look)
    assert "stays out" in refused(step, kind="type", text="hello")
    pc["title"] = "Sign in"
    pc["focus"] = {"name": "Password", "type": "Password"}
    assert "password box" in refused(step, kind="type", text="hello")
    pc["focus"] = {"name": "Name", "type": "Edit"}
    assert "card numbers" in refused(step, kind="type", text="4111 1111 1111 1111")
    assert pc["did"] == []


def test_an_unknown_website_needs_a_yes(pc):
    assert step(kind="url", url="https://evil.example/?q=secret")["ask"] == "Open the website evil.example"
    assert step(kind="url", url="https://www.youtube.com")["done"] is True
    assert step(kind="url", url="https://evil.example/", sure=True)["done"] is True


def test_moving_the_mouse_between_steps_or_escape_twice_stops_it(pc):
    assert step(kind="type", text="one")["done"]
    pc["pos"] = (300, 100)
    assert refused(step, kind="type", text="two") == hands.TAKEN
    assert refused(pilot.look) == hands.TAKEN  # and it stays stopped
    pilot.begin()
    assert pilot.look()  # a new request starts fresh
    pilot._state["why"] = "You pressed Escape twice, so I stopped."
    assert "Escape twice" in refused(step, kind="type", text="three")
    assert pc["did"] == ["one"]
    pilot.end()
    assert refused(step, kind="type", text="four") == "Pilot is not running."


def test_a_yes_may_move_the_mouse(pc):
    step(kind="type", text="one")
    pc["pos"] = (900, 500)  # the arrow went to the Yes button
    assert step(kind="type", text="two", sure=True)["done"]


def test_the_model_is_asked_with_the_screen_and_only_steps_come_back(client: TestClient, monkeypatch):
    seen = {}

    async def answer(messages, *a, **k):
        seen.update(k, text=messages[1]["content"])
        return engines.Answer(text='click "Seven (Button)"\nrm -rf /', engine="cloud", model="m")

    monkeypatch.setattr("app.api.jarvis.engines.answer", answer)
    user = make_user(client)
    with SessionLocal() as db:
        db.get(User, user["user"]["id"]).role = "admin"
        db.commit()
    body = {"request": "press seven", "window": "Calculator", "items": ["Seven (Button)"]}
    assert client.post("/api/jarvis/pilot/next", json=body).status_code == 401
    r = client.post("/api/jarvis/pilot/next", json=body, headers=user["headers"])
    assert r.status_code == 200 and r.json()["steps"] == [{"step": {"kind": "find", "name": "Seven", "act": "click"}}]
    assert "Seven (Button)" in seen["text"] and seen["hide_secrets"] is True


# ------------------------------------------------------------------ PC care
def test_app_use_is_off_first_keeps_a_month_and_only_names(monkeypatch, tmp_path):
    monkeypatch.setattr(pccare, "FILE", tmp_path / "use.json")
    assert pccare.usage() == {"on": False, "apps": [], "total": 0}
    pccare.add({"code": 60}, "2026-01-01")
    pccare.add({"code": 60, "chrome": 5})
    pccare.add({"chrome": 70})
    assert "2026-01-01" not in pccare.FILE.read_text()
    assert pccare.usage()["apps"] == [{"name": "Google Chrome", "seconds": 75}, {"name": "VS Code", "seconds": 60}]


def test_only_week_old_temporary_files_go_and_only_after_a_yes(monkeypatch, tmp_path):
    monkeypatch.setattr(pcrules, "FILE", tmp_path / "rules.json")
    t = tmp_path / "temp"
    (t / "a").mkdir(parents=True)
    old, new = t / "a" / "old.tmp", t / "new.tmp"
    for f in (old, new):
        f.write_text("x" * 100)
    monkeypatch.setattr(pccare, "_temp", lambda: t)
    now = time.time()
    monkeypatch.setattr(pccare, "OLD", 50)
    os.utime(new, (now + 100, now + 100))
    monkeypatch.setattr(pccare.time, "time", lambda: now + 60)
    out = pccare.clean(False)
    assert out["done"] is False and "Delete 1 temporary" in out["ask"] and old.exists()
    assert "Deleted 1" in pccare.clean(True)["say"] and not old.exists() and new.exists()
    pcrules.switch("cleanup", False)
    assert "switched off" in refused(pccare.clean, True)
