"""Model providers behind one interface, plus embeddings.

Internal message format (OpenAI-like, provider-neutral):
  {"role": "system" | "user", "content": str}
  {"role": "assistant", "content": str | None, "tool_calls": [ToolCall, ...]}
  {"role": "tool", "tool_call_id": str, "name": str, "content": str}
Tools are described as {"name", "description", "parameters": <JSON schema>}.

Reliability: every HTTP call retries 429 / 5xx / network errors with exponential backoff (honouring
Retry-After), and `FallbackProvider` switches to a secondary model when the primary keeps failing.
Every result carries token usage so runs can be metered and costed.
"""
from __future__ import annotations

import asyncio
import json
import time
from dataclasses import dataclass, field
from typing import Any, Protocol

import httpx

from ..config import settings

# Tests inject an httpx.MockTransport here; production uses the default network transport.
TRANSPORT: httpx.AsyncBaseTransport | None = None
RETRY_STATUS = {408, 409, 425, 429, 500, 502, 503, 504, 529}


class LLMError(RuntimeError):
    pass


@dataclass
class ToolCall:
    id: str
    name: str
    arguments: dict[str, Any]


@dataclass
class LLMResult:
    content: str = ""
    tool_calls: list[ToolCall] = field(default_factory=list)
    usage: dict[str, int] = field(default_factory=lambda: {"prompt_tokens": 0, "completion_tokens": 0})
    model: str = ""


class LLMProvider(Protocol):
    name: str
    model: str
    available: bool

    async def complete(self, messages: list[dict], tools: list[dict] | None = None) -> LLMResult: ...


async def post_json(url: str, headers: dict, body: dict, label: str) -> dict:
    """POST with retries on transient failures. Raises LLMError with a readable message."""
    attempts = max(1, settings.llm_max_retries + 1)
    last = ""
    for attempt in range(attempts):
        try:
            async with httpx.AsyncClient(timeout=settings.llm_timeout_seconds, transport=TRANSPORT) as client:
                resp = await client.post(url, headers=headers, json=body)
        except httpx.HTTPError as exc:
            last = f"{label} unreachable ({type(exc).__name__})"
            resp = None
        if resp is not None:
            if resp.status_code < 400:
                try:
                    return resp.json()
                except ValueError as exc:
                    raise LLMError(f"{label} returned invalid JSON.") from exc
            last = f"{label} returned HTTP {resp.status_code}: {resp.text[:300]}"
            if resp.status_code not in RETRY_STATUS:
                raise LLMError(last)
        if attempt < attempts - 1:
            delay = min(10.0, 0.5 * 2 ** attempt)
            if resp is not None and (ra := resp.headers.get("retry-after", "")).replace(".", "", 1).isdigit():
                delay = min(10.0, float(ra))
            await asyncio.sleep(delay)
    raise LLMError(last)


class DemoProvider:
    """Used when no model is configured. The orchestrator detects `available = False`."""

    name = "demo"
    model = "none"
    available = False

    async def complete(self, messages, tools=None) -> LLMResult:  # pragma: no cover - never called
        raise LLMError("No language model configured.")


def _parse_args(raw: Any) -> dict[str, Any]:
    if isinstance(raw, dict):
        return raw
    try:
        value = json.loads(raw or "{}")
        return value if isinstance(value, dict) else {}
    except ValueError:
        return {}


class OpenAICompatibleProvider:
    """OpenAI Chat Completions format: OpenAI, Ollama, LM Studio, vLLM, Groq, OpenRouter, Azure-compatible proxies."""

    name = "openai"
    available = True

    def __init__(self, base_url: str, api_key: str, model: str):
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.model = model

    @staticmethod
    def _convert(messages: list[dict]) -> list[dict]:
        out = []
        for m in messages:
            if m["role"] == "assistant" and m.get("tool_calls"):
                out.append({
                    "role": "assistant",
                    "content": m.get("content") or None,
                    "tool_calls": [
                        {"id": c.id, "type": "function",
                         "function": {"name": c.name, "arguments": json.dumps(c.arguments)}}
                        for c in m["tool_calls"]
                    ],
                })
            elif m["role"] == "tool":
                out.append({"role": "tool", "tool_call_id": m["tool_call_id"], "content": m["content"]})
            else:
                out.append({"role": m["role"], "content": m["content"]})
        return out

    async def complete(self, messages, tools=None) -> LLMResult:
        body: dict[str, Any] = {
            "model": self.model,
            "messages": self._convert(messages),
            "temperature": settings.llm_temperature,
            "max_tokens": settings.llm_max_tokens,
        }
        if tools:
            body["tools"] = [{"type": "function", "function": t} for t in tools]
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        data = await post_json(f"{self.base_url}/chat/completions", headers, body, f"Model endpoint {self.base_url}")
        try:
            msg = data["choices"][0]["message"]
        except (KeyError, IndexError, TypeError) as exc:
            raise LLMError("Unexpected response format from model endpoint.") from exc
        calls = [
            ToolCall(id=c.get("id") or f"call_{i}", name=c["function"]["name"],
                     arguments=_parse_args(c["function"].get("arguments")))
            for i, c in enumerate(msg.get("tool_calls") or [])
        ]
        usage = data.get("usage") or {}
        return LLMResult(content=msg.get("content") or "", tool_calls=calls, model=self.model,
                         usage={"prompt_tokens": int(usage.get("prompt_tokens") or 0),
                                "completion_tokens": int(usage.get("completion_tokens") or 0)})


class AnthropicProvider:
    """Anthropic Messages API (native tool use)."""

    name = "anthropic"
    available = True

    def __init__(self, base_url: str, api_key: str, model: str):
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.model = model

    @staticmethod
    def _convert(messages: list[dict]) -> tuple[str, list[dict]]:
        system_parts: list[str] = []
        out: list[dict] = []

        def push(role: str, blocks: list[dict]):
            if out and out[-1]["role"] == role:
                out[-1]["content"].extend(blocks)
            else:
                out.append({"role": role, "content": list(blocks)})

        for m in messages:
            role = m["role"]
            if role == "system":
                system_parts.append(m["content"])
            elif role == "user":
                push("user", [{"type": "text", "text": m["content"]}])
            elif role == "assistant":
                blocks: list[dict] = []
                if m.get("content"):
                    blocks.append({"type": "text", "text": m["content"]})
                for c in m.get("tool_calls") or []:
                    blocks.append({"type": "tool_use", "id": c.id, "name": c.name, "input": c.arguments})
                if blocks:
                    push("assistant", blocks)
            elif role == "tool":
                push("user", [{"type": "tool_result", "tool_use_id": m["tool_call_id"], "content": m["content"]}])
        return "\n\n".join(system_parts), out

    async def complete(self, messages, tools=None) -> LLMResult:
        system, converted = self._convert(messages)
        body: dict[str, Any] = {"model": self.model, "max_tokens": settings.llm_max_tokens, "messages": converted}
        if system:
            body["system"] = system
        if tools:
            body["tools"] = [
                {"name": t["name"], "description": t["description"], "input_schema": t["parameters"]} for t in tools
            ]
        headers = {"x-api-key": self.api_key, "anthropic-version": "2023-06-01", "content-type": "application/json"}
        data = await post_json(f"{self.base_url}/messages", headers, body, "Anthropic API")
        blocks = data.get("content", []) or []
        text = "".join(b.get("text", "") for b in blocks if b.get("type") == "text")
        calls = [ToolCall(id=b["id"], name=b["name"], arguments=b.get("input") or {})
                 for b in blocks if b.get("type") == "tool_use"]
        usage = data.get("usage") or {}
        return LLMResult(content=text, tool_calls=calls, model=self.model,
                         usage={"prompt_tokens": int(usage.get("input_tokens") or 0),
                                "completion_tokens": int(usage.get("output_tokens") or 0)})


class FallbackProvider:
    """Try the primary model; on failure, retry the same request on the fallback model."""

    available = True

    def __init__(self, primary: LLMProvider, fallback: LLMProvider):
        self.primary, self.fallback = primary, fallback
        self.name = f"{primary.name}+fallback"
        self.model = primary.model
        self.fallbacks_used = 0

    async def complete(self, messages, tools=None) -> LLMResult:
        try:
            return await self.primary.complete(messages, tools)
        except LLMError as primary_error:
            self.fallbacks_used += 1
            try:
                return await self.fallback.complete(messages, tools)
            except LLMError as fallback_error:
                raise LLMError(f"Primary failed ({primary_error}); fallback failed ({fallback_error}).") from None


def _build(provider: str, base_url: str, api_key: str, model: str) -> LLMProvider:
    provider = provider.lower().strip()
    if provider in {"openai", "ollama", "openai-compatible"}:
        return OpenAICompatibleProvider(base_url, api_key, model)
    if provider == "anthropic":
        base = base_url if "anthropic" in base_url else "https://api.anthropic.com/v1"
        return AnthropicProvider(base, api_key, model)
    return DemoProvider()


def get_provider(model: str | None = None) -> LLMProvider:
    """The configured provider; `model` overrides the model name (per-agent model selection)."""
    primary = _build(settings.llm_provider, settings.llm_base_url, settings.llm_api_key, model or settings.llm_model)
    if primary.available and settings.llm_fallback_provider and settings.llm_fallback_model:
        fallback = _build(settings.llm_fallback_provider, settings.llm_fallback_base_url or settings.llm_base_url,
                          settings.llm_fallback_api_key or settings.llm_api_key, settings.llm_fallback_model)
        if fallback.available:
            return FallbackProvider(primary, fallback)
    return primary


# -------------------------------------------------------------- embeddings
def embeddings_enabled() -> bool:
    return bool(settings.embedding_model)


async def embed(texts: list[str]) -> list[list[float]]:
    """Embed texts with an OpenAI-compatible /embeddings endpoint (OpenAI, Ollama, LM Studio, vLLM...)."""
    if not embeddings_enabled():
        raise LLMError("No embedding model configured (EMBEDDING_MODEL).")
    base = (settings.embedding_base_url or settings.llm_base_url).rstrip("/")
    key = settings.embedding_api_key or settings.llm_api_key
    headers = {"Content-Type": "application/json", **({"Authorization": f"Bearer {key}"} if key else {})}
    vectors: list[list[float]] = []
    for start in range(0, len(texts), 32):
        batch = [t[:8000] for t in texts[start:start + 32]]
        data = await post_json(f"{base}/embeddings", headers, {"model": settings.embedding_model, "input": batch},
                               f"Embedding endpoint {base}")
        try:
            rows = sorted(data["data"], key=lambda r: r.get("index", 0))
            vectors.extend([[float(x) for x in r["embedding"]] for r in rows])
        except (KeyError, TypeError, ValueError) as exc:
            raise LLMError("Unexpected response format from embedding endpoint.") from exc
    if len(vectors) != len(texts):
        raise LLMError("Embedding endpoint returned the wrong number of vectors.")
    return vectors


async def health_check() -> dict:
    """Real round-trip to the configured chat model and embedding model (admin action)."""
    out: dict[str, Any] = {}
    provider = get_provider()
    if not provider.available:
        out["chat"] = {"ok": False, "detail": "No model configured (demo mode)."}
    else:
        t0 = time.perf_counter()
        try:
            r = await provider.complete([{"role": "user", "content": "Reply with the single word: ok"}])
            out["chat"] = {"ok": True, "model": r.model or provider.model, "latency_ms": round((time.perf_counter() - t0) * 1000),
                           "reply": r.content[:40], "usage": r.usage}
        except LLMError as exc:
            out["chat"] = {"ok": False, "detail": str(exc)}
    if not embeddings_enabled():
        out["embeddings"] = {"ok": False, "detail": "No embedding model configured; keyword search only."}
    else:
        t0 = time.perf_counter()
        try:
            v = await embed(["health check"])
            out["embeddings"] = {"ok": True, "model": settings.embedding_model, "dimensions": len(v[0]),
                                 "latency_ms": round((time.perf_counter() - t0) * 1000)}
        except LLMError as exc:
            out["embeddings"] = {"ok": False, "detail": str(exc)}
    return out
