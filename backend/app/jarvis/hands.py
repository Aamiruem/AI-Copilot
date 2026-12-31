"""JARVIS's hands: move the mouse arrow, click, type, press keys and scroll on this PC, one spoken step at a time.

Safety model (enforced here, not in the page):
- The computer-control gate of jarvis/computer.py: switched on in backend/.env, this machine only, never a hosted
  server. Other devices cannot use it: these routes are not on the relay's list (app/pc_relay.py).
- Fixed kinds of steps only. Keys come from a short list (no Win+R); apps are looked up in the Start menu; no shell.
- A step that may send, delete, buy, install, agree to or close something is not done until the request says the
  person confirmed it. The arrow already points at the button then, so they see what they are saying yes to.
- Shutting down, restarting and sleeping always need a yes. A shutdown or restart then waits POWER_WAIT seconds, any
  stop cancels it, and Windows is never told to force programs, so an app with unsaved work can still hold it back.
- The person always wins: moving the mouse during a step stops it, and typing stops when another window comes up.
- Typed text is never logged. Pictures of the screen go to the page on this PC and nowhere else.
"""
from __future__ import annotations

import base64
import io
import json
import queue
import re
import subprocess
import sys
import threading
import time
import webbrowser
from datetime import datetime
from pathlib import Path
from typing import Literal
from urllib.parse import quote_plus, urlsplit

from pydantic import BaseModel, Field, model_validator

from .computer import ControlError

WIN = sys.platform == "win32"
if WIN:
    import ctypes
    from ctypes import wintypes

    import psutil

    user32 = ctypes.WinDLL("user32", use_last_error=True)
    user32.SetThreadDpiAwarenessContext.argtypes = [ctypes.c_void_p]
    user32.SetThreadDpiAwarenessContext.restype = ctypes.c_void_p
    user32.GetForegroundWindow.restype = wintypes.HWND

GLIDE = 0.45  # seconds the arrow takes to reach its place, so it can be followed with the eyes
MAX_TEXT = 500
POWER_WAIT = 30  # seconds between the yes and the shutdown, to change your mind
TAKEN = "You moved the mouse, so I stopped."
BROWSERS = {"chrome.exe", "msedge.exe", "firefox.exe", "brave.exe", "opera.exe", "autopilot.exe", "electron.exe"}
TERMINALS = {"cmd.exe", "powershell.exe", "pwsh.exe", "windowsterminal.exe", "conhost.exe", "openconsole.exe", "wsl.exe",
             "bash.exe", "mintty.exe", "code.exe"}
PAGE = re.compile(r"\bautopilot\b|\bjarvis\b|j\.a\.r\.v\.i\.s", re.I)
MESSAGES = re.compile(r"whatsapp|telegram|discord|slack|teams|messenger|gmail|outlook|\bmail\b|instagram|facebook|linkedin|"
                      r"signal|skype|zoom|chat|message|reply|compose|inbox|checkout|payment|\bcart\b|/ x\b|tweet|comment", re.I)
RISKY = re.compile(
    r"\b(send|reply|delete|remove|erase|clear|empty|buy|pay|purchase|order|check ?out|subscribe|donate|transfer|withdraw|"
    r"post|publish|share|submit|confirm|approve|accept|agree|allow|yes|ok|continue|install|uninstall|update|format|reset|"
    r"sign ?out|log ?out|shut ?down|restart|discard|don.?t save|close|quit|end task|call|join|run|replace|overwrite|book|"
    r"unfollow|block|report|leave|cancel (?:order|subscription|booking))\b|भेज|हटा|खरीद|भुगतान|डिलीट", re.I)
PROGRAM = re.compile(r"\.(exe|bat|cmd|ps1|msi|vbs|js|reg|scr|lnk)$", re.I)
SITES = {
    "youtube": "https://www.youtube.com", "google": "https://www.google.com", "gmail": "https://mail.google.com",
    "maps": "https://maps.google.com", "google maps": "https://maps.google.com", "wikipedia": "https://www.wikipedia.org",
    "github": "https://github.com", "linkedin": "https://www.linkedin.com", "facebook": "https://www.facebook.com",
    "instagram": "https://www.instagram.com", "twitter": "https://x.com", "amazon": "https://www.amazon.in",
    "flipkart": "https://www.flipkart.com", "whatsapp web": "https://web.whatsapp.com", "chatgpt": "https://chatgpt.com",
    "claude": "https://claude.ai",
}
SEARCH = {"google": "https://www.google.com/search?q=", "youtube": "https://www.youtube.com/results?search_query="}
VK = {
    "enter": 0x0D, "tab": 0x09, "escape": 0x1B, "space": 0x20, "backspace": 0x08, "delete": 0x2E, "up": 0x26, "down": 0x28,
    "left": 0x25, "right": 0x27, "home": 0x24, "end": 0x23, "pageup": 0x21, "pagedown": 0x22, "win": 0x5B, "ctrl": 0x11,
    "shift": 0x10, "alt": 0x12, "volumemute": 0xAD, "volumedown": 0xAE, "volumeup": 0xAF, "nexttrack": 0xB0,
    "prevtrack": 0xB1, "playpause": 0xB3, **{f"f{n}": 0x6F + n for n in range(1, 13)},
    **{c: ord(c.upper()) for c in "abcdefghijklmnopqrstuvwxyz"},
}
EXTENDED = {0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x2E, 0x5B}
ALONE = {"enter", "tab", "escape", "space", "backspace", "delete", "up", "down", "left", "right", "home", "end", "pageup",
         "pagedown", "win", *(f"f{n}" for n in range(1, 13))}
COMBOS = {*(f"ctrl+{c}" for c in "acvxzysftnplw"), "ctrl+shift+t", "ctrl+tab", "ctrl+home", "ctrl+end", "ctrl+enter",
          "shift+tab", "shift+enter", "alt+left", "alt+right", "win+d", "win+up", "win+down", "win+left", "win+right"}
PLACES = {"center": (0.5, 0.5), "top": (0.5, 0.04), "bottom": (0.5, 0.96), "left": (0.03, 0.5), "right": (0.97, 0.5),
          "top left": (0.03, 0.04), "top right": (0.97, 0.04), "bottom left": (0.03, 0.96), "bottom right": (0.97, 0.96)}

MEDIA = {"play": ("playpause", "Pressed play."), "pause": ("playpause", "Pressed pause."), "next": ("nexttrack", "Next track."),
         "previous": ("prevtrack", "Previous track."), "louder": ("volumeup", "Volume up."),
         "quieter": ("volumedown", "Volume down."), "mute": ("volumemute", "Switched the sound off or on.")}


class HandsIn(BaseModel):
    """One step for the mouse and keyboard; `sure` means the person said yes to what the step before asked."""
    kind: Literal["move", "goto", "find", "click", "scroll", "type", "key", "open", "search", "window",
                  "shot", "media", "power", "url"]
    sure: bool = False
    pilot: bool = False  # written by Pilot's AI model, not said by the person: jarvis/pilot.py adds its own rules
    dir: Literal["up", "down", "left", "right"] = "down"
    px: int = Field(default=150, ge=1, le=4000)
    place: Literal["center", "top", "bottom", "left", "right", "top left", "top right", "bottom left", "bottom right"] = "center"
    name: str = Field(default="", max_length=80)
    act: Literal["move", "click", "double", "right"] = "click"
    button: Literal["left", "double", "right"] = "left"
    times: int = Field(default=3, ge=1, le=30)
    text: str = Field(default="", max_length=500)
    key: str = Field(default="", max_length=20)
    q: str = Field(default="", max_length=200)
    site: Literal["google", "youtube"] = "google"
    op: Literal["close", "minimize", "maximize", "switch"] = "switch"
    media: Literal["play", "pause", "next", "previous", "louder", "quieter", "mute"] = "play"
    power: Literal["shutdown", "restart", "sleep", "lock", "cancel"] = "cancel"
    url: str = Field(default="", max_length=600, pattern=r"^(https://[^\s\\\x00-\x1f]+)?$")

    @model_validator(mode="after")
    def complete(self):
        need = {"find": "name", "open": "name", "type": "text", "key": "key", "search": "q", "url": "url"}.get(self.kind)
        if need and not getattr(self, need).strip():
            raise ValueError(f"{need} is missing")
        return self

    def note(self) -> str:
        """For the audit trail: never what was typed or searched."""
        detail = {"type": f"{len(self.text)} characters", "find": f"{self.act} {self.name}", "open": self.name, "key": self.key,
                  "window": self.op, "media": self.media, "power": self.power,
                  "url": urlsplit(self.url).hostname or ""}.get(self.kind, "")
        return f"{self.kind} {detail}".strip() + (" (confirmed)" if self.sure else "")


_busy = threading.Lock()
_halt = threading.Event()
_last = 0  # the window JARVIS last worked in
_spot: tuple[int, int] | None = None  # where the arrow was when a yes was asked for


# ------------------------------------------------------------------ Windows calls (replaced in tests)
def _aware() -> None:
    """Real pixels on scaled screens; it is a setting of the calling thread."""
    user32.SetThreadDpiAwarenessContext(ctypes.c_void_p(-4))


def _pos() -> tuple[int, int]:
    p = wintypes.POINT()
    user32.GetCursorPos(ctypes.byref(p))
    return p.x, p.y


def _put(x: int, y: int) -> None:
    user32.SetCursorPos(int(x), int(y))


def _bounds() -> tuple[int, int, int, int]:
    """Left, top, width and height of all screens together."""
    return tuple(user32.GetSystemMetrics(n) for n in (76, 77, 78, 79))


def _primary() -> tuple[int, int]:
    return user32.GetSystemMetrics(0), user32.GetSystemMetrics(1)


def _screen_of(x: int, y: int) -> tuple[int, int, int, int]:
    """Left, top, right and bottom of the monitor that holds this point (a PC can have several)."""
    class Info(ctypes.Structure):
        _fields_ = [("size", wintypes.DWORD), ("area", wintypes.RECT), ("work", wintypes.RECT), ("flags", wintypes.DWORD)]

    info = Info(size=ctypes.sizeof(Info))
    user32.MonitorFromPoint.argtypes = [wintypes.POINT, wintypes.DWORD]
    user32.MonitorFromPoint.restype = wintypes.HMONITOR
    user32.GetMonitorInfoW.argtypes = [wintypes.HMONITOR, ctypes.c_void_p]
    if not user32.GetMonitorInfoW(user32.MonitorFromPoint(wintypes.POINT(x, y), 2), ctypes.byref(info)):  # 2: nearest
        return (0, 0, *_primary())
    r = info.area
    return r.left, r.top, r.right, r.bottom


def _button(kind: str) -> None:
    down, up = (0x0008, 0x0010) if kind == "right" else (0x0002, 0x0004)
    for i in range(2 if kind == "double" else 1):
        if i:
            time.sleep(0.06)
        user32.mouse_event(down, 0, 0, 0, 0)
        user32.mouse_event(up, 0, 0, 0, 0)


def _wheel(amount: int) -> None:
    user32.mouse_event(0x0800, 0, 0, ctypes.c_ulong(amount & 0xFFFFFFFF), 0)


def _keys(names: list[str]) -> None:
    codes = [VK[n] for n in names]
    for code in codes:
        user32.keybd_event(code, 0, 1 if code in EXTENDED else 0, 0)
    for code in reversed(codes):
        user32.keybd_event(code, 0, (1 if code in EXTENDED else 0) | 2, 0)


def _char(ch: str) -> None:
    raw = ch.encode("utf-16-le")
    for i in range(0, len(raw), 2):
        unit = int.from_bytes(raw[i:i + 2], "little")
        for flags in (0x0004, 0x0006):  # KEYEVENTF_UNICODE, then with KEYUP
            _send_unicode(unit, flags)


def _send_unicode(unit: int, flags: int) -> None:
    class Key(ctypes.Structure):
        _fields_ = [("vk", wintypes.WORD), ("scan", wintypes.WORD), ("flags", wintypes.DWORD), ("time", wintypes.DWORD),
                    ("extra", ctypes.c_size_t)]

    class Both(ctypes.Union):
        _fields_ = [("key", Key), ("room", ctypes.c_byte * 32)]  # as large as MOUSEINPUT, the largest member

    class Input(ctypes.Structure):
        _fields_ = [("type", wintypes.DWORD), ("u", Both)]

    item = Input(type=1, u=Both(key=Key(0, unit, flags, 0, 0)))
    if not user32.SendInput(1, ctypes.byref(item), ctypes.sizeof(Input)):
        raise ControlError("Windows did not let me type there. The window may run as administrator.", 409)


def _front() -> int:
    return user32.GetForegroundWindow() or 0


def _title(hwnd: int) -> str:
    buf = ctypes.create_unicode_buffer(300)
    user32.GetWindowTextW(wintypes.HWND(hwnd), buf, 300)
    return buf.value


def _program(hwnd: int) -> str:
    pid = wintypes.DWORD()
    user32.GetWindowThreadProcessId(wintypes.HWND(hwnd), ctypes.byref(pid))
    try:
        return psutil.Process(pid.value).name().lower()
    except psutil.Error:
        return ""


def _windows() -> list[int]:
    """Ordinary open windows, the front one first."""
    out: list[int] = []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def each(hwnd, _):
        if user32.IsWindowVisible(hwnd) and user32.GetWindowTextLengthW(hwnd) and not user32.GetWindow(hwnd, 4):
            cloaked = wintypes.DWORD()
            ctypes.windll.dwmapi.DwmGetWindowAttribute(wintypes.HWND(hwnd), 14, ctypes.byref(cloaked), 4)
            name = ctypes.create_unicode_buffer(60)
            user32.GetClassNameW(hwnd, name, 60)
            tool = user32.GetWindowLongW(hwnd, -20) & 0x80  # WS_EX_TOOLWINDOW
            if not cloaked.value and not tool and name.value not in ("Progman", "Shell_TrayWnd", "WorkerW"):
                out.append(hwnd)
        return True

    user32.EnumWindows(each, 0)
    return out


def _raise(hwnd: int) -> bool:
    handle = wintypes.HWND(hwnd)
    if user32.IsIconic(handle):
        user32.ShowWindow(handle, 9)
    if _front() != hwnd:
        user32.keybd_event(0, 0, 0, 0)  # Windows lets the program that made the last input change the front window
        user32.SetForegroundWindow(handle)
    for _ in range(20):
        if _front() == hwnd:
            return True
        time.sleep(0.03)
    return False


def _show(hwnd: int, how: str) -> None:
    if how == "close":
        user32.PostMessageW(wintypes.HWND(hwnd), 0x0010, 0, 0)  # WM_CLOSE: the program can still ask to save
    else:
        user32.ShowWindow(wintypes.HWND(hwnd), {"minimize": 6, "maximize": 3}[how])


# ------------------------------------------------------------------ names of buttons (Windows UI Automation)
_HELPER = r"""
[Console]::OutputEncoding=[Text.Encoding]::UTF8; [Console]::InputEncoding=[Text.Encoding]::UTF8
Add-Type -ReferencedAssemblies UIAutomationClient,UIAutomationTypes,WindowsBase -TypeDefinition @'
using System; using System.Text; using System.Collections.Generic; using System.Windows.Automation;
using System.Runtime.InteropServices;
public static class Look {
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
  static string One(AutomationElement.AutomationElementInformation i) {
    var r = i.BoundingRectangle;
    return Convert.ToBase64String(Encoding.UTF8.GetBytes(i.Name ?? "")) + "|" + i.ControlType.ProgrammaticName.Substring(12)
      + "|" + (int)r.X + "|" + (int)r.Y + "|" + (int)r.Width + "|" + (int)r.Height;
  }
  public static string Find(long hwnd, string want) {
    SetThreadDpiAwarenessContext(new IntPtr(-4));
    var c = new CacheRequest(); c.AutomationElementMode = AutomationElementMode.None;
    c.Add(AutomationElement.NameProperty); c.Add(AutomationElement.ControlTypeProperty);
    c.Add(AutomationElement.BoundingRectangleProperty);
    AutomationElementCollection all;
    var root = AutomationElement.FromHandle(new IntPtr(hwnd));
    using (c.Activate()) all = root.FindAll(TreeScope.Descendants,
      new PropertyCondition(AutomationElement.IsOffscreenProperty, false));
    var o = new List<string>();
    foreach (AutomationElement e in all) {
      var i = e.Cached; var r = i.BoundingRectangle;
      if (String.IsNullOrEmpty(i.Name) || r.IsEmpty || r.Width < 2 || r.Height < 2) continue;
      if (i.Name.IndexOf(want, StringComparison.CurrentCultureIgnoreCase) >= 0) o.Add(One(i));
      if (o.Count >= (want.Length == 0 ? 220 : 60)) break;
    }
    return all.Count + ";" + String.Join(";", o);
  }
  public static string Focus() {
    SetThreadDpiAwarenessContext(new IntPtr(-4));
    var e = AutomationElement.FocusedElement;
    if (e == null) return "0;";
    if (e.Current.IsPassword) return "1;" + Convert.ToBase64String(Encoding.UTF8.GetBytes(e.Current.Name ?? "")) + "|Password|0|0|0|0";
    return "1;" + One(e.Current);
  }
  public static string At(int x, int y) {
    SetThreadDpiAwarenessContext(new IntPtr(-4));
    return "1;" + One(AutomationElement.FromPoint(new System.Windows.Point(x, y)).Current);
  }
}
'@
[Console]::Out.WriteLine('ready')
while ($null -ne ($line = [Console]::In.ReadLine())) {
  try {
    $q = $line | ConvertFrom-Json
    if ($q.do -eq 'find') { $a = [Look]::Find($q.hwnd, $q.want) }
    elseif ($q.do -eq 'focus') { $a = [Look]::Focus() } else { $a = [Look]::At($q.x, $q.y) }
    [Console]::Out.WriteLine($a)
  } catch { [Console]::Out.WriteLine('error') }
}
"""


class _Eyes:
    """One hidden PowerShell that stays open, because starting it takes a second and asking it takes milliseconds."""

    def __init__(self):
        self.proc: subprocess.Popen | None = None
        self.lines: queue.Queue = queue.Queue()

    def _start(self) -> None:
        code = base64.b64encode(_HELPER.encode("utf-16-le")).decode()
        self.proc = subprocess.Popen(["powershell", "-NoProfile", "-NonInteractive", "-EncodedCommand", code],
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                     creationflags=0x08000000)
        self.lines = queue.Queue()

        def pump(out, lines):
            for raw in out:
                lines.put(raw.decode("utf-8", "replace").strip())
            lines.put(None)

        threading.Thread(target=pump, args=(self.proc.stdout, self.lines), name="hands-eyes", daemon=True).start()
        if self._read(20) != "ready":
            self.stop()
            raise ControlError("I can't read the names of buttons on this PC just now.", 503)

    def _read(self, wait: float) -> str | None:
        try:
            return self.lines.get(timeout=wait)
        except queue.Empty:
            return None

    def stop(self) -> None:
        if self.proc:
            self.proc.kill()
        self.proc = None

    def ask(self, wait: float = 8, **q) -> list[dict]:
        if not self.proc or self.proc.poll() is not None:
            self._start()
        try:
            self.proc.stdin.write((json.dumps(q) + "\n").encode())
            self.proc.stdin.flush()
        except OSError:
            self.stop()
            return []
        out = self._read(wait)
        if out is None:  # a hung program: don't let its late answer be taken for the next question's
            self.stop()
            raise ControlError("That window is too busy to read. Try again in a moment.", 504)
        if out == "error":
            raise ControlError("Windows could not tell me what is in that window. Try again in a moment.", 503)
        items = []
        for part in filter(None, out.split(";")[1:]):  # nothing found comes back as "123;"
            name, kind, *box = part.split("|")
            if len(box) == 4:
                x, y, w, h = map(int, box)
                items.append({"name": base64.b64decode(name).decode("utf-8", "replace"), "type": kind, "box": (x, y, w, h)})
        return items


_eyes = _Eyes()


def _named(hwnd: int, want: str) -> list[dict]:
    items = _eyes.ask(do="find", hwnd=int(hwnd), want=want)
    if not items:  # browsers describe their page only after somebody asked for the first time
        time.sleep(0.5)
        items = _eyes.ask(do="find", hwnd=int(hwnd), want=want)
    return items


def _one(**q) -> dict | None:
    """The element under the arrow, or the one that has the keyboard; None when Windows can't tell."""
    try:
        items = _eyes.ask(wait=3, **q)
    except ControlError:
        return None
    return items[0] if items else None


# ------------------------------------------------------------------ steps
CLICKABLE = {"Button", "Hyperlink", "MenuItem", "TabItem", "ListItem", "CheckBox", "RadioButton", "ComboBox", "Edit",
             "TreeItem", "SplitButton", "DataItem"}


def best(items: list[dict], want: str) -> dict | None:
    """The element a person means: the exact name first, then the start of a name; things you can click before labels."""
    w = " ".join(want.casefold().split())

    def rank(i: dict):
        n = " ".join(i["name"].casefold().split())
        fit = 0 if n == w else 1 if n.startswith(w) else 2 if re.search(rf"\b{re.escape(w)}\b", n) else 3
        return fit, i["type"] not in CLICKABLE, len(n)

    good = [i for i in items if rank(i)[0] < 3]
    return min(good, key=rank) if good else None


def risky(item: dict | None, act: str = "left") -> bool:
    """Whether this click needs a yes: an unknown thing, a button that sends, deletes, buys..., or starting a program."""
    if item is None:
        return True
    name, kind = item["name"], item["type"]
    if kind in ("ListItem", "TreeItem", "DataItem") and act != "right":
        return act == "double" and bool(PROGRAM.search(name))
    if kind in ("Edit", "TabItem", "Document", "Pane", "Window") or kind not in CLICKABLE and len(name) > 80:
        return False
    return act != "right" and bool(RISKY.search(name))


def _check() -> None:
    if _halt.is_set():
        raise ControlError("Stopped.", 409)


def _glide(x: float, y: float) -> tuple[int, int]:
    left, top, width, height = _bounds()
    x, y = round(min(max(x, left), left + width - 1)), round(min(max(y, top), top + height - 1))
    x0, y0 = at = _pos()
    n = max(1, int(GLIDE / 0.015))
    for i in range(1, n + 1):
        _check()
        now = _pos()
        if abs(now[0] - at[0]) > 12 or abs(now[1] - at[1]) > 12:
            raise ControlError(TAKEN, 409)
        t = i / n
        t = t * t * (3 - 2 * t)  # slow at both ends
        at = round(x0 + (x - x0) * t), round(y0 + (y - y0) * t)
        _put(*at)
        time.sleep(GLIDE / n)
    return x, y


def _is_page(hwnd: int) -> bool:
    return bool(PAGE.search(_title(hwnd))) and _program(hwnd) in BROWSERS


def _target() -> int:
    """The window to work in. The JARVIS page is never it: then the window used before, or the one behind the page."""
    global _last
    front = _front()
    if front and not _is_page(front) and _title(front):
        _last = front
        return front
    others = [w for w in _windows() if not _is_page(w)]
    hwnd = _last if _last in others else (others[0] if others else 0)
    if not hwnd:
        raise ControlError("There is no other window open. Say “open” and the name of an app first.", 409)
    if not _raise(hwnd):
        raise ControlError(f"Windows did not let me switch to “{_title(hwnd)[:60]}”. Click that window once.", 409)
    _last = hwnd
    return hwnd


def _ask(what: str) -> dict:
    global _spot
    x, y = _spot = _pos()
    return {"done": False, "ask": what, "x": x, "y": y}


def _move(dir: str, px: int) -> str:
    dx, dy = {"up": (0, -1), "down": (0, 1), "left": (-1, 0), "right": (1, 0)}[dir]
    x, y = _pos()
    _glide(x + dx * px, y + dy * px)
    return f"Moved {dir}."


def _goto(place: str) -> str:
    fx, fy = PLACES[place]
    w, h = _primary()
    _glide(w * fx, h * fy)
    return f"The arrow is at the {place}."


def _find(name: str, act: str, sure: bool) -> str | dict:
    hwnd = _target()
    hit = best(_named(hwnd, name), name)
    title = _title(hwnd)[:60]
    if not hit:
        raise ControlError(f"I can't find “{name}” in “{title}”.", 404)
    x, y, w, h = hit["box"]
    at = _glide(x + w / 2, y + h / 2)
    shown = hit["name"][:60]
    if act == "move":
        return f"The arrow is on “{shown}”."
    act = {"click": "left"}.get(act, act)
    if risky(hit, act) and not sure:
        return _ask(f"Click “{shown}” in “{title}”")
    _check()
    if _front() != hwnd or _pos() != at:
        raise ControlError(TAKEN if _pos() != at else "Another window came to the front, so I did not click.", 409)
    _button(act)
    return f"Clicked “{shown}”."


def _click(button: str, sure: bool) -> str | dict:
    if sure and _spot:  # the arrow may have gone to the Yes button meanwhile
        _glide(*_spot)
    x, y = _pos()
    if not sure and risky(item := _one(do="at", x=x, y=y), button):
        return _ask(f"Click “{item['name'][:60]}”" if item else "Click here (I can't read what is under the arrow)")
    _button(button)
    return "Clicked."


def _scroll(dir: str, times: int) -> str:
    hwnd = _target()
    x, y = _pos()
    rect = wintypes.RECT() if WIN else None
    if rect is not None and user32.GetWindowRect(wintypes.HWND(hwnd), ctypes.byref(rect)):
        if not (rect.left < x < rect.right and rect.top < y < rect.bottom):  # the wheel works under the arrow
            _glide((rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2)
    for _ in range(times):
        _check()
        _wheel(120 if dir == "up" else -120)
        time.sleep(0.04)
    return f"Scrolled {dir}."


def _type(text: str) -> str:
    text = " ".join(text.split())[:MAX_TEXT]
    hwnd = _target()
    for ch in text:
        _check()
        if _front() != hwnd:
            raise ControlError("Another window came to the front, so I stopped typing.", 409)
        _char(ch)
        time.sleep(0.012)
    return f"Typed it in “{_title(hwnd)[:60]}”."


def _key(combo: str, sure: bool) -> str | dict:
    if combo not in ALONE and combo not in COMBOS:
        raise ControlError("I don't press that key.", 422)
    nice = " + ".join(k.capitalize() for k in combo.split("+"))
    if combo.startswith("win"):
        _keys(combo.split("+"))
        return f"Pressed {nice}."
    hwnd = _target()
    title, program = _title(hwnd), _program(hwnd)
    if not sure and _needs_yes(combo, title, program):
        return _ask(f"Press {nice} in “{title[:60]}”")
    _check()
    _keys(combo.split("+"))
    return f"Pressed {nice}."


def _needs_yes(combo: str, title: str, program: str) -> bool:
    """Enter and Space can send a message, run a command or press the button that has the keyboard."""
    if combo in ("ctrl+enter", "ctrl+w") or combo == "delete" and program == "explorer.exe":
        return True
    if combo == "ctrl+v" and program in TERMINALS:
        return True
    if combo == "enter" and (program in TERMINALS or MESSAGES.search(title)):
        return True
    if combo not in ("enter", "space"):
        return False
    item = _one(do="focus")
    return risky(item) or combo == "enter" and bool(MESSAGES.search(item["name"]))


def _is_app(hwnd: int, app: str) -> bool:
    """Whether this window belongs to the app of this name, going by its title and its program."""
    name, title = app.casefold(), _title(hwnd).casefold()
    program = _program(hwnd).removesuffix(".exe")
    if program in ("chrome", "msedge", "firefox", "brave", "opera"):  # a tab about Word is not Word
        return title == name or program.removeprefix("ms") in name
    return bool(title) and (name in title or (len(title) > 3 and title in name)
                            or (len(program) > 2 and program in name.replace(" ", "")))


def _app_opened(app: str, old: set[int], wait: float) -> bool:
    """Wait for the app's own window and bring it to the front. Another window coming up meanwhile does not count:
    the next step may type, and that must not land in the wrong place."""
    global _last
    began = time.monotonic()
    while (spent := time.monotonic() - began) < wait:
        _check()
        mine = [w for w in _windows() if not _is_page(w) and _is_app(w, app)]
        # an app that only comes back to the front has no new window; give a new one a moment to appear first
        found = next((w for w in mine if w not in old), None) or (mine[0] if mine and spent > 1 else None)
        if found and _raise(found):
            time.sleep(0.3)  # let it draw and take the keyboard
            if _front() == found:
                _last = found
                return True
        time.sleep(0.05)
    return False


def _site_opened(before: tuple[int, str], word: str, wait: float) -> bool:
    """Wait for the new browser tab: its title names the site or the search. A slow page only has to be a new tab."""
    global _last
    end = time.monotonic() + wait
    while True:
        _check()
        now = _front()
        title = _title(now) if now else ""
        tab = title and (now, title) != before and not _is_page(now) and _program(now) in BROWSERS
        if tab and (word.casefold() in title.casefold() or time.monotonic() >= end):
            time.sleep(0.2)
            _last = now
            return True
        if time.monotonic() >= end:
            return False
        time.sleep(0.05)


def _open(name: str) -> str:
    from .. import pc_apps

    before, old = (_front(), _title(_front())), set(_windows())
    said = " ".join(name.casefold().split())
    if said in SITES:
        webbrowser.open(SITES[said])
        shown = said.title()
        ok = _site_opened(before, said.split()[0], 5)
    else:
        found = pc_apps.find(name)
        if len(found) != 1:
            names = ", ".join(a["name"] for a in found[:3])
            raise ControlError(f"Which one: {names}?" if found else f"I can't find an app called “{name}” on this PC.", 404)
        pc_apps.start(found[0])
        shown = found[0]["name"]
        ok = _app_opened(shown, old, 10)
    if not ok:
        raise ControlError(f"I started {shown}, but its window did not come to the front.", 409)
    return f"Opened {shown}."


def _search(q: str, site: str) -> str:
    before = (_front(), _title(_front()))
    webbrowser.open(SEARCH[site] + quote_plus(q))
    if not _site_opened(before, q.split()[0], 5):
        raise ControlError("I started the search, but its page did not come to the front.", 409)
    return f"Searched {site.title()} for “{q[:60]}”."


def _window(op: str, sure: bool) -> str | dict:
    global _last
    if op == "switch":
        front = _front()
        others = [w for w in _windows() if w != front and not _is_page(w)]
        if not others:
            raise ControlError("There is no other window to switch to.", 409)
        if not _raise(others[0]):
            raise ControlError("Windows did not let me switch. Click the window once.", 409)
        _last = others[0]
        return f"Switched to “{_title(others[0])[:60]}”."
    hwnd = _target()
    title = _title(hwnd)[:60]
    if op == "close" and not sure:
        return _ask(f"Close “{title}”")
    _show(hwnd, op)
    return {"close": f"Closed “{title}”.", "minimize": f"Minimized “{title}”.", "maximize": f"Maximized “{title}”."}[op]


# ------------------------------------------------------------------ screenshots, music and power
def _pictures() -> Path:
    from .computer import _read_root

    try:
        return _read_root("pictures") / "Screenshots"
    except ControlError:
        return Path.home() / "Pictures" / "Screenshots"


def _grab():
    from PIL import ImageGrab

    return ImageGrab.grab(all_screens=True)


def _shot() -> str:
    """Every monitor in one picture, in the folder Windows uses for its own screenshots."""
    folder = _pictures()
    try:
        im = _grab()
        folder.mkdir(parents=True, exist_ok=True)
        path = folder / f"JARVIS {datetime.now():%Y-%m-%d %H-%M-%S-%f}"[:-3]
        im.save(f"{path}.png")
    except OSError as exc:
        raise ControlError("I could not take the screenshot; the screen may be locked.", 409) from exc
    return f"Screenshot saved in Pictures, Screenshots: {path.name}.png."


def _media(what: str, times: int) -> str:
    key, said = MEDIA[what]
    for _ in range(times if what in ("louder", "quieter") else 1):  # one press is 2 %
        _keys([key])
    return said


_timer: threading.Timer | None = None


def _turn(what: str) -> None:
    if what == "lock":
        user32.LockWorkStation()
    elif what == "sleep":
        ctypes.WinDLL("PowrProf").SetSuspendState(0, 0, 0)
    else:  # no /f and no /t: a wait would make Windows close programs by force
        subprocess.Popen(["shutdown", "/s" if what == "shutdown" else "/r", "/t", "0"], creationflags=0x08000000)


def _cancel_power() -> bool:
    global _timer
    waiting, _timer = _timer, None
    if waiting:
        waiting.cancel()
    return bool(waiting)


def _power(what: str, sure: bool) -> str | dict:
    global _timer
    if what == "cancel":
        return "Cancelled. The computer stays on." if _cancel_power() else "No shutdown is waiting."
    if what == "lock":
        _turn("lock")
        return "Locked."
    label = {"shutdown": "Shut down", "restart": "Restart", "sleep": "Put to sleep"}[what]
    if not sure:
        return {"done": False, "ask": f"{label} this computer"}
    _cancel_power()
    wait = 3 if what == "sleep" else POWER_WAIT  # a moment for the answer to reach the page

    def now() -> None:
        global _timer
        if _timer is mine:
            _timer = None
            _turn(what)

    mine = threading.Timer(wait, now)
    mine.daemon = True
    _timer = mine
    mine.start()
    if what == "sleep":
        return "Going to sleep."
    return f"{'Shutting down' if what == 'shutdown' else 'Restarting'} in {wait} seconds. Say “cancel” to keep it on."


def do(step: HandsIn) -> dict:
    """Carry out one step: {"done": True, "say": ...}, or {"done": False, "ask": ...} when it needs a yes first."""
    from . import pcrules

    if not WIN:
        raise ControlError("Moving the mouse works on Windows only.", 501)
    if not _busy.acquire(blocking=False):
        raise ControlError("I am still doing the step before. Say “stop” to end it.", 409)
    try:
        _aware()
        _halt.clear()
        kind, sure = step.kind, step.sure
        rule = {"open": "apps", "search": "apps", "url": "apps", "window": "apps", "media": "controls", "power": "power",
                "shot": ""}.get(kind, "input")
        if rule and not (kind == "power" and step.power == "cancel"):  # keeping the PC on is always allowed
            pcrules.check(rule)
        if step.pilot:
            from . import pilot

            if asked := pilot.guard(step):
                return asked
        if kind == "move":
            out = _move(step.dir, step.px)
        elif kind == "goto":
            out = _goto(step.place)
        elif kind == "find":
            out = _find(step.name, step.act, sure)
        elif kind == "click":
            out = _click(step.button, sure)
        elif kind == "scroll":
            out = _scroll(step.dir, step.times)
        elif kind == "type":
            out = _type(step.text)
        elif kind == "key":
            out = _key(step.key, sure)
        elif kind == "open":
            out = _open(step.name)
        elif kind == "search":
            out = _search(step.q, step.site)
        elif kind == "shot":
            out = _shot()
        elif kind == "media":
            out = _media(step.media, step.times)
        elif kind == "power":
            out = _power(step.power, sure)
        elif kind == "url":
            webbrowser.open(step.url)
            out = f"Opened {urlsplit(step.url).hostname}."
        else:
            out = _window(step.op, sure)
        if isinstance(out, dict):
            return out
        if step.pilot:
            pilot.mark()
        x, y = _pos()
        return {"done": True, "say": out, "x": x, "y": y}
    finally:
        _busy.release()


def stop() -> dict:
    """End the step that is running now, cancel a waiting shutdown, and let go of every key and mouse button."""
    from ..desktop_agents import release_input

    _halt.set()
    return {"kept_on": _cancel_power(), "released": release_input()}


def screen(width: int = 1280) -> dict:
    """What the screen with the arrow shows now, with the arrow drawn on it."""
    if not WIN:
        raise ControlError("Showing the screen works on Windows only.", 501)
    from PIL import ImageDraw, ImageGrab

    _aware()
    try:
        at = _pos()
        box = _screen_of(*at)
        im = ImageGrab.grab(bbox=box, all_screens=True)
    except OSError as exc:
        raise ControlError("The screen can't be shown now; it may be locked.", 409) from exc
    k = min(1, width / im.width)
    size = round(im.width * k), round(im.height * k)
    im = im.convert("RGB").resize(size)
    x, y = round((at[0] - box[0]) * k), round((at[1] - box[1]) * k)
    d = ImageDraw.Draw(im)
    d.ellipse((x - 16, y - 16, x + 16, y + 16), outline="#22d3ee", width=3)
    d.polygon([(x, y), (x, y + 18), (x + 5, y + 13), (x + 12, y + 13)], fill="white", outline="black")
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=60)
    return {"image": "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode(), "w": size[0], "h": size[1]}
