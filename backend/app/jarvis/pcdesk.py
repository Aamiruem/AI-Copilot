"""PC Intelligence's controls: exact volume and brightness, Wi-Fi and Bluetooth, connected devices, and open windows with
their real icons. One hidden PowerShell stays open for them, because starting it takes a second and asking it does not.

Only fixed questions go to that process, as JSON data: nothing the user says ever becomes a part of a script."""

from __future__ import annotations

import base64
import json
import queue
import subprocess
import sys
import threading
import time
from typing import Literal

from pydantic import BaseModel, Field

from . import pcinfo, pcrules
from .computer import ControlError

WIN = sys.platform == "win32"
_HELPER = r"""
[Console]::OutputEncoding=[Text.Encoding]::UTF8; [Console]::InputEncoding=[Text.Encoding]::UTF8
$ErrorActionPreference='Stop'
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Drawing; using System.Drawing.Imaging; using System.IO;
[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IVol { int a(); int b(); int c(); int d(); int SetScalar(float v, IntPtr ctx); int f(); int GetScalar(out float v);
  int h(); int i(); int j(); int k(); int SetMute([MarshalAs(UnmanagedType.Bool)] bool m, IntPtr ctx);
  int GetMute([MarshalAs(UnmanagedType.Bool)] out bool m); }
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IDev { int Activate(ref Guid id, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IEnum { int a(); int GetDefaultAudioEndpoint(int flow, int role, out IDev d); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class DevEnum { }
[Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IImg { [PreserveSig] int GetImage(SIZE s, int flags, out IntPtr bmp); }
[StructLayout(LayoutKind.Sequential)] public struct SIZE { public int w; public int h; }
public static class Desk {
  [DllImport("shell32.dll", CharSet=CharSet.Unicode, PreserveSig=false)]
  static extern void SHCreateItemFromParsingName(string p, IntPtr c, ref Guid id, [MarshalAs(UnmanagedType.Interface)] out IImg o);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr o);
  static IVol V() {
    IDev d; Marshal.ThrowExceptionForHR(((IEnum)(object)new DevEnum()).GetDefaultAudioEndpoint(0, 1, out d));
    var id = typeof(IVol).GUID; object o; Marshal.ThrowExceptionForHR(d.Activate(ref id, 23, IntPtr.Zero, out o)); return (IVol)o;
  }
  public static int Volume() { float v; V().GetScalar(out v); return (int)Math.Round(v * 100); }
  public static bool Muted() { bool m; V().GetMute(out m); return m; }
  public static void SetVolume(int p) { Marshal.ThrowExceptionForHR(V().SetScalar(p / 100f, IntPtr.Zero)); }
  public static void SetMute(bool m) { V().SetMute(m, IntPtr.Zero); }
  public static string Icon(string path, int size, int flags) {
    var id = typeof(IImg).GUID; IImg f; SHCreateItemFromParsingName(path, IntPtr.Zero, ref id, out f);
    IntPtr h; Marshal.ThrowExceptionForHR(f.GetImage(new SIZE { w = size, h = size }, flags, out h));
    try {
      using (var b = Image.FromHbitmap(h)) {
        var r = new Rectangle(0, 0, b.Width, b.Height); var d = b.LockBits(r, ImageLockMode.ReadOnly, b.PixelFormat);
        try {
          using (var a = new Bitmap(b.Width, b.Height, d.Stride, PixelFormat.Format32bppPArgb, d.Scan0))
          using (var m = new MemoryStream()) { a.Save(m, ImageFormat.Png); return Convert.ToBase64String(m.ToArray()); }
        } finally { b.UnlockBits(d); }
      }
    } finally { DeleteObject(h); }
  }
}
'@
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask=([System.WindowsRuntimeSystemExtensions].GetMethods()|?{$_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'})[0]
function Wait-Op($op,$type){ $t=$asTask.MakeGenericMethod($type).Invoke($null,@($op)); if(-not $t.Wait(6000)){throw 'slow'}; $t.Result }
[Windows.Devices.Radios.Radio,Windows.System.Devices,ContentType=WindowsRuntime]|Out-Null
function Radios { Wait-Op ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) ([Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]]) }
function Bright { try { (Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness|select -First 1).CurrentBrightness } catch { $null } }
function Levels {
  $o=@{volume=$null;muted=$null;brightness=(Bright);wifi=$null;bluetooth=$null}
  try{$o.volume=[Desk]::Volume();$o.muted=[Desk]::Muted()}catch{}
  try{foreach($r in Radios){$k="$($r.Kind)".ToLower(); if($o.ContainsKey($k)){$o[$k]=("$($r.State)" -eq 'On')}}}catch{}
  $o
}
[Console]::Out.WriteLine('ready')
while($null -ne ($line=[Console]::In.ReadLine())){
  try{
    $q=$line|ConvertFrom-Json; $a=$null
    switch($q.do){
      'levels'{$a=Levels}
      'volume'{[Desk]::SetVolume([int]$q.value);if([int]$q.value -gt 0){[Desk]::SetMute($false)};$a=@{volume=[Desk]::Volume();muted=[Desk]::Muted()}}
      'mute'{[Desk]::SetMute([bool]$q.value);$a=@{volume=[Desk]::Volume();muted=[Desk]::Muted()}}
      'brightness'{
        $m=Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods|select -First 1
        Invoke-CimMethod -InputObject $m -MethodName WmiSetBrightness -Arguments @{Timeout=[uint32]0;Brightness=[byte]$q.value}|Out-Null
        $a=@{brightness=(Bright)}
      }
      'radio'{
        $hit=@(Radios|?{"$($_.Kind)" -eq $q.kind}); if(-not $hit){throw 'none'}
        $want=if($q.value){[Windows.Devices.Radios.RadioState]::On}else{[Windows.Devices.Radios.RadioState]::Off}
        foreach($r in $hit){$s=Wait-Op ($r.SetStateAsync($want)) ([Windows.Devices.Radios.RadioAccessStatus]); if("$s" -ne 'Allowed'){throw 'denied'}}
        $a=@{state=("$($hit[0].State)" -eq 'On')}
      }
      'icon'{$a=@{png=[Desk]::Icon([string]$q.path,[int]$q.size,[int]$q.flags)}}
    }
    [Console]::Out.WriteLine((ConvertTo-Json -Compress -Depth 5 $a))
  }catch{[Console]::Out.WriteLine('{"error":'+(ConvertTo-Json "$($_.Exception.Message)")+'}')}
}
"""  # noqa: E501


class _Helper:
    def __init__(self):
        self.proc: subprocess.Popen | None = None
        self.lines: queue.Queue = queue.Queue()
        self.lock = threading.Lock()

    def _start(self) -> None:
        # the script is longer than a command line may be, so it is read from the first line of the input
        boot = "$c=[Console]::In.ReadLine();& ([ScriptBlock]::Create([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($c))))"
        self.proc = subprocess.Popen(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", boot],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            creationflags=0x08000000,
        )
        self.proc.stdin.write(base64.b64encode(_HELPER.encode()) + b"\n")
        self.proc.stdin.flush()
        self.lines = queue.Queue()

        def pump(out, lines):
            for raw in out:
                lines.put(raw.decode("utf-8", "replace").strip())
            lines.put(None)

        threading.Thread(target=pump, args=(self.proc.stdout, self.lines), name="pc-desk", daemon=True).start()
        if self._line(25) != "ready":
            self.stop()
            raise ControlError("Windows did not let me read these settings just now.", 503)

    def _line(self, wait: float) -> str | None:
        try:
            return self.lines.get(timeout=wait)
        except queue.Empty:
            return None

    def stop(self) -> None:
        if self.proc:
            self.proc.kill()
        self.proc = None

    def ask(self, wait: float = 12, **q) -> dict:
        with self.lock:
            if not self.proc or self.proc.poll() is not None:
                self._start()
            try:
                self.proc.stdin.write((json.dumps(q) + "\n").encode())
                self.proc.stdin.flush()
            except OSError as exc:
                self.stop()
                raise ControlError("Windows is busy. Try again in a moment.", 503) from exc
            line = self._line(wait)
            if line is None:  # never let a late answer be taken for the next question's
                self.stop()
                raise ControlError("Windows did not answer in time. Try again.", 504)
        try:
            return json.loads(line) or {}
        except ValueError:
            return {"error": "unreadable"}


_helper = _Helper()


def _need_windows() -> None:
    if not WIN:
        raise ControlError("This works on Windows only.", 501)


# ------------------------------------------------------------------ sound, screen, radios
class SetIn(BaseModel):
    what: Literal["volume", "mute", "brightness", "wifi", "bluetooth"]
    value: int = Field(default=0, ge=0, le=100)  # per cent, or 1 and 0 for on and off
    by: int = Field(default=0, ge=-100, le=100)  # instead of a value: this much more or less
    sure: bool = False


def levels() -> dict:
    """What is set now; a part this PC does not have is None."""
    _need_windows()
    out = _helper.ask(do="levels")
    if "error" in out:
        raise ControlError("Windows did not let me read these settings just now.", 503)
    return out


def set_level(req: SetIn) -> dict:
    _need_windows()
    pcrules.check("controls")
    what, value = req.what, req.value
    if what in ("wifi", "bluetooth"):
        name = "Wi-Fi" if what == "wifi" else "Bluetooth"
        if not value and not req.sure:
            after = (
                "online AI, web search and speech recognition stop until it is on again"
                if what == "wifi"
                else "a Bluetooth mouse, keyboard or headset stops working"
            )
            return {"done": False, "ask": f"Turn {name} off: {after}"}
        out = _helper.ask(do="radio", kind="WiFi" if what == "wifi" else "Bluetooth", value=bool(value))
        if "error" in out:
            raise ControlError(
                f"This PC has no {name} radio I can switch."
                if out["error"] == "none"
                else f"Windows did not let me switch {name}. Use Windows Settings.",
                409,
            )
        return {"done": True, "say": f"{name} is {'on' if value else 'off'}.", what: bool(value)}
    if req.by:
        now = levels()[what]
        if now is None:
            raise ControlError(f"This PC does not report its {what}.", 409)
        value = min(100, max(0, now + req.by))
    out = _helper.ask(do=what, value=bool(value) if what == "mute" else value)
    if "error" in out:
        raise ControlError(
            "This screen's brightness can't be set by programs. Use the buttons on the monitor."
            if what == "brightness"
            else "Windows did not let me change the sound.",
            409,
        )
    if what == "mute":
        return {"done": True, "say": f"Sound {'off' if out['muted'] else 'on'}.", **out}
    if what == "brightness" and out.get("brightness") is not None and abs(out["brightness"] - value) > 10:
        raise ControlError(f"Windows kept the brightness at {out['brightness']}%.", 409)
    return {"done": True, "say": f"{what.capitalize()} {value}%.", **out}


# ------------------------------------------------------------------ devices
_DEVICES = r"""
$c='AudioEndpoint','Camera','Image','Monitor','Mouse','Keyboard','DiskDrive','WPD','PrintQueue','Printer','Biometric','Bluetooth'
$all=@(Get-PnpDevice -PresentOnly -Class $c)
$bt=@($all|?{$_.InstanceId -match '^BTH(ENUM|LE)\\DEV_'}); $on=@()
if($bt){$on=@($bt|Get-PnpDeviceProperty -KeyName '{83DA6326-97A6-4088-9453-A1923F573B29} 15'|?{$_.Data}|%{$_.InstanceId})}
@{list=@($all|?{$_.Class -ne 'Bluetooth' -and $_.FriendlyName}|select @{n='Class';e={"$($_.Class)"}},FriendlyName,@{n='Ok';e={"$($_.Status)" -eq 'OK'}})
  bt=@($bt|?{$on -contains $_.InstanceId}|%{$_.FriendlyName})}|ConvertTo-Json -Depth 4 -Compress
"""  # noqa: E501
KINDS = {
    "AudioEndpoint": "Sound",
    "Camera": "Camera",
    "Image": "Camera",
    "Monitor": "Screen",
    "Mouse": "Mouse",
    "Keyboard": "Keyboard",
    "DiskDrive": "Drive",
    "WPD": "Phone or storage",
    "PrintQueue": "Printer",
    "Printer": "Printer",
    "Biometric": "Fingerprint or face",
}
_NOT_DEVICES = ("microsoft print to pdf", "onenote", "microsoft xps", "fax", "root print queue", "hid keyboard device", "remote desktop")
_devices: dict = {"at": 0.0, "out": None}


def devices(fresh: bool = False) -> dict:
    """What is connected now, by kind. Read-only."""
    _need_windows()
    if not fresh and _devices["out"] and time.monotonic() - _devices["at"] < 120:
        return _devices["out"]
    raw = pcinfo._ps(_DEVICES, 40)  # its own process: this takes seconds, and the volume must not wait behind it
    if raw is None:
        raise ControlError("Windows did not list the devices just now. Try again.", 503)
    seen, items = set(), []
    linked = {str(n) for n in raw.get("bt") or [] if n}
    for name in sorted(linked):
        items.append({"kind": "Bluetooth", "name": name, "ok": True})
        seen.add(("Bluetooth", name))
    for d in raw.get("list") or []:
        kind, name = KINDS.get(d.get("Class")), " ".join(str(d.get("FriendlyName") or "").split())
        if not kind or not name or (kind, name) in seen or name.endswith(":\\") or any(x in name.lower() for x in _NOT_DEVICES):
            continue
        seen.add((kind, name))
        items.append({"kind": kind, "name": name, "ok": bool(d.get("Ok"))})
    items.sort(key=lambda x: (x["kind"], x["name"]))
    _devices.update(at=time.monotonic(), out={"items": items, "count": len(items)})
    return _devices["out"]


# ------------------------------------------------------------------ windows and apps, with their icons
_icons: dict[str, str] = {}


def _icon(path: str) -> str:
    """The icon Windows shows for a program, as a data address; "" when there is none."""
    if path not in _icons:
        try:
            out = _helper.ask(wait=5, do="icon", path=path, size=48, flags=4)
        except ControlError:
            return ""
        if len(_icons) > 300:
            _icons.clear()
        _icons[path] = f"data:image/png;base64,{out['png']}" if out.get("png") else ""
    return _icons[path]


def thumb(path: str) -> str:
    """The small picture File Explorer shows for a photo, video or document; "" when it has none."""
    _need_windows()
    try:
        out = _helper.ask(wait=6, do="icon", path=path, size=160, flags=8)  # a preview or nothing, never a plain icon
    except ControlError:
        return ""
    return f"data:image/png;base64,{out['png']}" if out.get("png") else ""


def open_windows(limit: int = 12) -> dict:
    """The windows you could switch to, front one first."""
    _need_windows()
    import psutil

    from . import hands

    hands._aware()
    out = []
    front = hands._front()
    for w in hands._windows():
        title = hands._title(w)
        if not title:
            continue
        pid = hands.wintypes.DWORD()
        hands.user32.GetWindowThreadProcessId(hands.wintypes.HWND(w), hands.ctypes.byref(pid))
        try:
            exe = psutil.Process(pid.value).exe()
        except (psutil.Error, OSError):
            exe = ""
        out.append(
            {
                "id": int(w),
                "title": title[:120],
                "program": hands._program(w),
                "front": w == front,
                "page": hands._is_page(w),
                "icon": _icon(exe) if exe else "",
            }
        )
        if len(out) >= limit:
            break
    return {"windows": out}


def focus(name: str = "", window: int = 0) -> str:
    """Bring a window to the front, by its number from open_windows() or by a word from its title or program."""
    _need_windows()
    pcrules.check("apps")
    from . import hands

    hands._aware()
    wins = [w for w in hands._windows() if hands._title(w)]
    want = " ".join(name.casefold().split())
    hit = (
        [w for w in wins if w == window]
        if window
        else [
            w
            for w in wins
            if want
            and not hands._is_page(w)
            and (want in hands._title(w).casefold() or want.replace(" ", "") in hands._program(w).casefold())
        ]
    )
    if not hit:
        raise ControlError(f"No open window matches “{name}”." if name else "That window is closed.", 404)
    if not hands._raise(hit[0]):
        raise ControlError("Windows did not let me switch. Click the window once.", 409)
    return f"Switched to “{hands._title(hit[0])[:60]}”."


def apps(q: str = "", limit: int = 24) -> dict:
    """Installed apps with their icons, from the Start menu's own list."""
    _need_windows()
    from .. import pc_apps

    want = q.casefold().split()
    rows = [a for a in pc_apps.installed() if all(w in a["name"].casefold() for w in want)]
    return {"count": len(rows), "apps": [{"name": a["name"], "icon": _icon(f"shell:AppsFolder\\{a['id']}")} for a in rows[:limit]]}


def warm() -> None:
    """Start the helper behind the scenes, so the first command does not wait for it."""
    if WIN and not (_helper.proc and _helper.proc.poll() is None):
        threading.Thread(target=lambda: _quiet(levels), name="pc-desk-warm", daemon=True).start()


def _quiet(fn) -> None:
    try:
        fn()
    except ControlError:
        pass
