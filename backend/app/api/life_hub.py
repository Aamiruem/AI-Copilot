"""Life OS 2 API: Home, Calendar, the JARVIS orchestrator and its 8 agents, bound approvals, automations, memory
layers, the pause switch, readiness and acceptance tests. Mounted before /api/life/{kind} so these paths win."""
import json
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..life import agents, automations, board, hub
from ..life.core import LifeError
from ..models import LifeAgentRun, Memory, User
from ..security.auth import current_user
from ..security.rate_limit import chat_limiter
from ..services.audit import record

router = APIRouter(prefix="/api/life", tags=["life"])


def _host(request: Request) -> str | None:
    return request.client.host if request.client else None


def _err(e: LifeError) -> HTTPException:
    return HTTPException(e.status, e.message)


@router.get("/home")
def home(request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return hub.home(db, user, _host(request))


def _month(month: str) -> str | None:
    if month and not (len(month) == 7 and month[4] == "-" and month.replace("-", "").isdigit()
                      and 1 <= int(month[5:]) <= 12):
        raise HTTPException(422, "month must be YYYY-MM")
    return month or None


@router.get("/calendar")
def calendar(month: str = Query("", max_length=7), user: User = Depends(current_user), db: Session = Depends(get_db)):
    return hub.calendar(db, user.id, _month(month))


@router.get("/board")
def board_view(month: str = Query("", max_length=7), user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Everything on the JARVIS briefing board in one answer."""
    return board.board(db, user.id, _month(month))


# ---------------------------------------------------------------- agents
@router.get("/agents")
def agents_view(user: User = Depends(current_user), db: Session = Depends(get_db)):
    runs = (db.query(LifeAgentRun).filter_by(user_id=user.id).order_by(LifeAgentRun.created_at.desc()).limit(30))
    return {"agents": agents.agents_overview(db, user), "levels": agents.LEVELS,
            "runs": [agents.run_dict(r) for r in runs], "paused": agents.paused(db, user.id)}


class RunIn(BaseModel):
    text: str = Field(min_length=1, max_length=1000)
    source: Literal["text", "voice"] = "text"
    agent: str = Field("", max_length=20)


@router.post("/agents/run")
async def agent_run(body: RunIn, request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not chat_limiter.allow(f"user:{user.id}"):
        raise HTTPException(429, "Too many requests. Please wait a moment.")
    r = await agents.run(db, user, body.text, source=body.source, agent=body.agent or None,
                         client_host=_host(request))
    return agents.run_dict(r)


@router.get("/agents/runs")
def agent_runs(status: str = Query("", max_length=20), source: str = Query("", max_length=10),
               limit: int = Query(50, ge=1, le=300), user: User = Depends(current_user),
               db: Session = Depends(get_db)):
    q = db.query(LifeAgentRun).filter_by(user_id=user.id)
    if status:
        q = q.filter_by(status=status)
    if source:
        q = q.filter_by(source=source)
    return [agents.run_dict(r) for r in q.order_by(LifeAgentRun.created_at.desc()).limit(limit)]


class DecideIn(BaseModel):
    approve: bool
    action_hash: str = Field("", max_length=64)


@router.post("/agents/runs/{rid}/decide")
async def agent_decide(rid: str, body: DecideIn, request: Request, user: User = Depends(current_user),
                       db: Session = Depends(get_db)):
    try:
        r = await agents.decide(db, user, rid, body.approve, body.action_hash, _host(request))
    except LifeError as e:
        raise _err(e) from None
    return agents.run_dict(r)


class EditIn(BaseModel):
    subject: str | None = Field(None, max_length=200)
    body: str | None = Field(None, max_length=4000)


@router.patch("/agents/runs/{rid}")
def agent_edit(rid: str, body: EditIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        return agents.run_dict(agents.edit(db, user, rid, body.subject, body.body))
    except LifeError as e:
        raise _err(e) from None


@router.delete("/agents/runs", status_code=204)
def agent_clear(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Clear short-term memory (your request history). Requests waiting for approval are kept."""
    n = (db.query(LifeAgentRun).filter(LifeAgentRun.user_id == user.id, LifeAgentRun.status != "waiting")
         .delete(synchronize_session=False))
    db.commit()
    record(db, "life.history.cleared", f"{n} requests", user.email, user.id)
    return Response(status_code=204)


# ---------------------------------------------------------------- automations
@router.get("/automations")
def automation_list(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return {"automations": [automations.as_dict(a) for a in automations.ensure(db, user.id)],
            "history": automations.history(db, user.id), "paused": agents.paused(db, user.id)}


class AutomationIn(BaseModel):
    enabled: bool | None = None
    at: str | None = Field(None, max_length=5)


@router.patch("/automations/{key}")
def automation_update(key: str, body: AutomationIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        a = automations.update(db, user.id, key, body.enabled, body.at)
    except LifeError as e:
        raise _err(e) from None
    record(db, "life.automation.updated", f"{key}: enabled={a.enabled} at={a.at}", user.email, user.id)
    return automations.as_dict(a)


@router.post("/automations/{key}/run")
def automation_run(key: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        return automations.run_one(db, user, key, "manual")
    except LifeError as e:
        raise _err(e) from None


# ---------------------------------------------------------------- memory + control
@router.get("/memory")
def memory(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return hub.memory(db, user.id)


@router.get("/memory/export")
def memory_export(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Your three memory layers as JSON: approved memories, request history and knowledge-base index."""
    data = hub.memory(db, user.id)
    data["long_term"] = [{"id": m.id, "kind": m.kind, "content": m.content, "created_at": str(m.created_at)}
                         for m in db.query(Memory).filter_by(user_id=user.id).all()]
    data["history"] = [agents.run_dict(r) for r in db.query(LifeAgentRun).filter_by(user_id=user.id)
                       .order_by(LifeAgentRun.created_at.desc()).limit(2000)]
    record(db, "life.memory.export", "Memory exported", user.email, user.id)
    return Response(json.dumps(data, indent=1, default=str, ensure_ascii=False), media_type="application/json",
                    headers={"Content-Disposition": 'attachment; filename="jarvis-memory.json"'})


@router.get("/control")
def control(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return hub.control(db, user)


class PauseIn(BaseModel):
    paused: bool
    reason: str = Field("", max_length=200)


@router.post("/control/pause")
def pause(body: PauseIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return agents.set_paused(db, user, body.paused, body.reason)


@router.post("/control/tests")
def tests(request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    out = hub.acceptance_tests(db, user, _host(request))
    record(db, "life.tests", f"{sum(t['state'] == 'pass' for t in out)}/{len(out)} passed", user.email, user.id)
    return {"tests": out, "passed": sum(t["state"] == "pass" for t in out),
            "failed": sum(t["state"] == "fail" for t in out), "skipped": sum(t["state"] == "skip" for t in out)}


@router.get("/voice/history")
def voice_history(limit: int = Query(40, ge=1, le=200), user: User = Depends(current_user),
                  db: Session = Depends(get_db)):
    rows = db.query(LifeAgentRun).filter_by(user_id=user.id).order_by(LifeAgentRun.created_at.desc()).limit(limit)
    out = [agents.run_dict(r) for r in rows]
    langs: dict[str, int] = {}
    for r in out:
        langs[r["lang"]] = langs.get(r["lang"], 0) + 1
    return {"items": out, "languages": langs, "voice": sum(r["source"] == "voice" for r in out),
            "text": sum(r["source"] == "text" for r in out)}


@router.post("/detect-language")
def detect(body: RunIn, user: User = Depends(current_user)):
    c = agents.classify(body.text)
    return {"lang": agents.detect_lang(body.text), "agent": c["agent"], "matched": c["matched"],
            "command": agents.command_match(body.text), "restricted": agents.restricted(body.text) or None}



