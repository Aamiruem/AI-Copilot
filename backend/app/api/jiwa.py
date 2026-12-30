"""JIWA (Just Intelligent Workflow Assistant): the JIWA page's API.

JIWA runs on the ULTRON engine (command router, execution modes, memory, multitasking) with its own identity. On top
of that it adds what the JIWA brief asks for: a setup report that also checks developer tools and the Jiwa desktop
app, the brief's twelve agents mapped to the parts of the platform that really do the work, and a live system pulse.
Tasks use the job queue (/api/jobs). Everything here is measured when asked; nothing is installed or changed.
"""
from __future__ import annotations

import asyncio
import os
import shutil
import time
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Request
from sqlalchemy import or_
from sqlalchemy.orm import Session

from .. import desktop_agents
from ..db import get_db
from ..jarvis import computer, vision
from ..models import KnowledgeDoc, User
from ..security.auth import current_user
from ..ultron import agents as ultron_agents
from ..ultron import boot, commands
from .skydive import desk_first, desk_or_stream
from .ultron import CommandIn, _history, _host, _limit

router = APIRouter(prefix="/api/jiwa", tags=["jiwa"])

# name, command, version arguments (None: only check it is installed), why it matters
TOOLS = (
    ("Git", "git", ["--version"], "Install Git for Windows (git-scm.com) to manage code."),
    ("npm", "npm", ["--version"], "Comes with Node.js (nodejs.org)."),
    ("VS Code", "code", None, "Optional: install VS Code (code.visualstudio.com)."),
    ("Docker", "docker", ["--version"], "Optional: Docker Desktop, for containers."),
)


def _greeting(user: User, report: dict | None) -> str:
    name = boot.first_name(user)
    hello = f"Hello{', ' + name if name != 'Sir' else ''}! I am JIWA, your intelligent AI operating system."
    if not report:
        return f"{hello} My systems are ready for initialization. What would you like me to accomplish today?"
    if report["fail"]:
        mid = f"I verified {report['total']} systems: {report['fail']} need attention, and the setup report lists the fixes."
    elif report["warn"]:
        mid = (f"I verified {report['total']} systems. All core systems are online; {report['warn']} optional items "
               "are not set up yet.")
    else:
        mid = f"I verified all {report['total']} systems and they are online."
    return f"{hello} {mid} What would you like me to accomplish today?"


def _tool(name: str, cmd: str, args: list[str] | None, fix: str) -> dict:
    found = shutil.which(cmd)
    if found and args is not None:
        found = boot._which_version(cmd, args)
    return {"check": name, "status": "ok" if found else "warn",
            "detail": (found if args is not None else "installed") if found else "not found", "fix": "" if found else fix}


def _desktop(local: bool) -> dict:
    if not local:
        return {"check": "Jiwa desktop app", "status": "warn",
                "detail": "runs on your PC: open this page there (or through the PC bridge) to use it", "fix": ""}
    s = desktop_agents.jiwa_status()
    if not s["installed"]:
        return {"check": "Jiwa desktop app", "status": "warn", "detail": f"not installed in {s['dir']}",
                "fix": "Clone github.com/AryaBandhu/jiwa there and run npm install (or set JIWA_DIR)."}
    if not s["running"]:
        return {"check": "Jiwa desktop app", "status": "warn", "detail": "installed, not running",
                "fix": "Open it from the Desktop panel (it also starts at sign-in)."}
    return {"check": "Jiwa desktop app", "status": "ok",
            "detail": "running, instant commands" if s.get("instant") else "running"}


def _merge(report: dict, sections: list[dict]) -> dict:
    """Add JIWA's sections after "Software" and recount, exactly as the boot report counts."""
    at = next((i + 1 for i, s in enumerate(report["sections"]) if s["title"] == "Software"), len(report["sections"]))
    report["sections"][at:at] = sections
    flat = [c for s in report["sections"] for c in s["checks"]]
    fails = [c for c in flat if c["status"] == "fail"]
    warns = [c for c in flat if c["status"] == "warn"]
    report.update(ok=len(flat) - len(fails) - len(warns), warn=len(warns), fail=len(fails), total=len(flat),
                  actions=[f"{c['check']}: {c['fix']}" for c in fails + warns if c["fix"]][:8])
    return report


@router.get("/boot")
async def boot_view(request: Request, check: bool = True, user: User = Depends(current_user),
                    db: Session = Depends(get_db)):
    """JIWA's greeting and, with check=true, the verified setup report (hardware, software, developer tools, network,
    AI and voice, the Jiwa desktop app, connected services, safety). Microphone, speakers and camera are checked by
    the page itself. Read-only."""
    host = _host(request)
    report = None
    if check:
        report = await boot.diagnostics(db, user, host)
        local = computer.access(host)["local"]
        tools, desk = await asyncio.gather(asyncio.gather(*(asyncio.to_thread(_tool, *t) for t in TOOLS)),
                                           asyncio.to_thread(_desktop, local))
        report = _merge(report, [{"title": f"Developer tools · {report['where']}", "checks": list(tools)},
                                 {"title": "Desktop control", "checks": [desk]}])
    return {"owner": boot.first_name(user), "greeting": _greeting(user, report), "report": report}


# id, name, duty, page, the ULTRON agent whose measured state it shares
AGENTS = (
    ("core", "JIWA Core", "Central intelligence: plans, delegates and combines results", "agent-control", "core"),
    ("research", "Research Agent", "Internet research and information retrieval", "agents", "research"),
    ("coder", "Coder Agent", "Designs and builds software, front end and back end", "autopilot", "developer"),
    ("debug", "Debug Agent", "Finds the root cause of errors and fixes them", "autopilot", "developer"),
    ("data", "Data Agent", "SQL, analytics and visualization", "ml", "data"),
    ("ml", "ML Agent", "Machine learning and AI development", "ml", "data"),
    ("voice", "Voice Agent", "Speech recognition and spoken replies", "life-voice", "voice"),
    ("computer", "Computer Agent", "Desktop automation on this PC", "jiwa", "computer"),
    ("security", "Security Agent", "Permission and risk checks; defence only", "cyber", "security"),
    ("productivity", "Productivity Agent", "Tasks, reminders and scheduling", "jobs", "automation"),
    ("document", "Document Agent", "Reads your documents and answers from them", "knowledge", "research"),
    ("creative", "Creative Agent", "Content, captions and design generation", "creator", "core"),
)


@router.get("/agents")
async def agents_view(request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """The brief's twelve agents with the state measured now, and JIWA's start-up line built from it."""
    host = _host(request)
    r = ultron_agents.roster(db, user, host)
    by_id = {a["id"]: a for a in r["agents"]}
    docs = db.query(KnowledgeDoc).filter(or_(KnowledgeDoc.user_id == user.id, KnowledgeDoc.user_id.is_(None))).count()
    pc = computer.access(host)
    desk = await asyncio.to_thread(desktop_agents.jiwa_status) if pc["local"] else None
    details = {
        "debug": "Root-cause analysis in the Autopilot builder",
        "ml": "ML Studio: train and compare models",
        "document": f"{docs} document{'s' if docs != 1 else ''} in your knowledge base",
        "creative": "Creator Studio: scripts, captions and posts" + (" · reads images" if vision.status()["available"]
                                                                     else ""),
    }
    out = []
    for key, name, duty, view, source in AGENTS:
        base = by_id.get(source, {"state": "offline", "detail": "unavailable", "running": 0})
        detail = details.get(key, base["detail"])
        if base["state"] in ("offline", "halted"):
            detail = base["detail"]  # what blocks it matters more than what it would do
        if key == "computer" and desk and desk["running"]:
            detail += " · Jiwa desktop app running" + (" (instant)" if desk.get("instant") else "")
        out.append({"id": key, "name": name, "duty": duty, "view": view, "state": base["state"], "detail": detail,
                    "running": base["running"] if key not in ("debug", "ml", "document", "creative") else 0})
    ready = sum(a["state"] == "online" for a in out)
    summary = {"agents": out, "ready": ready, "total": len(out), "model": r["model"], "halted": r["halted"]}
    return {**summary, "greeting": ultron_agents.activation(summary).replace("ULTRON", "JIWA")}


@router.get("/pulse")
def pulse(request: Request, user: User = Depends(current_user)):
    """Live load of the machine JIWA runs on, cheap enough to poll every few seconds."""
    import psutil

    vm = psutil.virtual_memory()
    try:
        du = shutil.disk_usage(os.environ.get("SystemDrive", "") + os.sep)  # Windows' own drive, which fills up first
        disk = {"percent": round(100 * du.used / du.total, 1), "free_gb": round(du.free / 2**30, 1)}
    except OSError:
        disk = None
    net = psutil.net_io_counters()
    return {
        "where": "This PC" if computer.access(_host(request))["local"] else "Cloud server",
        "cpu": psutil.cpu_percent(interval=0.2), "cores": psutil.cpu_count(),
        "memory": {"percent": vm.percent, "used_gb": round(vm.used / 2**30, 1), "total_gb": round(vm.total / 2**30, 1)},
        "disk": disk, "processes": len(psutil.pids()), "uptime_s": int(time.time() - psutil.boot_time()),
        "net": {"sent": net.bytes_sent, "recv": net.bytes_recv} if net else None,
        "at": datetime.now(UTC).isoformat(),
    }


@router.post("/command")
async def command(body: CommandIn, request: Request, user: User = Depends(current_user),
                  db: Session = Depends(get_db)):
    _limit(user)
    done = await asyncio.to_thread(desk_first, db, user, body, _host(request))
    if done:
        return done
    return await commands.handle(db, user, body.text, _host(request), body.source, _history(body), body.focus,
                                 commands.Live(spoken=body.source == "voice", persona="jiwa"))


@router.post("/command/stream")
async def command_stream(body: CommandIn, request: Request, user: User = Depends(current_user)):
    """Same NDJSON stream as /api/ultron/command/stream, answered by JIWA. Desktop work that can be done instantly
    ("open Excel", "volume 60") arrives as a single "done"."""
    _limit(user)
    return await desk_or_stream(body, user, _host(request), "jiwa")
