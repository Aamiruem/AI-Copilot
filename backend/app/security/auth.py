"""Authentication: Argon2 password hashing, short-lived JWT access tokens, rotating refresh tokens.

Refresh tokens are random opaque strings stored as SHA-256 hashes. Each use issues a new token in
the same *family* and revokes the old one; presenting an already-revoked token is treated as theft
and revokes the entire family (RFC 6819 §5.2.2.3 style reuse detection).
"""
import hashlib
import secrets
from datetime import UTC, datetime, timedelta

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..models import RefreshToken, User, new_id
from . import guests

ALGORITHM = "HS256"
_hasher = PasswordHasher()  # argon2id with library-recommended parameters
_bearer = HTTPBearer(auto_error=False)


class AuthError(Exception):
    pass


# ------------------------------------------------------------- passwords
def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, hashed: str) -> bool:
    try:
        return _hasher.verify(hashed, password)
    except (VerificationError, InvalidHashError):
        return False


def password_problems(password: str) -> str | None:
    if len(password) < 10:
        return "Password must be at least 10 characters."
    if password.isdigit() or password.isalpha():
        return "Password must mix letters with numbers or symbols."
    return None


# --------------------------------------------------------------- tokens
def _require_secret() -> str:
    if not settings.auth_configured:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE,
                            "Server not configured: set JWT_SECRET (32+ chars) in backend/.env and restart.")
    return settings.jwt_secret


def create_access_token(user: User) -> str:
    now = datetime.now(UTC)
    payload = {"sub": user.id, "role": user.role, "iat": now, "nbf": now,
               "exp": now + timedelta(minutes=settings.access_token_minutes), "typ": "access"}
    return jwt.encode(payload, _require_secret(), algorithm=ALGORITHM)


def decode_access_token(token: str, typ: str = "access") -> dict:
    try:
        payload = jwt.decode(token, _require_secret(), algorithms=[ALGORITHM], options={"require": ["exp", "sub"]})
    except jwt.PyJWTError as exc:
        raise AuthError("Invalid or expired token.") from exc
    if payload.get("typ") != typ:
        raise AuthError("Wrong token type.")
    return payload


MFA_TOKEN_MINUTES = 5


def create_mfa_token(user: User, method: str) -> str:
    """Short-lived proof that the first factor succeeded. It is NOT an access token (typ differs)."""
    now = datetime.now(UTC)
    payload = {"sub": user.id, "typ": "mfa", "amr": method, "iat": now,
               "exp": now + timedelta(minutes=MFA_TOKEN_MINUTES)}
    return jwt.encode(payload, _require_secret(), algorithm=ALGORITHM)


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def issue_refresh_token(db: Session, user: User, family: str | None = None) -> str:
    token = secrets.token_urlsafe(48)
    db.add(RefreshToken(id=new_id(), user_id=user.id, family=family or new_id(), token_hash=_hash_token(token),
                        expires_at=datetime.now(UTC) + timedelta(days=settings.refresh_token_days)))
    db.commit()
    return token


def rotate_refresh_token(db: Session, token: str) -> tuple[User, str]:
    row = db.query(RefreshToken).filter(RefreshToken.token_hash == _hash_token(token)).first()
    if row is None:
        raise AuthError("Invalid refresh token.")
    if row.revoked:  # reuse of a rotated token: revoke the whole family
        db.query(RefreshToken).filter(RefreshToken.family == row.family).update({"revoked": True})
        db.commit()
        raise AuthError("Refresh token reuse detected; please sign in again.")
    expires = row.expires_at if row.expires_at.tzinfo else row.expires_at.replace(tzinfo=UTC)
    if expires < datetime.now(UTC):
        raise AuthError("Refresh token expired.")
    user = db.get(User, row.user_id)
    if user is None or not user.is_active:
        raise AuthError("Account disabled.")
    row.revoked = True
    db.commit()
    return user, issue_refresh_token(db, user, family=row.family)


def revoke_refresh_token(db: Session, token: str) -> None:
    row = db.query(RefreshToken).filter(RefreshToken.token_hash == _hash_token(token)).first()
    if row:
        db.query(RefreshToken).filter(RefreshToken.family == row.family).update({"revoked": True})
        db.commit()


def revoke_all_for_user(db: Session, user_id: str) -> None:
    db.query(RefreshToken).filter(RefreshToken.user_id == user_id).update({"revoked": True})
    db.commit()


# ----------------------------------------------------------- dependencies
def user_from_token(db: Session, token: str | None) -> User:
    if not token:
        raise AuthError("Not authenticated.")
    payload = decode_access_token(token)
    user = db.get(User, payload["sub"])
    if user is None or not user.is_active:
        raise AuthError("Account not found or disabled.")
    return user


def current_user(creds: HTTPAuthorizationCredentials | None = Depends(_bearer),
                 db: Session = Depends(get_db), request: Request = None) -> User:
    """The signed-in account. A plain function, so its query runs in a worker thread and never stalls the server."""
    _require_secret()
    try:
        user = user_from_token(db, creds.credentials if creds else None)
        db.commit()  # nothing to save: hands the connection back while the request waits for a free worker thread
    except AuthError as exc:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, str(exc),
                            headers={"WWW-Authenticate": "Bearer"}) from exc
    if request is not None and guests.is_guest(user) and (
            refused := guests.refusal(user, request.method, request.url.path)):
        raise HTTPException(*refused)
    return user


async def require_admin(user: User = Depends(current_user)) -> User:
    """Administrator-level access (Super Admin or Admin). Prefer rbac.require(<permission>) for new code."""
    if user.role not in ("super_admin", "admin"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Administrator role required.")
    return user
