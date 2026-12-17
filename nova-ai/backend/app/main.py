"""FastAPI application factory."""
import asyncio
import importlib
import logging
import time
import uuid
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api import auth, chat, conversations, documents, system
from app.core.config import get_settings
from app.core.logging import setup_logging
from app.database.session import Base, engine

log = logging.getLogger("app")


@asynccontextmanager
async def lifespan(app: FastAPI):
    s = get_settings()
    setup_logging(s.debug)
    if s.environment == "development":  # production uses Alembic migrations
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
    if s.vector_store == "qdrant":  # slow to import: load it now, off the event loop, not in the first question
        app.state.warm_up = asyncio.create_task(asyncio.to_thread(importlib.import_module, "qdrant_client"))
    log.info("startup complete env=%s model=%s vector_store=%s", s.environment, s.llm_model, s.vector_store)
    yield
    await engine.dispose()


def create_app() -> FastAPI:
    s = get_settings()
    app = FastAPI(title=f"{s.app_name} API", version="1.0.0", lifespan=lifespan,
                  docs_url=f"{s.api_prefix}/docs", openapi_url=f"{s.api_prefix}/openapi.json")
    app.add_middleware(CORSMiddleware, allow_origins=s.cors_origins, allow_credentials=True,
                       allow_methods=["*"], allow_headers=["*"])

    @app.middleware("http")
    async def access_log(request: Request, call_next):
        rid = request.headers.get("x-request-id", uuid.uuid4().hex[:12])
        start = time.perf_counter()
        try:
            response = await call_next(request)
        except Exception:
            log.exception("unhandled error", extra={"request_id": rid, "path": request.url.path})
            return JSONResponse({"detail": "Internal server error", "request_id": rid}, status_code=500)
        response.headers["x-request-id"] = rid
        log.info("request", extra={"request_id": rid, "path": request.url.path, "status": response.status_code,
                                   "latency_ms": round((time.perf_counter() - start) * 1000, 1)})
        return response

    for r in (auth.router, chat.router, conversations.router, documents.router, system.router):
        app.include_router(r, prefix=s.api_prefix)
    return app


app = create_app()
