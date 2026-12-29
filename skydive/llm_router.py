"""Hybrid LLM Router supporting Offline ML, Ollama, Google Gemini, and OpenAI."""

from __future__ import annotations

import json
import urllib.request
from typing import Any

from config import settings
from database import db


def _cfg(key: str, fallback: str) -> str:
    val = db.get_setting(key, "")
    return val if val else fallback


def get_active_ai_config() -> dict[str, Any]:
    ai_mode = _cfg("ai_mode", settings.ai_mode)
    provider = _cfg("llm_provider", settings.llm_provider)
    gemini_key = _cfg("gemini_api_key", settings.gemini_api_key)
    openai_key = _cfg("openai_api_key", settings.openai_api_key)
    ollama_url = _cfg("ollama_base_url", settings.ollama_base_url)
    ollama_model = _cfg("ollama_model", settings.ollama_model)
    gemini_model = _cfg("gemini_model", settings.gemini_model)
    openai_model = _cfg("openai_model", settings.openai_model)

    return {
        "ai_mode": ai_mode,
        "llm_provider": provider,
        "gemini_configured": bool(gemini_key),
        "openai_configured": bool(openai_key),
        "ollama_base_url": ollama_url,
        "ollama_model": ollama_model,
        "gemini_model": gemini_model,
        "openai_model": openai_model,
    }


def _http_post_json(
    url: str, payload: dict[str, Any], headers: dict[str, str] | None = None, timeout: int = 20
) -> dict[str, Any]:
    data = json.dumps(payload).encode("utf-8")
    req_headers = {"Content-Type": "application/json", **(headers or {})}
    req = urllib.request.Request(url, data=data, headers=req_headers, method="POST")
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def generate_hybrid_text(
    prompt: str,
    system_prompt: str,
    offline_fallback: str,
) -> dict[str, Any]:
    """Use configured LLM when enabled & reachable, otherwise cleanly return offline ML output."""
    ai_mode = _cfg("ai_mode", settings.ai_mode)
    provider = _cfg("llm_provider", settings.llm_provider)

    if ai_mode == "offline" or provider in {"", "none"}:
        return {"text": offline_fallback, "engine": "skydive-ml-offline", "fallback_used": False}

    try:
        if provider == "gemini":
            api_key = _cfg("gemini_api_key", settings.gemini_api_key)
            model = _cfg("gemini_model", settings.gemini_model)
            if not api_key:
                raise RuntimeError("Gemini API key not configured")
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
            resp = _http_post_json(
                url,
                {
                    "systemInstruction": {"parts": [{"text": system_prompt}]},
                    "contents": [{"parts": [{"text": prompt}]}],
                },
            )
            text = resp["candidates"][0]["content"]["parts"][0]["text"]
            return {"text": text.strip(), "engine": f"gemini:{model}", "fallback_used": False}

        if provider == "openai":
            api_key = _cfg("openai_api_key", settings.openai_api_key)
            model = _cfg("openai_model", settings.openai_model)
            if not api_key:
                raise RuntimeError("OpenAI API key not configured")
            resp = _http_post_json(
                "https://api.openai.com/v1/chat/completions",
                {
                    "model": model,
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": prompt},
                    ],
                },
                headers={"Authorization": f"Bearer {api_key}"},
            )
            text = resp["choices"][0]["message"]["content"]
            return {"text": text.strip(), "engine": f"openai:{model}", "fallback_used": False}

        if provider == "ollama":
            base_url = _cfg("ollama_base_url", settings.ollama_base_url).rstrip("/")
            model = _cfg("ollama_model", settings.ollama_model)
            resp = _http_post_json(
                f"{base_url}/api/chat",
                {
                    "model": model,
                    "stream": False,
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": prompt},
                    ],
                },
            )
            text = resp["message"]["content"]
            return {"text": text.strip(), "engine": f"ollama:{model}", "fallback_used": False}

    except Exception as exc:
        if ai_mode == "cloud":
            return {
                "text": f"Cloud LLM error ({exc}).\n\nOffline ML synthesis:\n{offline_fallback}",
                "engine": "skydive-ml-offline",
                "fallback_used": True,
                "error": str(exc),
            }
        return {
            "text": offline_fallback,
            "engine": "skydive-ml-offline",
            "fallback_used": True,
            "error": str(exc),
        }

    return {"text": offline_fallback, "engine": "skydive-ml-offline", "fallback_used": False}
