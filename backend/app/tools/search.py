"""Agent access to universal search over the user's own records (with [type:id] references to cite)."""
from ..models import User
from .base import ToolError, register, schema


@register("search_workspace",
          "Search the user's own conversations, background tasks/jobs (incl. failure errors), reminders, documents, "
          "memories, agents and MCP tools. Understands filters like 'failed tasks from yesterday'. Cite results "
          "by their [type:id] reference.",
          schema({"query": {"type": "string", "description": "Natural-language query"},
                  "types": {"type": "string", "description": "Optional comma list: conversations,jobs,tasks,"
                                                             "knowledge,memories,agents,mcp"},
                  "status": {"type": "string", "description": "Optional job status filter, e.g. failed"}},
                 ["query"]),
          category="knowledge")
async def search_workspace(ctx, query: str, types: str = "", status: str = "") -> str:
    from ..services import search  # lazy: services.search imports the agents package, which imports tools

    user = ctx.db.get(User, ctx.user_id) if ctx.user_id else None
    if user is None:
        raise ToolError("Search needs a signed-in user.")
    kinds = [t.strip() for t in types.split(",") if t.strip()] or None
    data = await search.search(ctx.db, user, query, types=kinds, status=status or None, limit=10)
    return search.format_for_agent(data)
