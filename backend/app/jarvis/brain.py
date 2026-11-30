"""JARVIS request handling: instant skills -> (skills + persona + short memory) -> local-first model -> trace.

Learning loop (after OpenJarvis's "learning from local traces"): every answer is stored as a trace with its
engine and category. When the user marks local answers in a category down (at least 3 ratings, under 50% positive)
and a cloud engine exists, that category is routed to the cloud first; good local ratings route it back."""

import re
import shutil
from collections import defaultdict
from datetime import UTC, datetime, timedelta

from sqlalchemy.orm import Session

from ..config import settings
from ..models import JarvisSettings, JarvisSkill, JarvisTrace, Task, iso
from . import actions, engines, skills

CATEGORY_RULES = [
    ("code", r"\b(code|python|javascript|function|bug|error|sql|regex|api|script|compile|class)\b"),
    ("math", r"\b(solve|equation|integral|derivative|probability|percent|calculate)\b"),
    ("writing", r"\b(write|draft|email|letter|essay|rewrite|summari[sz]e|caption|post)\b"),
    ("security", r"\b(security|vulnerab|cve|malware|phishing|firewall|hack|password|encrypt)\b"),
    ("knowledge", r"\b(what|why|how|explain|history|difference|meaning)\b"),
]


def categorize(text: str) -> str:
    low = text.lower()
    for cat, rx in CATEGORY_RULES:
        if re.search(rx, low):
            return cat
    return "general"


def get_settings(db: Session, user_id: str) -> JarvisSettings:
    s = db.get(JarvisSettings, user_id)
    if s is None:
        s = JarvisSettings(user_id=user_id)
        db.add(s)
        for b in skills.BUILTIN:  # starter skills; users can disable, delete or install more
            db.add(JarvisSkill(user_id=user_id, name=b["name"], description=b["description"], body=b["body"], source="built-in"))
        db.commit()
    return s


def settings_dict(s: JarvisSettings) -> dict:
    return {
        k: getattr(s, k)
        for k in (
            "persona",
            "policy",
            "local_model",
            "learn_routing",
            "location",
            "news_topic",
            "digest_enabled",
            "digest_time",
            "tz_offset_min",
            "last_digest",
        )
    }


def learned_routes(db: Session, user_id: str) -> dict[str, dict]:
    """Per category: local/cloud thumbs and whether the category is now routed to the cloud first."""
    since = datetime.now(UTC) - timedelta(days=60)
    rows = (
        db.query(JarvisTrace)
        .filter(
            JarvisTrace.user_id == user_id,
            JarvisTrace.feedback != 0,
            JarvisTrace.created_at >= since,
            JarvisTrace.engine.in_(["local", "cloud"]),
        )
        .all()
    )
    stats: dict[str, dict] = defaultdict(lambda: {"local_up": 0, "local_down": 0, "cloud_up": 0, "cloud_down": 0})
    for t in rows:
        stats[t.category][f"{t.engine}_{'up' if t.feedback > 0 else 'down'}"] += 1
    for st in stats.values():
        n = st["local_up"] + st["local_down"]
        st["prefer_cloud"] = n >= 3 and st["local_up"] / n < 0.5
    return dict(stats)


def _system_prompt(s: JarvisSettings, picked: list, user_name: str) -> str:
    now = datetime.now(UTC) + timedelta(minutes=s.tz_offset_min)
    base = (
        f"You are {s.persona}, a calm, capable personal AI assistant (in the spirit of Tony Stark's JARVIS) inside "
        f"the Autopilot platform, speaking with {user_name}. Local time: {now:%A %d %B %Y %H:%M}. "
        "Be concise and natural — replies are often read aloud, so prefer short sentences and avoid tables unless "
        "asked. Be honest about uncertainty. You cannot see the user's screen or files unless they paste them. "
        "Refuse to help with harming people, malware, or accessing systems without authorization."
    )
    for sk in picked:
        base += f"\n\n[Skill: {sk.name}] {sk.body[:4000]}"
    return base


async def ask(db: Session, user, text: str, history: list[dict], ctx=None) -> dict:
    s = get_settings(db, user.id)
    started = datetime.now(UTC)
    q = await actions.quick(text, tz_min=s.tz_offset_min, location=s.location, news_topic=s.news_topic, ctx=ctx)
    if q and q["intent"] == "remind":
        due = (datetime.now(UTC) + timedelta(seconds=q["seconds"])).isoformat() if q.get("seconds") else ""
        task = Task(user_id=user.id, title=q["title"][:300], due=due, created_by="jarvis")
        db.add(task)
        db.commit()
        q["reply"] = f"Okay, I'll remind you to {q['title']}" + (" at the set time." if due else ". It's on your reminders list.")
        if q.get("seconds"):
            q["actions"] = [{"type": "timer", "seconds": q["seconds"], "label": q["title"]}]
    if q:
        trace = JarvisTrace(
            user_id=user.id,
            query=text[:4000],
            reply=q["reply"][:8000],
            intent=q["intent"],
            category=q["category"],
            engine="builtin",
            model="instant skill",
            latency_ms=int((datetime.now(UTC) - started).total_seconds() * 1000),
            routed_by="instant skill",
        )
        db.add(trace)
        db.commit()
        return {**q, "trace": trace_dict(trace)}

    category = categorize(text)
    routes = learned_routes(db, user.id) if s.learn_routing else {}
    prefer_cloud = bool(routes.get(category, {}).get("prefer_cloud"))
    user_skills = db.query(JarvisSkill).filter(JarvisSkill.user_id == user.id).all()
    picked = skills.match(user_skills, text)
    for sk in picked:
        sk.uses += 1
    msgs = [{"role": "system", "content": _system_prompt(s, picked, user.name or user.email.split("@")[0])}]
    for h in history[-8:]:
        if h.get("role") in ("user", "assistant") and isinstance(h.get("content"), str):
            msgs.append({"role": h["role"], "content": h["content"][:4000]})
    msgs.append({"role": "user", "content": text[:8000]})
    ans = await engines.answer(msgs, s.policy, prefer_cloud, s.local_model)
    if ans.engine == "none":
        reply = (
            "I have no language model available. Start Ollama on this machine (ollama run llama3.2) or configure a "
            "cloud model under AI Models. Instant skills — time, weather, news, Wikipedia, timers, opening apps — "
            "still work."
        )
    else:
        reply = ans.text.strip() or "(empty reply)"
    trace = JarvisTrace(
        user_id=user.id,
        query=text[:4000],
        reply=reply[:8000],
        intent="chat",
        category=category,
        engine=ans.engine,
        model=ans.model[:120],
        latency_ms=ans.latency_ms,
        prompt_tokens=ans.prompt_tokens,
        completion_tokens=ans.completion_tokens,
        cost_usd=ans.cost_usd or 0.0,
        skills=",".join(sk.name for sk in picked)[:300],
        routed_by=ans.routed_by[:60],
    )
    db.add(trace)
    db.commit()
    return {
        "intent": "chat",
        "category": category,
        "reply": reply,
        "actions": [],
        "sources": [],
        "skills": [sk.name for sk in picked],
        "trace": {**trace_dict(trace), "cost_known": ans.cost_usd is not None, "errors": ans.errors},
    }


def trace_dict(t: JarvisTrace) -> dict:
    return {
        "id": t.id,
        "query": t.query,
        "reply": t.reply,
        "intent": t.intent,
        "category": t.category,
        "engine": t.engine,
        "model": t.model,
        "latency_ms": t.latency_ms,
        "prompt_tokens": t.prompt_tokens,
        "completion_tokens": t.completion_tokens,
        "cost_usd": t.cost_usd,
        "skills": [x for x in t.skills.split(",") if x],
        "routed_by": t.routed_by,
        "feedback": t.feedback,
        "created_at": iso(t.created_at),
    }


async def doctor(db: Session, user) -> list[dict]:
    """`jarvis doctor`: every dependency JARVIS uses, with its real state and a fix."""
    from ..services import control
    from . import agents

    checks = []

    def add(name, ok, detail, fix=""):
        checks.append(
            {"check": name, "status": "ok" if ok else ("warn" if ok is None else "fail"), "detail": detail, "fix": "" if ok else fix}
        )

    models, err = engines.local_models(force=True)
    add(
        "Local engine (Ollama)",
        bool(models),
        f"{len(models)} model(s): {', '.join(m['name'] for m in models[:5])}" if models else err,
        "Install Ollama from ollama.com, then run: ollama pull llama3.2",
    )
    cloud = engines.cloud_provider()
    add(
        "Cloud engine",
        True if cloud else None,
        f"{cloud.name} · {cloud.model}" if cloud else "not configured (optional)",
        "Add a provider under AI Models if you want a fallback for hard questions.",
    )
    add(
        "At least one engine",
        bool(models or cloud),
        "chat answers available" if models or cloud else "no model: only instant skills work",
        "Start Ollama or configure a cloud model.",
    )
    add(
        "Web search",
        settings.search_provider != "none",
        f"provider: {settings.search_provider}",
        "Set SEARCH_PROVIDER=duckduckgo or tavily for research and search.",
    )
    add("Weather", settings.weather_enabled, "Open-Meteo" if settings.weather_enabled else "disabled", "Set WEATHER_ENABLED=true.")
    add(
        "News (Google News RSS)",
        await agents.http_ok("https://news.google.com/rss?hl=en-IN&gl=IN&ceid=IN:en"),
        "reachable",
        "The server needs outbound internet for headlines.",
    )
    add(
        "Wikipedia",
        await agents.http_ok("https://en.wikipedia.org/api/rest_v1/page/summary/Earth"),
        "reachable",
        "The server needs outbound internet for Wikipedia.",
    )
    w = next((x for x in control.workers() if x.get("name") == "jarvis"), None)
    state = w["state"] if w else "unknown"
    add(
        "Background worker (monitors, briefing)",
        True if state in ("running", "halted") else None,
        f"{state}" + (f", last beat {w['last_beat'][11:19]} UTC" if w and w.get("last_beat") else ""),
        "Set JARVIS_WORKER_SECONDS=60 so monitors and the scheduled briefing run.",
    )
    try:
        du = shutil.disk_usage("/")
        pct = 100 * du.used / du.total
        add("Disk space", pct < 90, f"{pct:.0f}% used", "Free some disk space; local models need several GB.")
    except OSError:
        pass
    add(
        "Emergency stop",
        not control.is_halted(),
        "operations normal" if not control.is_halted() else "HALTED",
        "Resume operations in the Control Center.",
    )
    return checks
