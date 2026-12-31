"""Extra AI models for JARVIS next to the platform's own one: Claude, ChatGPT and an OpenAI-compatible gateway.

An administrator pastes a key on the AI Models page. The key is tried first; a working one is stored encrypted
(security/secrets.py) and used at once. One of them can be JARVIS's main brain; the platform's model then answers when
it fails. Keys are never sent back to the browser, logged or written to the audit trail.
"""
from __future__ import annotations

import asyncio
import logging
import re

import httpx
from sqlalchemy.orm import Session

from ..llm import providers
from ..models import SystemState, dumps, iso, loads, now_utc
from ..security.secrets import SecretsError, decrypt_map, encrypt_map
from ..tools import ToolError
from ..tools.web import check_url

log = logging.getLogger("copilot.ai")
STATE_KEY = "ai_brains"
MAX_TOKENS = 8000  # current models think before they answer, and that counts towards the limit
KINDS = {
    "claude": {"name": "Claude", "base_url": "https://api.anthropic.com/v1", "model": "claude-opus-5-6"},
    "openai": {"name": "ChatGPT", "base_url": "https://api.openai.com/v1", "model": ""},  # newest GPT the key offers
    "gateway": {"name": "AI gateway", "base_url": "https://api.cantrustai.xyz/v1", "model": "anthropic/claude-haiku-5.5"},
}
_GPT = re.compile(r"gpt-(\d+(?:\.\d+)?)")
_live: dict[str, object] = {}  # kind -> provider, in use now
_main = ""


class BrainFailed(Exception):
    """The key could not be used; the message is safe to show to the administrator."""


def make(kind: str, base_url: str, key: str, model: str):
    if kind == "claude":
        return providers.AnthropicProvider(base_url, key, model, max_tokens=MAX_TOKENS, quick=True)
    p = providers.OpenAICompatibleProvider(base_url, key, model, plain=MAX_TOKENS)
    p.label = f"{KINDS[kind]['name']} [{model}]"
    return p


def live() -> dict[str, object]:
    return dict(_live)


def main() -> tuple[str, object | None]:
    return (_main, _live[_main]) if _main in _live else ("", None)


async def _models(kind: str, base_url: str, key: str) -> list[str]:
    """What this key may use, or [] when the service has no such list. Raises BrainFailed for a refused key."""
    name = KINDS[kind]["name"]
    headers = ({"x-api-key": key, "anthropic-version": "2023-06-01"} if kind == "claude"
               else {"Authorization": f"Bearer {key}"})
    try:
        async with httpx.AsyncClient(timeout=20, transport=providers.TRANSPORT) as client:
            r = await client.get(f"{base_url}/models", headers=headers, params={"limit": 100} if kind == "claude" else None)
    except httpx.HTTPError as exc:
        raise BrainFailed(f"{name} could not be reached. Nothing was changed; try again in a minute.") from exc
    if r.status_code in (401, 403):
        raise BrainFailed(f"{name} did not accept this key. Copy the whole key and paste it again.")
    try:
        rows = r.json().get("data") if r.status_code == 200 else []
        return [str(m["id"]) for m in rows or [] if isinstance(m, dict) and m.get("id")]
    except (ValueError, AttributeError):
        return []


def pick(kind: str, models: list[str]) -> str:
    default = KINDS[kind]["model"]
    if kind != "openai":
        return default if not models or default in models else models[0]
    plain = [(float(m.group(1)), name) for name in models if (m := _GPT.fullmatch(name))]
    return max(plain)[1] if plain else "gpt-4o"


async def _try(provider, name: str) -> None:
    try:
        await asyncio.wait_for(provider.complete([{"role": "user", "content": "Reply with: ok"}]), 60)
    except TimeoutError as exc:
        raise BrainFailed(f"{name} took longer than a minute to answer. Nothing was changed.") from exc
    except providers.LLMError as exc:
        text = str(exc)
        if "HTTP 401" in text or "HTTP 403" in text:
            raise BrainFailed(f"{name} did not accept this key. Copy the whole key and paste it again.") from exc
        if "HTTP 402" in text or "HTTP 429" in text or "credit balance" in text or "insufficient_quota" in text:
            raise BrainFailed(f"{name} knows this key, but it has no credit left or reached its limit.") from exc
        if "HTTP 404" in text or "model" in text.lower() and "HTTP 400" in text:
            raise BrainFailed(f"{name} does not offer the model “{provider.model}” to this key. Choose another model.") from exc
        raise BrainFailed(f"{name} did not answer correctly just now. Nothing was changed; try again in a minute.") from exc


def _read(db: Session) -> tuple[SystemState, dict]:
    row = db.get(SystemState, STATE_KEY) or SystemState(key=STATE_KEY)
    data = loads(row.value, {}) if row.value else {}
    return row, {"main": data.get("main", ""), "items": data.get("items", {})}


def _write(db: Session, row: SystemState, data: dict, actor: str) -> None:
    row.value, row.updated_by, row.updated_at = dumps(data), actor, now_utc()
    db.add(row)
    db.commit()


def load(db: Session) -> None:
    """At startup, and after every change: use what is saved."""
    global _main
    _, data = _read(db)
    _live.clear()
    for kind, item in data["items"].items():
        if kind not in KINDS:
            continue
        try:
            _live[kind] = make(kind, item["base_url"], decrypt_map(item["secret"])["key"], item["model"])
        except (SecretsError, KeyError) as exc:
            log.warning("The saved %s key cannot be used (%s); connect it again on the AI Models page.", kind, exc)
    _main = data["main"]


def status(db: Session) -> dict:
    _, data = _read(db)
    out = []
    for kind, about in KINDS.items():
        item = data["items"].get(kind, {})
        out.append({"id": kind, "name": about["name"], "connected": kind in _live,
                    "needs_reconnect": bool(item) and kind not in _live, "model": item.get("model", about["model"]),
                    "base_url": item.get("base_url", about["base_url"]) if kind == "gateway" else "",
                    "key_hint": item.get("hint", ""), "models": item.get("models", []), "updated_at": item.get("at")})
    return {"brains": out, "main": main()[0]}


async def connect(db: Session, kind: str, key: str, model: str, base_url: str, actor: str) -> dict:
    """Check and save a key. Without a key only the model changes; a saved key never goes to another address."""
    about = KINDS[kind]
    saved = _read(db)[1]["items"].get(kind)
    base = (base_url.strip().rstrip("/") if kind == "gateway" else "") or (saved or about)["base_url"]
    if not key:
        if not saved or base != saved["base_url"]:
            raise BrainFailed("Paste the key as well.")
        try:
            key = decrypt_map(saved["secret"])["key"]
        except SecretsError as exc:
            raise BrainFailed("The saved key can no longer be read. Paste it again.") from exc
    if kind == "gateway":
        if not base.startswith("https://"):
            raise BrainFailed("The gateway address must start with https://")
        try:
            await asyncio.to_thread(check_url, base)
        except (ToolError, ValueError) as exc:
            raise BrainFailed(str(exc)) from exc
    models = await _models(kind, base, key)
    provider = make(kind, base, key, model.strip() or pick(kind, models))
    await _try(provider, about["name"])
    row, data = _read(db)
    data["items"][kind] = {"secret": encrypt_map({"key": key}), "hint": key[-4:], "model": provider.model,
                           "base_url": base, "models": models[:200], "at": iso(now_utc())}
    _write(db, row, data, actor)
    load(db)
    return status(db)


def set_main(db: Session, kind: str, actor: str) -> dict:
    if kind and kind not in _live:
        raise BrainFailed(f"Connect {KINDS[kind]['name']} first.")
    row, data = _read(db)
    data["main"] = kind
    _write(db, row, data, actor)
    load(db)
    return status(db)


def disconnect(db: Session, kind: str, actor: str) -> dict:
    row, data = _read(db)
    data["items"].pop(kind, None)
    if data["main"] == kind:
        data["main"] = ""
    _write(db, row, data, actor)
    load(db)
    return status(db)
