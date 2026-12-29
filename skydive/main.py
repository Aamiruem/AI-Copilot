"""Skydive AI OS FastAPI Application Entrypoint (single-folder layout)."""

from __future__ import annotations

import asyncio
import json
from contextlib import asynccontextmanager
from typing import AsyncGenerator

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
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

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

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
        candidate = FRONTEND_DIST / full_path
        if full_path and candidate.exists() and candidate.is_file():
            return FileResponse(str(candidate))
        return FileResponse(str(FRONTEND_DIST / "index.html"))
