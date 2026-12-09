"""WhatsApp voice notes: download the audio from the Cloud API and transcribe it with any OpenAI-compatible
speech-to-text endpoint (STT_API_URL + STT_API_KEY, e.g. Whisper). The audio itself is not stored, only the
transcript. Without credentials the note is kept, marked 'awaiting credentials', and routed to a person: the AI
never answers a message it could not read."""
from __future__ import annotations

import logging

import httpx

from ..config import settings
from . import whatsapp

log = logging.getLogger("copilot.crm.media")
MAX_AUDIO_BYTES = 16 * 1024 * 1024  # WhatsApp's own limit for audio
AUDIO_TYPES = {"audio/ogg", "audio/mpeg", "audio/mp4", "audio/aac", "audio/amr", "audio/wav", "audio/webm",
               "audio/x-wav", "audio/opus"}


def stt_configured() -> bool:
    return bool(settings.stt_api_url.startswith("https://") and settings.stt_api_key)


def stt_status() -> dict:
    missing = [name for name, ok in (("STT_API_URL (https)", settings.stt_api_url.startswith("https://")),
                                     ("STT_API_KEY", settings.stt_api_key)) if not ok]
    if not whatsapp.configured():
        missing.append("WHATSAPP_TOKEN (to download voice notes)")
    return {"configured": not missing, "missing": missing, "model": settings.stt_model,
            "detail": ("Voice notes are transcribed automatically." if not missing else
                       "Awaiting credentials: voice notes are stored and sent to a person, not answered by the AI, "
                       "until " + ", ".join(missing) + " " + ("is" if len(missing) == 1 else "are") + " set.")}


class MediaError(Exception):
    pass


async def download(media_id: str) -> tuple[bytes, str]:
    headers = {"Authorization": f"Bearer {settings.whatsapp_token}"}
    base = f"{whatsapp.GRAPH_API}/{settings.whatsapp_api_version}/{media_id}"
    try:
        async with httpx.AsyncClient(timeout=30) as client:
            meta = await client.get(base, headers=headers)
            if meta.status_code >= 400:
                raise MediaError(f"WhatsApp media lookup failed ({meta.status_code}).")
            info = meta.json()
            size = int(info.get("file_size") or 0)
            if size > MAX_AUDIO_BYTES:
                raise MediaError("Voice note is larger than 16 MB.")
            url = str(info.get("url") or "")
            if not url.startswith("https://"):
                raise MediaError("WhatsApp returned no download URL.")
            res = await client.get(url, headers=headers)
            if res.status_code >= 400:
                raise MediaError(f"Voice note download failed ({res.status_code}).")
    except httpx.HTTPError as exc:
        raise MediaError(f"WhatsApp media unreachable: {type(exc).__name__}") from exc
    if len(res.content) > MAX_AUDIO_BYTES:
        raise MediaError("Voice note is larger than 16 MB.")
    return res.content, (info.get("mime_type") or res.headers.get("content-type", "")).split(";")[0].strip()


async def transcribe(audio: bytes, mime: str) -> str:
    ext = {"audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/wav": "wav", "audio/x-wav": "wav",
           "audio/webm": "webm", "audio/aac": "aac", "audio/amr": "amr"}.get(mime, "ogg")
    url = settings.stt_api_url.rstrip("/") + "/audio/transcriptions"
    try:
        async with httpx.AsyncClient(timeout=60) as client:
            res = await client.post(url, headers={"Authorization": f"Bearer {settings.stt_api_key}"},
                                    data={"model": settings.stt_model},
                                    files={"file": (f"voice.{ext}", audio, mime or "audio/ogg")})
    except httpx.HTTPError as exc:
        raise MediaError(f"Speech-to-text unreachable: {type(exc).__name__}") from exc
    if res.status_code >= 400:
        raise MediaError(f"Speech-to-text failed ({res.status_code}).")
    try:
        text = str(res.json().get("text") or "").strip()
    except ValueError as exc:
        raise MediaError("Speech-to-text returned an unreadable answer.") from exc
    if not text:
        raise MediaError("No speech was recognised in the voice note.")
    return text[:8000]


async def voice_text(kind: str, media: dict, channel: str = "whatsapp") -> tuple[str, dict]:
    """(transcript or '', media with an 'stt' status line). Never raises."""
    media = dict(media or {})
    if kind != "audio":
        return "", media
    if channel != "whatsapp" or not media.get("id"):
        media["stt"] = "No audio file attached (sandbox), so there is nothing to transcribe."
        return "", media
    status = stt_status()
    if not status["configured"]:
        media["stt"] = "Awaiting credentials: " + ", ".join(status["missing"]) + ". A person should listen to it."
        return "", media
    if media.get("mime_type") and media["mime_type"].split(";")[0].strip() not in AUDIO_TYPES:
        media["stt"] = f"Unsupported audio type {media['mime_type']}."
        return "", media
    try:
        audio, mime = await download(media["id"])
        text = await transcribe(audio, mime or media.get("mime_type", ""))
    except MediaError as exc:
        log.warning("Voice note not transcribed: %s", exc)
        media["stt"] = f"Not transcribed: {exc} A person should listen to it."
        return "", media
    media["stt"] = "transcribed"
    media["transcribed"] = True
    return text, media
