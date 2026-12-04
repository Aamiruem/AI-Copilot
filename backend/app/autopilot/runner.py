"""Running a project's commands, and checking its code without running it.

Commands: one allowlisted program per call (python, pip, pytest, node, npm), no shell, cwd = the project folder, a
minimal environment (none of the server's secrets), a hard timeout, capped output and, on Linux, CPU/file-size
limits. pip only installs into the project's own .deps folder, never into the server's Python.
This is containment, not a security boundary: running code is permitted only to roles holding `autopilot.exec`
(see the API), because a program run here executes on this server.

Static checks need no permission: Python syntax (compile, never executed), imports against stdlib / local modules /
requirements.txt, JSON validity, package.json dependencies, and links from HTML to local files.
"""
from __future__ import annotations

import ast
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import time
from pathlib import Path

from ..config import settings
from .workspace import tree

MAX_OUTPUT = 20_000
SHELL_TOKENS = {"&&", "||", ";", "|", ">", ">>", "<", "&"}
PIP_SUBCOMMANDS = {"install", "list", "show", "freeze", "check", "--version"}
PIP_FORBIDDEN = {"-e", "--editable", "--user", "--prefix", "--root", "--target", "-t", "--src"}
NPM_SUBCOMMANDS = {"install", "i", "ci", "run", "test", "ls", "list", "audit", "--version", "-v", "outdated"}


class CommandError(ValueError):
    pass


def node_available() -> bool:
    return shutil.which("node") is not None


def _cache_dir(name: str) -> str:
    d = settings.workspace_path.parent / "autopilot-cache" / name
    d.mkdir(parents=True, exist_ok=True)
    return str(d)


def _env(base: Path) -> dict[str, str]:
    env = {"PYTHONIOENCODING": "utf-8", "PYTHONDONTWRITEBYTECODE": "1", "CI": "1", "NO_COLOR": "1",
           "npm_config_update_notifier": "false", "npm_config_fund": "false", "npm_config_audit": "false",
           "npm_config_cache": _cache_dir("npm"), "PIP_CACHE_DIR": _cache_dir("pip"),
           "PIP_DISABLE_PIP_VERSION_CHECK": "1"}
    for key in ("PATH", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "PATHEXT", "LANG", "LC_ALL"):
        if key in os.environ:
            env[key] = os.environ[key]
    home = base / ".home"
    tmp = base / ".tmp"
    home.mkdir(exist_ok=True)
    tmp.mkdir(exist_ok=True)
    env.update({"HOME": str(home), "USERPROFILE": str(home), "TMP": str(tmp), "TEMP": str(tmp), "TMPDIR": str(tmp),
                "APPDATA": str(home), "LOCALAPPDATA": str(home)})
    deps = base / ".deps"
    if deps.is_dir():
        env["PYTHONPATH"] = str(deps)
    return env


def build_argv(command: str) -> list[str]:
    """Parse and vet a command line; returns the argv actually run."""
    try:
        parts = shlex.split(command.strip(), posix=True)
    except ValueError as exc:
        raise CommandError(f"Could not read that command: {exc}") from exc
    if not parts:
        raise CommandError("Type a command, e.g. python -m pytest -q")
    if any(p in SHELL_TOKENS for p in parts):
        raise CommandError("Run one command at a time (no &&, |, ; or redirects).")
    exe, args = parts[0].lower(), parts[1:]
    if exe in {"python", "python3", "py"}:
        if args[:2] == ["-m", "pip"]:
            return _pip(args[2:])
        return [sys.executable, *args]
    if exe in {"pip", "pip3"}:
        return _pip(args)
    if exe == "pytest":
        return [sys.executable, "-m", "pytest", *args]
    if exe in {"node", "npm"}:
        path = shutil.which(exe)
        if not path:
            raise CommandError("Node.js is not installed where this backend runs, so node/npm commands are unavailable.")
        if exe == "npm" and (not args or args[0] not in NPM_SUBCOMMANDS):
            raise CommandError("Allowed npm commands: " + ", ".join(sorted(NPM_SUBCOMMANDS)))
        return [path, *args]
    raise CommandError("Allowed programs: python, pip, pytest, node, npm.")


def _pip(args: list[str]) -> list[str]:
    if not args or args[0] not in PIP_SUBCOMMANDS:
        raise CommandError("Allowed pip commands: " + ", ".join(sorted(PIP_SUBCOMMANDS)))
    if any(a.split("=")[0] in PIP_FORBIDDEN for a in args):
        raise CommandError("Packages always install into this project's .deps folder; that option is not allowed.")
    if args[0] == "install":
        return [sys.executable, "-m", "pip", "install", "--target", ".deps", "--upgrade", "--no-input", *args[1:]]
    return [sys.executable, "-m", "pip", *args, *(["--path", ".deps"] if args[0] in {"list", "freeze"} else [])]


def _limits() -> None:  # pragma: no cover - runs in the child on POSIX only
    import resource

    resource.setrlimit(resource.RLIMIT_CPU, (600, 600))
    resource.setrlimit(resource.RLIMIT_FSIZE, (300 * 1024 * 1024, 300 * 1024 * 1024))


def run(base: Path, command: str, timeout: int = 180) -> dict:
    """Run one vetted command in the project folder. Never raises for a failing program; returns its result."""
    argv = build_argv(command)
    t0 = time.perf_counter()
    kwargs: dict = {}
    if os.name == "posix":
        kwargs.update(preexec_fn=_limits, start_new_session=True)
    try:
        proc = subprocess.run(argv, cwd=base, env=_env(base), capture_output=True, timeout=timeout, stdin=subprocess.DEVNULL,
                              **kwargs)
        out = (proc.stdout or b"").decode("utf-8", "replace") + (proc.stderr or b"").decode("utf-8", "replace")
        code, timed_out = proc.returncode, False
    except subprocess.TimeoutExpired as exc:
        out = ((exc.stdout or b"").decode("utf-8", "replace") + (exc.stderr or b"").decode("utf-8", "replace")
               + f"\n[stopped: the command ran longer than {timeout}s]")
        code, timed_out = -1, True
    except OSError as exc:
        out, code, timed_out = f"Could not start the program: {exc}", -1, False
    if len(out) > MAX_OUTPUT:
        out = "[... earlier output trimmed ...]\n" + out[-MAX_OUTPUT:]
    return {"command": command, "exit_code": code, "ok": code == 0, "timed_out": timed_out, "output": out,
            "duration_ms": round((time.perf_counter() - t0) * 1000)}


# ----------------------------------------------------------------- static checks
IMPORT_TO_PACKAGE = {"yaml": "pyyaml", "PIL": "pillow", "sklearn": "scikit-learn", "cv2": "opencv-python",
                     "bs4": "beautifulsoup4", "dotenv": "python-dotenv", "jwt": "pyjwt", "dateutil": "python-dateutil",
                     "multipart": "python-multipart", "jose": "python-jose", "psycopg2": "psycopg2-binary"}


def _requirement_names(base: Path) -> set[str]:
    req = base / "requirements.txt"
    if not req.is_file():
        return set()
    names = set()
    for line in req.read_text(encoding="utf-8", errors="replace").splitlines():
        m = re.match(r"\s*([A-Za-z0-9_.\-]+)", line)
        if m and not line.strip().startswith(("#", "-")):
            names.add(m.group(1).lower().replace("_", "-"))
    return names


def _local_modules(base: Path, files: list[str]) -> set[str]:
    mods = set()
    for f in files:
        parts = Path(f).parts
        if f.endswith(".py"):
            mods.add(Path(parts[0]).stem if len(parts) == 1 else parts[0])
            mods.add(Path(f).stem)
        elif len(parts) > 1:
            mods.add(parts[0])
    return mods


def static_check(base: Path) -> dict:
    """{errors: [{file, line, message}], warnings: [...], checked: n}"""
    files = [f["path"] for f in tree(base)]
    errors: list[dict] = []
    warnings: list[dict] = []
    reqs = _requirement_names(base)
    local = _local_modules(base, files)
    stdlib = set(sys.stdlib_module_names)
    checked = 0
    pkg_deps: set[str] | None = None
    if "package.json" in files:
        try:
            pkg = json.loads((base / "package.json").read_text(encoding="utf-8"))
            pkg_deps = set(pkg.get("dependencies", {})) | set(pkg.get("devDependencies", {}))
        except (ValueError, OSError):
            pass
    for f in files:
        p = base / f
        if p.stat().st_size > 400_000:
            continue
        try:
            text = p.read_text(encoding="utf-8")
        except (UnicodeDecodeError, OSError):
            continue
        if f.endswith(".py"):
            checked += 1
            try:
                tree_ = ast.parse(text, filename=f)
            except SyntaxError as exc:
                errors.append({"file": f, "line": exc.lineno or 0, "message": f"Syntax error: {exc.msg}"})
                continue
            for node in ast.walk(tree_):
                names = []
                if isinstance(node, ast.Import):
                    names = [a.name.split(".")[0] for a in node.names]
                elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
                    names = [node.module.split(".")[0]]
                for n in names:
                    if n in stdlib or n in local or n == "__future__":
                        continue
                    pkg_name = IMPORT_TO_PACKAGE.get(n, n).lower().replace("_", "-")
                    if pkg_name not in reqs:
                        warnings.append({"file": f, "line": node.lineno,
                                         "message": f"Imports '{n}' but requirements.txt does not list '{pkg_name}'."})
        elif f.endswith(".json"):
            checked += 1
            try:
                json.loads(text)
            except ValueError as exc:
                errors.append({"file": f, "line": getattr(exc, "lineno", 0), "message": f"Invalid JSON: {exc}"})
        elif f.endswith((".js", ".jsx", ".mjs", ".ts", ".tsx")) and pkg_deps is not None:
            checked += 1
            for m in re.finditer(r"""(?:^|\s)(?:import\s[^'"]*?from\s*|import\s*|require\()\s*['"]([^'"./][^'"]*)['"]""", text,
                                 re.M):
                spec = m.group(1)
                if spec.startswith("node:"):
                    continue
                name = "/".join(spec.split("/")[:2]) if spec.startswith("@") else spec.split("/")[0]
                if name not in pkg_deps and name not in NODE_BUILTINS:
                    errors.append({"file": f, "line": text[:m.start()].count("\n") + 1,
                                   "message": f"Imports '{name}' but package.json does not list it."})
        elif f.endswith((".html", ".htm")):
            checked += 1
            for m in re.finditer(r"""(?:src|href)\s*=\s*["']([^"'#?]+)["']""", text):
                ref = m.group(1)
                if re.match(r"^[a-z]+:|^//|^/", ref, re.I) or "{" in ref:
                    continue
                if not (p.parent / ref).resolve().exists():
                    errors.append({"file": f, "line": text[:m.start()].count("\n") + 1,
                                   "message": f"Links to '{ref}', which does not exist in the project."})
    return {"errors": errors, "warnings": warnings[:50], "checked": checked}


NODE_BUILTINS = {"fs", "path", "http", "https", "url", "os", "crypto", "events", "stream", "util", "child_process",
                 "assert", "buffer", "zlib", "querystring", "readline", "net", "tls", "dns", "worker_threads", "test"}
