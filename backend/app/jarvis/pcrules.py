"""What JARVIS may do on this PC: one switch for each kind of work, kept in a file on this PC.

The switches are checked where the work is done, so a closed one holds for voice, buttons and the PC bridge alike. They
only narrow what the code allows: opening one never lifts a confirmation, and there is no switch for administrator
rights, passwords or antivirus settings, because nothing in JARVIS touches those."""

from __future__ import annotations

import json
import threading

from ..config import DATA_DIR
from .computer import ControlError

FILE = DATA_DIR / "jarvis_pc_rules.json"
RULES = {
    "apps": ("Apps and windows", "Open apps, switch windows, close a program the normal way", "Closing asks first"),
    "files": ("Files", "Open, create, rename, move and copy in your own folders", "Never deletes or overwrites; can be undone"),
    "controls": ("Sound, screen and radios", "Volume, brightness, Wi-Fi, Bluetooth, music", "Switching a radio off asks first"),
    "input": ("Mouse and keyboard", "Move the arrow, click, type and press keys", "Sending, buying or deleting asks first"),
    "terminal": ("Terminal", "Commands from a fixed list, in your own projects", "Anything that changes something asks first"),
    "cleanup": ("Temporary files", "Delete temporary files nobody used for a week", "Always asks first"),
    "power": ("Power", "Lock, sleep, restart and shut down", "Everything except lock asks first"),
}
_lock = threading.Lock()


def _read() -> dict:
    try:
        d = json.loads(FILE.read_text("utf-8"))
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def _write(d: dict) -> None:
    FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp = FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(d), "utf-8")
    tmp.replace(FILE)


def allowed(rule: str) -> bool:
    return rule not in _read().get("off", [])


def check(rule: str) -> None:
    if not allowed(rule):
        raise ControlError(f"“{RULES[rule][0]}” is switched off under Permissions on the PC Intelligence page.", 403)


def status() -> dict:
    d = _read()
    return {
        "rules": [{"id": k, "label": a, "what": b, "guard": c, "on": k not in d.get("off", [])} for k, (a, b, c) in RULES.items()],
        "trusted": [{"key": k, "text": k.split("|", 1)[1], "project": v} for k, v in d.get("trusted", {}).items()],
    }


def switch(rule: str, on: bool) -> dict:
    if rule not in RULES:
        raise ControlError("There is no such permission.", 404)
    with _lock:
        d = _read()
        off = set(d.get("off", []))
        (off.discard if on else off.add)(rule)
        _write({**d, "off": sorted(off)})
    return status()


# a project's own start command is asked about once; the answer is remembered here and can be taken back
def trusted(key: str) -> bool:
    return key in _read().get("trusted", {})


def trust(key: str, project: str) -> None:
    with _lock:
        d = _read()
        _write({**d, "trusted": {**d.get("trusted", {}), key: project}})


def forget(key: str) -> dict:
    with _lock:
        d = _read()
        _write({**d, "trusted": {k: v for k, v in d.get("trusted", {}).items() if k != key}})
    return status()
