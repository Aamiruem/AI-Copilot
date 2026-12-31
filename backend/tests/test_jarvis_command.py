"""JARVIS command center: panels, privacy modes, model prefixes, slash commands and the read-only file finders."""
import asyncio
import json
from datetime import UTC, datetime, timedelta

import pytest

from app.jarvis import computer, deck, engines, shortcuts, vision
from app.models import Approval, Task
from app.security.secret_text import MASK, redact
from conftest import make_user
from test_jarvis import FakeLLM, ask


@pytest.fixture()
def models(monkeypatch):
    state = {"local": FakeLLM("ollama", "llama3.2", "local answer"), "cloud": FakeLLM("openai", "gemini-2.5-flash", "cloud answer")}
    monkeypatch.setattr(engines, "local_provider", lambda model="": state["local"])
    monkeypatch.setattr(engines, "cloud_provider", lambda model="": state["cloud"])
    return state


def policy(client, u, value):
    r = client.put("/api/jarvis/settings", headers=u["headers"], json={"policy": value})
    assert r.status_code == 200 and r.json()["policy"] == value


def test_redact_removes_known_secrets_and_keeps_the_rest():
    text, n = redact("my password is hunter22 and the key sk-abcdefghijklmnop1234 on card 4111 1111 1111 1111, order 1234567890123")
    assert n == 3 and "hunter22" not in text and "sk-abc" not in text and "4111" not in text
    assert text.startswith(f"my password is {MASK}") and "order 1234567890123" in text
    pem = "-----BEGIN PRIVATE KEY-----\nMIIabc\n-----END PRIVATE KEY-----"
    assert redact(f"look: {pem} ok") == (f"look: {MASK} ok", 1)
    assert redact("what is a good password manager?") == ("what is a good password manager?", 0)


def test_redacted_mode_cleans_cloud_calls_only(client, models):
    u = make_user(client)
    policy(client, u, "redacted")
    r = ask(client, u, "explain why my api key: abc12345xyz fails at login")
    assert r["reply"] == "cloud answer" and "removed" in r["trace"]["routed_by"]
    assert "abc12345xyz" not in json.dumps(models["cloud"].calls)
    models["cloud"].fail = True
    assert ask(client, u, "explain why my api key: abc12345xyz fails at login")["reply"] == "local answer"
    assert "abc12345xyz" in json.dumps(models["local"].calls)  # it never left the computer


def test_local_only_mode_never_calls_the_cloud(client, models):
    u = make_user(client)
    policy(client, u, "local_only")
    r = ask(client, u, "gemini: explain tides")
    assert r["intent"] == "engine_blocked" and "This computer only" in r["reply"]
    assert ask(client, u, "explain tides please")["reply"] == "local answer"
    models["local"] = None
    assert ask(client, u, "explain tides again")["trace"]["engine"] == "none"
    assert models["cloud"].calls == []


def test_local_only_mode_keeps_pictures_here(monkeypatch):
    monkeypatch.setattr(vision, "local_vision_model", lambda: "")
    monkeypatch.setattr(vision, "_cloud", lambda: object())
    monkeypatch.setattr(vision, "decode_image", lambda _: (b"x", "image/png"))
    with pytest.raises(vision.VisionError, match="This computer only"):
        asyncio.run(vision.describe("x", local_only=True))


def test_prefix_sends_one_request_to_one_model(client, models):
    u = make_user(client)
    assert ask(client, u, "local: explain tides")["reply"] == "local answer" and not models["cloud"].calls
    r = ask(client, u, "gemini: open youtube and explain tides")  # sent whole: not run as commands
    assert r["reply"] == "cloud answer" and r["actions"] == [] and "Gemini" in r["trace"]["routed_by"]
    assert models["cloud"].calls[0][-1]["content"] == "open youtube and explain tides"
    r = ask(client, u, "groq: explain tides")
    assert r["intent"] == "engine_missing" and "Connected now: Gemini" in r["reply"]
    policy(client, u, "redacted")
    ask(client, u, "gemini: is my password: hunter22 strong")
    assert "hunter22" not in json.dumps(models["cloud"].calls)


def test_every_slash_command_runs_a_real_skill(client):
    assert shortcuts.slash("open / close") is None and shortcuts.slash("/etc/hosts") is None
    u = make_user(client)
    assert "/weather" in ask(client, u, "/help")["reply"]
    assert "don't know /dance" in ask(client, u, "/dance")["reply"]
    assert "for example" in ask(client, u, "/timer")["reply"]
    assert ask(client, u, "/timer 5 minutes")["actions"][0]["seconds"] == 300
    assert ask(client, u, "/reminder call Sam in 10 minutes")["intent"] == "remind"
    assert ask(client, u, "/find invoice")["actions"] == [{"type": "search_files", "q": "invoice"}]
    assert ask(client, u, "/organize")["intent"] == "organize"
    assert ask(client, u, "/slides solar energy")["actions"][0]["type"] == "presentation"
    assert ask(client, u, "/largest documents")["actions"] == [{"type": "largest_files", "folder": "documents"}]
    assert ask(client, u, "/duplicates")["actions"] == [{"type": "duplicates_files", "folder": "downloads"}]
    assert "call sam" in ask(client, u, "check my tasks")["reply"]
    assert ask(client, make_user(client), "What are my tasks?")["reply"] == "You have no open tasks."
    for cmd in ("/tasks", "/status", "/brief", "/remember I like tea"):
        assert ask(client, u, cmd)["trace"]["engine"] == "builtin", cmd


@pytest.mark.parametrize(("said", "kind", "folder"), [
    ("find duplicate photos in my Pictures folder", "duplicates_files", "pictures"),
    ("find duplicate photos", "duplicates_files", "pictures"),
    ("what are the largest files in my Downloads folder?", "largest_files", "downloads"),
    ("show me the biggest files on my desktop", "largest_files", "desktop"),
])
def test_file_questions(client, said, kind, folder):
    assert ask(client, make_user(client), said)["actions"] == [{"type": kind, "folder": folder}]


def test_largest_and_duplicates_only_read(tmp_path, monkeypatch):
    monkeypatch.setattr(computer, "_read_root", lambda key: tmp_path)
    big = b"a" * 200_000
    (tmp_path / "sub").mkdir()
    (tmp_path / "one.bin").write_bytes(big)
    (tmp_path / "sub" / "two.bin").write_bytes(big)
    (tmp_path / "near.bin").write_bytes(big[:-1] + b"b")  # same size, differs in the last byte
    (tmp_path / "s1.txt").write_text("hi")
    (tmp_path / "s2.txt").write_text("hi")
    (tmp_path / "empty1").touch()
    (tmp_path / "empty2").touch()
    before = sorted(p.name for p in tmp_path.rglob("*"))
    top = computer.largest("downloads", limit=3)
    assert [i["size"] for i in top["items"]] == [200_000] * 3 and top["scanned"] == 7
    d = computer.duplicates("downloads")
    names = [{n.replace("\\", "/") for n in g["files"]} for g in d["items"]]
    assert names == [{"one.bin", "sub/two.bin"}, {"s1.txt", "s2.txt"}]
    assert d["wasted"] == 200_002 and not d["truncated"]
    assert sorted(p.name for p in tmp_path.rglob("*")) == before


def test_undo_history_is_per_user(tmp_path, monkeypatch):
    monkeypatch.setattr(computer, "UNDO_DIR", tmp_path)
    for i, (who, moves) in enumerate([("me", [1, 2]), ("other", [1]), ("me", [])]):
        (tmp_path / f"r{i}.json").write_text(json.dumps({"user_id": who, "moves": moves, "at": str(i)}))
    (tmp_path / "bad.json").write_text("{")
    assert computer.undo_history("me")["items"] == [{"id": "r0", "moved": 2, "at": "0"}]


def test_command_panels_show_only_this_users_real_data(client, db):
    u, other = make_user(client), make_user(client)
    empty = client.get("/api/jarvis/command", headers=u["headers"]).json()
    assert empty["schedule"] == [] and empty["next"] is None and empty["waiting"] == []
    assert {"web_search", "email", "mcp", "mailbox"} <= {s["id"] for s in empty["services"]}
    uid = u["user"]["id"]
    db.add(Task(user_id=uid, title="Finish the report", priority="high", due=(datetime.now(UTC) - timedelta(days=2)).isoformat()))
    db.add(Approval(user_id=uid, tool="send_email", agent="mail", arguments='{"to": "sam@example.com"}'))
    db.commit()
    got = client.get("/api/jarvis/command", headers=u["headers"]).json()
    assert got["next"]["title"] == "Finish the report" and "overdue" in got["next"]["why"]
    assert got["waiting"][0]["tool"] == "send_email" and got["waiting"][0]["arguments"]["to"] == "sam@example.com"
    assert client.get("/api/jarvis/command", headers=other["headers"]).json()["waiting"] == []


def test_weather_panel(client, monkeypatch):
    from app.tools import ToolError, weather

    u = make_user(client)
    assert client.get("/api/jarvis/weather", headers=u["headers"]).json()["ok"] is False

    async def fake(ctx, place):
        return ("Weather for Delhi, Delhi, India (local time 2026-12-31T13:30):\n"
                "Now: 17.6°C (feels like 16.9°C), partly cloudy, humidity 60%, wind 5 km/h.")

    async def down(ctx, place):
        raise ToolError("Weather service unreachable.")

    monkeypatch.setattr(weather, "get_weather", fake)
    w = asyncio.run(deck.weather("Delhi"))
    assert (w["ok"], w["place"], w["temp"], w["sky"]) == (True, "Delhi", 18, "partly cloudy")
    monkeypatch.setattr(weather, "get_weather", down)
    assert asyncio.run(deck.weather("Delhi"))["reason"] == "Weather service unreachable."
