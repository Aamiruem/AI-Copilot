"""API-key authentication for REST and WebSocket endpoints."""
import secrets

from fastapi import Header, HTTPException, status

from ..config import settings


def verify_key(candidate: str | None) -> bool:
    if not settings.api_key_configured or not candidate:
        return False
    return secrets.compare_digest(candidate.encode(), settings.app_api_key.encode())


async def require_api_key(x_api_key: str | None = Header(default=None)) -> str:
    if not settings.api_key_configured:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "Server not configured: set a strong APP_API_KEY in backend/.env and restart.",
        )
    if not verify_key(x_api_key):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid or missing API key.")
    return x_api_key  # type: ignore[return-value]
