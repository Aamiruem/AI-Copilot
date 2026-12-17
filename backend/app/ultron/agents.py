"""ULTRON's ten agents, each mapped to a part of the platform that really does the work, with its measured state.

online   ready now
limited  works, but something it would like is missing (the detail says what)
offline  cannot work until the named thing is connected
halted   the platform's emergency stop is on
"""
from __future__ import annotations

from sqlalchemy.orm import Session

from ..config import settings
from ..jarvis import computer, engines, vision
from ..models import Job, Memory, User
from ..services import control

NEEDS_MODEL = "Connect a language model on the AI Models page (Google Gemini has a free plan)."


def _worker(name: str) -> str:
    return next((w["state"] for w in control.workers() if w["name"] == name), "unknown")


def roster(db: Session, user: User, client_host: str | None) -> dict:
    cloud = engines.cloud_provider()
    local, _ = engines.local_models()
    model = getattr(cloud, "model", "") if cloud else (local[0]["name"] if local else "")
    halted = control.is_halted()
    running = {a: 0 for a in ("ma-orchestrator",)}
    for (agent,) in db.query(Job.agent).filter(Job.user_id == user.id, Job.status == "running"):
        running[agent] = running.get(agent, 0) + 1
    out: list[dict] = []

    def add(key, name, duty, view, state, detail, fleet=(), acts=True):
        if halted and acts:
            state, detail = "halted", "The emergency stop is on. Resume in the Control Center."
        out.append({"id": key, "name": name, "duty": duty, "view": view, "state": state, "detail": detail,
                    "running": sum(running.get(f, 0) for f in fleet)})

    def with_model(ok_detail: str, ok: bool = True) -> tuple[str, str]:
        if not model:
            return "offline", NEEDS_MODEL
        return ("online" if ok else "limited"), ok_detail

    add("core", "Central Core", "Plans a goal and coordinates every agent", "agent-control",
        *with_model(f"Orchestrating with {model}"), ("ma-orchestrator",))
    search = settings.search_provider != "none"
    add("research", "Research Agent", "Finds, compares and cites sources", "agents",
        *with_model(f"Web search: {settings.search_provider}" if search else "No web search configured", search),
        ("ma-research",))
    add("developer", "Developer Agent", "Plans, writes, tests and fixes software", "autopilot",
        *with_model("Autopilot builder ready"), ("ma-coding", "ma-fullstack", "ma-python"))
    add("data", "Data Intelligence Agent", "Cleans data, SQL, models and charts", "ml",
        *with_model("SQL, Python and ML Studio ready"), ("ma-data", "ma-aiml", "ma-database"))
    pc = computer.access(client_host)
    add("computer", "Computer Agent", "Opens allow-listed apps, sites and folders", "life-automations",
        "online" if pc["enabled"] else "limited", "PC control is on for this computer" if pc["enabled"]
        else f"Websites only. {pc['reason']}")
    try:
        import edge_tts  # noqa: F401

        voice = ("online", "Neural voice, English and Hindi")
    except ImportError:
        voice = ("limited", "Browser voice; the neural voice is not installed")
    add("voice", "Voice Agent", "Hears commands and speaks replies", "life-voice", *voice, acts=False)
    vis = vision.status()
    add("vision", "Vision Agent", "Reads images, screenshots and diagrams", "jarvis",
        "online" if vis["available"] else "offline",
        f"Using {vis['local_model'] or vis['cloud_model']}" if vis["available"] else NEEDS_MODEL, ("ma-image",),
        acts=False)
    jobs = _worker("jobs")
    add("automation", "Automation Agent", "Reminders, schedules and workflows", "jobs",
        "online" if jobs == "running" else "limited", "Task queue running" if jobs == "running"
        else f"Task queue: {jobs}")
    add("security", "Security Agent", "Watches sign-ins, host and network; defence only", "cyber",
        "online", "Detection only; active tests need an authorized target", acts=False)
    n = db.query(Memory).filter_by(user_id=user.id).count()
    add("memory", "Memory Agent", "Keeps what you asked it to remember", "memory", "online",
        f"{n} saved memor{'y' if n == 1 else 'ies'}; passwords and keys are refused", acts=False)
    ready = sum(a["state"] == "online" for a in out)
    return {"agents": out, "ready": ready, "total": len(out), "model": model, "halted": halted}


def activation(r: dict) -> str:
    """The start-up line. It only claims what `roster` just measured."""
    if r["halted"]:
        return "ULTRON CORE ONLINE, but the emergency stop is on. Resume operations in the Control Center first."
    if not r["model"]:
        return (f"ULTRON CORE ONLINE. {r['ready']} of {r['total']} agents are ready. My language model is not "
                "connected yet, so connect one on the AI Models page for full answers.")
    if r["ready"] == r["total"]:
        head = "All available intelligence systems initialized."
    else:
        head = f"{r['ready']} of {r['total']} intelligence systems are fully ready."
    return f"ULTRON CORE ONLINE. {head} What would you like me to accomplish?"
