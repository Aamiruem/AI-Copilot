"""ULTRON API: commands (text, voice, gesture), Workspace Matrix plans and Engage, Chronos briefing, Cerebro memory
graph, Genesis lighting, Forge tools, gestures and the activity log."""
import asyncio
import json
import logging
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import SessionLocal, get_db
from ..jarvis import brain, computer
from ..models import UltronLog, UltronMacro, User, iso
from ..security.auth import current_user
from ..security.rate_limit import chat_limiter
from ..services.audit import record
from ..ultron import agents, automation, boot, cerebro, chronos, commands, focus, forge, genesis, matrix, system

logger = logging.getLogger("copilot.ultron")
router = APIRouter(prefix="/api/ultron", tags=["ultron"])


def _host(request: Request) -> str | None:
    return request.client.host if request.client else None


def _limit(user: User) -> None:
    if not chat_limiter.allow(f"user:{user.id}"):
        raise HTTPException(429, "Too many requests. Please wait a moment.")


def _log_dict(r: UltronLog) -> dict:
    return {"id": r.id, "source": r.source, "kind": r.kind, "text": r.text, "reply": r.reply, "status": r.status,
            "hud": r.hud, "created_at": iso(r.created_at)}


@router.get("/status")
def status(request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    pc = computer.access(_host(request))
    logs = db.query(UltronLog).filter_by(user_id=user.id).order_by(UltronLog.created_at.desc()).limit(20)
    return {
        "pc": pc, "lights": genesis.status(), "scenes": [{"key": k, "label": v["label"]}
                                                          for k, v in genesis.SCENES.items()],
        "modes": matrix.catalog(), "gestures": commands.GESTURES,
        "macros": db.query(UltronMacro).filter_by(user_id=user.id).count(),
        "memories": cerebro.graph(db, user.id, 0)["memories"],
        "log": [_log_dict(r) for r in logs],
    }


@router.get("/boot")
async def boot_view(request: Request, check: bool = True, user: User = Depends(current_user),
                    db: Session = Depends(get_db)):
    """The start-up greeting and (with check=true) the full system readiness report. Read-only."""
    host = _host(request)
    tz = brain.get_settings(db, user.id).tz_offset_min
    report = await boot.diagnostics(db, user, host) if check else None
    from ..life import hub

    nxt = next((t for t in hub.home(db, user, host)["tasks"] if not t["done"]), None)
    return {"owner": boot.first_name(user), "greeting": boot.greeting(user, tz, report, nxt), "report": report}


@router.get("/agents")
def agents_view(request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """The ten agents with the state measured now, and the start-up line built from it."""
    r = agents.roster(db, user, _host(request))
    return {**r, "greeting": agents.activation(r)}


# ------------------------------------------------------------------------------------------- AI Automation
@router.get("/automation")
def automation_hub(request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """The fifteen automation agents with their measured state, and ready-made jobs."""
    from ..security.rbac import has

    return {**automation.hub(db, user, _host(request)), "can_stop": has(user, "system.control")}


class JobIn(BaseModel):
    text: str = Field(min_length=3, max_length=4000)


@router.post("/automation/run", status_code=201)
def automation_run(req: JobIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """One job for the Central Orchestrator: it plans the steps, picks the agents, runs independent steps at the same
    time and writes the final report. Risky tools still stop for approval."""
    from ..fleet import service as fleet
    from ..fleet.catalog import LEAD

    _limit(user)
    if automation.needs_inbox(req.text):
        from ..jarvis import mailbox

        access = mailbox.access(user.email)
        if not access["enabled"]:  # stop here rather than run a job that can only say it has no mailbox
            raise HTTPException(409, f"This job needs the Email Agent. {access['reason']}")
    try:
        job = fleet.submit(db, user.id, agent_id=LEAD, prompt=req.text, title=req.text)
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc
    record(db, "ultron.automation", req.text[:300], actor=user.email, user_id=user.id)
    return fleet.task_dict(job)


@router.get("/automation/jobs")
def automation_jobs(limit: int = Query(default=8, ge=1, le=30), user: User = Depends(current_user),
                    db: Session = Depends(get_db)):
    """Recent orchestrator jobs (newest first) with plan, agents, status, duration and the final report."""
    from ..fleet import service as fleet
    from ..fleet.catalog import BY_ID, LEAD
    from ..models import Job, Run

    jobs = (db.query(Job).filter(Job.user_id == user.id, Job.agent == LEAD)
            .order_by(Job.created_at.desc()).limit(limit).all())
    run_ids = [j.run_id for j in jobs if j.run_id]
    runs = {r.id: r for r in db.query(Run).filter(Run.id.in_(run_ids))} if run_ids else {}
    out = []
    for j in jobs:
        d = fleet.task_dict(j, runs.get(j.run_id))
        d["plan"] = [{**s, "agent_name": BY_ID[s["agent"]].name if s.get("agent") in BY_ID else s.get("agent", "")}
                     for s in d["plan"] if isinstance(s, dict)]
        d["run_agents"] = [BY_ID[a].name if a in BY_ID else a for a in d["run_agents"]]
        out.append(d)
    return out


class CommandIn(BaseModel):
    text: str = Field(min_length=1, max_length=2000)
    source: Literal["text", "voice", "gesture", "button"] = "text"
    focus: Literal["assistant", "developer", "research", "autonomous", "analytics", "voice", "vision", "learning",
                   "security", "command"] = "assistant"
    history: list[dict] = Field(default_factory=list, max_length=20)


def _history(body: CommandIn) -> list[dict]:
    return [{"role": h.get("role"), "content": str(h.get("content", ""))[:2000]} for h in body.history
            if h.get("role") in ("user", "assistant")]


@router.post("/command")
async def command(body: CommandIn, request: Request, user: User = Depends(current_user),
                  db: Session = Depends(get_db)):
    _limit(user)
    return await commands.handle(db, user, body.text, _host(request), body.source, _history(body), body.focus,
                                 commands.Live(spoken=body.source == "voice"))


@router.post("/command/stream")
async def command_stream(body: CommandIn, request: Request, user: User = Depends(current_user)):
    """/command as NDJSON, so the page can show and speak the answer while it is written: {"type": "topic", "topic",
    "written"}, {"type": "delta", "text"}, {"type": "reset"}, then {"type": "done", "result"} or {"type": "error"}.
    Controls and other instant replies arrive as a single "done"."""
    _limit(user)
    return stream_reply(body, user, _host(request), "ultron")


def stream_reply(body: CommandIn, user: User, host: str | None, persona: str) -> StreamingResponse:
    """The command router's answer as NDJSON, answered as `persona` (also used by the JIWA page)."""
    uid = user.id
    name = persona.upper()
    queue: asyncio.Queue[dict] = asyncio.Queue()

    async def on_topic(topic: str) -> None:
        await queue.put({"type": "topic", "topic": topic, "written": topic in focus.WRITTEN})

    async def on_delta(text: str) -> None:
        await queue.put({"type": "delta", "text": text})

    async def on_reset() -> None:
        await queue.put({"type": "reset"})

    async def work() -> None:
        db = SessionLocal()  # its own session: the request's one closes before the stream finishes
        try:
            live = commands.Live(body.source == "voice", on_topic, on_delta, on_reset, persona=persona)
            out = await commands.handle(db, db.get(User, uid), body.text, host, body.source, _history(body),
                                        body.focus, live)
            await queue.put({"type": "done", "result": out})
        except Exception as exc:  # noqa: BLE001 - reported to the client instead of a broken stream
            logger.exception("%s stream failed", persona)
            await queue.put({"type": "error", "detail": f"{name} hit an error: {type(exc).__name__}"})
        finally:
            db.close()

    async def lines():
        task = asyncio.create_task(work())
        try:
            while True:
                item = await queue.get()
                yield json.dumps(item, default=str) + "\n"
                if item["type"] in ("done", "error"):
                    break
        finally:
            if not task.done():
                task.cancel()  # the client went away or interrupted: stop generating

    return StreamingResponse(lines(), media_type="application/x-ndjson",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


# ---------------------------------------------------------------- Workspace Matrix
@router.get("/modes")
def modes(request: Request, user: User = Depends(current_user)):
    return {"modes": [matrix.plan(k, _host(request)) for k in matrix.MODES]}


class EngageIn(BaseModel):
    steps: list[str] = Field(default_factory=list, max_length=20)


@router.post("/modes/{key}/engage")
def engage(key: str, body: EngageIn, request: Request, user: User = Depends(current_user),
           db: Session = Depends(get_db)):
    if key not in matrix.MODES:
        raise HTTPException(404, "Unknown mode.")
    out = matrix.engage(key, body.steps, _host(request))
    db.add(UltronLog(user_id=user.id, source="button", kind="mode", text=f"Engage {out['name']}",
                     reply=out["summary"], status="ok", hud=out["hud"]))
    db.commit()
    record(db, "ultron.mode", f"{key}: {out['summary']}", user.email, user.id)
    return out


# ---------------------------------------------------------------- Chronos
@router.get("/chronos")
def chronos_view(request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return chronos.briefing(db, user, _host(request), brain.get_settings(db, user.id).tz_offset_min)


class PowerIn(BaseModel):
    plan: Literal["overdrive", "balanced", "saver"]


@router.post("/power")
def power(body: PowerIn, request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        system.require(_host(request))
        msg = system.power_plan(body.plan)
    except computer.ControlError as exc:
        raise HTTPException(exc.status, str(exc)) from exc
    except system.SystemError_ as exc:
        raise HTTPException(400, str(exc)) from exc
    record(db, "ultron.power", body.plan, user.email, user.id)
    return {"ok": True, "message": msg}


# ---------------------------------------------------------------- Cerebro
@router.get("/cerebro")
def cerebro_view(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return cerebro.graph(db, user.id)


@router.get("/cerebro/recall")
def cerebro_recall(q: str = Query(min_length=2, max_length=300), user: User = Depends(current_user),
                   db: Session = Depends(get_db)):
    return cerebro.recall(db, user.id, q, limit=10)


class MemoryIn(BaseModel):
    content: str = Field(min_length=3, max_length=1000)
    kind: Literal["fact", "preference", "instruction"] = "fact"


@router.post("/cerebro")
def cerebro_add(body: MemoryIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return cerebro.remember(db, user.id, body.content, body.kind)


@router.delete("/cerebro/{memory_id}")
def cerebro_forget(memory_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not cerebro.forget(db, user.id, memory_id):
        raise HTTPException(404, "Memory not found.")
    return {"ok": True}


# ---------------------------------------------------------------- Genesis
class SceneIn(BaseModel):
    scene: Literal["crimson", "cyan", "amber", "stealth", "daylight"]


@router.post("/genesis/scene")
def genesis_scene(body: SceneIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        msg = genesis.scene(body.scene)
    except genesis.GenesisError as exc:
        raise HTTPException(409, str(exc)) from exc
    record(db, "ultron.lights", body.scene, user.email, user.id)
    return {"ok": True, "message": msg}


# ---------------------------------------------------------------- Forge
class StepIn(BaseModel):
    kind: str = Field(max_length=12)
    arg: str = Field(max_length=300)


class MacroIn(BaseModel):
    name: str = Field(min_length=2, max_length=60)
    trigger: str = Field("", max_length=120)
    steps: list[StepIn] = Field(default_factory=list, max_length=forge.MAX_STEPS)


class ParseIn(BaseModel):
    text: str = Field(min_length=2, max_length=1000)


def _forge_err(exc: forge.ForgeError) -> HTTPException:
    return HTTPException(422, str(exc))


@router.get("/forge")
def forge_list(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.query(UltronMacro).filter_by(user_id=user.id).order_by(UltronMacro.created_at.desc())
    return {"macros": [forge.as_dict(m) for m in rows], "kinds": forge.KINDS,
            "apps": sorted(computer.APPS["win32"]), "sites": forge.SITES, "views": sorted(forge.VIEWS),
            "scenes": list(genesis.SCENES), "modes": list(matrix.MODES)}


@router.post("/forge/parse")
def forge_parse(body: ParseIn, user: User = Depends(current_user)):
    try:
        return {"steps": forge.parse(body.text)}
    except forge.ForgeError as exc:
        raise _forge_err(exc) from exc


@router.post("/forge")
def forge_create(body: MacroIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        m = forge.save(db, user.id, body.name, body.trigger, [s.model_dump() for s in body.steps])
    except forge.ForgeError as exc:
        raise _forge_err(exc) from exc
    record(db, "ultron.forge.create", m["name"], user.email, user.id)
    return m


@router.put("/forge/{macro_id}")
def forge_update(macro_id: str, body: MacroIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        return forge.save(db, user.id, body.name, body.trigger, [s.model_dump() for s in body.steps], macro_id)
    except forge.ForgeError as exc:
        raise _forge_err(exc) from exc


@router.post("/forge/{macro_id}/run")
def forge_run(macro_id: str, request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    m = db.get(UltronMacro, macro_id)
    if not m or m.user_id != user.id:
        raise HTTPException(404, "Tool not found.")
    out = forge.run(db, user.id, m, _host(request))
    db.add(UltronLog(user_id=user.id, source="button", kind="macro", text=f"Run {m.name}", reply=out["summary"],
                     status="ok", hud="CODE"))
    db.commit()
    return out


@router.delete("/forge/{macro_id}")
def forge_delete(macro_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    m = db.get(UltronMacro, macro_id)
    if not m or m.user_id != user.id:
        raise HTTPException(404, "Tool not found.")
    db.delete(m)
    db.commit()
    return {"ok": True}


# ---------------------------------------------------------------- log
@router.get("/log")
def log(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.query(UltronLog).filter_by(user_id=user.id).order_by(UltronLog.created_at.desc()).limit(60)
    return {"items": [_log_dict(r) for r in rows]}


@router.delete("/log")
def log_clear(user: User = Depends(current_user), db: Session = Depends(get_db)):
    n = db.query(UltronLog).filter_by(user_id=user.id).delete()
    db.commit()
    return {"deleted": n}
