"""Automation workflows API: CRUD, run now, run history and templates. Every query is scoped to the user."""
from datetime import UTC, datetime
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Job, User, Workflow, dumps
from ..security.auth import current_user
from ..services import workflows as wf_service
from ..services.audit import record

router = APIRouter(prefix="/api", tags=["workflows"])
MAX_WORKFLOWS = 50


class StepIn(BaseModel):
    title: str = Field(default="", max_length=120)
    prompt: str = Field(min_length=1, max_length=6000)
    agent: str = Field(default="auto", max_length=50)
    checkpoint: bool = False  # wait for the user's approval before this step runs
    parallel: bool = False  # run at the same time as the previous step


class WorkflowIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=1000)
    trigger: Literal["manual", "interval", "daily"] = "manual"
    interval_minutes: int = Field(default=1440, ge=wf_service.MIN_INTERVAL_MINUTES, le=60 * 24 * 31)
    daily_time: str = Field(default="09:00", pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    utc_offset_minutes: int = Field(default=0, ge=-14 * 60, le=14 * 60)
    steps: list[StepIn] = Field(min_length=1, max_length=wf_service.MAX_STEPS)
    notify: bool = True
    enabled: bool = True


def _owned(db: Session, user: User, workflow_id: str) -> Workflow:
    wf = db.get(Workflow, workflow_id)
    if wf is None or wf.user_id != user.id:
        raise HTTPException(404, "Workflow not found")
    return wf


def _apply(wf: Workflow, req: WorkflowIn) -> None:
    try:
        steps = wf_service.validate_steps([s.model_dump() for s in req.steps])
    except wf_service.WorkflowError as exc:
        raise HTTPException(422, str(exc)) from exc
    wf.name, wf.description = req.name.strip(), req.description.strip()
    wf.trigger, wf.interval_minutes, wf.daily_time = req.trigger, req.interval_minutes, req.daily_time
    wf.utc_offset_minutes, wf.steps, wf.notify, wf.enabled = req.utc_offset_minutes, dumps(steps), req.notify, req.enabled
    wf.updated_at = datetime.now(UTC)
    wf.next_run_at = wf_service.next_run(wf)


def _with_runs(db: Session, wf: Workflow, limit: int = 3) -> dict:
    return {**wf_service.as_dict(wf), "runs": wf_service.run_summaries(db, wf, limit)}


@router.get("/workflow-templates")
def templates(user: User = Depends(current_user)):
    return wf_service.all_templates()


class StarterIn(BaseModel):
    utc_offset_minutes: int = Field(default=0, ge=-14 * 60, le=14 * 60)  # the browser's, so 08:30 is local time


@router.post("/workflows/starter")
def create_starter(req: StarterIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Create the recommended ready-to-run automations this user does not have yet (matched by name)."""
    have = {name for (name,) in db.query(Workflow.name).filter(Workflow.user_id == user.id)}
    count = len(have)
    created, skipped = [], []
    for t in wf_service.STARTER:
        if t["name"] in have or count >= MAX_WORKFLOWS:
            skipped.append(t["name"])
            continue
        body = WorkflowIn(name=t["name"], description=t["description"], trigger=t["trigger"],
                          interval_minutes=t.get("interval_minutes", 1440), daily_time=t.get("daily_time", "09:00"),
                          utc_offset_minutes=req.utc_offset_minutes, steps=[StepIn(**s) for s in t["steps"]])
        wf = Workflow(user_id=user.id, name="")
        _apply(wf, body)
        db.add(wf)
        created.append(t["name"])
        count += 1
    db.commit()
    if created:
        record(db, "workflow.starter", ", ".join(created), actor=user.email, user_id=user.id)
    return {"created": created, "skipped": skipped}


@router.get("/workflows")
def list_workflows(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.query(Workflow).filter(Workflow.user_id == user.id).order_by(Workflow.created_at.desc()).all()
    return [_with_runs(db, wf) for wf in rows]


@router.post("/workflows", status_code=201)
def create_workflow(req: WorkflowIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if db.query(Workflow).filter(Workflow.user_id == user.id).count() >= MAX_WORKFLOWS:
        raise HTTPException(409, f"You can have at most {MAX_WORKFLOWS} workflows. Delete one first.")
    wf = Workflow(user_id=user.id, name="")
    _apply(wf, req)
    db.add(wf)
    db.commit()
    record(db, "workflow.created", f"id={wf.id}; trigger={wf.trigger}", actor=user.email, user_id=user.id)
    return _with_runs(db, wf)


@router.get("/workflows/{workflow_id}")
def get_workflow(workflow_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return _with_runs(db, _owned(db, user, workflow_id), limit=10)


@router.put("/workflows/{workflow_id}")
def update_workflow(workflow_id: str, req: WorkflowIn, user: User = Depends(current_user),
                    db: Session = Depends(get_db)):
    wf = _owned(db, user, workflow_id)
    _apply(wf, req)
    db.commit()
    record(db, "workflow.updated", f"id={wf.id}", actor=user.email, user_id=user.id)
    return _with_runs(db, wf)


@router.delete("/workflows/{workflow_id}")
def delete_workflow(workflow_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    wf = _owned(db, user, workflow_id)
    active = db.query(Job).filter(Job.workflow_id == wf.id, Job.status.in_(["running"])).count()
    if active:
        raise HTTPException(409, "A step of this workflow is running. Cancel it in Automation first.")
    # steps that have not started yet are cancelled; finished history stays visible in Automation
    db.query(Job).filter(Job.workflow_id == wf.id, Job.status.in_(["queued", "paused"])).update(
        {"status": "cancelled", "error": "Workflow deleted.", "finished_at": datetime.now(UTC)},
        synchronize_session=False)
    db.delete(wf)
    db.commit()
    record(db, "workflow.deleted", f"id={workflow_id}", actor=user.email, user_id=user.id)
    return {"deleted": workflow_id}


@router.post("/workflows/{workflow_id}/run", status_code=201)
def run_workflow(workflow_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    wf = _owned(db, user, workflow_id)
    running = db.query(Job).filter(Job.workflow_id == wf.id, Job.status.in_(["queued", "running", "paused"])).count()
    if running:
        raise HTTPException(409, "This workflow is already running. Wait for it to finish or cancel its steps.")
    try:
        run_id = wf_service.start_run(db, wf, reason="manual")
    except wf_service.WorkflowError as exc:
        raise HTTPException(422, str(exc)) from exc
    return {"run_id": run_id, "workflow": _with_runs(db, wf)}
