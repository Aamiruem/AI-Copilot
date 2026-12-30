"""Every app installed on this PC, by name: the same list as the Start menu. "open photoshop" finds the app and opens it
the way a click on its Start tile does, so Windows itself still asks when an app wants administrator rights.

Only apps on that list can be opened: a name is looked up, never run as a command. Documents, web links and
uninstallers that programs also put in the Start menu are left out.
"""
from __future__ import annotations

import difflib
import json
import os
import re
import subprocess
import sys
import threading
import time

FRESH = 600  # seconds; an older list is used at once and renewed behind the scenes
_LIST = ("[Console]::OutputEncoding=[Text.Encoding]::UTF8; "
         "ConvertTo-Json -Compress @(Get-StartApps | Select-Object Name,AppID)")
_NOT_APPS = re.compile(r"^(?:https?|file):|\.(?:txt|html?|url|pdf|chm|rtf|md)$", re.I)
_NOT_NAMES = re.compile(r"\bunins|\bremove\b|\bmanual\b|\bdocumentation\b|\brelease notes\b|\breadme\b|\breset preferences\b", re.I)
_VENDOR = {"microsoft", "google", "app", "application", "the", "my", "windows", "software"}
ALIASES = {
    "calc": "calculator", "vs code": "visual studio code", "vscode": "visual studio code", "code": "visual studio code",
    "explorer": "file explorer", "files": "file explorer", "file manager": "file explorer", "cmd": "command prompt",
    "power point": "powerpoint", "ppt": "powerpoint", "browser": "google chrome", "crome": "google chrome",
    "store": "microsoft store", "player": "media player", "music player": "media player", "pc settings": "settings",
}
_state: dict = {"at": 0.0, "apps": []}
_loading = threading.Lock()


def _norm(name: str) -> str:
    return " ".join(re.sub(r"[^\w+#.]+", " ", name.casefold()).split())


def _core(name: str) -> str:
    """The name without the maker: "Microsoft Edge" and "edge app" are both "edge"."""
    words = _norm(name).split()
    return " ".join(w for w in words if w not in _VENDOR) or " ".join(words)


def _read() -> list[dict]:
    out = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", _LIST], capture_output=True,
                         timeout=40, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    rows, seen = json.loads(out.stdout.decode("utf-8", "replace") or "[]"), set()
    apps = []
    for r in rows:
        name, app_id = str(r.get("Name") or "").strip(), str(r.get("AppID") or "").strip()
        if not name or not app_id or _NOT_APPS.search(app_id) or _NOT_NAMES.search(name) or _norm(name) in seen:
            continue
        seen.add(_norm(name))
        apps.append({"name": name, "id": app_id})
    return sorted(apps, key=lambda a: a["name"].casefold())


def _load(old: bool = False) -> None:
    with _loading:
        if _state["apps"] and not old and time.monotonic() - _state["at"] < FRESH:
            return
        try:
            _state["apps"] = _read() or _state["apps"]
        except (OSError, ValueError, subprocess.SubprocessError):
            pass  # keep the list there was
        _state["at"] = time.monotonic()


def installed() -> list[dict]:
    """[{name, id}] of every app; the first call reads the list, later ones answer at once."""
    if sys.platform != "win32":
        return []
    if not _state["apps"]:
        _load()
    elif time.monotonic() - _state["at"] > FRESH and not _loading.locked():
        threading.Thread(target=_load, name="pc-apps", daemon=True).start()
    return _state["apps"]


def warm() -> None:
    """Read the list behind the scenes, so the first "open ..." does not wait for it."""
    if not _state["apps"] and not _loading.locked():
        threading.Thread(target=installed, name="pc-apps", daemon=True).start()


def find(said: str) -> list[dict]:
    """The app `said` names: one entry when it is clear, a few when the name fits several, none when nothing fits."""
    apps = installed()
    want = _norm(said)
    want = ALIASES.get(want, want)
    if not want:
        return []
    for key in (_norm, _core):
        hit = [a for a in apps if key(a["name"]) == key(want)]
        if hit:
            return hit[:1]
    core = _core(want)
    starts = [a for a in apps if f"{_core(a['name'])} ".startswith(f"{core} ")]
    if len(core) >= 3 and starts:
        plain = min(starts, key=lambda a: len(a["name"]))  # "vlc": the player, not its "skinned" version
        same = all(_core(a["name"]).startswith(_core(plain["name"])) for a in starts)
        return [plain] if same else starts[:5]
    if len(core) >= 4:
        inside = [a for a in apps if f" {core} " in f" {_core(a['name'])} "]
        if inside:
            return inside[:5]
        close = difflib.get_close_matches(core, [_core(a["name"]) for a in apps], n=1, cutoff=0.84)
        return [a for a in apps if close and _core(a["name"]) == close[0]][:1]  # "photoshp", or misheard
    return []


def start(app: dict) -> None:
    os.startfile(f"shell:AppsFolder\\{app['id']}")  # type: ignore[attr-defined]  # noqa: S606 - from Windows' own list


def names() -> dict:
    return {"apps": [a["name"] for a in installed()]}
