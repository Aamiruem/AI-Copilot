"""MCP client operations on the official Python SDK (`mcp`): stdio and Streamable HTTP transports.

Every operation opens a session, runs `initialize`, performs one request and closes the session.
Each runs in its own worker thread + event loop: stdio servers need a subprocess-capable loop
(Proactor on Windows, whatever uvicorn picked for the main loop), and a misbehaving server can never
block the API's event loop. A hard deadline covers connect + operation.
"""
import asyncio
import os
import sys
import tempfile
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from datetime import timedelta
from typing import Any

import anyio
from mcp import ClientSession, StdioServerParameters, types
from mcp.client.stdio import stdio_client
from mcp.client.streamable_http import streamablehttp_client

CLIENT_INFO = types.Implementation(name="orchestria", version="1.0.0")
MAX_PAGES = 20


class McpError(Exception):
    """Base error. `retryable` is True only when nothing reached the server's tool/resource handlers."""

    retryable = False
    status = "error"


class McpUnreachable(McpError):
    retryable = True
    status = "unreachable"


class McpTimeout(McpError):
    status = "timeout"


@dataclass
class Endpoint:
    transport: str  # stdio | http
    command: str = ""
    args: list[str] = field(default_factory=list)
    env: dict[str, str] = field(default_factory=dict)
    url: str = ""
    headers: dict[str, str] = field(default_factory=dict)
    timeout: float = 30.0


def _loop_factory() -> asyncio.AbstractEventLoop:
    if sys.platform == "win32":
        return asyncio.ProactorEventLoop()  # subprocess support for stdio servers
    return asyncio.new_event_loop()


def _first_error(exc: BaseException) -> BaseException:
    while isinstance(exc, BaseExceptionGroup) and exc.exceptions:
        exc = exc.exceptions[0]
    return exc


def _describe(exc: BaseException) -> str:
    exc = _first_error(exc)
    text = str(exc).strip()
    return f"{type(exc).__name__}: {text}" if text else type(exc).__name__


async def _session_run(ep: Endpoint, op: Callable[[ClientSession, types.InitializeResult], Awaitable[Any]],
                       errlog) -> Any:
    phase = "connect"
    try:
        with anyio.fail_after(ep.timeout):
            if ep.transport == "stdio":
                params = StdioServerParameters(command=ep.command, args=list(ep.args), env=ep.env or None)
                transport = stdio_client(params, errlog=errlog)
            else:
                transport = streamablehttp_client(ep.url, headers=ep.headers or None, timeout=ep.timeout)
            async with transport as streams:
                read, write = streams[0], streams[1]
                async with ClientSession(read, write, read_timeout_seconds=timedelta(seconds=ep.timeout),
                                         client_info=CLIENT_INFO) as session:
                    init = await session.initialize()
                    phase = "operation"
                    return await op(session, init)
    except TimeoutError as exc:
        where = "connecting to" if phase == "connect" else "waiting for"
        err = McpTimeout(f"Timed out after {ep.timeout:g}s {where} the server.")
        err.retryable = phase == "connect"
        raise err from exc
    except McpError:
        raise
    except BaseException as exc:  # noqa: BLE001 - SDK/transport errors arrive as exception groups
        inner = _first_error(exc)
        if isinstance(inner, McpError):
            raise inner from exc
        if isinstance(inner, (KeyboardInterrupt, SystemExit)):
            raise
        cls = McpUnreachable if phase == "connect" else McpError
        raise cls(_describe(exc)) from exc


def _stderr_tail(errlog) -> str:
    try:
        errlog.flush()
        errlog.seek(0, os.SEEK_END)
        size = errlog.tell()
        errlog.seek(max(0, size - 1500))
        return errlog.read().decode("utf-8", "replace").strip()
    except (OSError, ValueError):
        return ""


def _run_isolated(ep: Endpoint, op) -> Any:
    with tempfile.TemporaryFile() as errlog, asyncio.Runner(loop_factory=_loop_factory) as runner:
        try:
            return runner.run(_session_run(ep, op, errlog))
        except McpError as exc:
            tail = _stderr_tail(errlog) if ep.transport == "stdio" else ""
            if tail and exc.retryable:
                exc.args = (f"{exc.args[0] if exc.args else exc}\nServer stderr: {tail[-600:]}",)
            raise


async def run(ep: Endpoint, op) -> Any:
    return await asyncio.to_thread(_run_isolated, ep, op)


# ------------------------------------------------------------- operations
def _dump(model: Any) -> Any:
    return model.model_dump(mode="json", exclude_none=True, by_alias=True) if model is not None else None


async def _all_pages(fetch, attr: str) -> list:
    items, cursor = [], None
    for _ in range(MAX_PAGES):
        result = await fetch(cursor)
        items += getattr(result, attr)
        cursor = result.nextCursor
        if not cursor:
            break
    return items


async def _discover(session: ClientSession, init: types.InitializeResult) -> dict:
    caps = init.capabilities
    tools = await _all_pages(lambda c: session.list_tools(cursor=c), "tools") if caps.tools else []
    resources, prompts = [], []
    if caps.resources:
        resources = await _all_pages(lambda c: session.list_resources(cursor=c), "resources")
    if caps.prompts:
        prompts = await _all_pages(lambda c: session.list_prompts(cursor=c), "prompts")
    return {
        "server": {"name": init.serverInfo.name, "version": init.serverInfo.version,
                   "protocol": init.protocolVersion, "capabilities": _dump(caps),
                   "instructions": (init.instructions or "")[:4000]},
        "tools": [{"name": t.name, "title": t.title or (t.annotations.title if t.annotations else None) or "",
                   "description": t.description or "", "input_schema": t.inputSchema or {"type": "object"},
                   "annotations": _dump(t.annotations) or {}} for t in tools],
        "resources": [{"uri": str(r.uri), "name": r.name, "title": r.title or "",
                       "description": r.description or "", "mime_type": r.mimeType or ""} for r in resources],
        "prompts": [{"name": p.name, "title": p.title or "", "description": p.description or "",
                     "arguments": [_dump(a) for a in (p.arguments or [])]} for p in prompts],
    }


def _content(blocks: list) -> list[dict]:
    out = []
    for b in blocks:
        if isinstance(b, types.TextContent):
            out.append({"type": "text", "text": b.text})
        elif isinstance(b, (types.ImageContent, types.AudioContent)):
            out.append({"type": b.type, "mime_type": b.mimeType, "data": b.data})
        elif isinstance(b, types.EmbeddedResource):
            r = b.resource
            out.append({"type": "resource", "uri": str(r.uri), "mime_type": r.mimeType or "",
                        "text": getattr(r, "text", None), "blob": getattr(r, "blob", None)})
        elif isinstance(b, types.ResourceLink):
            out.append({"type": "resource_link", "uri": str(b.uri), "name": b.name})
        else:
            out.append(_dump(b))
    return out


async def discover(ep: Endpoint) -> dict:
    return await run(ep, _discover)


async def ping(ep: Endpoint) -> int:
    async def op(session, _init):
        started = time.perf_counter()
        await session.send_ping()
        return round((time.perf_counter() - started) * 1000)

    return await run(ep, op)


async def call_tool(ep: Endpoint, name: str, arguments: dict) -> dict:
    async def op(session, _init):
        result = await session.call_tool(name, arguments)
        return {"is_error": bool(result.isError), "content": _content(result.content),
                "structured": result.structuredContent}

    return await run(ep, op)


async def read_resource(ep: Endpoint, uri: str) -> dict:
    async def op(session, _init):
        result = await session.read_resource(uri)
        return {"contents": [{"uri": str(c.uri), "mime_type": c.mimeType or "", "text": getattr(c, "text", None),
                              "blob": getattr(c, "blob", None)} for c in result.contents]}

    return await run(ep, op)


async def get_prompt(ep: Endpoint, name: str, arguments: dict[str, str]) -> dict:
    async def op(session, _init):
        result = await session.get_prompt(name, arguments or None)
        return {"description": result.description or "",
                "messages": [{"role": m.role, "content": _content([m.content])[0]} for m in result.messages]}

    return await run(ep, op)
