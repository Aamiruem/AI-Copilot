"""Lifelike speech from the connected Google Gemini key (the same key that answers questions).

Gemini reads English, Hindi and Hinglish with human pacing. It has its own free limit, so every problem (no key, limit
reached, slow answer) returns None and voice.py carries on with the neural voice; a limit also pauses further tries.
Privacy: the text being spoken is sent to Google, as the question already was.
"""
from __future__ import annotations

import base64
import json
import logging
import struct
import time

import httpx

from ..config import settings

log = logging.getLogger("copilot.voice")
BASE = "https://generativelanguage.googleapis.com/v1beta/models"
MODELS = ("gemini-3.8-flash-lite-tts", "gemini-3.8-flash-tts")  # fastest first: about 1 s to the first sound
TRANSPORT: httpx.AsyncBaseTransport | None = None  # tests plug in a fake network here
TIMEOUT = 12.0
_paused_until: dict[str, float] = {}


def _key() -> str:
    return settings.llm_api_key.strip() if "generativelanguage.googleapis.com" in settings.llm_base_url else ""


def _ready_models() -> list[str]:
    return [m for m in MODELS if _paused_until.get(m, 0) <= time.time()]


def available() -> bool:
    return bool(_key() and _ready_models())


def wav(pcm: bytes, rate: int) -> bytes:
    """16-bit mono PCM -> a WAV file the browser can decode."""
    return (b"RIFF" + struct.pack("<I", 36 + len(pcm)) + b"WAVEfmt " +
            struct.pack("<IHHIIHH", 16, 1, 1, rate, rate * 2, 2, 16) + b"data" + struct.pack("<I", len(pcm)) + pcm)


def _direction(rate: int) -> str:
    pace = "a little slowly" if rate <= -10 else "briskly" if rate >= 10 else "at a relaxed, natural pace"
    return (f"Read the text after the colon aloud, word for word, in a warm, calm and confident voice, {pace}, like a "
            "real person talking to someone they know well:\n")


async def synthesize(text: str, name: str, rate: int = 0) -> bytes | None:
    """WAV audio, or None when the neural voice should speak instead."""
    key = _key()
    if not key:
        return None
    body = {"contents": [{"parts": [{"text": _direction(rate) + text}]}],
            "generationConfig": {"responseModalities": ["AUDIO"], "speechConfig": {
                "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": name}}}}}
    for model in _ready_models():
        try:
            async with httpx.AsyncClient(timeout=TIMEOUT, transport=TRANSPORT) as client:
                r = await client.post(f"{BASE}/{model}:generateContent", headers={"x-goog-api-key": key}, json=body)
        except httpx.HTTPError as exc:
            log.info("Gemini voice %s: %s", model, type(exc).__name__)
            _paused_until[model] = time.time() + 30
            return None  # slow or unreachable: don't make the listener wait for a second attempt
        if r.status_code == 200:
            try:
                part = next(p["inlineData"] for p in r.json()["candidates"][0]["content"]["parts"] if "inlineData" in p)
                raw, mime = base64.b64decode(part["data"]), part.get("mimeType", "").lower()
            except (KeyError, IndexError, StopIteration, ValueError, json.JSONDecodeError):
                return None  # e.g. the safety filter returned no audio
            if raw[:4] == b"RIFF":
                return raw
            hz = next((int(x.split("=")[1]) for x in mime.replace(" ", "").split(";") if x.startswith("rate=")), 24000)
            return wav(raw, hz) if raw else None
        # the free daily limit resets once a day, the minute limit much sooner; a missing model won't come back soon
        pause = 3600 if r.status_code in (400, 403, 404) or "PerDay" in r.text else 60
        _paused_until[model] = time.time() + pause
        log.info("Gemini voice %s answered %s; pausing it for %s s", model, r.status_code, pause)
    return None
