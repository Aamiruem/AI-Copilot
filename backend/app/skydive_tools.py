"""PC tools of the SkyDive page, from the user's standalone Skydive app: running programs, and a guarded PowerShell
console. This PC only (jarvis.computer.access) and admins only; the API checks both and audits every action.

A command runs at once only when every part of it is on the read-only list below. Known destructive commands are
refused. Everything else is staged: it runs once, exactly as shown, after the user confirms it within ten minutes.
"""
from __future__ import annotations

import os
import re
import subprocess
import threading
import time
import uuid

from .jarvis import computer, pcinfo
from .jarvis.computer import ControlError

STAGE_TTL = 600  # seconds a command waits for its confirmation
TIMEOUT = 30
MAX_OUTPUT = 12_000
PROCESS_CACHE = 5.0

READ_ONLY = (
    "get-process", "get-service", "get-date", "get-location", "get-childitem", "get-content", "get-volume",
    "get-ciminstance", "get-netipaddress", "get-nettcpconnection", "get-uptime", "systeminfo", "whoami", "dir", "ls",
    "pwd", "echo",
)
# safe only exactly as written: with other arguments these change settings
READ_ONLY_EXACT = {"hostname", "ipconfig", "ipconfig /all", "node -v", "npm -v", "python --version"}
PIPE = ("sort-object", "select-object", "select-string", "measure-object", "format-table", "format-list")
FILTER = re.compile(r"where-object \{\s*\$_\.\w+ -(eq|ne|gt|lt|ge|le|like) ('[\w .*-]*'|\d+)\s*\}")
PART = re.compile(r"""(?:[^|'"]|'[^']*'|"[^"]*")+""")  # one part of a pipeline; a | inside quotes does not split it
PLAIN = re.compile(r"[\w \-.,:\\/'\"*=%|]*")  # no ; & > < $ ( ) { } @ ` or line breaks: nothing chained or evaluated
REFUSED = re.compile(
    r"\bformat(-volume)?\s|\bclear-disk\b|\bdiskpart\b|\bbcdedit\b|\breg(\.exe)?\s+delete\b|\bshutdown\b"
    r"|\b(restart|stop)-computer\b|\brm\s+-rf\s+[/\\]|\bdel\s+(/\w\s+)+[a-z]:\\|\bvssadmin\b|\bcipher\s+/w"
    r"|(remove-item|\brm|\bri|\bdel|\brmdir|\brd)\b[^|;]*[a-z]:\\(windows|users|program files)?[\\*'\"]*(\s|$)")

_staged: dict[str, dict] = {}
_lock = threading.Lock()
_cache: dict = {"at": float("-inf"), "items": []}


# ---------------------------------------------------------------- commands
def _named(text: str, names: tuple[str, ...]) -> bool:
    return any(text == n or text.startswith(n + " ") for n in names)


def is_read_only(command: str) -> bool:
    text = command.strip().lower()
    parts = PART.findall(text)
    if not parts or "|".join(parts) != text or "--%" in text:  # an unclosed quote, an empty part, raw-argument mode
        return False
    first, *rest = [p.strip() for p in parts]
    if not PLAIN.fullmatch(first) or "\\\\" in first or "//" in first:
        return False  # a network path can send this PC's sign-in to another machine
    if first not in READ_ONLY_EXACT and not _named(first, READ_ONLY):
        return False
    return all(FILTER.fullmatch(p) or (PLAIN.fullmatch(p) and _named(p, PIPE)) for p in rest)


def classify(command: str) -> dict:
    if REFUSED.search(command.lower()):
        return {"level": "refused", "reason": "This can wipe data or shut the PC down, so SkyDive will not run it."}
    if is_read_only(command):
        return {"level": "safe", "reason": "Only reads information. Runs at once."}
    return {"level": "confirm", "reason": "Can change this PC, or is not on the read-only list. Runs after you confirm."}


def _execute(command: str) -> dict:
    # UTF-8 output, so names in Hindi and other scripts arrive intact
    script = "[Console]::OutputEncoding=[Text.Encoding]::UTF8;$ProgressPreference='SilentlyContinue'\n" + command
    started = time.perf_counter()
    try:
        p = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", script], capture_output=True,
                           text=True, encoding="utf-8", errors="replace", timeout=TIMEOUT, stdin=subprocess.DEVNULL,
                           cwd=os.path.expanduser("~"), creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        out, err, code = p.stdout, p.stderr, p.returncode
    except subprocess.TimeoutExpired:
        out, err, code = "", f"Stopped after {TIMEOUT} seconds.", -1
    except OSError as exc:
        raise ControlError(f"PowerShell could not start: {exc.strerror or type(exc).__name__}", 503) from exc
    return {"status": "ok" if code == 0 else "failed", "output": out.strip()[:MAX_OUTPUT],
            "error": err.strip()[:4000], "cut": len(out.strip()) > MAX_OUTPUT, "exit_code": code,
            "ms": round((time.perf_counter() - started) * 1000)}


def submit(user_id: str, command: str) -> dict:
    command = command.strip()
    risk = classify(command)
    if risk["level"] == "safe":
        return {"command": command, **risk, **_execute(command)}
    if risk["level"] == "refused":
        return {"command": command, **risk, "status": "refused"}
    now = time.time()
    with _lock:
        for key in [k for k, v in _staged.items() if v["expires"] < now]:
            del _staged[key]
        sid = uuid.uuid4().hex
        _staged[sid] = {"user_id": user_id, "command": command, "expires": now + STAGE_TTL}
    return {"command": command, **risk, "status": "waiting", "id": sid}


def confirm(user_id: str, sid: str) -> dict:
    with _lock:
        item = _staged.get(sid)
        if item is None or item["user_id"] != user_id or item["expires"] < time.time():
            raise ControlError("That command is no longer waiting. Submit it again.", 410)
        del _staged[sid]  # runs at most once
    return {"command": item["command"], "level": "confirm", **_execute(item["command"])}


# ---------------------------------------------------------------- programs
# Shells and script runners may be ended (a stuck script is a common reason for a slow PC); Autopilot's own may not.
SCRIPT_HOSTS = {"powershell.exe", "pwsh.exe", "cmd.exe", "python.exe", "pythonw.exe", "node.exe"}
PROTECTED = computer.PROTECTED - SCRIPT_HOSTS


def _own_pids() -> set[int]:
    """Autopilot itself: this process, the runners that started it, and everything those started."""
    import psutil

    own = {0, 4, os.getpid()}
    try:
        top = psutil.Process()
        for parent in top.parents():
            if parent.name().lower() not in SCRIPT_HOSTS:
                break
            top = parent
            own.add(parent.pid)
        own |= {c.pid for c in top.children(recursive=True)}
    except psutil.Error:
        pass
    return own


def _read_programs() -> list[dict]:
    import psutil

    own, cores, items = _own_pids(), psutil.cpu_count() or 1, []
    # not "status": reading it for every process takes about ten seconds on Windows
    for p in psutil.process_iter(["pid", "name", "cpu_percent", "memory_info", "create_time"]):
        name = p.info["name"] or ""
        if p.pid == 0 or not name:
            continue
        mem = p.info["memory_info"]
        items.append({"pid": p.pid, "name": name, "cpu": round((p.info["cpu_percent"] or 0) / cores, 1),
                      "memory_mb": round(mem.rss / 2**20) if mem else 0, "started": p.info["create_time"] or 0,
                      "own": p.pid in own, "can_end": p.pid not in own and name.lower() not in PROTECTED})
    return items


def _what_runs(pid: int) -> str:
    import psutil

    try:
        return " ".join(psutil.Process(pid).cmdline()[1:])[:300]
    except (psutil.Error, OSError):
        return ""


def programs(sort: str = "cpu", q: str = "", limit: int = 25) -> dict:
    with _lock:
        if time.monotonic() - _cache["at"] > PROCESS_CACHE:
            if _cache["at"] == float("-inf"):  # processor use is measured between two readings
                _read_programs()
                time.sleep(0.3)
            _cache.update(items=_read_programs(), at=time.monotonic())
        items = list(_cache["items"])
    needle = q.strip().lower()
    found = [i for i in items if needle in i["name"].lower() or needle == str(i["pid"])] if needle else items
    found.sort(key=lambda i: i["memory_mb" if sort == "memory" else "cpu"], reverse=True)
    # a script's name says more than "powershell.exe"
    top = [{**i, "detail": _what_runs(i["pid"]) if i["name"].lower() in SCRIPT_HOSTS else ""} for i in found[:limit]]
    return {"items": top, "total": len(items), "found": len(found)}


def end_program(pid: int, started: float) -> dict:
    """End one process. `started` must match, so a reused process id never ends a different program."""
    import psutil

    try:
        p = psutil.Process(pid)
        name = p.name()
        if abs(p.create_time() - started) > 0.01:
            raise ControlError("That program has already closed.", 404)
        if name.lower() in PROTECTED:
            raise ControlError(f"{name} is part of Windows or protected, so SkyDive will not end it.", 403)
        if pid in _own_pids():
            raise ControlError("That is Autopilot itself.", 403)
        p.terminate()
        p.wait(timeout=5)
    except psutil.NoSuchProcess as exc:
        raise ControlError("That program has already closed.", 404) from exc
    except psutil.AccessDenied as exc:
        raise ControlError("Windows does not allow Autopilot to end that program.", 403) from exc
    except psutil.TimeoutExpired as exc:
        raise ControlError("The program did not close within 5 seconds.", 409) from exc
    with _lock:
        _cache["items"] = [i for i in _cache["items"] if i["pid"] != pid]
    return {"pid": pid, "name": name}


def available() -> bool:
    return pcinfo.WIN
