"""SkyDive AI: the SkyDive page's API, inside Autopilot.

SkyDive is the user's "one AI, one interface" brief (2026-12-24) built on what Autopilot already runs, not a second
stack: the ULTRON command engine answers as persona "skydive"; the setup report is the same verified boot check the
JIWA page uses; every module in the brief points at the Autopilot page that really does that work, with its state
measured now. On top it adds the brief's three permission levels as a readable policy and one global STOP.

What changes anything here: STOP / Resume, which use the platform's own emergency stop (admins only) and stop the
desktop agents on this PC, and the PC tools (skydive_tools: end a program, run a confirmed command), which work on this
PC only, for admins only, and are audited.
"""
from __future__ import annotations

import asyncio
import json
import time
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, text
from sqlalchemy.orm import Session

from .. import desktop_agents, skydive_tools
from ..config import settings
from ..db import SessionLocal, get_db
from ..jarvis import computer, engines, vision, voice
from ..models import Approval, Conversation, Job, KnowledgeDoc, Memory, Notification, Task, User
from ..security.auth import current_user
from ..security.rbac import has
from ..services import control
from ..services.audit import record
from ..ultron import boot, commands
from . import jiwa as jiwa_api
from .ultron import CommandIn, _history, _host, _limit, stream_reply

router = APIRouter(prefix="/api/skydive", tags=["skydive"])


def _model() -> str:
    cloud = engines.cloud_provider()
    if cloud:
        return getattr(cloud, "model", "") or "cloud model"
    local, _ = engines.local_models()
    return local[0]["name"] if local else ""


def _greeting(user: User, report: dict | None) -> str:
    name = boot.first_name(user)
    hello = f"Hello{', ' + name if name != 'Sir' else ''}! SkyDive AI is online."
    if not report:
        return f"{hello} Ask me anything, or tell me what to get done."
    if report["fail"]:
        mid = f"I checked {report['total']} systems: {report['fail']} need attention, and the report lists the fixes."
    elif report["warn"]:
        mid = f"I checked {report['total']} systems. Core systems are online; {report['warn']} optional items are not set up."
    else:
        mid = f"I checked all {report['total']} systems and they are online."
    return f"{hello} {mid} What should we do first?"


@router.get("/boot")
async def boot_view(request: Request, check: bool = True, user: User = Depends(current_user),
                    db: Session = Depends(get_db)):
    """Greeting and, with check=true, the verified setup report (the JIWA page's: hardware, software, developer
    tools, network, AI and voice, desktop control, connected services, safety). Read-only."""
    host = _host(request)
    report = None
    if check:
        report = await boot.diagnostics(db, user, host)
        local = computer.access(host)["local"]
        tools, desk = await asyncio.gather(
            asyncio.gather(*(asyncio.to_thread(jiwa_api._tool, *t) for t in jiwa_api.TOOLS)),
            asyncio.to_thread(jiwa_api._desktop, local))
        report = jiwa_api._merge(report, [{"title": f"Developer tools · {report['where']}", "checks": list(tools)},
                                          {"title": "Desktop control", "checks": [desk]}])
    return {"owner": boot.first_name(user), "greeting": _greeting(user, report), "report": report}


def _db_check(db: Session) -> dict:
    started = time.perf_counter()
    try:
        db.execute(text("SELECT 1"))
    except Exception as exc:  # noqa: BLE001 - reported, not raised
        return {"id": "database", "name": "Database", "ok": False, "detail": f"not reachable: {type(exc).__name__}"}
    ms = round((time.perf_counter() - started) * 1000, 1)
    kind = db.get_bind().dialect.name
    return {"id": "database", "name": "Database", "ok": True, "detail": f"{kind} · {ms} ms"}


@router.get("/health")
async def health(request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """The dashboard's status lights, each measured now: database, AI engine, voice, vision, knowledge, job queue,
    desktop control, the Jiwa app and the emergency stop. Also the counts behind the dashboard tiles."""
    host = _host(request)
    pc = computer.access(host)
    model = _model()
    docs = db.query(KnowledgeDoc).filter(or_(KnowledgeDoc.user_id == user.id, KnowledgeDoc.user_id.is_(None))).count()
    workers = [w for w in control.workers() if w["state"] != "disabled"]
    alive = [w for w in workers if w["state"] in ("running", "halted")]
    stalled = [w["label"] for w in workers if w["state"] == "stalled"]
    desk = await asyncio.to_thread(desktop_agents.jiwa_status) if pc["local"] else None
    halted = control.is_halted()
    services = [
        _db_check(db),
        {"id": "ai", "name": "AI engine", "ok": bool(model),
         "detail": model or "not connected: add a model on the AI Models page"},
        {"id": "voice", "name": "Voice", "ok": True,
         "detail": "neural voice ready" if voice.available() else "browser voice (neural voice not installed)"},
        {"id": "vision", "name": "Vision", "ok": vision.status()["available"],
         "detail": "reads images" if vision.status()["available"] else "no vision model"},
        {"id": "knowledge", "name": "Knowledge (RAG)", "ok": docs > 0,
         "detail": f"{docs} document{'s' if docs != 1 else ''}" if docs else "no documents yet"},
        {"id": "jobs", "name": "Background workers", "ok": not stalled,
         "detail": (f"stalled: {', '.join(stalled)}" if stalled else
                    f"{len(alive)} of {len(workers)} running") if workers else "none enabled"},
        {"id": "desktop", "name": "Desktop control", "ok": pc["enabled"],
         "detail": "this PC" if pc["enabled"] else "off here (see Permissions)"},
        {"id": "jiwa", "name": "Jiwa desktop app", "ok": bool(desk and desk["running"]),
         "detail": ("running" + (" · instant commands" if desk.get("instant") else "")) if desk and desk["running"]
         else ("installed, not running" if desk and desk["installed"] else
               "not installed here" if desk else "on your PC only")},
        {"id": "stop", "name": "Emergency stop", "ok": not halted,
         "detail": "ON: actions are blocked" if halted else "off"},
    ]
    jobs = dict(db.query(Job.status, func.count()).filter(Job.user_id == user.id).group_by(Job.status).all())
    counts = {
        "conversations": db.query(Conversation).filter(Conversation.user_id == user.id).count(),
        "memories": db.query(Memory).filter(Memory.user_id == user.id).count(),
        "documents": docs,
        "open_tasks": db.query(Task).filter(Task.user_id == user.id, Task.status != "done").count(),
        "approvals": db.query(Approval).filter(Approval.user_id == user.id, Approval.status == "pending").count(),
        "unread": db.query(Notification).filter(Notification.user_id == user.id, Notification.read.is_(False)).count(),
        "running": jobs.get("running", 0) + jobs.get("queued", 0),
        "failed": jobs.get("failed", 0),
    }
    return {"services": services, "ok": sum(s["ok"] for s in services), "total": len(services),
            "counts": counts, "halted": halted, "halt": control.halt_state() if halted else None,
            "model": model, "where": "This PC" if pc["local"] else "Cloud server", "version": settings.app_version}


# id, title, what it covers (the brief's section), Autopilot page that does it
MODULES = (
    ("chat", "AI chat", "Reasoning, writing, code, maths, research with sources", "workspace"),
    ("voice", "Voice assistant", "Speak and listen in English, Hindi and Hinglish", "jarvis"),
    ("desktop", "Desktop control", "Apps, sites, media, settings on this PC through Jiwa", "jiwa"),
    ("research", "Web research", "Search, read and summarise with links", "agents"),
    ("documents", "Document intelligence", "PDF, DOCX, XLSX, CSV, images: ask and extract (RAG)", "knowledge"),
    ("coding", "Coding assistant", "Build, debug and explain apps and repos", "autopilot"),
    ("data", "AI/ML & data", "Upload datasets, EDA, train and compare models", "ml"),
    ("tasks", "Tasks & reminders", "To-dos, reminders, background jobs", "tasks"),
    ("automation", "Automation", "Workflows in plain language, schedules, approvals", "jobs"),
    ("life", "Productivity & calendar", "Day plan, calendar, notes, daily summary", "life"),
    ("social", "Social & communication", "Draft, schedule and approve posts and replies", "social"),
    ("crm", "Business CRM", "Inbox, deals, tickets and campaigns", "crm"),
    ("security", "Security", "Detection-only checks, audit log", "cyber"),
    ("memory", "Memory & privacy", "What SkyDive remembers; edit or delete it", "memory"),
)


@router.get("/modules")
def modules(request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """The brief's modules, each pointing at the Autopilot page that does the work, with a measured note."""
    pc = computer.access(_host(request))
    docs = db.query(KnowledgeDoc).filter(or_(KnowledgeDoc.user_id == user.id, KnowledgeDoc.user_id.is_(None))).count()
    notes = {
        "chat": ("ready", _model() or "connect a model") if _model() else ("setup", "connect a model on AI Models"),
        "voice": ("ready", "neural voice" if voice.available() else "browser voice"),
        "desktop": ("ready", "this PC") if pc["enabled"] else ("limited", "off here: see Permissions"),
        "documents": ("ready", f"{docs} document{'s' if docs != 1 else ''}") if docs else ("setup", "add documents"),
        "memory": ("ready", f"{db.query(Memory).filter(Memory.user_id == user.id).count()} memories"),
        "tasks": ("ready", f"{db.query(Task).filter(Task.user_id == user.id, Task.status != 'done').count()} open"),
    }
    out = []
    for key, title, what, view in MODULES:
        state, note = notes.get(key, ("ready", ""))
        out.append({"id": key, "title": title, "what": what, "view": view, "state": state, "note": note})
    return {"modules": out}


LEVELS = (
    {"id": "auto", "name": "Automatic", "rule": "Safe, reversible actions run at once.",
     "examples": ["Open apps, folders, sites and Settings pages", "Volume, media, brightness, window keys",
                  "Answers, research, drafts, summaries", "Time, date, reminders you ask for"]},
    {"id": "approval", "name": "Approval required", "rule": "SkyDive shows the action and waits for your Yes.",
     "examples": ["Sending email or messages", "Publishing posts", "Moving or deleting files",
                  "Installing software, changing system settings, purchases"]},
    {"id": "restricted", "name": "Restricted", "rule": "Refused, or left to you to do by hand.",
     "examples": ["Shutting down or wiping the PC without you", "Bypassing a platform's rules or logins",
                  "Reading private data you did not share", "Attacks on systems you do not own"]},
)


@router.get("/permissions")
def permissions(request: Request, user: User = Depends(current_user)):
    """The three permission levels and the switches that are in force right now."""
    pc = computer.access(_host(request))
    return {"levels": LEVELS, "halted": control.is_halted(), "computer": pc["enabled"],
            "computer_reason": "" if pc["enabled"] else pc["reason"],
            "can_stop_all": has(user, "system.control"),
            "pc_tools": pc["enabled"] and has(user, "system.control") and skydive_tools.available(),
            "can_desktop": has(user, "desktop.agents")}


class StopIn(BaseModel):
    reason: str = Field(default="STOP pressed on the SkyDive page", max_length=300)


def _stop_desktop() -> list[str]:
    done = []
    try:
        if desktop_agents.jiwa_status()["running"]:
            desktop_agents.jiwa_stop()
            done.append("Jiwa's current task")
    except desktop_agents.AgentError:
        pass
    try:
        desktop_agents.freefall_stop()
        done.append("the Freefall run")
    except desktop_agents.AgentError:
        pass  # not running
    released = desktop_agents.release_input()
    if released:
        done.append("held keys: " + ", ".join(released))
    return done


@router.post("/stop")
async def stop(body: StopIn, request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Global STOP. Admins: the platform emergency stop (running jobs cancelled, new work blocked until Resume).
    On this PC: whatever Jiwa or Freefall is doing right now."""
    stopped: list[str] = []
    platform = has(user, "system.control")
    if platform:
        out = control.emergency_stop(db, user.email, body.reason)
        record(db, "system.emergency_stop", f"{body.reason}; cancelled={out['cancelled_running']}",
               actor=user.email, user_id=user.id)
        stopped.append(f"all background work ({out['cancelled_running']} running job"
                       f"{'s' if out['cancelled_running'] != 1 else ''} cancelled)")
    pc = computer.access(_host(request))
    if pc["enabled"] and has(user, "desktop.agents"):
        stopped += await asyncio.to_thread(_stop_desktop)
    if not stopped and not platform:
        raise HTTPException(403, "Only an admin can stop all background work; nothing on this PC was running.")
    return {"stopped": stopped, "halted": control.is_halted(),
            "message": "Stopped: " + "; ".join(stopped) + "." if stopped else "Nothing was running."}


@router.post("/resume")
def resume(user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not has(user, "system.control"):
        raise HTTPException(403, "Only an admin can resume background work.")
    out = control.resume_operations(db, user.email)
    record(db, "system.resumed", "Resumed from the SkyDive page", actor=user.email, user_id=user.id)
    return out


@router.get("/pulse")
def pulse(request: Request, user: User = Depends(current_user)):
    """Live load of the machine SkyDive runs on (same as the JIWA page)."""
    return jiwa_api.pulse(request, user)


def _pc_tools(request: Request, user: User, action: bool = False) -> None:
    """This PC only, admins only; anything beyond looking is blocked while STOP is on."""
    pc = computer.access(_host(request))
    if not pc["enabled"]:
        raise HTTPException(403, pc["reason"])
    if not has(user, "system.control"):
        raise HTTPException(403, "Only an admin can use the PC tools.")
    if not skydive_tools.available():
        raise HTTPException(503, "The PC tools need Windows.")
    if action and control.is_halted():
        raise HTTPException(409, "STOP is on. Press Resume first.")


async def _tool(fn, *args) -> dict:
    try:
        return await asyncio.to_thread(fn, *args)
    except computer.ControlError as exc:
        raise HTTPException(exc.status, str(exc)) from exc


class ShellIn(BaseModel):
    command: str = Field(min_length=1, max_length=2000, pattern=r"\S")


class EndIn(BaseModel):
    started: float


@router.get("/pc/programs")
async def pc_programs(request: Request, sort: Literal["cpu", "memory"] = "cpu", q: str = Query("", max_length=80),
                      user: User = Depends(current_user)):
    _pc_tools(request, user)
    return await _tool(skydive_tools.programs, sort, q)


@router.post("/pc/programs/{pid}/end")
async def pc_end_program(pid: int, body: EndIn, request: Request, user: User = Depends(current_user),
                         db: Session = Depends(get_db)):
    _pc_tools(request, user, action=True)
    out = await _tool(skydive_tools.end_program, pid, body.started)
    record(db, "skydive.program.end", f"{out['name']} pid={pid}", user.email, user.id)
    return out


@router.post("/pc/command")
async def pc_command(body: ShellIn, request: Request, user: User = Depends(current_user),
                     db: Session = Depends(get_db)):
    _pc_tools(request, user, action=True)
    out = await _tool(skydive_tools.submit, user.id, body.command)
    record(db, "skydive.command", f"{out['status']}: {out['command']}", user.email, user.id)
    return out


@router.post("/pc/command/{sid}/confirm")
async def pc_command_confirm(sid: str, request: Request, user: User = Depends(current_user),
                             db: Session = Depends(get_db)):
    _pc_tools(request, user, action=True)
    out = await _tool(skydive_tools.confirm, user.id, sid)
    record(db, "skydive.command", f"confirmed, {out['status']}: {out['command']}", user.email, user.id)
    return out


def desk_first(db: Session, user: User, body: CommandIn, host: str | None) -> dict | None:
    """Desktop work SkyDive (or JIWA) can finish itself: when Jiwa runs on this PC and its instant engine understands EVERY
    step ("wifi settings kholo", "open chrome and search X", "notepad kholo aur hello likho"), Jiwa does it in
    milliseconds and the reply is the measured outcome. None means the request goes to the AI as usual: Jiwa is not
    running, a step needs judgement, STOP is on, or this user may not drive the PC."""
    if control.is_halted() or not has(user, "desktop.agents") or not computer.access(host)["enabled"]:
        return None
    text = commands.strip_wake(body.text)[:600]
    done = desktop_agents.jiwa_instant(text) if text else None
    if not done:
        return None
    commands._log(db, user.id, body.source, "desktop", text, done["reply"], done["status"], "GHOST")
    return {"kind": "chat", "hud": "GHOST", "desktop": True, **done}


@router.post("/command")
async def command(body: CommandIn, request: Request, user: User = Depends(current_user),
                  db: Session = Depends(get_db)):
    _limit(user)
    done = await asyncio.to_thread(desk_first, db, user, body, _host(request))
    if done:
        return done
    return await commands.handle(db, user, body.text, _host(request), body.source, _history(body), body.focus,
                                 commands.Live(spoken=body.source == "voice", persona="skydive"))


@router.post("/command/stream")
async def command_stream(body: CommandIn, request: Request, user: User = Depends(current_user)):
    """Same NDJSON stream as /api/ultron/command/stream, answered by SkyDive. Desktop work Jiwa can do instantly
    arrives as a single "done"."""
    _limit(user)
    return await desk_or_stream(body, user, _host(request), "skydive")


async def desk_or_stream(body: CommandIn, user: User, host: str | None, persona: str) -> StreamingResponse:
    """PC work done at once, else the AI's answer as it is written. Shared with the JIWA page."""
    db = SessionLocal()
    try:
        done = await asyncio.to_thread(desk_first, db, db.get(User, user.id), body, host)
    finally:
        db.close()
    if done:
        line = json.dumps({"type": "done", "result": done}, default=str) + "\n"
        return StreamingResponse(iter([line]), media_type="application/x-ndjson", headers={"Cache-Control": "no-cache"})
    return stream_reply(body, user, host, persona)
