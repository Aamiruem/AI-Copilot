"""Background Workflow Automation Scheduler for Skydive PC & Social tasks."""

from __future__ import annotations

import asyncio
import json
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from database import db, utc_now_iso
from pc_control import check_may_organize, classify_command_risk, scan_and_organize_directory, submit_command
from social_service import dispatch_due_posts
from telemetry_ml import telemetry_ml


KEEP_RUNS = 500
KEEP_TELEMETRY = 20_000  # rows, about a week


def _check_action(action_type: str, config: dict[str, Any]) -> None:
    """Refuses a workflow that could never work, when it is made instead of every time it runs."""
    if action_type not in {"pc_health_audit", "workspace_smart_scan", "social_dispatch_due", "safe_powershell"}:
        raise ValueError(f"Unknown workflow action '{action_type}'.")
    if action_type == "workspace_smart_scan" and config.get("directory"):
        scan_and_organize_directory(target_dir=str(config["directory"]), dry_run=True)
        if not config.get("dry_run", True):
            check_may_organize(str(config["directory"]))
    if action_type == "safe_powershell":
        level, reason = classify_command_risk(str(config.get("command", "Get-Date")))
        if level != "safe":
            raise ValueError(f"Only read-only commands can run by themselves. {reason}")


def _row_to_workflow(row: Any) -> dict[str, Any]:
    d = dict(row)
    d["action_config"] = json.loads(d.pop("action_config_json", "{}") or "{}")
    d["enabled"] = bool(d["enabled"])
    return d


def list_workflows() -> list[dict[str, Any]]:
    with db.connect() as conn:
        rows = conn.execute("SELECT * FROM workflows ORDER BY created_at ASC").fetchall()
        return [_row_to_workflow(r) for r in rows]


def create_workflow(
    name: str,
    description: str,
    category: str,
    interval_minutes: int,
    action_type: str,
    action_config: dict[str, Any],
) -> dict[str, Any]:
    _check_action(action_type, action_config)
    wf_id = f"wf-{uuid.uuid4().hex[:8]}"
    now = utc_now_iso()
    next_run = (datetime.now(timezone.utc) + timedelta(minutes=max(1, interval_minutes))).isoformat()
    with db.connect() as conn:
        conn.execute(
            """
            INSERT INTO workflows (
                id, name, description, category, trigger_type, interval_minutes,
                action_type, action_config_json, enabled, next_run_at, created_at
            ) VALUES (?, ?, ?, ?, 'interval', ?, ?, ?, 1, ?, ?)
            """,
            (
                wf_id,
                name,
                description,
                category,
                max(1, interval_minutes),
                action_type,
                json.dumps(action_config),
                next_run,
                now,
            ),
        )
        row = conn.execute("SELECT * FROM workflows WHERE id = ?", (wf_id,)).fetchone()
        return _row_to_workflow(row)


def toggle_workflow(wf_id: str, enabled: bool) -> dict[str, Any]:
    with db.connect() as conn:
        cur = conn.execute(
            "UPDATE workflows SET enabled = ? WHERE id = ?",
            (1 if enabled else 0, wf_id),
        )
        if cur.rowcount == 0:
            raise KeyError("Workflow not found.")
        row = conn.execute("SELECT * FROM workflows WHERE id = ?", (wf_id,)).fetchone()
        return _row_to_workflow(row)


def delete_workflow(wf_id: str) -> bool:
    with db.connect() as conn:
        cur = conn.execute("DELETE FROM workflows WHERE id = ?", (wf_id,))
        return cur.rowcount > 0


def list_workflow_runs(limit: int = 30) -> list[dict[str, Any]]:
    with db.connect() as conn:
        rows = conn.execute(
            """
            SELECT r.*, w.name AS workflow_name, w.category
            FROM workflow_runs r
            JOIN workflows w ON w.id = r.workflow_id
            ORDER BY r.id DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()
        out = []
        for r in rows:
            d = dict(r)
            d["details"] = json.loads(d.pop("details_json", "{}") or "{}")
            out.append(d)
        return out


def execute_workflow(wf_id: str) -> dict[str, Any]:
    with db.connect() as conn:
        row = conn.execute("SELECT * FROM workflows WHERE id = ?", (wf_id,)).fetchone()
        if not row:
            raise KeyError("Workflow not found.")
        wf = _row_to_workflow(row)

    started = utc_now_iso()
    action_type = wf["action_type"]
    cfg = wf["action_config"]
    status = "success"
    summary = ""
    details: dict[str, Any] = {}

    try:
        if action_type == "pc_health_audit":
            snap = telemetry_ml.collect_snapshot(persist=True)
            procs = telemetry_ml.get_top_processes(limit=5)
            details = {"snapshot": snap, "top_processes": procs}
            summary = (
                f"Health {snap['health_score']}/100 | CPU {snap['cpu_percent']}% | "
                f"RAM {snap['memory_percent']}% | "
                + ("; ".join(snap["anomaly_reasons"]) if snap["is_anomaly"] else "all normal")
                + (f" | busiest: {procs[0].get('detail') or procs[0]['name']}" if procs else "")
            )
        elif action_type == "workspace_smart_scan":
            dry_run = bool(cfg.get("dry_run", True))
            target = cfg.get("directory")
            scan = scan_and_organize_directory(target_dir=target, dry_run=dry_run)
            details = {**scan, "files": scan["files"][:50]}
            summary = (
                f"Looked at {scan['total_files']} loose files in {scan['directory']}; nothing moved."
                if dry_run
                else f"Moved {scan['moved']} files into folders in {scan['directory']}."
            )
        elif action_type == "social_dispatch_due":
            res = dispatch_due_posts()
            details = res
            summary = f"Checked {res['checked']} scheduled posts; dispatched {len(res['dispatched'])}."
        elif action_type == "safe_powershell":
            cmd = str(cfg.get("command", "Get-Date"))
            res = submit_command(cmd, source=f"workflow:{wf['name']}", auto_approve_safe=True)
            details = res
            summary = f"Command status={res['status']} (risk={res['risk_level']})."
            if res["status"] == "pending_approval":
                status = "awaiting_approval"
        else:
            status = "skipped"
            summary = f"Unknown workflow action '{action_type}'."
    except Exception as exc:
        status = "failed"
        summary = f"Workflow error: {exc}"
        details = {"error": str(exc)}

    finished = utc_now_iso()
    next_run = (
        datetime.now(timezone.utc) + timedelta(minutes=max(1, wf["interval_minutes"]))
    ).isoformat()
    with db.connect() as conn:
        conn.execute(
            """
            UPDATE workflows
            SET last_run_at = ?, next_run_at = ?, run_count = run_count + 1
            WHERE id = ?
            """,
            (finished, next_run, wf_id),
        )
        conn.execute(
            """
            INSERT INTO workflow_runs (workflow_id, status, summary, details_json, started_at, finished_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (wf_id, status, summary, json.dumps(details), started, finished),
        )
        conn.execute("DELETE FROM workflow_runs WHERE id <= (SELECT MAX(id) FROM workflow_runs) - ?", (KEEP_RUNS,))
        conn.execute(
            "DELETE FROM telemetry_history WHERE id <= (SELECT MAX(id) FROM telemetry_history) - ?", (KEEP_TELEMETRY,)
        )

    return {
        "workflow_id": wf_id,
        "workflow_name": wf["name"],
        "status": status,
        "summary": summary,
        "details": details,
        "finished_at": finished,
    }


class BackgroundScheduler:
    """Async loop that samples telemetry and fires due automation workflows."""

    def __init__(self) -> None:
        self._task: asyncio.Task[None] | None = None
        self._stop_event = asyncio.Event()

    def start(self) -> None:
        if self._task is None or self._task.done():
            self._stop_event.clear()
            self._task = asyncio.create_task(self._loop())

    async def stop(self) -> None:
        self._stop_event.set()
        if self._task is not None:
            try:
                await asyncio.wait_for(self._task, timeout=3.0)
            except Exception:
                self._task.cancel()

    async def _loop(self) -> None:
        tick = 0
        await asyncio.to_thread(telemetry_ml.get_top_processes)  # so the first page already has real numbers
        while not self._stop_event.is_set():
            try:
                if tick % 2 == 0:
                    await asyncio.to_thread(telemetry_ml.collect_snapshot, True)
                await asyncio.to_thread(self._check_due_workflows)
            except Exception:
                pass
            tick += 1
            try:
                await asyncio.wait_for(self._stop_event.wait(), timeout=15.0)
            except asyncio.TimeoutError:
                continue

    @staticmethod
    def _check_due_workflows() -> None:
        now_dt = datetime.now(timezone.utc)
        for wf in list_workflows():
            if not wf["enabled"]:
                continue
            next_at = wf.get("next_run_at")
            try:
                if not next_at:  # the built-in workflows start without a time: run now, which sets the next one
                    execute_workflow(wf["id"])
                    continue
                dt = datetime.fromisoformat(next_at.replace("Z", "+00:00"))
                if dt.tzinfo is None:
                    dt = dt.replace(tzinfo=timezone.utc)
                if dt <= now_dt:
                    execute_workflow(wf["id"])
            except Exception:
                continue


scheduler = BackgroundScheduler()
