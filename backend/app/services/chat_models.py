"""Models a user may pick in the AI Chat.

Offered: the configured default model, the fallback model, LLM_MODEL_CHOICES, and - when the provider is a local
Ollama server - every model installed there. A chat request may only name one of these (anything else falls back to
the default), so a client can never point the server at an arbitrary model or endpoint.
"""
from __future__ import annotations

import time

import httpx

from ..config import settings
from ..llm import get_provider
from ..llm.providers import strong_model

_CACHE: dict[str, tuple[float, list[str]]] = {}
TTL = 60.0


def _ollama_root() -> str | None:
    base = settings.llm_base_url.rstrip("/")
    if settings.llm_provider.lower() not in {"openai", "ollama", "openai-compatible"}:
        return None
    if ":11434" not in base and "ollama" not in base.lower():
        return None
    return base[:-3] if base.endswith("/v1") else base


async def _ollama_models() -> list[str]:
    root = _ollama_root()
    if not root:
        return []
    hit = _CACHE.get(root)
    if hit and time.monotonic() - hit[0] < TTL:
        return hit[1]
    try:
        async with httpx.AsyncClient(timeout=2.5) as client:
            r = await client.get(f"{root}/api/tags")
            names = [m["name"] for m in r.json().get("models", []) if m.get("name")] if r.is_success else []
    except (httpx.HTTPError, ValueError, KeyError, TypeError):
        names = []
    _CACHE[root] = (time.monotonic(), names[:40])
    return names[:40]


_VISION = ("vision", "llava", "moondream", "-vl", "vl:", "bakllava", "gpt-4o", "gemini", "pixtral", "minicpm-v")
_REASONING = ("reason", "r1", "o1", "o3", "o4", "qwq", "think", "deepseek-r")
_FAST = ("mini", "flash", "haiku", "small", "tiny", "instant", "lite", "nano", "turbo", ":0.5b", ":1b", ":1.5b",
         ":2b", ":3b")


def kind_of(name: str, source: str) -> str:
    """Which group the chat's model selector shows a model under. Names only: nothing is fetched or guessed beyond
    the models the server actually offers. vision | reasoning | fast | local | advanced | custom"""
    n = name.lower()
    if source == "strong":
        return "reasoning"
    if any(k in n for k in _VISION):
        return "vision"
    if any(k in n for k in _REASONING):
        return "reasoning"
    if any(k in n for k in _FAST):
        return "fast"
    if source == "local":
        return "local"
    if source == "configured":
        return "custom"
    return "advanced"


async def listing() -> dict:
    provider = get_provider()
    if not provider.available:
        return {"provider": "demo", "default": None, "models": [],
                "note": "No language model is configured on this server, so model choice is unavailable."}
    seen: dict[str, str] = {}
    seen[settings.llm_model] = "default"
    if settings.llm_fallback_model and settings.llm_fallback_provider.lower() == settings.llm_provider.lower():
        seen.setdefault(settings.llm_fallback_model, "fallback")
    if strong := strong_model():
        seen.setdefault(strong, "strong")
    for name in settings.llm_model_choices.split(","):
        if name.strip():
            seen.setdefault(name.strip(), "configured")
    for name in await _ollama_models():
        seen.setdefault(name, "local")
    return {"provider": settings.llm_provider, "default": settings.llm_model,
            "models": [{"id": k, "source": v, "kind": kind_of(k, v)} for k, v in seen.items()]}


async def allowed() -> set[str]:
    return {m["id"] for m in (await listing())["models"]}
