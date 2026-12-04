"""Model router: picks a model per task from the models this server really offers, and records every call.

Order of choice: project override > the user's per-task route > the first offered model whose kind suits the task
(reasoning for planning/debugging, vision for design, fast for docs...) > the server default. A model is only ever
chosen from `chat_models.listing()`, so nothing unavailable is shown as connected.
"""
from __future__ import annotations

import time
from datetime import UTC, datetime, timedelta

from sqlalchemy.orm import Session

from ..config import settings
from ..llm import LLMError, get_provider
from ..models import AutopilotModelCall, AutopilotPrefs, dumps, loads
from ..services import chat_models
from .catalog import TASKS


def routes_for(db: Session, user_id: str) -> dict[str, str]:
    p = db.get(AutopilotPrefs, user_id)
    return {k: v for k, v in (loads(p.routes, {}) if p else {}).items() if k in TASKS and isinstance(v, str)}


def save_routes(db: Session, user_id: str, routes: dict[str, str], allowed: set[str]) -> dict[str, str]:
    clean = {}
    for task, model in routes.items():
        if task not in TASKS:
            raise ValueError(f"Unknown task: {task}")
        if model and model not in allowed:
            raise ValueError(f"Model '{model}' is not offered by this server.")
        if model:
            clean[task] = model
    p = db.get(AutopilotPrefs, user_id) or AutopilotPrefs(user_id=user_id)
    p.routes = dumps(clean)
    db.add(p)
    db.commit()
    return clean


async def choose(db: Session, user_id: str, task: str, override: str = "") -> dict:
    """{model, reason, available}. model "" + available False = demo mode (no language model)."""
    listing = await chat_models.listing()
    models = listing.get("models", [])
    if not models:
        return {"model": "", "reason": "No language model is connected (demo mode).", "available": False}
    ids = {m["id"] for m in models}
    if override and override in ids:
        return {"model": override, "reason": "Project model override", "available": True}
    route = routes_for(db, user_id).get(task, "")
    if route in ids:
        return {"model": route, "reason": "Your routing choice", "available": True}
    by_kind: dict[str, str] = {}
    for m in models:
        by_kind.setdefault(m["kind"], m["id"])
    for kind in TASKS.get(task, {}).get("kinds", []):
        if kind in by_kind:
            if by_kind[kind] == listing.get("default"):
                return {"model": by_kind[kind], "reason": "Server default model", "available": True}
            return {"model": by_kind[kind], "reason": f"Best offered {kind} model for this task", "available": True}
    return {"model": listing.get("default") or "", "reason": "Server default model", "available": True}


def _cost(tokens_in: int, tokens_out: int) -> float:
    return round(tokens_in / 1000 * settings.llm_cost_input_per_1k + tokens_out / 1000 * settings.llm_cost_output_per_1k, 6)


async def complete(db: Session, user_id: str, task: str, messages: list[dict], *, project_id: str | None = None,
                   override: str = "") -> tuple[str, dict]:
    """Run one completion through the router. Returns (text, meta). Raises LLMError when no model can answer.
    On a failure of the routed model it retries once on the server default (provider switching)."""
    pick = await choose(db, user_id, task, override)
    if not pick["available"]:
        raise LLMError("No language model is connected (demo mode).")
    tried: list[str] = []
    last: LLMError = LLMError("No model answered.")
    for model in [pick["model"], ""]:
        if model in tried:
            continue
        tried.append(model)
        provider = get_provider(model or None)
        t0 = time.perf_counter()
        try:
            r = await provider.complete(messages)
        except LLMError as exc:
            db.add(AutopilotModelCall(user_id=user_id, project_id=project_id, task=task, model=model or provider.model,
                                      ok=False, latency_ms=round((time.perf_counter() - t0) * 1000),
                                      error=str(exc)[:500]))
            db.commit()
            last = exc
            continue
        tin = int((r.usage or {}).get("prompt_tokens", 0) or 0)
        tout = int((r.usage or {}).get("completion_tokens", 0) or 0)
        meta = {"model": r.model or model or provider.model, "reason": pick["reason"] if model == pick["model"]
                else "Fallback to the server default after an error", "latency_ms": round((time.perf_counter() - t0) * 1000),
                "tokens_in": tin, "tokens_out": tout, "cost": _cost(tin, tout)}
        db.add(AutopilotModelCall(user_id=user_id, project_id=project_id, task=task, model=meta["model"], ok=True,
                                  latency_ms=meta["latency_ms"], tokens_in=tin, tokens_out=tout, cost=meta["cost"]))
        db.commit()
        return r.content or "", meta
    raise last


def stats(db: Session, user_id: str, days: int = 30) -> list[dict]:
    since = datetime.now(UTC) - timedelta(days=days)
    out: dict[str, dict] = {}
    calls = (db.query(AutopilotModelCall).filter(AutopilotModelCall.user_id == user_id, AutopilotModelCall.at >= since)
             .order_by(AutopilotModelCall.at.desc()).limit(5000).all())
    for c in calls:
        s = out.setdefault(c.model or "(unknown)", {"model": c.model or "(unknown)", "calls": 0, "errors": 0,
                                                    "latency_total": 0, "tokens_in": 0, "tokens_out": 0, "cost": 0.0,
                                                    "tasks": {}})
        s["calls"] += 1
        s["errors"] += 0 if c.ok else 1
        s["latency_total"] += c.latency_ms
        s["tokens_in"] += c.tokens_in
        s["tokens_out"] += c.tokens_out
        s["cost"] += c.cost
        s["tasks"][c.task] = s["tasks"].get(c.task, 0) + 1
    result = []
    for s in out.values():
        s["avg_latency_ms"] = round(s.pop("latency_total") / s["calls"]) if s["calls"] else 0
        s["cost"] = round(s["cost"], 4)
        result.append(s)
    return sorted(result, key=lambda s: -s["calls"])
