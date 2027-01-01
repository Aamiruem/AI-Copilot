"""Account endpoints: register (+ email verification), login (password, one-time code or Google), authenticator-app
MFA, refresh (rotating), logout, password reset by code, phone verification, profile, password change and data
deletion."""
import hashlib
import secrets
from datetime import UTC, datetime, timedelta
from typing import Literal
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import JSONResponse, RedirectResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..models import (AgentMessage, AltronChat, AltronLog, AltronMemory, AltronTurn, Approval, AuditEvent,
                      Conversation, EmailDraft, Job, KnowledgeDoc, LoginTicket, Memory,
                      MessageFeedback, MlModel, MlPrediction, Note, Notification, Run, RunEvent, SupportCall, SupportCustomer, SupportEvent,
                      SupportIssue, Task, User, Workflow, iso)
from ..schemas import LoginRequest, PasswordChange, ProfileUpdate, RefreshRequest, RegisterRequest
from ..security import guests, mfa, oauth, otp
from ..security.auth import (AuthError, create_access_token, create_mfa_token, current_user, decode_access_token,
                             hash_password, issue_refresh_token, password_problems, revoke_all_for_user,
                             revoke_refresh_token, rotate_refresh_token, verify_password)
from ..security.secrets import SecretsError
from ..security.rate_limit import RateLimiter
from ..security.rbac import ROLE_LABELS, permissions_for
from ..services import otp_delivery
from ..services.audit import record

router = APIRouter(prefix="/api/auth", tags=["auth"])
# Each kind of request has its own count per address, so asking for a code or a page refreshing its session in the
# background never uses up somebody's sign-in tries.
_per_minute = settings.auth_rate_limit_per_minute
limiters = {
    "register": RateLimiter(_per_minute),
    "codes": RateLimiter(_per_minute),  # sending codes (each address or number also has an hourly limit)
    "verify": RateLimiter(_per_minute),  # entering codes, and the second sign-in step
    "session": RateLimiter(_per_minute * 6),  # automatic session renewals: several tabs or people on one network
}
# Only wrong passwords count: per address and account, and per address over all accounts (many people can share one)
login_limiter = RateLimiter(_per_minute)
login_address_limiter = RateLimiter(_per_minute * 3)
login_account_limiter = RateLimiter(_per_minute * 6)  # one account, guessed from many addresses at once
mfa_limiter = RateLimiter(settings.mfa_attempts_per_minute)  # per account: bounds guessing of 6-digit codes
# Constant-time-ish login: verify against a dummy hash when the user doesn't exist.
_DUMMY_HASH = hash_password("dummy-password-for-timing-1")
Channel = Literal["email", "sms", "whatsapp"]


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def _too_many(wait: int) -> HTTPException:
    return HTTPException(status.HTTP_429_TOO_MANY_REQUESTS,
                         f"Too many attempts. Try again in {wait} second{'s' if wait != 1 else ''}.",
                         headers={"Retry-After": str(wait)})


def _limit(kind: str):
    def dependency(request: Request) -> None:
        if wait := limiters[kind].take(_client_ip(request)):
            raise _too_many(wait)

    return Depends(dependency)


def user_dict(u: User) -> dict:
    return {"id": u.id, "email": u.email, "name": u.name, "role": u.role, "role_label": ROLE_LABELS.get(u.role, u.role),
            "permissions": permissions_for(u.role), "is_active": u.is_active, "email_verified": u.email_verified,
            "phone": u.phone, "phone_verified": u.phone_verified, "mfa_enabled": u.mfa_enabled,
            "recovery_codes_left": mfa.recovery_left(u.mfa_recovery) if u.mfa_enabled else 0,
            "has_password": u.has_password, "google_linked": bool(u.google_sub),
            "created_at": iso(u.created_at), "last_login_at": iso(u.last_login_at)}


def _session(db: Session, user: User) -> dict:
    user.last_login_at = datetime.now(UTC)
    db.commit()
    return {"access_token": create_access_token(user), "refresh_token": issue_refresh_token(db, user),
            "token_type": "bearer", "expires_in": settings.access_token_minutes * 60, "user": user_dict(user)}


def _complete_login(db: Session, user: User, method: str) -> dict:
    """The single gate every sign-in method passes: a session, or an MFA challenge when MFA is on."""
    if user.mfa_enabled:
        record(db, "auth.mfa_challenge", f"user={user.id}; method={method}", actor=user.email, user_id=user.id)
        return {"mfa_required": True, "mfa_token": create_mfa_token(user, method), "methods": ["totp", "recovery"]}
    return _session(db, user)


def _otp_error(exc: otp.OtpError) -> HTTPException:
    headers = {"Retry-After": str(exc.retry_after)} if exc.retry_after else None
    return HTTPException(exc.http_status, str(exc), headers=headers)


def _verification_pending(challenge: dict | None, error: str = "", status_code: int = 200) -> JSONResponse:
    return JSONResponse(status_code=status_code,
                        content={"verification_required": True, "challenge": challenge, "delivery_error": error})


def _right_setup_code(code: str) -> bool:
    return bool(settings.owner_setup_code) and secrets.compare_digest(code.strip().encode(),
                                                                      settings.owner_setup_code.encode())


# ------------------------------------------------------------------ public
@router.get("/config")
def auth_config(db: Session = Depends(get_db)):
    """Public: lets the UI decide which sign-up / sign-in options to show."""
    channels = otp_delivery.channels()
    no_owner = guests.no_owner_yet(db)
    return {"registration_open": settings.allow_registration or no_owner, "has_users": not guests.no_members_yet(db),
            "setup_code_needed": bool(settings.owner_setup_code) and no_owner,
            "guest_enabled": settings.allow_guests and settings.auth_configured,
            "auth_configured": settings.auth_configured,
            "verification_required": otp.verification_required(),
            "otp_channels": {c: bool(p) for c, p in channels.items()},
            "email_dev_console": channels["email"] == "console", "otp_length": settings.otp_length,
            "default_country_code": settings.default_country_code, "google_enabled": oauth.google_enabled()}


@router.post("/register", status_code=201, dependencies=[_limit("register")])
async def register(req: RegisterRequest, request: Request, db: Session = Depends(get_db)):
    unclaimed = guests.no_owner_yet(db)
    owner = unclaimed and (not settings.owner_setup_code or _right_setup_code(req.setup_code))
    if unclaimed and req.setup_code and not owner:
        raise HTTPException(403, "That is not the owner's setup code. Leave it out to create a normal account.")
    if not (settings.allow_registration or owner):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Registration is closed. Ask an administrator for an account.")
    if problem := password_problems(req.password):
        raise HTTPException(422, problem)
    needs_verification = otp.verification_required()
    if needs_verification and not otp.channel_available("email"):
        raise HTTPException(503, "Email verification is required but email is not set up on this server.")
    email = req.email.strip().lower()
    if db.query(User).filter(User.email == email).first():
        raise HTTPException(status.HTTP_409_CONFLICT, "An account with this email already exists.")
    user = User(email=email, name=req.name.strip(), password_hash=hash_password(req.password),
                role="super_admin" if owner else "user", email_verified=False)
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


@router.post("/guest", status_code=201)
def continue_as_guest(request: Request, db: Session = Depends(get_db)):
    """Use the app without an account. The session and its data last until sign-out or 14 days without a visit."""
    if not settings.allow_guests:
        raise HTTPException(403, "This server needs an account. Sign in or create one.")
    if wait := guests.new_guests.take(_client_ip(request)):
        raise _too_many(wait)
    user = guests.create(db)
    if user is None:
        raise HTTPException(429, "Too many guests today. Create a free account, or come back tomorrow.")
    record(db, "auth.guest", f"user={user.id}", actor="guest", user_id=user.id)
    return _session(db, user)


@router.post("/login")
async def login(req: LoginRequest, request: Request, db: Session = Depends(get_db)):
    email, address = req.email.strip().lower(), _client_ip(request)
    account = hashlib.sha256(email.encode()).hexdigest()
    counts = [(login_limiter, f"{address}|{account}"), (login_address_limiter, address), (login_account_limiter, account)]
    for i, (limiter, key) in enumerate(counts):
        if wait := limiter.take(key):
            for counted, counted_key in counts[:i]:
                counted.give_back(counted_key)
            raise _too_many(wait)
    user = db.query(User).filter(User.email == email).first()
    ok = verify_password(req.password, user.password_hash if user else _DUMMY_HASH)
    if not user or not ok:
        record(db, "auth.login_failed", f"email={req.email[:100]}", actor="anonymous")
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Incorrect email or password.")
    for limiter, key in counts:
        limiter.give_back(key)  # the right password is not a guess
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
    return _complete_login(db, user, "password")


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


@router.post("/otp/send", dependencies=[_limit("codes")])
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


@router.post("/otp/resend", dependencies=[_limit("codes")])
async def otp_resend(req: OtpResend, db: Session = Depends(get_db)):
    try:
        ch = await otp.resend(db, req.challenge_id)
    except otp.OtpError as exc:
        raise _otp_error(exc) from exc
    return otp.public(ch)


@router.post("/otp/verify", dependencies=[_limit("verify")])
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
    return _complete_login(db, user, f"otp_{ch.channel}")


@router.post("/refresh", dependencies=[_limit("session")])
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


class OwnerClaim(BaseModel):
    setup_code: str = Field(min_length=1, max_length=200)


@router.post("/me/claim-owner", dependencies=[_limit("verify")])
def claim_owner(req: OwnerClaim, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """The server's owner, signed in with a normal account, becomes its Super Admin with the private setup code."""
    if not settings.owner_setup_code or not guests.no_owner_yet(db):
        raise HTTPException(409, "This server already has its owner.")
    if not _right_setup_code(req.setup_code):
        record(db, "auth.claim_failed", f"user={user.id}", actor=user.email, user_id=user.id)
        raise HTTPException(403, "That is not the setup code. It is the private code the owner was given, not a password.")
    user.role = "super_admin"
    db.commit()
    record(db, "auth.owner_claimed", f"user={user.id}", actor=user.email, user_id=user.id)
    return user_dict(user)


class PhoneStart(BaseModel):
    phone: str = Field(min_length=6, max_length=32)
    channel: Literal["sms", "whatsapp"] = "sms"


@router.post("/me/phone", dependencies=[_limit("codes")])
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
    from ..jarvis import pcdaily
    from ..services.jobs import manager

    if any(j for j in db.query(Job).filter(Job.user_id == user.id, Job.status == "running")):
        raise HTTPException(status.HTTP_409_CONFLICT, "Cancel your running jobs before deleting your data.")
    counts = {}
    for model in (MessageFeedback, Conversation, Run, RunEvent, AgentMessage, Job, Approval, Task, EmailDraft,
                  KnowledgeDoc, Memory, Notification, Workflow, SupportEvent, SupportCall, SupportIssue,
                  SupportCustomer, MlPrediction, MlModel, Note, AltronTurn, AltronChat, AltronMemory, AltronLog):
        counts[model.__tablename__] = db.query(model).filter(model.user_id == user.id).delete(synchronize_session=False)
    db.commit()
    counts["altron_pc_jobs"] = pcdaily.forget(db, user.id)
    record(db, "privacy.data_deleted", f"user={user.id}; {counts}", actor=user.email, user_id=user.id)
    manager.wake()
    return {"deleted": counts}


@router.get("/me/audit")
def my_audit(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = (db.query(AuditEvent).filter(AuditEvent.user_id == user.id)
            .order_by(AuditEvent.created_at.desc()).limit(300).all())
    return [{"id": e.id, "event": e.event, "actor": e.actor, "detail": e.detail, "created_at": iso(e.created_at)}
            for e in rows]


# ------------------------------------------------------------- multi-factor (TOTP)
class MfaVerify(BaseModel):
    mfa_token: str = Field(min_length=20, max_length=2000)
    code: str = Field(min_length=6, max_length=20)  # 6-digit app code or a recovery code (xxxxx-xxxxx)


class MfaCode(BaseModel):
    code: str = Field(min_length=6, max_length=20)


class MfaDisable(BaseModel):
    code: str = Field(min_length=6, max_length=20)
    password: str = Field(default="", max_length=256)


def _check_second_factor(db: Session, user: User, code: str, allow_recovery: bool = True) -> str:
    """Verify an app code or recovery code for `user` (consuming it). Returns the method used; raises 400/429."""
    if not mfa_limiter.allow(f"mfa:{user.id}"):
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Too many attempts. Wait a minute and try again.")
    try:
        secret = mfa.unseal(user.mfa_secret)
    except SecretsError as exc:
        raise HTTPException(500, "Your authenticator secret cannot be read (server key changed). Use a recovery "
                                 "code or ask an administrator to reset two-step verification.") from exc
    step = mfa.verify_totp(secret, code, user.mfa_last_step)
    if step is not None:
        user.mfa_last_step = step
        db.commit()
        return "totp"
    if allow_recovery and user.mfa_enabled and (remaining := mfa.use_recovery_code(user.mfa_recovery, code)):
        user.mfa_recovery = remaining
        db.commit()
        record(db, "auth.mfa_recovery_used", f"user={user.id}; left={mfa.recovery_left(remaining)}",
               actor=user.email, user_id=user.id)
        return "recovery"
    record(db, "auth.mfa_failed", f"user={user.id}", actor=user.email, user_id=user.id)
    raise HTTPException(400, "That code is not valid. Check the time on your phone, or use a recovery code.")


@router.post("/mfa/verify", dependencies=[_limit("verify")])
def mfa_verify(req: MfaVerify, db: Session = Depends(get_db)):
    """Second step of sign-in when MFA is enabled."""
    try:
        claims = decode_access_token(req.mfa_token, typ="mfa")
    except AuthError as exc:
        raise HTTPException(401, "This sign-in attempt expired. Start again.") from exc
    user = db.get(User, claims["sub"])
    if user is None or not user.is_active or not user.mfa_enabled:
        raise HTTPException(401, "This sign-in attempt is no longer valid. Start again.")
    method = _check_second_factor(db, user, req.code)
    record(db, "auth.login", f"user={user.id}; first={claims.get('amr')}; mfa={method}", actor=user.email,
           user_id=user.id)
    return _session(db, user)


@router.post("/mfa/setup")
def mfa_setup(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Start enrolment: a new secret (not active until confirmed with a code from the app)."""
    if user.mfa_enabled:
        raise HTTPException(409, "Two-step verification is already on. Turn it off first to re-enrol.")
    secret = mfa.new_secret()
    try:
        user.mfa_secret = mfa.seal(secret)
    except SecretsError as exc:
        raise HTTPException(503, str(exc)) from exc
    user.mfa_last_step = 0
    db.commit()
    uri = mfa.provisioning_uri(secret, user.email)
    return {"secret": secret, "otpauth_uri": uri, "qr_svg": mfa.qr_svg(uri)}


@router.post("/mfa/enable")
def mfa_enable(req: MfaCode, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Confirm enrolment with a code from the app. Returns recovery codes ONCE and a fresh session; every other
    session is signed out, since it was created without the second factor."""
    if user.mfa_enabled:
        raise HTTPException(409, "Two-step verification is already on.")
    if not user.mfa_secret:
        raise HTTPException(400, "Start setup first.")
    _check_second_factor(db, user, req.code)
    codes, hashed = mfa.new_recovery_codes()
    user.mfa_enabled, user.mfa_recovery = True, hashed
    db.commit()
    revoke_all_for_user(db, user.id)
    record(db, "auth.mfa_enabled", f"user={user.id}", actor=user.email, user_id=user.id)
    return {"recovery_codes": codes, **_session(db, user)}


@router.post("/mfa/disable")
def mfa_disable(req: MfaDisable, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not user.mfa_enabled:
        raise HTTPException(409, "Two-step verification is not on.")
    if user.has_password and not verify_password(req.password, user.password_hash):
        raise HTTPException(400, "Current password is incorrect.")
    _check_second_factor(db, user, req.code)
    user.mfa_enabled, user.mfa_secret, user.mfa_recovery, user.mfa_last_step = False, "", "[]", 0
    db.commit()
    record(db, "auth.mfa_disabled", f"user={user.id}", actor=user.email, user_id=user.id)
    return user_dict(user)


@router.post("/mfa/recovery-codes")
def mfa_new_recovery_codes(req: MfaCode, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Replace all recovery codes (the old ones stop working). Needs a current app code."""
    if not user.mfa_enabled:
        raise HTTPException(409, "Two-step verification is not on.")
    _check_second_factor(db, user, req.code, allow_recovery=False)  # a recovery code is never spent here
    codes, hashed = mfa.new_recovery_codes()
    user.mfa_recovery = hashed
    db.commit()
    record(db, "auth.mfa_recovery_regenerated", f"user={user.id}", actor=user.email, user_id=user.id)
    return {"recovery_codes": codes}


# ---------------------------------------------------------------- Google sign-in
TICKET_SECONDS = 60


def _hash_ticket(ticket: str) -> str:
    return hashlib.sha256(ticket.encode()).hexdigest()


def _back_to(return_to: str, **fragment: str) -> RedirectResponse:
    target = return_to.split("#")[0] + "#" + "&".join(f"{k}={quote(v)}" for k, v in fragment.items())
    resp = RedirectResponse(target, status_code=302)
    resp.delete_cookie(oauth.COOKIE, path=oauth.COOKIE_PATH)
    return resp


def _google_user(db: Session, identity: dict) -> User:
    user = db.query(User).filter(User.google_sub == identity["sub"]).first()
    if user is None:
        user = db.query(User).filter(User.email == identity["email"]).first()
        if user is not None:
            if user.google_sub and user.google_sub != identity["sub"]:
                raise oauth.OAuthError("This account is linked to a different Google account.")
            if not user.email_verified:
                # someone could have registered this address without owning it: don't hand them a Google link
                raise oauth.OAuthError("An account with this email exists but its address is not verified yet. "
                                       "Sign in once with an email code, then Google sign-in will work.")
            user.google_sub = identity["sub"]
            db.commit()
            record(db, "auth.google_linked", f"user={user.id}", actor=user.email, user_id=user.id)
        else:
            owner = guests.no_owner_yet(db) and not settings.owner_setup_code
            if not (settings.allow_registration or owner):
                raise oauth.OAuthError("Registration is closed. Ask an administrator for an account.")
            user = User(email=identity["email"], name=identity["name"], password_hash="!google",
                        role="super_admin" if owner else "user", email_verified=True, google_sub=identity["sub"])
            db.add(user)
            db.commit()
            record(db, "auth.registered", f"user={user.id}; role={user.role}; via=google", actor=user.email,
                   user_id=user.id)
    if not user.is_active:
        raise oauth.OAuthError("This account is disabled.")
    return user


@router.get("/oauth/google/start")
def google_start(return_to: str = Query(min_length=8, max_length=500)):
    if not oauth.google_enabled():
        raise HTTPException(404, "Google sign-in is not configured on this server.")
    try:
        url, sealed = oauth.begin(return_to)
    except oauth.OAuthError as exc:
        raise HTTPException(400, str(exc)) from exc
    resp = RedirectResponse(url, status_code=302)
    resp.set_cookie(oauth.COOKIE, sealed, max_age=oauth.STATE_TTL, path=oauth.COOKIE_PATH, httponly=True,
                    secure=settings.environment == "production", samesite="lax")
    return resp


@router.get("/oauth/google/callback")
async def google_callback(request: Request, code: str = "", state: str = "", error: str = "",
                          db: Session = Depends(get_db)):
    try:
        saved = oauth.read_cookie(request.cookies.get(oauth.COOKIE))
    except oauth.OAuthError as exc:
        raise HTTPException(400, str(exc)) from exc  # no trusted return URL to send the browser back to
    return_to = saved["return_to"]
    if error:
        message = "Google sign-in was cancelled." if error == "access_denied" else f"Google sign-in failed ({error[:60]})."
        return _back_to(return_to, oauth_error=message)
    try:
        identity = await oauth.finish(code, state, saved)
        user = _google_user(db, identity)
    except oauth.OAuthError as exc:
        record(db, "auth.google_failed", str(exc)[:200], actor="anonymous")
        return _back_to(return_to, oauth_error=str(exc))
    ticket = secrets.token_urlsafe(32)
    db.add(LoginTicket(user_id=user.id, ticket_hash=_hash_ticket(ticket),
                       expires_at=datetime.now(UTC) + timedelta(seconds=TICKET_SECONDS)))
    db.commit()
    return _back_to(return_to, oauth_ticket=ticket)


class TicketExchange(BaseModel):
    ticket: str = Field(min_length=20, max_length=100)


@router.post("/oauth/exchange", dependencies=[_limit("session")])
def oauth_exchange(req: TicketExchange, db: Session = Depends(get_db)):
    row = db.query(LoginTicket).filter(LoginTicket.ticket_hash == _hash_ticket(req.ticket)).first()
    if row is None or row.used:
        raise HTTPException(401, "This sign-in link expired. Sign in again.")
    expires = row.expires_at if row.expires_at.tzinfo else row.expires_at.replace(tzinfo=UTC)
    if expires < datetime.now(UTC):
        raise HTTPException(401, "This sign-in link expired. Sign in again.")
    row.used = True
    db.commit()
    user = db.get(User, row.user_id)
    if user is None or not user.is_active:
        raise HTTPException(403, "This account is not available.")
    record(db, "auth.login_google", f"user={user.id}", actor=user.email, user_id=user.id)
    return _complete_login(db, user, "google")
