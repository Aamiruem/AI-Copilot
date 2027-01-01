"""JARVIS's terminal: a fixed list of commands, run in the person's own projects without a shell.

- A command is split into words and matched against RULES; everything else is refused with the reason. There is no shell,
  so nothing can be chained, redirected or substituted, and there is no way to administrator rights.
- "look" commands only read and run at once. "change" commands (install, commit, run a script) need a yes. A project's
  own start command is asked about once and then remembered (pcrules.trust); the page can take that back.
- Commands get Autopilot's environment without its keys, their output goes to a file on this PC, and each one can be
  stopped with everything it started, also after Autopilot itself restarted."""

from __future__ import annotations

import hashlib
import json
import os
import re
import shlex
import shutil
import socket
import subprocess
import sys
import time
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import unquote, urlsplit

import psutil
from pydantic import BaseModel, Field

from ..config import DATA_DIR
from . import pcrules
from .computer import ControlError

DIR = DATA_DIR / "jarvis_runs"
WIN = sys.platform == "win32"
WAIT = 2.5  # a command that is not finished by then goes on by itself and the page follows it
LOOK_MAX = 40  # seconds a reading command may take
KEEP, AT_ONCE, TAIL = 15, 4, 24_000
WORD = re.compile(r"^[\w][\w.@/:=+~^ -]*$")
PACKAGE = re.compile(r"^(@[\w.-]+/)?[A-Za-z][\w.-]*(\[[\w,]+\])?((==|>=|<=|~=|@)[\w.^~-]+)?$")
HOST = re.compile(r"^[A-Za-z0-9][A-Za-z0-9.-]{0,120}$")
SCRIPT = re.compile(r"^[\w:.-]{1,60}$")
URL = re.compile(r"https?://(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d{2,5})[^\s\x1b]*")
ANSI = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07")
GIT_LOOK = {
    "status": {"-s", "-sb", "--short"},
    "log": {"--oneline", "-5", "-10", "-20", "--stat"},
    "diff": {"--stat", "--staged", "--cached"},
    "branch": {"-a", "-v", "-vv"},
    "remote": {"-v"},
    "show": {"--stat"},
}
GIT_CHANGE = {
    "pull": {"--rebase", "--ff-only"},
    "fetch": {"--all"},
    "add": {"-A", "."},
    "commit": {"-m", "-am"},
    "push": set(),
    "switch": {"-c"},
    "stash": set(),
}
WINDOWS = {
    "ipconfig": ["ipconfig"],
    "ipconfig /all": ["ipconfig", "/all"],
    "systeminfo": ["systeminfo"],
    "tasklist": ["tasklist"],
    "hostname": ["hostname"],
    "whoami": ["whoami"],
    "netstat": ["netstat", "-ano"],
    "netstat -ano": ["netstat", "-ano"],
    "driverquery": ["driverquery"],
}
EXAMPLES = [
    "git status",
    "git log --oneline -10",
    "git diff --stat",
    "npm ls",
    "pip list",
    "npm test",
    "pytest",
    "ipconfig",
    "ping google.com",
    "systeminfo",
]


# ------------------------------------------------------------------ projects
def _vscode() -> list[Path]:
    """Folders VS Code knows, the last one open first. Only their paths are read."""
    base = Path(os.environ.get("APPDATA") or Path.home())
    out: list[Path] = []
    for app in ("Code", "Code - Insiders"):
        try:
            d = json.loads((base / app / "User" / "globalStorage" / "storage.json").read_text("utf-8"))
        except (OSError, ValueError):
            continue
        state = d.get("windowsState") or {}
        uris = [
            (state.get("lastActiveWindow") or {}).get("folder"),
            *[w.get("folder") for w in state.get("openedWindows") or []],
            *[f.get("folderUri") for f in (d.get("backupWorkspaces") or {}).get("folders") or [] if isinstance(f, dict)],
            *((d.get("profileAssociations") or {}).get("workspaces") or {}),
        ]
        for u in uris:
            if isinstance(u, str) and u.startswith("file:///"):
                p = Path(unquote(urlsplit(u).path).lstrip("/") if WIN else unquote(urlsplit(u).path))
                if p not in out:
                    out.append(p)
    return out


def _json(p: Path) -> dict:
    try:
        d = json.loads(p.read_text("utf-8"))
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def _text(p: Path) -> str:
    try:
        return p.read_text("utf-8", "replace")[:20_000]
    except OSError:
        return ""


def _servers(root: Path) -> list[dict]:
    """What starts this project, read from its own files: [{id, label, command, sub}]."""
    out = []
    try:
        subs = [root, *sorted(d for d in root.iterdir() if d.is_dir() and not d.name.startswith((".", "node_modules")))[:30]]
    except OSError:
        return []
    for d in subs:
        sub = "" if d == root else d.name
        scripts = _json(d / "package.json").get("scripts") or {}
        script = next((s for s in ("dev", "start", "serve") if s in scripts), "")
        if script:
            out.append(
                {
                    "kind": "backend" if re.search(r"server|backend|api", sub, re.I) else "frontend",
                    "command": f"npm run {script}",
                    "sub": sub,
                }
            )
        if (d / "manage.py").is_file():
            out.append({"kind": "backend", "command": "python manage.py runserver", "sub": sub})
        elif (d / "app" / "main.py").is_file() and "FastAPI(" in _text(d / "app" / "main.py"):
            out.append({"kind": "backend", "command": "python -m uvicorn app.main:app --port 8000", "sub": sub})
        elif (d / "main.py").is_file() and "FastAPI(" in _text(d / "main.py"):
            out.append({"kind": "backend", "command": "python -m uvicorn main:app --port 8000", "sub": sub})
        elif (d / "app.py").is_file():
            t = _text(d / "app.py")
            if "streamlit" in t:
                out.append({"kind": "frontend", "command": "python -m streamlit run app.py", "sub": sub})
            elif "Flask(" in t or "FastAPI(" in t:
                out.append({"kind": "backend", "command": "python app.py", "sub": sub})
    out.sort(key=lambda s: s["sub"].lower() not in ("", "frontend", "backend", "client", "server", "web", "api"))
    for s in out:
        s["label"] = s["kind"].capitalize() + (f" ({s['sub']})" if s["sub"] else "")
    return out[:6]


_projects: dict = {"at": 0.0, "rows": []}


def projects() -> list[dict]:
    if _projects["rows"] and time.monotonic() - _projects["at"] < 30:
        return _projects["rows"]
    rows = []
    for p in _vscode():
        try:
            if not p.is_dir() or p == Path(p.anchor):
                continue
        except OSError:
            continue
        rows.append(
            {
                "id": hashlib.sha256(str(p).casefold().encode()).hexdigest()[:12],
                "name": p.name,
                "path": str(p),
                "git": (p / ".git").exists(),
                "servers": _servers(p),
            }
        )
        if len(rows) >= 12:
            break
    _projects.update(at=time.monotonic(), rows=rows)
    return rows


def project(said: str = "") -> dict:
    """The project a name or id means; without one, the project VS Code had open last."""
    rows = projects()
    if not rows:
        raise ControlError("I found no project. Open its folder once in VS Code, then I can see it.", 404)
    want = " ".join(said.casefold().split())
    if not want:
        return rows[0]
    plain = [re.sub(r"[\W_]+", " ", r["name"].casefold()).strip() for r in rows]
    for test in (lambda r, n: r["id"] == want, lambda r, n: n == want, lambda r, n: all(w in n for w in want.split())):
        hit = [r for r, n in zip(rows, plain, strict=True) if test(r, n)]
        if hit:
            return hit[0]
    raise ControlError(f"I know no project called “{said}”. I see: {', '.join(r['name'] for r in rows[:4])}.", 404)


def open_project(said: str = "") -> str:
    pcrules.check("apps")
    p = project(said)
    exe = shutil.which("code")
    code = Path(exe).parent.parent / "Code.exe" if exe else None
    if not code or not code.is_file():
        raise ControlError("VS Code is not installed on this PC.", 404)
    subprocess.Popen([str(code), p["path"]], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)  # noqa: S603
    return f"Opened {p['name']} in VS Code."


KINDS = {
    "python": ("Python", {
        "main.py": 'def main() -> None:\n    print("Hello from {name}")\n\n\nif __name__ == "__main__":\n    main()\n',
        "requirements.txt": "",
        ".gitignore": ".venv/\n__pycache__/\n.env\n",
        "README.md": "# {name}\n\nRun it:\n\n```\npython main.py\n```\n",
    }),
    "web": ("website", {
        "index.html": '<!doctype html>\n<html lang="en">\n  <head>\n    <meta charset="utf-8" />\n    <meta name="viewport" '
        'content="width=device-width, initial-scale=1" />\n    <title>{name}</title>\n    <link rel="stylesheet" href="style.css" />\n'
        '  </head>\n  <body>\n    <h1>{name}</h1>\n    <script src="main.js"></script>\n  </body>\n</html>\n',
        "style.css": "body {{\n  margin: 2rem;\n  font-family: system-ui, sans-serif;\n}}\n",
        "main.js": "",
        "README.md": "# {name}\n\nOpen index.html in your browser.\n",
    }),
}


def new_project(kind: str, name: str = "") -> str:
    """A small starter project in Documents. Never writes into a folder that is already there."""
    from . import pcfiles

    pcrules.check("files")
    what, files = KINDS[kind]
    root = pcfiles._place("documents")
    if name.strip():
        folder = root / pcfiles._clean(name)
        if folder.exists():
            raise ControlError(f"There is already a “{folder.name}” in {root.name}.", 409)
    else:
        folder = pcfiles._free_name(root / f"My {what} project", set())
    folder.mkdir()
    for file, text in files.items():
        (folder / file).write_text(text.format(name=folder.name), "utf-8")
    exe = shutil.which("code")
    code = Path(exe).parent.parent / "Code.exe" if exe else None
    say = f"Created the {what} project “{folder.name}” in {root.name}, with {', '.join(files)}."
    if code and code.is_file() and pcrules.allowed("apps"):
        subprocess.Popen([str(code), str(folder)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)  # noqa: S603
        say += " It is opening in VS Code."
    _projects["rows"] = []
    return say


# ------------------------------------------------------------------ the list of commands
class TermIn(BaseModel):
    command: str = Field(default="", max_length=300)
    project: str = Field(default="", max_length=120)
    sub: str = Field(default="", max_length=80)
    server: str = Field(default="", pattern=r"^(|any|frontend|backend)$")  # start the project's own server instead
    sure: bool = False


def _tool(name: str) -> str:
    exe = shutil.which(name)
    if not exe:
        raise ControlError(f"{name} is not installed on this PC.", 404)
    return exe


def _python(cwd: Path) -> str:
    for d in (cwd, cwd.parent):
        for v in (".venv", "venv"):
            exe = d / v / ("Scripts/python.exe" if WIN else "bin/python")
            if exe.is_file():
                return str(exe)
    return _tool("python")


def _npm(args: list[str]) -> list[str]:
    node = _tool("node")
    cli = Path(node).parent / "node_modules" / "npm" / "bin" / "npm-cli.js"
    if not cli.is_file():
        raise ControlError("npm is not installed on this PC.", 404)
    return [node, str(cli), *args]  # npm.cmd would go through cmd.exe


def _no(why: str) -> ControlError:
    return ControlError(f"{why} I run a fixed list of commands. Say “show the terminal” to see it.", 422)


def _inside_file(cwd: Path, name: str, ending: str) -> str:
    p = (cwd / name).resolve()
    if not name.endswith(ending) or not p.is_relative_to(cwd.resolve()) or not p.is_file():
        raise ControlError(f"There is no {name} in this project.", 404)
    return str(p)


def plan(command: str, cwd: Path) -> tuple[list[str], bool]:
    """(the program and its words, whether it changes something). Raises when the command is not on the list."""
    said = " ".join(command.split())
    if said.lower() in WINDOWS:
        return WINDOWS[said.lower()], False
    try:
        w = shlex.split(said)
    except ValueError as exc:
        raise _no("I can't read that command.") from exc
    if not w:
        raise _no("There is no command.")
    head, a = w[0].lower(), w[1:]
    if head == "ping" and len(a) == 1 and HOST.match(a[0]):
        return ["ping", "-n" if WIN else "-c", "4", a[0]], False
    if head == "git" and a:
        sub, rest = a[0], a[1:]
        base = [_tool("git"), "--no-pager", "-c", "core.fsmonitor=false", "-c", "color.ui=never"]
        if sub in GIT_LOOK:
            ok = all(x in GIT_LOOK[sub] or (sub in ("log", "diff", "show") and WORD.match(x) and " " not in x) for x in rest)
            if ok:
                return [*base, sub, *(["--no-ext-diff", "--no-textconv"] if sub in ("diff", "show", "log") else []), *rest], False
        if sub in GIT_CHANGE:
            message = sub == "commit" and len(rest) == 2 and rest[0] in ("-m", "-am") and 0 < len(rest[1]) <= 200
            ok = message or (
                sub != "commit"
                and len(rest) <= 3
                and all(
                    x in GIT_CHANGE[sub] or (sub in ("add", "switch", "pull", "push") and WORD.match(x) and " " not in x and ":" not in x)
                    for x in rest
                )
            )
            if ok:
                return [*base, sub, *rest], True
        raise _no(f"“git {sub}” with those words is not on my list.")
    if head == "npm" and a:
        if a in (["ls"], ["list"], ["outdated"], ["-v"], ["--version"]):
            return _npm([*a, *(["--depth=0"] if a[0] in ("ls", "list") else [])]), False
        if a in (["test"], ["start"], ["install"], ["ci"]):
            return _npm(a), True
        if a[0] == "run" and len(a) == 2 and SCRIPT.match(a[1]):
            if a[1] not in (_json(cwd / "package.json").get("scripts") or {}):
                raise ControlError(f"This project has no npm script called “{a[1]}”.", 404)
            return _npm(a), True
        if a[0] == "install" and len(a) <= 6 and all(PACKAGE.match(x) for x in a[1:]):
            return _npm(a), True
        raise _no("That npm command is not on my list.")
    if head in ("node", "python", "pip", "git") and a in (["-v"], ["--version"]):
        return [_python(cwd) if head in ("python", "pip") else _tool(head), *(["-m", "pip"] if head == "pip" else []), "--version"], False
    if head in ("pip", "pytest"):
        a = [head, *a]
        head = "python -m"
    elif head == "python" and a[:1] == ["-m"] and len(a) > 1:
        a = a[1:]
        head = "python -m"
    if head == "python -m":
        mod, rest = a[0], a[1:]
        py = [_python(cwd), "-m", mod]
        if mod == "pip" and rest in (["list"], ["check"]):
            return [*py, *rest, "--disable-pip-version-check"], False
        if mod == "pip" and rest[:1] == ["install"] and len(rest) > 1:
            if rest[1] == "-r" and len(rest) == 3:
                return [*py, "install", "--disable-pip-version-check", "-r", _inside_file(cwd, rest[2], ".txt")], True
            if len(rest) <= 6 and all(PACKAGE.match(x) for x in rest[1:]):
                return [*py, "install", "--disable-pip-version-check", *rest[1:]], True
        if mod == "pytest" and len(rest) <= 3 and all(x in ("-q", "-x", "-v") or (WORD.match(x) and " " not in x) for x in rest):
            return [*py, *rest], True
        if mod == "uvicorn" and len(rest) == 3 and re.match(r"^[\w.]+:\w+$", rest[0]) and rest[1] == "--port" and rest[2].isdigit():
            return [*py, *rest], True
        if mod == "streamlit" and len(rest) == 2 and rest[0] == "run":
            return [*py, "run", _inside_file(cwd, rest[1], ".py"), "--server.headless", "true"], True
        raise _no("That Python command is not on my list.")
    if head == "python" and a and len(a) <= 2:
        file = _inside_file(cwd, a[0], ".py")
        if len(a) == 1 or a == ["manage.py", "runserver"]:
            return [_python(cwd), file, *a[1:]], True
    raise _no(f"“{said[:60]}” is not on my list.")


# ------------------------------------------------------------------ runs
def _meta(rid: str) -> Path:
    if not re.fullmatch(r"[0-9a-f]{12}", rid):
        raise ControlError("There is no such command.", 404)
    return DIR / f"{rid}.json"


def _alive(m: dict) -> psutil.Process | None:
    """The process of a run, only when it is truly the same one: Windows gives old numbers to new programs."""
    try:
        p = psutil.Process(m["pid"])
        return p if abs(p.create_time() - m["born"]) < 2 and p.status() != psutil.STATUS_ZOMBIE else None
    except psutil.Error:
        return None


_procs: dict[str, subprocess.Popen] = {}


def view(rid: str) -> dict:
    m = _json(_meta(rid))
    if not m:
        raise ControlError("There is no such command.", 404)
    log = DIR / f"{rid}.log"
    try:
        with log.open("rb") as f:
            f.seek(max(0, log.stat().st_size - TAIL))
            text = ANSI.sub("", f.read().decode("utf-8", "replace")).replace("\r\n", "\n").replace("\r", "\n")
    except OSError:
        text = ""
    running = _alive(m) is not None
    proc = _procs.get(rid)
    if not running and "code" not in m:
        m["code"] = proc.wait(2) if proc else None
        m["ended"] = datetime.now(UTC).isoformat()
        _procs.pop(rid, None)
        _meta(rid).write_text(json.dumps(m), "utf-8")
    port = m.get("port")
    hit = URL.search(text) if m.get("server") else None
    if hit:
        port = int(hit[1])
    up = bool(running and port and _open(port))
    return {k: m.get(k) for k in ("id", "command", "project", "sub", "server", "at", "ended", "code", "stopped")} | {
        "running": running,
        "output": text.strip("\n"),
        "url": f"http://localhost:{port}" if up else "",
    }


def _open(port: int) -> bool:
    for host in ("127.0.0.1", "::1"):
        try:
            with socket.create_connection((host, port), timeout=0.3):
                return True
        except OSError:
            continue
    return False


def runs() -> list[dict]:
    try:
        ids = [p.stem for p in sorted(DIR.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True)]
    except OSError:
        return []
    out = sorted((view(i) for i in ids[:KEEP]), key=lambda r: r["at"], reverse=True)
    for i in ids[KEEP:]:
        if not _alive(_json(_meta(i))):
            for end in (".json", ".log"):
                (DIR / f"{i}{end}").unlink(missing_ok=True)
    return out


def run(req: TermIn) -> dict:
    from ..desktop_agents import child_env

    pcrules.check("terminal")
    p = project(req.project)
    root, sub, command = Path(p["path"]), req.sub, req.command.strip()
    server = ""
    if req.server:
        found = [s for s in p["servers"] if req.server == "any" or s["kind"] == req.server]
        if not found:
            what = "server" if req.server == "any" else req.server
            raise ControlError(f"I found no {what} to start in {p['name']}: no npm dev script, FastAPI, Flask or Django.", 404)
        command, sub, server = found[0]["command"], found[0]["sub"], found[0]["label"]
    cwd = (root / sub).resolve()
    if not cwd.is_relative_to(root.resolve()) or not cwd.is_dir():
        raise ControlError("That folder is not in the project.", 403)
    server = server or next((s["label"] for s in p["servers"] if s["command"] == command and s["sub"] == sub), "")
    args, changes = plan(command, cwd)
    where = f"{p['name']}{f', {sub}' if sub else ''}"
    now = [r for r in runs() if r["running"]]
    same = next((r for r in now if r["command"] == command and r["project"] == p["name"] and (r["sub"] or "") == sub), None)
    if same and server:
        return {
            "done": True,
            "say": f"The {server.lower()} of {p['name']} is already running" + (f" at {same['url']}." if same["url"] else "."),
            "run": same,
        }
    port = int(m[1]) if (m := re.search(r"--port (\d+)", command)) else 8000 if "runserver" in command else None
    if port and _open(port):
        raise ControlError(f"Port {port} is already in use, so a server is probably running there: http://localhost:{port}.", 409)
    if len(now) >= AT_ONCE:
        raise ControlError(f"{AT_ONCE} commands are still running. Stop one first.", 409)
    key = f"{p['id']}{f'/{sub}' if sub else ''}|{command}"
    if changes and not req.sure and not (server and pcrules.trusted(key)):
        return {"done": False, "ask": f"Run “{command}” in {where}", "command": command}
    if server and req.sure:
        pcrules.trust(key, where)
    DIR.mkdir(parents=True, exist_ok=True)
    rid = os.urandom(6).hex()
    env = {
        **child_env(""),
        "PYTHONUNBUFFERED": "1",
        "PYTHONIOENCODING": "utf-8",
        "NO_COLOR": "1",
        "FORCE_COLOR": "0",
        "GIT_TERMINAL_PROMPT": "0",
        "BROWSER": "none",
    }
    with (DIR / f"{rid}.log").open("wb") as log:
        proc = subprocess.Popen(
            args,
            cwd=cwd,
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=log,
            stderr=subprocess.STDOUT,  # noqa: S603
            creationflags=0x08000200 if WIN else 0,
        )
    _procs[rid] = proc
    try:
        born = psutil.Process(proc.pid).create_time()
    except psutil.Error:
        born = time.time()
    _meta(rid).write_text(
        json.dumps(
            {
                "id": rid,
                "pid": proc.pid,
                "born": born,
                "command": command,
                "project": p["name"],
                "sub": sub,
                "server": server,
                "port": port,
                "at": datetime.now(UTC).isoformat(),
            }
        ),
        "utf-8",
    )
    try:
        proc.wait(WAIT if changes else LOOK_MAX)
    except subprocess.TimeoutExpired:
        if not changes:
            stop(rid)
    out = view(rid)
    if out["running"]:
        say = f"Started the {server.lower()} of {p['name']}." if server else f"“{command}” is running in {where}."
    elif out["stopped"]:
        say = f"“{command}” took too long, so I stopped it."
    else:
        say = (
            f"“{command}” finished."
            if out["code"] == 0
            else f"“{command}” ended with an error. Say “explain the output” and I will look at it."
        )
    return {"done": True, "say": say, "run": out}


def stop(rid: str) -> dict:
    """End a command and everything it started. Only processes from this terminal can be ended here."""
    m = _json(_meta(rid))
    p = _alive(m) if m else None
    if p is None:
        return {"say": "It had already ended.", "run": view(rid)}
    try:
        tree = [*p.children(recursive=True), p]
    except psutil.Error:
        tree = [p]
    for x in tree:
        try:
            x.kill()
        except psutil.Error:
            pass
    psutil.wait_procs(tree, timeout=4)
    m |= {"stopped": True, "ended": datetime.now(UTC).isoformat(), "code": None}
    _procs.pop(rid, None)
    _meta(rid).write_text(json.dumps(m), "utf-8")
    return {"say": f"Stopped “{m['command']}”.", "run": view(rid)}


def stop_servers() -> dict:
    on = [r for r in runs() if r["running"]]
    for r in on:
        stop(r["id"])
    names = ", ".join("“" + r["command"] + "”" for r in on)
    return {"say": f"Stopped {names}." if on else "No command of mine is running."}
