"""Tool permission policy: least-privilege per agent + human approval for risky actions."""
from ..config import settings

# Risk levels, from lowest to highest.
READ = "read"            # reads data, no side effects
WRITE = "write"          # changes data inside the copilot's own sandbox / database
EXECUTE = "execute"      # runs code
EXTERNAL = "external"    # affects the outside world (email, publishing, payments)
DESTRUCTIVE = "destructive"  # deletes or overwrites user data

RISK_ORDER = [READ, WRITE, EXECUTE, EXTERNAL, DESTRUCTIVE]


def needs_approval(tool, args: dict | None = None) -> bool:
    """Approval-gated tools always need a human decision unless explicitly allow-listed.

    Tools whose risk depends on the call (e.g. `mcp_call`, where each MCP tool has its own admin-set
    approval flag) provide `approval_check(args)`; it can only be consulted when arguments are known.
    """
    if tool.name in settings.auto_approve_set:
        return False
    check = getattr(tool, "approval_check", None)
    if check is not None and args is not None:
        return bool(check(args))
    return bool(tool.requires_approval)


def agent_may_use(agent, tool_name: str) -> bool:
    return tool_name in agent.tools
