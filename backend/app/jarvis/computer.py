"""JARVIS computer control (roadmap phase 5): open allow-listed apps, list and search your folders, organize Downloads
or the Desktop, and save a new file.

Safety model (enforced here, not in the UI):
- Off unless JARVIS_ALLOW_COMPUTER_CONTROL=true, and even then only for requests from this same machine (loopback),
  so a hosted server never touches anyone's files.
- Apps: a fixed allow-list launched without a shell. No arbitrary commands.
- Files: only Downloads, Documents and Desktop. Paths are resolved and must stay inside the folder; symlinks and
  hidden files are skipped.
- New files go to Documents/JARVIS, with a plain-text extension from a fixed list. Nothing is overwritten or run.
- Organize: Downloads and Desktop only. A plan is previewed first and applied only on confirmation; files are moved into
  category sub-folders, never deleted or overwritten. Every applied plan writes an undo journal to disk, so
  "undo" works even after a restart.
"""

import hashlib
import json
import os
import platform
import shutil
import subprocess
import sys
import time
import uuid
import webbrowser
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field

from ..config import DATA_DIR, settings
from . import pcinfo

LOOPBACK = {"127.0.0.1", "::1", "localhost"}
UNDO_DIR = DATA_DIR / "jarvis_undo"
PLAN_TTL = 600  # seconds a preview stays valid
MAX_SCAN = 4000  # files looked at per search
SEARCH_DEPTH = 4
PARTIAL = {".crdownload", ".part", ".partial", ".tmp", ".download", ".opdownload"}

CATEGORIES = {
    "Images": {".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp", ".svg", ".heic", ".tif", ".tiff", ".ico", ".avif"},
    "Videos": {".mp4", ".mkv", ".mov", ".avi", ".webm", ".wmv", ".flv", ".m4v"},
    "Audio": {".mp3", ".wav", ".flac", ".aac", ".ogg", ".m4a", ".wma", ".opus"},
    "PDFs": {".pdf"},
    "Documents": {".doc", ".docx", ".odt", ".rtf", ".txt", ".md", ".epub"},
    "Spreadsheets": {".xls", ".xlsx", ".ods", ".csv", ".tsv"},
    "Presentations": {".ppt", ".pptx", ".odp", ".key"},
    "Archives": {".zip", ".rar", ".7z", ".tar", ".gz", ".bz2", ".xz", ".tgz"},
    "Installers": {".exe", ".msi", ".msix", ".dmg", ".pkg", ".deb", ".rpm", ".appimage", ".apk"},
    "Code": {".py", ".js", ".ts", ".jsx", ".tsx", ".json", ".html", ".css", ".java", ".c", ".cpp", ".cs", ".go",
             ".rs", ".ipynb", ".sql", ".sh", ".ps1", ".yml", ".yaml", ".xml"},
}

APPS = {  # same ids as the desktop app's allow-list (desktop/main.cjs LAUNCH)
    "win32": {
        "calculator": ["calc.exe"], "notepad": ["notepad.exe"], "explorer": ["explorer.exe"],
        "paint": ["mspaint.exe"], "taskmgr": ["taskmgr.exe"], "settings": "ms-settings:",
        "browser": "https://www.google.com", "vscode": "vscode://",
        # pages of Windows Settings that PC Intelligence opens next to a finding
        "startupapps": "ms-settings:startupapps", "storage": "ms-settings:storagesense",
        "network": "ms-settings:network-status", "battery": "ms-settings:batterysaver",
        # ULTRON workspace modes: terminals and apps that register a URL protocol when installed
        "terminal": ["wt.exe"], "cmd": ["cmd.exe"], "steam": "steam://open/main", "discord": "discord://",
        "notion": "notion://", "obsidian": "obsidian://", "spotify": "spotify:",
    },
    "darwin": {
        "calculator": ["open", "-a", "Calculator"], "notepad": ["open", "-a", "TextEdit"],
        "explorer": ["open", "-a", "Finder"], "taskmgr": ["open", "-a", "Activity Monitor"],
        "settings": ["open", "-a", "System Settings"], "browser": "https://www.google.com", "vscode": "vscode://",
    },
    "linux": {
        "calculator": ["gnome-calculator"], "notepad": ["gedit"], "explorer": ["xdg-open", str(Path.home())],
        "taskmgr": ["gnome-system-monitor"], "settings": ["gnome-control-center"],
        "browser": "https://www.google.com", "vscode": "vscode://",
    },
}

_plans: dict[str, dict] = {}


class ControlError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


# ---------------------------------------------------------------- access
def access(client_host: str | None) -> dict:
    """Whether computer control may run for this request, and why not."""
    local = (client_host or "") in LOOPBACK and not pcinfo.hosted()
    if pcinfo.hosted():
        reason = "This is the online site, which cannot control your PC. Open Autopilot on your PC to use it."
    elif not settings.jarvis_allow_computer_control:
        reason = (
            "Computer control is off. To allow it on your own PC, set JARVIS_ALLOW_COMPUTER_CONTROL=true in "
            "backend/.env and restart the backend."
        )
    elif not local:
        reason = "Computer control only works when the backend runs on your own computer, not on a hosted server."
    else:
        reason = ""
    return {"enabled": not reason, "flag": settings.jarvis_allow_computer_control, "local": local, "reason": reason}


def require(client_host: str | None) -> None:
    a = access(client_host)
    if not a["enabled"]:
        raise ControlError(a["reason"], 403)


def _permit(rule: str) -> None:
    from . import pcrules

    pcrules.check(rule)


def roots() -> dict[str, Path]:
    """Downloads, Documents and Desktop (OneDrive-redirected folders on Windows are found too)."""
    home = Path.home()
    out = {}
    for key, name in (("downloads", "Downloads"), ("documents", "Documents"), ("desktop", "Desktop")):
        for cand in (home / name, home / "OneDrive" / name):
            if cand.is_dir():
                out[key] = cand.resolve()
                break
    return out


def _root(key: str) -> Path:
    r = roots().get(key)
    if r is None:
        raise ControlError(f"Your {key} folder was not found.", 404)
    return r


def _inside(path: Path, root: Path) -> bool:
    try:
        return path.resolve().is_relative_to(root)
    except OSError:
        return False


def category(name: str) -> str | None:
    ext = Path(name).suffix.lower()
    return next((c for c, exts in CATEGORIES.items() if ext in exts), None)


def _entry(p: Path, root: Path) -> dict:
    st = p.stat()
    return {
        "name": p.name,
        "path": str(p.relative_to(root)),
        "dir": p.is_dir(),
        "size": 0 if p.is_dir() else st.st_size,
        "modified": datetime.fromtimestamp(st.st_mtime, UTC).isoformat(),
        "category": None if p.is_dir() else category(p.name),
    }


def _visible(p: Path) -> bool:
    return not p.name.startswith((".", "~$")) and not p.is_symlink() and p.name.lower() != "desktop.ini"


# ---------------------------------------------------------------- apps
def launch(app_id: str) -> str:
    _permit("apps")
    plat = "win32" if sys.platform == "win32" else "darwin" if sys.platform == "darwin" else "linux"
    entry = APPS[plat].get(app_id)
    if entry is None:
        raise ControlError(f"“{app_id}” is not on the allow-list of apps JARVIS may open.", 400)
    if isinstance(entry, str):
        if entry.startswith("http"):
            webbrowser.open(entry)
        elif plat == "win32":
            os.startfile(entry)  # type: ignore[attr-defined]  # registered protocol (ms-settings:, vscode://)
        else:
            subprocess.Popen(["open" if plat == "darwin" else "xdg-open", entry], shell=False)  # noqa: S603
    else:
        try:
            subprocess.Popen(entry, shell=False, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)  # noqa: S603
        except FileNotFoundError as exc:
            raise ControlError(f"{app_id} is not installed on this computer.", 404) from exc
    return app_id


SAVE_TYPES = {".py", ".js", ".ts", ".jsx", ".tsx", ".html", ".css", ".json", ".md", ".txt", ".csv", ".sql", ".java", ".c",
              ".cpp", ".cs", ".go", ".rs", ".xml", ".yaml", ".yml"}


class SaveIn(BaseModel):
    name: str = Field(min_length=3, max_length=90)
    text: str = Field(min_length=1, max_length=200_000)


def _show_file(path: Path) -> str:
    """Open it in an editor, never with its own program: that would run a script."""
    code = shutil.which("code")
    exe = Path(code).parent.parent / "Code.exe" if code else None
    editor, name = (str(exe), "VS Code") if exe and exe.is_file() else ("notepad.exe", "Notepad")
    if sys.platform != "win32":
        return ""
    subprocess.Popen([editor, str(path)], shell=False, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)  # noqa: S603
    return name


def save_new(name: str, text: str) -> dict:
    """Write a new file into Documents/JARVIS and show it in an editor. The code in it is not run."""
    _permit("files")
    stem, ext = Path(name).stem, Path(name).suffix.lower()
    stem = "".join(c if c.isalnum() or c in "-_" else "_" for c in stem).strip("_")[:60]
    if ext not in SAVE_TYPES or not stem:
        raise ControlError("I can't save that kind of file.")
    if stem.upper() in {"CON", "PRN", "AUX", "NUL", *(f"{d}{n}" for d in ("COM", "LPT") for n in range(1, 10))}:
        stem += "_file"
    folder = _root("documents") / "JARVIS"
    folder.mkdir(exist_ok=True)
    for n in range(1, 200):
        path = folder / f"{stem}{'' if n == 1 else f'_{n}'}{ext}"
        try:
            with path.open("x", encoding="utf-8", newline="\n") as f:
                f.write(text)
            break
        except FileExistsError:
            continue
    else:
        raise ControlError("There are too many files with that name.", 409)
    return {"name": path.name, "path": str(path), "editor": _show_file(path)}


# ---------------------------------------------------------------- files (read)
def list_folder(key: str, limit: int = 60) -> dict:
    root = _root(key)
    items = [p for p in root.iterdir() if _visible(p)]
    items.sort(key=lambda p: p.stat().st_mtime, reverse=True)
    files = [p for p in items if p.is_file()]
    return {
        "folder": key,
        "path": str(root),
        "total": len(items),
        "files": len(files),
        "dirs": len(items) - len(files),
        "bytes": sum(p.stat().st_size for p in files),
        "items": [_entry(p, root) for p in items[:limit]],
    }


def search(query: str, keys: list[str] | None = None, limit: int = 40) -> dict:
    q = query.strip().lower()
    if len(q) < 2:
        raise ControlError("Search for at least 2 characters.")
    found, scanned = [], 0
    for key, root in roots().items():
        if keys and key not in keys:
            continue
        stack = [(root, 0)]
        while stack and scanned < MAX_SCAN and len(found) < limit:
            folder, depth = stack.pop()
            try:
                children = list(folder.iterdir())
            except OSError:
                continue
            for p in children:
                if not _visible(p):
                    continue
                scanned += 1
                if q in p.name.lower():
                    found.append({**_entry(p, root), "folder": key})
                if p.is_dir() and depth < SEARCH_DEPTH:
                    stack.append((p, depth + 1))
    found.sort(key=lambda e: e["modified"], reverse=True)
    return {"query": query, "results": found[:limit], "scanned": scanned, "truncated": scanned >= MAX_SCAN}


# ---------------------------------------------------------------- organize (write, with confirmation + undo)
# reading only: Pictures is included here, but JARVIS never moves anything in it
ReadFolder = Literal["downloads", "documents", "desktop", "pictures"]
WALK_FILES, WALK_DEPTH, WALK_SECONDS = 20000, 8, 8.0
HASH_SECONDS = 15.0
_ONLINE_ONLY = 0x1000 | 0x40000 | 0x400000  # offline / recall-on-open: reading a cloud-only file would download it


def _read_root(key: str) -> Path:
    if key != "pictures":
        return _root(key)
    for cand in (Path.home() / "Pictures", Path.home() / "OneDrive" / "Pictures"):
        if cand.is_dir():
            return cand.resolve()
    raise ControlError("Your pictures folder was not found.", 404)


def _walk(root: Path) -> tuple[list[tuple[Path, os.stat_result]], bool]:
    """Files under `root` with their stat, and whether the scan stopped early (very big folders)."""
    found, stack, stop = [], [(root, 0)], time.monotonic() + WALK_SECONDS
    while stack:
        folder, depth = stack.pop()
        try:
            children = list(folder.iterdir())
        except OSError:
            continue
        for p in children:
            if len(found) >= WALK_FILES or time.monotonic() > stop:
                return found, True
            try:
                if not _visible(p) or p.is_junction():
                    continue
                if p.is_dir():
                    if depth < WALK_DEPTH:
                        stack.append((p, depth + 1))
                else:
                    found.append((p, p.stat()))
            except OSError:
                continue
    return found, False


def largest(key: str, limit: int = 12) -> dict:
    root = _read_root(key)
    files, cut = _walk(root)
    files.sort(key=lambda x: x[1].st_size, reverse=True)
    return {"folder": key, "scanned": len(files), "truncated": cut, "bytes": sum(s.st_size for _, s in files),
            "items": [{"path": str(p.relative_to(root)), "size": s.st_size} for p, s in files[:limit]]}


def _digest(path: Path, head: bool, stop: float) -> str | None:
    h = hashlib.blake2b(digest_size=20)
    with path.open("rb") as f:
        while chunk := f.read(65536 if head else 1 << 20):
            h.update(chunk)
            if head:
                break
            if time.monotonic() > stop:
                return None
    return h.hexdigest()


def duplicates(key: str, limit: int = 12) -> dict:
    """Files with identical contents, compared by size, then the first 64 KB, then everything. Never deletes."""
    root = _read_root(key)
    files, cut = _walk(root)
    stop = time.monotonic() + HASH_SECONDS
    by_size: dict[int, list[Path]] = {}
    for p, s in files:
        if s.st_size and not getattr(s, "st_file_attributes", 0) & _ONLINE_ONLY:
            by_size.setdefault(s.st_size, []).append(p)
    groups = []
    for size, same in sorted(((k, v) for k, v in by_size.items() if len(v) > 1), key=lambda x: -x[0] * (len(x[1]) - 1)):
        sets: dict = {None: same}
        for head in (True, False):
            nxt: dict = {}
            for prefix, members in sets.items():
                for p in members if len(members) > 1 else ():
                    if time.monotonic() > stop:
                        cut = True
                        break
                    try:
                        d = _digest(p, head, stop)
                    except OSError:  # open in another program, or it just went away
                        continue
                    if d is None:
                        cut = True
                        continue
                    nxt.setdefault((prefix, d), []).append(p)
            sets = nxt
            if size <= 65536:  # the first read was already the whole file
                break
        groups += [{"size": size, "files": sorted(str(p.relative_to(root)) for p in g)} for g in sets.values() if len(g) > 1]
    return {"folder": key, "scanned": len(files), "truncated": cut, "groups": len(groups),
            "wasted": sum(g["size"] * (len(g["files"]) - 1) for g in groups), "items": groups[:limit]}


def undo_history(user_id: str, limit: int = 5) -> dict:
    """Tidy-ups that can still be put back, newest first."""
    out = []
    for f in UNDO_DIR.glob("*.json") if UNDO_DIR.is_dir() else ():
        try:
            data = json.loads(f.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if data.get("user_id") == user_id and data.get("moves"):
            out.append({"id": f.stem, "moved": len(data["moves"]), "at": data.get("at", "")})
    return {"items": sorted(out, key=lambda x: x["at"], reverse=True)[:limit]}


def _free_name(target: Path, taken: set[str]) -> Path:
    stem, ext, n = target.stem, target.suffix, 1
    cand = target
    while cand.exists() or str(cand).lower() in taken:
        cand = target.with_name(f"{stem} ({n}){ext}")
        n += 1
    return cand


def plan_organize(user_id: str, key: str = "downloads") -> dict:
    if key not in ("downloads", "desktop"):
        raise ControlError("I only organize your Downloads and Desktop folders.", 400)
    root = _root(key)
    now = time.time()
    for pid in [k for k, v in _plans.items() if v["expires"] < now]:
        _plans.pop(pid, None)
    moves, taken, skipped = [], set(), 0
    for p in sorted(root.iterdir(), key=lambda x: x.name.lower()):
        if not p.is_file() or not _visible(p) or p.suffix.lower() in PARTIAL:
            continue
        cat = category(p.name)
        if cat is None:
            skipped += 1
            continue
        dst = _free_name(root / cat / p.name, taken)
        taken.add(str(dst).lower())
        moves.append({"src": p.name, "dst": str(dst.relative_to(root)), "category": cat, "size": p.stat().st_size})
    pid = uuid.uuid4().hex[:12]
    _plans[pid] = {"user_id": user_id, "root": str(root), "moves": moves, "expires": now + PLAN_TTL}
    groups: dict[str, int] = {}
    for m in moves:
        groups[m["category"]] = groups.get(m["category"], 0) + 1
    return {"id": pid, "folder": key, "path": str(root), "count": len(moves), "groups": groups,
            "left_alone": skipped, "sample": moves[:12], "expires_in": PLAN_TTL}


def apply_organize(user_id: str, plan_id: str) -> dict:
    _permit("files")
    plan = _plans.get(plan_id)
    if plan is None or plan["user_id"] != user_id or plan["expires"] < time.time():
        raise ControlError("That preview has expired. Ask me to organize the folder again.", 410)
    del _plans[plan_id]  # a preview is applied at most once
    root = Path(plan["root"])
    done, failed, created = [], [], set()
    for m in plan["moves"]:
        src, dst = root / m["src"], root / m["dst"]
        if not (_inside(src, root) and _inside(dst, root)):
            failed.append({**m, "error": "outside the folder"})
            continue
        if not src.is_file() or src.is_symlink():
            failed.append({**m, "error": "no longer there"})
            continue
        if dst.exists():
            failed.append({**m, "error": "a file with that name already exists"})
            continue
        try:
            if not dst.parent.exists():
                dst.parent.mkdir()
                created.add(dst.parent.name)
            shutil.move(str(src), str(dst))
            done.append(m)
        except OSError as exc:  # e.g. the file is open in another program
            failed.append({**m, "error": exc.strerror or type(exc).__name__})
    UNDO_DIR.mkdir(parents=True, exist_ok=True)
    (UNDO_DIR / f"{plan_id}.json").write_text(
        json.dumps({"user_id": user_id, "root": str(root), "moves": done, "created": sorted(created),
                    "at": datetime.now(UTC).isoformat()}),
        encoding="utf-8",
    )
    return {"id": plan_id, "moved": len(done), "failed": failed, "host": platform.node()}


def undo_organize(user_id: str, plan_id: str) -> dict:
    _permit("files")
    if not plan_id.isalnum():
        raise ControlError("Unknown organize run.", 404)
    journal = UNDO_DIR / f"{plan_id}.json"
    if not journal.is_file():
        raise ControlError("Nothing to undo for that run.", 404)
    data = json.loads(journal.read_text(encoding="utf-8"))
    if data["user_id"] != user_id:
        raise ControlError("Nothing to undo for that run.", 404)
    root = Path(data["root"])
    restored, failed = 0, []
    for m in data["moves"]:
        src, dst = root / m["src"], root / m["dst"]
        if not (_inside(src, root) and _inside(dst, root)) or not dst.is_file() or src.exists():
            failed.append(m["src"])
            continue
        try:
            shutil.move(str(dst), str(src))
            restored += 1
        except OSError:
            failed.append(m["src"])
    for name in data.get("created", []):  # only folders this run created, and only if they are empty again
        d = root / name
        try:
            if d != root and _inside(d, root) and d.is_dir() and not any(d.iterdir()):
                d.rmdir()
        except OSError:
            pass
    journal.unlink(missing_ok=True)
    return {"id": plan_id, "restored": restored, "failed": failed}


# ---------------------------------------------------------------- diagnosis (read-only)
# Never offered or closed: Windows itself, security, the shell, terminals and editors (they may run Autopilot or hold
# unsaved work in a way a close would lose), and Autopilot's own runtime.
PROTECTED = {
    "system", "registry", "smss.exe", "csrss.exe", "wininit.exe", "winlogon.exe", "services.exe", "lsass.exe",
    "svchost.exe", "dwm.exe", "explorer.exe", "fontdrvhost.exe", "sihost.exe", "taskhostw.exe", "runtimebroker.exe",
    "memory compression", "msmpeng.exe", "nissrv.exe", "securityhealthservice.exe", "searchhost.exe",
    "searchindexer.exe", "startmenuexperiencehost.exe", "shellexperiencehost.exe", "textinputhost.exe",
    "applicationframehost.exe", "lockapp.exe", "ctfmon.exe", "audiodg.exe", "spoolsv.exe", "conhost.exe",
    "openconsole.exe", "windowsterminal.exe", "cmd.exe", "powershell.exe", "pwsh.exe", "taskmgr.exe",
    "python.exe", "pythonw.exe", "node.exe", "code.exe", "claude.exe", "systemsettings.exe",
}
CLOSE_WAIT = 6.0


def _windows_by_pid() -> dict[int, list[int]]:
    """Visible, titled top-level windows (what a person sees on the taskbar), keyed by process id. Windows only."""
    if not pcinfo.WIN:
        return {}
    import ctypes
    from ctypes import wintypes

    user32 = ctypes.windll.user32
    found: dict[int, list[int]] = {}

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def visit(hwnd, _lparam):
        if user32.IsWindowVisible(hwnd) and user32.GetWindowTextLengthW(hwnd) > 0 and not user32.GetWindow(hwnd, 4):
            ex_style = user32.GetWindowLongW(hwnd, -20)  # GWL_EXSTYLE
            if not ex_style & 0x80:  # WS_EX_TOOLWINDOW: floating palettes, not apps
                pid = wintypes.DWORD()
                user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
                found.setdefault(pid.value, []).append(hwnd)
        return True

    user32.EnumWindows(visit, 0)
    return found


def _closable_name(name: str) -> bool:
    n = name.lower()
    return bool(n) and n not in PROTECTED and n.endswith(".exe") and len(n) <= 80


def close_program(name: str) -> dict:
    """Close every window of one program the way its X button does (WM_CLOSE). The program can still ask to save
    work; nothing is force-killed. Only programs with open windows that are not on PROTECTED."""
    _permit("apps")
    import psutil

    if not pcinfo.WIN:
        raise ControlError("Closing programs is only available on Windows.", 501)
    if not _closable_name(name):
        raise ControlError(f"Autopilot does not close {name}: it is part of Windows or Autopilot.", 403)
    target = name.lower()
    procs = [p for p in psutil.process_iter(["name", "memory_info"]) if (p.info.get("name") or "").lower() == target]
    pids = {p.pid for p in procs}
    windows = [h for pid, hs in _windows_by_pid().items() if pid in pids for h in hs]
    if not windows:
        raise ControlError(f"{name} has no open window to close.", 409)
    before = sum(p.info["memory_info"].rss for p in procs if p.info.get("memory_info"))
    import ctypes

    for hwnd in windows:
        ctypes.windll.user32.PostMessageW(hwnd, 0x0010, 0, 0)  # WM_CLOSE
    deadline = time.monotonic() + CLOSE_WAIT
    left = windows
    while time.monotonic() < deadline:
        time.sleep(0.4)
        alive = {p.pid for p in psutil.process_iter(["name"]) if (p.info.get("name") or "").lower() == target}
        left = [h for pid, hs in _windows_by_pid().items() if pid in alive for h in hs]
        if not left:
            break
    after = 0
    running = 0
    for p in psutil.process_iter(["name", "memory_info"]):
        if (p.info.get("name") or "").lower() == target:
            running += 1
            after += p.info["memory_info"].rss if p.info.get("memory_info") else 0
    freed = max(0, round((before - after) / 2**20))
    if left:
        text = (f"{name} is still open: it may be asking you something, such as saving your work. "
                "Check its window.")
    else:
        text = f"Closed {name}" + (f", freeing about {freed} MB of memory." if freed else ".")
    return {"name": name, "closed": not left, "windows": len(windows), "still_open": len(left), "freed_mb": freed,
            "running": running, "text": text}


def _pct(n: float) -> int:
    return int(round(n))


def diagnose() -> dict:
    """Why is the PC slow? Real measurements plus plain-language findings. Read-only: nothing is closed or changed."""
    import socket

    import psutil

    procs = list(psutil.process_iter(["pid", "name", "memory_info"]))
    for p in procs:  # first cpu_percent call primes the counter
        try:
            p.cpu_percent(None)
        except (psutil.Error, OSError):
            pass
    time.sleep(0.6)
    cores = psutil.cpu_count() or 1
    rows = []
    for p in procs:
        try:
            cpu = p.cpu_percent(None) / cores
            mem = (p.info.get("memory_info").rss if p.info.get("memory_info") else 0)
        except (psutil.Error, OSError):
            continue
        name = p.info.get("name") or ""
        if not name or name.lower() in ("system idle process", "idle"):
            continue
        rows.append({"name": name, "pid": p.pid, "cpu": round(cpu, 1), "mem_mb": round(mem / 2**20)})
    # group by program name (Chrome, Edge … run many processes)
    grouped: dict[str, dict] = {}
    for r in rows:
        g = grouped.setdefault(r["name"], {"name": r["name"], "cpu": 0.0, "mem_mb": 0, "count": 0})
        g["cpu"] = round(g["cpu"] + r["cpu"], 1)
        g["mem_mb"] += r["mem_mb"]
        g["count"] += 1
    top_cpu = sorted(grouped.values(), key=lambda g: g["cpu"], reverse=True)[:6]
    top_mem = sorted(grouped.values(), key=lambda g: g["mem_mb"], reverse=True)[:6]
    # programs a person could close to free the PC: they have a window and are not Windows or Autopilot
    windowed = _windows_by_pid()
    names_with_windows = {r["name"] for r in rows if r["pid"] in windowed}
    closable = sorted((dict(g) for g in grouped.values() if g["name"] in names_with_windows and _closable_name(g["name"])),
                      key=lambda g: g["mem_mb"] + g["cpu"] * 40, reverse=True)[:4]
    vm = psutil.virtual_memory()
    cpu_total = psutil.cpu_percent(interval=0.3)
    disks = []
    for part in psutil.disk_partitions(all=False):
        try:
            u = psutil.disk_usage(part.mountpoint)
        except (PermissionError, OSError):
            continue
        disks.append({"mount": part.mountpoint, "percent": _pct(u.percent), "free_gb": round(u.free / 2**30, 1)})
    try:
        socket.create_connection(("1.1.1.1", 443), timeout=3).close()
        online = True
    except OSError:
        online = False
    uptime_h = (time.time() - psutil.boot_time()) / 3600

    findings: list[dict] = []
    if vm.percent >= 85:
        hog = top_mem[0]["name"] if top_mem else "an app"
        findings.append({"level": "high", "text": f"Memory is {_pct(vm.percent)}% full — {hog} uses the most "
                         f"({top_mem[0]['mem_mb'] if top_mem else 0} MB). Close apps or browser tabs you are not using."})
    if cpu_total >= 80:
        hog = top_cpu[0]["name"] if top_cpu else "a program"
        findings.append({"level": "high", "text": f"The processor is {_pct(cpu_total)}% busy, mostly {hog}. "
                         "If you don't need it right now, close it from Task Manager."})
    for d in disks:
        if d["percent"] >= 90:
            findings.append({"level": "medium", "text": f"Drive {d['mount']} is {d['percent']}% full "
                             f"({d['free_gb']} GB free). Windows slows down when the system drive is nearly full: "
                             "run Disk Cleanup or Storage Sense."})
    if uptime_h > 72:
        findings.append({"level": "low", "text": f"The PC has been running for {int(uptime_h // 24)} days without a "
                         "restart. A restart clears memory leaks and finishes pending updates."})
    if not online:
        findings.append({"level": "medium", "text": "No internet connection right now (couldn't reach 1.1.1.1). "
                         "Check Wi-Fi, or run Settings > Network > Network troubleshooter."})
    if not findings:
        findings.append({"level": "ok", "text": "Nothing looks overloaded right now: CPU, memory and disks are in a "
                         "healthy range. If it still feels slow, check startup apps in Task Manager > Startup."})
    return {
        "cpu": _pct(cpu_total), "cores": cores, "mem": {"percent": _pct(vm.percent), "total_gb": round(vm.total / 2**30, 1)},
        "disks": disks, "online": online, "uptime_h": round(uptime_h, 1), "processes": len(rows),
        "top_cpu": top_cpu, "top_mem": top_mem, "closable": closable, "findings": findings,
    }
