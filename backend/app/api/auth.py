"""Account endpoints: register, login, refresh (rotating), logout, profile, password, data deletion."""
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..models import (Approval, AuditEvent, Conversation, EmailDraft, Job, KnowledgeDoc, Notification, Run, RunEvent,
                      Task, User, iso)
from ..schemas import LoginRequest, PasswordChange, ProfileUpdate, RefreshRequest, RegisterRequest
from ..security.auth import (AuthError, create_access_token, current_user, hash_password, issue_refresh_token,
                             password_problems, revoke_all_for_user, revoke_refresh_token, rotate_refresh_token,
                             verify_password)
from ..security.rate_limit import RateLimiter
from ..services.audit import record

router = APIRouter(prefix="/api/auth", tags=["auth"])
auth_limiter = RateLimiter(settings.auth_rate_limit_per_minute)
# Constant-time-ish login: verify against a dummy hash when the user doesn't exist.
_DUMMY_HASH = hash_password("dummy-password-for-timing-1")


def _limit(request: Request) -> None:
    host = request.client.host if request.client else "unknown"
    if not auth_limiter.allow(f"auth:{host}"):
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Too many attempts. Try again in a minute.")


def user_dict(u: User) -> dict:
    return {"id": u.id, "email": u.email, "name": u.name, "role": u.role, "is_active": u.is_active,
            "created_at": iso(u.created_at), "last_login_at": iso(u.last_login_at)}


def _session(db: Session, user: User) -> dict:
    user.last_login_at = datetime.now(UTC)
    db.commit()
    return {"access_token": create_access_token(user), "refresh_token": issue_refresh_token(db, user),
            "token_type": "bearer", "expires_in": settings.access_token_minutes * 60, "user": user_dict(user)}


@router.get("/config")
def auth_config(db: Session = Depends(get_db)):
    """Public: lets the UI decide whether to show sign-up and first-run setup."""
    return {"registration_open": settings.allow_registration or db.query(User).count() == 0,
            "has_users": db.query(User).count() > 0, "auth_configured": settings.auth_configured}


@router.post("/register", status_code=201, dependencies=[Depends(_limit)])
def register(req: RegisterRequest, db: Session = Depends(get_db)):
    first_user = db.query(User).count() == 0
    if not (settings.allow_registration or first_user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Registration is closed. Ask an administrator for an account.")
    if problem := password_problems(req.password):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, problem)
    email = req.email.strip().lower()
    if db.query(User).filter(User.email == email).first():
        raise HTTPException(status.HTTP_409_CONFLICT, "An account with this email already exists.")
    user = User(email=email, name=req.name.strip(), password_hash=hash_password(req.password),
                role="admin" if first_user else "user")
    db.add(user)
    db.commit()
    record(db, "auth.registered", f"user={user.id}; role={user.role}", actor=email, user_id=user.id)
    return _session(db, user)


@router.post("/login", dependencies=[Depends(_limit)])
def login(req: LoginRequest, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.email == req.email.strip().lower()).first()
    ok = verify_password(req.password, user.password_hash if user else _DUMMY_HASH)
    if not user or not ok:
        record(db, "auth.login_failed", f"email={req.email[:100]}", actor="anonymous")
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Incorrect email or password.")
    if not user.is_active:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "This account is disabled.")
    record(db, "auth.login", f"user={user.id}", actor=user.email, user_id=user.id)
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


@router.get("/me")
def me(user: User = Depends(current_user)):
    return user_dict(user)


@router.patch("/me")
def update_me(req: ProfileUpdate, user: User = Depends(current_user), db: Session = Depends(get_db)):
    user.name = req.name.strip()
    db.commit()
    return user_dict(user)


@router.post("/password")
def change_password(req: PasswordChange, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not verify_password(req.current_password, user.password_hash):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Current password is incorrect.")
    if problem := password_problems(req.new_password):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, problem)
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
    for model in (Conversation, Run, RunEvent, Job, Approval, Task, EmailDraft, KnowledgeDoc, Notification):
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
