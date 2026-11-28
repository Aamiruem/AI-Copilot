"""MCP connection management: discovery, permission checks, rate limits, retries, logs and health checks."""
import asyncio
import logging
import os
import time
from collections import defaultdict, deque
from datetime import UTC, datetime
from urllib.parse import urlparse

import jsonschema
from sqlalchemy.orm import Session

from ..config import settings
from ..db import SessionLocal
from ..models import McpCallLog, McpServer, McpTool, User, dumps, iso, loads, now_utc
from ..security.secrets import SecretsError, decrypt_map
from ..services.notifications import notify_admins
from . import client
from .client import Endpoint, McpError

log = logging.getLogger("copilot.mcp")
PREVIEW = 2000


class McpDenied(Exception):
    """Permission, configuration or validation problem: nothing was sent to the server."""

    def __init__(self, message: str, status: str = "denied", http_status: int = 403):
        super().__init__(message)
        self.status = status
        self.http_status = http_status


# ------------------------------------------------------------- validation
def launcher_name(command: str) -> str:
    base = os.path.basename(command.strip().strip('"')).lower()
    for ext in (".exe", ".cmd", ".bat", ".ps1"):
        if base.endswith(ext):
            return base[: -len(ext)]
    return base


def validate_target(transport: str, command: str, url: str) -> None:
    """Configuration rules shared by create/update and enforced again before every connection."""
    if transport == "stdio":
        if not settings.mcp_stdio_allowed:
            raise McpDenied("stdio MCP servers are disabled on this deployment (set MCP_ALLOW_STDIO=true).",
                            http_status=400)
        if not command.strip():
            raise McpDenied("A command is required for stdio servers.", http_status=422)
        if launcher_name(command) not in settings.mcp_allowed_command_set:
            allowed = ", ".join(sorted(settings.mcp_allowed_command_set))
            raise McpDenied(f"Launcher '{launcher_name(command)}' is not allowed. Allowed: {allowed} "
                            "(configure MCP_ALLOWED_COMMANDS).", http_status=422)
    elif transport == "http":
        parsed = urlparse(url.strip())
        if parsed.scheme not in ("http", "https") or not parsed.netloc:
            raise McpDenied("URL must be an http(s) URL, e.g. https://example.com/mcp", http_status=422)
        if settings.environment == "production" and parsed.scheme != "https" and parsed.hostname not in (
                "localhost", "127.0.0.1"):
            raise McpDenied("Remote MCP servers must use https in production.", http_status=422)
    else:
        raise McpDenied("transport must be 'stdio' or 'http'.", http_status=422)


def endpoint(server: McpServer) -> Endpoint:
    validate_target(server.transport, server.command, server.url)
    try:
        env, headers = decrypt_map(server.env_enc), decrypt_map(server.headers_enc)
    except SecretsError as exc:
        raise McpDenied(str(exc), status="error", http_status=409) from exc
    return Endpoint(transport=server.transport, command=server.command.strip(), args=loads(server.args, []),
                    env=env, url=server.url.strip(), headers=headers, timeout=float(server.timeout_seconds))


def can_see(server: McpServer, user: User | None) -> bool:
    from ..security.rbac import has

    return server.visibility == "all" or has(user, "mcp.manage")


# ----------------------------------------------------------- rate limiting
_windows: dict[str, deque[float]] = defaultdict(deque)


def _rate_limit(server: McpServer) -> None:
    window, now = _windows[server.id], time.monotonic()
    while window and now - window[0] > 60:
        window.popleft()
    if len(window) >= max(1, server.rate_limit_per_minute):
        raise McpDenied(f"Rate limit reached for '{server.name}' ({server.rate_limit_per_minute}/min). "
                        "Try again shortly.", status="rate_limited", http_status=429)
    window.append(now)


# -------------------------------------------------------------- execution
async def _with_retries(server: McpServer, op):
    attempts = 1 + max(0, server.max_retries)
    for attempt in range(attempts):
        try:
            return await op()
        except McpError as exc:
            if not exc.retryable or attempt == attempts - 1:
                raise
            await asyncio.sleep(min(4.0, 0.5 * 2 ** attempt))
    raise AssertionError("unreachable")


def _log(db: Session, server: McpServer | None, operation: str, target: str, *, user_id: str | None, actor: str,
         status: str, ms: int, arguments=None, output: str = "", error: str = "") -> McpCallLog:
    entry = McpCallLog(server_id=server.id if server else None, server_name=server.name if server else "",
                       operation=operation, target=target[:300], user_id=user_id, actor=actor[:50],
                       arguments=dumps(arguments)[:PREVIEW] if arguments is not None else "", status=status,
                       duration_ms=ms, output=output[:PREVIEW], error=error[:PREVIEW])
    db.add(entry)
    db.commit()
    return entry


def _mark(db: Session, server: McpServer, status: str, error: str = "", latency: int | None = None) -> None:
    server.status, server.last_error = status, error[:2000]
    server.last_checked_at = now_utc()
    if latency is not None:
        server.latency_ms = latency
    db.commit()


def result_text(result: dict) -> str:
    """Flatten tool-call content into text for agents and log previews."""
    parts = []
    for block in result.get("content", []):
        kind = block.get("type")
        if kind == "text":
            parts.append(block["text"])
        elif kind == "resource" and block.get("text"):
            parts.append(f"[resource {block['uri']}]\n{block['text']}")
        elif kind == "resource_link":
            parts.append(f"[resource link] {block.get('name', '')} {block['uri']}")
        else:
            parts.append(f"[{kind} content, {block.get('mime_type', '')}]")
    if not parts and result.get("structured") is not None:
        parts.append(dumps(result["structured"]))
    return "\n".join(parts) or "(no content)"


async def _execute(db: Session, server: McpServer, operation: str, target: str, op, *, user_id, actor,
                   arguments=None, rate_limited: bool = True):
    started = time.perf_counter()
    try:
        if not server.enabled:
            raise McpDenied(f"MCP server '{server.name}' is disabled.", http_status=409)
        ep = endpoint(server)
        if rate_limited:
            _rate_limit(server)
        result = await _with_retries(server, lambda: op(ep))
    except McpDenied as exc:
        _log(db, server, operation, target, user_id=user_id, actor=actor, status=exc.status,
             ms=round((time.perf_counter() - started) * 1000), arguments=arguments, error=str(exc))
        raise
    except McpError as exc:
        ms = round((time.perf_counter() - started) * 1000)
        _log(db, server, operation, target, user_id=user_id, actor=actor, status=exc.status, ms=ms,
             arguments=arguments, error=str(exc))
        if exc.retryable or exc.status == "timeout":
            _mark(db, server, "offline" if exc.retryable else "error", str(exc))
        raise
    ms = round((time.perf_counter() - started) * 1000)
    return result, ms


async def refresh(db: Session, server: McpServer, *, user_id: str | None, actor: str = "user") -> dict:
    """Connect, discover tools/resources/prompts and sync them. Existing tool permissions are preserved."""
    data, ms = await _execute(db, server, "discover", server.name, client.discover, user_id=user_id, actor=actor,
                              rate_limited=False)
    existing = {t.name: t for t in server.tools}
    seen = set()
    for t in data["tools"]:
        seen.add(t["name"])
        row = existing.get(t["name"])
        if row is None:
            row = McpTool(server_id=server.id, name=t["name"][:200])
            db.add(row)
        row.title, row.description = t["title"][:200], t["description"]
        row.input_schema, row.annotations = dumps(t["input_schema"]), dumps(t["annotations"])
        row.discovered_at = now_utc()
    for name, row in existing.items():
        if name not in seen:
            db.delete(row)
    server.server_info = dumps(data["server"])
    server.resources, server.prompts = dumps(data["resources"]), dumps(data["prompts"])
    server.updated_at = now_utc()
    _mark(db, server, "online")  # latency_ms is set only by pings
    _log(db, server, "discover", server.name, user_id=user_id, actor=actor, status="ok", ms=ms,
         output=f"{len(data['tools'])} tools, {len(data['resources'])} resources, {len(data['prompts'])} prompts")
    db.refresh(server)
    return {"tools": len(data["tools"]), "resources": len(data["resources"]), "prompts": len(data["prompts"]),
            "added": sorted(seen - set(existing)), "removed": sorted(set(existing) - seen), "ms": ms}


async def check_health(db: Session, server: McpServer, *, user_id: str | None = None, actor: str = "system") -> dict:
    previous = server.status
    try:
        latency, _ = await _execute(db, server, "ping", server.name, client.ping, user_id=user_id, actor=actor,
                                    rate_limited=False)
    except (McpDenied, McpError) as exc:
        status = "offline" if isinstance(exc, McpError) and exc.retryable else "error"
        _mark(db, server, status, str(exc))
        if previous == "online":  # alert on the transition only, not on every failed check
            notify_admins(db, "mcp.offline", f"MCP server offline: {server.name}", str(exc), link="mcp",
                          permission="mcp.manage")
        return {"status": status, "error": str(exc)}
    _mark(db, server, "online", latency=latency)
    return {"status": "online", "latency_ms": latency}


def find_tool(server: McpServer, name: str) -> McpTool:
    tool = next((t for t in server.tools if t.name == name), None)
    if tool is None:
        raise McpDenied(f"Tool '{name}' is not registered on '{server.name}'. Refresh the server to discover tools.",
                        http_status=404)
    return tool


def validate_arguments(tool: McpTool, arguments: dict) -> None:
    schema = loads(tool.input_schema, {}) or {"type": "object"}
    try:
        jsonschema.validate(arguments, schema)
    except jsonschema.ValidationError as exc:
        where = "/".join(str(p) for p in exc.absolute_path) or "arguments"
        raise McpDenied(f"Invalid arguments for '{tool.name}' at {where}: {exc.message}", status="denied",
                        http_status=422) from exc
    except jsonschema.SchemaError:
        pass  # a server publishing a broken schema should not block calls; the server validates too


async def call(db: Session, server: McpServer, tool_name: str, arguments: dict, *, user: User | None,
               actor: str = "user") -> dict:
    """Permission-checked, validated, rate-limited, logged tool call."""
    user_id = user.id if user else None
    try:
        if not can_see(server, user):
            raise McpDenied(f"You do not have access to MCP server '{server.name}'.", http_status=403)
        tool = find_tool(server, tool_name)
        if not tool.enabled:
            raise McpDenied(f"Tool '{tool_name}' is disabled by an administrator.", http_status=403)
        validate_arguments(tool, arguments)
    except McpDenied as exc:
        _log(db, server, "tool", tool_name, user_id=user_id, actor=actor, status=exc.status, ms=0,
             arguments=arguments, error=str(exc))
        raise
    result, ms = await _execute(db, server, "tool", tool_name, lambda ep: client.call_tool(ep, tool_name, arguments),
                                user_id=user_id, actor=actor, arguments=arguments)
    text = result_text(result)
    _log(db, server, "tool", tool_name, user_id=user_id, actor=actor, status="error" if result["is_error"] else "ok",
         ms=ms, arguments=arguments, output=text, error=text if result["is_error"] else "")
    if server.status != "online":
        _mark(db, server, "online")  # latency_ms is set only by pings
    return {**result, "text": text, "ms": ms}


async def read_resource(db: Session, server: McpServer, uri: str, *, user: User | None) -> dict:
    if not can_see(server, user):
        raise McpDenied(f"You do not have access to MCP server '{server.name}'.")
    result, ms = await _execute(db, server, "resource", uri, lambda ep: client.read_resource(ep, uri),
                                user_id=user.id if user else None, actor="user")
    _log(db, server, "resource", uri, user_id=user.id if user else None, actor="user", status="ok", ms=ms,
         output=f"{len(result['contents'])} content item(s)")
    return {**result, "ms": ms}


async def get_prompt(db: Session, server: McpServer, name: str, arguments: dict[str, str], *,
                     user: User | None) -> dict:
    if not can_see(server, user):
        raise McpDenied(f"You do not have access to MCP server '{server.name}'.")
    result, ms = await _execute(db, server, "prompt", name, lambda ep: client.get_prompt(ep, name, arguments),
                                user_id=user.id if user else None, actor="user", arguments=arguments)
    _log(db, server, "prompt", name, user_id=user.id if user else None, actor="user", status="ok", ms=ms,
         arguments=arguments, output=f"{len(result['messages'])} message(s)")
    return {**result, "ms": ms}


# ----------------------------------------------------------- presentation
def server_dict(s: McpServer, *, detail: bool = False, admin: bool = False) -> dict:
    info = loads(s.server_info, {})
    data = {
        "id": s.id, "name": s.name, "description": s.description, "transport": s.transport,
        "enabled": s.enabled, "visibility": s.visibility, "status": s.status, "last_error": s.last_error,
        "latency_ms": s.latency_ms, "last_checked_at": iso(s.last_checked_at),
        "server_name": info.get("name", ""), "server_version": info.get("version", ""),
        "protocol": info.get("protocol", ""),
        "tool_count": len(s.tools), "enabled_tool_count": sum(t.enabled for t in s.tools),
        "resource_count": len(loads(s.resources, [])), "prompt_count": len(loads(s.prompts, [])),
        "timeout_seconds": s.timeout_seconds, "max_retries": s.max_retries,
        "rate_limit_per_minute": s.rate_limit_per_minute, "created_at": iso(s.created_at),
        "updated_at": iso(s.updated_at),
    }
    if admin:  # launch details and secret *names* only, never secret values
        data |= {"command": s.command, "args": loads(s.args, []), "url": s.url}
        try:
            data |= {"env_keys": sorted(decrypt_map(s.env_enc)), "header_keys": sorted(decrypt_map(s.headers_enc)),
                     "secrets_error": ""}
        except SecretsError as exc:
            data |= {"env_keys": [], "header_keys": [], "secrets_error": str(exc)}
    if detail:
        data |= {"instructions": info.get("instructions", ""), "capabilities": info.get("capabilities", {}),
                 "tools": [tool_dict(t) for t in s.tools], "resources": loads(s.resources, []),
                 "prompts": loads(s.prompts, [])}
    return data


def tool_dict(t: McpTool) -> dict:
    return {"id": t.id, "server_id": t.server_id, "name": t.name, "title": t.title, "description": t.description,
            "input_schema": loads(t.input_schema, {}), "annotations": loads(t.annotations, {}),
            "enabled": t.enabled, "requires_approval": t.requires_approval, "discovered_at": iso(t.discovered_at)}


def log_dict(e: McpCallLog) -> dict:
    return {"id": e.id, "server_id": e.server_id, "server_name": e.server_name, "operation": e.operation,
            "target": e.target, "actor": e.actor, "user_id": e.user_id, "arguments": e.arguments,
            "status": e.status, "duration_ms": e.duration_ms, "output": e.output, "error": e.error,
            "created_at": iso(e.created_at)}


# --------------------------------------------------------- health monitor
class HealthMonitor:
    """Periodically pings every enabled server so the dashboard shows real connection status."""

    def __init__(self) -> None:
        self._task: asyncio.Task | None = None

    async def start(self) -> None:
        if settings.mcp_health_interval_seconds > 0 and self._task is None:
            self._task = asyncio.create_task(self._loop(), name="mcp-health")

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None

    async def run_once(self) -> int:
        with SessionLocal() as db:
            servers = db.query(McpServer).filter(McpServer.enabled.is_(True)).all()
            for server in servers:
                try:
                    await check_health(db, server)
                except Exception:  # noqa: BLE001 - one bad server must not stop monitoring
                    log.exception("Health check failed for MCP server %s", server.name)
            return len(servers)

    async def _loop(self) -> None:
        await asyncio.sleep(5)
        while True:
            started = datetime.now(UTC)
            try:
                await self.run_once()
            except Exception:  # noqa: BLE001
                log.exception("MCP health monitor iteration failed")
            elapsed = (datetime.now(UTC) - started).total_seconds()
            await asyncio.sleep(max(10.0, settings.mcp_health_interval_seconds - elapsed))


monitor = HealthMonitor()
