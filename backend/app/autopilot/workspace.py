"""A project's folder: tree, safe read/write, ZIP export/import and checkpoints.

Project files live in the owner's workspace sandbox (<workspace>/users/<id>/projects/<folder>), so the existing
workspace tools can see them too. Checkpoints are ZIPs kept outside that sandbox, so agents cannot touch them.
"""
from __future__ import annotations

import io
import shutil
import zipfile
from pathlib import Path, PurePosixPath

from ..config import settings
from ..tools.files import user_root

# build output, dependencies and caches: never listed, exported or snapshotted
SKIP_DIRS = {".deps", "node_modules", ".git", "__pycache__", ".pytest_cache", ".home", ".tmp", "dist", ".venv",
             "venv", ".mypy_cache", ".ruff_cache", ".next", "build"}
MAX_FILES = 2000
MAX_READ = 400_000
MAX_WRITE = 1_000_000
MAX_IMPORT_BYTES = 50 * 1024 * 1024


class WorkspaceError(ValueError):
    pass


def root(user_id: str | None, folder: str) -> Path:
    r = (user_root(user_id) / "projects" / folder).resolve()
    r.mkdir(parents=True, exist_ok=True)
    return r


def _skipped(rel: PurePosixPath) -> bool:
    return any(part in SKIP_DIRS for part in rel.parts)


def resolve(base: Path, rel: str, *, for_write: bool = False) -> Path:
    rel = (rel or "").strip().replace("\\", "/")
    while rel.startswith("./"):
        rel = rel[2:]
    if not rel or rel == ".":
        raise WorkspaceError("A file path is required.")
    if rel.startswith("/") or (len(rel) > 1 and rel[1] == ":") or ".." in PurePosixPath(rel).parts:
        raise WorkspaceError("Use a path inside the project.")
    target = (base / rel).resolve()
    if not target.is_relative_to(base) or target == base:
        raise WorkspaceError("Use a path inside the project.")
    if for_write and _skipped(PurePosixPath(rel)):
        raise WorkspaceError("That folder holds build output or dependencies and is managed automatically.")
    return target


def tree(base: Path) -> list[dict]:
    out: list[dict] = []
    for p in sorted(base.rglob("*")):
        rel = PurePosixPath(p.relative_to(base).as_posix())
        if _skipped(rel) or not p.is_file():
            continue
        out.append({"path": rel.as_posix(), "size": p.stat().st_size})
        if len(out) >= MAX_FILES:
            break
    return out


def read(base: Path, rel: str) -> dict:
    p = resolve(base, rel)
    if not p.is_file():
        raise WorkspaceError(f"Not found: {rel}")
    data = p.read_bytes()
    if b"\x00" in data[:8000]:
        return {"path": rel, "binary": True, "size": len(data), "content": ""}
    truncated = len(data) > MAX_READ
    return {"path": rel, "binary": False, "size": len(data), "truncated": truncated,
            "content": data[:MAX_READ].decode("utf-8", errors="replace")}


def write(base: Path, rel: str, content: str) -> Path:
    if len(content.encode("utf-8")) > MAX_WRITE:
        raise WorkspaceError("File is too large (1 MB limit).")
    p = resolve(base, rel, for_write=True)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(content, encoding="utf-8", newline="\n")
    return p


def delete(base: Path, rel: str) -> None:
    p = resolve(base, rel, for_write=True)
    if p.is_dir():
        shutil.rmtree(p)
    elif p.exists():
        p.unlink()
    else:
        raise WorkspaceError(f"Not found: {rel}")


def text_files(base: Path, limit_bytes: int = 60_000) -> dict[str, str]:
    """Readable source files (for agents' context), smallest first, until limit_bytes."""
    out: dict[str, str] = {}
    total = 0
    for f in sorted(tree(base), key=lambda f: f["size"]):
        if total + f["size"] > limit_bytes:
            continue
        r = read(base, f["path"])
        if not r["binary"]:
            out[f["path"]] = r["content"]
            total += f["size"]
    return out


def zip_bytes(base: Path) -> tuple[bytes, int]:
    buf = io.BytesIO()
    n = 0
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for f in tree(base):
            z.write(base / f["path"], f["path"])
            n += 1
    return buf.getvalue(), n


def unzip_into(base: Path, data: bytes, *, clear: bool = False) -> int:
    """Extract a ZIP safely: no absolute paths or '..', size and count limits, dependency folders skipped,
    a single shared top folder (GitHub-style archives) stripped."""
    try:
        z = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as exc:
        raise WorkspaceError("That file is not a valid ZIP archive.") from exc
    infos = [i for i in z.infolist() if not i.is_dir()]
    if len(infos) > MAX_FILES * 5:
        raise WorkspaceError("The archive has too many files.")
    if sum(i.file_size for i in infos) > MAX_IMPORT_BYTES:
        raise WorkspaceError("The archive is too large once extracted (50 MB limit).")
    names = [PurePosixPath(i.filename.replace("\\", "/")) for i in infos]
    tops = {n.parts[0] for n in names if len(n.parts) > 1}
    strip = len(tops) == 1 and all(len(n.parts) > 1 for n in names)
    if clear:
        for child in base.iterdir():
            if child.name in SKIP_DIRS:
                continue
            shutil.rmtree(child) if child.is_dir() else child.unlink()
    count = 0
    for info, name in zip(infos, names, strict=True):
        rel = PurePosixPath(*name.parts[1:]) if strip else name
        if not rel.parts or _skipped(rel) or rel.is_absolute() or ".." in rel.parts:
            continue
        target = (base / rel.as_posix()).resolve()
        if not target.is_relative_to(base):
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(z.read(info))
        count += 1
        if count >= MAX_FILES:
            break
    return count


# ----------------------------------------------------------------- checkpoints
def checkpoint_path(project_id: str, checkpoint_id: str) -> Path:
    d = settings.workspace_path.parent / "autopilot-checkpoints" / project_id
    d.mkdir(parents=True, exist_ok=True)
    return d / f"{checkpoint_id}.zip"


def snapshot(base: Path, project_id: str, checkpoint_id: str) -> tuple[int, int]:
    data, n = zip_bytes(base)
    checkpoint_path(project_id, checkpoint_id).write_bytes(data)
    return n, len(data)


def restore(base: Path, project_id: str, checkpoint_id: str) -> int:
    p = checkpoint_path(project_id, checkpoint_id)
    if not p.exists():
        raise WorkspaceError("The checkpoint file is missing.")
    return unzip_into(base, p.read_bytes(), clear=True)


def drop_checkpoints(project_id: str) -> None:
    shutil.rmtree(settings.workspace_path.parent / "autopilot-checkpoints" / project_id, ignore_errors=True)
