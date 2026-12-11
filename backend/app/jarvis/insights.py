"""Live numbers behind the JARVIS boards (Command Center, Monitors, Engines, Doctor, Capabilities).

Everything here is computed from the user's own records: JARVIS traces (requests, engines, latency, cost, errors),
approvals, notifications, memories, knowledge and tasks. Nothing is estimated or invented: a value with no data
behind it is returned as None so the page can say "no data yet" instead of drawing a made-up chart.
"""

from collections import Counter, defaultdict
from datetime import datetime, timedelta

from sqlalchemy.orm import Session

from ..models import (
    Approval, JarvisMonitor, JarvisTrace, KnowledgeChunk, KnowledgeDoc, Memory, Notification, Task, now_utc,
)

DAYS = 30
FAILED = {"error"}
# The specialist agents from the JARVIS spec, mapped onto what the trace log really records.
AGENTS = [
    ("core", "JARVIS Core", "Understands every request, routes it and checks the answer."),
    ("research", "Research agent", "Web research, news, weather and knowledge questions."),
    ("coding", "Coding agent", "Code, bugs, scripts and technical questions."),
    ("pc", "PC control agent", "Opens apps and sites, finds and tidies files, reads PC health."),
    ("voice", "Voice agent", "Speech recognition and the spoken reply."),
    ("analytics", "Analytics agent", "Maths, numbers and data questions."),
    ("security", "Security agent", "Security questions and blocked or risky requests."),
    ("tasks", "Task manager agent", "Reminders, timers, multi-task plans, memory and settings."),
]
PC_INTENTS = {"open_url", "launch_app", "pc_unavailable", "system", "organize", "list_files", "search_files", "pc"}
TASK_INTENTS = {"remind", "timer", "multi", "settings", "memory_save", "memory_list", "memory_forget", "memory_off"}
RESEARCH_INTENTS = {"research", "news", "weather", "search", "define", "wiki", "web"}


def agent_of(t: JarvisTrace) -> str:
    """Which specialist handled a trace (every trace also counts for JARVIS Core)."""
    intent, cat = (t.intent or ""), (t.category or "")
    if intent == "blocked" or cat == "security":
        return "security"
    if intent in TASK_INTENTS or t.routed_by == "multi-task":
        return "tasks"
    if intent in PC_INTENTS or intent.startswith("pc_") or cat == "system":
        return "pc"
    if intent in RESEARCH_INTENTS or cat in ("research", "knowledge"):
        return "research"
    if cat == "code":
        return "coding"
    if cat == "math" or intent in ("calc", "math", "convert"):
        return "analytics"
    return "core"


def ok(t: JarvisTrace) -> bool:
    return t.engine == "builtin" or (t.intent not in FAILED and t.engine != "none")


def _pct(part: float, whole: float) -> float | None:
    return round(100 * part / whole, 1) if whole else None


def _day(d: datetime) -> str:
    return d.date().isoformat()


def build(db: Session, user, available_model: bool) -> dict:
    now = now_utc()
    start = (now - timedelta(days=DAYS - 1)).replace(hour=0, minute=0, second=0, microsecond=0)
    month0 = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    prev0 = (month0 - timedelta(days=1)).replace(day=1)
    prev_cut = prev0 + (now - month0)  # the same span of last month, for a fair "vs last month"
    since = min(start, prev0)
    rows = (
        db.query(JarvisTrace)
        .filter(JarvisTrace.user_id == user.id, JarvisTrace.created_at >= since)
        .order_by(JarvisTrace.created_at)
        .all()
    )

    def at(t):  # SQLite returns naive datetimes
        return t.created_at if t.created_at.tzinfo else t.created_at.replace(tzinfo=now.tzinfo)

    recent = [t for t in rows if at(t) >= start]
    week = [t for t in recent if at(t) >= now - timedelta(days=7)]
    week_prev = [t for t in rows if now - timedelta(days=14) <= at(t) < now - timedelta(days=7)]

    # ---- daily series (oldest first), one point per day even when nothing happened
    days = [(start + timedelta(days=i)).date().isoformat() for i in range(DAYS)]
    daily = {d: {"date": d, "requests": 0, "errors": 0, "cost": 0.0, "latency": 0, "multi": 0, "tokens": 0} for d in days}
    lat = defaultdict(list)
    for t in recent:
        d = daily[_day(at(t))]
        d["requests"] += 1
        d["errors"] += 0 if ok(t) else 1
        d["cost"] += t.cost_usd or 0.0
        d["multi"] += t.routed_by == "multi-task"
        d["tokens"] += (t.prompt_tokens or 0) + (t.completion_tokens or 0)
        lat[d["date"]].append(t.latency_ms or 0)
    for k, v in lat.items():
        daily[k]["latency"] = round(sum(v) / len(v))
    series = list(daily.values())
    for d in series:
        d["cost"] = round(d["cost"], 4)
        d["success"] = _pct(d["requests"] - d["errors"], d["requests"])

    # ---- KPIs
    spend = sum(t.cost_usd or 0 for t in rows if at(t) >= month0)
    spend_prev = sum(t.cost_usd or 0 for t in rows if prev0 <= at(t) < prev_cut)
    health = _pct(sum(ok(t) for t in week), len(week))
    health_prev = _pct(sum(ok(t) for t in week_prev), len(week_prev))
    appr = db.query(Approval).filter(Approval.user_id == user.id, Approval.created_at >= now - timedelta(days=30)).all()
    decided = [a for a in appr if a.status != "pending"]
    approved = [a for a in decided if a.status in ("approved", "executed", "failed")]
    pending = sorted((a for a in appr if a.status == "pending"), key=lambda a: a.created_at, reverse=True)
    pending_all = db.query(Approval).filter(Approval.user_id == user.id, Approval.status == "pending").count()

    # ---- routing: intake -> classify -> engine -> verify -> deliver
    eng = Counter(t.engine for t in recent)
    total = len(recent)
    delivered = sum(ok(t) for t in recent)
    routing = {
        "total": total,
        "paths": [
            {"id": "builtin", "label": "Instant skill", "count": eng.get("builtin", 0), "pct": _pct(eng.get("builtin", 0), total)},
            {"id": "local", "label": "Local model", "count": eng.get("local", 0), "pct": _pct(eng.get("local", 0), total)},
            {"id": "cloud", "label": "Cloud model", "count": eng.get("cloud", 0), "pct": _pct(eng.get("cloud", 0), total)},
            {"id": "none", "label": "Failed / no model", "count": eng.get("none", 0), "pct": _pct(eng.get("none", 0), total)},
        ],
        "classified": _pct(sum(t.category not in ("", "general") or t.engine == "builtin" for t in recent), total),
        "delivered": _pct(delivered, total),
    }

    # ---- agents (7-day activity + 30-day health)
    by_agent: dict[str, list[JarvisTrace]] = defaultdict(list)
    for t in recent:
        by_agent[agent_of(t)].append(t)
        if agent_of(t) != "core":
            by_agent["core"].append(t)
    agents = []
    for aid, name, about in AGENTS:
        ts = by_agent.get(aid, [])
        if aid == "voice":
            agents.append({"id": aid, "name": name, "about": about, "requests": None, "success": None,
                           "latency": None, "spark": [], "status": "browser",
                           "note": "Runs in your browser (speech in and out); the server does not log audio."})
            continue
        spark = [0] * 7
        for t in ts:
            age = (now.date() - at(t).date()).days
            if age < 7:
                spark[6 - age] += 1
        good = sum(ok(t) for t in ts)
        success = _pct(good, len(ts))
        status = "idle" if not ts else "healthy" if (success or 0) >= 90 else "degraded" if (success or 0) >= 60 else "failing"
        agents.append({"id": aid, "name": name, "about": about, "requests": len(ts), "success": success,
                       "latency": round(sum(t.latency_ms or 0 for t in ts) / len(ts)) if ts else None,
                       "spark": spark, "status": status, "note": ""})
    active_agents = sum(1 for a in agents if sum(a["spark"]))  # worked in the last 7 days

    # ---- alerts: unread notifications plus what the numbers show right now
    alerts = []
    if not available_model:
        alerts.append({"level": "warn", "title": "No AI model connected", "body": "Only instant skills can answer.",
                       "action": "connect"})
    today = series[-1]
    week_avg_cost = sum(d["cost"] for d in series[-8:-1]) / 7
    if today["cost"] > 0 and week_avg_cost > 0 and today["cost"] > 2 * week_avg_cost:
        alerts.append({"level": "warn", "title": "AI cost spike today",
                       "body": f"${today['cost']:.4f} today vs ${week_avg_cost:.4f} a day on average.", "action": ""})
    if today["requests"] >= 5 and (today["errors"] / today["requests"]) > 0.25:
        alerts.append({"level": "bad", "title": "High failure rate today",
                       "body": f"{today['errors']} of {today['requests']} requests failed.", "action": "doctor"})
    mons = db.query(JarvisMonitor).filter(JarvisMonitor.user_id == user.id, JarvisMonitor.enabled.is_(True)).all()
    for m in mons:
        if (m.last_status or "").lower().startswith(("error", "down", "fail")):
            alerts.append({"level": "bad", "title": f"Monitor: {m.name}", "body": m.last_status, "action": "monitors"})
    for n in (
        db.query(Notification)
        .filter(Notification.user_id == user.id, Notification.read.is_(False))
        .order_by(Notification.created_at.desc())
        .limit(5)
    ):
        level = "bad" if n.kind.endswith("failed") else "warn" if n.kind == "approval.required" else "info"
        alerts.append({"level": level, "title": n.title, "body": n.body[:160], "action": n.link or ""})

    activity = [
        {"query": t.query[:120], "intent": t.intent, "engine": t.engine, "ms": t.latency_ms, "ok": ok(t),
         "agent": agent_of(t), "at": at(t).isoformat()}
        for t in sorted(recent, key=at, reverse=True)[:8]
    ]
    memory = {
        "memories": db.query(Memory).filter(Memory.user_id == user.id).count(),
        "documents": db.query(KnowledgeDoc).filter(KnowledgeDoc.user_id == user.id).count(),
        "chunks": db.query(KnowledgeChunk).filter(KnowledgeChunk.user_id == user.id).count(),
        "open_tasks": db.query(Task).filter(Task.user_id == user.id, Task.status == "open").count(),
        "done_tasks": db.query(Task).filter(Task.user_id == user.id, Task.status == "done").count(),
        "monitors": len(mons),
    }
    today_rows = [t for t in recent if _day(at(t)) == today["date"]]
    return {
        "generated_at": now.isoformat(),
        "kpis": {
            "spend": round(spend, 4), "spend_prev": round(spend_prev, 4),
            "health": health, "health_prev": health_prev,
            "approval_rate": _pct(len(approved), len(decided)), "approvals_decided": len(decided),
            "active_agents": active_agents, "agents_total": len(AGENTS),
            "requests_today": len(today_rows),
            "success_today": _pct(sum(ok(t) for t in today_rows), len(today_rows)),
            "latency_avg": round(sum(t.latency_ms or 0 for t in week) / len(week)) if week else None,
            "records": memory["memories"] + memory["open_tasks"] + memory["done_tasks"],
            "requests_30d": total,
        },
        "routing": routing,
        "daily": series,
        "agents": agents,
        "approvals": {
            "pending": pending_all,
            "items": [{"id": a.id, "tool": a.tool, "agent": a.agent, "reason": a.reason[:160],
                       "created_at": a.created_at.isoformat()} for a in pending[:5]],
        },
        "alerts": alerts[:8],
        "activity": activity,
        "memory": memory,
    }
