"""PC bridge: lets the hosted Autopilot site show PC Intelligence for the computer you are using.

A hosted server (Render) cannot see your PC. This small read-only service runs on your PC, listens only on
127.0.0.1:8765, and serves the same PC Intelligence data as /api/jarvis/pc/* to the Autopilot web app open in your
browser. Start it with `uvicorn app.pcbridge:app --host 127.0.0.1 --port 8765` (pc-bridge/install-pc-bridge.ps1 starts
it at every Windows sign-in).

Safety model:
- Read-only: it only calls the read functions of jarvis.pcinfo. Nothing is changed, closed or deleted.
- Loopback only: it binds to 127.0.0.1, and every request must come from this machine.
- Host check: the Host header must be 127.0.0.1 or localhost, so a DNS-rebinding page cannot reach it.
- Origin check: a browser request is answered only for the Autopilot app's own origins (PC_BRIDGE_ORIGINS), and CORS
  lets only those pages read the answers. Requests without an Origin come from programs on this PC, which already
  have this access.
"""
from __future__ import annotations

import asyncio
import os
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from .config import settings
from .db import get_db, init_db
from .jarvis import pcinfo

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
    try:
        yield
    finally:
        await pcinfo.sampler.stop()


app = FastAPI(title="Autopilot PC bridge", version=VERSION, lifespan=lifespan, docs_url=None, redoc_url=None,
              openapi_url=None)
ORIGINS = allowed_origins()
# Starlette runs the last-added middleware first: CORS is added before the guard, so the guard checks every request
# (preflights included) and adds the Private Network Access opt-in to the preflight answer.
app.add_middleware(CORSMiddleware, allow_origins=ORIGINS, allow_credentials=False, allow_methods=["GET"],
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


for _name, _fn in {"windows": pcinfo.windows, "services": pcinfo.services, "apps": pcinfo.installed_apps,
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
    return pcinfo.analyze(pcinfo.history(db, 1)["points"])


@app.get("/bridge/pc/answer")
async def answer(q: str = Query(min_length=2, max_length=500)):
    """A measured answer to a PC question ('how much RAM is free?'), or reply null when it is not one."""
    _gate()
    from .db import SessionLocal

    def run():
        with SessionLocal() as db:
            return pcinfo.answer(q, db)

    return await asyncio.to_thread(run) or {"reply": None}
