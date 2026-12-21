"""Jiwa workflow routes (engine: app/jiwa_flows.py), shared by the backend and the PC bridge.

Only GET and POST are used because the PC bridge's CORS allows only those. `act` and `read` are the caller's own
gates (computer control, this machine, sign-in, permission); both return the signed-in user's email.
"""
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy.orm import Session

from .. import jiwa_flows as flows
from ..db import get_db
from ..desktop_agents import AgentError
from ..services.audit import record


class StepIn(BaseModel):
    kind: Literal["command", "wait", "approve"] = "command"
    text: str = Field("", max_length=2000)
    seconds_to_wait: int = Field(5, ge=1, le=600)
    timeout: int = Field(90, ge=10, le=600)
    retries: int = Field(0, ge=0, le=3)
    on_fail: Literal["stop", "continue"] = "stop"

    @model_validator(mode="after")
    def _text(self):
        self.text = " ".join(self.text.split())
        if self.kind == "command" and not self.text:
            raise ValueError("Write what Jiwa should do in every command step.")
        return self


class FlowIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    steps: list[StepIn] = Field(min_length=1, max_length=flows.MAX_STEPS)
    inputs: dict[str, str] = Field(default_factory=dict, max_length=40)
    trigger: Literal["manual", "daily", "interval"] = "manual"
    interval_minutes: int = Field(60, ge=flows.MIN_INTERVAL, le=10080)
    daily_time: str = Field("09:00", pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    weekdays: list[int] = Field(default_factory=list, max_length=7)
    enabled: bool = True

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        if not (v := " ".join(v.split())):
            raise ValueError("Give the workflow a name.")
        return v

    @field_validator("weekdays")
    @classmethod
    def _days(cls, v: list[int]) -> list[int]:
        if any(d not in range(7) for d in v):
            raise ValueError("Weekdays are 0 (Monday) to 6 (Sunday).")
        return v


class RunIn(BaseModel):
    inputs: dict[str, str] = Field(default_factory=dict, max_length=40)


class RunAnswerIn(BaseModel):
    yes: bool


def _do(fn, *args):
    try:
        return fn(*args)
    except AgentError as exc:
        raise HTTPException(exc.status, str(exc)) from exc


def make_router(act, read) -> APIRouter:
    r = APIRouter(prefix="/jiwa")

    @r.get("/flows")
    def flows_overview(owner: str = Depends(read), db: Session = Depends(get_db)):
        return flows.overview(db, owner)

    @r.post("/flows")
    def flow_create(req: FlowIn, owner: str = Depends(act), db: Session = Depends(get_db)):
        f = _do(flows.save, db, owner, req.model_dump())
        record(db, "desktop.jiwa.flow.saved", f.name, owner)
        return flows.as_dict(f)

    @r.post("/flows/{flow_id}")
    def flow_change(flow_id: str, req: FlowIn, owner: str = Depends(act), db: Session = Depends(get_db)):
        f = _do(flows.save, db, owner, req.model_dump(), flow_id)
        record(db, "desktop.jiwa.flow.saved", f.name, owner)
        return flows.as_dict(f)

    @r.post("/flows/{flow_id}/delete")
    def flow_delete(flow_id: str, owner: str = Depends(act), db: Session = Depends(get_db)):
        _do(flows.delete, db, owner, flow_id)
        record(db, "desktop.jiwa.flow.deleted", flow_id, owner)
        return {"ok": True}

    @r.post("/flows/{flow_id}/run")
    def flow_run(flow_id: str, req: RunIn, owner: str = Depends(act), db: Session = Depends(get_db)):
        return flows.run_dict(_do(flows.start, db, owner, flow_id, req.inputs))

    # stopping and answering use the read gate: they must work even when the rate limit is reached
    @r.post("/flow-runs/{run_id}/stop")
    def flow_run_stop(run_id: str, owner: str = Depends(read), db: Session = Depends(get_db)):
        return flows.run_dict(_do(flows.stop, db, owner, run_id))

    @r.post("/flow-runs/{run_id}/answer")
    def flow_run_answer(run_id: str, req: RunAnswerIn, owner: str = Depends(read), db: Session = Depends(get_db)):
        return flows.run_dict(_do(flows.answer, db, owner, run_id, req.yes))

    return r
