"""Orders in everyday words: they reach the real skill, and a model answer can never pretend that it did something."""
import asyncio
import json

import pytest

from app.jarvis import engines, orders
from app.llm.providers import FallbackProvider, LLMError, LLMResult
from conftest import make_user
from test_jarvis import FakeLLM, fake_engines  # noqa: F401 - fixture

YOUTUBE = [{"type": "open_url", "url": "https://www.youtube.com"}]


def ask(client, u, text, **more):
    r = client.post("/api/jarvis/ask", headers=u["headers"], json={"text": text, **more})
    assert r.status_code == 200, r.text
    return r.json()


@pytest.mark.parametrize("said, short", [
    ("Please open the YouTube.", "open youtube"),
    ("Hey Jarvis, could you please open YouTube for me?", "open youtube"),
    ("youtube kholo", "open youtube"),
    ("YouTube open karo", "open youtube"),
    ("यूट्यूब खोलो", "open youtube"),
    ("open the gmail website", "open gmail"),
    ("गाना बजाओ", "play music"),
    ("mausam sunao", "weather"),
    ("can you set a timer for 5 minutes please", "set a timer for 5 minutes"),
    ("open youtube", "open youtube"),
    # not orders of this kind: left exactly as they are
    ("how do I open youtube", ""),
    ("can you explain gravity", ""),
    ("let's play a game", ""),
    ("start my day", ""),
])
def test_everyday_wording_becomes_the_short_order(said, short):
    assert orders.plain(said) == short


def test_polite_orders_open_the_site_without_any_ai(client, fake_engines):  # noqa: F811
    u = make_user(client)
    for said in ("Please open the YouTube.", "youtube kholo", "can you open youtube"):
        r = ask(client, u, said)
        assert r["actions"] == YOUTUBE and r["trace"]["engine"] == "builtin", said
    assert ask(client, u, "please open gmail")["actions"][0]["url"] == "https://mail.google.com"
    assert fake_engines["local"].calls == []


def test_a_program_on_the_pc_is_opened_by_the_page_that_can(client, fake_engines):  # noqa: F811
    u = make_user(client)
    r = ask(client, u, "please open obs studio", hands=True)
    assert r["actions"] == [{"type": "command", "text": "open obs studio"}] and fake_engines["local"].calls == []
    assert ask(client, u, "open obs studio")["intent"] == "chat"  # another page cannot, so the model answers honestly
    assert ask(client, u, "open a bank account", hands=True)["intent"] == "chat"


def test_the_model_hands_an_order_to_the_real_skill(client, fake_engines):  # noqa: F811
    u = make_user(client)
    llm = fake_engines["local"]
    llm.reply = "DO: open youtube"
    r = ask(client, u, "I feel like watching some videos, bring that site up")
    assert r["actions"] == YOUTUBE and r["reply"] == "Opening youtube." and r["intent"] == "open_url"
    assert r["brain"]["verified"] == "prepared"
    system = llm.calls[-1][0]["content"]
    assert "Never write that you are opening" in system and "volume up" not in system
    llm.reply = "DO: volume up"
    assert ask(client, u, "it is a bit quiet", hands=True)["actions"] == [{"type": "command", "text": "volume up"}]
    assert "volume up" in llm.calls[-1][0]["content"]
    assert ask(client, u, "it is a bit quiet")["actions"] == []  # this page has no hands


def test_a_known_site_may_come_as_an_address():
    assert orders.parse("DO: open https://www.netflix.com") == "open netflix"
    assert orders.parse("DO: open evil.com") == "open evil.com"  # refused later, unless the user said it
    assert orders.parse("Do it slowly.") == ""


def test_the_model_can_only_give_listed_orders(client, fake_engines):  # noqa: F811
    u = make_user(client)
    for reply in ("DO: delete all files", "DO: open evil.example.com", "DO: shut down the computer"):
        fake_engines["local"].reply = reply
        r = ask(client, u, "please sort this out", hands=True)
        assert r["actions"] == [] and "can't do that" in r["reply"], reply
    fake_engines["local"].reply = "DO: open example.com"
    assert ask(client, u, "bring up example.com on a page")["actions"] == [{"type": "open_url", "url": "https://example.com"}]


class Streaming(FakeLLM):
    async def stream(self, messages, tools, on_delta, on_reset=None):
        for part in self.reply:
            await on_delta(part)
        return LLMResult(content="".join(self.reply), usage={}, model=self.model)


@pytest.mark.parametrize("parts, shown", [
    (["D", "O", ": open you", "tube"], ""),
    (["Do", " it slowly."], "Do it slowly."),
    (["Hello", " there"], "Hello there"),
    (["D"], "D"),
])
def test_an_order_line_is_never_shown_or_spoken(client, monkeypatch, parts, shown):
    u = make_user(client)
    monkeypatch.setattr(engines, "local_provider", lambda model="": Streaming("ollama", "m", parts))
    monkeypatch.setattr(engines, "cloud_provider", lambda: None)
    r = client.post("/api/jarvis/ask/stream", headers=u["headers"], json={"text": "tell me what to do about it"})
    lines = [json.loads(x) for x in r.text.splitlines()]
    assert "".join(x["text"] for x in lines if x["type"] == "delta") == shown
    assert lines[-1]["type"] == "done" and (lines[-1]["result"]["actions"] == YOUTUBE) == (not shown)


class Model:
    """A streaming model that waits before its first word."""

    name, base_url, available, supports_streaming = "fake", "https://x.test", True, True

    def __init__(self, model, wait, words=("a", "b"), fail_at=None):
        self.model, self.wait, self.words, self.fail_at, self.asked, self.dropped = model, wait, words, fail_at, 0, False

    async def stream(self, messages, tools, on_delta, on_reset=None):
        self.asked += 1
        try:
            await asyncio.sleep(self.wait)
            for i, w in enumerate(self.words):
                if i == self.fail_at:
                    raise LLMError("dropped")
                await on_delta(w)
        except asyncio.CancelledError:
            self.dropped = True
            raise
        return LLMResult(content="".join(self.words), usage={}, model=self.model)


async def race(primary, fallback):
    out = []

    async def delta(text):
        out.append(text)

    async def reset():
        out.clear()

    res = await FallbackProvider(primary, fallback).race([], delta, reset, head_start=0.05)
    return res.model, "".join(out)


async def test_a_second_model_answers_only_when_the_first_is_slow():
    quick, spare = Model("main", 0), Model("spare", 0)
    assert await race(quick, spare) == ("main", "ab") and spare.asked == 0
    slow, spare = Model("main", 5), Model("spare", 0, ("x", "y"))
    assert await race(slow, spare) == ("spare", "xy") and slow.dropped
    slow, slower = Model("main", 0.1), Model("spare", 5)
    assert await race(slow, slower) == ("main", "ab") and slower.dropped


async def test_the_race_survives_a_model_that_fails():
    assert await race(Model("main", 0, fail_at=0), Model("spare", 0, ("x",))) == ("spare", "x")
    assert await race(Model("main", 0, fail_at=1), Model("spare", 0, ("x",))) == ("spare", "x")  # no half answer is left
    with pytest.raises(LLMError):
        await race(Model("main", 0, fail_at=0), Model("spare", 0, fail_at=0))
