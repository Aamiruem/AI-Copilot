"""ULTRON workstation controls on the user's own Windows PC: master volume, display brightness, power plan, media
keys and locking the workstation. Every call goes through the same gate as JARVIS computer control
(JARVIS_ALLOW_COMPUTER_CONTROL=true and a loopback client), and every one is a fixed, parameter-checked operation:
nothing here runs a command built from user or model text.

Volume uses the keyboard volume keys (each press = 2 points on Windows), so it needs no extra packages: 50 presses
down reaches 0, then n/2 presses up. Brightness uses the WMI monitor brightness method (laptop panels; external
monitors usually don't support it). Power plans use the built-in powercfg aliases.
"""
from __future__ import annotations

import subprocess
import sys
import time

from ..jarvis import computer

VK = {"volume_up": 0xAF, "volume_down": 0xAE, "volume_mute": 0xAD, "media_next": 0xB0, "media_prev": 0xB1,
      "media_play_pause": 0xB3}
POWER_PLANS = {"overdrive": "SCHEME_MIN", "balanced": "SCHEME_BALANCED", "saver": "SCHEME_MAX"}
_NO_WINDOW = 0x08000000


class SystemError_(Exception):
    pass


def require(client_host: str | None) -> None:
    computer.require(client_host)
    if sys.platform != "win32":
        raise SystemError_("These controls are implemented for Windows only.")


def _key(vk: int, times: int = 1) -> None:
    import ctypes

    user32 = ctypes.windll.user32  # type: ignore[attr-defined]
    for _ in range(times):
        user32.keybd_event(vk, 0, 0, 0)
        user32.keybd_event(vk, 0, 2, 0)  # KEYEVENTF_KEYUP
        time.sleep(0.004)


def combo(*vks: int) -> None:
    """Press keys together (Windows + D) and let go of them in reverse."""
    import ctypes

    user32 = ctypes.windll.user32  # type: ignore[attr-defined]
    for vk in vks:
        user32.keybd_event(vk, 0, 0, 0)
    for vk in reversed(vks):
        user32.keybd_event(vk, 0, 2, 0)


def size_window(how: int) -> None:
    """Maximise (3), minimise (6) or restore (9) the window in front."""
    import ctypes

    user32 = ctypes.WinDLL("user32")  # its own copy, so the types below change nothing elsewhere
    user32.GetForegroundWindow.restype = ctypes.c_void_p
    user32.ShowWindowAsync.argtypes = (ctypes.c_void_p, ctypes.c_int)
    front = user32.GetForegroundWindow()
    if how not in (3, 6, 9) or not front:
        raise SystemError_("There is no window in front.")
    user32.ShowWindowAsync(front, how)


def media(action: str) -> str:
    if action not in ("media_next", "media_prev", "media_play_pause", "volume_mute"):
        raise SystemError_("Unknown media action.")
    _key(VK[action])
    return {"media_next": "Next track.", "media_prev": "Previous track.", "media_play_pause": "Play / pause.",
            "volume_mute": "Mute toggled."}[action]


def volume_step(up: bool, steps: int = 5) -> str:
    _key(VK["volume_up" if up else "volume_down"], max(1, min(25, steps)))
    return f"Volume {'up' if up else 'down'} {2 * steps} points."


def set_volume(pct: int) -> str:
    pct = max(0, min(100, int(pct)))
    _key(VK["volume_down"], 50)
    _key(VK["volume_up"], round(pct / 2))
    return f"Volume set to {pct}%."


def _ps(script: str, timeout: int = 20) -> subprocess.CompletedProcess:
    return subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", script],  # noqa: S603,S607
                          capture_output=True, text=True, timeout=timeout, creationflags=_NO_WINDOW)


def set_brightness(pct: int) -> str:
    pct = max(5, min(100, int(pct)))  # int only: nothing user-written reaches the script
    r = _ps("$m = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods -ErrorAction Stop; "
            f"Invoke-CimMethod -InputObject $m -MethodName WmiSetBrightness -Arguments @{{Timeout=1; Brightness={pct}}}"
            " | Out-Null")
    if r.returncode != 0:
        raise SystemError_("This display doesn't allow software brightness control (external monitors usually don't).")
    return f"Brightness set to {pct}%."


def power_plan(name: str) -> str:
    if name not in POWER_PLANS:
        raise SystemError_("Unknown power plan.")
    r = subprocess.run(["powercfg", "/setactive", POWER_PLANS[name]], capture_output=True, text=True,  # noqa: S603,S607
                       timeout=15, creationflags=_NO_WINDOW)
    if r.returncode != 0:
        raise SystemError_(f"Windows refused the power plan change: {(r.stderr or r.stdout).strip()[:200]}")
    return {"overdrive": "High-performance power plan engaged.", "balanced": "Balanced power plan restored.",
            "saver": "Power saver plan engaged."}[name]


def lock() -> str:
    import ctypes

    if not ctypes.windll.user32.LockWorkStation():  # type: ignore[attr-defined]
        raise SystemError_("Windows refused to lock the workstation.")
    return "Workstation locked."
