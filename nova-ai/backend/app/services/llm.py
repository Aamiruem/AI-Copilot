"""LLM provider abstraction.

`LLMProvider` is the interface the rest of the app depends on. `OpenAICompatibleProvider`
talks to any OpenAI-style /chat/completions endpoint (OpenAI, Azure-compatible gateways,
Ollama at http://localhost:11434/v1, vLLM, LM Studio, Groq, Together...). Fallback models
are tried in order if the primary fails before any token is streamed.
"""
import json
import logging
from abc import ABC, abstractmethod
from collections.abc import AsyncIterator
from dataclasses import dataclass, field

import httpx

from app.core.config import get_settings

log = logging.getLogger(__name__)


class LLMError(RuntimeError):
    pass


@dataclass
class Usage:
    prompt_tokens: int = 0
    completion_tokens: int = 0
    model: str = ""
    extra: dict = field(default_factory=dict)


class LLMProvider(ABC):
    @abstractmethod
    def stream(self, messages: list[dict], *, model: str | None = None,
               temperature: float | None = None, max_tokens: int | None = None,
               usage: Usage | None = None) -> AsyncIterator[str]:
        """Yield text deltas. Fills `usage` when the provider reports it."""

    async def complete(self, messages: list[dict], **kw) -> str:
        return "".join([t async for t in self.stream(messages, **kw)])


class OpenAICompatibleProvider(LLMProvider):
    def __init__(self, base_url: str, api_key: str, default_model: str,
                 fallbacks: list[str] | None = None, timeout: float = 120) -> None:
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.default_model = default_model
        self.fallbacks = fallbacks or []
        self.timeout = timeout

    async def _stream_one(self, model: str, messages, temperature, max_tokens, usage):
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        body = {"model": model, "messages": messages, "stream": True,
                "temperature": temperature, "max_tokens": max_tokens,
                "stream_options": {"include_usage": True}}
        async with httpx.AsyncClient(timeout=self.timeout) as client:
            async with client.stream("POST", f"{self.base_url}/chat/completions",
                                     headers=headers, json=body) as resp:
                if resp.status_code >= 400:
                    text = (await resp.aread()).decode(errors="ignore")[:500]
                    raise LLMError(f"{model}: HTTP {resp.status_code} {text}")
                async for line in resp.aiter_lines():
                    if not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if data == "[DONE]":
                        break
                    try:
                        chunk = json.loads(data)
                    except json.JSONDecodeError:
                        continue
                    if usage is not None and chunk.get("usage"):
                        usage.prompt_tokens = chunk["usage"].get("prompt_tokens", 0)
                        usage.completion_tokens = chunk["usage"].get("completion_tokens", 0)
                    for choice in chunk.get("choices") or []:
                        delta = (choice.get("delta") or {}).get("content")
                        if delta:
                            yield delta

    async def stream(self, messages, *, model=None, temperature=None, max_tokens=None, usage=None):
        s = get_settings()
        temperature = s.llm_temperature if temperature is None else temperature
        max_tokens = max_tokens or s.llm_max_tokens
        candidates = [model or self.default_model] + [m for m in self.fallbacks if m != model]
        last_err: Exception | None = None
        for m in candidates:
            started = False
            try:
                if usage is not None:
                    usage.model = m
                async for delta in self._stream_one(m, messages, temperature, max_tokens, usage):
                    started = True
                    yield delta
                return
            except (httpx.HTTPError, LLMError) as e:
                if started:  # cannot fall back mid-answer
                    raise LLMError(f"stream interrupted: {e}") from e
                log.warning("model %s failed: %s; trying fallback", m, e)
                last_err = e
        raise LLMError(f"All models failed. Last error: {last_err}")


_provider: LLMProvider | None = None


def get_llm() -> LLMProvider:
    global _provider
    if _provider is None:
        s = get_settings()
        _provider = OpenAICompatibleProvider(s.llm_base_url, s.llm_api_key, s.llm_model,
                                             s.llm_fallback_models)
    return _provider


def set_llm(provider: LLMProvider | None) -> None:
    """Swap provider (used by tests and for runtime reconfiguration)."""
    global _provider
    _provider = provider
