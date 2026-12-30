"""Admin page, "Sign-in options": connect code senders and Google sign-in (Super Admin only)."""
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import User
from ..security.rate_limit import RateLimiter
from ..security.rbac import require
from ..security.secrets import SecretsError
from ..services import signin_connection as service
from ..services.audit import record

router = APIRouter(prefix="/api/admin/sign-in", tags=["admin"])
test_limiter = RateLimiter(6)  # each one sends a real message
# whoever controls the sender could read other people's codes, so this is for the Super Admin only
manage = require("signin.manage")
# Every route that changes settings is async: it runs on the event loop without a pause between its steps, so a code
# being sent never sees half-changed settings and two saves cannot overwrite each other.


class Keys(BaseModel):
    values: dict[str, str] = Field(max_length=10)


class TestCode(Keys):
    provider: Literal["brevo", "gmail", "twilio", "msg91", "whatsapp"]
    destination: str = Field(min_length=3, max_length=320)


class Confirm(BaseModel):
    code: str = Field(pattern=r"^\s*\d{6}\s*$")
    require_verification: bool | None = None


@router.get("", dependencies=[Depends(manage)])
def get_status(db: Session = Depends(get_db)):
    return service.status(db)


@router.post("/test")
async def send_test(req: TestCode, user: User = Depends(manage), db: Session = Depends(get_db)):
    if wait := test_limiter.take(user.id):
        raise HTTPException(429, f"Too many test codes. Try again in {wait} seconds.", headers={"Retry-After": str(wait)})
    try:
        out = await service.start(user, req.provider, req.values, req.destination)
    except service.SetupError as exc:
        raise HTTPException(400, str(exc)) from exc
    record(db, "admin.signin_test", f"provider={req.provider}", actor=user.email, user_id=user.id)
    return out


@router.post("/confirm")
async def confirm(req: Confirm, user: User = Depends(manage), db: Session = Depends(get_db)):
    try:
        name = service.confirm(db, user, req.code, req.require_verification)
    except service.SetupError as exc:
        raise HTTPException(400, str(exc)) from exc
    except SecretsError as exc:
        raise HTTPException(503, str(exc)) from exc
    record(db, "admin.signin_connected", f"provider={name}", actor=user.email, user_id=user.id)
    return service.status(db)


@router.put("/google")
async def google(req: Keys, user: User = Depends(manage), db: Session = Depends(get_db)):
    try:
        await service.connect_google(db, user, req.values)
    except service.SetupError as exc:
        raise HTTPException(400, str(exc)) from exc
    except SecretsError as exc:
        raise HTTPException(503, str(exc)) from exc
    record(db, "admin.signin_connected", "provider=Google", actor=user.email, user_id=user.id)
    return service.status(db)


@router.delete("/{section}")
async def remove(section: Literal["email", "sms", "whatsapp", "google"], user: User = Depends(manage),
           db: Session = Depends(get_db)):
    service.disconnect(db, section, user.email)
    record(db, "admin.signin_disconnected", f"section={section}", actor=user.email, user_id=user.id)
    return service.status(db)
