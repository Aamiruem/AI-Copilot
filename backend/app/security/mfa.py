"""Authenticator-app multi-factor authentication: TOTP (RFC 6238, SHA-1, 6 digits, 30 s) and recovery codes.

- The shared secret is encrypted at rest (security/secrets.py) and only shown once, during setup.
- A code is accepted for the current 30-second step +/- 1 (clock drift) and never twice: the last accepted step
  is stored, so a code that was observed cannot be replayed.
- Ten single-use recovery codes are generated when MFA is enabled; only their SHA-256 hashes are stored.
Works with Google Authenticator, Microsoft Authenticator, Authy, 1Password, Bitwarden and similar apps.
"""
import base64
import hashlib
import hmac
import io
import json
import secrets
import struct
import time
from urllib.parse import quote, urlencode

import segno

from ..config import settings
from .secrets import decrypt_map, encrypt_map

STEP_SECONDS = 30
DIGITS = 6
RECOVERY_COUNT = 10
_RECOVERY_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"  # no 0/o, 1/l/i


def new_secret() -> str:
    return base64.b32encode(secrets.token_bytes(20)).decode().rstrip("=")


def seal(secret: str) -> str:
    return encrypt_map({"totp": secret})


def unseal(token: str) -> str:
    return decrypt_map(token).get("totp", "") if token else ""


def _code_at(secret: str, step: int) -> str:
    key = base64.b32decode(secret + "=" * (-len(secret) % 8), casefold=True)
    digest = hmac.new(key, struct.pack(">Q", step), hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    value = (struct.unpack(">I", digest[offset:offset + 4])[0] & 0x7FFFFFFF) % 10 ** DIGITS
    return str(value).zfill(DIGITS)


def current_step(now: float | None = None) -> int:
    return int((time.time() if now is None else now) // STEP_SECONDS)


def code_for(secret: str, now: float | None = None) -> str:
    return _code_at(secret, current_step(now))


def verify_totp(secret: str, code: str, last_step: int, now: float | None = None, window: int = 1) -> int | None:
    """Return the matched time step (to store as the new last_step), or None. Rejects reuse of old steps."""
    code = "".join(ch for ch in code if ch.isdigit())
    if not secret or len(code) != DIGITS:
        return None
    step = current_step(now)
    for candidate in range(step - window, step + window + 1):
        if candidate > last_step and hmac.compare_digest(_code_at(secret, candidate), code):
            return candidate
    return None


def provisioning_uri(secret: str, account: str) -> str:
    issuer = settings.app_name
    label = quote(f"{issuer}:{account}")
    query = urlencode({"secret": secret, "issuer": issuer, "algorithm": "SHA1", "digits": DIGITS,
                       "period": STEP_SECONDS})
    return f"otpauth://totp/{label}?{query}"


def qr_svg(uri: str) -> str:
    """QR code of the provisioning URI as an inline SVG string (rendered by the browser, no third party)."""
    buf = io.BytesIO()
    segno.make(uri, error="m").save(buf, kind="svg", scale=5, border=2, xmldecl=False, svgns=True,
                                    dark="#0b1020", light="#ffffff")
    return buf.getvalue().decode()


# --------------------------------------------------------------- recovery codes
def _hash_recovery(code: str) -> str:
    normalized = code.strip().lower().replace("-", "").replace(" ", "")
    return hashlib.sha256(f"aamir-ai/recovery/v1:{normalized}".encode()).hexdigest()


def new_recovery_codes() -> tuple[list[str], str]:
    """Return (plain codes to show the user once, JSON of their hashes to store)."""
    codes = []
    for _ in range(RECOVERY_COUNT):
        raw = "".join(secrets.choice(_RECOVERY_ALPHABET) for _ in range(10))
        codes.append(f"{raw[:5]}-{raw[5:]}")
    return codes, json.dumps([_hash_recovery(c) for c in codes])


def use_recovery_code(stored: str, code: str) -> str | None:
    """If `code` is an unused recovery code, return the updated JSON (with it removed); else None."""
    try:
        hashes = json.loads(stored or "[]")
    except ValueError:
        return None
    target = _hash_recovery(code)
    for h in hashes:
        if hmac.compare_digest(h, target):
            return json.dumps([x for x in hashes if x != h])
    return None


def recovery_left(stored: str) -> int:
    try:
        return len(json.loads(stored or "[]"))
    except ValueError:
        return 0
