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
import re
import time
from collections.abc import AsyncIterator, Awaitable, Callable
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
    extra: dict[str, Any] | None = None  # provider data to send back unchanged (Gemini's thought_signature)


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


def _breaker(label: str):
    """Circuit breaker per provider: after repeated transient failures it fails fast for a cool-down period,
    so a fallback model (if configured) takes over immediately instead of every request waiting on retries."""
    from ..services.control import CircuitOpen, breaker

    cb = breaker(f"LLM: {label}")
    try:
        cb.before()
    except CircuitOpen as exc:
        raise LLMError(str(exc)) from exc
    return cb


async def post_json(url: str, headers: dict, body: dict, label: str) -> dict:
    """POST with retries on transient failures. Raises LLMError with a readable message."""
    attempts = max(1, settings.llm_max_retries + 1)
    last = ""
    cb = _breaker(label)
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
                    data = resp.json()
                except ValueError as exc:
                    raise LLMError(f"{label} returned invalid JSON.") from exc
                cb.success()
                return data
            last = f"{label} returned HTTP {resp.status_code}: {resp.text[:300]}"
            if resp.status_code not in RETRY_STATUS:
                raise LLMError(last)
        if attempt < attempts - 1:
            delay = min(10.0, 0.5 * 2 ** attempt)
            if resp is not None and (ra := resp.headers.get("retry-after", "")).replace(".", "", 1).isdigit():
                delay = min(10.0, float(ra))
            await asyncio.sleep(delay)
    cb.failure(last)  # only transient failures that survived every retry count towards opening the circuit
    raise LLMError(last)


Delta = Callable[[str], Awaitable[None]]
Reset = Callable[[], Awaitable[None]]


class StreamRejected(LLMError):
    """The endpoint refused a streaming request (e.g. an unknown parameter); a plain completion may still work."""


async def stream_events(url: str, headers: dict, body: dict, label: str) -> AsyncIterator[dict]:
    """POST a streaming request and yield each Server-Sent Event's JSON `data` payload.

    Transient failures (network, 429, 5xx) are retried with backoff, but only *before* the first event arrives:
    once tokens have been forwarded to the user a retry would duplicate them.
    """
    attempts = max(1, settings.llm_max_retries + 1)
    last = ""
    started = False
    cb = _breaker(label)
    for attempt in range(attempts):
        retry_after = None
        try:
            async with httpx.AsyncClient(timeout=settings.llm_timeout_seconds, transport=TRANSPORT) as client:
                async with client.stream("POST", url, headers=headers, json=body) as resp:
                    if resp.status_code >= 400:
                        text = (await resp.aread()).decode(errors="replace")[:300]
                        last = f"{label} returned HTTP {resp.status_code}: {text}"
                        if resp.status_code in (400, 404, 405, 415, 422):
                            raise StreamRejected(last)
                        if resp.status_code not in RETRY_STATUS:
                            raise LLMError(last)
                        retry_after = resp.headers.get("retry-after", "")
                    else:
                        async for line in resp.aiter_lines():
                            line = line.strip()
                            if not line.startswith("data:"):
                                continue
                            payload = line[5:].strip()
                            if payload == "[DONE]":
                                cb.success()
                                return
                            try:
                                event = json.loads(payload)
                            except ValueError:
                                continue
                            if isinstance(event, dict):
                                started = True
                                yield event
                        cb.success()
                        return
        except httpx.HTTPError as exc:
            if started:  # the connection dropped mid-answer: retrying would repeat tokens already shown
                raise LLMError(f"{label} stream interrupted ({type(exc).__name__})") from exc
            last = f"{label} unreachable ({type(exc).__name__})"
        if attempt < attempts - 1:
            delay = min(10.0, 0.5 * 2 ** attempt)
            if retry_after and retry_after.replace(".", "", 1).isdigit():
                delay = min(10.0, float(retry_after))
            await asyncio.sleep(delay)
    cb.failure(last)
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
    supports_streaming = True

    def __init__(self, base_url: str, api_key: str, model: str, effort: str = "", plain: int = 0):
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.model = model
        self.plain = plain  # token limit for endpoints whose newer models refuse `temperature`; 0 = the usual body
        self.effort = effort  # reasoning_effort, sent only by the strong-model provider
        # the strong model gets its own circuit breaker, so its rate limits never block the everyday model
        self.label = f"Model endpoint {self.base_url}" + (f" [{model}]" if effort else "")

    @property
    def _is_gemini(self) -> bool:
        return "generativelanguage.googleapis.com" in self.base_url

    @property
    def limit_name(self) -> str:
        """OpenAI's newer models refuse the older name; other endpoints often know only that one."""
        return "max_completion_tokens" if self.plain and "api.openai.com" in self.base_url else "max_tokens"

    def _convert_call(self, c: ToolCall, first: bool) -> dict:
        call: dict[str, Any] = {"id": c.id, "type": "function",
                                "function": {"name": c.name, "arguments": json.dumps(c.arguments)}}
        if self._is_gemini:  # other endpoints may reject unknown fields
            # Gemini answers 400 unless the first tool call of a step carries the signature it was issued with. The
            # documented placeholder covers calls that have none (made by another model, or by an older version).
            if c.extra:
                call["extra_content"] = c.extra
            elif first:
                call["extra_content"] = {"google": {"thought_signature": "skip_thought_signature_validator"}}
        return call

    def _convert(self, messages: list[dict]) -> list[dict]:
        out = []
        for m in messages:
            if m["role"] == "assistant" and m.get("tool_calls"):
                out.append({
                    "role": "assistant",
                    "content": m.get("content") or None,
                    "tool_calls": [self._convert_call(c, i == 0) for i, c in enumerate(m["tool_calls"])],
                })
            elif m["role"] == "tool":
                out.append({"role": "tool", "tool_call_id": m["tool_call_id"], "content": m["content"]})
            else:
                out.append({"role": m["role"], "content": m["content"]})
        return out

    def _request(self, messages, tools) -> tuple[dict, dict]:
        body: dict[str, Any] = {
            "model": self.model,
            "messages": self._convert(messages),
            "temperature": settings.llm_temperature,
            "max_tokens": settings.llm_max_tokens,
        }
        if self.plain:
            del body["temperature"], body["max_tokens"]
            body[self.limit_name] = self.plain
        if self.effort:
            body["reasoning_effort"] = self.effort
        if tools:
            body["tools"] = [{"type": "function", "function": t} for t in tools]
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        return body, headers

    async def stream(self, messages, tools, on_delta: Delta, on_reset: Reset | None = None) -> LLMResult:
        body, headers = self._request(messages, tools)
        body.update(stream=True, stream_options={"include_usage": True})
        text: list[str] = []
        calls: dict[int, dict[str, Any]] = {}
        slots: dict[int, int] = {}  # stream index -> the call it currently refers to
        usage: dict[str, int] = {"prompt_tokens": 0, "completion_tokens": 0}
        try:
            async for event in stream_events(f"{self.base_url}/chat/completions", headers, body,
                                             self.label):
                if event.get("usage"):
                    usage = {"prompt_tokens": int(event["usage"].get("prompt_tokens") or 0),
                             "completion_tokens": int(event["usage"].get("completion_tokens") or 0)}
                for choice in event.get("choices") or []:
                    delta = choice.get("delta") or {}
                    if delta.get("content"):
                        text.append(delta["content"])
                        await on_delta(delta["content"])
                    for tc in delta.get("tool_calls") or []:
                        fn = tc.get("function") or {}
                        key = slots.get(int(tc.get("index") or 0))
                        # A new id with a name is a new call, even on a used index: Gemini streams parallel calls
                        # that all say index 0.
                        if key is None or (tc.get("id") and fn.get("name") and calls[key]["name"]
                                           and tc["id"] != calls[key]["id"]):
                            key = slots[int(tc.get("index") or 0)] = len(calls)
                            calls[key] = {"id": "", "name": "", "arguments": "", "extra": None}
                        slot = calls[key]
                        slot["id"] = tc.get("id") or slot["id"]
                        slot["extra"] = tc.get("extra_content") or slot["extra"]
                        slot["name"] += fn.get("name") or ""
                        slot["arguments"] += fn.get("arguments") or ""
        except StreamRejected:
            if text:
                raise
            return await self.complete(messages, tools)  # endpoint without streaming support
        tool_calls = [ToolCall(id=c["id"] or f"call_{i}", name=c["name"], arguments=_parse_args(c["arguments"]),
                               extra=c["extra"])
                      for i, c in sorted(calls.items()) if c["name"]]
        return LLMResult(content="".join(text), tool_calls=tool_calls, model=self.model, usage=usage)

    async def complete(self, messages, tools=None) -> LLMResult:
        body, headers = self._request(messages, tools)
        data = await post_json(f"{self.base_url}/chat/completions", headers, body, self.label)
        try:
            msg = data["choices"][0]["message"]
        except (KeyError, IndexError, TypeError) as exc:
            raise LLMError("Unexpected response format from model endpoint.") from exc
        calls = [
            ToolCall(id=c.get("id") or f"call_{i}", name=c["function"]["name"],
                     arguments=_parse_args(c["function"].get("arguments")), extra=c.get("extra_content"))
            for i, c in enumerate(msg.get("tool_calls") or [])
        ]
        usage = data.get("usage") or {}
        return LLMResult(content=msg.get("content") or "", tool_calls=calls, model=self.model,
                         usage={"prompt_tokens": int(usage.get("prompt_tokens") or 0),
                                "completion_tokens": int(usage.get("completion_tokens") or 0)})


# Claude models that accept `effort`; older ones answer 400
_CLAUDE_EFFORT = re.compile(r"claude-(?:fable|mythos|(?:opus|sonnet)-(?:4-6|[5-9])|opus-4-[5-8]|haiku-(?:5-5|[6-9]))")
_REFUSED = "Claude declined to answer this request."


class AnthropicProvider:
    """Anthropic Messages API (native tool use)."""

    name = "anthropic"
    available = True
    supports_streaming = True

    def __init__(self, base_url: str, api_key: str, model: str, max_tokens: int = 0, quick: bool = False):
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.model = model
        self.max_tokens = max_tokens  # 0 = the platform's limit
        self.quick = quick and bool(_CLAUDE_EFFORT.search(model))  # think less, answer sooner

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

    def _request(self, messages, tools) -> tuple[dict, dict]:
        system, converted = self._convert(messages)
        body: dict[str, Any] = {"model": self.model, "max_tokens": self.max_tokens or settings.llm_max_tokens,
                                "messages": converted}
        if self.quick:
            body["output_config"] = {"effort": "low"}
        if system:
            body["system"] = system
        if tools:
            body["tools"] = [
                {"name": t["name"], "description": t["description"], "input_schema": t["parameters"]} for t in tools
            ]
        headers = {"x-api-key": self.api_key, "anthropic-version": "2023-06-01", "content-type": "application/json"}
        return body, headers

    async def stream(self, messages, tools, on_delta: Delta, on_reset: Reset | None = None) -> LLMResult:
        body, headers = self._request(messages, tools)
        body["stream"] = True
        text: list[str] = []
        blocks: dict[int, dict[str, str]] = {}
        usage = {"prompt_tokens": 0, "completion_tokens": 0}
        async for event in stream_events(f"{self.base_url}/messages", headers, body, "Anthropic API"):
            kind = event.get("type")
            if kind == "message_start":
                u = (event.get("message") or {}).get("usage") or {}
                usage["prompt_tokens"] = int(u.get("input_tokens") or 0)
                usage["completion_tokens"] = int(u.get("output_tokens") or 0)
            elif kind == "content_block_start":
                block = event.get("content_block") or {}
                if block.get("type") == "tool_use":
                    blocks[int(event.get("index", 0))] = {"id": block.get("id", ""), "name": block.get("name", ""),
                                                          "json": ""}
            elif kind == "content_block_delta":
                delta = event.get("delta") or {}
                if delta.get("type") == "text_delta" and delta.get("text"):
                    text.append(delta["text"])
                    await on_delta(delta["text"])
                elif delta.get("type") == "input_json_delta":
                    slot = blocks.get(int(event.get("index", 0)))
                    if slot is not None:
                        slot["json"] += delta.get("partial_json") or ""
            elif kind == "message_delta":
                u = event.get("usage") or {}
                usage["completion_tokens"] = int(u.get("output_tokens") or usage["completion_tokens"])
                if (event.get("delta") or {}).get("stop_reason") == "refusal":
                    raise LLMError(_REFUSED)
            elif kind == "error":
                raise LLMError(f"Anthropic API stream error: {str(event.get('error'))[:300]}")
        calls = [ToolCall(id=b["id"], name=b["name"], arguments=_parse_args(b["json"] or "{}"))
                 for _, b in sorted(blocks.items()) if b["name"]]
        return LLMResult(content="".join(text), tool_calls=calls, model=self.model, usage=usage)

    async def complete(self, messages, tools=None) -> LLMResult:
        body, headers = self._request(messages, tools)
        data = await post_json(f"{self.base_url}/messages", headers, body, "Anthropic API")
        if data.get("stop_reason") == "refusal":
            raise LLMError(_REFUSED)
        blocks = data.get("content", []) or []
        text = "".join(b.get("text", "") for b in blocks if b.get("type") == "text")
        calls = [ToolCall(id=b["id"], name=b["name"], arguments=b.get("input") or {})
                 for b in blocks if b.get("type") == "tool_use"]
        usage = data.get("usage") or {}
        return LLMResult(content=text, tool_calls=calls, model=self.model,
                         usage={"prompt_tokens": int(usage.get("input_tokens") or 0),
                                "completion_tokens": int(usage.get("output_tokens") or 0)})


SLOW_FOR = 300.0  # seconds a model that kept people waiting is not waited for again
_slow_until: dict[str, float] = {}  # model -> when it gets its full patience back


class FallbackProvider:
    """Try the primary model; on failure, retry the same request on the fallback model. With `patience`, a primary that
    is silent for that many seconds (an overloaded service can hang for minutes) gets company instead of a long wait:
    the fallback is asked too, and the first to speak answers."""

    available = True

    def __init__(self, primary: LLMProvider, fallback: LLMProvider, patience: float = 0):
        self.primary, self.fallback, self.patience = primary, fallback, patience
        self.name = f"{primary.name}+fallback"
        self.model = primary.model
        self.fallbacks_used = 0
        self.supports_streaming = getattr(primary, "supports_streaming", False)

    async def stream(self, messages, tools, on_delta: Delta, on_reset: Reset | None = None) -> LLMResult:
        if self.patience and self._both_stream():
            return await self._remember(self.race(messages, on_delta, on_reset, self._wait(), tools))
        emitted = False

        async def track(text: str) -> None:
            nonlocal emitted
            emitted = True
            await on_delta(text)

        try:
            return await self.primary.stream(messages, tools, track, on_reset)
        except LLMError as primary_error:
            self.fallbacks_used += 1
            if emitted and on_reset:
                await on_reset()  # discard the primary model's partial answer before the fallback starts
            try:
                if getattr(self.fallback, "supports_streaming", False):
                    return await self.fallback.stream(messages, tools, on_delta, on_reset)
                return await self.fallback.complete(messages, tools)
            except LLMError as fallback_error:
                raise LLMError(f"Primary failed ({primary_error}); fallback failed ({fallback_error}).") from None

    def _wait(self) -> float:
        return min(self.patience, 1.0) if _slow_until.get(self.model, 0) > time.monotonic() else self.patience

    async def _remember(self, answer) -> LLMResult:
        """A model that just lost the race is likely still overloaded: the next questions hardly wait for it."""
        before, waited = self.fallbacks_used, self._wait() == self.patience
        result = await answer
        if self.fallbacks_used == before:
            _slow_until.pop(self.model, None)
        elif waited:
            _slow_until[self.model] = time.monotonic() + SLOW_FOR
        return result

    def _both_stream(self) -> bool:
        return all(getattr(p, "supports_streaming", False) for p in (self.primary, self.fallback))

    async def race(self, messages, on_delta: Delta, on_reset: Reset | None = None, head_start: float = 0.9,
                   tools: list[dict] | None = None) -> LLMResult:
        """For a short spoken answer. The primary model gets `head_start` seconds; when it has not said a word by then
        (the service is sometimes busy for several seconds), the fallback model is asked as well. Whichever speaks
        first answers and the other request is dropped. Costs a second request only when the first one is slow."""
        both = (self.primary, self.fallback)
        if not self._both_stream():
            return await self.stream(messages, tools, on_delta, on_reset)
        tasks: list[asyncio.Task] = []
        winner: int | None = None

        def runner(i: int) -> asyncio.Task:
            async def delta(text: str) -> None:
                nonlocal winner
                if winner is None:
                    winner = i
                    for n, other in enumerate(tasks):
                        if n != i:
                            other.cancel()
                if winner == i:
                    await on_delta(text)

            async def reset() -> None:
                if winner == i and on_reset:
                    await on_reset()

            return asyncio.create_task(both[i].stream(messages, tools, delta, reset))

        errors: list[str] = []
        try:
            tasks.append(runner(0))
            await asyncio.wait(tasks, timeout=head_start)
            if winner is None and not (tasks[0].done() and tasks[0].exception() is None):
                tasks.append(runner(1))
            waiting = set(tasks)
            while waiting:
                done, waiting = await asyncio.wait(waiting, return_when=asyncio.FIRST_COMPLETED)
                for t in done:
                    if t.cancelled():
                        continue
                    if (exc := t.exception()) is None:
                        self.fallbacks_used += t is not tasks[0]
                        return t.result()
                    if not isinstance(exc, LLMError):
                        raise exc
                    errors.append(str(exc))
        finally:
            for t in tasks:
                t.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
        if winner is not None:  # it stopped in the middle of the answer: start again on the other model
            if on_reset:
                await on_reset()
            self.fallbacks_used += winner == 0
            return await both[1 - winner].stream(messages, tools, on_delta, on_reset)
        raise LLMError(f"Both models failed ({'; '.join(errors)}).")

    async def _first_complete(self, messages, tools) -> LLMResult:
        """complete() with patience: the same race, decided by the first whole answer."""
        tasks = [asyncio.create_task(self.primary.complete(messages, tools))]
        errors: list[str] = []
        try:
            await asyncio.wait(tasks, timeout=self._wait())
            if not (tasks[0].done() and tasks[0].exception() is None):
                tasks.append(asyncio.create_task(self.fallback.complete(messages, tools)))
            waiting = set(tasks)
            while waiting:
                done, waiting = await asyncio.wait(waiting, return_when=asyncio.FIRST_COMPLETED)
                for t in (t for t in tasks if t in done):
                    if (exc := t.exception()) is None:
                        self.fallbacks_used += t is not tasks[0]
                        return t.result()
                    if not isinstance(exc, LLMError):
                        raise exc
                    errors.append(str(exc))
        finally:
            for t in tasks:
                t.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
        raise LLMError(f"Both models failed ({'; '.join(errors)}).")

    async def complete(self, messages, tools=None) -> LLMResult:
        if self.patience:
            return await self._remember(self._first_complete(messages, tools))
        try:
            return await self.primary.complete(messages, tools)
        except LLMError as primary_error:
            self.fallbacks_used += 1
            try:
                return await self.fallback.complete(messages, tools)
            except LLMError as fallback_error:
                raise LLMError(f"Primary failed ({primary_error}); fallback failed ({fallback_error}).") from None


_LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1", "0.0.0.0", "host.docker.internal"}


def _is_local(base_url: str) -> bool:
    from urllib.parse import urlparse

    return (urlparse(base_url).hostname or "") in _LOCAL_HOSTS


def setup_problem() -> str:
    """Why no real model is configured, in one actionable sentence ("" when one is)."""
    p = settings.llm_provider.lower().strip()
    known = p in {"openai", "ollama", "openai-compatible", "anthropic"}
    if known and (settings.llm_api_key or (p != "anthropic" and _is_local(settings.llm_base_url))):
        return ""
    return ("This server has no AI key. An administrator can open AI Models and paste a free Gemini key there; "
            "it works at once. (Or set LLM_API_KEY on the server and restart it.)")


def _build(provider: str, base_url: str, api_key: str, model: str) -> LLMProvider:
    provider = provider.lower().strip()
    if provider in {"openai", "ollama", "openai-compatible"}:
        if not api_key and not _is_local(base_url):
            return DemoProvider()  # a cloud endpoint without a key would fail every call with HTTP 401
        return OpenAICompatibleProvider(base_url, api_key, model)
    if provider == "anthropic":
        base = base_url if "anthropic" in base_url else "https://api.anthropic.com/v1"
        return AnthropicProvider(base, api_key, model)
    return DemoProvider()


STRONG_GEMINI = "gemini-4-helium"  # the strongest Gemini model a free AI Studio key answers reliably (2026-12)
_EFFORTS = {"none", "low", "medium", "high"}


def strong_model() -> str:
    """The model for hard requests, or "" when there is none (no routing then)."""
    name = settings.llm_model_strong.strip()
    if name.lower() in {"off", "none", "false", "0"}:
        return ""
    if not name and "generativelanguage.googleapis.com" in settings.llm_base_url \
            and settings.llm_provider.lower().strip() in {"openai", "openai-compatible"}:
        name = STRONG_GEMINI
    return "" if name == settings.llm_model else name


def _strong(model: str) -> LLMProvider:
    """The strong model with extended thinking; when it fails, the everyday model (and its fallback) answers."""
    everyday = get_provider()
    if not everyday.available:
        return everyday
    provider = settings.llm_provider.lower().strip()
    if provider == "anthropic":
        primary: LLMProvider = _build(provider, settings.llm_base_url, settings.llm_api_key, model)
    else:
        effort = settings.llm_strong_reasoning_effort.strip().lower()
        gemini = "generativelanguage.googleapis.com" in settings.llm_base_url
        primary = OpenAICompatibleProvider(settings.llm_base_url, settings.llm_api_key, model,
                                           effort=effort if gemini and effort in _EFFORTS else "")
        if not primary.effort:  # still a separate breaker for the strong model
            primary.label = f"Model endpoint {primary.base_url} [{model}]"
    return FallbackProvider(primary, everyday, settings.llm_strong_patience_seconds)


def get_provider(model: str | None = None) -> LLMProvider:
    """The configured provider; `model` overrides the model name (per-agent model selection). Asking for the strong
    model (strong_model()) gives it extended thinking, its own circuit breaker and the everyday model as fallback."""
    if model and model != settings.llm_model and model == strong_model():
        return _strong(model)
    primary = _build(settings.llm_provider, settings.llm_base_url, settings.llm_api_key, model or settings.llm_model)
    if primary.available and settings.llm_fallback_provider and settings.llm_fallback_model:
        fallback = _build(settings.llm_fallback_provider, settings.llm_fallback_base_url or settings.llm_base_url,
                          settings.llm_fallback_api_key or settings.llm_api_key, settings.llm_fallback_model)
        if fallback.available:
            # a model on this computer may be slow to start: a cloud model only steps in when it really fails
            patience = 0 if _is_local(settings.llm_base_url) else settings.llm_patience_seconds
            return FallbackProvider(primary, fallback, patience)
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
