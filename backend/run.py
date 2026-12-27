"""Start the API server:  python run.py   (works from any folder, with any Python 3.11+)

Also works as:  python app/main.py   (it hands off to this launcher).

The launcher is self-healing, so you never have to set things up by hand:
  1. It always runs the server inside backend/.venv (creating the venv on first run).
  2. It installs anything from requirements.txt that is missing (e.g. after a new dependency is added).
  3. It starts uvicorn with auto-reload: uvicorn app.main:app --reload --host 127.0.0.1 --port 8000

It never starts a second server on a port that is already in use (Windows would otherwise let two servers
share the port silently, and requests would hang on whichever copy is stuck). When Autopilot is already
running (usually the always-on service that starts with Windows), it says so in about a second, opens the
app in your browser and shows the link that works from any device.

Options:  --restart     restart the running server (the always-on service brings it straight back)
          --no-browser  do not open the browser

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
import time
import urllib.request
import webbrowser
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent
VENV_DIR = BACKEND_DIR / ".venv"
VENV_PYTHON = VENV_DIR / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
REQUIREMENTS = BACKEND_DIR / "requirements.txt"
# the always-on service (always-on/host.mjs); 5183 while a development server holds 5173
HOST_STATUS = ("http://127.0.0.1:5173/_host/status", "http://127.0.0.1:5183/_host/status")
HOST_APP = "http://127.0.0.1:5173/app"
ONLINE_APP = "https://ai-copilot-7jkj.vercel.app/app"  # works on any device; drives this PC via the PC bridge


def _in_venv() -> bool:
    try:
        return Path(sys.prefix).resolve() == VENV_DIR.resolve()
    except OSError:
        return False


def _venv_works() -> bool:
    """False when the venv's base Python is gone (project copied from another PC, or Python moved)."""
    try:
        return subprocess.run([str(VENV_PYTHON), "-c", ""], capture_output=True, timeout=30).returncode == 0
    except subprocess.TimeoutExpired:
        return True  # slow, not broken
    except OSError:
        return False


def ensure_venv() -> None:
    """Re-launch this script inside backend/.venv, creating the venv if it does not exist yet."""
    if os.getenv("USE_VENV", "1") == "0" or _in_venv():
        return
    if not VENV_PYTHON.exists():
        print(f"Creating virtual environment in {VENV_DIR} ...")
        subprocess.check_call([sys.executable, "-m", "venv", str(VENV_DIR)])
    elif not _venv_works():
        # Points the venv at this PC's Python again; the packages already installed in it are kept.
        print(f"Repairing the virtual environment in {VENV_DIR} (its Python was moved or removed) ...")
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


def host_status() -> dict | None:
    """The always-on service's status, or None when it is not running on this PC."""
    for url in HOST_STATUS:
        try:
            with urllib.request.urlopen(url, timeout=2) as res:
                data = json.loads(res.read())
        except (OSError, ValueError):
            continue
        if isinstance(data, dict) and data.get("host") == "autopilot":
            return data
    return None


def already_running(host: str, port: int, info: dict, open_browser: bool = True) -> None:
    """Autopilot already answers on host:port: say where it is, open it, and stop here (nothing to start)."""
    service = info.get("service") or "Autopilot"
    always_on = host_status()
    app_url = HOST_APP if always_on else f"http://{host}:{port}/docs"
    if always_on:
        print(f"{service} is already running and ready (the always-on service keeps it running from sign-in).")
    else:
        print(f"{service} is already running and ready at http://{host}:{port} (started in another window).")
    print(f"  Open the app:   {app_url}")
    print(f"  API:            http://{host}:{port}")
    print(f"  Any device:     {ONLINE_APP}")
    if always_on:
        print("  Your edits in backend/ and frontend/ are applied to it automatically within about a minute.")
    print("  Restart it:     python run.py --restart")
    if open_browser and "--no-browser" not in sys.argv and sys.stdout.isatty():
        try:
            webbrowser.open(app_url)
            print("Opened the app in your browser.")
        except Exception:  # noqa: BLE001 - no browser on this machine: the links above are enough
            pass
    sys.exit(0)


def _listeners(port: int) -> list:
    import psutil

    pids = set()
    for c in psutil.net_connections("tcp"):
        if c.status == psutil.CONN_LISTEN and c.laddr and c.laddr.port == port and c.pid:
            pids.add(c.pid)
    return [psutil.Process(p) for p in pids if psutil.pid_exists(p)]


def restart_server(host: str, port: int) -> None:
    """Stop the server on this port. The always-on service restarts it at once; otherwise start it here."""
    import psutil

    procs = _listeners(port)
    for p in procs:
        try:
            p.terminate()
        except psutil.Error:
            pass
    psutil.wait_procs(procs, timeout=10)
    if host_status():
        print("Restarting through the always-on service...", flush=True)
        deadline = time.time() + 90
        while time.time() < deadline:
            info = existing_server(host, port)
            if info and info.get("service"):
                print("Restarted.")
                already_running(host, port, info)
            time.sleep(1)
        print("The always-on service has not brought the server back yet. Check http://127.0.0.1:5173/_host/status")
        sys.exit(1)


def ensure_port_free(host: str, port: int) -> None:
    if not port_in_use(host, port):
        return
    info = existing_server(host, port)
    if info and info.get("service"):
        already_running(host, port, info)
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
    host = os.getenv("HOST", "127.0.0.1")
    port = int(os.getenv("PORT", "8000"))
    probe = "127.0.0.1" if host in ("0.0.0.0", "") else host
    restart = "--restart" in sys.argv
    # Answer "it is already running" first, before the venv and dependency checks: about a second, not ten.
    if not restart and port_in_use(probe, port):
        info = existing_server(probe, port)
        if info and info.get("service"):
            already_running(probe, port, info)
    ensure_venv()
    ensure_dependencies()
    if restart and port_in_use(probe, port):
        restart_server(probe, port)
    import uvicorn

    os.chdir(BACKEND_DIR)  # so backend/.env and relative paths resolve the same way every time
    # `python main.py` from inside backend/app puts backend/app itself on sys.path. Its sub-packages (app/mcp,
    # app/llm, ...) would then shadow the real libraries of the same name (`import mcp` -> app/mcp, the
    # "cannot import name 'ClientSession' from 'mcp'" crash), and uvicorn's reload worker inherits sys.path.
    app_pkg = (BACKEND_DIR / "app").resolve()
    sys.path[:] = [p for p in sys.path if _resolved(p) != app_pkg]
    if str(BACKEND_DIR) not in sys.path:
        sys.path.insert(0, str(BACKEND_DIR))  # make the `app` package importable from anywhere
    reload = os.getenv("RELOAD", "1") == "1"
    ensure_port_free(probe, port)
    print(f"Autopilot API -> http://{host}:{port}  (docs: http://{host}:{port}/docs)", flush=True)
    uvicorn.run("app.main:app", host=host, port=port, reload=reload, app_dir=str(BACKEND_DIR),
                reload_dirs=[str(BACKEND_DIR / "app")] if reload else None)


if __name__ == "__main__":
    main()
