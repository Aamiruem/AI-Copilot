"""Python execution in an isolated subprocess.

Isolation: separate interpreter in isolated mode (-I), minimal environment, workspace as cwd,
hard timeout, output caps. This is NOT a security boundary on its own, so the tool is
approval-gated by default. For unattended execution, run the backend in its container
(non-root, no host mounts) and add `run_python` to AUTO_APPROVE_TOOLS.
"""
import os
import subprocess
import sys
import uuid

from ..config import settings
from .files import user_root
from ..security.policy import EXECUTE
from .base import ToolError, register, schema

MAX_CODE = 50_000
MAX_OUTPUT = 6000


def _minimal_env() -> dict[str, str]:
    env = {"PYTHONIOENCODING": "utf-8", "PYTHONDONTWRITEBYTECODE": "1"}
    for key in ("PATH", "SYSTEMROOT", "TEMP", "TMP", "LANG"):
        if key in os.environ:
            env[key] = os.environ[key]
    return env


@register(
    "run_python",
    "Run a Python 3 script in a sandboxed subprocess (cwd = workspace, timeout enforced) and return stdout/stderr. "
    "Use print() to show results.",
    schema({"code": {"type": "string", "description": "Complete Python source"}}, ["code"]),
    risk=EXECUTE, requires_approval=True, category="code",
)
def run_python(ctx, code: str) -> str:
    if len(code) > MAX_CODE:
        raise ToolError("Code too long.")
    root = user_root(ctx.user_id)
    runs = root / ".runs"
    runs.mkdir(exist_ok=True)
    script = runs / f"run_{uuid.uuid4().hex[:12]}.py"
    script.write_text(code, encoding="utf-8")
    try:
        proc = subprocess.run(
            [sys.executable, "-I", "-X", "utf8", str(script)],
            cwd=root, env=_minimal_env(), capture_output=True, text=True,
            encoding="utf-8", errors="replace", timeout=settings.python_exec_timeout_seconds,
        )
    except subprocess.TimeoutExpired:
        return f"Timed out after {settings.python_exec_timeout_seconds}s."
    finally:
        script.unlink(missing_ok=True)
    out = (proc.stdout or "")[-MAX_OUTPUT:]
    err = (proc.stderr or "")[-MAX_OUTPUT:]
    return f"exit_code: {proc.returncode}\n--- stdout ---\n{out or '(empty)'}\n--- stderr ---\n{err or '(empty)'}"
