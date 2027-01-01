"""Role-based access control: five roles and the permissions each one grants (enforced server-side)."""
from fastapi import Depends, HTTPException, status

from ..models import User

ROLES = ("super_admin", "admin", "developer", "operator", "user")
ROLE_LABELS = {
    "super_admin": "Super Admin",
    "admin": "Admin",
    "developer": "Developer",
    "operator": "Agent Operator",
    "user": "User",
    "guest": "Guest",  # no account (security/guests.py); never assigned by hand, so not in ROLES
}
PRIVILEGED = {"super_admin", "admin"}  # only a Super Admin may grant, change or revoke these

PERMISSIONS: dict[str, set[str]] = {
    "users.view": {"super_admin", "admin"},
    "users.manage": {"super_admin", "admin"},  # enable/disable accounts, assign non-privileged roles
    "roles.assign_privileged": {"super_admin"},  # grant or revoke Admin / Super Admin
    "signin.manage": {"super_admin"},  # who sends sign-in codes, and Google sign-in
    "system.view": {"super_admin", "admin"},  # system status, all-user audit log
    "system.control": {"super_admin", "admin"},  # emergency stop / resume, circuit breaker resets
    "agents.manage": {"super_admin", "admin", "developer", "operator"},  # enable / disable agents
    "models.manage": {"super_admin", "admin", "developer"},  # per-agent models, live model checks
    "mcp.manage": {"super_admin", "admin", "developer"},  # MCP servers, tool permissions, all MCP logs
    "content.manage": {"super_admin", "admin"},  # blog posts and the contact inbox of the public website
    "cyber.approve": {"super_admin", "admin"},  # approve private-network test targets; cyber policy
    "autopilot.exec": {"super_admin", "admin", "developer"},  # run generated projects' commands on this server
    "desktop.agents": {"super_admin", "admin", "developer"},  # drive Jiwa and Freefall on this PC (local only)
}


def has(user: User | None, permission: str) -> bool:
    return user is not None and user.role in PERMISSIONS.get(permission, set())


def permissions_for(role: str) -> list[str]:
    return sorted(p for p, roles in PERMISSIONS.items() if role in roles)


def assignable_roles(actor: User) -> list[str]:
    if has(actor, "roles.assign_privileged"):
        return list(ROLES)
    if has(actor, "users.manage"):
        return [r for r in ROLES if r not in PRIVILEGED]
    return []


def require(permission: str):
    """FastAPI dependency: the signed-in user must hold `permission`."""
    from .auth import current_user  # local import: auth imports models only, avoid a cycle at import time

    async def dependency(user: User = Depends(current_user)) -> User:
        if not has(user, permission):
            raise HTTPException(status.HTTP_403_FORBIDDEN, f"Your role does not allow this ({permission}).")
        return user

    return dependency
