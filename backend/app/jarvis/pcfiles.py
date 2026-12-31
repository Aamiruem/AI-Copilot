"""Files on this PC by voice: find, open, create, rename, move and copy, inside the person's own folders only.

Nothing is deleted or overwritten, programs and scripts are shown in their folder instead of being started, and every
change is written down so "undo" can take it back."""

from __future__ import annotations

import filecmp
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field

from ..config import DATA_DIR
from . import pcrules
from .computer import CATEGORIES, ControlError, _free_name, _inside, category, roots

JOURNAL = DATA_DIR / "jarvis_file_undo.json"
KEEP = 20
SECONDS, DEPTH = 4.0, 7
SKIP = {"node_modules", "__pycache__", "venv", "env", "site-packages", "dist", "build", "$recycle.bin", "appdata"}
RUNS = re.compile(
    r"\.(exe|bat|cmd|com|scr|pif|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|msi|msp|msix|appx|jar|reg|lnk|url|cpl|dll|py|pyw|sh|"
    r"inf|scf|gadget|application|appref-ms|library-ms|search-ms|settingcontent-ms)$",
    re.I,
)
BAD_NAME = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
RESERVED = {"CON", "PRN", "AUX", "NUL", *(f"{d}{n}" for d in ("COM", "LPT") for n in range(1, 10))}
KINDS = {
    "image": {"Images"},
    "video": {"Videos"},
    "audio": {"Audio"},
    "pdf": {"PDFs"},
    "document": {"Documents", "PDFs"},
    "spreadsheet": {"Spreadsheets"},
    "presentation": {"Presentations"},
    "archive": {"Archives"},
    "code": {"Code"},
    "installer": {"Installers"},
}
_lock = threading.Lock()


def places() -> dict[str, Path]:
    out = dict(roots())
    home = Path.home()
    for name in ("Pictures", "Videos", "Music"):
        for cand in (home / name, home / "OneDrive" / name):
            if cand.is_dir():
                out[name.lower()] = cand.resolve()
                break
    return out


def _place(key: str) -> Path:
    p = places().get(key)
    if p is None:
        raise ControlError(f"Your {key} folder was not found.", 404)
    return p


def _item(folder: str, path: str) -> tuple[Path, Path]:
    """The real file behind a folder name and a path in it; never anything outside that folder."""
    root = _place(folder)
    p = root / path
    if not path.strip() or not _inside(p, root) or p.resolve() == root:
        raise ControlError("That is outside your folders.", 403)
    if not p.exists():
        raise ControlError("That file is not there any more.", 404)
    return p, root


def _row(p: str, st: os.stat_result, root: Path, key: str, is_dir: bool) -> dict:
    return {
        "name": os.path.basename(p),
        "folder": key,
        "path": os.path.relpath(p, root),
        "dir": is_dir,
        "size": 0 if is_dir else st.st_size,
        "category": None if is_dir else category(p),
        "modified": datetime.fromtimestamp(st.st_mtime, UTC).isoformat(),
    }


def find(q: str = "", kind: str = "", folder: str = "", ext: str = "", limit: int = 40) -> dict:
    """Files whose name has every word of `q`, newest first. An empty `q` lists the newest of that kind."""
    pcrules.check("files")
    words = [w for w in re.split(r"[\s_]+", q.casefold()) if w]
    ext = f".{ext.casefold().lstrip('.')}" if ext else ""
    wanted = KINDS.get(kind)
    where = {folder: _place(folder)} if folder else places()
    end, seen, rows, cut = time.monotonic() + SECONDS, 0, [], False
    for key, root in where.items():
        stack = [(str(root), 0)]
        while stack:
            if time.monotonic() > end:
                cut = True
                break
            here, depth = stack.pop()
            try:
                entries = list(os.scandir(here))
            except OSError:
                continue
            for e in entries:
                low = e.name.casefold()
                if low.startswith((".", "~$")) or low == "desktop.ini":
                    continue
                try:
                    if e.is_symlink() or e.is_junction():
                        continue
                    is_dir = e.is_dir()
                    if is_dir and depth < DEPTH and low not in SKIP:
                        stack.append((e.path, depth + 1))
                    seen += 1
                    if is_dir and (kind not in ("", "folder") or ext):
                        continue
                    if not is_dir and (kind == "folder" or (ext and not low.endswith(ext)) or (wanted and category(low) not in wanted)):
                        continue
                    if not all(w in low for w in words) or (is_dir and not words and kind != "folder"):
                        continue
                    rows.append((e.stat().st_mtime, e.path, e.stat(), root, key, is_dir))
                except OSError:
                    continue
    rows.sort(key=lambda r: r[0], reverse=True)
    return {
        "results": [_row(p, st, root, key, d) for _, p, st, root, key, d in rows[:limit]],
        "found": len(rows),
        "looked_at": seen,
        "cut": cut,
    }


# ------------------------------------------------------------------ actions
class FileIn(BaseModel):
    act: Literal["open", "show", "folder", "rename", "move", "copy"]
    folder: str = Field(default="documents", max_length=20)
    path: str = Field(default="", max_length=400)
    name: str = Field(default="", max_length=120)  # the new name
    to: str = Field(default="", max_length=20)  # the folder to move or copy to


def _clean(name: str) -> str:
    name = " ".join(name.split()).rstrip(". ")
    if not name or BAD_NAME.search(name) or name.startswith(".") or Path(name).stem.upper() in RESERVED:
        raise ControlError("Windows does not allow that name. Use letters, numbers and spaces.")
    return name


def _journal() -> list[dict]:
    try:
        rows = json.loads(JOURNAL.read_text("utf-8"))
        return rows if isinstance(rows, list) else []
    except (OSError, ValueError):
        return []


def _note(act: str, new: Path, old: Path | None, say: str) -> None:
    with _lock:
        rows = [*_journal(), {"at": datetime.now(UTC).isoformat(), "act": act, "new": str(new), "old": str(old or ""), "say": say}]
        JOURNAL.parent.mkdir(parents=True, exist_ok=True)
        JOURNAL.write_text(json.dumps(rows[-KEEP:]), "utf-8")


def _explorer(p: Path) -> None:
    if sys.platform != "win32":
        raise ControlError("This works on Windows only.", 501)
    subprocess.Popen(f'explorer.exe /select,"{p}"' if p.is_file() else ["explorer.exe", str(p)])  # noqa: S603


def _start(p: Path) -> None:
    os.startfile(p)  # type: ignore[attr-defined]  # noqa: S606 - a document from the person's own folders, never a program


def act(req: FileIn) -> dict:
    pcrules.check("files")
    if req.act == "folder":
        root = _place(req.folder)
        new = root / _clean(req.name)
        if new.exists():
            raise ControlError(f"There is already a “{new.name}” in {root.name}.", 409)
        new.mkdir()
        say = f"Created the folder “{new.name}” in {root.name}."
        _note("folder", new, None, say)
        return {"say": say, "folder": req.folder, "path": new.name}
    p, root = _item(req.folder, req.path)
    if req.act == "show" or (req.act == "open" and p.is_file() and RUNS.search(p.name)):
        _explorer(p)
        return {
            "say": f"“{p.name}” is shown in its folder." + ("" if req.act == "show" else " I don't start programs or scripts from files.")
        }
    if req.act == "open":
        _start(p)
        return {"say": f"Opened {p.name}."}
    if req.act == "rename":
        name = _clean(req.name)
        if p.is_file() and Path(name).suffix.casefold() != p.suffix.casefold():
            name += p.suffix  # a changed ending would make the file unreadable for its program
        new = p.with_name(name)
        if new.exists() and new.name.casefold() != p.name.casefold():
            raise ControlError(f"There is already a “{name}” there.", 409)
        p.rename(new)
        say = f"Renamed “{p.name}” to “{new.name}”."
    else:
        dest = _place(req.to or "documents")
        if req.act == "move" and p.parent.resolve() == dest:
            raise ControlError(f"“{p.name}” is already in {dest.name}.", 409)
        if p.is_dir() and _inside(dest, p):
            raise ControlError("A folder can't go inside itself.", 409)
        new = _free_name(dest / p.name, set())
        if req.act == "move":
            shutil.move(str(p), str(new))
        elif p.is_dir():
            raise ControlError("I copy single files only. Open the folder to copy all of it.", 409)
        else:
            shutil.copy2(p, new)
        say = f"{'Moved' if req.act == 'move' else 'Copied'} “{p.name}” to {dest.name}" + (
            f" as “{new.name}”." if new.name != p.name else "."
        )
    _note(req.act, new, p, say)
    return {"say": say}


def preview(folder: str, path: str) -> dict:
    from . import pcdesk

    pcrules.check("files")
    p, _ = _item(folder, path)
    return {"image": pcdesk.thumb(str(p)) if p.is_file() else ""}


def undo() -> dict:
    """Take back the last change, when nothing was built on it since."""
    pcrules.check("files")
    with _lock:
        rows = _journal()
        if not rows:
            raise ControlError("There is no file change to undo.", 404)
        r = rows[-1]
        new, old = Path(r["new"]), Path(r["old"]) if r["old"] else None
        try:
            if not new.exists():
                raise ControlError(f"“{new.name}” is not there any more, so I can't undo that.", 409)
            if r["act"] == "folder":
                if any(new.iterdir()):
                    raise ControlError(f"“{new.name}” has files in it now, so I left it.", 409)
                new.rmdir()
            elif r["act"] == "copy":
                if not old.exists() or not filecmp.cmp(new, old, shallow=False):
                    raise ControlError("The copy was changed since, so I left it.", 409)
                new.unlink()
            elif old.exists() and old.name.casefold() != new.name.casefold():
                raise ControlError(f"There is a new “{old.name}” in the old place, so I left it.", 409)
            else:
                shutil.move(str(new), str(old))
        except OSError as exc:
            raise ControlError("Windows did not let me undo that. The file may be open.", 409) from exc
        finally:
            JOURNAL.write_text(json.dumps(rows[:-1]), "utf-8")
    return {"say": f"Undone: {r['say'][0].lower()}{r['say'][1:]}"}


def last_change() -> dict | None:
    rows = _journal()
    return {"at": rows[-1]["at"], "say": rows[-1]["say"]} if rows else None


__all__ = ["CATEGORIES", "FileIn", "KINDS", "act", "find", "last_change", "places", "undo"]
