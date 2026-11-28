"""Agent access to connected MCP servers, through the same permission, approval and logging path as the UI."""
from ..db import SessionLocal
from ..mcp import service
from ..mcp.client import McpError
from ..mcp.service import McpDenied
from ..models import McpServer, User, loads
from ..security.policy import EXTERNAL
from .base import REGISTRY, ToolError, register, schema


@register("mcp_list_tools", "List the tools available on connected MCP servers (name, purpose, arguments).",
          schema({"server": {"type": "string", "description": "Optional server name to filter by"}}),
          category="mcp")
def mcp_list_tools(ctx, server: str = "") -> str:
    user = ctx.db.get(User, ctx.user_id) if ctx.user_id else None
    q = ctx.db.query(McpServer).filter(McpServer.enabled.is_(True))
    if server:
        q = q.filter(McpServer.name == server)
    lines = []
    for s in q.order_by(McpServer.name):
        if not service.can_see(s, user):
            continue
        for t in s.tools:
            if not t.enabled:
                continue
            props = loads(t.input_schema, {}).get("properties", {})
            required = set(loads(t.input_schema, {}).get("required", []))
            args = ", ".join(f"{k}{'*' if k in required else ''}:{v.get('type', 'any')}" for k, v in props.items())
            gate = " [needs approval]" if t.requires_approval else ""
            lines.append(f"- server={s.name} tool={t.name}{gate} ({s.status}): {t.description[:200]} | args: {args}")
    return "\n".join(lines) or "No MCP tools are available. An administrator can connect servers on the MCP page."


def _requires_approval(args: dict) -> bool:
    """Per-tool admin setting; unknown servers/tools are treated as approval-required."""
    with SessionLocal() as db:
        server = db.query(McpServer).filter(McpServer.name == str(args.get("server", ""))).first()
        tool = next((t for t in server.tools if t.name == args.get("tool")), None) if server else None
        return True if tool is None else bool(tool.requires_approval)


@register("mcp_call", "Call a tool on a connected MCP server. Use mcp_list_tools first to see names and arguments.",
          schema({"server": {"type": "string", "description": "MCP server name"},
                  "tool": {"type": "string", "description": "Tool name on that server"},
                  "arguments": {"type": "object", "description": "Arguments matching the tool's input schema"}},
                 ["server", "tool"]),
          risk=EXTERNAL, requires_approval=True, category="mcp")
async def mcp_call(ctx, server: str, tool: str, arguments: dict | None = None) -> str:
    user = ctx.db.get(User, ctx.user_id) if ctx.user_id else None
    row = ctx.db.query(McpServer).filter(McpServer.name == server).first()
    if row is None or not service.can_see(row, user):
        raise ToolError(f"MCP server '{server}' not found. Use mcp_list_tools to see available servers.")
    try:
        result = await service.call(ctx.db, row, tool, arguments or {}, user=user, actor=ctx.agent)
    except McpDenied as exc:
        raise ToolError(str(exc)) from exc
    except McpError as exc:
        raise ToolError(f"MCP server '{server}' failed: {exc}") from exc
    if result["is_error"]:
        return f"ERROR (reported by MCP tool '{tool}'): {result['text']}"
    return result["text"]


REGISTRY["mcp_call"].approval_check = _requires_approval
