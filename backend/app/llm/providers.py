"""Model providers behind one interface.

Internal message format (OpenAI-like, provider-neutral):
  {"role": "system" | "user", "content": str}
  {"role": "assistant", "content": str | None, "tool_calls": [ToolCall, ...]}
  {"role": "tool", "tool_call_id": str, "name": str, "content": str}
Tools are described as {"name", "description", "parameters": <JSON schema>}.
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Any, Protocol

import httpx

from ..config import settings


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


class LLMProvider(Protocol):
    name: str
    model: str
    available: bool

    async def complete(self, messages: list[dict], tools: list[dict] | None = None) -> LLMResult: ...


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
        try:
            async with httpx.AsyncClient(timeout=settings.llm_timeout_seconds) as client:
                resp = await client.post(f"{self.base_url}/chat/completions", headers=headers, json=body)
        except httpx.HTTPError as exc:
            raise LLMError(f"Model endpoint unreachable ({type(exc).__name__}). Is {self.base_url} running?") from exc
        if resp.status_code >= 400:
            raise LLMError(f"Model endpoint returned HTTP {resp.status_code}: {resp.text[:300]}")
        try:
            msg = resp.json()["choices"][0]["message"]
        except (KeyError, IndexError, ValueError) as exc:
            raise LLMError("Unexpected response format from model endpoint.") from exc
        calls = [
            ToolCall(id=c.get("id") or f"call_{i}", name=c["function"]["name"],
                     arguments=_parse_args(c["function"].get("arguments")))
            for i, c in enumerate(msg.get("tool_calls") or [])
        ]
        return LLMResult(content=msg.get("content") or "", tool_calls=calls)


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
        try:
            async with httpx.AsyncClient(timeout=settings.llm_timeout_seconds) as client:
                resp = await client.post(f"{self.base_url}/messages", headers=headers, json=body)
        except httpx.HTTPError as exc:
            raise LLMError(f"Anthropic API unreachable ({type(exc).__name__}).") from exc
        if resp.status_code >= 400:
            raise LLMError(f"Anthropic API returned HTTP {resp.status_code}: {resp.text[:300]}")
        data = resp.json()
        text = "".join(b.get("text", "") for b in data.get("content", []) if b.get("type") == "text")
        calls = [
            ToolCall(id=b["id"], name=b["name"], arguments=b.get("input") or {})
            for b in data.get("content", []) if b.get("type") == "tool_use"
        ]
        return LLMResult(content=text, tool_calls=calls)


def get_provider() -> LLMProvider:
    provider = settings.llm_provider.lower().strip()
    if provider in {"openai", "ollama", "openai-compatible"}:
        return OpenAICompatibleProvider(settings.llm_base_url, settings.llm_api_key, settings.llm_model)
    if provider == "anthropic":
        base = settings.llm_base_url if "anthropic" in settings.llm_base_url else "https://api.anthropic.com/v1"
        return AnthropicProvider(base, settings.llm_api_key, settings.llm_model)
    return DemoProvider()
