"""Multi-Agent Control Center API: 27 specialist agents, their tools, permissions, tasks, approvals and telemetry.

Reading is open to every signed-in user (each sees only their own tasks, approvals, logs and activity).
Changing an agent (lifecycle, permission level, tools) needs `agents.manage`; changing its model needs
`models.manage`. Every change is written to the audit log.
"""
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..agents.router import score_agents
from ..db import get_db
from ..fleet import service as fleet
from ..fleet.catalog import AGENTS, BY_ID, GROUPS, LEAD, REVIEWER
from ..models import Approval, FleetPermission, Job, Run, User
from ..security.auth import current_user
from ..security.rbac import has, require
from ..services import chat_models

router = APIRouter(prefix="/api/fleet", tags=["control-center"])


def _agent(agent_id: str):
    if agent_id not in BY_ID:
        raise HTTPException(404, "Agent not found")
    return BY_ID[agent_id]


def _fail(exc: ValueError) -> HTTPException:
    return HTTPException(409, str(exc))


@router.get("/me")
def me(user: User = Depends(current_user)):
    return {"can_manage": has(user, "agents.manage"), "can_models": has(user, "models.manage"),
            "can_control": has(user, "system.control"), "role": user.role}


@router.get("/overview")
def overview(user: User = Depends(current_user), db: Session = Depends(get_db)):
    out = fleet.overview(db, user.id)
    out["me"] = me(user)
    return out


@router.get("/agents/{agent_id}")
def agent_detail(agent_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    a = _agent(agent_id)
    st = fleet.states(db)
    overrides = fleet.live_overrides(db)
    live = fleet.statuses(db, user.id)[a.id]
    act = fleet.activity(db, user.id)[a.id]
    card = fleet.card(a, st[a.id], live, act, fleet.effective_tools(a.id, st[a.id].level, overrides), overrides)
    jobs = (db.query(Job).filter(Job.user_id == user.id, Job.agent == a.id).order_by(Job.created_at.desc())
            .limit(30).all())
    runs = {r.id: r for r in db.query(Run).filter(Run.id.in_([j.run_id for j in jobs if j.run_id])).all()}
    history = (db.query(FleetPermission).filter(FleetPermission.agent_id == a.id)
               .order_by(FleetPermission.created_at.desc()).limit(50).all())
    return {**card, "role_tools": list(a.tools), "keywords": list(a.keywords),
            "is_lead": a.id == LEAD, "is_reviewer": a.id == REVIEWER,
            "updated_by": st[a.id].updated_by, "metrics": fleet.agent_metrics(db, user.id, a.id),
            "tasks": [fleet.task_dict(j, runs.get(j.run_id)) for j in jobs],
            "logs": fleet.agent_logs(db, user.id, a.id, limit=60),
            "messages": fleet.messages(db, user.id, a.id, limit=60),
            "permissions": [fleet.permission_dict(p) for p in history]}


class ActionIn(BaseModel):
    action: str = Field(pattern="^(start|pause|resume|stop|restart)$")


@router.post("/agents/{agent_id}/action")
def agent_action(agent_id: str, req: ActionIn, user: User = Depends(require("agents.manage")),
                 db: Session = Depends(get_db)):
    _agent(agent_id)
    try:
        return fleet.lifecycle(db, agent_id, req.action, user.email)
    except ValueError as exc:
        raise _fail(exc) from exc


class ConfigIn(BaseModel):
    model: str | None = Field(default=None, max_length=120)
    level: str | None = Field(default=None, pattern="^(standard|restricted|read_only)$")
    note: str | None = Field(default=None, max_length=300)


@router.put("/agents/{agent_id}/config")
async def agent_config(agent_id: str, req: ConfigIn, user: User = Depends(require("agents.manage")),
                       db: Session = Depends(get_db)):
    _agent(agent_id)
    if req.model is not None and not has(user, "models.manage"):
        raise HTTPException(403, "Your role does not allow changing models (models.manage).")
    try:
        fleet.configure(db, agent_id, req.model_dump(), user.email, await chat_models.allowed())
    except ValueError as exc:
        raise _fail(exc) from exc
    return agent_detail(agent_id, user, db)


class GroupActionIn(BaseModel):
    action: str = Field(pattern="^(start|pause|resume|stop)$")


@router.post("/groups/{group_id}/action")
def group_action(group_id: str, req: GroupActionIn, user: User = Depends(require("agents.manage")),
                 db: Session = Depends(get_db)):
    if group_id not in GROUPS:
        raise HTTPException(404, "Group not found")
    done = []
    for a in AGENTS:
        if a.group != group_id:
            continue
        try:
            done.append(fleet.lifecycle(db, a.id, req.action, user.email))
        except ValueError as exc:
            done.append({"agent": a.id, "error": str(exc)})
    return {"group": group_id, "results": done}


# ------------------------------------------------------------------ tasks
class TaskIn(BaseModel):
    agent: str = Field(max_length=40)
    prompt: str = Field(min_length=1, max_length=12000)
    title: str = Field(default="", max_length=200)
    priority: int = Field(default=5, ge=1, le=9)
    depends_on: list[str] = Field(default_factory=list, max_length=20)


@router.post("/tasks", status_code=201)
def assign_task(req: TaskIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        job = fleet.submit(db, user.id, agent_id=req.agent, prompt=req.prompt, title=req.title,
                           priority=req.priority, depends_on=req.depends_on)
    except ValueError as exc:
        raise _fail(exc) from exc
    return fleet.task_dict(job)


@router.get("/tasks")
def list_tasks(status: str | None = Query(default=None, pattern="^(queued|paused|running|completed|failed|cancelled)$"),
               agent: str | None = None, limit: int = Query(default=100, ge=1, le=300),
               user: User = Depends(current_user), db: Session = Depends(get_db)):
    q = db.query(Job).filter(Job.user_id == user.id, Job.agent.like("ma-%"))
    if status:
        q = q.filter(Job.status == status)
    if agent:
        q = q.filter(Job.agent == agent)
    jobs = q.order_by(Job.created_at.desc()).limit(limit).all()
    runs = {r.id: r for r in db.query(Run).filter(Run.id.in_([j.run_id for j in jobs if j.run_id])).all()}
    return [fleet.task_dict(j, runs.get(j.run_id)) for j in jobs]


class DispatchIn(BaseModel):
    text: str = Field(min_length=3, max_length=12000)
    priority: int = Field(default=5, ge=1, le=9)


@router.post("/dispatch", status_code=201)
def dispatch(req: DispatchIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """The global command: the Central Orchestrator plans the work and delegates to the specialists it needs."""
    try:
        job = fleet.submit(db, user.id, agent_id=LEAD, prompt=req.text, priority=req.priority)
    except ValueError as exc:
        raise _fail(exc) from exc
    return fleet.task_dict(job)


class PreviewIn(BaseModel):
    text: str = Field(min_length=1, max_length=4000)


@router.post("/preview")
def preview(req: PreviewIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Instant keyword match (no model call). The orchestrator makes the real plan when the task runs."""
    roster = fleet.build_roster(db)
    pool = roster.enabled - roster.planner_exclude
    ranked = score_agents(req.text, pool, roster.agents)[:5]
    return {"matches": [{"id": a.id, "name": a.name, "number": BY_ID[a.id].number, "icon": BY_ID[a.id].icon,
                         "score": s} for s, a in ranked],
            "note": "Keyword match only — the Central Orchestrator makes the final plan when the task runs."}


@router.get("/runs")
def runs(limit: int = Query(default=30, ge=1, le=100), user: User = Depends(current_user),
         db: Session = Depends(get_db)):
    return fleet.runs(db, user.id, limit)


# ------------------------------------------------------------------ permissions
@router.get("/permissions")
def permissions(user: User = Depends(current_user), db: Session = Depends(get_db)):
    out = fleet.permissions(db)
    out["can_manage"] = has(user, "agents.manage")
    return out


class GrantIn(BaseModel):
    agent_id: str = Field(max_length=40)
    tool: str = Field(max_length=100)
    access: str = Field(pattern="^(grant|approval|deny|preapproved)$")
    hours: float | None = Field(default=None, gt=0, le=720)
    reason: str = Field(default="", max_length=300)


@router.post("/permissions", status_code=201)
def create_permission(req: GrantIn, user: User = Depends(require("agents.manage")), db: Session = Depends(get_db)):
    try:
        p = fleet.grant(db, agent_id=req.agent_id, tool=req.tool, access=req.access, hours=req.hours,
                        reason=req.reason, actor=user.email)
    except ValueError as exc:
        raise _fail(exc) from exc
    return fleet.permission_dict(p)


@router.delete("/permissions/{permission_id}")
def revoke_permission(permission_id: str, user: User = Depends(require("agents.manage")),
                      db: Session = Depends(get_db)):
    p = db.get(FleetPermission, permission_id)
    if p is None:
        raise HTTPException(404, "Permission not found")
    try:
        return fleet.permission_dict(fleet.revoke(db, p, user.email))
    except ValueError as exc:
        raise _fail(exc) from exc


# ------------------------------------------------------------------ approvals
@router.get("/approvals")
def approvals(status: str | None = Query(default=None, pattern="^(pending|approved|rejected|executed|failed)$"),
              user: User = Depends(current_user), db: Session = Depends(get_db)):
    q = db.query(Approval).filter(Approval.user_id == user.id, Approval.agent.like("ma-%"))
    if status:
        q = q.filter(Approval.status == status)
    return [fleet.approval_dict(db, a) for a in q.order_by(Approval.created_at.desc()).limit(100)]


class DecideIn(BaseModel):
    decision: str = Field(pattern="^(once|temporary|deny)$")
    hours: float | None = Field(default=None, gt=0, le=72)
    note: str = Field(default="", max_length=300)


@router.post("/approvals/{approval_id}/decide")
async def decide(approval_id: str, req: DecideIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    a = db.get(Approval, approval_id)
    if a is None or a.user_id != user.id:
        raise HTTPException(404, "Approval not found")
    if req.decision == "temporary" and not has(user, "agents.manage"):
        raise HTTPException(403, "Pre-approving a tool for a period needs the agents.manage permission.")
    try:
        return await fleet.decide(db, a, req.decision, req.hours, req.note, user.email)
    except ValueError as exc:
        raise _fail(exc) from exc


# ------------------------------------------------------------------ tools, logs, messages, analytics, models
@router.get("/tools")
async def tools(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return await fleet.tool_registry(db, user.id)


@router.get("/tools/{name}/history")
def tool_history(name: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return fleet.tool_history(db, user.id, name)


@router.get("/logs")
def logs(agent: str | None = None, q: str = Query(default="", max_length=80),
         limit: int = Query(default=150, ge=1, le=500), user: User = Depends(current_user),
         db: Session = Depends(get_db)):
    if agent:
        _agent(agent)
    return fleet.agent_logs(db, user.id, agent, q, limit)


@router.get("/messages")
def messages(agent: str | None = None, run_id: str | None = Query(default=None, max_length=36),
             limit: int = Query(default=150, ge=1, le=500), user: User = Depends(current_user),
             db: Session = Depends(get_db)):
    if agent:
        _agent(agent)
    return fleet.messages(db, user.id, agent, run_id, limit)


@router.get("/analytics")
def analytics(days: int = Query(default=14, ge=1, le=90), user: User = Depends(current_user),
              db: Session = Depends(get_db)):
    return fleet.analytics(db, user.id, days)


@router.get("/topology")
async def topology(days: int = Query(default=7, ge=1, le=90), user: User = Depends(current_user),
                   db: Session = Depends(get_db)):
    """Agent network map: agents, models, MCP servers and knowledge, with health and real message traffic."""
    return fleet.topology(db, user.id, await chat_models.listing(), days)


@router.get("/observability")
def observability(hours: int = Query(default=24, ge=1, le=168), user: User = Depends(current_user),
                  db: Session = Depends(get_db)):
    """Per-agent latency, p95, throughput, tokens and failures, measured from real agent steps."""
    return fleet.observability(db, user.id, hours)


@router.get("/models")
async def models(user: User = Depends(current_user), db: Session = Depends(get_db)):
    listing = await chat_models.listing()
    st = fleet.states(db)
    return {**listing, "can_manage": has(user, "models.manage") and has(user, "agents.manage"),
            "assignments": [{"id": a.id, "number": a.number, "name": a.name, "icon": a.icon,
                             "model_kind": a.model_kind, "model": st[a.id].model} for a in AGENTS]}


@router.post("/models/auto-assign")
async def auto_assign(user: User = Depends(require("models.manage")), db: Session = Depends(get_db)):
    """Give each agent the first configured model of its preferred kind (reasoning, fast, vision); others keep
    the server default. Only models this server actually offers are used."""
    if not has(user, "agents.manage"):
        raise HTTPException(403, "Your role does not allow changing agents (agents.manage).")
    listing = await chat_models.listing()
    by_kind: dict[str, str] = {}
    for m in listing.get("models", []):
        by_kind.setdefault(m["kind"], m["id"])
    allowed = {m["id"] for m in listing.get("models", [])}
    changed = 0
    for a in AGENTS:
        model = by_kind.get(a.model_kind, "") if a.model_kind != "advanced" else ""
        if fleet.states(db)[a.id].model != model:
            fleet.configure(db, a.id, {"model": model}, user.email, allowed)
            changed += 1
    return {"changed": changed, "available_kinds": sorted(by_kind)}
