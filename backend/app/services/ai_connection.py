"""Connect the language model from inside the app, without editing server files.

An administrator pastes a Google Gemini key (free at https://aistudio.google.com/apikey) on the AI Models page. The
key is tried against Gemini first; a working key is stored encrypted (security/secrets.py) and used at once, with no
restart. A key saved here wins over the server's environment; disconnecting returns to the environment's values.
The key is never sent back to the browser, logged or written to the audit trail.
"""
from __future__ import annotations

import asyncio
import logging

import httpx
from sqlalchemy.orm import Session

from ..config import GEMINI_BASE_URL, settings
from ..llm import get_provider, providers
from ..models import SystemState, dumps, iso, loads, now_utc
from ..security.secrets import SecretsError, decrypt_map, encrypt_map
from . import control

log = logging.getLogger("copilot.ai")
STATE_KEY = "ai_connection"
# Tried in this order. Google closes older models to new keys, so the first ones that answer are used. Not
# "gemini-flash-latest": it took over a minute per answer.
CANDIDATES = ("gemini-2.5-flash", "gemini-3.5-flash-lite", "gemini-flash-lite-latest")
EMBEDDING_MODEL = "gemini-embedding-001"
FIELDS = ("llm_provider", "llm_base_url", "llm_api_key", "llm_model", "llm_model_choices", "llm_fallback_provider",
          "llm_fallback_base_url", "llm_fallback_api_key", "llm_fallback_model", "embedding_model",
          "embedding_base_url", "embedding_api_key")
_environment: dict[str, str] = {}  # the server's own values, kept while a key saved in the app is in use


class ConnectionFailed(Exception):
    """The key could not be used; the message is safe to show to the administrator."""


async def _try(client: httpx.AsyncClient, key: str, model: str) -> int:
    """HTTP status of one tiny request (0 = Google could not be reached)."""
    try:
        resp = await client.post(
            f"{GEMINI_BASE_URL}chat/completions", headers={"Authorization": f"Bearer {key}"},
            json={"model": model, "messages": [{"role": "user", "content": "Reply with: ok"}], "max_tokens": 16})
    except httpx.HTTPError:
        return 0
    if resp.status_code == 400 and "api key" in resp.text.lower():
        return 401  # Gemini reports a wrong key as 400
    return resp.status_code


async def check_key(key: str) -> tuple[list[str], bool]:
    """(models this key can use, best first; whether its free limit is used up right now)."""
    async with httpx.AsyncClient(timeout=30, transport=providers.TRANSPORT) as client:
        statuses = await asyncio.gather(*(_try(client, key, m) for m in CANDIDATES))
    ready = [m for m, s in zip(CANDIDATES, statuses, strict=True) if s == 200]
    # 429 / 5xx: the model exists for this key but is busy or over its limit for the moment
    busy = [m for m, s in zip(CANDIDATES, statuses, strict=True) if s == 429 or s >= 500]
    if ready:
        return ready if len(ready) > 1 else ready + busy, False  # the last one becomes the fallback
    if any(s in (401, 403) for s in statuses):
        raise ConnectionFailed("Google did not accept this key. Copy the whole key from Google AI Studio, "
                               "or create a new one there, and paste it again.")
    if 429 in statuses:
        return busy, True
    if busy or all(s == 0 for s in statuses):
        raise ConnectionFailed("Google Gemini did not answer just now. Nothing was changed; try again in a minute.")
    raise ConnectionFailed("This key works with none of the Gemini models Autopilot uses. "
                           "Create a new key in Google AI Studio and try again.")


def _apply(key: str, models: list[str]) -> None:
    if not _environment:
        _environment.update({f: getattr(settings, f) for f in FIELDS})
    values = {"llm_provider": "openai", "llm_base_url": GEMINI_BASE_URL, "llm_api_key": key, "llm_model": models[0],
              "llm_model_choices": ",".join(models), "llm_fallback_base_url": "", "llm_fallback_api_key": "",
              "llm_fallback_provider": "openai" if len(models) > 1 else "",
              "llm_fallback_model": models[-1] if len(models) > 1 else ""}
    if not _environment["embedding_base_url"]:  # a separate embedding service stays as it is
        values |= {"embedding_model": EMBEDDING_MODEL, "embedding_api_key": ""}
    for name, value in values.items():
        setattr(settings, name, value)
    # earlier failures (an old or missing key) must not keep the new one waiting
    control.breaker(f"LLM: Model endpoint {GEMINI_BASE_URL.rstrip('/')}").reset()


def _restore() -> None:
    for name, value in _environment.items():
        setattr(settings, name, value)
    _environment.clear()


def load(db: Session) -> None:
    """At startup: use the key saved in the app, if there is one."""
    row = db.get(SystemState, STATE_KEY)
    data = loads(row.value, {}) if row else {}
    if not data.get("secret"):
        return
    try:
        _apply(decrypt_map(data["secret"])["key"], data["models"])
    except (SecretsError, KeyError) as exc:
        log.warning("The AI key saved in the app cannot be used (%s); connect it again on the AI Models page.", exc)


def status(db: Session) -> dict:
    """What the AI Models page shows. Only the last four characters of a saved key ever leave the server."""
    row = db.get(SystemState, STATE_KEY)
    data = loads(row.value, {}) if row else {}
    saved = bool(data.get("secret"))
    provider = get_provider()
    return {"connected": provider.available, "model": provider.model if provider.available else "",
            "source": "app" if _environment else ("server" if provider.available else ""),
            "needs_reconnect": saved and not _environment,  # saved, but unreadable after a secret key change
            "key_hint": data.get("hint", "") if saved else "", "models": data.get("models", []) if saved else [],
            "updated_by": row.updated_by if saved else "", "updated_at": iso(row.updated_at) if saved else None}


async def connect(db: Session, key: str, actor: str) -> dict:
    models, limited = await check_key(key)
    row = db.get(SystemState, STATE_KEY) or SystemState(key=STATE_KEY)
    row.value = dumps({"secret": encrypt_map({"key": key}), "hint": key[-4:], "models": models})
    row.updated_by, row.updated_at = actor, now_utc()
    db.add(row)
    db.commit()
    _apply(key, models)
    return {**status(db), "limited": limited}


def disconnect(db: Session) -> dict:
    row = db.get(SystemState, STATE_KEY)
    if row:
        db.delete(row)
        db.commit()
    _restore()
    return status(db)
