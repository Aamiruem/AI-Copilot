"""PC bridge: lets the hosted Autopilot site show PC Intelligence for the computer you are using.

A hosted server (Render) cannot see your PC. This small read-only service runs on your PC, listens only on
127.0.0.1:8765, and serves the same PC Intelligence data as /api/jarvis/pc/* to the Autopilot web app open in your
browser. Start it with `uvicorn app.pcbridge:app --host 127.0.0.1 --port 8765` (pc-bridge/install-pc-bridge.ps1 starts
it at every Windows sign-in).

It also lets the hosted site run the desktop agents (Jiwa and Freefall, app/desktop_agents.py) on this PC.

Safety model:
- PC Intelligence is read-only: it only calls the read functions of jarvis.pcinfo.
- Desktop agents and computer control (/bridge/desk/*) act on this PC, so they need more: computer control switched on in backend/.env
  (JARVIS_ALLOW_COMPUTER_CONTROL=true), and a signed-in Autopilot session whose role holds desktop.agents. The page
  sends its access token and its API address; the address must be one of PC_BRIDGE_APIS, and that server's
  /api/auth/me must accept the token and list the permission. Answers are cached for two minutes.
- Loopback only: it binds to 127.0.0.1, and every request must come from this machine.
- Host check: the Host header must be 127.0.0.1 or localhost, so a DNS-rebinding page cannot reach it.
- Origin check: a browser request is answered only for the Autopilot app's own origins (PC_BRIDGE_ORIGINS), and CORS
  lets only those pages read the answers. Requests without an Origin come from programs on this PC, which already
  have this access.
"""
from __future__ import annotations

import asyncio
import hashlib
import os
import time
from contextlib import asynccontextmanager

import httpx
from typing import Literal

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .config import settings
from .db import get_db, init_db
from . import desktop_agents as agents
from . import pc_apps
from .api.jiwa_flows import make_router
from .api.pc_desk import make_pc_router
from .jarvis import computer, hands, pcinfo, pcwatch
from .pc_relay_client import relay
from .security.rate_limit import RateLimiter

PORT = 8765
DEFAULT_ORIGINS = (
    "https://ai-copilot-7jkj.vercel.app",
    "https://ai-copilot-pi-orpin.vercel.app",
    "https://aamir-ai.onrender.com",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
)
HOSTS = {"127.0.0.1", "localhost", "[::1]"}
VERSION = "1.0"


def allowed_origins() -> list[str]:
    extra = [o.strip().rstrip("/") for o in os.environ.get("PC_BRIDGE_ORIGINS", "").split(",") if o.strip()]
    return list(dict.fromkeys([*DEFAULT_ORIGINS, *extra]))


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    pcinfo.sampler.interval = settings.jarvis_pc_sample_seconds
    await pcinfo.sampler.start()  # trends keep recording while only the bridge runs
    relay.start(app)  # a linked PC connects out to the online server (app/pc_relay_client.py)
    try:
        yield
    finally:
        await relay.stop()
        await pcinfo.sampler.stop()


app = FastAPI(title="Autopilot PC bridge", version=VERSION, lifespan=lifespan, docs_url=None, redoc_url=None,
              openapi_url=None)
ORIGINS = allowed_origins()
# Starlette runs the last-added middleware first: CORS is added before the guard, so the guard checks every request
# (preflights included) and adds the Private Network Access opt-in to the preflight answer.
app.add_middleware(CORSMiddleware, allow_origins=ORIGINS, allow_credentials=False, allow_methods=["GET", "POST"],
                   allow_headers=["*"], allow_private_network=True, max_age=600)


@app.middleware("http")
async def guard(request: Request, call_next):
    host = (request.headers.get("host") or "").rsplit(":", 1)[0].lower()
    if host not in HOSTS:
        return JSONResponse({"detail": "The PC bridge only answers requests addressed to 127.0.0.1."}, 403)
    client = request.client.host if request.client else ""
    if client not in pcinfo.LOOPBACK:
        return JSONResponse({"detail": "The PC bridge only answers this computer."}, 403)
    origin = (request.headers.get("origin") or "").rstrip("/")
    if origin and origin not in ORIGINS:
        return JSONResponse({"detail": "This site may not read your PC."}, 403)
    response = await call_next(request)
    if request.method == "OPTIONS" and origin:
        # Chrome's Private/Local Network Access: a public https page may reach 127.0.0.1 only with this opt-in
        response.headers["Access-Control-Allow-Private-Network"] = "true"
    return response


def _gate() -> None:
    if not pcinfo.local_ok():
        raise HTTPException(503, "PC Intelligence is switched off (JARVIS_PC_INSIGHT=false in backend/.env).")


@app.get("/bridge/health")
def health():
    return {"ok": True, "service": "pc-bridge", "version": VERSION}


@app.get("/bridge/pc/status")
def status(request: Request):
    return {**pcinfo.access(request.client.host if request.client else None), "bridge": True,
            "sampling": pcinfo.sampler._task is not None, "interval_s": settings.jarvis_pc_sample_seconds}


@app.get("/bridge/pc/overview")
async def overview():
    _gate()
    live, procs = await asyncio.gather(asyncio.to_thread(pcinfo.live), asyncio.to_thread(pcinfo.processes, 10))
    return {"live": live, "processes": procs}


def _simple(name: str, fn):
    async def endpoint():
        _gate()
        return await asyncio.to_thread(fn)

    endpoint.__name__ = f"pc_{name}"
    app.get(f"/bridge/pc/{name}")(endpoint)


for _name, _fn in {"live": pcinfo.live, "windows": pcinfo.windows, "services": pcinfo.services, "apps": pcinfo.installed_apps,
                   "startup": pcinfo.startup_apps, "network": pcinfo.network, "tools": pcinfo.dev_tools,
                   "temps": pcinfo.temperatures}.items():
    _simple(_name, _fn)


@app.get("/bridge/pc/specs")
async def specs(refresh: bool = False):
    _gate()
    return await asyncio.to_thread(pcinfo.specs, refresh)


@app.get("/bridge/pc/errors")
async def errors(hours: int = Query(24, ge=1, le=168)):
    _gate()
    return await asyncio.to_thread(pcinfo.recent_errors, hours)


@app.get("/bridge/pc/history")
def history(hours: int = Query(24, ge=1, le=168), db: Session = Depends(get_db)):
    _gate()
    return pcinfo.history(db, hours)


@app.get("/bridge/pc/analyze")
def analyze(db: Session = Depends(get_db)):
    _gate()
    return pcinfo.analyze_now(db)


@app.get("/bridge/pc/watch")
def watch(db: Session = Depends(get_db)):
    """The auto-watch rules and what they noticed. Switching a rule needs a sign-in: /bridge/desk/computer/watch."""
    _gate()
    return pcwatch.status(db)


@app.get("/bridge/pc/answer")
async def answer(q: str = Query(min_length=2, max_length=500)):
    """A measured answer to a PC question ('how much RAM is free?'), or reply null when it is not one."""
    _gate()
    from .db import SessionLocal

    def run():
        with SessionLocal() as db:
            return pcinfo.answer(q, db)

    return await asyncio.to_thread(run) or {"reply": None}


# ------------------------------------------------------------------ desktop agents (Jiwa, Freefall) for the hosted site
DEFAULT_APIS = ("https://autopilot-api-one.vercel.app", "http://127.0.0.1:8000", "http://localhost:8000")
SESSION_TTL = 120
_sessions: dict[str, tuple[float, dict]] = {}
desk = APIRouter(prefix="/bridge/desk")


def allowed_apis() -> set[str]:
    extra = [a.strip().rstrip("/") for a in os.environ.get("PC_BRIDGE_APIS", "").split(",") if a.strip()]
    return {*DEFAULT_APIS, *extra}


async def _signed_in(request: Request) -> dict:
    """The Autopilot user behind this request, checked with the server the page signed in to. Commands relayed from
    another device (app/pc_relay_client.py) were already signed in there and carry this process's own key."""
    relayed = relay.user_for(request)
    if relayed is not None:
        return relayed
    auth = request.headers.get("authorization") or ""
    base = (request.headers.get("x-autopilot-api") or "").strip().rstrip("/")
    if not auth.lower().startswith("bearer ") or len(auth) < 20:
        raise HTTPException(401, "Sign in to Autopilot first.")
    if base not in allowed_apis():
        raise HTTPException(403, "This Autopilot server may not control your PC.")
    fp = hashlib.sha256(f"{base} {auth}".encode()).hexdigest()
    hit = _sessions.get(fp)
    if hit and time.monotonic() - hit[0] < SESSION_TTL:
        return hit[1]
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            r = await client.get(f"{base}/api/auth/me", headers={"Authorization": auth})
    except httpx.HTTPError as exc:
        raise HTTPException(502, "Could not check your sign-in with the Autopilot server.") from exc
    if r.status_code == 401:
        raise HTTPException(401, "Your sign-in expired. Sign in again.")
    if r.status_code != 200:
        raise HTTPException(502, "The Autopilot server did not confirm your sign-in.")
    user = r.json()
    if "desktop.agents" not in (user.get("permissions") or []):
        raise HTTPException(403, "Your role cannot run desktop agents. Ask an admin.")
    if len(_sessions) > 200:
        _sessions.clear()
    _sessions[fp] = (time.monotonic(), user)
    return user


def _desk_access(request: Request) -> dict:
    return {**computer.access(request.client.host if request.client else None), "hosted": False, "bridge": True}


async def _desk(request: Request) -> dict:
    a = _desk_access(request)
    if not a["enabled"]:
        raise HTTPException(403, a["reason"])
    return await _signed_in(request)


async def _flows_owner(request: Request) -> str:
    email = str((await _desk(request)).get("email") or "").strip().lower()
    if not email:
        raise HTTPException(502, "The Autopilot server did not say who is signed in.")
    return email


desk.include_router(make_router(_flows_owner, _flows_owner))  # before /jiwa/{action}, which would match /jiwa/flows


async def _call(fn, *args):
    try:
        return await asyncio.to_thread(fn, *args)
    except agents.AgentError as exc:
        raise HTTPException(exc.status, str(exc)) from exc


def _key() -> str:
    key = agents.gemini_key()
    if not key:
        raise HTTPException(409, "Add your Gemini key (LLM_API_KEY) to backend/.env on this PC: Freefall uses it.")
    return key


class _Command(BaseModel):
    text: str = Field(min_length=1, max_length=2000)


class _Run(BaseModel):
    task: str = Field("", max_length=2000)
    live: bool = False
    voice: bool = False
    speed: Literal["fast", "careful"] = "fast"
    instant: bool = True


class _Answer(BaseModel):
    yes: bool


@desk.get("/status")
async def desk_status(request: Request):
    a = _desk_access(request)
    await _signed_in(request)
    out = {"access": a}
    if a["enabled"]:
        jiwa, freefall = await asyncio.gather(asyncio.to_thread(agents.jiwa_status),
                                              asyncio.to_thread(agents.freefall_status))
        out |= {"jiwa": jiwa, "freefall": freefall}
        pc_apps.warm()
        if freefall.get("installed"):
            agents.warm_models(agents.gemini_key())
    return out


@desk.get("/apps")
async def desk_apps(request: Request):
    await _desk(request)
    return await _call(pc_apps.names)


_JIWA = {"open", "wake", "listen", "settings", "bar", "stop", "close"}  # looked up on agents when called


@desk.post("/jiwa/command")
async def desk_jiwa_command(req: _Command, request: Request):
    await _desk(request)
    return await _call(agents.jiwa_command, req.text)


@desk.post("/jiwa/instant")
async def desk_jiwa_instant(req: _Command, request: Request):
    """For the online SkyDive page: do the request on this PC when Jiwa can do every step of it instantly, else
    {"instant": false} and the page asks the AI. Registered before /jiwa/{action}, which would match it."""
    await _desk(request)
    out = await _call(agents.jiwa_instant, req.text)
    return {"instant": True, **out} if out else {"instant": False}


@desk.post("/jiwa/{action}")
async def desk_jiwa(action: str, request: Request):
    if action not in _JIWA:
        raise HTTPException(404, "Unknown Jiwa action.")
    await _desk(request)
    return await _call(getattr(agents, f"jiwa_{action}"))


@desk.post("/freefall/models")
async def desk_models(request: Request):
    await _desk(request)
    try:
        m = await agents.pick_models(_key(), refresh=True)
    except agents.AgentError as exc:
        raise HTTPException(exc.status, str(exc)) from exc
    return {"planner": m["planner"], "stt": m["stt"]}


@desk.post("/freefall/run")
async def desk_run(req: _Run, request: Request):
    await _desk(request)
    if not req.voice and not req.task.strip():
        raise HTTPException(422, "Describe the task for Freefall, or use voice.")
    if req.instant and not req.voice:
        out = await _call(agents.freefall_instant, req.task, req.live)
        if out:
            return out
    key = _key()
    try:
        m = await agents.pick_models(key)
    except agents.AgentError as exc:
        raise HTTPException(exc.status, str(exc)) from exc
    return await _call(agents.freefall_start, req.task, req.live, req.voice, agents.planner_for(m, req.speed), m["stt"], key)


@desk.get("/freefall/run")
async def desk_view(request: Request, since: int = Query(0, ge=0)):
    await _desk(request)
    return {"run": agents.freefall_view(since)}


@desk.post("/freefall/answer")
async def desk_answer(req: _Answer, request: Request):
    await _desk(request)
    return await _call(agents.freefall_answer, req.yes)


@desk.post("/freefall/stop")
async def desk_stop(request: Request):
    await _desk(request)
    return await _call(agents.freefall_stop)


# ------------------------------------------------------------------ link this PC for use from other devices
class _LinkIn(BaseModel):
    token: str = Field(min_length=20, max_length=120, pattern=r"^pcl_[A-Za-z0-9_-]+$")


async def _here(request: Request) -> dict:
    """Linking changes this PC, so it is only done from a page on this PC, never through the relay itself."""
    if relay.user_for(request) is not None:
        raise HTTPException(403, "Link or unlink this PC from the PC itself.")
    return await _desk(request)


@desk.get("/relay")
async def desk_relay(request: Request):
    await _desk(request)
    return relay.info()


@desk.post("/relay/link")
async def desk_relay_link(req: _LinkIn, request: Request):
    user = await _here(request)
    base = (request.headers.get("x-autopilot-api") or "").strip().rstrip("/")  # checked by _signed_in
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            r = await client.get(f"{base}/api/pc-relay/pc/hello", headers={"Authorization": f"Bearer {req.token}"})
    except httpx.HTTPError as exc:
        raise HTTPException(502, "Could not reach the online server to check the link.") from exc
    if r.status_code != 200:
        raise HTTPException(400, "The online server did not accept this link. Try again.")
    hello = r.json()
    if str(hello.get("email") or "").lower() != str(user.get("email") or "").lower():
        raise HTTPException(403, "That link belongs to another account.")
    await relay.relink(base, req.token, str(hello.get("link_id") or ""), str(hello.get("name") or "My PC"),
                       str(user.get("email") or ""))
    return relay.info()


@desk.post("/relay/unlink")
async def desk_relay_unlink(request: Request):
    await _here(request)
    await relay.unlink()
    return relay.info()


# ------------------------------------------------------------------ computer control for the hosted site
# The same actions as /api/jarvis/computer/* (open an allow-listed app, list or search Downloads/Documents/Desktop,
# tidy Downloads with undo, "why is my PC slow"), for a page signed in to the online server. Same gate as Jiwa.
computer_limiter = RateLimiter(30)


async def _pc(request: Request) -> dict:
    user = await _desk(request)
    if not computer_limiter.allow(f"bridge-pc:{user.get('id') or user.get('email')}"):
        raise HTTPException(429, "Too many computer actions this minute.")
    return user


async def _pc_run(fn, *args):
    try:
        return await asyncio.to_thread(fn, *args)
    except computer.ControlError as exc:
        raise HTTPException(exc.status, str(exc)) from exc


class _Launch(BaseModel):
    app: str = Field(min_length=2, max_length=40, pattern=r"^[a-z]+$")


@desk.get("/computer/status")
async def desk_computer_status(request: Request):
    await _signed_in(request)
    a = _desk_access(request)
    folders = {k: str(v) for k, v in computer.roots().items()} if a["enabled"] else {}
    return {**a, "folders": folders, "apps": sorted(computer.APPS["win32"])}


@desk.post("/computer/launch")
async def desk_computer_launch(req: _Launch, request: Request):
    await _pc(request)
    await _pc_run(computer.launch, req.app)
    return {"ok": True, "app": req.app}


class _Watch(BaseModel):
    rule: Literal["memory", "cpu", "disk", "battery"]
    on: bool


@desk.post("/computer/watch")
async def desk_computer_watch(req: _Watch, request: Request, db: Session = Depends(get_db)):
    await _pc(request)
    return pcwatch.switch(db, req.rule, req.on)


class _Close(BaseModel):
    name: str = Field(min_length=3, max_length=80, pattern=r"^[\w .()+-]+\.exe$")


@desk.post("/computer/close")
async def desk_computer_close(req: _Close, request: Request):
    await _pc(request)
    return await _pc_run(computer.close_program, req.name)


@desk.get("/computer/files")
async def desk_computer_files(request: Request, folder: Literal["downloads", "documents", "desktop"] = "downloads"):
    await _pc(request)
    return await _pc_run(computer.list_folder, folder)


@desk.get("/computer/search")
async def desk_computer_search(request: Request, q: str = Query(min_length=2, max_length=100)):
    await _pc(request)
    return await _pc_run(computer.search, q)


@desk.get("/computer/largest")
async def desk_computer_largest(request: Request, folder: computer.ReadFolder = "downloads"):
    await _pc(request)
    return await _pc_run(computer.largest, folder)


@desk.get("/computer/duplicates")
async def desk_computer_duplicates(request: Request, folder: computer.ReadFolder = "downloads"):
    await _pc(request)
    return await _pc_run(computer.duplicates, folder)


@desk.get("/computer/history")
async def desk_computer_history(request: Request):
    user = await _pc(request)
    return await _pc_run(computer.undo_history, str(user.get("id") or user.get("email")))


@desk.post("/computer/organize/plan")
async def desk_computer_plan(request: Request, folder: Literal["downloads", "desktop"] = "downloads"):
    user = await _pc(request)
    return await _pc_run(computer.plan_organize, str(user.get("id") or user.get("email")), folder)


@desk.post("/computer/save")
async def desk_computer_save(req: computer.SaveIn, request: Request):
    await _pc(request)
    return await _pc_run(computer.save_new, req.name, req.text)


@desk.post("/computer/organize/{plan_id}/{action}")
async def desk_computer_organize(plan_id: str, action: Literal["apply", "undo"], request: Request):
    user = await _pc(request)
    fn = computer.apply_organize if action == "apply" else computer.undo_organize
    return await _pc_run(fn, str(user.get("id") or user.get("email")), plan_id)


@desk.get("/computer/diagnose")
async def desk_computer_diagnose(request: Request):
    await _pc(request)
    return await _pc_run(computer.diagnose)


hands_limiter = RateLimiter(120)
screen_limiter = RateLimiter(240)


async def _hands_user(request: Request, limiter: RateLimiter) -> None:
    """The mouse, the keyboard and the live screen are only for a page open on this PC, never through the relay."""
    if relay.user_for(request) is not None:
        raise HTTPException(403, "The mouse and the live screen work only from a page on the PC itself.")
    user = await _desk(request)
    if not limiter.allow(f"bridge-hands:{user.get('id') or user.get('email')}"):
        raise HTTPException(429, "Too many steps this minute.")


async def _pc_owner(request: Request) -> dict:
    """Files, the terminal and the switches are only for a page open on this PC, like the mouse."""
    if relay.user_for(request) is not None:
        raise HTTPException(403, "This works only from a page on the PC itself.")
    user = await _desk(request)
    email = str(user.get("email") or "").strip().lower()
    if not email:
        raise HTTPException(502, "The Autopilot server did not say who is signed in.")
    return {"email": email}  # accounts of the online server are not in this PC's own database


desk.include_router(make_pc_router(_pc_owner))


@desk.post("/computer/hands")
async def desk_hands(req: hands.HandsIn, request: Request):
    await _hands_user(request, hands_limiter)
    return await _pc_run(hands.do, req)


@desk.post("/computer/hands/stop")
async def desk_hands_stop(request: Request):
    await _hands_user(request, screen_limiter)
    return await _pc_run(hands.stop)


@desk.get("/computer/screen")
async def desk_screen(request: Request):
    await _hands_user(request, screen_limiter)
    return await _pc_run(hands.screen)


app.include_router(desk)
