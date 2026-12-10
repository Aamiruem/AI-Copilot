"""The Forge (ULTRON's safe take on "self-evolution"): build new voice tools out of existing, allow-listed steps.

"Ultron, create a tool called launch sequence that opens VS Code, GitHub and Spotify with volume 40 and cyan lights"
becomes a saved macro of five steps that runs when you say "launch sequence". Nothing here writes, generates or runs
code: a macro is data, every step is validated against the allow-lists on save and again on run, and each step runs
through the same executor as the Workspace Matrix (same computer-control gate).
"""
from __future__ import annotations

import re
import sys
from urllib.parse import urlparse

from sqlalchemy.orm import Session

from ..jarvis import computer
from ..models import UltronMacro, dumps, iso, loads, now_utc
from . import genesis, matrix, system

SITES = {
    "github": "https://github.com", "youtube": "https://www.youtube.com", "gmail": "https://mail.google.com",
    "chatgpt": "https://chatgpt.com", "netflix": "https://www.netflix.com", "linkedin": "https://www.linkedin.com",
    "stackoverflow": "https://stackoverflow.com", "stack overflow": "https://stackoverflow.com",
    "arxiv": "https://arxiv.org", "google scholar": "https://scholar.google.com", "leetcode": "https://leetcode.com",
    "kaggle": "https://www.kaggle.com", "google calendar": "https://calendar.google.com",
    "google drive": "https://drive.google.com", "whatsapp web": "https://web.whatsapp.com",
    "spotify web": "https://open.spotify.com", "youtube music": "https://music.youtube.com",
}
APP_WORDS = {"vs code": "vscode", "vscode": "vscode", "visual studio code": "vscode", "terminal": "terminal",
             "command prompt": "cmd", "steam": "steam", "discord": "discord", "notion": "notion",
             "obsidian": "obsidian", "spotify": "spotify", "calculator": "calculator", "notepad": "notepad",
             "file explorer": "explorer", "explorer": "explorer", "paint": "paint", "task manager": "taskmgr",
             "settings": "settings", "browser": "browser"}
MEDIA_WORDS = {"play music": "media_play_pause", "pause music": "media_play_pause", "next track": "media_next",
               "next song": "media_next", "previous track": "media_prev", "mute": "volume_mute"}
VIEWS = {"jarvis", "ultron", "life-home", "life", "life-calendar", "life-agents", "cyber", "creator", "crm",
         "knowledge", "chat", "altron"}
KINDS = ("app", "url", "volume", "brightness", "power", "media", "scene", "mode", "view")
PC_KINDS = {"app", "volume", "brightness", "power", "media"}
MAX_STEPS = 12


class ForgeError(ValueError):
    pass


def _label(kind: str, arg: str) -> str:
    return {"app": f"Open {arg}", "url": f"Open {urlparse(arg).netloc or arg}", "volume": f"Volume {arg}%",
            "brightness": f"Brightness {arg}%", "power": f"{arg.capitalize()} power plan",
            "media": arg.replace("media_", "").replace("_", " ").capitalize(), "scene": f"Lighting: {arg}",
            "mode": f"Engage {matrix.MODES[arg]['name']}" if arg in matrix.MODES else arg,
            "view": f"Open the {arg} page"}[kind]


def clean_step(raw: dict) -> dict:
    """Validate one step against the allow-lists. Raises ForgeError for anything not allowed."""
    kind = str(raw.get("kind", ""))
    arg = str(raw.get("arg", "")).strip()
    if kind not in KINDS:
        raise ForgeError(f"Step type “{kind}” isn't allowed.")
    if kind == "app":
        plat = "win32" if sys.platform == "win32" else "darwin" if sys.platform == "darwin" else "linux"
        if arg not in computer.APPS["win32"] and arg not in computer.APPS[plat]:
            raise ForgeError(f"“{arg}” isn't on the app allow-list.")
    elif kind == "url":
        u = urlparse(arg)
        if u.scheme != "https" or not u.netloc or len(arg) > 300:
            raise ForgeError("Only https:// web addresses can be opened.")
    elif kind in ("volume", "brightness"):
        if not arg.isdigit() or not 0 <= int(arg) <= 100:
            raise ForgeError(f"{kind.capitalize()} must be 0-100.")
        arg = str(int(arg))
    elif kind == "power" and arg not in system.POWER_PLANS:
        raise ForgeError("Power plan must be overdrive, balanced or saver.")
    elif kind == "media" and arg not in ("media_next", "media_prev", "media_play_pause", "volume_mute"):
        raise ForgeError("Unknown media action.")
    elif kind == "scene" and arg not in genesis.SCENES:
        raise ForgeError(f"Lighting must be one of: {', '.join(genesis.SCENES)}.")
    elif kind == "mode" and arg not in matrix.MODES:
        raise ForgeError(f"Mode must be one of: {', '.join(matrix.MODES)}.")
    elif kind == "view" and arg not in VIEWS:
        raise ForgeError("That page can't be opened from a macro.")
    return {"kind": kind, "arg": arg, "label": _label(kind, arg), "risk": matrix.RISK.get(kind, "low")}


def parse(text: str) -> list[dict]:
    """Read allow-listed steps out of a plain-language description, in the order they were mentioned."""
    low = " " + text.lower() + " "
    found: list[tuple[int, dict]] = []
    taken: list[tuple[int, int]] = []

    def add(pos: int, end: int, kind: str, arg: str) -> None:
        if any(a <= pos < b for a, b in taken):
            return
        taken.append((pos, end))
        found.append((pos, {"kind": kind, "arg": arg}))

    for m in re.finditer(r"https://[^\s,]+", text):
        add(m.start() + 1, m.end() + 1, "url", m.group(0).rstrip(".)"))
    for word, url in sorted(SITES.items(), key=lambda kv: -len(kv[0])):
        for m in re.finditer(rf"\b{re.escape(word)}\b", low):
            add(m.start(), m.end(), "url", url)
    for word, media in MEDIA_WORDS.items():
        for m in re.finditer(rf"\b{re.escape(word)}\b", low):
            add(m.start(), m.end(), "media", media)
    for word, app in sorted(APP_WORDS.items(), key=lambda kv: -len(kv[0])):
        for m in re.finditer(rf"\b{re.escape(word)}\b", low):
            add(m.start(), m.end(), "app", app)
    for m in re.finditer(r"\b(volume|brightness)\s*(?:to|at|=)?\s*(\d{1,3})\s*%?", low):
        add(m.start(), m.end(), m.group(1), m.group(2))
    for m in re.finditer(r"\b(crimson|cyan|amber|stealth|daylight)\b(?:\s+(?:lights?|lighting|scene))?", low):
        add(m.start(), m.end(), "scene", m.group(1))
    for m in re.finditer(r"\b(overdrive|high performance|power saver|balanced power)\b", low):
        add(m.start(), m.end(), "power",
            {"overdrive": "overdrive", "high performance": "overdrive", "power saver": "saver"}.get(m.group(1),
                                                                                                    "balanced"))
    for key in matrix.MODES:
        for m in re.finditer(rf"\b{key} mode\b", low):
            add(m.start(), m.end(), "mode", key)
    found.sort(key=lambda p: p[0])
    out, seen = [], set()
    for _, s in found:
        sig = (s["kind"], s["arg"])
        if sig not in seen:
            seen.add(sig)
            out.append(clean_step(s))
    return out[:MAX_STEPS]


COMPOSE = re.compile(
    r"\b(?:create|make|build|forge|banao|bana do)\s+(?:a\s+|an\s+|new\s+|ek\s+)*(?:tool|macro|command|routine|"
    r"sequence|shortcut)\s+(?:called|named|naam)?\s*[\"“']?(?P<name>[\w\s'-]{2,40}?)[\"”']?\s+"
    r"(?:that|which|to|jo|ki)\s+(?P<body>.+)$", re.I)


def compose_from_text(db: Session, uid: str, text: str) -> dict:
    m = COMPOSE.search(text)
    if not m:
        raise ForgeError("Say it like: create a tool called launch sequence that opens VS Code, GitHub and Spotify.")
    return save(db, uid, m.group("name").strip(), m.group("name").strip(), parse(m.group("body")))


def save(db: Session, uid: str, name: str, trigger: str, steps: list[dict], macro_id: str | None = None) -> dict:
    name = re.sub(r"\s+", " ", name).strip()[:60]
    trigger = re.sub(r"\s+", " ", trigger or name).strip().lower()[:120]
    if len(name) < 2:
        raise ForgeError("Give the tool a name.")
    clean = [clean_step(s) for s in steps][:MAX_STEPS]
    if not clean:
        raise ForgeError("I couldn't find any allowed steps. Name apps, sites, volume, lights or a mode.")
    if trigger in {"status report", "stop", "lock"} or matrix.match(trigger):
        raise ForgeError("That phrase is already a built-in command. Pick another trigger.")
    clash = db.query(UltronMacro).filter_by(user_id=uid, trigger=trigger).first()
    if clash and clash.id != macro_id:
        raise ForgeError(f"“{trigger}” already runs the tool {clash.name}.")
    if macro_id:
        m = db.get(UltronMacro, macro_id)
        if not m or m.user_id != uid:
            raise ForgeError("Tool not found.")
    else:
        if db.query(UltronMacro).filter_by(user_id=uid).count() >= 50:
            raise ForgeError("You have 50 tools already. Delete one first.")
        m = UltronMacro(user_id=uid)
        db.add(m)
    m.name, m.trigger, m.steps = name, trigger, dumps(clean)
    db.commit()
    return as_dict(m)


def as_dict(m: UltronMacro) -> dict:
    return {"id": m.id, "name": m.name, "trigger": m.trigger, "steps": loads(m.steps, []), "runs": m.runs,
            "last_run_at": iso(m.last_run_at), "created_at": iso(m.created_at)}


def find(db: Session, uid: str, text: str) -> UltronMacro | None:
    low = re.sub(r"[^\w\s'-]", " ", text.lower())
    low = " " + re.sub(r"\s+", " ", low).strip() + " "
    best = None
    for m in db.query(UltronMacro).filter_by(user_id=uid):
        if m.trigger and f" {m.trigger} " in low and (best is None or len(m.trigger) > len(best.trigger)):
            best = m
    return best


def run(db: Session, uid: str, macro: UltronMacro, client_host: str | None) -> dict:
    from ..services import control

    if control.is_halted():
        return {"macro": as_dict(macro), "results": [], "client": [],
                "summary": f"{macro.name}: emergency stop is on, nothing was run."}
    pc = computer.access(client_host)
    light = genesis.status()
    results, client = [], []
    for raw in loads(macro.steps, []):
        try:
            s = clean_step(raw)  # re-validated on every run
        except ForgeError as exc:
            results.append({**raw, "status": "failed", "detail": str(exc)})
            continue
        kind, arg = s["kind"], s["arg"]
        if kind == "mode":
            p = matrix.plan(arg, client_host)
            r = matrix.engage(arg, [x["id"] for x in p["steps"] if x["ok"]], client_host)
            client += r["client"]
            results.append({**s, "status": "done", "detail": r["summary"]})
            continue
        step = {**s, "id": f"{kind}:{arg}", "url": arg if kind == "url" else None,
                "where": "pc" if pc["enabled"] else "browser", "view": arg if kind == "view" else None}
        if kind in PC_KINDS and not pc["enabled"]:
            results.append({**s, "status": "skipped", "detail": pc["reason"]})
            continue
        if kind == "scene" and not light["connected"]:
            results.append({**s, "status": "skipped", "detail": light["reason"]})
            continue
        try:
            detail = matrix.run_step(step, client_host)
            if detail is None:
                client.append(step)
                detail = "Opened in your browser." if kind == "url" else "Opening."
            results.append({**s, "status": "done", "detail": detail})
        except Exception as exc:  # noqa: BLE001 - report each step honestly
            results.append({**s, "status": "failed", "detail": str(exc)[:200]})
    macro.runs += 1
    macro.last_run_at = now_utc()
    db.commit()
    done = sum(r["status"] == "done" for r in results)
    return {"macro": as_dict(macro), "results": results, "client": client,
            "summary": f"{macro.name}: {done} of {len(results)} steps done."}
