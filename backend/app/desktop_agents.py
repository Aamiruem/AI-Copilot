"""Desktop agents: Jiwa and Freefall, started and driven from Autopilot's own pages.

Jiwa (github.com/AryaBandhu/jiwa) is an Electron voice assistant that controls the PC in Hindi, English and Hinglish.
Freefall (github.com/walidboulanouar/freefall) is a voice and screen agent: it looks at the screen and clicks and types
to finish a task. Both are cloned on this PC (settings.jiwa_dir / settings.freefall_dir, default ~/jiwa and
~/freefall). Autopilot does not copy their code: it starts them, sends them commands, shows what they do, and hands
them the Gemini key connected on the AI Models page, so neither needs a key of its own.

Safety model (enforced here and in api/desktop_agents.py, not in the UI):
- The JARVIS computer-control gate: JARVIS_ALLOW_COMPUTER_CONTROL=true, a request from this same machine, never a
  hosted server. The routes also need a signed-in user whose role holds the desktop.agents permission.
- Fixed programs only: Jiwa's own electron with its folder, Freefall's own venv python with `-m freefall.cli run`.
  No shell. Jiwa gets the command as base64url, so text can never turn into a flag; Freefall gets `--text=<task>`.
- The Gemini key goes only into the child's environment; other secrets in Autopilot's environment are left out.
- Freefall keeps its own safety gate. Risky steps (sending, deleting, paying, credentials) stop at "[confirm]" and
  wait for the user's Yes or No on the page; nothing answers them automatically. Live input is chosen per run; a
  dry run only shows what it would do. Stop ends the run and lets go of any key or mouse button it left held down.
- One Freefall run at a time. Its output is kept in memory (the last MAX_LINES lines), not in the database.
"""
from __future__ import annotations

import asyncio
import base64
import codecs
import functools
import hashlib
import io
import json
import os
import re
import subprocess
import sys
import threading
import time
import uuid
from collections import deque
from dataclasses import dataclass, field
from pathlib import Path

import httpx
import psutil

from .config import settings

WIN = sys.platform == "win32"
# DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP: Jiwa keeps running when the backend restarts.
_DETACHED = 0x00000008 | 0x00000200 if WIN else 0
_NO_WINDOW = 0x08000000 if WIN else 0
GEMINI_HOST = "generativelanguage.googleapis.com"
GEMINI_API = f"https://{GEMINI_HOST}/v1beta/models"
# Freefall's planner must read screenshots; its speech-to-text only needs audio. Tried in order; the first model the
# key may use is kept (Google closes older models to new keys and gives some no free quota).
# best first; not 3.7 Flash: Freefall asks it for a thinking level it refuses, so every step is sent twice
PLANNER_PREFS = ("gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash", "gemini-2.5-flash",
                 "gemini-3.1-flash-lite", "gemini-3.5-flash-lite")
STT_PREFS = ("gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-2.5-flash-lite")
MODEL_TTL = 6 * 3600
FAST_SECONDS = 2.0  # "Fast": the best model that reads a screen this quickly; every step waits this long
CAREFUL_SECONDS = 6.0  # "Careful": a better model may take longer
PROBE_WAIT = 8.0
MAX_LINES = 1500
MAX_HISTORY = 15
CONFIRM_SECONDS = 60  # Freefall counts an unanswered confirmation as No after 60 s
VOICE_WAIT = 60  # Freefall's own microphone listens until it hears a command; give up after this long
SECRET_ENV = re.compile(r"KEY|SECRET|TOKEN|PASSW|CREDENTIAL|DATABASE_URL|DSN", re.I)
ANSI = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]")
STAMP = re.compile(r"^\[\s*(\d+\.\d+)\]\s?")
BUSY = re.compile(r"\b(?:429|503)\b|quota|high demand|overloaded", re.I)
CONFIRM = re.compile(r"\[confirm\]\s*(.+?)\s*Run it\? \[y/N\]\s*$", re.S)


class AgentError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


# ---------------------------------------------------------------- shared
def gemini_key() -> str:
    """The Gemini key Autopilot itself answers with (AI Models page or backend/.env), '' when its model is not Gemini."""
    pairs = ((settings.llm_base_url, settings.llm_api_key),
             (settings.llm_fallback_base_url, settings.llm_fallback_api_key))
    for base, key in pairs:
        if GEMINI_HOST in (base or "") and (key or "").strip():
            return key.strip()
    return ""


def child_env(key: str) -> dict[str, str]:
    """Autopilot's environment without its secrets, plus the Gemini key the agent needs."""
    env = {k: v for k, v in os.environ.items() if not SECRET_ENV.search(k)}
    env.pop("ELECTRON_RUN_AS_NODE", None)  # would start Jiwa's electron as plain Node
    if key:
        env["GEMINI_API_KEY"] = key
    return env


def _folder(value: str, name: str) -> Path:
    return Path(value).expanduser() if value.strip() else Path.home() / name


# ---------------------------------------------------------------- Jiwa
def jiwa_paths() -> tuple[Path, Path]:
    root = _folder(settings.jiwa_dir, "jiwa")
    exe = root / "node_modules" / "electron" / "dist" / ("electron.exe" if WIN else "electron")
    return root, exe


def _candidates(match) -> list[tuple[psutil.Process, str, list[str]]]:
    """Processes whose name passes `match`, with their exe and command line. The name comes from one cheap system
    snapshot; exe and command line are read only for the few that pass (reading them for all ~400 processes on a
    Windows PC took 0.2 s idle and several seconds under load, on every status check)."""
    out = []
    for p in psutil.process_iter(["name"]):
        if not match((p.info.get("name") or "").lower()):
            continue
        try:
            out.append((p, p.exe(), p.cmdline()))
        except psutil.Error:
            continue
    return out


def _jiwa_main() -> list[psutil.Process]:
    """Jiwa's main process (electron from Jiwa's folder without --type=, which marks its helper processes)."""
    target = os.path.normcase(str(jiwa_paths()[1]))
    name = os.path.basename(target).lower()
    return [p for p, exe, cmd in _candidates(lambda n: n == name)
            if exe and os.path.normcase(exe) == target and not any(a.startswith("--type=") for a in cmd)]


def jiwa_status() -> dict:
    root, exe = jiwa_paths()
    installed = exe.is_file() and (root / "package.json").is_file()
    main = _jiwa_main() if installed else []
    said = (_jiwa_talk("status") or {}) if main else {}
    task = said.get("task") or None
    return {"installed": installed, "dir": str(root), "running": bool(main), "pid": main[0].pid if main else None,
            "key": bool(gemini_key()), "instant": said.get("ok") is True, "asking": bool(said.get("review")),
            "bar": said.get("bar"),  # the floating bar is on screen; None when this Jiwa cannot say
            "task": {k: task.get(k) for k in ("id", "state", "text", "ms")} if task else None}


def _windows_user() -> str:
    """The name Node's os.userInfo() gives Jiwa (GetUserNameW), which its command pipe is named after."""
    import ctypes

    buf, size = ctypes.create_unicode_buffer(257), ctypes.c_ulong(257)
    if ctypes.windll.advapi32.GetUserNameW(buf, ctypes.byref(size)):
        return buf.value
    return os.environ.get("USERNAME", "")


def _jiwa_talk(op: str, text: str = "") -> dict | None:
    """Ask the running Jiwa something over its named pipe and return its answer: milliseconds, where starting a second
    Electron process to deliver it takes about 6 s on this PC. None when Jiwa is not running (or is an older copy
    without the pipe). "status" says what Jiwa is doing and how the last command sent this way ended."""
    if not WIN:
        return None
    name = r"\\.\pipe\jiwa-commands-" + re.sub(r"[^\w.-]", "_", _windows_user())
    try:
        with open(name, "r+b", buffering=0) as pipe:
            pipe.write((json.dumps({"op": op, "text": text}) + "\n").encode("utf-8"))
            reply = pipe.readline()
        answer = json.loads(reply)
        return answer if isinstance(answer, dict) else None
    except (OSError, ValueError):
        return None


def _jiwa_pipe(op: str, text: str = "") -> bool:
    """True when the running Jiwa took the command; False means the caller should launch it instead."""
    return (_jiwa_talk(op, text) or {}).get("ok") is True


# Loaded into Jiwa when it starts: the named pipe below. It lives here, so downloading Jiwa again never removes it.
JIWA_LINK = Path(__file__).with_name("jiwa_link.js")


def _jiwa_launch(*flags: str) -> None:
    root, exe = jiwa_paths()
    if not (exe.is_file() and (root / "package.json").is_file()):
        raise AgentError(f"Jiwa is not installed in {root}. Clone it there and run npm install, or set JIWA_DIR.", 404)
    link = ["-r", str(JIWA_LINK)] if WIN and JIWA_LINK.is_file() else []
    try:
        subprocess.Popen([str(exe), *link, str(root), *flags], cwd=str(root), env=child_env(gemini_key()),
                         stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                         creationflags=_DETACHED, close_fds=True)
    except OSError as exc:
        raise AgentError(f"Jiwa could not start: {exc.strerror or exc}", 500) from exc


def jiwa_open() -> dict:
    """Start Jiwa, or bring its window to the front when it already runs."""
    if not _jiwa_pipe("open"):
        _jiwa_launch()
    return {"ok": True, "message": "Jiwa is opening."}


_JIWA_ENDED = {"done", "answered", "failed", "stopped"}


def _jiwa_follow(task_id, wait: float) -> dict | None:
    """Watch the command Jiwa just took for up to `wait` seconds. Its instant engine finishes most commands in well
    under a second, so the page can show the real outcome and time instead of only "sent". None while it still runs
    (the AI path, or an app that takes Windows longer to open)."""
    if not isinstance(task_id, int):
        return None
    deadline = time.monotonic() + max(0.0, wait)
    while True:
        task = (_jiwa_talk("status") or {}).get("task") or {}
        if task.get("id") == task_id and task.get("state") in _JIWA_ENDED:
            return {k: task.get(k) for k in ("state", "text", "ms", "instant")}
        if task.get("id") not in (None, task_id) or time.monotonic() >= deadline:
            return None
        time.sleep(0.04)


def jiwa_command(text: str, wait: float = 1.5) -> dict:
    """Run a command in Jiwa as if it was typed in its bar (Jiwa starts first if it is closed), and report how it ended
    when that takes less than `wait` seconds."""
    text = " ".join(text.split())
    if not text:
        raise AgentError("Type a command for Jiwa.", 422)
    encoded = base64.urlsafe_b64encode(text.encode("utf-8")).decode("ascii").rstrip("=")
    answer = _jiwa_talk("do", text) or {}
    if answer.get("ok") is not True:
        _jiwa_launch(f"--jiwa-do={encoded}")
        return {"ok": True, "message": f"Sent to Jiwa: {text}", "task": None}
    task = _jiwa_follow(answer.get("id"), wait)
    if not task:
        return {"ok": True, "message": f"Jiwa is working on: {text}", "task": {"state": "running", "id": answer.get("id")}}
    ms = task.get("ms")
    took = f" in {ms} ms" if isinstance(ms, int) and ms < 1000 else (f" in {ms / 1000:.1f} s" if isinstance(ms, int) else "")
    word = {"done": "Done", "answered": "Jiwa replied", "failed": "Did not work", "stopped": "Stopped"}[task["state"]]
    detail = f": {task['text']}" if task.get("text") and task["state"] != "done" else ""
    return {"ok": True, "message": f"{word}{took}{detail}", "task": task}


_woke = {"at": 0.0}
# "Hey SkyDive, ..." / "Jiwa, ...": the assistant's name is not part of the task
# Questions and writing: the AI answers these, so they never wait for a closed Jiwa to start ("what time is it" may).
_ASKS = re.compile(
    r"^(?:please\s+)?(?:hi|hello|hey|thanks?|explain|describe|define|why|how|who|which|when|where|tell|give|write|draft|plan|"
    r"research|compare|summari[sz]e|translate|analy[sz]e|suggest|recommend|create|build|make|fix|debug|solve|calculate|teach|"
    r"are|is|do|does|can|could|should|would|what(?!\s+(?:time|day|date)\b))\b", re.I)
_one_at_a_time = threading.Lock()  # Jiwa does one command at a time; a second one would take over from the first
_WAKE = re.compile(r"^(?:(?:hey|hi|ok|okay)\s+)?(?:sky ?dive|sky ?drive|skydiving|jiwa|jeeva)\b[\s,.:!-]*", re.I)


def _jiwa_wake(wait: float = 15.0) -> bool:
    """Jiwa is installed but not running (closed, or the PC just started): start it in the tray, as at sign-in, and
    wait for its command pipe. At most one try a minute, so a broken install never starts Electron again and again.
    When it was started a moment ago and is still loading, this waits for that start."""
    if not WIN:
        return False
    age = time.monotonic() - _woke["at"]
    if age >= wait:
        if age < 60:
            return False
        root, exe = jiwa_paths()
        if not (exe.is_file() and (root / "package.json").is_file()) or _jiwa_main():
            return False
        _woke["at"] = time.monotonic()
        try:
            _jiwa_launch("--login")
        except AgentError:
            return False
    deadline = _woke["at"] + wait
    while time.monotonic() < deadline:
        if _jiwa_pipe("ping"):
            return True
        time.sleep(0.25)
    return False


def jiwa_instant(text: str, wait: float = 4.0) -> dict | None:
    """Do a request on this PC when Jiwa's instant engine understands EVERY step of it ("wifi settings kholo",
    "open chrome and search X", "notepad kholo aur hello likho"), and say how it really ended. None when Jiwa is not
    running or a step needs judgement: the caller then asks the AI. Used by the SkyDive page through the local API
    and, for the online site, through the PC bridge."""
    text = _WAKE.sub("", " ".join((text or "").split()), count=1).strip()[:600]
    if not text:
        return None
    # a question goes straight to the AI while a PC command is still running; another PC command waits its turn
    if not _one_at_a_time.acquire(blocking=not _ASKS.match(text)):
        return None
    try:
        return _jiwa_instant(text, wait)
    finally:
        _one_at_a_time.release()


_OPEN_TYPE = re.compile(r"(.+?)\s+(?:ko\s+)?(?:kholo|khol do|kholkar)(?:\s+(?:aur|or|phir|and))?\s+(?:(?:usme|usmein|isme)\s+)?"
                        r"(.+?)\s+(?:likho|likh do|type karo|type kar do)[.!।]?", re.I)


def _plain_english(text: str) -> str:
    """"Notepad kholo aur hello likho" -> "open Notepad and type hello": Jiwa's instant engine knows only the English
    form, so the Hinglish one used to wait for its AI."""
    m = _OPEN_TYPE.fullmatch(text)
    return f"open {m[1]} and type {m[2]}" if m else text


def _jiwa_instant(text: str, wait: float) -> dict | None:
    text = _plain_english(text)
    from . import pc_quick  # it uses the ULTRON controls, which load a lot the PC bridge may not need

    if done := pc_quick.run(text):  # volume, settings pages, sites, the time: no other program needed
        return done
    plan = _jiwa_talk("plan", text)
    if plan is None:
        if _ASKS.match(text):
            threading.Thread(target=_jiwa_wake, name="jiwa-wake", daemon=True).start()  # ready for the next request
            return None
        if _jiwa_wake():
            plan = _jiwa_talk("plan", text)
    plan = plan or {}
    steps = plan.get("steps") if plan.get("ok") and plan.get("instant") else None
    if not steps or not isinstance(steps, list):
        return None
    steps = [str(s) for s in steps[:8]]
    try:
        out = jiwa_command(text, wait=wait)
    except AgentError as exc:
        return {"reply": f"I could not hand that to Jiwa: {exc}", "status": "failed", "steps": steps}
    task = out.get("task") or {}
    state, said, ms = task.get("state"), (task.get("text") or "").strip(), task.get("ms")
    took = (f" in {ms} ms" if ms < 1000 else f" in {ms / 1000:.1f} s") if isinstance(ms, int) else ""
    listed = "\n".join(f"{i}. {s}" for i, s in enumerate(steps, 1))
    if state == "answered" and said:
        return {"reply": said, "status": "ok", "steps": steps, "ms": ms}
    if state == "done":
        plain = not said or said.startswith("Done")
        reply = f"Done on your PC{took}." if plain else said
        if len(steps) > 1 or plain:
            reply += f"\n\n{listed}"
        return {"reply": reply, "status": "ok", "steps": steps, "ms": ms}
    if state == "running":
        return {"reply": f"Working on it on your PC:\n\n{listed}", "status": "pending", "steps": steps}
    if state == "stopped":
        return {"reply": "Stopped: you took over the keyboard or mouse, so Jiwa let go.", "status": "failed",
                "steps": steps}
    return {"reply": f"That did not work on your PC{': ' + said if said else '.'}", "status": "failed", "steps": steps}


def jiwa_wake() -> dict:
    """Start Jiwa quietly in the tray, so the first PC command does not wait for it. Nothing happens when it runs."""
    if _jiwa_pipe("ping"):
        return {"ok": True, "running": True, "message": "Jiwa is running."}
    root, exe = jiwa_paths()
    if not (exe.is_file() and (root / "package.json").is_file()):
        return {"ok": False, "running": False, "message": "The Jiwa desktop app is not installed on this PC."}
    up = _jiwa_wake()
    return {"ok": True, "running": up, "message": "Jiwa is ready." if up else "Jiwa is still starting."}


def jiwa_listen() -> dict:
    if not _jiwa_pipe("listen"):
        _jiwa_launch("--jiwa-listen")
    return {"ok": True, "message": "Jiwa is listening. Speak your command."}


def jiwa_settings() -> dict:
    if not _jiwa_pipe("settings"):
        _jiwa_launch("--settings")
    return {"ok": True, "message": "Jiwa settings are open."}


def jiwa_bar() -> dict:
    """Show or hide Jiwa's floating bar, like the switch in its own window."""
    answer = _jiwa_talk("bar")
    if answer is None:
        raise AgentError("Jiwa is closed. Open it first.", 409)
    if answer.get("ok") is not True:  # started before this switch existed, or still loading
        raise AgentError("Close Jiwa and open it again once, then this switch works.", 409)
    return {"ok": True, "message": "Floating bar switched."}


def jiwa_stop() -> dict:
    """Stop what Jiwa is doing right now (its own Esc / Stop), without closing it."""
    if not _jiwa_main():
        return {"ok": True, "message": "Jiwa is not running."}
    if not _jiwa_pipe("stop"):
        _jiwa_launch("--stop")
    return {"ok": True, "message": "Jiwa stopped."}


def jiwa_close(wait: float = 8.0) -> dict:
    main = _jiwa_main()
    if not main:
        return {"ok": True, "message": "Jiwa is not running."}
    if not _jiwa_pipe("quit"):
        _jiwa_launch("--jiwa-quit")
    deadline = time.monotonic() + wait
    while time.monotonic() < deadline and _jiwa_main():
        time.sleep(0.25)
    left = _jiwa_main()
    for p in left:  # did not quit in time: end it and its helpers
        try:
            for child in p.children(recursive=True):
                child.kill()
            p.kill()
        except psutil.Error:
            pass
    psutil.wait_procs(left, timeout=3)  # really gone, so it can be started again at once
    return {"ok": True, "message": "Jiwa was closed." if not left else "Jiwa did not answer, so it was ended."}


# ---------------------------------------------------------------- Freefall: models
def freefall_paths() -> tuple[Path, Path]:
    root = _folder(settings.freefall_dir, "freefall")
    py = root / ".venv" / ("Scripts/python.exe" if WIN else "bin/python")
    return root, py


_models: dict = {"fp": "", "at": 0.0, "planner": "", "careful": "", "stt": ""}


@functools.cache
def _test_picture() -> str:
    """A drawn window the size of a real screenshot: how fast a model reads a screen can't be told from text alone."""
    from PIL import Image, ImageDraw

    im = Image.new("RGB", (1280, 720), "#2b5d8a")
    d = ImageDraw.Draw(im)
    d.rectangle((300, 120, 900, 560), fill="white")
    d.rectangle((700, 500, 780, 540), fill="#0a64c8")
    d.text((725, 514), "Save", fill="white")
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=70)
    return base64.b64encode(buf.getvalue()).decode()


def _least_thinking(model: str) -> dict:
    """The lowest thinking setting each model takes, the same one Freefall uses while it works."""
    version = re.search(r"gemini-(\d+)(?:\.(\d+))?", model)
    v = (int(version[1]), int(version[2] or 0)) if version else (2, 0)
    if v < (3, 0):
        return {"thinkingBudget": 0}
    return {"thinkingLevel": "low" if v >= (3, 8) and "lite" not in model else "minimal"}


async def _probe(client: httpx.AsyncClient, key: str, model: str) -> tuple[int, float]:
    """(HTTP status, seconds) for one look at a screen; status 0 when it did not answer in time."""
    body = {"contents": [{"role": "user", "parts": [
                {"inline_data": {"mime_type": "image/jpeg", "data": _test_picture()}},
                {"text": "Reply with one word: the text on the blue button."}]}],
            "generationConfig": {"maxOutputTokens": 256, "thinkingConfig": _least_thinking(model)}}
    began = time.monotonic()
    try:
        r = await client.post(f"{GEMINI_API}/{model}:generateContent", json=body, headers={"x-goog-api-key": key})
        return r.status_code, time.monotonic() - began
    except httpx.HTTPError:
        return 0, time.monotonic() - began


async def _measure(client: httpx.AsyncClient, key: str, model: str) -> tuple[set[int], float | None]:
    """Two looks at once; the slower one counts, because one quick answer from a busy model proves little."""
    both = await asyncio.gather(_probe(client, key, model), _probe(client, key, model))
    codes = {code for code, _ in both}
    return codes, max(t for _, t in both) if codes == {200} else None


def _choose(took: dict[str, float], names, limit: float) -> str:
    """The first of `names` (best first) that answers within `limit`, else the quickest one."""
    ready = [n for n in names if n in took]
    return next((n for n in ready if took[n] <= limit), min(ready, key=took.get) if ready else "")


_warming: asyncio.Task | None = None


def models_fresh(key: str) -> bool:
    fp = hashlib.sha256(key.encode()).hexdigest()[:16]
    return bool(_models["fp"] == fp and time.time() - _models["at"] < MODEL_TTL and _models["planner"])


async def _warm(key: str) -> None:
    try:
        await pick_models(key)
    except Exception:  # noqa: BLE001 - a background check; the run itself reports the real error
        pass


def warm_models(key: str) -> None:
    """Check the Gemini models in the background as soon as the Freefall page is open, so pressing Run does not
    wait up to 25 s per model for that check."""
    global _warming
    if not key or models_fresh(key) or (_warming and not _warming.done()):
        return
    try:
        _warming = asyncio.get_running_loop().create_task(_warm(key))
    except RuntimeError:  # no event loop in this thread
        _warming = None


async def pick_models(key: str, refresh: bool = False) -> dict:
    """The planner and speech models this key may use, checked once and kept for MODEL_TTL."""
    fp = hashlib.sha256(key.encode()).hexdigest()[:16]
    warming = _warming
    if not refresh and warming is not asyncio.current_task() and _models["fp"] == fp and _models["at"] and _models["planner"]:
        return dict(_models)  # measured before: good enough while the page's background check measures again
    if not refresh and warming and not warming.done() and warming is not asyncio.current_task():
        await asyncio.shield(warming)  # the background check is already on it
    if models_fresh(key) and not refresh:
        return dict(_models)
    names = list(dict.fromkeys((*PLANNER_PREFS, *STT_PREFS)))
    async with httpx.AsyncClient(timeout=PROBE_WAIT) as client:  # slower than this is too slow to drive a screen
        results = await asyncio.gather(*(_measure(client, key, n) for n in names))
    seen = set().union(*(codes for codes, _ in results))
    took = {n: t for n, (_, t) in zip(names, results, strict=True) if t is not None}
    planner = _choose(took, PLANNER_PREFS, FAST_SECONDS)
    if not planner:
        if 429 in seen:
            raise AgentError("Your Gemini key has used up its free limit for now. Try again later.", 429)
        if not seen - {0, 500, 502, 503, 504}:
            raise AgentError("Google Gemini did not answer in time. It may be busy: try again in a minute.", 502)
        raise AgentError("Your Gemini key was refused. Connect a working key on the AI Models page.", 502)
    careful = _choose(took, PLANNER_PREFS, CAREFUL_SECONDS)
    stt = next((n for n in STT_PREFS if n in took), planner)
    _models.update(fp=fp, at=time.time(), planner=planner, careful=careful, stt=stt)
    return dict(_models)


def planner_for(models: dict, speed: str) -> str:
    return (models.get("careful") if speed == "careful" else "") or models["planner"]


# ---------------------------------------------------------------- Freefall: runs
def _kind(text: str) -> str:
    """A short label for one line of Freefall's log, so the page can show the story and hide the plumbing."""
    if text.startswith("result:"):
        return "result"
    if text.startswith(("say:", "task:", "heard:", "you said:")):
        return "say"
    if text.startswith("turn "):
        return "turn"
    if text.startswith("cmd "):
        return "cmd"
    if text.startswith(("posted", "would post")) or text.startswith(("  posted", "  would post")):
        return "post"
    if text.lstrip().startswith(("gate:", "step_done")):
        return "detail"
    if text.startswith(("[confirm]", "› ")):
        return "confirm"
    low = text.lower()
    if "error" in low or "traceback" in low or "refusing" in low or "failed" in low:
        return "error"
    return "info"


@dataclass
class Run:
    task: str
    live: bool
    voice: bool
    planner: str
    stt: str
    id: str = field(default_factory=lambda: uuid.uuid4().hex[:10])
    started: float = field(default_factory=time.time)
    proc: subprocess.Popen | None = None
    lines: deque = field(default_factory=lambda: deque(maxlen=MAX_LINES))
    count: int = 0
    partial: str = ""
    confirm: dict | None = None
    ended: float | None = None
    code: int | None = None
    stopped: bool = False
    result: str = ""
    report: bool = False  # inside the timing report Freefall prints at the end
    lock: threading.Lock = field(default_factory=threading.Lock)

    def add(self, raw: str) -> None:
        text = ANSI.sub("", raw).rstrip()
        if not text.strip():
            return
        m = STAMP.match(text)
        at = float(m.group(1)) if m else None
        text = text[m.end():] if m else text
        self.count += 1
        self.report = self.report or text.startswith("Per-action clocks")
        kind = "detail" if self.report or text.startswith(("capture:", "log:")) else _kind(text)
        if kind == "result":
            self.result = text.removeprefix("result:").strip()
        self.lines.append({"n": self.count, "t": at, "kind": kind, "text": text})

    def feed(self, chunk: str) -> None:
        with self.lock:
            self.partial += chunk.replace("\r\n", "\n").replace("\r", "\n")
            *done, self.partial = self.partial.split("\n")
            for line in done:
                self.add(line)
            m = CONFIRM.search(ANSI.sub("", self.partial))
            if m and not self.confirm:
                self.confirm = {"text": " ".join(m.group(1).split()), "at": time.time()}

    def finish(self, code: int) -> None:
        with self.lock:
            if self.partial.strip():
                self.add(self.partial)
            self.partial = ""
            self.confirm = None
            self.code = code
            self.ended = time.time()

    @property
    def running(self) -> bool:
        return self.ended is None

    def summary(self) -> dict:
        state = "running" if self.running else "stopped" if self.stopped else "done" if self.code == 0 else "failed"
        return {"id": self.id, "task": self.task, "live": self.live, "voice": self.voice, "planner": self.planner,
                "started": self.started, "ended": self.ended, "code": self.code, "state": state,
                "result": self.result}

    def view(self, since: int = 0) -> dict:
        with self.lock:
            if self.confirm and time.time() - self.confirm["at"] > CONFIRM_SECONDS:
                self.confirm = None
                self.add("› No answer within a minute, so Freefall skipped that step.")
            lines = [ln for ln in self.lines if ln["n"] > since]
            return {**self.summary(), "lines": lines, "last": self.count,
                    "confirm": dict(self.confirm) if self.confirm else None}


_run: Run | None = None
_history: deque = deque(maxlen=MAX_HISTORY)
_lock = threading.Lock()


def _pump(run: Run) -> None:
    decode = codecs.getincrementaldecoder("utf-8")("replace")
    fd = run.proc.stdout.fileno()
    while True:
        try:
            chunk = os.read(fd, 4096)
        except OSError:
            break
        if not chunk:
            break
        run.feed(decode.decode(chunk))
    run.feed(decode.decode(b"", final=True))
    code = run.proc.wait()
    if code and any(ln["kind"] == "error" and BUSY.search(ln["text"]) for ln in list(run.lines)):
        _models["at"] = 0.0  # the model got busy or ran out: measure again before the next task
    run.finish(code)
    with _lock:
        _history.appendleft(run.summary())


def _other_runs(py: Path) -> list[psutil.Process]:
    """Freefall runs this process did not start (the local app and the PC bridge are separate processes)."""
    target = os.path.normcase(str(py))
    own = _run.proc.pid if _run and _run.proc and _run.running else None
    found = []
    for p, exe, cmd in _candidates(lambda n: n.startswith("python")):
        # the program as launched (cmdline[0]) or as resolved (exe: a venv python can resolve to the base one)
        names = {os.path.normcase(x) for x in (exe, cmd[0] if cmd else None) if x}
        if target in names and "freefall.cli" in cmd and "run" in cmd and p.pid != own:
            found.append(p)
    pids = {p.pid for p in found} | ({own} if own else set())
    # one run per top process: a Windows venv python is a launcher whose child runs the same command line
    return [p for p in found if not _has_ancestor(p, pids)]


def _has_ancestor(p: psutil.Process, pids: set[int]) -> bool:
    try:
        return any(a.pid in pids for a in p.parents())
    except psutil.Error:
        return False


def _other_run(py: Path) -> bool:
    return bool(_other_runs(py))


def _kill_tree(pid: int) -> None:
    try:
        proc = psutil.Process(pid)
        for child in proc.children(recursive=True):
            child.kill()
        proc.kill()
    except psutil.Error:
        pass


def _heard_task(run: Run) -> bool:
    with run.lock:
        return any("voice intent:" in ln["text"] for ln in run.lines)


def _voice_watch(run: Run, wait: float | None = None) -> None:
    """Freefall's microphone has no end: it listens until it hears something it takes as a command (its offline
    check only knows English command words). End a run that heard no task, so it never blocks the next one."""
    wait = VOICE_WAIT if wait is None else wait
    deadline = run.started + wait
    while run.running and time.time() < deadline:
        if _heard_task(run):
            return
        time.sleep(1)
    if run.running and not _heard_task(run):
        _end(run, f"› No task heard in {int(wait)} s, so Freefall stopped listening. Type the task, or use the "
                  "microphone and start with a command word (open, search, type...).")


def freefall_status() -> dict:
    root, py = freefall_paths()
    installed = py.is_file() and (root / "pyproject.toml").is_file()
    run = _run
    return {"installed": installed, "dir": str(root), "key": bool(gemini_key()),
            "planner": _models["planner"] or None, "careful": _models.get("careful") or None, "stt": _models["stt"] or None,
            "running": bool(run and run.running), "run": run.summary() if run else None, "history": list(_history),
            # a run the other Autopilot process (local app or PC bridge) started: shown so it can be stopped here
            "elsewhere": installed and not (run and run.running) and _other_run(py)}


def freefall_start(task: str, live: bool, voice: bool, planner: str, stt: str, key: str) -> dict:
    global _run
    root, py = freefall_paths()
    if not (py.is_file() and (root / "pyproject.toml").is_file()):
        raise AgentError(f"Freefall is not installed in {root}. Set it up there (python -m venv .venv, then "
                         "pip install -e .[voice]), or set FREEFALL_DIR.", 404)
    task = " ".join(task.split())
    if not voice and not task:
        raise AgentError("Describe the task for Freefall, or use voice.", 422)
    args = [str(py), "-u", "-m", "freefall.cli", "run", *(("--live", "--yes-live") if live else ("--dry-run",)),
            "--provider", f"gemini:{planner}", "--decider", "local", "--stt", f"gemini:{stt}"]
    args += ["--voice"] if voice else [f"--text={task}"]
    env = child_env(key) | {"PYTHONIOENCODING": "utf-8", "PYTHONUNBUFFERED": "1", "NO_COLOR": "1"}
    if not (_run and _run.running) and _other_run(py):
        raise AgentError("Freefall is already working on a task started from another Autopilot window. Stop it "
                         "there, or press Esc twice.", 409)
    with _lock:
        if _run and _run.running:
            raise AgentError("Freefall is already working on a task. Stop it first.", 409)
        run = Run(task=task or "(spoken task)", live=live, voice=voice, planner=planner, stt=stt)
        try:
            run.proc = subprocess.Popen(args, cwd=str(root), env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                        stderr=subprocess.STDOUT, bufsize=0, creationflags=_NO_WINDOW)
        except OSError as exc:
            raise AgentError(f"Freefall could not start: {exc.strerror or exc}", 500) from exc
        _run = run
    threading.Thread(target=_pump, args=(run,), name="freefall-output", daemon=True).start()
    if voice:
        threading.Thread(target=_voice_watch, args=(run,), name="freefall-voice-watch", daemon=True).start()
    return run.view()


def freefall_instant(task: str, live: bool) -> dict | None:
    """Smart route: when Jiwa's instant engine understands the whole task (open apps, type, keys, volume, sites...),
    it is done on this PC in milliseconds instead of a ~40 s screenshot-and-plan loop. Drive hands it to Jiwa; a dry
    run only shows the steps. None when Jiwa is not running or the task needs Freefall's vision planner."""
    global _run
    task = " ".join(task.split())
    if not task:
        return None
    plan = _jiwa_talk("plan", task) or {}
    steps = plan.get("steps") if plan.get("ok") and plan.get("instant") else None
    if not steps or not isinstance(steps, list):
        return None
    with _lock:
        if _run and _run.running:
            raise AgentError("Freefall is already working on a task. Stop it first.", 409)
        run = Run(task=task, live=live, voice=False, planner="instant (Jiwa)", stt="")
        _run = run
    with run.lock:
        run.add("⚡ Instant route: every step is understood on this PC, so no screenshot or AI planning is needed.")
        for i, step in enumerate(steps[:8], 1):
            run.add(f"instant {i}: {step}")
    code = 0
    if live:
        try:
            out = jiwa_command(task, wait=4.0)
            task_state = (out.get("task") or {}).get("state")
            code = 0 if task_state in ("done", "running") else 1
            note = out["message"]
        except AgentError as exc:
            code, note = 1, str(exc)
        with run.lock:
            run.add(f"result: {note}" if code == 0 else f"Instant route failed: {note}")
            if code:
                run.result = note
    else:
        with run.lock:
            run.add(f"result: Would run instantly in {len(steps)} step{'s' if len(steps) != 1 else ''}. "
                    "Press Drive to do it.")
    run.finish(code)
    with _lock:
        _history.appendleft(run.summary())
    return run.view()


def freefall_view(since: int = 0) -> dict | None:
    run = _run
    return run.view(since) if run else None


def freefall_answer(yes: bool) -> dict:
    run = _run
    if not run or not run.running:
        raise AgentError("Freefall is not running.", 409)
    with run.lock:
        if not run.confirm:
            raise AgentError("Freefall is not waiting for an answer.", 409)
        try:
            run.proc.stdin.write(b"y\n" if yes else b"n\n")
            run.proc.stdin.flush()
        except OSError as exc:
            raise AgentError("Freefall stopped before the answer reached it.", 409) from exc
        if run.partial.strip():
            run.add(run.partial)
            run.partial = ""
        run.add(f"› You answered {'Yes' if yes else 'No'}.")
        run.confirm = None
    return run.view()


def release_input() -> list[str]:
    """Let go of modifier keys and mouse buttons that are still down (a run stopped between press and release)."""
    if not WIN:
        return []
    import ctypes

    user32 = ctypes.windll.user32
    released = []
    keys = {0x10: "Shift", 0x11: "Ctrl", 0x12: "Alt", 0x5B: "Win", 0x5C: "Win", 0xA0: "Shift", 0xA1: "Shift",
            0xA2: "Ctrl", 0xA3: "Ctrl", 0xA4: "Alt", 0xA5: "Alt"}
    for vk, name in keys.items():
        if user32.GetAsyncKeyState(vk) & 0x8000:
            user32.keybd_event(vk, 0, 0x0002, 0)  # KEYEVENTF_KEYUP
            released.append(name)
    for vk, up, name in ((0x01, 0x0004, "left button"), (0x02, 0x0010, "right button"),
                         (0x04, 0x0040, "middle button")):
        if user32.GetAsyncKeyState(vk) & 0x8000:
            user32.mouse_event(up, 0, 0, 0, 0)
            released.append(name)
    return sorted(set(released))


def _end(run: Run, note: str) -> None:
    run.stopped = True
    _kill_tree(run.proc.pid)
    try:
        run.proc.wait(timeout=10)
    except subprocess.TimeoutExpired:
        pass
    released = release_input()
    with run.lock:
        run.add(note + (f" Released: {', '.join(released)}." if released else ""))


def freefall_stop() -> dict:
    run = _run
    if not run or not run.running:
        others = _other_runs(freefall_paths()[1])
        if not others:
            raise AgentError("Freefall is not running.", 409)
        for p in others:  # started from the other Autopilot process: stop it from here too
            _kill_tree(p.pid)
        psutil.wait_procs(others, timeout=10)
        released = release_input()
        return {"stopped_elsewhere": len(others), "released": released}
    _end(run, "› Stopped from Autopilot.")
    return run.view()
