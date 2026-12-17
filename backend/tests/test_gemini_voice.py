"""Gemini speech: used when a Gemini key is connected; the neural voice takes over on any problem."""
import asyncio
import base64
import json

import httpx
import pytest

from app.jarvis import gemini_voice, voice


@pytest.fixture
def gemini(monkeypatch):
    monkeypatch.setattr(gemini_voice.settings, "llm_base_url", "https://generativelanguage.googleapis.com/v1beta/openai/")
    monkeypatch.setattr(gemini_voice.settings, "llm_api_key", "test-key")
    monkeypatch.setattr(gemini_voice, "_paused_until", {})
    voice._cache.clear()
    calls = []
    state = {"status": 200, "body": None}

    def handler(request):
        calls.append((str(request.url), json.loads(request.content), request.headers.get("x-goog-api-key")))
        if state["status"] != 200:
            return httpx.Response(state["status"], json=state["body"] or {})
        data = base64.b64encode(b"\x01\x00" * 100).decode()
        part = {"inlineData": {"mimeType": "audio/l16; rate=24000; channels=1", "data": data}}
        return httpx.Response(200, json={"candidates": [{"content": {"parts": [part]}}]})

    monkeypatch.setattr(gemini_voice, "TRANSPORT", httpx.MockTransport(handler))
    return calls, state


def test_gemini_speaks_and_is_cached(gemini):
    calls, _ = gemini
    audio = asyncio.run(voice.synthesize("Good **evening**, Sir.", "gemini"))
    assert audio[:4] == b"RIFF" and audio[8:12] == b"WAVE" and voice.media_type(audio) == "audio/wav"
    url, body, key = calls[0]
    assert "test-key" not in url and key == "test-key"  # the key travels in a header, never in the address
    assert body["contents"][0]["parts"][0]["text"].endswith(":\nGood evening, Sir.")
    assert body["generationConfig"]["speechConfig"]["voiceConfig"]["prebuiltVoiceConfig"]["voiceName"] == "Charon"
    assert asyncio.run(voice.synthesize("Good **evening**, Sir.", "gemini")) == audio and len(calls) == 1


def test_free_limit_falls_back_to_the_human_voice_and_pauses(gemini, monkeypatch):
    calls, state = gemini
    state.update(status=429, body={"error": {"message": "Quota exceeded: GenerateRequestsPerDay"}})
    spoken = []

    class FakeEdge:
        class Communicate:
            def __init__(self, text, name, **kw):
                spoken.append(name)

            async def stream(self):
                yield {"type": "audio", "data": b"mp3"}

    monkeypatch.setattr(voice, "edge_tts", FakeEdge)
    assert asyncio.run(voice.synthesize("Hello there.", "gemini")) == b"mp3"
    assert spoken == ["en-US-BrianMultilingualNeural"] and len(calls) == len(gemini_voice.MODELS)
    assert not gemini_voice.available()
    asyncio.run(voice.synthesize("Another sentence.", "gemini"))
    assert len(calls) == len(gemini_voice.MODELS)  # no more requests while the limit is used up


def test_no_request_without_a_gemini_key(gemini, monkeypatch):
    calls, _ = gemini
    monkeypatch.setattr(gemini_voice.settings, "llm_base_url", "https://api.openai.com/v1")
    assert asyncio.run(gemini_voice.synthesize("Hi", "Charon")) is None and not calls
