"""Registration, login, refresh-token rotation, email verification, password reset."""
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, rate_limit
from app.core.config import get_settings
from app.core.security import (create_access_token, hash_password, hash_token,
                               new_opaque_token, verify_password)
from app.database.session import get_db
from app.models import AuditLog, AuthToken, User
from app.schemas import (EmailIn, LoginIn, PreferencesIn, RefreshIn, RegisterIn, ResetIn,
                         TokenIn, TokenOut, UserOut)
from app.utils.mailer import send_email

router = APIRouter(prefix="/auth", tags=["auth"], dependencies=[Depends(rate_limit)])


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


async def _issue_token(db: AsyncSession, user: User, kind: str, ttl: timedelta) -> str:
    raw, hashed = new_opaque_token()
    db.add(AuthToken(user_id=user.id, kind=kind, token_hash=hashed,
                     expires_at=datetime.now(timezone.utc) + ttl))
    return raw


async def _consume_token(db: AsyncSession, raw: str, kind: str) -> AuthToken:
    tok = (await db.execute(select(AuthToken).where(
        AuthToken.token_hash == hash_token(raw), AuthToken.kind == kind))).scalar_one_or_none()
    if tok is None or tok.revoked or _aware(tok.expires_at) < datetime.now(timezone.utc):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Invalid or expired token")
    tok.revoked = True
    return tok


async def _token_pair(db: AsyncSession, user: User) -> TokenOut:
    refresh = await _issue_token(db, user, "refresh", timedelta(days=get_settings().refresh_token_days))
    await db.commit()
    return TokenOut(access_token=create_access_token(str(user.id), user.role), refresh_token=refresh)


@router.post("/register", response_model=TokenOut, status_code=201)
async def register(body: RegisterIn, db: AsyncSession = Depends(get_db)):
    email = body.email.lower()
    if (await db.execute(select(User).where(User.email == email))).scalar_one_or_none():
        raise HTTPException(status.HTTP_409_CONFLICT, "Email already registered")
    first_user = (await db.execute(select(User.id).limit(1))).first() is None
    user = User(email=email, full_name=body.full_name, password_hash=hash_password(body.password),
                role="admin" if first_user else "user")
    db.add(user)
    await db.flush()
    verify = await _issue_token(db, user, "verify", timedelta(days=2))
    db.add(AuditLog(user_id=user.id, action="register"))
    pair = await _token_pair(db, user)
    await send_email(email, "Verify your email",
                     f"Confirm your account: {get_settings().frontend_url}/verify?token={verify}")
    return pair


@router.post("/login", response_model=TokenOut)
async def login(body: LoginIn, db: AsyncSession = Depends(get_db)):
    user = (await db.execute(select(User).where(User.email == body.email.lower()))).scalar_one_or_none()
    if user is None or not verify_password(body.password, user.password_hash):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Incorrect email or password")
    db.add(AuditLog(user_id=user.id, action="login"))
    return await _token_pair(db, user)


@router.post("/refresh", response_model=TokenOut)
async def refresh(body: RefreshIn, db: AsyncSession = Depends(get_db)):
    tok = await _consume_token(db, body.refresh_token, "refresh")  # rotation: old one revoked
    user = await db.get(User, tok.user_id)
    if user is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "User not found")
    return await _token_pair(db, user)


@router.post("/logout", status_code=204)
async def logout(body: RefreshIn, db: AsyncSession = Depends(get_db)):
    await db.execute(update(AuthToken).where(AuthToken.token_hash == hash_token(body.refresh_token))
                     .values(revoked=True))
    await db.commit()


@router.post("/verify-email", response_model=UserOut)
async def verify_email(body: TokenIn, db: AsyncSession = Depends(get_db)):
    tok = await _consume_token(db, body.token, "verify")
    user = await db.get(User, tok.user_id)
    user.is_verified = True
    await db.commit()
    return user


@router.post("/forgot-password", status_code=202)
async def forgot_password(body: EmailIn, db: AsyncSession = Depends(get_db)):
    user = (await db.execute(select(User).where(User.email == body.email.lower()))).scalar_one_or_none()
    if user:  # same response either way, to avoid account enumeration
        raw = await _issue_token(db, user, "reset", timedelta(hours=1))
        await db.commit()
        await send_email(user.email, "Reset your password",
                         f"Reset link (valid 1h): {get_settings().frontend_url}/reset?token={raw}")
    return {"detail": "If that email exists, a reset link has been sent."}


@router.post("/reset-password", status_code=204)
async def reset_password(body: ResetIn, db: AsyncSession = Depends(get_db)):
    tok = await _consume_token(db, body.token, "reset")
    user = await db.get(User, tok.user_id)
    user.password_hash = hash_password(body.new_password)
    await db.execute(update(AuthToken).where(AuthToken.user_id == user.id, AuthToken.kind == "refresh")
                     .values(revoked=True))
    db.add(AuditLog(user_id=user.id, action="password_reset"))
    await db.commit()


@router.get("/me", response_model=UserOut)
async def me(user: User = Depends(get_current_user)):
    return user


@router.patch("/me", response_model=UserOut)
async def update_me(body: PreferencesIn, user: User = Depends(get_current_user),
                    db: AsyncSession = Depends(get_db)):
    user = await db.merge(user)
    if body.full_name is not None:
        user.full_name = body.full_name
    if body.preferences is not None:
        user.preferences = {**(user.preferences or {}), **body.preferences}
    await db.commit()
    return user
