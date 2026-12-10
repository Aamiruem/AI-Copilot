"""ULTRON Workspace Matrix: mood- and intent-aware workstation setups, triggered in English or Hinglish.

A mode is a fixed list of steps (apps from the allow-list, web pages, volume, brightness, power plan, room lighting).
`plan()` says, step by step, what can run here and why not when it can't. `engage()` runs only the steps the user
confirmed from that plan. Nothing outside these step types can run.
"""
from __future__ import annotations

import re
import webbrowser

from ..jarvis import computer
from . import genesis, system

MODES: dict[str, dict] = {
    "coding": {
        "name": "Developer Matrix", "hud": "CODE", "scene": "cyan",
        "about": "VS Code and a terminal, GitHub, a lo-fi stream, 35% volume and focus lighting.",
        "apps": ["vscode", "terminal"],
        "urls": [("GitHub", "https://github.com"), ("Lo-fi stream", "https://www.youtube.com/results?search_query=lofi+coding+music")],
        "volume": 35, "brightness": None, "power": None,
        "triggers": r"\b(coding|code karna|coding ka man|developer mode|dev mode|programming)\b",
        "examples": ["Ultron, I feel like coding today", "Ultron, aaj mere coding ka man hai"],
    },
    "gaming": {
        "name": "Gaming Overdrive", "hud": "MATRIX", "scene": "crimson",
        "about": "Steam and Discord, 70% volume, 95% brightness, crimson lighting, high-performance power plan.",
        "apps": ["steam", "discord"], "urls": [],
        "volume": 70, "brightness": 95, "power": "overdrive",
        "triggers": r"\b(gaming|game mode|games? khel\w*)\b",
        "examples": ["Ultron, turn on gaming mode", "Ultron, gaming mode on karo"],
    },
    "research": {
        "name": "Research Sanctuary", "hud": "SEARCH", "scene": "amber",
        "about": "Notion or Obsidian, arXiv and Google Scholar, 25% calm audio and warm amber light.",
        "apps": ["notion", "obsidian"],
        "urls": [("arXiv", "https://arxiv.org"), ("Google Scholar", "https://scholar.google.com")],
        "volume": 25, "brightness": None, "power": None,
        "triggers": r"\b(study|studying|research|padhai|padhna|learning mode|focus mode)\b",
        "examples": ["Ultron, I need to study and research", "Ultron, aaj padhai karni hai"],
    },
    "cyber": {
        "name": "Cyber Sentry", "hud": "SENTRY", "scene": "crimson",
        "about": "A terminal and the Cyber Command monitor: detection-only audits of your own network.",
        "apps": ["terminal"], "urls": [],
        "volume": None, "brightness": None, "power": None, "view": "cyber",
        "triggers": r"\b(cyber|security (?:scan|audit)|sentry mode|security mode)\b",
        "examples": ["Ultron, cyber security audit mode", "Ultron, security scan shuru karo"],
    },
    "chill": {
        "name": "Cinema", "hud": "SONIC", "scene": "amber",
        "about": "Netflix or YouTube, 45% brightness, 55% immersive audio and cinema low-light.",
        "apps": [],
        "urls": [("Netflix", "https://www.netflix.com"), ("YouTube", "https://www.youtube.com")],
        "volume": 55, "brightness": 45, "power": None,
        "triggers": r"\b(chill|movie|cinema|film|relax mode|movie dekhni)\b",
        "examples": ["Ultron, chill mode", "Ultron, movie dekhni hai"],
    },
    "creative": {
        "name": "Creative Studio", "hud": "CODE", "scene": "daylight",
        "about": "CapCut editor, YouTube Studio, 50% monitor audio and balanced studio lighting.",
        "apps": [],
        "urls": [("CapCut editor", "https://www.capcut.com/editor"), ("YouTube Studio", "https://studio.youtube.com")],
        "volume": 50, "brightness": None, "power": "balanced", "view": "creator",
        "triggers": r"\b(video editing|content creation|creative mode|creator mode|editing setup)\b",
        "examples": ["Ultron, video editing setup", "Ultron, content creation mode"],
    },
}
# risk levels (owner's policy): low = read/open/adjust, medium = system settings; high (send, publish, delete,
# install, purchase) never appears in a mode, it always goes through an explicit approval elsewhere
RISK = {"app": "low", "url": "low", "view": "low", "volume": "low", "media": "low", "scene": "low",
        "brightness": "low", "power": "medium"}
_RX = {k: re.compile(m["triggers"], re.I) for k, m in MODES.items()}
DISENGAGE = re.compile(r"\b(normal mode|disengage|exit (?:\w+ )?mode|mode off|band karo)\b", re.I)


def match(text: str) -> str | None:
    for key, rx in _RX.items():
        if rx.search(text):
            return key
    return None


def plan(key: str, client_host: str | None) -> dict:
    m = MODES[key]
    pc = computer.access(client_host)
    pc_ok = pc["enabled"]
    why_pc = pc["reason"]
    light = genesis.status()
    steps: list[dict] = []
    for app in m["apps"]:
        steps.append({"id": f"app:{app}", "kind": "app", "label": f"Open {app}", "ok": pc_ok, "why": why_pc})
    for label, url in m["urls"]:
        # on this PC the backend opens it; elsewhere the browser opens it from the page
        steps.append({"id": f"url:{url}", "kind": "url", "label": f"Open {label}", "url": url, "ok": True,
                      "where": "pc" if pc_ok else "browser"})
    if m["volume"] is not None:
        steps.append({"id": f"volume:{m['volume']}", "kind": "volume", "label": f"Volume {m['volume']}%",
                      "ok": pc_ok, "why": why_pc})
    if m["brightness"] is not None:
        steps.append({"id": f"brightness:{m['brightness']}", "kind": "brightness",
                      "label": f"Brightness {m['brightness']}%", "ok": pc_ok, "why": why_pc})
    if m["power"]:
        steps.append({"id": f"power:{m['power']}", "kind": "power", "label": {
            "overdrive": "High-performance power plan", "balanced": "Balanced power plan"}[m["power"]],
            "ok": pc_ok, "why": why_pc})
    steps.append({"id": f"scene:{m['scene']}", "kind": "scene", "label": f"Room lighting: {m['scene']}",
                  "ok": light["connected"], "why": light["reason"]})
    if m.get("view"):
        steps.append({"id": f"view:{m['view']}", "kind": "view", "label": f"Open the {m['view']} page", "ok": True,
                      "view": m["view"]})
    for s in steps:
        s["risk"] = RISK.get(s["kind"], "low")
    return {"mode": key, "name": m["name"], "hud": m["hud"], "about": m["about"], "steps": steps,
            "examples": m["examples"], "pc": pc_ok}


def engage(key: str, step_ids: list[str], client_host: str | None) -> dict:
    """Run the confirmed steps of a mode's plan. Steps not in the plan are ignored."""
    from ..services import control

    p = plan(key, client_host)
    if control.is_halted():
        return {"mode": key, "name": p["name"], "hud": p["hud"], "results": [], "client": [],
                "summary": "Emergency stop is on: nothing was changed. Resume operations in the Control Center."}
    wanted = set(step_ids)
    results, client = [], []
    for s in p["steps"]:
        if s["id"] not in wanted:
            continue
        if not s["ok"]:
            results.append({**s, "status": "skipped", "detail": s.get("why", "")})
            continue
        try:
            detail = run_step(s, client_host)
            if detail is None:  # the page does it (open a tab / navigate)
                client.append(s)
                detail = "Opened in your browser." if s["kind"] == "url" else "Opening."
            results.append({**s, "status": "done", "detail": detail})
        except Exception as exc:  # noqa: BLE001 - each step reports honestly; the rest still run
            results.append({**s, "status": "failed", "detail": str(exc)[:200]})
    done = sum(r["status"] == "done" for r in results)
    return {"mode": key, "name": p["name"], "hud": p["hud"], "results": results, "client": client,
            "summary": f"{p['name']} engaged: {done} of {len(results)} steps done."}


def run_step(s: dict, client_host: str | None) -> str | None:
    """Execute one validated step. Returns None when the page has to do it (open a tab, go to a view)."""
    kind, arg = s["kind"], s["id"].split(":", 1)[1]
    if kind == "app":
        system.require(client_host)
        try:
            computer.launch(arg)
        except OSError as exc:
            raise system.SystemError_(f"{arg} doesn't seem to be installed.") from exc
        return f"Opened {arg}."
    if kind == "url":
        if s.get("where") == "pc":
            webbrowser.open(s["url"])
            return "Opened on this PC."
        return None
    if kind == "volume":
        system.require(client_host)
        return system.set_volume(int(arg))
    if kind == "brightness":
        system.require(client_host)
        return system.set_brightness(int(arg))
    if kind == "power":
        system.require(client_host)
        return system.power_plan(arg)
    if kind == "media":
        system.require(client_host)
        return system.media(arg)
    if kind == "scene":
        return genesis.scene(arg)
    if kind == "view":
        return None
    raise system.SystemError_("Unknown step.")


def catalog() -> list[dict]:
    return [{"key": k, "name": m["name"], "hud": m["hud"], "about": m["about"], "examples": m["examples"]}
            for k, m in MODES.items()]
