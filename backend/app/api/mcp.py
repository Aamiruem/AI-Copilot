"""MCP server management: connections, discovery, tool permissions, execution, resources, prompts and logs."""
import re
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..mcp import service
from ..mcp.client import McpError
from ..mcp.service import McpDenied
from ..models import McpCallLog, McpServer, McpTool, User, dumps, now_utc
from ..security.auth import current_user
from ..security.rbac import has, require
from ..security.secrets import SecretsError, decrypt_map, encrypt_map
from ..services.audit import record

router = APIRouter(prefix="/api/mcp", tags=["mcp"])

NAME_RE = r"^[A-Za-z0-9][A-Za-z0-9 _.\-]{0,79}$"
KEY_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_\-]{0,99}$")


def _check_keys(values: dict[str, str] | None, what: str) -> dict[str, str] | None:
    if values is None:
        return None
    for key, value in values.items():
        if not KEY_RE.match(key):
            raise ValueError(f"Invalid {what} name '{key}'.")
        if len(value) > 4000:
            raise ValueError(f"{what} '{key}' is too long.")
    return values


class ServerBase(BaseModel):
    description: str = Field(default="", max_length=1000)
    command: str = Field(default="", max_length=300)
    args: list[str] = Field(default_factory=list, max_length=50)
    url: str = Field(default="", max_length=500)
    enabled: bool = True
    visibility: Literal["all", "admin"] = "all"
    timeout_seconds: int = Field(default=30, ge=1, le=300)
    max_retries: int = Field(default=1, ge=0, le=5)
    rate_limit_per_minute: int = Field(default=60, ge=1, le=1000)


class ServerCreate(ServerBase):
    name: str = Field(pattern=NAME_RE)
    transport: Literal["stdio", "http"]
    env: dict[str, str] = Field(default_factory=dict)
    headers: dict[str, str] = Field(default_factory=dict)

    @field_validator("env")
    @classmethod
    def _valid_env(cls, value):
        return _check_keys(value, "environment variable")

    @field_validator("headers")
    @classmethod
    def _valid_headers(cls, value):
        return _check_keys(value, "header")


class ServerUpdate(BaseModel):
    name: str | None = Field(default=None, pattern=NAME_RE)
    description: str | None = Field(default=None, max_length=1000)
    transport: Literal["stdio", "http"] | None = None
    command: str | None = Field(default=None, max_length=300)
    args: list[str] | None = Field(default=None, max_length=50)
    url: str | None = Field(default=None, max_length=500)
    enabled: bool | None = None
    visibility: Literal["all", "admin"] | None = None
    timeout_seconds: int | None = Field(default=None, ge=1, le=300)
    max_retries: int | None = Field(default=None, ge=0, le=5)
    rate_limit_per_minute: int | None = Field(default=None, ge=1, le=1000)
    # Secret maps replace the stored set. An empty-string value keeps the currently stored value for that key.
    env: dict[str, str] | None = None
    headers: dict[str, str] | None = None

    @field_validator("env")
    @classmethod
    def _valid_env(cls, value):
        return _check_keys(value, "environment variable")

    @field_validator("headers")
    @classmethod
    def _valid_headers(cls, value):
        return _check_keys(value, "header")


class ToolUpdate(BaseModel):
    enabled: bool | None = None
    requires_approval: bool | None = None


class ToolCall(BaseModel):
    arguments: dict[str, Any] = Field(default_factory=dict)


class ResourceRead(BaseModel):
    uri: str = Field(min_length=1, max_length=2000)


class PromptGet(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    arguments: dict[str, str] = Field(default_factory=dict)


def _denied(exc: McpDenied) -> HTTPException:
    return HTTPException(exc.http_status, str(exc))


def _failed(exc: McpError) -> HTTPException:
    return HTTPException(504 if exc.status == "timeout" else 502, str(exc))


def _server(db: Session, server_id: str, user: User) -> McpServer:
    server = db.get(McpServer, server_id)
    if server is None or not service.can_see(server, user):
        raise HTTPException(404, "MCP server not found.")
    return server


def _merge_secrets(stored_token: str, incoming: dict[str, str]) -> str:
    try:
        stored = decrypt_map(stored_token)
    except SecretsError:
        stored = {}
    merged = {k: (v if v != "" else stored.get(k, "")) for k, v in incoming.items()}
    return encrypt_map({k: v for k, v in merged.items() if v != ""})


# ------------------------------------------------------------------ servers
@router.get("/config")
def mcp_config(user: User = Depends(current_user)):
    return {"stdio_allowed": settings.mcp_stdio_allowed, "allowed_commands": sorted(settings.mcp_allowed_command_set),
            "health_interval_seconds": settings.mcp_health_interval_seconds, "is_admin": has(user, "mcp.manage"),
            "transports": ["stdio", "http"] if settings.mcp_stdio_allowed else ["http"]}


@router.get("/servers")
def list_servers(user: User = Depends(current_user), db: Session = Depends(get_db)):
    servers = db.query(McpServer).order_by(McpServer.name).all()
    admin = has(user, "mcp.manage")
    return [service.server_dict(s, admin=admin) for s in servers if service.can_see(s, user)]


@router.post("/servers", status_code=201)
def create_server(req: ServerCreate, admin: User = Depends(require("mcp.manage")), db: Session = Depends(get_db)):
    try:
        service.validate_target(req.transport, req.command, req.url)
        server = McpServer(name=req.name.strip(), description=req.description, transport=req.transport,
                           command=req.command.strip() if req.transport == "stdio" else "",
                           args=dumps(req.args if req.transport == "stdio" else []),
                           url=req.url.strip() if req.transport == "http" else "",
                           env_enc=encrypt_map({k: v for k, v in req.env.items() if v}),
                           headers_enc=encrypt_map({k: v for k, v in req.headers.items() if v}),
                           enabled=req.enabled, visibility=req.visibility, timeout_seconds=req.timeout_seconds,
                           max_retries=req.max_retries, rate_limit_per_minute=req.rate_limit_per_minute,
                           created_by=admin.id)
    except McpDenied as exc:
        raise _denied(exc) from exc
    except SecretsError as exc:
        raise HTTPException(409, str(exc)) from exc
    db.add(server)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, f"An MCP server named '{req.name}' already exists.") from exc
    record(db, "mcp.server.created", f"name={server.name}; transport={server.transport}", actor="user",
           user_id=admin.id)
    return service.server_dict(server, detail=True, admin=True)


@router.get("/servers/{server_id}")
def get_server(server_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return service.server_dict(_server(db, server_id, user), detail=True, admin=has(user, "mcp.manage"))


@router.patch("/servers/{server_id}")
def update_server(server_id: str, req: ServerUpdate, admin: User = Depends(require("mcp.manage")),
                  db: Session = Depends(get_db)):
    server = _server(db, server_id, admin)
    changes = req.model_dump(exclude_unset=True)
    transport = changes.get("transport", server.transport)
    command = changes.get("command", server.command)
    url = changes.get("url", server.url)
    try:
        service.validate_target(transport, command, url)
        if "env" in changes:
            server.env_enc = _merge_secrets(server.env_enc, changes.pop("env") or {})
        if "headers" in changes:
            server.headers_enc = _merge_secrets(server.headers_enc, changes.pop("headers") or {})
    except McpDenied as exc:
        raise _denied(exc) from exc
    except SecretsError as exc:
        raise HTTPException(409, str(exc)) from exc
    if "args" in changes:
        changes["args"] = dumps(changes["args"] or [])
    for key, value in changes.items():
        setattr(server, key, value.strip() if isinstance(value, str) and key in ("name", "command", "url") else value)
    server.updated_at = now_utc()
    if {"transport", "command", "args", "url"} & set(req.model_dump(exclude_unset=True)):
        server.status = "unknown"
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, f"An MCP server named '{req.name}' already exists.") from exc
    record(db, "mcp.server.updated", f"name={server.name}; fields={','.join(sorted(req.model_fields_set))}",
           actor="user", user_id=admin.id)
    return service.server_dict(server, detail=True, admin=True)


@router.delete("/servers/{server_id}", status_code=204)
def delete_server(server_id: str, admin: User = Depends(require("mcp.manage")), db: Session = Depends(get_db)):
    server = _server(db, server_id, admin)
    name = server.name
    db.delete(server)
    db.commit()
    record(db, "mcp.server.deleted", f"name={name}", actor="user", user_id=admin.id)


@router.post("/servers/{server_id}/refresh")
async def refresh_server(server_id: str, admin: User = Depends(require("mcp.manage")), db: Session = Depends(get_db)):
    server = _server(db, server_id, admin)
    try:
        summary = await service.refresh(db, server, user_id=admin.id)
    except McpDenied as exc:
        raise _denied(exc) from exc
    except McpError as exc:
        raise _failed(exc) from exc
    return {"summary": summary, "server": service.server_dict(server, detail=True, admin=True)}


@router.post("/servers/{server_id}/ping")
async def ping_server(server_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    server = _server(db, server_id, user)
    result = await service.check_health(db, server, user_id=user.id, actor="user")
    return {**result, "server": service.server_dict(server, admin=has(user, "mcp.manage"))}


@router.post("/health-check")
async def check_all(admin: User = Depends(require("mcp.manage"))):
    checked = await service.monitor.run_once()
    return {"checked": checked}


# -------------------------------------------------------------------- tools
@router.get("/tools")
def list_tools(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Every tool the current user may call, across enabled servers."""
    out = []
    for server in db.query(McpServer).filter(McpServer.enabled.is_(True)).order_by(McpServer.name):
        if service.can_see(server, user):
            out += [{**service.tool_dict(t), "server_name": server.name, "server_status": server.status}
                    for t in server.tools if t.enabled]
    return out


@router.patch("/tools/{tool_id}")
def update_tool(tool_id: str, req: ToolUpdate, admin: User = Depends(require("mcp.manage")), db: Session = Depends(get_db)):
    tool = db.get(McpTool, tool_id)
    if tool is None:
        raise HTTPException(404, "Tool not found.")
    for key, value in req.model_dump(exclude_unset=True).items():
        setattr(tool, key, value)
    db.commit()
    server = db.get(McpServer, tool.server_id)
    record(db, "mcp.tool.permissions", f"server={server.name if server else '?'}; tool={tool.name}; "
           f"enabled={tool.enabled}; requires_approval={tool.requires_approval}", actor="user", user_id=admin.id)
    return service.tool_dict(tool)


@router.post("/servers/{server_id}/tools/{tool_name}/call")
async def call_tool(server_id: str, tool_name: str, req: ToolCall, user: User = Depends(current_user),
                    db: Session = Depends(get_db)):
    """Direct, user-initiated tool execution (the user's click is the authorization)."""
    server = _server(db, server_id, user)
    try:
        return await service.call(db, server, tool_name, req.arguments, user=user, actor="user")
    except McpDenied as exc:
        raise _denied(exc) from exc
    except McpError as exc:
        raise _failed(exc) from exc


@router.post("/servers/{server_id}/resources/read")
async def read_resource(server_id: str, req: ResourceRead, user: User = Depends(current_user),
                        db: Session = Depends(get_db)):
    server = _server(db, server_id, user)
    try:
        return await service.read_resource(db, server, req.uri, user=user)
    except McpDenied as exc:
        raise _denied(exc) from exc
    except McpError as exc:
        raise _failed(exc) from exc


@router.post("/servers/{server_id}/prompts/get")
async def get_prompt(server_id: str, req: PromptGet, user: User = Depends(current_user),
                     db: Session = Depends(get_db)):
    server = _server(db, server_id, user)
    try:
        return await service.get_prompt(db, server, req.name, req.arguments, user=user)
    except McpDenied as exc:
        raise _denied(exc) from exc
    except McpError as exc:
        raise _failed(exc) from exc


# --------------------------------------------------------------------- logs
@router.get("/logs")
def logs(server_id: str | None = None, status: str | None = Query(default=None, max_length=20),
         limit: int = Query(default=100, ge=1, le=500), user: User = Depends(current_user),
         db: Session = Depends(get_db)):
    q = db.query(McpCallLog)
    if not has(user, "mcp.manage"):
        q = q.filter(McpCallLog.user_id == user.id)
    if server_id:
        q = q.filter(McpCallLog.server_id == server_id)
    if status:
        q = q.filter(McpCallLog.status == status)
    return [service.log_dict(e) for e in q.order_by(McpCallLog.created_at.desc()).limit(limit)]
