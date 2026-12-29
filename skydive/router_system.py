"""PC Telemetry, Process Guard, Safe PowerShell Execution & Smart File Organizer API."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from pc_control import (
    ALLOWED_APPS,
    approve_command,
    classify_command_risk,
    launch_whitelisted_app,
    list_command_audit,
    list_places,
    reject_command,
    scan_and_organize_directory,
    submit_command,
    terminate_process_safe,
    undo_organize,
)
from telemetry_ml import telemetry_ml

router = APIRouter(prefix="/api/system", tags=["system"])


class CommandRequest(BaseModel):
    command: str = Field(..., min_length=1, max_length=1000)
    confirmed: bool = False


class AppLaunchRequest(BaseModel):
    app: str


class FileScanRequest(BaseModel):
    directory: str | None = None
    dry_run: bool = True


@router.get("/telemetry")
def get_telemetry(persist: bool = False) -> dict:
    snap = telemetry_ml.collect_snapshot(persist=persist)
    forecast = telemetry_ml.forecast(steps=6)
    return {"snapshot": snap, "forecast": forecast}


@router.get("/telemetry/history")
def get_telemetry_history(limit: int = 60) -> dict:
    items = list(telemetry_ml.history)[-limit:]
    return {"items": items, "count": len(items)}


@router.get("/processes")
def get_processes(limit: int = 40) -> dict:
    return {"processes": telemetry_ml.get_top_processes(limit=limit)}


@router.post("/processes/{pid}/terminate")
def kill_process(pid: int, name: str | None = None) -> dict:
    try:
        result = terminate_process_safe(pid, name)
        telemetry_ml.forget_processes()
        return result
    except ValueError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.get("/apps")
def list_apps() -> dict:
    return {"apps": sorted(ALLOWED_APPS.keys())}


@router.post("/apps/launch")
def launch_app(body: AppLaunchRequest) -> dict:
    try:
        return launch_whitelisted_app(body.app)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/commands/classify")
def preview_command_risk(body: CommandRequest) -> dict:
    level, reason = classify_command_risk(body.command)
    return {"command": body.command, "risk_level": level, "risk_reason": reason}


@router.post("/commands")
def run_command_endpoint(body: CommandRequest) -> dict:
    return submit_command(
        command=body.command,
        source="terminal",
        auto_approve_safe=True,
        confirmed=body.confirmed,
    )


@router.post("/commands/{cmd_id}/approve")
def approve_command_endpoint(cmd_id: str) -> dict:
    try:
        return approve_command(cmd_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc


@router.post("/commands/{cmd_id}/reject")
def reject_command_endpoint(cmd_id: str) -> dict:
    try:
        return reject_command(cmd_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.get("/commands/audit")
def get_command_audit(limit: int = 30) -> dict:
    return {"items": list_command_audit(limit=limit)}


@router.get("/files/places")
def get_places() -> dict:
    return {"places": list_places()}


@router.post("/files/undo/{run_id}")
def undo_files(run_id: str) -> dict:
    try:
        return undo_organize(run_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc.args[0])) from exc


@router.post("/files/scan")
def scan_files(body: FileScanRequest) -> dict:
    try:
        return scan_and_organize_directory(target_dir=body.directory, dry_run=body.dry_run)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
