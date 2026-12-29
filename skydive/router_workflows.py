"""Automation Workflows & Scheduler API."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from scheduler import (
    create_workflow,
    delete_workflow,
    execute_workflow,
    list_workflow_runs,
    list_workflows,
    toggle_workflow,
)

router = APIRouter(prefix="/api/workflows", tags=["workflows"])


class CreateWorkflowRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    description: str = ""
    category: str = "pc"
    interval_minutes: int = Field(default=30, ge=1, le=10080)
    action_type: str
    action_config: dict[str, Any] = Field(default_factory=dict)


class ToggleWorkflowRequest(BaseModel):
    enabled: bool


@router.get("")
def get_workflows() -> dict:
    return {"workflows": list_workflows(), "runs": list_workflow_runs(limit=25)}


@router.post("")
def add_workflow(body: CreateWorkflowRequest) -> dict:
    try:
        return create_workflow(
            name=body.name,
            description=body.description,
            category=body.category,
            interval_minutes=body.interval_minutes,
            action_type=body.action_type,
            action_config=body.action_config,
        )
    except (ValueError, PermissionError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.patch("/{wf_id}")
def patch_workflow(wf_id: str, body: ToggleWorkflowRequest) -> dict:
    try:
        return toggle_workflow(wf_id, body.enabled)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post("/{wf_id}/run")
def run_workflow_now(wf_id: str) -> dict:
    try:
        return execute_workflow(wf_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.delete("/{wf_id}")
def remove_workflow(wf_id: str) -> dict:
    if not delete_workflow(wf_id):
        raise HTTPException(status_code=404, detail="Workflow not found.")
    return {"deleted": True, "id": wf_id}
