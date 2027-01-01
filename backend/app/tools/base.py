"""Tool registry. Every capability an agent can use is a registered, schema-described tool."""
from __future__ import annotations

import asyncio
import inspect
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from sqlalchemy.orm import Session

from ..security.policy import READ

MAX_OUTPUT_CHARS = 8000


class ToolError(Exception):
    """Raised by a tool for an expected, user-explainable failure."""


@dataclass
class ToolContext:
    db: Session
    user_id: str | None = None
    run_id: str | None = None
    conversation_id: str | None = None
    agent: str = "system"


@dataclass
class Tool:
    name: str
    description: str
    parameters: dict[str, Any]
    handler: Callable[..., Any]
    risk: str = READ
    requires_approval: bool = False
    category: str = "general"
    approval_check: Callable[[dict[str, Any]], bool] | None = None  # per-call override (see policy)

    def spec(self) -> dict[str, Any]:
        return {"name": self.name, "description": self.description, "parameters": self.parameters}

    def public(self) -> dict[str, Any]:
        from ..security.policy import needs_approval

        return {
            "name": self.name,
            "description": self.description,
            "risk": self.risk,
            "category": self.category,
            "requires_approval": needs_approval(self),
            "parameters": self.parameters,
        }


REGISTRY: dict[str, Tool] = {}


def schema(properties: dict[str, Any], required: list[str] | None = None) -> dict[str, Any]:
    return {"type": "object", "properties": properties, "required": required or [], "additionalProperties": False}


def register(name: str, description: str, parameters: dict[str, Any], *, risk: str = READ,
             requires_approval: bool = False, category: str = "general"):
    def decorator(fn: Callable[..., Any]):
        REGISTRY[name] = Tool(name, description, parameters, fn, risk, requires_approval, category)
        return fn

    return decorator


_TYPES = {"string": str, "integer": int, "number": (int, float), "boolean": bool, "object": dict, "array": list}


def validate_args(tool: Tool, args: dict[str, Any]) -> dict[str, Any]:
    props: dict[str, Any] = tool.parameters.get("properties", {})
    clean: dict[str, Any] = {}
    for key in tool.parameters.get("required", []):
        if key not in args or args[key] in (None, ""):
            raise ToolError(f"Missing required argument '{key}'.")
    for key, value in args.items():
        if key not in props:
            continue  # drop unknown arguments rather than passing them through
        expected = _TYPES.get(props[key].get("type", ""))
        if expected and not isinstance(value, expected):
            if props[key].get("type") == "integer" and isinstance(value, str) and value.lstrip("-").isdigit():
                value = int(value)
            elif props[key].get("type") == "string" and isinstance(value, (int, float)):
                value = str(value)
            else:
                raise ToolError(f"Argument '{key}' must be of type {props[key]['type']}.")
        if "enum" in props[key] and value not in props[key]["enum"]:
            raise ToolError(f"Argument '{key}' must be one of {props[key]['enum']}.")
        clean[key] = value
    return clean


def _check_account(tool: Tool, user_id: str) -> None:
    """Approving a call is not enough for everyone: accounts approve their own calls."""
    from .. import hosting
    from ..db import SessionLocal
    from ..models import User
    from ..security import guests
    from ..security.rbac import has

    with SessionLocal() as db:
        user = db.get(User, user_id) if user_id else None
        if user is not None and guests.is_guest(user):
            raise ToolError(guests.NEEDS_ACCOUNT)
        # online, code runs beside the server's own secrets, so it needs the role that may run commands there
        if tool.risk == "execute" and hosting.SERVERLESS and not has(user, "autopilot.exec"):
            raise ToolError("Running code on the online server needs the Developer or Admin role.")


async def invoke(tool: Tool, args: dict[str, Any], ctx: ToolContext) -> str:
    """Validate and run a tool. Raises ToolError for expected failures."""
    clean = validate_args(tool, args)
    if tool.risk in {"execute", "external"}:
        await asyncio.to_thread(_check_account, tool, ctx.user_id)
    if inspect.iscoroutinefunction(tool.handler):
        result = await tool.handler(ctx=ctx, **clean)
    else:
        result = await asyncio.to_thread(tool.handler, ctx=ctx, **clean)
    text = result if isinstance(result, str) else str(result)
    if len(text) > MAX_OUTPUT_CHARS:
        text = text[:MAX_OUTPUT_CHARS] + f"\n...[truncated {len(text) - MAX_OUTPUT_CHARS} chars]"
    return text
