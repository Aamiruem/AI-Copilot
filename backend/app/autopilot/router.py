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


def _p95(values: list[int]) -> int:
    if not values:
        return 0
    v = sorted(values)
    return v[min(len(v) - 1, int(round(0.95 * (len(v) - 1))))]


def analytics(db: Session, user_id: str, days: int = 30) -> dict:
    """Totals, a daily series, per-task breakdown and the latest errors over the last `days` days, all from real
    recorded calls (nothing estimated)."""
    days = max(1, min(90, days))
    since = datetime.now(UTC) - timedelta(days=days)
    calls = (db.query(AutopilotModelCall).filter(AutopilotModelCall.user_id == user_id, AutopilotModelCall.at >= since)
             .order_by(AutopilotModelCall.at.desc()).limit(5000).all())
    lat = [c.latency_ms for c in calls if c.ok]
    ok = sum(1 for c in calls if c.ok)
    totals = {"calls": len(calls), "ok": ok, "errors": len(calls) - ok,
              "success_rate": round(ok / len(calls) * 100, 1) if calls else None,
              "avg_latency_ms": round(sum(lat) / len(lat)) if lat else 0, "p95_latency_ms": _p95(lat),
              "tokens_in": sum(c.tokens_in for c in calls), "tokens_out": sum(c.tokens_out for c in calls),
              "cost": round(sum(c.cost for c in calls), 4)}
    today = datetime.now(UTC).date()
    series = {(today - timedelta(days=i)).isoformat(): {"calls": 0, "errors": 0, "tokens": 0}
              for i in range(days - 1, -1, -1)}
    tasks: dict[str, dict] = {}
    for c in calls:
        at = c.at if c.at.tzinfo else c.at.replace(tzinfo=UTC)
        day = series.get(at.date().isoformat())
        if day is not None:
            day["calls"] += 1
            day["errors"] += 0 if c.ok else 1
            day["tokens"] += c.tokens_in + c.tokens_out
        t = tasks.setdefault(c.task or "other", {"task": c.task or "other",
                                                 "label": TASKS.get(c.task, {}).get("label", c.task or "Other"),
                                                 "calls": 0, "errors": 0, "lat": [], "tokens": 0, "cost": 0.0,
                                                 "models": {}})
        t["calls"] += 1
        t["errors"] += 0 if c.ok else 1
        if c.ok:
            t["lat"].append(c.latency_ms)
        t["tokens"] += c.tokens_in + c.tokens_out
        t["cost"] += c.cost
        t["models"][c.model] = t["models"].get(c.model, 0) + 1
    by_task = []
    for t in tasks.values():
        lats = t.pop("lat")
        t["avg_latency_ms"] = round(sum(lats) / len(lats)) if lats else 0
        t["cost"] = round(t["cost"], 4)
        by_task.append(t)
    errors = [{"at": (c.at if c.at.tzinfo else c.at.replace(tzinfo=UTC)).isoformat(), "task": c.task, "model": c.model,
               "error": c.error} for c in calls if not c.ok][:8]
    per_model = stats(db, user_id, days)
    for s in per_model:
        s["p95_latency_ms"] = _p95([c.latency_ms for c in calls if c.ok and (c.model or "(unknown)") == s["model"]])
        s["success_rate"] = round((s["calls"] - s["errors"]) / s["calls"] * 100, 1) if s["calls"] else None
    return {"days": days, "totals": totals, "series": [{"day": k, **v} for k, v in series.items()],
            "by_task": sorted(by_task, key=lambda t: -t["calls"]), "errors": errors, "per_model": per_model}


def insights(listing: dict, routes: dict[str, str], data: dict) -> list[dict]:
    """Plain recommendations drawn from the configuration and the recorded calls."""
    out: list[dict] = []
    models = listing.get("models", [])
    if not models:
        out.append({"level": "warn", "title": "Connect a language model",
                    "detail": "The Autopilot only builds starter templates in demo mode. Set the LLM_* variables on "
                              "the server (see the setup guide below) and restart it."})
        return out
    if not settings.llm_fallback_model:
        out.append({"level": "info", "title": "Add a fallback model",
                    "detail": "Set LLM_FALLBACK_PROVIDER / LLM_FALLBACK_MODEL so builds keep going when the main "
                              "model is rate-limited or down."})
    if len(models) == 1:
        out.append({"level": "info", "title": "Offer more than one model",
                    "detail": "List extra models in LLM_MODEL_CHOICES (comma separated) so the router can send "
                              "planning to a reasoning model and docs to a fast one."})
    for s in data["per_model"]:
        if s["calls"] >= 5 and s["errors"] / s["calls"] >= 0.2:
            pinned = [t for t, m in routes.items() if m == s["model"]]
            out.append({"level": "bad", "title": f"{s['model']} fails often",
                        "detail": f"{s['errors']} of {s['calls']} calls failed"
                                  + (f"; it is pinned for {', '.join(TASKS[t]['label'] for t in pinned)}. "
                                     "Consider routing those tasks to another model." if pinned
                                     else ". Check its quota and rate limits.")})
    slow = [t for t in data["by_task"] if t["calls"] >= 3 and t["avg_latency_ms"] > 30_000]
    for t in slow:
        out.append({"level": "warn", "title": f"{t['label']} is slow",
                    "detail": f"Average {t['avg_latency_ms'] / 1000:.0f} s per call. A faster model for this task "
                              "would shorten builds."})
    rate = [e for e in data["errors"] if "429" in e["error"] or "rate" in e["error"].lower()
            or "quota" in e["error"].lower()]
    if rate:
        out.append({"level": "warn", "title": "Rate limits hit recently",
                    "detail": "The provider answered 429 / quota errors. Free tiers allow few calls per minute: "
                              "lower AUTOPILOT_PARALLEL_FILES or add a fallback provider."})
    if not out:
        out.append({"level": "ok", "title": "Routing looks healthy",
                    "detail": "No frequent errors or slow tasks in this period."})
    return out
