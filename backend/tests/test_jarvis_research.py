"""Deep research: every search counts, one slow page never holds up the rest, code decides how well a point is backed,
reports are kept for their owner only, and the page hears about every step."""
import asyncio
import json
import time

import pytest
from app.jarvis import research
from conftest import make_user
from test_jarvis import FakeLLM, fake_engines  # noqa: F401

REPLY = """## ANSWER
Solar is **cheaper** [1][2]. Old plants differ [9].
## FINDINGS
- New solar costs less than new coal [1, 3].
- Batteries add to the price [1][2]
- Panels last 25 years [2].
- Everyone agrees.
## UNSURE
- Prices for 2030 are guesses [3].
## CONFIDENCE
High - many sources
## NEXT
- What about batteries?
## PICTURES
- Solar panel
"""
SITES = ["https://a.example.com/x", "https://blog.example.com/y", "https://other.org/z", "https://third.co.in/q"]


@pytest.fixture(autouse=True)
def _fresh():
    research._kept.clear()


def _web(monkeypatch, urls=SITES, slow=()):
    asked = []

    async def search(q, n=5):
        asked.append(q)
        return [{"title": f"Page {u}", "url": u, "snippet": "A preview."} for u in urls]

    async def page(url):
        if url in slow:
            await asyncio.sleep(30)
        return "Cookies\n" + "Solar power costs 2.5 rupees per unit in India, less than coal power does today. " * 6

    monkeypatch.setattr(research, "search_web", search)
    monkeypatch.setattr(research, "page", page)
    return asked


def _events(client, h, **body):
    r = client.post("/api/jarvis/research/stream", headers=h, json={"question": "is solar cheaper than coal", **body})
    assert r.status_code == 200, r.text
    return [json.loads(x) for x in r.text.splitlines() if x]


def test_a_point_is_backed_only_by_two_different_sites():
    src = [{"n": i + 1, "url": u, "read": True} for i, u in enumerate(SITES)]
    r = research.sort_out(REPLY, src)
    assert r["answer"] == "Solar is cheaper [1][2]. Old plants differ."  # [9] does not exist
    assert [x["text"] for x in r["backed"]] == ["New solar costs less than new coal [1][3]."]
    # [1] and [2] are two pages of the same site
    assert [x["cites"] for x in r["single"]] == [[1, 2], [2]]
    assert [x["text"] for x in r["unsure"]] == ["Everyone agrees.", "Prices for 2030 are guesses [3]."]
    assert (r["confidence"], r["next"], r["pictures"]) == ("high", ["What about batteries?"], ["Solar panel"])
    alone = research.sort_out(REPLY.replace("[1, 3]", "[1]"), src)
    assert alone["backed"] == [] and alone["confidence"] == "medium"
    closed = research.sort_out(REPLY, [{**x, "read": False} for x in src])
    assert closed["confidence"] == "medium" and "search previews" in closed["why"]
    assert research._owner("https://x.third.co.in/") == "third.co.in" and research._owner(SITES[1]) == "example.com"


def test_text_without_headings_is_still_an_answer():
    r = research.sort_out("Just words [1].", [{"n": 1, "url": SITES[0]}])
    assert r["answer"] == "Just words [1]." and r["backed"] == r["single"] == [] and r["confidence"] == ""


def test_only_the_parts_about_the_question_are_read():
    text = "\n".join(["Sign up for our newsletter and get news every single week"] * 30
                     + ["Solar panels in India cost 40 rupees per watt in the year 2026 on average"])
    assert "40 rupees" in research._passages(text, "cost of solar panels in India", 200)


def test_the_stream_shows_every_step_and_keeps_the_report(client, fake_engines, monkeypatch):  # noqa: F811
    asked = _web(monkeypatch)
    fake_engines["local"].reply = REPLY
    u, other = make_user(client), make_user(client)
    ev = _events(client, u["headers"])
    kinds = [e["type"] for e in ev]
    assert kinds[:2] == ["search", "sources"] and kinds.count("read") == 4 and kinds[-1] == "done"
    assert kinds.index("write") > kinds.index("read") and len(asked) == 2
    done = ev[-1]["result"]
    assert done["id"] and done["backed"] and all(s["read"] for s in done["sources"])
    rows = client.get("/api/jarvis/research/reports", headers=u["headers"]).json()
    assert [(r["id"], r["sources"]) for r in rows] == [(done["id"], 4)]
    one = f"/api/jarvis/research/reports/{done['id']}"
    assert client.get(one, headers=u["headers"]).json()["answer"] == done["answer"]
    assert client.get(one, headers=other["headers"]).status_code == 404
    assert client.delete(one, headers=other["headers"]).status_code == 404
    # a follow-up knows the first question, also in the search
    _events(client, u["headers"], question="and in winter?", report_id=done["id"], depth="quick")
    assert asked[-1] == "is solar cheaper than coal and in winter"
    assert "Earlier question: is solar cheaper than coal" in fake_engines["local"].calls[-1][1]["content"]
    assert client.post("/api/jarvis/research/stream", headers=other["headers"],
                       json={"question": "and?", "report_id": done["id"]}).status_code == 404
    assert client.delete(one, headers=u["headers"]).status_code == 200


def test_one_slow_page_does_not_hold_up_the_answer(client, fake_engines, monkeypatch):  # noqa: F811
    _web(monkeypatch, slow={SITES[2]})
    monkeypatch.setattr(research, "EXTRA", 0.2)
    fake_engines["local"].reply = REPLY
    t0 = time.perf_counter()
    done = _events(client, make_user(client)["headers"], depth="quick")[-1]["result"]
    assert time.perf_counter() - t0 < 3
    assert [s["read"] for s in done["sources"]] == [True, True, False, True]
    assert "[only the search preview]\nA preview." in fake_engines["local"].calls[-1][1]["content"]


def test_a_follow_up_reads_the_first_pages_again_when_the_search_refuses(client, fake_engines, monkeypatch):  # noqa: F811
    _web(monkeypatch)
    fake_engines["local"].reply = REPLY
    h = make_user(client)["headers"]
    first = _events(client, h)[-1]["result"]
    assert first["reused"] is False
    _web(monkeypatch, urls=[])
    ask = "What are the current capital costs for battery storage in India?"
    events = _events(client, h, question=ask, report_id=first["id"])
    done = events[-1]["result"]
    assert done["reused"] is True and done["engine"] != "none"
    assert [s["url"] for s in done["sources"]] == [s["url"] for s in first["sources"]]
    assert events[0]["queries"][0] == ask.rstrip("?")  # a full question is searched as it is


def test_the_same_search_is_not_sent_twice(client, fake_engines, monkeypatch):  # noqa: F811
    asked = _web(monkeypatch)
    fake_engines["local"].reply = REPLY
    h = make_user(client)["headers"]
    _events(client, h)
    _events(client, h)
    assert len(asked) == len(set(asked)) == 2


def test_nothing_found_is_said_and_not_kept(client, fake_engines, monkeypatch):  # noqa: F811
    _web(monkeypatch, urls=[])
    h = make_user(client)["headers"]
    done = _events(client, h)[-1]["result"]
    assert done["engine"] == "none" and "no results" in done["answer"] and done["sources"] == []
    assert client.get("/api/jarvis/research/reports", headers=h).json() == []
