"""PC relay API (see app/pc_relay.py): link a PC once, then drive its desktop agents from any signed-in device.

User routes need a sign-in with the desktop.agents permission. PC routes use the PC's own link token (Bearer pcl_…),
which only lets it receive its owner's commands and post the answers.
"""
from __future__ import annotations

import hashlib
import json
import secrets
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import PcLink, User
from ..pc_relay import RelayError, allowed, hub
from ..security.auth import current_user
from ..security.rate_limit import RateLimiter
from ..security.rbac import has, permissions_for
from ..services.audit import record

router = APIRouter(prefix="/api/pc-relay", tags=["pc-relay"])
PERMISSION = "desktop.agents"
MAX_LINKS = 5
MAX_ANSWER_BYTES = 2_000_000
TOKEN_PREFIX = "pcl_"
call_limiter = RateLimiter(240)  # a running Freefall task is watched about once a second
link_limiter = RateLimiter(10)


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _member(user: User = Depends(current_user)) -> User:
    if not has(user, PERMISSION):
        raise HTTPException(403, "Your role cannot run desktop agents. Ask an admin.")
    return user


def _view(link: PcLink) -> dict:
    ago = hub.last_seen_ago(link.id)
    return {"id": link.id, "name": link.name, "created_at": link.created_at.isoformat(),
            "online": hub.online(link.id), "seen_seconds_ago": None if ago is None else round(ago),
            "last_seen": link.last_seen.isoformat() if link.last_seen else None}


def _mine(db: Session, user: User) -> list[PcLink]:
    return list(db.scalars(select(PcLink).where(PcLink.user_id == user.id).order_by(PcLink.created_at.desc())))


@router.get("/links")
def links(user: User = Depends(_member), db: Session = Depends(get_db)):
    return {"links": [_view(link) for link in _mine(db, user)]}


class LinkIn(BaseModel):
    name: str = Field("My PC", min_length=1, max_length=80)


@router.post("/links")
def create_link(req: LinkIn, user: User = Depends(_member), db: Session = Depends(get_db)):
    """A new link token. It is shown once, to the page that hands it to the PC bridge on this PC."""
    if not link_limiter.allow(f"link:{user.id}"):
        raise HTTPException(429, "Too many links this minute.")
    if len(_mine(db, user)) >= MAX_LINKS:
        raise HTTPException(409, f"You already linked {MAX_LINKS} PCs. Unlink one first.")
    token = TOKEN_PREFIX + secrets.token_urlsafe(32)
    link = PcLink(user_id=user.id, name=req.name.strip(), token_hash=_hash(token))
    db.add(link)
    db.commit()
    record(db, "pc_relay.link", f"{link.id} {link.name}", user.email, user.id)
    return {**_view(link), "token": token}


@router.post("/links/{link_id}/delete")
def delete_link(link_id: str, user: User = Depends(_member), db: Session = Depends(get_db)):
    link = db.get(PcLink, link_id)
    if not link or link.user_id != user.id:
        raise HTTPException(404, "No such linked PC.")
    db.delete(link)
    db.commit()
    hub.drop(link_id)
    record(db, "pc_relay.unlink", f"{link_id} {link.name}", user.email, user.id)
    return {"ok": True}


class CallIn(BaseModel):
    method: str = Field("GET", pattern="^(GET|POST)$")
    path: str = Field(min_length=2, max_length=200)
    body: dict | None = None
    link_id: str | None = Field(None, max_length=36)
    timeout: float = Field(20, ge=1, le=95)


@router.post("/call")
async def call(req: CallIn, user: User = Depends(_member), db: Session = Depends(get_db)):
    """Run one desk command on your linked PC. Returns the PC's answer as {"status", "body"}."""
    if not allowed(req.method, req.path):
        raise HTTPException(403, "That action is not available from other devices.")
    if not call_limiter.allow(f"call:{user.id}"):
        raise HTTPException(429, "Too many PC actions this minute.")
    mine = _mine(db, user)
    if req.link_id:
        mine = [link for link in mine if link.id == req.link_id]
    online = [link for link in mine if hub.online(link.id)]
    if not online:
        raise HTTPException(409, "No linked PC is connected." if mine else "Link your PC first.")
    target = min(online, key=lambda link: hub.last_seen_ago(link.id) or 0)
    who = {"id": user.id, "email": user.email, "permissions": permissions_for(user.role)}
    try:
        return await hub.call(target.id, who, req.method, req.path, req.body, req.timeout)
    except RelayError as exc:
        raise HTTPException(exc.status, str(exc)) from exc


# ------------------------------------------------------------------ the PC's side


def _pc(request: Request, db: Session) -> PcLink:
    auth = request.headers.get("authorization") or ""
    token = auth[7:].strip() if auth.lower().startswith("bearer ") else ""
    if not token.startswith(TOKEN_PREFIX) or len(token) > 120:
        raise HTTPException(401, "Missing PC link token.")
    link = db.scalar(select(PcLink).where(PcLink.token_hash == _hash(token)))
    if not link:
        raise HTTPException(401, "This PC is not linked any more.")
    seen = link.last_seen
    if seen is not None and seen.tzinfo is None:
        seen = seen.replace(tzinfo=UTC)
    if seen is None or datetime.now(UTC) - seen > timedelta(minutes=5):
        link.last_seen = datetime.now(UTC)
        db.commit()
    return link


@router.get("/pc/hello")
def pc_hello(request: Request, db: Session = Depends(get_db)):
    link = _pc(request, db)
    owner = db.get(User, link.user_id)
    return {"link_id": link.id, "name": link.name, "email": owner.email if owner else ""}


@router.get("/pc/next")
async def pc_next(request: Request, wait: float = Query(25, ge=0, le=30), db: Session = Depends(get_db)):
    link_id = _pc(request, db).id
    db.close()  # do not hold a database connection through the long-poll
    job = await hub.next(link_id, wait)
    return job if job else Response(status_code=204)


class AnswerIn(BaseModel):
    job_id: str = Field(min_length=8, max_length=64)
    status: int = Field(ge=100, le=599)
    body: dict | list | str | int | float | bool | None = None


@router.post("/pc/answer")
async def pc_answer(request: Request, db: Session = Depends(get_db)):
    link_id = _pc(request, db).id
    raw = await request.body()
    if len(raw) > MAX_ANSWER_BYTES:
        raise HTTPException(413, "Answer too large.")
    try:
        req = AnswerIn.model_validate(json.loads(raw))
    except (ValueError, TypeError) as exc:
        raise HTTPException(422, "Invalid answer.") from exc
    return {"delivered": hub.resolve(link_id, req.job_id, req.status, req.body)}
