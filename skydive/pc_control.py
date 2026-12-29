"""Safe Windows PC Control, PowerShell Automation, Process Guard & File Organizer."""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import time
import uuid
from pathlib import Path
from typing import Any

import psutil

from config import settings
from database import db, utc_now_iso
from rag_engine import rag_engine

CRITICAL_PROCESS_NAMES = {
    "system",
    "system idle process",
    "smss.exe",
    "csrss.exe",
    "wininit.exe",
    "services.exe",
    "lsass.exe",
    "winlogon.exe",
    "svchost.exe",
    "dwm.exe",
    "explorer.exe",
}

CATASTROPHIC_PATTERNS = [
    r"\bformat\s+[a-z]:",
    r"\brm\s+-rf\s+[/\\]",
    r"\bdel\s+/[sqf]+\s+[a-z]:\\",
    r"\bremove-item\b.*-recurse.*[a-z]:\\windows",
    r"\bshutdown\b",
    r"\brestart-computer\b",
    r"\bstop-computer\b",
    r"\breg\s+delete\b",
    r"\bbcdedit\b",
    r"\bdiskpart\b",
]

SAFE_COMMAND_PREFIXES = (
    "get-process",
    "get-service",
    "get-date",
    "get-location",
    "get-childitem",
    "get-content",
    "get-volume",
    "get-ciminstance",
    "get-netipaddress",
    "get-nettcpconnection",
    "get-uptime",
    "systeminfo",
    "hostname",
    "whoami",
    "ipconfig",
    "dir",
    "ls",
    "pwd",
    "echo",
    "node -v",
    "npm -v",
    "git status",
    "git log",
    "python --version",
)

MODERATE_COMMAND_PREFIXES = (
    "start-process",
    "new-item",
    "mkdir",
    "clear-recyclebin",
    "ipconfig /flushdns",
    "winget list",
)

ALLOWED_APPS: dict[str, list[str]] = {
    "notepad": ["notepad.exe"],
    "calculator": ["calc.exe"],
    "explorer": ["explorer.exe"],
    "paint": ["mspaint.exe"],
    "taskmgr": ["taskmgr.exe"],
    "terminal": ["wt.exe"],
    "vscode": ["code"],
}


def classify_command_risk(command: str) -> tuple[str, str]:
    """Classify a PowerShell command into blocked / high / moderate / safe."""
    clean = command.strip()
    lower = clean.lower()
    if not clean:
        return "blocked", "Empty command."

    for pat in CATASTROPHIC_PATTERNS:
        if re.search(pat, lower):
            return "blocked", "Blocked destructive OS pattern."

    if any(tok in lower for tok in ("| remove-item", "; remove-item", "del ", "rm ", "stop-process", "taskkill")):
        return "high", "Command modifies files or stops processes; explicit confirmation required."

    if any(lower.startswith(prefix) for prefix in SAFE_COMMAND_PREFIXES) and ";" not in lower and "|" not in lower:
        return "safe", "Read-only diagnostic command."

    first_segment = lower.split("|")[0].strip()
    if (
        any(first_segment.startswith(p) for p in SAFE_COMMAND_PREFIXES)
        and not any(bad in lower for bad in ("remove-", "stop-", "set-", "new-", "del ", "rm ", "out-file", ">"))
    ):
        return "safe", "Read-only diagnostic pipeline."

    if any(lower.startswith(prefix) for prefix in MODERATE_COMMAND_PREFIXES):
        return "moderate", "Mutating or app-launch command; confirmation recommended."

    return "high", "Unrecognized or arbitrary shell command; explicit confirmation required."


def _exec_powershell(command: str, timeout_sec: int = 15) -> dict[str, Any]:
    started = time.perf_counter()
    try:
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", command],
            capture_output=True,
            text=True,
            timeout=timeout_sec,
        )
        duration_ms = round((time.perf_counter() - started) * 1000.0, 1)
        return {
            "stdout": proc.stdout[-8000:],
            "stderr": proc.stderr[-4000:],
            "exit_code": proc.returncode,
            "duration_ms": duration_ms,
        }
    except subprocess.TimeoutExpired:
        duration_ms = round((time.perf_counter() - started) * 1000.0, 1)
        return {
            "stdout": "",
            "stderr": f"Command timed out after {timeout_sec}s.",
            "exit_code": -1,
            "duration_ms": duration_ms,
        }
    except Exception as exc:
        duration_ms = round((time.perf_counter() - started) * 1000.0, 1)
        return {
            "stdout": "",
            "stderr": str(exc),
            "exit_code": -1,
            "duration_ms": duration_ms,
        }


def submit_command(
    command: str,
    source: str = "manual",
    auto_approve_safe: bool = True,
    confirmed: bool = False,
) -> dict[str, Any]:
    """Classify, audit, and either execute safe/confirmed commands or stage for approval."""
    cmd_id = f"cmd-{uuid.uuid4().hex[:10]}"
    risk_level, risk_reason = classify_command_risk(command)
    now = utc_now_iso()

    if risk_level == "blocked":
        with db.connect() as conn:
            conn.execute(
                """
                INSERT INTO command_audit (
                    id, command, source, risk_level, risk_reason, status, stderr, exit_code, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (cmd_id, command, source, risk_level, risk_reason, "blocked", risk_reason, -1, now),
            )
        return {
            "id": cmd_id,
            "command": command,
            "risk_level": risk_level,
            "risk_reason": risk_reason,
            "status": "blocked",
            "stdout": "",
            "stderr": risk_reason,
            "exit_code": -1,
            "requires_approval": False,
        }

    should_run = (risk_level == "safe" and auto_approve_safe) or confirmed
    if not should_run:
        with db.connect() as conn:
            conn.execute(
                """
                INSERT INTO command_audit (
                    id, command, source, risk_level, risk_reason, status, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (cmd_id, command, source, risk_level, risk_reason, "pending_approval", now),
            )
        return {
            "id": cmd_id,
            "command": command,
            "risk_level": risk_level,
            "risk_reason": risk_reason,
            "status": "pending_approval",
            "stdout": "",
            "stderr": "",
            "exit_code": None,
            "requires_approval": True,
        }

    res = _exec_powershell(command)
    status = "executed" if res["exit_code"] == 0 else "failed"
    exec_at = utc_now_iso()
    with db.connect() as conn:
        conn.execute(
            """
            INSERT INTO command_audit (
                id, command, source, risk_level, risk_reason, status,
                stdout, stderr, exit_code, duration_ms, created_at, executed_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                cmd_id,
                command,
                source,
                risk_level,
                risk_reason,
                status,
                res["stdout"],
                res["stderr"],
                res["exit_code"],
                res["duration_ms"],
                now,
                exec_at,
            ),
        )
    return {
        "id": cmd_id,
        "command": command,
        "risk_level": risk_level,
        "risk_reason": risk_reason,
        "status": status,
        "requires_approval": False,
        **res,
    }


def approve_command(cmd_id: str) -> dict[str, Any]:
    with db.connect() as conn:
        row = conn.execute("SELECT * FROM command_audit WHERE id = ?", (cmd_id,)).fetchone()
        if not row:
            raise KeyError("Command ID not found.")
        record = dict(row)

    if record["risk_level"] == "blocked":
        raise ValueError("Blocked commands cannot be executed.")
    if record["status"] == "executed":
        return record

    res = _exec_powershell(record["command"])
    status = "executed" if res["exit_code"] == 0 else "failed"
    exec_at = utc_now_iso()
    with db.connect() as conn:
        conn.execute(
            """
            UPDATE command_audit
            SET status = ?, stdout = ?, stderr = ?, exit_code = ?, duration_ms = ?, executed_at = ?
            WHERE id = ?
            """,
            (status, res["stdout"], res["stderr"], res["exit_code"], res["duration_ms"], exec_at, cmd_id),
        )
        updated = dict(conn.execute("SELECT * FROM command_audit WHERE id = ?", (cmd_id,)).fetchone())
    return updated


def reject_command(cmd_id: str) -> dict[str, Any]:
    with db.connect() as conn:
        cur = conn.execute(
            "UPDATE command_audit SET status = 'rejected' WHERE id = ? AND status = 'pending_approval'",
            (cmd_id,),
        )
        if cur.rowcount == 0:
            raise KeyError("Pending command not found.")
        return dict(conn.execute("SELECT * FROM command_audit WHERE id = ?", (cmd_id,)).fetchone())


def list_command_audit(limit: int = 30) -> list[dict[str, Any]]:
    with db.connect() as conn:
        rows = conn.execute(
            "SELECT * FROM command_audit ORDER BY created_at DESC LIMIT ?", (limit,)
        ).fetchall()
        return [dict(r) for r in rows]


def launch_whitelisted_app(app_key: str) -> dict[str, Any]:
    key = app_key.strip().lower()
    if key not in ALLOWED_APPS:
        raise ValueError(f"App '{app_key}' is not in the safe launcher allowlist: {sorted(ALLOWED_APPS)}")
    cmd = ALLOWED_APPS[key]
    proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return {"app": key, "pid": proc.pid, "status": "launched"}


def terminate_process_safe(pid: int) -> dict[str, Any]:
    if pid in {0, 4, os.getpid()}:
        raise ValueError("Cannot terminate critical system or Skydive self process.")
    try:
        proc = psutil.Process(pid)
        name = proc.name()
        if name.lower() in CRITICAL_PROCESS_NAMES:
            raise ValueError(f"Refused to terminate protected Windows process '{name}'.")
        proc.terminate()
        proc.wait(timeout=3)
        return {"pid": pid, "name": name, "status": "terminated"}
    except psutil.NoSuchProcess as exc:
        raise KeyError(f"Process {pid} no longer exists.") from exc
    except psutil.AccessDenied as exc:
        raise PermissionError(f"Access denied terminating process {pid}.") from exc


def scan_and_organize_directory(
    target_dir: str | None = None,
    dry_run: bool = True,
) -> dict[str, Any]:
    """Scan a directory, run ML categorization, detect large/duplicate files, and optionally organize."""
    root = Path(target_dir).resolve() if target_dir else settings.workspace_dir.resolve()
    if not root.exists() or not root.is_dir():
        raise ValueError(f"Directory does not exist: {root}")

    items: list[dict[str, Any]] = []
    category_counts: dict[str, int] = {}
    errors: list[str] = []

    try:
        entries = list(root.iterdir())
    except PermissionError as exc:
        raise PermissionError(f"Permission denied accessing {root}") from exc

    for entry in entries:
        if entry.is_dir():
            continue
        try:
            stat = entry.stat()
            preview = ""
            if entry.suffix.lower() in {".md", ".txt", ".py", ".ts", ".json", ".csv", ".log"} and stat.st_size < 100_000:
                preview = entry.read_text(encoding="utf-8", errors="ignore")[:500]
            cat_info = rag_engine.categorize_file(entry, preview)
            cat = cat_info["category"]
            category_counts[cat] = category_counts.get(cat, 0) + 1

            moved_to = None
            if not dry_run:
                dest_dir = root / cat_info["suggested_folder"]
                dest_dir.mkdir(parents=True, exist_ok=True)
                dest_path = dest_dir / entry.name
                if dest_path.exists():
                    dest_path = dest_dir / f"{entry.stem}_{uuid.uuid4().hex[:4]}{entry.suffix}"
                shutil.move(str(entry), str(dest_path))
                moved_to = str(dest_path)

            items.append(
                {
                    "name": entry.name,
                    "path": str(entry),
                    "size_kb": round(stat.st_size / 1024.0, 2),
                    "extension": entry.suffix.lower() or "(none)",
                    "category": cat,
                    "confidence": cat_info["confidence"],
                    "suggested_folder": cat_info["suggested_folder"],
                    "moved_to": moved_to,
                }
            )
        except OSError as exc:
            errors.append(f"{entry.name}: {exc}")

    return {
        "directory": str(root),
        "dry_run": dry_run,
        "total_files": len(items),
        "category_breakdown": category_counts,
        "files": items,
        "errors": errors,
    }
