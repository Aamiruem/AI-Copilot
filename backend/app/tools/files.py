"""Sandboxed workspace file tools. Agents can only touch files inside WORKSPACE_DIR."""
from pathlib import Path

from ..config import settings
from ..security.policy import DESTRUCTIVE, WRITE
from .base import ToolError, register, schema

MAX_READ_BYTES = 200_000
MAX_WRITE_BYTES = 1_000_000
HIDDEN = {".runs"}


def user_root(user_id: str | None) -> Path:
    """Each user gets a private sandbox: <WORKSPACE_DIR>/users/<user_id>."""
    root = settings.workspace_path / "users" / (user_id or "shared")
    root.mkdir(parents=True, exist_ok=True)
    return root.resolve()


def safe_path(relative: str, ctx=None, *, must_exist: bool = False) -> Path:
    """Resolve a user/agent supplied path and guarantee it stays inside that user's workspace."""
    root = user_root(getattr(ctx, "user_id", None))
    rel = (relative or ".").strip().replace("\\", "/")
    if rel.startswith("/") or (len(rel) > 1 and rel[1] == ":"):
        raise ToolError("Use a path relative to the workspace, not an absolute path.")
    target = (root / rel).resolve()
    if target != root and not target.is_relative_to(root):
        raise ToolError("Access denied: path is outside the workspace sandbox.")
    if any(part in HIDDEN for part in target.relative_to(root).parts):
        raise ToolError("Access denied: internal directory.")
    if must_exist and not target.exists():
        raise ToolError(f"Not found: {rel}")
    return target


def rel(path: Path, ctx=None) -> str:
    return path.relative_to(user_root(getattr(ctx, "user_id", None))).as_posix() or "."


@register("list_files", "List files and folders in the copilot workspace (sandboxed).",
          schema({"path": {"type": "string", "description": "Folder relative to workspace root, default '.'"}}),
          category="files")
def list_files(ctx, path: str = ".") -> str:
    folder = safe_path(path, ctx, must_exist=True)
    if not folder.is_dir():
        raise ToolError(f"{path} is not a folder.")
    entries = []
    for item in sorted(folder.iterdir(), key=lambda p: (p.is_file(), p.name.lower())):
        if item.name in HIDDEN:
            continue
        size = "" if item.is_dir() else f"  ({item.stat().st_size} bytes)"
        entries.append(f"{'[dir] ' if item.is_dir() else ''}{rel(item, ctx)}{size}")
    return "\n".join(entries) or "(empty folder)"


@register("read_file", "Read a UTF-8 text file from the workspace.",
          schema({"path": {"type": "string"}}, ["path"]), category="files")
def read_file(ctx, path: str) -> str:
    file = safe_path(path, ctx, must_exist=True)
    if not file.is_file():
        raise ToolError(f"{path} is not a file.")
    if file.stat().st_size > MAX_READ_BYTES:
        raise ToolError(f"File larger than {MAX_READ_BYTES} bytes.")
    return file.read_text(encoding="utf-8", errors="replace")


@register("write_file", "Create or overwrite a text file in the workspace.",
          schema({"path": {"type": "string"}, "content": {"type": "string"}}, ["path", "content"]),
          risk=WRITE, category="files")
def write_file(ctx, path: str, content: str) -> str:
    file = safe_path(path, ctx)
    data = content.encode("utf-8")
    if len(data) > MAX_WRITE_BYTES:
        raise ToolError("Content too large.")
    file.parent.mkdir(parents=True, exist_ok=True)
    existed = file.exists()
    file.write_bytes(data)
    return f"{'Overwrote' if existed else 'Created'} {rel(file, ctx)} ({len(data)} bytes)."


@register("delete_file", "Delete a file from the workspace. Requires human approval.",
          schema({"path": {"type": "string"}}, ["path"]), risk=DESTRUCTIVE, requires_approval=True, category="files")
def delete_file(ctx, path: str) -> str:
    file = safe_path(path, ctx, must_exist=True)
    if not file.is_file():
        raise ToolError("Only single files can be deleted.")
    file.unlink()
    return f"Deleted {rel(file, ctx)}."
