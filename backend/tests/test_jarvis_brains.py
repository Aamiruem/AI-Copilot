"""Extra AI brains (Claude, ChatGPT, a gateway), comparing their answers, and looking an object up from the camera."""
import base64
import json

import httpx
import pytest

from app.db import SessionLocal
from app.jarvis import council, engines, shortcuts, vision
from app.llm import providers
from app.models import AuditEvent, SystemState, User
from app.services import ai_brains
from app.services.control import breaker
from app.tools import ToolError, web
from conftest import make_user
from test_jarvis import FakeLLM, ask

KEY = "sk-test-not-real-000000WXYZ"
URL = "/api/admin/ai-brains"
IMAGE = "data:image/jpeg;base64," + base64.b64encode(b"\xff\xd8\xff fake").decode()


@pytest.fixture()
def net(monkeypatch):
    """Fake AI services. `state["reply"](host, body)` may return (status, json)."""
    state = {"calls": [], "models": ["gpt-4o", "gpt-5.1", "gpt-5.2-mini", "gpt-5", "whisper-1"], "reply": None}

    def handler(request: httpx.Request):
        host, body = request.url.host, json.loads(request.content or b"{}")
        state["calls"].append((host, request.url.path, dict(request.headers), body))
        if request.url.path.endswith("/models"):
            if "cantrustai" in host:
                return httpx.Response(404, json={"error": "Not found"})
            ids = ["claude-opus-5-6", "claude-haiku-5-5"] if "anthropic" in host else state["models"]
            return httpx.Response(200, json={"data": [{"id": i} for i in ids]})
        if state["reply"] and (r := state["reply"](host, body)):
            return httpx.Response(r[0], json=r[1])
        if "anthropic" in host:
            return httpx.Response(200, json={"content": [{"type": "thinking", "thinking": ""}, {"type": "text", "text": "claude says"}],
                                             "stop_reason": "end_turn", "usage": {"input_tokens": 3, "output_tokens": 2}})
        return httpx.Response(200, json={"choices": [{"message": {"content": f"{host} says"}}]})

    monkeypatch.setattr(providers, "TRANSPORT", httpx.MockTransport(handler))
    monkeypatch.setattr(ai_brains, "check_url", lambda url: url)
    monkeypatch.setattr(engines, "cloud_provider", lambda model="": None)
    monkeypatch.setattr(engines, "local_provider", lambda model="": None)
    yield state
    for label in ("Anthropic API", "ChatGPT [gpt-5.1]", "AI gateway [anthropic/claude-haiku-5.5]"):
        breaker(f"LLM: {label}").reset()


@pytest.fixture()
def admin(client):
    u = make_user(client)
    with SessionLocal() as db:
        db.get(User, u["user"]["id"]).role = "admin"
        db.commit()
    yield u
    with SessionLocal() as db:
        for kind in ai_brains.KINDS:
            ai_brains.disconnect(db, kind, "test")


def save(client, u, kind, **body):
    return client.put(f"{URL}/{kind}", headers=u["headers"], json={"key": KEY, **body})


def by_id(out):
    return {b["id"]: b for b in out["brains"]}


def test_claude_is_checked_saved_encrypted_and_survives_a_restart(client, admin, net):
    r = save(client, admin, "claude")
    assert r.status_code == 200, r.text
    b = by_id(r.json())["claude"]
    assert b["connected"] and b["model"] == "claude-opus-5-6" and b["key_hint"] == "WXYZ"
    host, path, headers, body = net["calls"][-1]
    assert (host, path, headers["x-api-key"]) == ("api.anthropic.com", "/v1/messages", KEY)
    # current Claude models refuse sampling settings, and their thinking counts towards the limit
    assert "temperature" not in body and body["max_tokens"] == ai_brains.MAX_TOKENS and body["output_config"] == {"effort": "low"}
    assert KEY not in r.text + client.get(URL, headers=admin["headers"]).text
    with SessionLocal() as db:
        assert KEY not in db.get(SystemState, ai_brains.STATE_KEY).value
        assert all(KEY not in e.detail for e in db.query(AuditEvent).filter(AuditEvent.event.like("admin.ai_%")))
        ai_brains._live.clear()
        ai_brains.load(db)
    assert ai_brains.live()["claude"].api_key == KEY


def test_chatgpt_uses_the_newest_model_and_its_own_parameters(client, admin, net):
    assert by_id(save(client, admin, "openai").json())["openai"]["model"] == "gpt-5.1"
    body = net["calls"][-1][3]
    assert "temperature" not in body and "max_tokens" not in body and body["max_completion_tokens"] == ai_brains.MAX_TOKENS


def test_gateway_without_a_model_list_and_changing_only_the_model(client, admin, net):
    b = by_id(save(client, admin, "gateway").json())["gateway"]
    assert b["connected"] and b["model"] == "anthropic/claude-haiku-5.5" and b["base_url"] == "https://api.cantrustai.xyz/v1"
    assert net["calls"][-1][3]["max_tokens"] == ai_brains.MAX_TOKENS
    out = save(client, admin, "gateway", key="", model="other/model")
    assert by_id(out.json())["gateway"]["model"] == "other/model"
    # the saved key must never be sent to a different address
    n = len(net["calls"])
    r = save(client, admin, "gateway", key="", base_url="https://elsewhere.example/v1")
    assert r.status_code == 400 and len(net["calls"]) == n
    assert save(client, admin, "gateway", base_url="http://plain.example/v1").status_code == 400


def test_gateway_address_must_be_public(client, admin, net, monkeypatch):
    monkeypatch.setattr(ai_brains, "check_url", web.check_url)
    r = save(client, admin, "gateway", base_url="https://127.0.0.1/v1")
    assert r.status_code == 400 and "private" in r.json()["detail"] and net["calls"] == []


@pytest.mark.parametrize("status,words", [(401, "did not accept"), (402, "no credit"), (404, "does not offer")])
def test_a_failing_key_changes_nothing(client, admin, net, status, words):
    net["reply"] = lambda host, body: (status, {"error": {"message": "no"}})
    r = save(client, admin, "gateway")
    assert r.status_code == 400 and words in r.json()["detail"] and KEY not in r.text
    assert not by_id(client.get(URL, headers=admin["headers"]).json())["gateway"]["connected"]


def test_only_administrators(client, net):
    u = make_user(client)
    assert client.get(URL, headers=u["headers"]).status_code == 403
    assert save(client, u, "claude").status_code == 403 and net["calls"] == []


def test_main_brain_answers_first_and_the_platform_model_steps_in(client, admin, net, monkeypatch):
    save(client, admin, "claude")
    platform = FakeLLM("openai", "gemini-2.5-flash", "gemini answer")
    monkeypatch.setattr(engines, "cloud_provider", lambda model="": platform)
    assert client.put(URL, headers=admin["headers"], json={"main": "openai"}).status_code == 400  # not connected
    assert ask(client, admin, "explain tides")["reply"] == "gemini answer"
    assert client.put(URL, headers=admin["headers"], json={"main": "claude"}).json()["main"] == "claude"
    r = ask(client, admin, "explain tides again")
    assert r["reply"] == "claude says" and "main brain" in r["trace"]["routed_by"]
    net["reply"] = lambda host, body: (200, {"content": [], "stop_reason": "refusal"})
    assert ask(client, admin, "explain the moon")["reply"] == "gemini answer"


def test_a_gateway_is_never_used_unasked_next_to_another_model(client, admin, net, monkeypatch):
    save(client, admin, "gateway")
    broken = FakeLLM("openai", "gemini-2.5-flash", "x")
    broken.fail = True
    monkeypatch.setattr(engines, "cloud_provider", lambda model="": broken)
    n = len(net["calls"])
    assert ask(client, admin, "explain tides")["trace"]["engine"] == "none" and len(net["calls"]) == n
    assert ask(client, admin, "gateway: explain tides")["reply"] == "api.cantrustai.xyz says"


def test_spoken_and_typed_choice_of_the_brain():
    assert shortcuts.prefix("ask Claude to write a poem") == ("claude", "write a poem")
    assert shortcuts.prefix("Ask Chat GPT, why is the sky blue") == ("openai", "why is the sky blue")
    assert shortcuts.prefix("chatgpt: hello") == ("openai", "hello")
    assert shortcuts.prefix("ask Sam to call me") == ("", "ask Sam to call me")
    assert council.question("double check: is this safe?") == "is this safe?"
    assert council.question("ask both brains why the sky is blue") == "why the sky is blue"
    assert council.question("check my tasks") == "" and council.question("second opinion on my plan") == "my plan"


def test_double_check_compares_every_connected_brain(client, admin, net):
    save(client, admin, "claude")
    one = ask(client, admin, "double check: is 7 prime?")
    assert one["reply"].startswith("claude says") and "only one AI is connected" in one["reply"]
    save(client, admin, "openai")
    n = len(net["calls"])
    r = ask(client, admin, "double check: is 7 prime?")
    assert r["reply"].startswith("I asked Claude and ChatGPT.") and "compared" in r["trace"]["routed_by"]
    assert len(net["calls"]) - n == 3  # both, then the comparison
    assert "api.openai.com says" in json.dumps(net["calls"][-1][3]) and "claude says" in json.dumps(net["calls"][-1][3])
    client.put("/api/jarvis/settings", headers=admin["headers"], json={"policy": "local_only"})
    n = len(net["calls"])
    assert ask(client, admin, "double check: is 7 prime?")["trace"]["engine"] == "none" and len(net["calls"]) == n


@pytest.fixture()
def eyes(monkeypatch):
    state = {"seen": "OBJECT: Philips kettle HD9350\nSEARCH: Philips HD9350 kettle not heating fix", "queries": []}

    async def describe(image, question="", context="", local_only=False):
        return {"text": state["seen"], "engine": "cloud", "model": "m", "latency_ms": 5}

    async def search(query, n=5):
        state["queries"].append(query)
        if state.get("down"):
            raise ToolError("down")
        return [{"title": "Fix", "url": "https://example.com/fix", "snippet": "Descale it"},
                {"title": "Bad", "url": "javascript:alert(1)", "snippet": ""}]

    monkeypatch.setattr(vision, "describe", describe)
    monkeypatch.setattr(web, "search_web", search)
    state["llm"] = FakeLLM("openai", "gemini-2.5-flash", "Descale it [1].")
    monkeypatch.setattr(engines, "cloud_provider", lambda model="": state["llm"])
    monkeypatch.setattr(engines, "local_provider", lambda model="": None)
    return state


def lookup(client, u):
    r = client.post("/api/jarvis/vision/lookup", headers=u["headers"], json={"image": IMAGE, "question": "how do I fix this"})
    assert r.status_code == 200, r.text
    return r.json()


def test_look_up_names_the_object_searches_and_answers(client, eyes):
    u = make_user(client)
    out = lookup(client, u)
    assert out["object"] == "Philips kettle HD9350" and out["text"] == "Descale it [1]."
    assert eyes["queries"] == ["Philips HD9350 kettle not heating fix"]
    assert [s["url"] for s in out["sources"]] == ["https://example.com/fix"]
    eyes["down"], eyes["llm"].fail = True, True
    assert "Philips kettle" in lookup(client, u)["text"]


def test_look_up_does_not_guess(client, eyes):
    eyes["seen"] = "OBJECT: unclear\nSEARCH: unclear"
    out = lookup(client, make_user(client))
    assert "can't make out" in out["text"] and eyes["queries"] == []
