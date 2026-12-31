"""JARVIS EYES: the inspection answer, the reference pictures and the place search."""

import base64
import json

import pytest

from app.jarvis import engines, inspector, vision
from app.travel.connectors import TravelApiError
from tests.conftest import make_user

IMAGE = "data:image/jpeg;base64," + base64.b64encode(b"\xff\xd8\xff\xe0fake").decode()
GOOD = {
    "name": "Rose leaf", "subject": "plant", "state": "good", "summary": "A rose leaf with white patches.",
    "facts": ["Roses like sun."], "tips": ["Water the soil, not the leaves."], "example": "A gardener cut the leaves.",
    "problems": [{"title": "Powdery mildew", "sign": "white dust", "sure": "certain", "steps": ["Cut it off", "", 5]}, {"x": 1}, "no"],
    "expert": "", "closer": "", "wiki": ["Rose", "Powdery mildew"],
}


def test_read_cleans_what_the_model_wrote():
    out = inspector.read("Here you go:\n```json\n" + json.dumps(GOOD) + "\n```")
    assert out["name"] == "Rose leaf" and out["wiki"] == ["Rose", "Powdery mildew"]
    assert out["problems"] == [{"title": "Powdery mildew", "sign": "white dust", "sure": "low", "steps": ["Cut it off", "5"]}]
    assert out["state"] == "attention"  # a listed problem is never "good"


@pytest.mark.parametrize("text", ["It is a kettle and it looks fine.", '{"name": "cut off', "[1, 2]", '{"problems": "none"}'])
def test_read_survives_anything(text):
    out = inspector.read(text)
    assert out["problems"] == [] and out["state"] == "unclear" and '{"' not in out["summary"]


def test_read_repairs_small_mistakes():
    whole = json.dumps(GOOD)
    cut = whole[:whole.index('"expert"') - 20]  # the reply stopped in the middle of the example
    out = inspector.read("```json\n" + cut)
    assert out["name"] == "Rose leaf" and out["problems"][0]["title"] == "Powdery mildew"
    assert inspector.read('{"name": "Cup", "facts": ["Round",],}')["facts"] == ["Round"]


def test_a_broken_answer_is_asked_for_once_more(client, monkeypatch):
    replies = ['{"name": oops', json.dumps(GOOD)]

    async def describe(*a, **kw):
        return {"text": replies.pop(0), "engine": "cloud", "model": "m", "latency_ms": 1}

    monkeypatch.setattr(vision, "describe", describe)
    r = client.post("/api/jarvis/vision/inspect", headers=make_user(client)["headers"], json={"image": IMAGE})
    assert r.json()["name"] == "Rose leaf" and replies == []


@pytest.fixture
def seen(monkeypatch):
    calls = []

    async def describe(image, question="", context="", local_only=False, system="", limit=0):
        calls.append({"question": question, "local_only": local_only, "system": system})
        return {"text": json.dumps(GOOD), "engine": "cloud", "model": "m", "latency_ms": 1}

    monkeypatch.setattr(vision, "describe", describe)
    return calls


def test_inspect_endpoint(client, seen):
    u = make_user(client)
    r = client.post("/api/jarvis/vision/inspect", headers=u["headers"], json={"image": IMAGE, "source": "video", "question": "ok?"})
    assert r.status_code == 200, r.text
    assert r.json()["problems"][0]["title"] == "Powdery mildew"
    assert "sheet of moments" in seen[0]["question"] and "not a diagnosis" in seen[0]["system"]
    assert client.post("/api/jarvis/vision/inspect", json={"image": IMAGE}).status_code == 401


def test_inspect_respects_this_computer_only(client, seen):
    u = make_user(client)
    client.put("/api/jarvis/settings", headers=u["headers"], json={"policy": "local_only"})
    out = client.post("/api/jarvis/vision/inspect", headers=u["headers"], json={"image": IMAGE}).json()
    assert seen[0]["local_only"] is True and out["wiki"] == []
    r = client.post("/api/jarvis/vision/references", headers=u["headers"], json={"query": "rose"}).json()
    assert r["sources"] == [] and "This computer only" in r["note"]


def test_inspect_from_sounds_only(client, monkeypatch):
    async def answer(messages, policy, **kw):
        assert "Squeal" in messages[1]["content"] and "no picture" in messages[1]["content"]
        return engines.Answer(json.dumps({**GOOD, "subject": "sound"}), "cloud", "m")

    monkeypatch.setattr(engines, "answer", answer)
    u = make_user(client)
    body = {"source": "sound", "context": "Squeal 60%"}
    assert client.post("/api/jarvis/vision/inspect", headers=u["headers"], json=body).json()["subject"] == "sound"
    assert client.post("/api/jarvis/vision/inspect", headers=u["headers"], json={"source": "sound"}).status_code == 503


def test_place(client, monkeypatch):
    async def geocode(q):
        if q == "nowhere":
            raise TravelApiError("No place", "not_found")
        return {"name": "Agra", "lat": 27.2, "lon": 78.0, "country": "India", "country_code": "IN"}

    monkeypatch.setattr("app.api.jarvis.geocode", geocode)
    u = make_user(client)
    assert client.get("/api/jarvis/vision/place?q=agra", headers=u["headers"]).json()["lat"] == 27.2
    assert client.get("/api/jarvis/vision/place?q=nowhere", headers=u["headers"]).status_code == 404


def test_new_vision_settings_are_saved(client):
    u = make_user(client)
    s = client.get("/api/jarvis/settings", headers=u["headers"]).json()["vision"]
    assert s["quality"] == "best" and s["watch_sounds"] is False
    s.update(quality="custom", resolution="3840x2160", watch="high")
    r = client.put("/api/jarvis/settings", headers=u["headers"], json={"vision": s})
    assert r.status_code == 200, r.text
    assert r.json()["vision"]["resolution"] == "3840x2160" and r.json()["vision"]["watch"] == "high"
