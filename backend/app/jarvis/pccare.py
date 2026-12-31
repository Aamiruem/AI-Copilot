"""PC care: which apps you used today, and clearing old temporary files.

App usage is off until you switch it on. It keeps the name of the program in front and the seconds it was there, never
window titles, in a file on this PC. Temporary files: only Windows' own temp folder of this user, only files nobody has
touched for a week, only after a yes."""

from __future__ import annotations

import json
import os
import tempfile
import threading
import time
from datetime import date, timedelta
from pathlib import Path

from ..config import DATA_DIR
from . import hands, pcrules
from .computer import ControlError

FILE = DATA_DIR / "jarvis_app_usage.json"
EVERY, IDLE, KEEP = 5, 120, 30  # seconds, seconds, days
OLD = 7 * 86400
NAMES = {"msedge": "Microsoft Edge", "chrome": "Google Chrome", "code": "VS Code", "code - insiders": "VS Code Insiders",
         "explorer": "File Explorer", "winword": "Word", "excel": "Excel", "powerpnt": "PowerPoint", "olk": "Outlook",
         "ms-teams": "Microsoft Teams", "windowsterminal": "Windows Terminal", "applicationframehost": "Windows app",
         "ssms": "SQL Server Management Studio", "whatsapp.root": "WhatsApp"}
_lock = threading.Lock()
_thread: threading.Thread | None = None


def _read() -> dict:
    try:
        d = json.loads(FILE.read_text("utf-8"))
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def _write(d: dict) -> None:
    FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp = FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(d), "utf-8")
    tmp.replace(FILE)


def _idle() -> float:
    import ctypes

    class Info(ctypes.Structure):
        _fields_ = [("size", ctypes.c_uint), ("time", ctypes.c_uint)]

    i = Info(ctypes.sizeof(Info), 0)
    hands.user32.GetLastInputInfo(ctypes.byref(i))
    return ((ctypes.windll.kernel32.GetTickCount() - i.time) & 0xFFFFFFFF) / 1000


def add(counts: dict[str, int], today: str = "") -> None:
    """Add seconds to today's apps, and forget days older than a month."""
    today = today or date.today().isoformat()
    first = (date.fromisoformat(today) - timedelta(days=KEEP)).isoformat()
    with _lock:
        d = _read()
        days = {k: v for k, v in d.get("days", {}).items() if k >= first}
        day = days.setdefault(today, {})
        for app, s in counts.items():
            day[app] = day.get(app, 0) + s
        _write({**d, "days": days})


def _run() -> None:
    counts: dict[str, int] = {}
    n = 0
    while _read().get("on"):
        time.sleep(EVERY)
        try:
            hwnd = hands._front()
            if hwnd and _idle() < IDLE:
                app = hands._program(hwnd).removesuffix(".exe")
                if app and app != "lockapp":
                    counts[app] = counts.get(app, 0) + EVERY
        except OSError:
            continue
        n += 1
        if n % 12 == 0 and counts:
            add(counts)
            counts = {}
    if counts:
        add(counts)


def start() -> None:
    """Go on counting after a restart, when it was switched on."""
    global _thread
    if hands.WIN and _read().get("on") and not (_thread and _thread.is_alive()):
        _thread = threading.Thread(target=_run, name="app-usage", daemon=True)
        _thread.start()


def usage() -> dict:
    d = _read()
    day = d.get("days", {}).get(date.today().isoformat(), {})
    rows = sorted(day.items(), key=lambda x: -x[1])[:12]
    return {"on": bool(d.get("on")), "apps": [{"name": NAMES.get(k, k[:1].upper() + k[1:]), "seconds": s} for k, s in rows],
            "total": sum(day.values())}


def switch(on: bool) -> dict:
    if not hands.WIN:
        raise ControlError("Counting app use works on Windows only.", 501)
    with _lock:
        _write({**_read(), "on": on})
    start()
    return usage()


# ------------------------------------------------------------------ temporary files
def _temp() -> Path:
    return Path(tempfile.gettempdir()).resolve()


def _old_files():
    limit = time.time() - OLD
    root = _temp()
    for folder, dirs, files in os.walk(root):  # does not go through links or junctions
        if Path(folder) == root:
            dirs[:] = [x for x in dirs if not x.startswith(".")]
        for name in files:
            p = Path(folder) / name
            try:
                st = p.lstat()
            except OSError:
                continue
            if not p.is_symlink() and max(st.st_mtime, st.st_ctime, st.st_atime) < limit:
                yield p, st.st_size


def temp() -> dict:
    sizes = [s for _, s in _old_files()]
    return {"files": len(sizes), "bytes": sum(sizes)}


def _mb(n: int) -> str:
    return f"{n / 2**30:.1f} GB" if n >= 2**30 else f"{n / 2**20:.0f} MB"


def clean(sure: bool) -> dict:
    pcrules.check("cleanup")
    if not sure:
        t = temp()
        if not t["files"]:
            return {"done": True, "say": "There are no old temporary files to clear."}
        return {"done": False, "ask": f"Delete {t['files']:,} temporary files that nobody used for a week ({_mb(t['bytes'])}). "
                                      "This can't be undone"}
    gone = freed = 0
    for p, size in list(_old_files()):
        try:
            p.unlink()
        except OSError:  # in use, or not ours
            continue
        gone, freed = gone + 1, freed + size
    return {"done": True, "say": f"Deleted {gone:,} old temporary files and freed {_mb(freed)}. Files in use were left."}
