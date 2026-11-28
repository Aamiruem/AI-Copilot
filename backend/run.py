"""Start the API server:  python run.py   (works from any folder, with any Python 3.11+)

Also works as:  python app/main.py   (it hands off to this launcher).

The launcher is self-healing, so you never have to set things up by hand:
  1. It always runs the server inside backend/.venv (creating the venv on first run).
  2. It installs anything from requirements.txt that is missing (e.g. after a new dependency is added).
  3. It starts uvicorn with auto-reload: uvicorn app.main:app --reload --host 127.0.0.1 --port 8000

Environment overrides: HOST, PORT, RELOAD=0 to disable auto-reload,
USE_VENV=0 to run with the current interpreter, SKIP_DEP_CHECK=1 to skip the dependency check.
"""
import os
import re
import subprocess
import sys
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
    # subprocess (not os.execv) so Ctrl+C and exit codes behave on Windows too.
    try:
        code = subprocess.call([str(VENV_PYTHON), str(Path(__file__).resolve()), *sys.argv[1:]])
    except KeyboardInterrupt:
        code = 0
    sys.exit(code)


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


def main() -> None:
    ensure_venv()
    ensure_dependencies()
    import uvicorn

    os.chdir(BACKEND_DIR)  # so backend/.env and relative paths resolve the same way every time
    if str(BACKEND_DIR) not in sys.path:
        sys.path.insert(0, str(BACKEND_DIR))  # make the `app` package importable from anywhere
    host = os.getenv("HOST", "127.0.0.1")
    port = int(os.getenv("PORT", "8000"))
    reload = os.getenv("RELOAD", "1") == "1"
    print(f"Aamir AI Copilot API -> http://{host}:{port}  (docs: http://{host}:{port}/docs)")
    uvicorn.run("app.main:app", host=host, port=port, reload=reload, app_dir=str(BACKEND_DIR),
                reload_dirs=[str(BACKEND_DIR / "app")] if reload else None)


if __name__ == "__main__":
    main()
