"""Account endpoints: register (+ email verification), login (password or one-time code), refresh (rotating),
logout, password reset by code, phone verification, profile, password change and data deletion."""
from datetime import UTC, datetime
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..models import (AgentMessage, Approval, AuditEvent, Conversation, EmailDraft, Job, KnowledgeDoc, Memory, Notification,
                      Run, RunEvent, Task, User, iso)
from ..schemas import LoginRequest, PasswordChange, ProfileUpdate, RefreshRequest, RegisterRequest
from ..security import otp
from ..security.auth import (AuthError, create_access_token, current_user, hash_password, issue_refresh_token,
                             password_problems, revoke_all_for_user, revoke_refresh_token, rotate_refresh_token,
                             verify_password)
from ..security.rate_limit import RateLimiter
from ..security.rbac import ROLE_LABELS, permissions_for
from ..services import otp_delivery
from ..services.audit import record

router = APIRouter(prefix="/api/auth", tags=["auth"])
auth_limiter = RateLimiter(settings.auth_rate_limit_per_minute)
# Constant-time-ish login: verify against a dummy hash when the user doesn't exist.
_DUMMY_HASH = hash_password("dummy-password-for-timing-1")
Channel = Literal["email", "sms", "whatsapp"]


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def _limit(request: Request) -> None:
    if not auth_limiter.allow(f"auth:{_client_ip(request)}"):
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Too many attempts. Try again in a minute.")


def user_dict(u: User) -> dict:
    return {"id": u.id, "email": u.email, "name": u.name, "role": u.role, "role_label": ROLE_LABELS.get(u.role, u.role),
            "permissions": permissions_for(u.role), "is_active": u.is_active, "email_verified": u.email_verified,
            "phone": u.phone, "phone_verified": u.phone_verified,
            "created_at": iso(u.created_at), "last_login_at": iso(u.last_login_at)}


def _session(db: Session, user: User) -> dict:
    user.last_login_at = datetime.now(UTC)
    db.commit()
    return {"access_token": create_access_token(user), "refresh_token": issue_refresh_token(db, user),
            "token_type": "bearer", "expires_in": settings.access_token_minutes * 60, "user": user_dict(user)}


def _otp_error(exc: otp.OtpError) -> HTTPException:
    headers = {"Retry-After": str(exc.retry_after)} if exc.retry_after else None
    return HTTPException(exc.http_status, str(exc), headers=headers)


def _verification_pending(challenge: dict | None, error: str = "", status_code: int = 200) -> JSONResponse:
    return JSONResponse(status_code=status_code,
                        content={"verification_required": True, "challenge": challenge, "delivery_error": error})


# ------------------------------------------------------------------ public
@router.get("/config")
def auth_config(db: Session = Depends(get_db)):
    """Public: lets the UI decide which sign-up / sign-in options to show."""
    channels = otp_delivery.channels()
    return {"registration_open": settings.allow_registration or db.query(User).count() == 0,
            "has_users": db.query(User).count() > 0, "auth_configured": settings.auth_configured,
            "verification_required": otp.verification_required(),
            "otp_channels": {c: bool(p) for c, p in channels.items()},
            "email_dev_console": channels["email"] == "console", "otp_length": settings.otp_length,
            "default_country_code": settings.default_country_code}


@router.post("/register", status_code=201, dependencies=[Depends(_limit)])
async def register(req: RegisterRequest, request: Request, db: Session = Depends(get_db)):
    first_user = db.query(User).count() == 0
    if not (settings.allow_registration or first_user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Registration is closed. Ask an administrator for an account.")
    if problem := password_problems(req.password):
        raise HTTPException(422, problem)
    needs_verification = otp.verification_required()
    if needs_verification and not otp.channel_available("email"):
        raise HTTPException(503, "Email verification is required but no email provider is configured (SMTP).")
    email = req.email.strip().lower()
    if db.query(User).filter(User.email == email).first():
        raise HTTPException(status.HTTP_409_CONFLICT, "An account with this email already exists.")
    user = User(email=email, name=req.name.strip(), password_hash=hash_password(req.password),
                role="super_admin" if first_user else "user", email_verified=False)
    db.add(user)
    db.commit()
    record(db, "auth.registered", f"user={user.id}; role={user.role}", actor=email, user_id=user.id)
    if not needs_verification:
        return _session(db, user)
    try:
        ch = await otp.issue(db, purpose="verify_email", channel="email", destination=email, user=user,
                             ip=_client_ip(request))
    except otp.OtpError as exc:
        return _verification_pending(None, str(exc), status_code=201)  # account exists; sign in to get a new code
    return _verification_pending(otp.public(ch), status_code=201)


@router.post("/login", dependencies=[Depends(_limit)])
async def login(req: LoginRequest, request: Request, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.email == req.email.strip().lower()).first()
    ok = verify_password(req.password, user.password_hash if user else _DUMMY_HASH)
    if not user or not ok:
        record(db, "auth.login_failed", f"email={req.email[:100]}", actor="anonymous")
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Incorrect email or password.")
    if not user.is_active:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "This account is disabled.")
    if otp.verification_required() and not user.email_verified:
        # correct password, so revealing the account is fine: send (or reuse) a verification code
        try:
            ch = await otp.issue(db, purpose="verify_email", channel="email", destination=user.email, user=user,
                                 ip=_client_ip(request))
        except otp.OtpError as exc:
            return _verification_pending(None, str(exc))
        return _verification_pending(otp.public(ch))
    record(db, "auth.login", f"user={user.id}", actor=user.email, user_id=user.id)
    return _session(db, user)


class OtpSend(BaseModel):
    purpose: Literal["login", "reset_password"]
    channel: Channel = "email"
    destination: str = Field(min_length=3, max_length=320)


class OtpResend(BaseModel):
    challenge_id: str = Field(min_length=10, max_length=36)


class OtpVerify(BaseModel):
    challenge_id: str = Field(min_length=10, max_length=36)
    code: str = Field(pattern=r"^\s*\d{4,10}\s*$")
    new_password: str | None = Field(default=None, max_length=256)


@router.post("/otp/send", dependencies=[Depends(_limit)])
async def otp_send(req: OtpSend, request: Request, db: Session = Depends(get_db)):
    """Sign in with a code, or start a password reset. Never reveals whether the account exists."""
    try:
        destination = otp.normalize(req.channel, req.destination)
        if req.channel == "email":
            user = db.query(User).filter(User.email == destination).first()
        else:
            user = db.query(User).filter(User.phone == destination, User.phone_verified.is_(True)).first()
        if user is not None and not user.is_active:
            user = None
        ch = await otp.issue(db, purpose=req.purpose, channel=req.channel, destination=destination, user=user,
                             ip=_client_ip(request))
    except otp.OtpError as exc:
        raise _otp_error(exc) from exc
    return otp.public(ch)


@router.post("/otp/resend", dependencies=[Depends(_limit)])
async def otp_resend(req: OtpResend, db: Session = Depends(get_db)):
    try:
        ch = await otp.resend(db, req.challenge_id)
    except otp.OtpError as exc:
        raise _otp_error(exc) from exc
    return otp.public(ch)


@router.post("/otp/verify", dependencies=[Depends(_limit)])
def otp_verify(req: OtpVerify, db: Session = Depends(get_db)):
    pending = db.get(otp.OtpChallenge, req.challenge_id)
    if pending is not None and pending.purpose == "reset_password":
        if not req.new_password:
            raise HTTPException(422, "Enter a new password.")
        if problem := password_problems(req.new_password):
            raise HTTPException(422, problem)  # checked before the code, so a weak password costs no attempt
    try:
        ch = otp.verify(db, req.challenge_id, req.code)
    except otp.OtpError as exc:
        raise _otp_error(exc) from exc
    user = db.get(User, ch.user_id) if ch.user_id else None
    if user is None or not user.is_active:
        raise HTTPException(403, "This account is not available.")
    if ch.channel == "email" and ch.destination == user.email:
        user.email_verified = True  # receiving the code proves ownership of the address
    if ch.purpose == "verify_phone":
        taken = db.query(User).filter(User.phone == ch.destination, User.id != user.id,
                                      User.phone_verified.is_(True)).first()
        if taken:
            raise HTTPException(409, "This number is already verified on another account.")
        db.query(User).filter(User.phone == ch.destination, User.id != user.id).update({"phone": None})
        user.phone, user.phone_verified = ch.destination, True
        db.commit()
        record(db, "auth.phone_verified", f"user={user.id}; channel={ch.channel}", actor=user.email, user_id=user.id)
        return {"user": user_dict(user)}
    if ch.purpose == "reset_password":
        user.password_hash = hash_password(req.new_password or "")
        db.commit()
        revoke_all_for_user(db, user.id)
        record(db, "auth.password_reset", f"user={user.id}; channel={ch.channel}", actor=user.email, user_id=user.id)
    else:
        record(db, f"auth.{'login_otp' if ch.purpose == 'login' else 'email_verified'}",
               f"user={user.id}; channel={ch.channel}", actor=user.email, user_id=user.id)
    db.commit()
    return _session(db, user)


@router.post("/refresh", dependencies=[Depends(_limit)])
def refresh(req: RefreshRequest, db: Session = Depends(get_db)):
    try:
        user, new_refresh = rotate_refresh_token(db, req.refresh_token)
    except AuthError as exc:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, str(exc)) from exc
    return {"access_token": create_access_token(user), "refresh_token": new_refresh, "token_type": "bearer",
            "expires_in": settings.access_token_minutes * 60, "user": user_dict(user)}


@router.post("/logout")
def logout(req: RefreshRequest, db: Session = Depends(get_db)):
    revoke_refresh_token(db, req.refresh_token)
    return {"ok": True}


# ----------------------------------------------------------------- account
@router.get("/me")
def me(user: User = Depends(current_user)):
    return user_dict(user)


@router.patch("/me")
def update_me(req: ProfileUpdate, user: User = Depends(current_user), db: Session = Depends(get_db)):
    user.name = req.name.strip()
    db.commit()
    return user_dict(user)


class PhoneStart(BaseModel):
    phone: str = Field(min_length=6, max_length=32)
    channel: Literal["sms", "whatsapp"] = "sms"


@router.post("/me/phone", dependencies=[Depends(_limit)])
async def start_phone_verification(req: PhoneStart, request: Request, user: User = Depends(current_user),
                                   db: Session = Depends(get_db)):
    try:
        phone = otp.normalize_phone(req.phone)
        if db.query(User).filter(User.phone == phone, User.id != user.id, User.phone_verified.is_(True)).first():
            raise otp.OtpError("This number is already verified on another account.", 409)
        ch = await otp.issue(db, purpose="verify_phone", channel=req.channel, destination=phone, user=user,
                             ip=_client_ip(request))
    except otp.OtpError as exc:
        raise _otp_error(exc) from exc
    return otp.public(ch)


@router.delete("/me/phone")
def remove_phone(user: User = Depends(current_user), db: Session = Depends(get_db)):
    user.phone, user.phone_verified = None, False
    db.commit()
    record(db, "auth.phone_removed", f"user={user.id}", actor=user.email, user_id=user.id)
    return user_dict(user)


@router.post("/password")
def change_password(req: PasswordChange, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not verify_password(req.current_password, user.password_hash):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Current password is incorrect.")
    if problem := password_problems(req.new_password):
        raise HTTPException(422, problem)
    user.password_hash = hash_password(req.new_password)
    db.commit()
    revoke_all_for_user(db, user.id)  # sign out every other session
    record(db, "auth.password_changed", f"user={user.id}", actor=user.email, user_id=user.id)
    return _session(db, user)


@router.delete("/me/data")
def delete_my_data(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """User-controlled deletion of conversations, memory, tasks, jobs and notifications (account is kept)."""
    from ..services.jobs import manager

    if any(j for j in db.query(Job).filter(Job.user_id == user.id, Job.status == "running")):
        raise HTTPException(status.HTTP_409_CONFLICT, "Cancel your running jobs before deleting your data.")
    counts = {}
    for model in (Conversation, Run, RunEvent, AgentMessage, Job, Approval, Task, EmailDraft, KnowledgeDoc, Memory,
                  Notification):
        counts[model.__tablename__] = db.query(model).filter(model.user_id == user.id).delete(synchronize_session=False)
    db.commit()
    record(db, "privacy.data_deleted", f"user={user.id}; {counts}", actor=user.email, user_id=user.id)
    manager.wake()
    return {"deleted": counts}


@router.get("/me/audit")
def my_audit(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = (db.query(AuditEvent).filter(AuditEvent.user_id == user.id)
            .order_by(AuditEvent.created_at.desc()).limit(300).all())
    return [{"id": e.id, "event": e.event, "actor": e.actor, "detail": e.detail, "created_at": iso(e.created_at)}
            for e in rows]
