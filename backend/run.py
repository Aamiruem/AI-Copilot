"""Start the API server:  python run.py   (works from any folder, with any Python 3.11+)

Also works as:  python app/main.py   (it hands off to this launcher).

The launcher is self-healing, so you never have to set things up by hand:
  1. It always runs the server inside backend/.venv (creating the venv on first run).
  2. It installs anything from requirements.txt that is missing (e.g. after a new dependency is added).
  3. It starts uvicorn with auto-reload: uvicorn app.main:app --reload --host 127.0.0.1 --port 8000

It also refuses to start a second server on a port that is already in use (Windows would otherwise let
two servers share the port silently, and requests would hang on whichever copy is stuck).

Environment overrides: HOST, PORT, RELOAD=0 to disable auto-reload,
USE_VENV=0 to run with the current interpreter, SKIP_DEP_CHECK=1 to skip the dependency check.
"""
import json
import os
import re
import signal
import socket
import subprocess
import sys
import urllib.request
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent
VENV_DIR = BACKEND_DIR / ".venv"
VENV_PYTHON = VENV_DIR / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
REQUIREMENTS = BACKEND_DIR / "requirements.txt"


def _in_venv() -> bool:
    try:
        return Path(sys.prefix).resolve() == VENV_DIR.resolve()
    except OSError:
        return False


def ensure_venv() -> None:
    """Re-launch this script inside backend/.venv, creating the venv if it does not exist yet."""
    if os.getenv("USE_VENV", "1") == "0" or _in_venv():
        return
    if not VENV_PYTHON.exists():
        print(f"Creating virtual environment in {VENV_DIR} ...")
        subprocess.check_call([sys.executable, "-m", "venv", str(VENV_DIR)])
    # subprocess (not os.execv) so exit codes behave on Windows too. The child owns Ctrl+C: uvicorn's
    # auto-reload on Windows sends Ctrl+C to the whole console, and this wrapper must not exit on it
    # (that would return the prompt while the server keeps running, inviting a duplicate start).
    child = subprocess.Popen([str(VENV_PYTHON), str(Path(__file__).resolve()), *sys.argv[1:]])
    signal.signal(signal.SIGINT, signal.SIG_IGN)
    sys.exit(child.wait())


def port_in_use(host: str, port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(1.0)
        return s.connect_ex((host, port)) == 0


def existing_server(host: str, port: int) -> dict | None:
    """Return /health of a server already answering on host:port, or None if it does not answer."""
    try:
        with urllib.request.urlopen(f"http://{host}:{port}/health", timeout=4) as res:
            return json.loads(res.read())
    except (OSError, ValueError):
        return None


def ensure_port_free(host: str, port: int) -> None:
    if not port_in_use(host, port):
        return
    info = existing_server(host, port)
    if info and info.get("service"):
        print(f"{info['service']} is already running at http://{host}:{port} (another window or process).")
        print("Use that one, or stop it first (Ctrl+C in its window) and start again.")
        sys.exit(0)
    find = f"netstat -ano | findstr :{port}" if os.name == "nt" else f"lsof -i :{port}"
    print(f"Port {port} is already in use by a process that is not answering (possibly a stuck server).")
    print(f"Close the other server window, or find the process with:  {find}")
    print("Or start on another port:  PowerShell: $env:PORT=8001 ; bash: PORT=8001  then run again.")
    sys.exit(1)


def _requirement_names(path: Path) -> list[str]:
    names: list[str] = []
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.split("#", 1)[0].strip()
        if not line:
            continue
        if line.startswith(("-r", "--requirement")):
            nested = line.split(maxsplit=1)[1] if " " in line else line[2:]
            names += _requirement_names(path.parent / nested.strip())
            continue
        if line.startswith("-"):
            continue
        match = re.match(r"[A-Za-z0-9][A-Za-z0-9._-]*", line)
        if match:
            names.append(match.group(0))
    return names


def ensure_dependencies() -> None:
    """Install requirements.txt if any listed package is missing from the current interpreter."""
    if os.getenv("SKIP_DEP_CHECK") == "1" or not REQUIREMENTS.exists():
        return
    from importlib.metadata import PackageNotFoundError, distribution

    missing = []
    for name in _requirement_names(REQUIREMENTS):
        try:
            distribution(name)
        except PackageNotFoundError:
            missing.append(name)
    if not missing:
        return
    print(f"Installing missing packages ({', '.join(missing)}) from requirements.txt ...")
    subprocess.check_call([sys.executable, "-m", "pip", "install", "--disable-pip-version-check",
                           "-r", str(REQUIREMENTS)])


def _resolved(entry: str) -> Path | None:
    try:
        return Path(entry or ".").resolve()
    except OSError:
        return None


def main() -> None:
    ensure_venv()
    ensure_dependencies()
    import uvicorn

    os.chdir(BACKEND_DIR)  # so backend/.env and relative paths resolve the same way every time
    # `python main.py` from inside backend/app puts backend/app itself on sys.path. Its sub-packages (app/mcp,
    # app/llm, ...) would then shadow the real libraries of the same name (`import mcp` -> app/mcp, the
    # "cannot import name 'ClientSession' from 'mcp'" crash), and uvicorn's reload worker inherits sys.path.
    app_pkg = (BACKEND_DIR / "app").resolve()
    sys.path[:] = [p for p in sys.path if _resolved(p) != app_pkg]
    if str(BACKEND_DIR) not in sys.path:
        sys.path.insert(0, str(BACKEND_DIR))  # make the `app` package importable from anywhere
    host = os.getenv("HOST", "127.0.0.1")
    port = int(os.getenv("PORT", "8000"))
    reload = os.getenv("RELOAD", "1") == "1"
    ensure_port_free("127.0.0.1" if host in ("0.0.0.0", "") else host, port)
    print(f"Autopilot API -> http://{host}:{port}  (docs: http://{host}:{port}/docs)", flush=True)
    uvicorn.run("app.main:app", host=host, port=port, reload=reload, app_dir=str(BACKEND_DIR),
                reload_dirs=[str(BACKEND_DIR / "app")] if reload else None)


if __name__ == "__main__":
    main()
