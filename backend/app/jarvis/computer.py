"""JARVIS computer control (roadmap phase 5): open allow-listed apps, list and search your folders, organize Downloads.

Safety model (enforced here, not in the UI):
- Off unless JARVIS_ALLOW_COMPUTER_CONTROL=true, and even then only for requests from this same machine (loopback),
  so a hosted server never touches anyone's files.
- Apps: a fixed allow-list launched without a shell. No arbitrary commands.
- Files: only Downloads, Documents and Desktop. Paths are resolved and must stay inside the folder; symlinks and
  hidden files are skipped.
- Organize: Downloads only. A plan is previewed first and applied only on confirmation; files are moved into
  category sub-folders, never deleted or overwritten. Every applied plan writes an undo journal to disk, so
  "undo" works even after a restart.
"""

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

from ..config import DATA_DIR, settings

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
    local = (client_host or "") in LOOPBACK
    if not settings.jarvis_allow_computer_control:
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
def _free_name(target: Path, taken: set[str]) -> Path:
    stem, ext, n = target.stem, target.suffix, 1
    cand = target
    while cand.exists() or str(cand).lower() in taken:
        cand = target.with_name(f"{stem} ({n}){ext}")
        n += 1
    return cand


def plan_organize(user_id: str, key: str = "downloads") -> dict:
    if key != "downloads":
        raise ControlError("I only organize your Downloads folder.", 400)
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
    plan = _plans.get(plan_id)
    if plan is None or plan["user_id"] != user_id or plan["expires"] < time.time():
        raise ControlError("That preview has expired. Ask me to organize your downloads again.", 410)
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
