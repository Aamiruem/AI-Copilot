"""Skydive AI OS FastAPI Application Entrypoint (single-folder layout)."""

from __future__ import annotations

import asyncio
import json
from contextlib import asynccontextmanager
from typing import AsyncGenerator
from urllib.parse import urlsplit

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

import router_assistant
import router_rag
import router_social
import router_system
import router_workflows
from config import settings
from scheduler import scheduler
from telemetry_ml import telemetry_ml


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncGenerator[None, None]:
    scheduler.start()
    try:
        yield
    finally:
        await scheduler.stop()


app = FastAPI(
    title="Skydive AI OS",
    description="Original Full-Stack & AI/ML Operating Hub for Windows PC Control & Social Automation",
    version="1.0.0",
    lifespan=lifespan,
)

LOCAL_HOSTS = {"127.0.0.1", "localhost"}
DEV_UI_ORIGINS = {f"http://{h}:{settings.dev_port}" for h in LOCAL_HOSTS}

# Autopilot (its installed app, spare port and dev server) shows Skydive on its SkyDive page; no other site may frame it.
FRAME_ANCESTORS = "frame-ancestors 'self' " + " ".join(f"http://{h}:{p}" for h in sorted(LOCAL_HOSTS) for p in (5173, 5183))


def _is_own_page(request: Request) -> bool:
    """Only Skydive's own page may call this API: it can run commands on this PC and has no login.

    The Host check stops DNS rebinding; the Origin and Sec-Fetch-Site checks stop other websites.
    """
    host = request.headers.get("host", "")
    if urlsplit(f"//{host}").hostname not in LOCAL_HOSTS:
        return False
    origin = request.headers.get("origin")
    if origin is not None:
        return origin == f"http://{host}" or origin in DEV_UI_ORIGINS
    if request.url.path.startswith("/api/"):
        return request.headers.get("sec-fetch-site", "none") in {"none", "same-origin"}
    return True


@app.middleware("http")
async def only_own_page(request: Request, call_next):
    if not _is_own_page(request):
        return JSONResponse({"detail": "Blocked: this request did not come from Skydive's own page."}, status_code=403)
    response = await call_next(request)
    response.headers["Content-Security-Policy"] = FRAME_ANCESTORS
    return response


app.include_router(router_system.router)
app.include_router(router_social.router)
app.include_router(router_rag.router)
app.include_router(router_workflows.router)
app.include_router(router_assistant.router)


@app.get("/api/health")
def health() -> dict:
    return {"status": "ok", "service": "skydive-ai-os", "version": "1.0.0"}


@app.get("/api/stream/telemetry")
async def stream_telemetry() -> StreamingResponse:
    """Server-Sent Events live telemetry stream with ML anomaly detection & forecasting."""

    async def event_generator() -> AsyncGenerator[str, None]:
        while True:
            snap = await asyncio.to_thread(telemetry_ml.collect_snapshot, False)
            forecast = await asyncio.to_thread(telemetry_ml.forecast, 6)
            payload = json.dumps({"snapshot": snap, "forecast": forecast})
            yield f"data: {payload}\n\n"
            await asyncio.sleep(2.0)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


FRONTEND_DIST = settings.project_root / "dist"
if FRONTEND_DIST.exists() and (FRONTEND_DIST / "index.html").exists():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str) -> FileResponse:
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API endpoint not found")
        candidate = (FRONTEND_DIST / full_path).resolve()
        if full_path and candidate.is_relative_to(FRONTEND_DIST.resolve()) and candidate.is_file():
            return FileResponse(str(candidate))
        return FileResponse(str(FRONTEND_DIST / "index.html"))
