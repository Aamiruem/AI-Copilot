"""Safe Windows PC Control, PowerShell Automation, Process Guard & File Organizer."""

from __future__ import annotations

import json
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

# Read-only commands that may run without asking. Matched as whole words, never as a prefix of a longer name.
SAFE_COMMANDS = (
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
    "whoami",
    "dir",
    "ls",
    "pwd",
    "echo",
    "git status",
    "git log",
)
# Safe only exactly as written: with other arguments these can change settings or write files.
SAFE_EXACT = {"hostname", "ipconfig", "ipconfig /all", "node -v", "npm -v", "python --version"}
SAFE_PIPE_COMMANDS = ("sort-object", "select-object", "select-string", "measure-object", "format-table", "format-list")
SAFE_FILTER = re.compile(r"where-object \{\s*\$_\.\w+ -(eq|ne|gt|lt|ge|le|like) ('[\w .*-]*'|\d+)\s*\}")
# Plain arguments only: no ; & > < $ ( ) { } @ ` or line breaks, so nothing can be chained or evaluated.
PIPELINE = re.compile(r"""(?:[^|'"]|'[^']*'|"[^"]*")+""")  # one part; a | inside quotes does not split it
PLAIN_ARGS = re.compile(r"[\w \-.,:\\/'\"*=%|]*")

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


def _is_command(text: str, names: tuple[str, ...]) -> bool:
    return any(text == n or text.startswith(n + " ") for n in names)


def _is_read_only(lower: str) -> bool:
    """True only when every part of the pipeline is a known read-only command with plain arguments."""
    parts = PIPELINE.findall(lower)
    if "|".join(parts) != lower or "--%" in lower:  # an unclosed quote, an empty part, or raw-argument mode
        return False
    first, *rest = [part.strip() for part in parts]
    if not PLAIN_ARGS.fullmatch(first) or "\\\\" in first or "//" in first:
        return False  # network paths can send this PC's sign-in to another machine
    if first not in SAFE_EXACT and not _is_command(first, SAFE_COMMANDS):
        return False
    if first.startswith("git ") and "--" in first:
        return False  # e.g. --output writes a file
    return all(
        SAFE_FILTER.fullmatch(part) or (PLAIN_ARGS.fullmatch(part) and _is_command(part, SAFE_PIPE_COMMANDS))
        for part in rest
    )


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

    if _is_read_only(lower):
        return "safe", "Read-only diagnostic command."

    if _is_command(lower, MODERATE_COMMAND_PREFIXES) and PLAIN_ARGS.fullmatch(lower) and "|" not in lower:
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
    if record["status"] != "pending_approval":
        raise ValueError(f"This command is {record['status']}; submit it again to run it.")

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


def terminate_process_safe(pid: int, expected_name: str | None = None) -> dict[str, Any]:
    if pid in {0, 4, os.getpid()}:
        raise ValueError("Cannot terminate critical system or Skydive self process.")
    try:
        proc = psutil.Process(pid)
        name = proc.name()
        if expected_name and name.lower() != expected_name.lower():
            raise ValueError(f"Process {pid} is now '{name}', not '{expected_name}'. Refresh the list.")
        if name.lower() in CRITICAL_PROCESS_NAMES:
            raise ValueError(f"Refused to terminate protected Windows process '{name}'.")
        proc.terminate()
        proc.wait(timeout=3)
        return {"pid": pid, "name": name, "status": "terminated"}
    except psutil.NoSuchProcess as exc:
        raise KeyError(f"Process {pid} no longer exists.") from exc
    except psutil.AccessDenied as exc:
        raise PermissionError(f"Access denied terminating process {pid}.") from exc
    except psutil.TimeoutExpired as exc:
        raise ValueError(f"Process {pid} was asked to stop but is still running.") from exc


PLACES = ("Downloads", "Desktop", "Documents", "Pictures", "Videos", "Music")
UNFINISHED = {".crdownload", ".part", ".partial", ".download", ".tmp"}
UNDO_NAME = re.compile(r"org-[0-9a-f]{10}")


def list_places() -> list[dict[str, str]]:
    """The user's own folders, found where Windows really keeps them (they can be moved or inside OneDrive)."""
    names = {"Desktop": "Desktop", "Documents": "Personal", "Pictures": "My Pictures", "Videos": "My Video",
             "Music": "My Music", "Downloads": "{374DE290-123F-4565-9164-39C4925E467B}"}
    found: dict[str, Path] = {}
    try:
        import winreg

        key = r"Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders"
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key) as k:
            for label, value in names.items():
                try:
                    found[label] = Path(os.path.expandvars(str(winreg.QueryValueEx(k, value)[0])))
                except OSError:
                    continue
    except (ImportError, OSError):
        pass
    out = []
    for label in PLACES:
        path = found.get(label) or Path.home() / label
        if path.is_dir():
            out.append({"name": label, "path": str(path)})
    return out


def _check_may_organize(root: Path) -> None:
    """Moving files is for folders of loose files. In a program, system or project folder it would break things."""
    if root == Path(root.anchor):
        raise ValueError("Choose a folder, not a whole drive.")
    system = [Path(v).resolve() for v in (os.environ.get(n) for n in (
        "SystemRoot", "ProgramFiles", "ProgramFiles(x86)", "ProgramData", "APPDATA", "LOCALAPPDATA")) if v]
    workspace = settings.workspace_dir.resolve()
    if root == workspace or workspace in root.parents:
        return
    if any(root == s or s in root.parents for s in system):
        raise ValueError("Files in system and program folders are never moved.")
    home = Path.home().resolve()
    if root in (home, home.parent, settings.project_root.resolve()):
        raise ValueError("Choose a folder inside it, such as Downloads.")
    for folder in (root, *root.parents):
        if folder in (home, Path(root.anchor)):
            break
        if any((folder / mark).exists() for mark in (".git", "package.json", "pyproject.toml", "requirements.txt")):
            raise ValueError("This is a code project folder. Moving its files would break the project.")


def check_may_organize(directory: str) -> None:
    _check_may_organize(Path(directory).resolve())


def _undo_file(run_id: str) -> Path:
    return settings.data_dir / "undo" / f"{run_id}.json"


def undo_organize(run_id: str) -> dict[str, Any]:
    """Puts the files of one organize run back. A file that was changed, moved or replaced since is left alone."""
    if not UNDO_NAME.fullmatch(run_id) or not _undo_file(run_id).is_file():
        raise KeyError("Nothing to undo for that run.")
    data = json.loads(_undo_file(run_id).read_text(encoding="utf-8"))
    restored, errors, left = 0, [], []
    for move in data["moves"]:
        src, dst = Path(move["from"]), Path(move["to"])
        try:
            if not dst.is_file():
                errors.append(f"{dst.name}: no longer in {dst.parent.name}")
            elif src.exists():
                errors.append(f"{src.name}: another file has that name now")
                left.append(move)
            else:
                shutil.move(str(dst), str(src))
                restored += 1
        except OSError as exc:
            errors.append(f"{dst.name}: {exc.strerror or exc}")
            left.append(move)
    for folder in data["created"]:
        try:
            Path(folder).rmdir()  # removes it only when empty
        except OSError:
            pass
    if left:
        _undo_file(run_id).write_text(json.dumps({**data, "moves": left}), encoding="utf-8")
    else:
        _undo_file(run_id).unlink()
    return {"restored": restored, "errors": errors, "can_retry": bool(left)}


def scan_and_organize_directory(
    target_dir: str | None = None,
    dry_run: bool = True,
) -> dict[str, Any]:
    """Scan a directory, run ML categorization, detect large/duplicate files, and optionally organize."""
    root = Path(target_dir).resolve() if target_dir else settings.workspace_dir.resolve()
    if not root.exists() or not root.is_dir():
        raise ValueError(f"Directory does not exist: {root}")
    if not dry_run:
        _check_may_organize(root)
    moves: list[dict[str, str]] = []
    created: list[str] = []

    items: list[dict[str, Any]] = []
    category_counts: dict[str, int] = {}
    errors: list[str] = []

    try:
        entries = list(root.iterdir())
    except PermissionError as exc:
        raise PermissionError(f"Permission denied accessing {root}") from exc

    for entry in entries:
        try:
            if not entry.is_file() or entry.is_symlink():
                continue
            stat = entry.stat()
            hidden = getattr(stat, "st_file_attributes", 0) & 0x6  # hidden or system, e.g. desktop.ini
            if hidden or entry.name.startswith(".") or entry.suffix.lower() in UNFINISHED:
                continue
            preview = ""
            if entry.suffix.lower() in {".md", ".txt", ".py", ".ts", ".json", ".csv", ".log"} and stat.st_size < 100_000:
                preview = entry.read_text(encoding="utf-8", errors="ignore")[:500]
            cat_info = rag_engine.categorize_file(entry, preview)
            cat = cat_info["category"]
            category_counts[cat] = category_counts.get(cat, 0) + 1

            moved_to = None
            if not dry_run:
                dest_dir = root / cat_info["suggested_folder"]
                if not dest_dir.exists():
                    dest_dir.mkdir(parents=True)
                    created.append(str(dest_dir))
                dest_path = dest_dir / entry.name
                if dest_path.exists():
                    dest_path = dest_dir / f"{entry.stem}_{uuid.uuid4().hex[:4]}{entry.suffix}"
                shutil.move(str(entry), str(dest_path))
                moved_to = str(dest_path)
                moves.append({"from": str(entry), "to": moved_to})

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
            errors.append(f"{entry.name}: {exc.strerror or exc}")

    undo_id = None
    if moves:
        undo_id = f"org-{uuid.uuid4().hex[:10]}"
        _undo_file(undo_id).parent.mkdir(parents=True, exist_ok=True)
        _undo_file(undo_id).write_text(json.dumps({"moves": moves, "created": created}), encoding="utf-8")

    return {
        "undo_id": undo_id,
        "moved": len(moves),
        "directory": str(root),
        "dry_run": dry_run,
        "total_files": len(items),
        "category_breakdown": category_counts,
        "files": items,
        "errors": errors,
    }
