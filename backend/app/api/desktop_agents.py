"""Desktop agents API: the Jiwa and Freefall pages. Local only, opt-in, permission-gated (see app/desktop_agents.py)."""
import asyncio
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .. import desktop_agents as agents
from .. import pc_apps
from ..db import get_db
from ..jarvis import computer, pcinfo
from ..models import User
from ..security.auth import current_user
from ..security.rate_limit import RateLimiter
from ..security.rbac import has
from ..services import control
from ..services.audit import record
from .jiwa_flows import make_router

router = APIRouter(prefix="/api/desktop-agents", tags=["desktop-agents"])
limiter = RateLimiter(40)
PERMISSION = "desktop.agents"


def _access(request: Request, user: User) -> dict:
    a = {**computer.access(request.client.host if request.client else None), "hosted": pcinfo.hosted()}
    if a["enabled"] and not has(user, PERMISSION):
        a = {**a, "enabled": False, "reason": "Your role cannot run desktop agents. Ask an admin."}
    return a


def _gate(request: Request, user: User) -> None:
    a = _access(request, user)
    if not a["enabled"]:
        raise HTTPException(403, a["reason"])
    if not limiter.allow(f"desk:{user.id}"):
        raise HTTPException(429, "Too many desktop-agent actions this minute.")


def _flows_act(request: Request, user: User = Depends(current_user)) -> str:
    _gate(request, user)
    return user.email


def _flows_read(request: Request, user: User = Depends(current_user)) -> str:
    a = _access(request, user)
    if not a["enabled"]:
        raise HTTPException(403, a["reason"])
    return user.email


router.include_router(make_router(_flows_act, _flows_read))


async def _call(fn, *args):
    try:
        return await asyncio.to_thread(fn, *args)
    except agents.AgentError as exc:
        raise HTTPException(exc.status, str(exc)) from exc


def _key() -> str:
    key = agents.gemini_key()
    if not key:
        raise HTTPException(409, "Connect Google Gemini on the AI Models page first: Freefall uses the same key.")
    return key


@router.get("/status")
async def status(request: Request, user: User = Depends(current_user)):
    a = _access(request, user)
    out = {"access": a}
    if a["enabled"]:
        jiwa, freefall = await asyncio.gather(asyncio.to_thread(agents.jiwa_status),
                                              asyncio.to_thread(agents.freefall_status))
        out |= {"jiwa": jiwa, "freefall": freefall}
        pc_apps.warm()
        if freefall.get("installed"):
            agents.warm_models(agents.gemini_key())
    return out


@router.get("/apps")
async def apps(request: Request, user: User = Depends(current_user)):
    """The names of the apps installed on this PC. "open <name>" opens one (app/pc_quick.py)."""
    a = _access(request, user)
    if not a["enabled"]:
        raise HTTPException(403, a["reason"])
    return await asyncio.to_thread(pc_apps.names)


# ------------------------------------------------------------------ Jiwa
class JiwaCommandIn(BaseModel):
    text: str = Field(min_length=1, max_length=2000)


@router.post("/jiwa/open")
async def jiwa_open(request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _gate(request, user)
    out = await _call(agents.jiwa_open)
    record(db, "desktop.jiwa.open", "", user.email, user.id)
    return out


@router.post("/jiwa/command")
async def jiwa_command(req: JiwaCommandIn, request: Request, user: User = Depends(current_user),
                       db: Session = Depends(get_db)):
    _gate(request, user)
    out = await _call(agents.jiwa_command, req.text)
    record(db, "desktop.jiwa.command", req.text[:200], user.email, user.id)
    return out


@router.post("/jiwa/instant")
async def jiwa_instant(req: JiwaCommandIn, request: Request, user: User = Depends(current_user),
                       db: Session = Depends(get_db)):
    """Do the request at once when every step of it is understood on this PC, else {"instant": false}: the page then
    hands it to Jiwa (work on the screen) or to the AI (questions). Same as the PC bridge's route."""
    _gate(request, user)
    if control.is_halted():
        raise HTTPException(409, "The emergency stop is on. Turn it off before the PC does anything.")
    out = await _call(agents.jiwa_instant, req.text)
    if not out:
        return {"instant": False}
    record(db, "desktop.jiwa.command", req.text[:200], user.email, user.id)
    return {"instant": True, **out}


@router.post("/jiwa/wake")
async def jiwa_wake(request: Request, user: User = Depends(current_user)):
    """Start Jiwa quietly in the tray when it is closed."""
    _gate(request, user)
    return await _call(agents.jiwa_wake)


@router.post("/jiwa/listen")
async def jiwa_listen(request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _gate(request, user)
    out = await _call(agents.jiwa_listen)
    record(db, "desktop.jiwa.listen", "", user.email, user.id)
    return out


@router.post("/jiwa/settings")
async def jiwa_settings(request: Request, user: User = Depends(current_user)):
    _gate(request, user)
    return await _call(agents.jiwa_settings)


@router.post("/jiwa/bar")
async def jiwa_bar(request: Request, user: User = Depends(current_user)):
    """Show or hide Jiwa's floating bar."""
    _gate(request, user)
    return await _call(agents.jiwa_bar)


@router.post("/jiwa/stop")
async def jiwa_stop(request: Request, user: User = Depends(current_user)):
    _gate(request, user)
    return await _call(agents.jiwa_stop)


@router.post("/jiwa/close")
async def jiwa_close(request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _gate(request, user)
    out = await _call(agents.jiwa_close)
    record(db, "desktop.jiwa.close", "", user.email, user.id)
    return out


# ------------------------------------------------------------------ Freefall
class FreefallRunIn(BaseModel):
    task: str = Field("", max_length=2000)
    live: bool = False
    voice: bool = False
    speed: Literal["fast", "careful"] = "fast"
    instant: bool = True  # let Jiwa's instant engine take tasks it fully understands


class AnswerIn(BaseModel):
    yes: bool


@router.post("/freefall/models")
async def freefall_models(request: Request, user: User = Depends(current_user)):
    """Check again which Gemini models the key may use (after Google changes its free models)."""
    _gate(request, user)
    try:
        m = await agents.pick_models(_key(), refresh=True)
    except agents.AgentError as exc:
        raise HTTPException(exc.status, str(exc)) from exc
    return {"planner": m["planner"], "stt": m["stt"]}


@router.post("/freefall/run")
async def freefall_run(req: FreefallRunIn, request: Request, user: User = Depends(current_user),
                       db: Session = Depends(get_db)):
    _gate(request, user)
    if not req.voice and not req.task.strip():
        raise HTTPException(422, "Describe the task for Freefall, or use voice.")
    if req.instant and not req.voice:
        out = await _call(agents.freefall_instant, req.task, req.live)
        if out:
            mode = "live" if req.live else "dry run"
            record(db, "desktop.freefall.run", f"{mode} instant: {req.task[:200]}", user.email, user.id)
            return out
    key = _key()
    try:
        m = await agents.pick_models(key)
    except agents.AgentError as exc:
        raise HTTPException(exc.status, str(exc)) from exc
    out = await _call(agents.freefall_start, req.task, req.live, req.voice, agents.planner_for(m, req.speed), m["stt"], key)
    mode = "live" if req.live else "dry run"
    record(db, "desktop.freefall.run", f"{mode}{' voice' if req.voice else ''}: {req.task[:200]}", user.email, user.id)
    return out


@router.get("/freefall/run")
def freefall_view(request: Request, since: int = Query(0, ge=0), user: User = Depends(current_user)):
    a = _access(request, user)
    if not a["enabled"]:
        raise HTTPException(403, a["reason"])
    return {"run": agents.freefall_view(since)}


@router.post("/freefall/answer")
async def freefall_answer(req: AnswerIn, request: Request, user: User = Depends(current_user),
                          db: Session = Depends(get_db)):
    _gate(request, user)
    out = await _call(agents.freefall_answer, req.yes)
    record(db, "desktop.freefall.answer", "yes" if req.yes else "no", user.email, user.id)
    return out


@router.post("/freefall/stop")
async def freefall_stop(request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    a = _access(request, user)  # no rate limit: stopping must always work
    if not a["enabled"]:
        raise HTTPException(403, a["reason"])
    out = await _call(agents.freefall_stop)
    record(db, "desktop.freefall.stop", "", user.email, user.id)
    return out
