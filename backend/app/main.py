"""FastAPI application entrypoint:  uvicorn app.main:app --reload   (or: python run.py)"""
if __name__ == "__main__" and not __package__:
    # Run directly as `python main.py`: this module uses package-relative imports, so hand off to the
    # launcher, which starts the server the proper way (uvicorn app.main:app).
    import runpy
    import sys
    from pathlib import Path

    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    runpy.run_path(str(Path(__file__).resolve().parents[1] / "run.py"), run_name="__main__")
    raise SystemExit(0)

import asyncio  # noqa: E402
import logging
import secrets
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware

from .api.auth import router as auth_router
from .api.autopilot import router as autopilot_router
from .api.chat_hub import router as chat_hub_router
from .api.fleet import router as fleet_router
from .api.home import router as home_router
from .api.control import router as control_router
from .api.cyber import router as cyber_router
from .api.cyber_ops import router as cyber_ops_router
from .api.desktop_agents import router as desktop_agents_router
from .api.pc_relay import router as pc_relay_router
from .api.jiwa import router as jiwa_router
from .api.nexus import router as nexus_router
from .api.skydive import router as skydive_router
from .api.visionx import router as visionx_router
from .api.creator import router as creator_router
from .api.nexora import router as nexora_router
from .api.altron import router as altron_router
from .api.jarvis import router as jarvis_router
from .api.jobs import router as jobs_router
from .api.mcp import router as mcp_router
from .api.ml import router as ml_router
from .api.platform import router as platform_router
from .api.profile import router as profile_router
from .api.routes import router as api_router
from .api.search import router as search_router
from .api.signin_setup import router as signin_setup_router
from .api.site import router as site_router
from .api.social import router as social_router
from .api.webhooks import router as webhooks_router
from .api.sales_calls import router as sales_calls_router
from .api.study import router as study_router
from .api.support import router as support_router
from .api.crm import router as crm_router
from .api.life import router as life_router
from .api.life_hub import router as life_hub_router
from .api.ultron import router as ultron_router
from .api.call_assistant import router as call_assistant_router
from .api.travel import router as travel_router
from .api.voice import router as voice_router
from .api.workflows import router as workflows_router
from .api.ws import router as ws_router
from .config import settings
from .db import init_db
from .llm import get_provider
from .mcp.service import monitor as mcp_monitor
from .security.client_address import RealClientAddress
from .services.jobs import manager as job_manager
from .services.workflows import scheduler as workflow_scheduler
from .social.service import worker as social_worker
from .support.service import worker as support_worker
from .crm.tasks import worker as crm_worker

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("copilot")

try:  # optional: its certificate library depends on the system's OpenSSL, and must never stop the whole API
    from .api.alexa import router as alexa_router
except Exception:  # noqa: BLE001 - reported in the log; only the Alexa endpoints are missing then
    log.exception("Alexa is unavailable: its libraries could not be loaded. Everything else works.")
    alexa_router = None


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    from .agents.custom import load_all as load_custom_agents
    from .db import SessionLocal
    from .services import ai_brains, ai_connection, control, mail_connection, signin_connection

    with SessionLocal() as db:
        control.load_state(db)
        ai_brains.load(db)  # Claude, ChatGPT or a gateway for JARVIS
        ai_connection.load(db)  # a Gemini key saved on the AI Models page
        mail_connection.load(db)  # a mailbox connected on ALTRON's Inbox tab
        signin_connection.load(db)  # code senders and Google sign-in connected on the Admin page
        from .cyber import runner as cyber_runner

        cyber_runner.recover(db)  # assessments interrupted by a restart become retryable "failed" runs
        from .autopilot import engine as autopilot_engine

        autopilot_engine.recover_interrupted(db)  # Autopilot runs cut off by a restart become resumable
        load_custom_agents(db)
    _ = settings.workspace_path  # ensure the sandbox exists
    provider = get_provider()
    log.info("%s v%s started | provider=%s model=%s", settings.app_name, settings.app_version,
            provider.name, provider.model)
    if not settings.auth_configured:
        log.warning("JWT_SECRET is not set (32+ chars): sign-in and protected endpoints return 503 until it is.")
    await job_manager.start()
    await mcp_monitor.start()
    if settings.workflow_scheduler_seconds > 0:
        workflow_scheduler.interval = settings.workflow_scheduler_seconds
        await workflow_scheduler.start()
    if settings.support_worker_seconds > 0:
        support_worker.interval = settings.support_worker_seconds
        await support_worker.start()
    if settings.social_worker_seconds > 0:
        social_worker.interval = settings.social_worker_seconds
        await social_worker.start()
    if settings.crm_worker_seconds > 0:
        crm_worker.interval = settings.crm_worker_seconds
        await crm_worker.start()
    from .life.worker import worker as life_worker

    if settings.life_worker_seconds > 0:
        life_worker.interval = settings.life_worker_seconds
        await life_worker.start()
    from .jarvis.agents import worker as jarvis_worker

    if settings.jarvis_worker_seconds > 0:
        jarvis_worker.interval = settings.jarvis_worker_seconds
        await jarvis_worker.start()
    from .jiwa_flows import scheduler as jiwa_flow_scheduler

    if settings.jiwa_flow_seconds > 0 and settings.jarvis_allow_computer_control:
        jiwa_flow_scheduler.interval = settings.jiwa_flow_seconds
        await jiwa_flow_scheduler.start()
    from .jarvis.pcinfo import sampler as pc_sampler

    pc_sampler.interval = settings.jarvis_pc_sample_seconds
    if settings.jarvis_allow_computer_control:
        from .jarvis import pccare

        pccare.start()  # only when the person switched counting app use on
    await pc_sampler.start()  # no-op on hosted servers or when JARVIS_PC_INSIGHT / the interval is off
    try:
        yield
    finally:
        await jiwa_flow_scheduler.stop()
        await jarvis_worker.stop()
        await pc_sampler.stop()
        await crm_worker.stop()
        await life_worker.stop()
        await social_worker.stop()
        await support_worker.stop()
        await workflow_scheduler.stop()
        await mcp_monitor.stop()
        await job_manager.stop()  # graceful shutdown: running jobs go back to the queue


app = FastAPI(title=settings.app_name, version=settings.app_version, lifespan=lifespan,
            description="Autopilot multi-agent API: orchestrator, specialist agents, gated tools, approvals.",
            docs_url=None if settings.environment == "production" else "/docs",
            redoc_url=None)

# In development any local dev server may call the API, whatever port Vite picked (5173, 5174, ...). No cookies are
# used (allow_credentials=False) and signed-in calls need the Bearer token, which other origins cannot read.
LOCAL_DEV_ORIGINS = r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$" if settings.environment != "production" else None
app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origin_list, allow_origin_regex=LOCAL_DEV_ORIGINS,
                   allow_credentials=False, allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
                   allow_headers=["Content-Type", "Authorization"], expose_headers=["Retry-After"])
app.add_middleware(RealClientAddress)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    if "frame-ancestors" not in response.headers.get("content-security-policy", ""):  # Autopilot preview opts in
        response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    if settings.environment == "production":
        response.headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
    return response


@app.get("/api/cron/tick", include_in_schema=False)
async def tick(request: Request):
    """Keeps a serverless copy awake while its workers do what is due (posts, workflows, reminders, queued jobs)."""
    sent = request.headers.get("authorization", "")
    if not settings.cron_secret or not secrets.compare_digest(sent.encode(), f"Bearer {settings.cron_secret}".encode()):
        raise HTTPException(404, "Not found")
    started = time.monotonic()
    while (spent := time.monotonic() - started) < 270 and (spent < 35 or job_manager.running_ids):
        await asyncio.sleep(1)
    return {"ok": True, "seconds": round(spent), "jobs_running": len(job_manager.running_ids)}


@app.get("/health")
def health():
    provider = get_provider()
    return {"status": "ok", "service": settings.app_name, "version": settings.app_version,
            "provider": provider.name, "model_available": provider.available,
            "auth_configured": settings.auth_configured}


app.include_router(auth_router)
if alexa_router is not None:
    app.include_router(alexa_router)
app.include_router(autopilot_router)
app.include_router(control_router)
app.include_router(cyber_router)
app.include_router(cyber_ops_router)
app.include_router(desktop_agents_router)
app.include_router(pc_relay_router)
app.include_router(jiwa_router)
app.include_router(nexus_router)
app.include_router(skydive_router)
app.include_router(visionx_router)
app.include_router(creator_router)
app.include_router(nexora_router)
app.include_router(altron_router)
app.include_router(jarvis_router)
app.include_router(api_router)
app.include_router(chat_hub_router)
app.include_router(fleet_router)
app.include_router(home_router)
app.include_router(jobs_router)
app.include_router(platform_router)
app.include_router(profile_router)
app.include_router(mcp_router)
app.include_router(ml_router)
app.include_router(search_router)
app.include_router(signin_setup_router)
app.include_router(site_router)
app.include_router(social_router)
app.include_router(webhooks_router)
app.include_router(workflows_router)
app.include_router(support_router)
app.include_router(crm_router)
app.include_router(life_hub_router)  # before /api/life/{kind}
app.include_router(life_router)
app.include_router(ultron_router)
app.include_router(call_assistant_router)
app.include_router(sales_calls_router)
app.include_router(study_router)
app.include_router(travel_router)
app.include_router(voice_router)
app.include_router(ws_router)
