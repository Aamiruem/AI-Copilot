"""Encryption at rest for stored secrets (MCP server env vars and HTTP headers).

Fernet (AES-128-CBC + HMAC-SHA256). The key comes from SECRETS_KEY, or is derived from JWT_SECRET.
Rotating that value makes previously stored secrets unreadable: they must be entered again.
"""
import base64
import hashlib
import json

from cryptography.fernet import Fernet, InvalidToken

from ..config import settings


class SecretsError(Exception):
    pass


def _fernet() -> Fernet:
    material = settings.secrets_key or settings.jwt_secret
    if len(material) < 32:
        raise SecretsError("Set JWT_SECRET (or SECRETS_KEY), 32+ characters, before storing secrets.")
    # The "aamir-ai/..." label is an internal key-derivation constant: changing it would make stored secrets unreadable.
    key = base64.urlsafe_b64encode(hashlib.sha256(b"aamir-ai/secrets/v1:" + material.encode()).digest())
    return Fernet(key)


def encrypt_map(values: dict[str, str]) -> str:
    if not values:
        return ""
    return _fernet().encrypt(json.dumps(values).encode()).decode()


def decrypt_map(token: str) -> dict[str, str]:
    if not token:
        return {}
    try:
        return json.loads(_fernet().decrypt(token.encode()))
    except InvalidToken as exc:
        raise SecretsError("Stored secrets cannot be decrypted (the secret key changed). Re-enter them.") from exc
