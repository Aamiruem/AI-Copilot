"""Tool permission policy: least-privilege per agent + human approval for risky actions."""
from ..config import settings

# Risk levels, from lowest to highest.
READ = "read"            # reads data, no side effects
WRITE = "write"          # changes data inside the copilot's own sandbox / database
EXECUTE = "execute"      # runs code
EXTERNAL = "external"    # affects the outside world (email, publishing, payments)
DESTRUCTIVE = "destructive"  # deletes or overwrites user data

RISK_ORDER = [READ, WRITE, EXECUTE, EXTERNAL, DESTRUCTIVE]


def needs_approval(tool) -> bool:
    """Approval-gated tools always need a human decision unless explicitly allow-listed."""
    return bool(tool.requires_approval) and tool.name not in settings.auto_approve_set


def agent_may_use(agent, tool_name: str) -> bool:
    return tool_name in agent.tools
