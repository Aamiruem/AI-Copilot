"""Real tool availability: each tool is looked up on PATH and its version is read from the binary itself.
Nothing is reported as installed unless the executable was actually found."""

import platform
import re
import shutil
import subprocess
import threading
import time

from .knowledge import TOOLS

_cache: dict[str, dict] = {}
_cache_at = 0.0
_lock = threading.Lock()
TTL = 300


def _python_module(name: str) -> str | None:
    try:
        mod = __import__(name)
        return getattr(mod, "__version__", "") or getattr(mod, "YARA_VERSION", "") or "installed"
    except ImportError:
        return None


def _probe(tool: dict) -> dict:
    path = next((p for p in (shutil.which(b) for b in tool["bins"]) if p), None)
    version, error = "", ""
    if path and tool.get("ver"):
        try:
            p = subprocess.run([path, *tool["ver"]], capture_output=True, text=True, timeout=8)  # noqa: S603
            text = (p.stdout or p.stderr or "").strip()
            m = re.search(r"\d+\.\d+(?:\.\d+)?(?:[-\w.]*)?", text)
            version = m.group(0) if m else text.splitlines()[0][:60] if text else ""
        except (OSError, subprocess.TimeoutExpired) as exc:
            error = str(exc)[:200]
    extra = None
    if tool["id"] == "yara":
        extra = _python_module("yara")
    status = "installed" if path else ("python module" if extra else "not installed")
    return {
        **{k: v for k, v in tool.items() if k not in ("bins", "ver")},
        "status": status,
        "installed": bool(path or extra),
        "path": path or "",
        "version": version or (extra or ""),
        "error": error,
        "runs_here": tool.get("runs_here", "detect"),
    }


def inventory(refresh: bool = False) -> list[dict]:
    global _cache_at
    with _lock:
        if refresh or time.time() - _cache_at > TTL or not _cache:
            for t in TOOLS:
                _cache[t["id"]] = _probe(t)
            _cache_at = time.time()
        return [_cache[t["id"]] for t in TOOLS]


def get(tool_id: str) -> dict | None:
    inventory()
    return _cache.get(tool_id)


def path_of(tool_id: str) -> str | None:
    t = get(tool_id)
    return t["path"] if t and t["path"] else None


def host_platform() -> dict:
    return {"system": platform.system(), "release": platform.release(), "machine": platform.machine(), "python": platform.python_version()}
