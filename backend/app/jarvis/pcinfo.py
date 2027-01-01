"""JARVIS PC Intelligence: what this computer is, what it is doing, and what slows it down. Read-only.

Sources are the operating system itself: psutil for live counters, Windows CIM/WMI (one fixed PowerShell script,
no user input) for hardware, the registry for installed and startup apps, the Event Log for recent errors, and
`netsh` for Wi-Fi. Nothing here changes, closes or deletes anything.

Safety model:
- On by default (JARVIS_PC_INSIGHT), but it only answers requests that come from this same machine (loopback) and
  never on a hosted server (Render, Heroku, Cloud Run, Vercel): there it would describe the server, not your PC.
- Window titles and installed apps are private, so they follow the same rule.
- Every PowerShell call is a constant script with a timeout; failures degrade to "not available", never to guesses.
"""

from __future__ import annotations

import asyncio
import ctypes
import json
import logging
import os
import platform
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta

import psutil

from ..config import settings

log = logging.getLogger(__name__)

LOOPBACK = {"127.0.0.1", "::1", "localhost"}
HOSTED_ENV = ("RENDER", "DYNO", "K_SERVICE", "VERCEL", "FLY_APP_NAME", "RAILWAY_ENVIRONMENT")
WIN = sys.platform == "win32"
SPEC_TTL = 6 * 3600  # hardware does not change while the PC runs, and the CIM query takes seconds ("Refresh" reads it again)
HISTORY_DAYS = 7
_NO_WINDOW = 0x08000000 if WIN else 0  # CREATE_NO_WINDOW: no console flashes on the desktop

_cache: dict[str, tuple[float, object]] = {}
_lock = threading.Lock()
_net_last: dict[str, float] = {}
_gpu_last: dict = {}


class InsightError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


# ---------------------------------------------------------------- access
def hosted() -> bool:
    return any(os.environ.get(k) for k in HOSTED_ENV)


def local_ok() -> bool:
    """PC Intelligence may run in this process at all (not on a hosted server, not switched off)."""
    return settings.jarvis_pc_insight and not hosted()


def access(client_host: str | None) -> dict:
    local = (client_host or "") in LOOPBACK
    if not settings.jarvis_pc_insight:
        reason = "PC Intelligence is switched off (JARVIS_PC_INSIGHT=false in backend/.env)."
    elif hosted():
        reason = ("I'm connected to a hosted server, so I can't see your PC. Run Autopilot on your computer "
                  "(the desktop app or start-dev) and I can read it.")
    elif not local:
        reason = "PC details are only shown to this same computer, not to other devices on the network."
    else:
        reason = ""
    return {"enabled": not reason, "local": local, "hosted": hosted(), "reason": reason, "platform": sys.platform}


def require(client_host: str | None) -> None:
    a = access(client_host)
    if not a["enabled"]:
        raise InsightError(a["reason"], 403)


def _cached(key: str, ttl: float, fn):
    with _lock:
        hit = _cache.get(key)
        if hit and time.time() - hit[0] < ttl:
            return hit[1]
    value = fn()
    with _lock:
        _cache[key] = (time.time(), value)
    return value


# ---------------------------------------------------------------- helpers
def _gb(n: float | int | None, nd: int = 1) -> float | None:
    return round(n / 2**30, nd) if n else None


def _run(cmd: list[str], timeout: float = 8) -> str:
    try:
        out = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, creationflags=_NO_WINDOW,
                             encoding="utf-8", errors="replace")
    except (OSError, subprocess.TimeoutExpired):
        return ""
    return (out.stdout or "").strip()


def _ps(script: str, timeout: float = 25):
    """Run a constant PowerShell script that prints JSON; None when unavailable."""
    if not WIN:
        return None
    exe = shutil.which("powershell") or shutil.which("pwsh")
    if not exe:
        return None
    raw = _run([exe, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command",
                "$ErrorActionPreference='SilentlyContinue'; " + script], timeout)
    if not raw:
        return None
    try:
        return json.loads(raw)
    except ValueError:
        log.debug("PowerShell returned non-JSON: %s", raw[:200])
        return None


def _list(v) -> list:
    if v is None:
        return []
    return v if isinstance(v, list) else [v]


def _ms_date(v) -> str:
    """CIM dates arrive as "/Date(1764633600000)/"."""
    m = re.search(r"\d{10,}", str(v or ""))
    return datetime.fromtimestamp(int(m.group(0)) / 1000, UTC).date().isoformat() if m else ""


# ---------------------------------------------------------------- hardware & OS (slow, cached)
_SPEC_PS = r"""
$cs=Get-CimInstance Win32_ComputerSystem; $os=Get-CimInstance Win32_OperatingSystem
$cpu=Get-CimInstance Win32_Processor; $gpu=Get-CimInstance Win32_VideoController
$bios=Get-CimInstance Win32_BIOS; $bb=Get-CimInstance Win32_BaseBoard
$ram=Get-CimInstance Win32_PhysicalMemory; $disk=Get-PhysicalDisk
$snd=Get-CimInstance Win32_SoundDevice
$cam=Get-CimInstance Win32_PnPEntity -Filter "PNPClass='Camera' OR PNPClass='Image'"
$gk='HKLM:\SYSTEM\ControlSet001\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}\0*'
$vram=Get-ItemProperty $gk -Name 'HardwareInformation.qwMemorySize','DriverDesc'
$bat=Get-CimInstance Win32_Battery
[pscustomobject]@{
 cs=$cs|select Manufacturer,Model,SystemType,TotalPhysicalMemory
 os=$os|select Caption,Version,BuildNumber,OSArchitecture,InstallDate,LastBootUpTime
 cpu=@($cpu|select Name,NumberOfCores,NumberOfLogicalProcessors,MaxClockSpeed,L2CacheSize,L3CacheSize)
 gpu=@($gpu|select Name,AdapterRAM,DriverVersion,CurrentHorizontalResolution,CurrentVerticalResolution,CurrentRefreshRate,Status)
 vram=@($vram|select DriverDesc,@{n='bytes';e={$_.'HardwareInformation.qwMemorySize'}})
 bios=$bios|select Manufacturer,SMBIOSBIOSVersion,ReleaseDate
 board=$bb|select Manufacturer,Product
 ram=@($ram|select Capacity,Speed,Manufacturer,DeviceLocator)
 disks=@($disk|select FriendlyName,MediaType,BusType,Size,HealthStatus)
 sound=@($snd|select Name,Status)
 cams=@($cam|select Name,Status)
 battery=@($bat|select Name,DesignCapacity,FullChargeCapacity,EstimatedChargeRemaining)
} | ConvertTo-Json -Depth 4 -Compress
"""


def _drive(x: dict) -> dict:
    name = x.get("FriendlyName", "")
    bus = {17: "NVMe", 11: "SATA", 7: "USB", 8: "RAID", 10: "SAS", 12: "SD"}.get(x.get("BusType"), str(x.get("BusType", "")))
    kind = {3: "HDD", 4: "SSD", "HDD": "HDD", "SSD": "SSD"}.get(x.get("MediaType"), "")
    if not kind:  # Intel RST hides NVMe drives behind a "RAID" bus with an unspecified media type
        kind = "SSD" if re.search(r"nvme|ssd", name, re.I) or bus == "NVMe" else "USB drive" if bus == "USB" else "Unknown"
    health = {0: "Healthy", 1: "Warning", 2: "Unhealthy"}.get(x.get("HealthStatus"), str(x.get("HealthStatus") or ""))
    return {"name": name, "type": kind, "bus": bus, "size_gb": _gb(x.get("Size"), 0), "health": health}


def _spec_windows() -> dict:
    d = _ps(_SPEC_PS, timeout=40) or {}
    cs, os_ = d.get("cs") or {}, d.get("os") or {}
    vram = {v.get("DriverDesc"): v.get("bytes") for v in _list(d.get("vram")) if v.get("bytes")}
    gpus = []
    for g in _list(d.get("gpu")):
        name = g.get("Name") or ""
        size = vram.get(name) or g.get("AdapterRAM")  # AdapterRAM is 32-bit (caps at 4 GB): prefer the registry
        integrated = bool(re.search(r"\b(UHD|HD Graphics|Iris|Radeon\(TM\) Graphics|Vega \d+ Graphics)\b", name))
        res = (f"{g['CurrentHorizontalResolution']} × {g['CurrentVerticalResolution']}"
               if g.get("CurrentHorizontalResolution") else "")
        gpus.append({"name": name, "vram_gb": _gb(size), "shared": integrated, "driver": g.get("DriverVersion", ""),
                     "resolution": res, "refresh_hz": g.get("CurrentRefreshRate"), "status": g.get("Status", "")})
    cpus = _list(d.get("cpu"))
    cpu = cpus[0] if cpus else {}
    bios, board = d.get("bios") or {}, d.get("board") or {}
    batteries = [b for b in _list(d.get("battery")) if b]
    return {
        "manufacturer": cs.get("Manufacturer", ""), "model": cs.get("Model", ""),
        "os": {"name": os_.get("Caption", platform.platform()), "version": os_.get("Version", platform.version()),
               "build": os_.get("BuildNumber", ""), "arch": os_.get("OSArchitecture", platform.machine()),
               "installed": _ms_date(os_.get("InstallDate"))},
        "cpu": {"name": (cpu.get("Name") or platform.processor()).strip(), "cores": cpu.get("NumberOfCores"),
                "threads": cpu.get("NumberOfLogicalProcessors"), "max_mhz": cpu.get("MaxClockSpeed"),
                "l2_kb": cpu.get("L2CacheSize"), "l3_kb": cpu.get("L3CacheSize")},
        "gpus": gpus,
        "ram": {"total_gb": _gb(cs.get("TotalPhysicalMemory") or psutil.virtual_memory().total),
                "modules": [{"gb": _gb(m.get("Capacity"), 0), "mhz": m.get("Speed"),
                             "maker": "" if re.fullmatch(r"[0-9A-Fa-f]{2,8}", (m.get("Manufacturer") or "").strip())
                             else (m.get("Manufacturer") or "").strip(),  # bare JEDEC codes like "0080" say nothing
                             "slot": m.get("DeviceLocator", "")} for m in _list(d.get("ram"))]},
        "drives": [_drive(x) for x in _list(d.get("disks"))],
        "board": {"maker": board.get("Manufacturer", ""), "product": board.get("Product", "")},
        "bios": {"maker": bios.get("Manufacturer", ""), "version": bios.get("SMBIOSBIOSVersion", ""),
                 "date": _ms_date(bios.get("ReleaseDate"))},
        "audio": [{"name": s.get("Name", ""), "status": s.get("Status", "")} for s in _list(d.get("sound"))],
        "cameras": [{"name": c.get("Name", ""), "status": c.get("Status", "")} for c in _list(d.get("cams"))
                    if re.search(r"cam|video|ir |infrared", c.get("Name") or "", re.I)],  # the Image class also has scanners
        "battery_health": [
            {"name": b.get("Name", ""), "design_mwh": b.get("DesignCapacity"), "full_mwh": b.get("FullChargeCapacity"),
             "wear_pct": (round(100 - b["FullChargeCapacity"] / b["DesignCapacity"] * 100)
                          if b.get("DesignCapacity") and b.get("FullChargeCapacity") else None)}
            for b in batteries],
        "source": "cim" if d else "basic",
    }


def _spec_basic() -> dict:
    return {
        "manufacturer": "", "model": platform.node(),
        "os": {"name": f"{platform.system()} {platform.release()}", "version": platform.version(), "build": "",
               "arch": platform.machine(), "installed": ""},
        "cpu": {"name": platform.processor() or platform.machine(), "cores": psutil.cpu_count(logical=False),
                "threads": psutil.cpu_count(), "max_mhz": int(psutil.cpu_freq().max) if psutil.cpu_freq() else None},
        "gpus": [], "ram": {"total_gb": _gb(psutil.virtual_memory().total), "modules": []}, "drives": [],
        "board": {}, "bios": {}, "audio": [], "cameras": [], "battery_health": [], "source": "basic",
    }


def specs(refresh: bool = False) -> dict:
    if refresh:
        _cache.pop("specs", None)

    def build():
        s = _spec_windows() if WIN else _spec_basic()
        if WIN and s["source"] == "basic":  # PowerShell blocked or missing: keep what psutil knows
            s = {**_spec_basic(), "source": "basic"}
        s["hostname"] = socket.gethostname()
        s["boot_time"] = datetime.fromtimestamp(psutil.boot_time(), UTC).isoformat()
        return s

    return {**_cached("specs", SPEC_TTL, build), "volumes": volumes()}  # free space does change


def volumes() -> list[dict]:
    out = []
    for part in psutil.disk_partitions(all=False):
        if "cdrom" in part.opts or not part.fstype:
            continue
        try:
            u = psutil.disk_usage(part.mountpoint)
        except (PermissionError, OSError):
            continue
        out.append({"mount": part.mountpoint, "fs": part.fstype, "total_gb": _gb(u.total), "free_gb": _gb(u.free),
                    "percent": round(u.percent)})
    return out


# ---------------------------------------------------------------- live counters
def _gpu_nvidia() -> dict | None:
    exe = shutil.which("nvidia-smi")
    if not exe:
        return None
    raw = _run([exe, "--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu",
                "--format=csv,noheader,nounits"], 6)
    if not raw:
        return None
    name, util, used, total, temp = [x.strip() for x in raw.splitlines()[0].split(",")]
    return {"name": name, "util": float(util), "vram_used_gb": round(float(used) / 1024, 1),
            "vram_total_gb": round(float(total) / 1024, 1), "temp_c": float(temp), "source": "nvidia-smi"}


def _gpu_counters() -> float | None:
    """3D load from the Windows "GPU Engine" counters, read straight from pdh.dll. Starting PowerShell for the same
    number once a minute was itself noticeable work for a small laptop."""
    from ctypes import wintypes

    class Value(ctypes.Structure):
        _fields_ = [("status", wintypes.DWORD), ("number", ctypes.c_double)]

    class Item(ctypes.Structure):
        _fields_ = [("name", wintypes.LPWSTR), ("value", Value)]

    pdh = ctypes.WinDLL("pdh")
    query, counter = ctypes.c_void_p(), ctypes.c_void_p()
    if pdh.PdhOpenQueryW(None, ctypes.c_size_t(0), ctypes.byref(query)):
        return None
    try:
        path = r"\GPU Engine(*engtype_3D)\Utilization Percentage"
        if pdh.PdhAddEnglishCounterW(query, path, ctypes.c_size_t(0), ctypes.byref(counter)):
            return None
        pdh.PdhCollectQueryData(query)
        time.sleep(1)  # a rate needs two readings
        if pdh.PdhCollectQueryData(query):
            return None
        size, count = wintypes.DWORD(0), wintypes.DWORD(0)
        as_double = 0x00000200 | 0x00008000  # PDH_FMT_DOUBLE | PDH_FMT_NOCAP100
        pdh.PdhGetFormattedCounterArrayW(counter, as_double, ctypes.byref(size), ctypes.byref(count), None)
        if not size.value:
            return None
        buf = ctypes.create_string_buffer(size.value)
        if pdh.PdhGetFormattedCounterArrayW(counter, as_double, ctypes.byref(size), ctypes.byref(count), buf):
            return None
        items = ctypes.cast(buf, ctypes.POINTER(Item))
        return sum(items[i].value.number for i in range(count.value) if items[i].value.status in (0, 1))
    finally:
        pdh.PdhCloseQuery(query)


def gpu_load() -> dict | None:
    """GPU utilisation: nvidia-smi when present, else the Windows "GPU Engine" counters (3D engine)."""
    nv = _gpu_nvidia()
    if nv:
        return nv
    if not WIN:
        return None
    try:
        util = _gpu_counters()
    except (OSError, AttributeError, ValueError):
        util = None
    if util is not None:
        return {"util": round(min(100.0, util), 1), "source": "windows-counters"}
    d = _ps(r"""$s=(Get-Counter '\GPU Engine(*engtype_3D)\Utilization Percentage' -SampleInterval 1 -MaxSamples 1).CounterSamples
[pscustomobject]@{util=($s|Measure-Object CookedValue -Sum).Sum} | ConvertTo-Json -Compress""", timeout=12)
    if not d or d.get("util") is None:
        return None
    return {"util": round(min(100.0, float(d["util"])), 1), "source": "windows-counters"}


_gpu_busy = threading.Lock()


def gpu_now() -> dict | None:
    """The last GPU reading, at once. An old one is measured again in the background: that takes seconds, and the rest
    of the PC's status should not wait for it."""
    if _gpu_last.get("at", 0) <= time.time() - 90 and _gpu_busy.acquire(blocking=False):
        def measure() -> None:
            try:
                _gpu_cached()
            finally:
                _gpu_busy.release()

        threading.Thread(target=measure, name="gpu-reading", daemon=True).start()
    return _gpu_last.get("value")


def _gpu_cached() -> dict | None:
    """The last GPU reading. The sampler refreshes it every minute; measuring means starting PowerShell, which is
    itself noticeable load on a small laptop, so the dashboard reuses a reading for up to 90 s."""
    if _gpu_last.get("at", 0) > time.time() - 90:
        return _gpu_last.get("value")
    value = gpu_load()
    _gpu_last.update(at=time.time(), value=value)
    return value


def _net_rates() -> dict:
    io = psutil.net_io_counters()
    now = time.time()
    last = dict(_net_last)
    _net_last.update(t=now, rx=io.bytes_recv, tx=io.bytes_sent)
    if not last or now - last["t"] <= 0:
        return {"rx_kbps": None, "tx_kbps": None, "rx_total_gb": _gb(io.bytes_recv), "tx_total_gb": _gb(io.bytes_sent)}
    dt = now - last["t"]
    return {"rx_kbps": round(max(0, io.bytes_recv - last["rx"]) * 8 / 1000 / dt, 1),
            "tx_kbps": round(max(0, io.bytes_sent - last["tx"]) * 8 / 1000 / dt, 1),
            "rx_total_gb": _gb(io.bytes_recv), "tx_total_gb": _gb(io.bytes_sent)}


def _battery() -> dict | None:
    b = psutil.sensors_battery() if hasattr(psutil, "sensors_battery") else None
    if not b:
        return None
    left = None if b.secsleft in (psutil.POWER_TIME_UNLIMITED, psutil.POWER_TIME_UNKNOWN) or b.secsleft < 0 else b.secsleft
    if left and left > 2 * 86400:  # Windows says "unknown" as a huge number
        left = None
    return {"percent": round(b.percent), "plugged": bool(b.power_plugged), "minutes_left": round(left / 60) if left else None}


def temperatures() -> dict:
    """Temperatures where the OS exposes them. Windows usually needs admin rights for the ACPI thermal zone."""
    out: dict = {"cpu_c": None, "gpu_c": None, "note": ""}
    if hasattr(psutil, "sensors_temperatures"):
        try:
            t = psutil.sensors_temperatures()
            for key in ("coretemp", "k10temp", "cpu_thermal", "acpitz"):
                if t.get(key):
                    out["cpu_c"] = round(max(x.current for x in t[key]), 1)
                    break
        except (OSError, AttributeError):
            pass
    if out["cpu_c"] is None and WIN:
        d = _ps(r"""$z=Get-CimInstance -Namespace root/wmi MSAcpi_ThermalZoneTemperature
[pscustomobject]@{k=@($z|select -ExpandProperty CurrentTemperature)} | ConvertTo-Json -Compress""", timeout=10)
        vals = [v for v in _list((d or {}).get("k")) if isinstance(v, (int, float)) and v > 0]
        if vals:
            out["cpu_c"] = round(max(vals) / 10 - 273.15, 1)  # tenths of a kelvin
    nv = _gpu_last.get("value") or {}
    out["gpu_c"] = nv.get("temp_c")
    if out["cpu_c"] is None:
        out["note"] = "This PC doesn't report its CPU temperature to normal (non-administrator) programs."
    return out


def live() -> dict:
    vm, sw = psutil.virtual_memory(), psutil.swap_memory()
    freq = psutil.cpu_freq()
    per_core = psutil.cpu_percent(interval=0.25, percpu=True)
    sys_drive = os.environ.get("SystemDrive", "C:") + "\\" if WIN else "/"
    try:
        sd = psutil.disk_usage(sys_drive)
        system_disk = {"mount": sys_drive, "percent": round(sd.percent), "free_gb": _gb(sd.free), "total_gb": _gb(sd.total)}
    except OSError:
        system_disk = None
    return {
        "at": datetime.now(UTC).isoformat(),
        "cpu": {"percent": round(sum(per_core) / max(1, len(per_core)), 1), "per_core": per_core,
                "mhz": round(freq.current) if freq else None},
        "mem": {"percent": round(vm.percent), "used_gb": _gb(vm.used), "available_gb": _gb(vm.available),
                "total_gb": _gb(vm.total), "swap_percent": round(sw.percent), "swap_used_gb": _gb(sw.used)},
        "system_disk": system_disk,
        "volumes": volumes(),
        "net": _net_rates(),
        "gpu": gpu_now(),
        "battery": _battery(),
        "uptime_h": round((time.time() - psutil.boot_time()) / 3600, 1),
        "processes": len(psutil.pids()),
    }


class _ProcessInfo(ctypes.Structure):
    """The start of Windows' SYSTEM_PROCESS_INFORMATION record (64-bit layout comes from the field types)."""

    _fields_ = [
        ("next", ctypes.c_uint32), ("threads", ctypes.c_uint32), ("private_set", ctypes.c_int64),
        ("hard_faults", ctypes.c_uint32), ("threads_high", ctypes.c_uint32), ("cycles", ctypes.c_uint64),
        ("created", ctypes.c_int64), ("user", ctypes.c_int64), ("kernel", ctypes.c_int64),
        ("name_len", ctypes.c_uint16), ("name_max", ctypes.c_uint16), ("name", ctypes.c_void_p),
        ("priority", ctypes.c_int32), ("pid", ctypes.c_size_t), ("parent", ctypes.c_size_t),
        ("handles", ctypes.c_uint32), ("session", ctypes.c_uint32), ("key", ctypes.c_size_t),
        ("peak_virtual", ctypes.c_size_t), ("virtual", ctypes.c_size_t), ("page_faults", ctypes.c_uint32),
        ("peak_set", ctypes.c_size_t), ("working_set", ctypes.c_size_t),
    ]


def _all_processes() -> dict[tuple[int, int], tuple[str, float, int]]:
    """(pid, start time) -> (name, CPU seconds used so far, memory bytes) for every program.

    On Windows this is one system call, the one Task Manager uses. Asking about each process separately took about
    10 ms for every protected one, six seconds in all."""
    if WIN:
        size = ctypes.c_ulong(1 << 20)
        for _ in range(6):
            buf = ctypes.create_string_buffer(size.value)
            status = ctypes.windll.ntdll.NtQuerySystemInformation(5, buf, size, ctypes.byref(size)) & 0xFFFFFFFF
            if status != 0xC0000004:  # STATUS_INFO_LENGTH_MISMATCH: programs started meanwhile, so ask for more room
                break
            size = ctypes.c_ulong(size.value + (1 << 18))
        if status:
            raise OSError(f"NtQuerySystemInformation returned {status:#x}")
        out, at = {}, 0
        while True:
            p = _ProcessInfo.from_buffer(buf, at)
            name = ctypes.wstring_at(p.name, p.name_len // 2) if p.name else ""
            out[(p.pid, p.created)] = (name, (p.user + p.kernel) / 1e7, p.working_set)
            if not p.next:
                return out
            at += p.next
    out = {}
    for p in psutil.process_iter(["name", "create_time", "cpu_times", "memory_info"]):
        i = p.info
        if i.get("cpu_times") and i.get("memory_info"):
            out[(p.pid, i["create_time"])] = (i["name"] or "", i["cpu_times"].user + i["cpu_times"].system, i["memory_info"].rss)
    return out


_procs_lock = threading.Lock()
_procs_last: dict = {}  # {"at": when, "all": the last _all_processes(), "rows": the last grouped rows}
NOT_PROGRAMS = {"system idle process", "idle", "registry", "memory compression", "memcompression", "secure system"}


def _program_rows() -> list[dict]:
    with _procs_lock:
        age = time.monotonic() - _procs_last.get("at", -1e9)
        if age < 1.5:
            return _procs_last["rows"]
        if age > 90:  # no recent reading to compare with
            _procs_last.update(at=time.monotonic(), all=_all_processes())
            time.sleep(0.5)
        began, before = _procs_last["at"], _procs_last["all"]
        now, found = time.monotonic(), _all_processes()
        room = max(0.1, now - began) * (psutil.cpu_count() or 1)
        total_mem = psutil.virtual_memory().total
        closable = _closable_pids()
        grouped: dict[str, dict] = {}
        for key, (name, cpu_s, mem) in found.items():
            if not name or name.lower() in NOT_PROGRAMS:
                continue
            g = grouped.setdefault(name.lower(), {"name": name, "cpu": 0.0, "mem": 0, "count": 0, "pids": [], "closable": False})
            g["cpu"] += max(0.0, cpu_s - before[key][1] if key in before else 0.0) / room * 100
            g["mem"] += mem
            g["count"] += 1
            g["closable"] = g["closable"] or key[0] in closable
            if len(g["pids"]) < 5:
                g["pids"].append(key[0])
        rows = [{"name": g["name"], "cpu": round(min(100.0, g["cpu"]), 1), "mem_mb": round(g["mem"] / 2**20),
                 "count": g["count"], "pids": g["pids"], "closable": g["closable"],
                 "mem_pct": round(g["mem"] / total_mem * 100, 1)} for g in grouped.values()]
        _procs_last.update(at=now, all=found, rows=rows)
        return rows


# ---------------------------------------------------------------- processes, windows, services
def processes(limit: int = 15) -> dict:
    """Running programs grouped by name (Chrome runs dozens of processes). CPU is the average since the previous
    reading, or over half a second when there is no recent one."""
    rows = _program_rows()
    return {
        "count": sum(g["count"] for g in rows), "programs": len(rows),
        "by_cpu": sorted(rows, key=lambda r: r["cpu"], reverse=True)[:limit],
        "by_mem": sorted(rows, key=lambda r: r["mem_mb"], reverse=True)[:limit],
    }


def _closable_pids() -> set[int]:
    """Programs with an open window that PC control may close: not Windows itself, not Autopilot."""
    from . import computer

    try:
        pids = computer._windows_by_pid()
        return {pid for pid in pids if computer._closable_name(psutil.Process(pid).name())}
    except (psutil.Error, OSError, AttributeError):
        return set()


def windows() -> dict:
    """Visible top-level windows (title + program) and which one has focus. Windows only."""
    if not WIN:
        return {"supported": False, "windows": [], "focused": None}
    from ctypes import wintypes

    user32, dwm = ctypes.windll.user32, ctypes.windll.dwmapi
    found: list[dict] = []
    focused = user32.GetForegroundWindow()

    @ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)
    def each(hwnd, _):
        if not user32.IsWindowVisible(hwnd) or user32.GetWindow(hwnd, 4):  # GW_OWNER: skip owned pop-ups
            return True
        if user32.GetWindowLongW(hwnd, -20) & 0x80:  # WS_EX_TOOLWINDOW
            return True
        cloaked = ctypes.c_int(0)
        dwm.DwmGetWindowAttribute(hwnd, 14, ctypes.byref(cloaked), ctypes.sizeof(cloaked))  # DWMWA_CLOAKED
        if cloaked.value:
            return True
        n = user32.GetWindowTextLengthW(hwnd)
        if not n:
            return True
        buf = ctypes.create_unicode_buffer(n + 1)
        user32.GetWindowTextW(hwnd, buf, n + 1)
        pid = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        try:
            prog = psutil.Process(pid.value).name()
        except (psutil.Error, OSError):
            prog = ""
        found.append({"title": buf.value[:200], "program": prog, "pid": pid.value, "focused": hwnd == focused})
        return True

    user32.EnumWindows(each, 0)
    found = [w for w in found if w["title"] not in ("Program Manager", "Windows Input Experience")]
    return {"supported": True, "windows": found, "focused": next((w for w in found if w["focused"]), None)}


def services(limit: int = 200) -> dict:
    if not hasattr(psutil, "win_service_iter"):
        return {"supported": False, "running": [], "stopped_auto": [], "counts": {}}
    running, stopped_auto, counts = [], [], {"running": 0, "stopped": 0, "total": 0}
    for s in psutil.win_service_iter():
        try:
            d = s.as_dict()
        except (psutil.Error, OSError):
            continue
        counts["total"] += 1
        row = {"name": d.get("name"), "display": d.get("display_name"), "start": d.get("start_type"), "pid": d.get("pid")}
        if d.get("status") == "running":
            counts["running"] += 1
            running.append(row)
        else:
            counts["stopped"] += 1
            if d.get("start_type") == "automatic":
                stopped_auto.append(row)
    running.sort(key=lambda r: (r["display"] or "").lower())
    return {"supported": True, "counts": counts, "running": running[:limit], "stopped_auto": stopped_auto[:50]}


# ---------------------------------------------------------------- apps (registry), startup, network, errors, tools
def installed_apps() -> dict:
    if not WIN:
        return {"supported": False, "apps": []}
    import winreg

    keys = [
        (winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall", "all users"),
        (winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall", "all users"),
        (winreg.HKEY_CURRENT_USER, r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall", "you"),
    ]
    apps: dict[str, dict] = {}
    for hive, path, scope in keys:
        try:
            root = winreg.OpenKey(hive, path)
        except OSError:
            continue
        with root:
            for i in range(winreg.QueryInfoKey(root)[0]):
                try:
                    with winreg.OpenKey(root, winreg.EnumKey(root, i)) as k:
                        def val(name, k=k):
                            try:
                                return winreg.QueryValueEx(k, name)[0]
                            except OSError:
                                return None
                        name = val("DisplayName")
                        if not name or val("SystemComponent") == 1 or val("ParentKeyName"):
                            continue
                        date = str(val("InstallDate") or "")
                        apps.setdefault(name.lower(), {
                            "name": name, "version": str(val("DisplayVersion") or ""),
                            "publisher": str(val("Publisher") or ""),
                            "installed": f"{date[:4]}-{date[4:6]}-{date[6:8]}" if re.fullmatch(r"\d{8}", date) else "",
                            "size_mb": round(val("EstimatedSize") / 1024) if isinstance(val("EstimatedSize"), int) else None,
                            "scope": scope,
                        })
                except OSError:
                    continue
    rows = sorted(apps.values(), key=lambda a: a["name"].lower())
    return {"supported": True, "count": len(rows), "apps": rows}


def _startup_name(raw: str) -> str:
    """"MicrosoftEdgeAutoLaunch_D778F8F0..." -> "Microsoft Edge"; plain names stay as they are."""
    name = re.sub(r"_[0-9A-F]{16,}$", "", raw)
    if name.endswith("AutoLaunch"):  # browsers register "<CamelName>AutoLaunch_<hash>" once per profile
        name = re.sub(r"(?<=[a-z])(?=[A-Z])", " ", name.removesuffix("AutoLaunch"))
    return name.strip() or raw


def startup_apps() -> dict:
    if not WIN:
        return {"supported": False, "apps": []}
    d = _ps(r"""@(Get-CimInstance Win32_StartupCommand | select Name,Command,Location,User) | ConvertTo-Json -Compress""")
    apps = []
    for a in _list(d):
        loc = a.get("Location") or ""
        where = ("Startup folder" if "Startup" in loc else
                 "Registry (all users)" if loc.startswith("HKLM") else "Registry (you)" if loc.startswith("HKU") or
                 loc.startswith("HKCU") else loc)
        cmd = a.get("Command") or ""
        exe = re.search(r'"?([^"]+?\.(?:exe|lnk|bat|cmd))', cmd, re.I)
        program = os.path.basename(exe.group(1)) if exe else cmd[:80]
        apps.append({"name": _startup_name(a.get("Name", "")), "where": where, "program": program, "command": cmd[:300]})
    return {"supported": True, "count": len(apps), "apps": apps}


def network() -> dict:
    stats, addrs = psutil.net_if_stats(), psutil.net_if_addrs()
    ifaces = []
    for name, st in stats.items():
        if not st.isup or name.lower().startswith(("loopback", "lo")):
            continue
        ips = [a.address for a in addrs.get(name, []) if a.family == socket.AF_INET]
        ip6 = [a.address.split("%")[0] for a in addrs.get(name, []) if a.family == socket.AF_INET6]
        if not ips and not ip6:
            continue
        mac = next((a.address for a in addrs.get(name, []) if a.family == psutil.AF_LINK), "")
        ifaces.append({"name": name, "ipv4": ips, "ipv6": ip6[:2], "mac": mac, "speed_mbps": st.speed or None, "mtu": st.mtu})
    wifi = {}
    if WIN:
        raw = _run(["netsh", "wlan", "show", "interfaces"], 6)
        for key, field in (("SSID", "ssid"), ("Signal", "signal"), ("State", "state"), ("Radio type", "radio"),
                           ("Receive rate (Mbps)", "rx_mbps"), ("Channel", "channel"), ("Authentication", "auth")):
            m = re.search(rf"^\s*{re.escape(key)}\s*:\s*(.+)$", raw, re.M)
            if m:
                wifi[field] = m.group(1).strip()
    try:
        socket.create_connection(("1.1.1.1", 443), timeout=3).close()
        online = True
    except OSError:
        online = False
    return {"online": online, "interfaces": ifaces, "wifi": wifi, "hostname": socket.gethostname()}


def recent_errors(hours: int = 24, limit: int = 40) -> dict:
    if not WIN:
        return {"supported": False, "events": [], "by_source": []}
    script = r"""$f=@{LogName=@('System','Application');Level=@(1,2);StartTime=(Get-Date).AddHours(-HOURS)}
@(Get-WinEvent -FilterHashtable $f -MaxEvents LIMIT |
 select @{n='at';e={$_.TimeCreated.ToUniversalTime().ToString('o')}},ProviderName,Id,Level,LogName,
 @{n='msg';e={(($_.Message -split "`n")[0]).Trim()}}) | ConvertTo-Json -Compress"""
    script = script.replace("HOURS", str(int(hours))).replace("LIMIT", str(int(limit)))
    events = [{"at": e.get("at"), "source": e.get("ProviderName", ""), "id": e.get("Id"),
               "level": "Critical" if e.get("Level") == 1 else "Error", "log": e.get("LogName", ""),
               "message": (e.get("msg") or f"Event {e.get('Id')} (Windows has no text for it)")[:300]}
              for e in _list(_ps(script, timeout=30))]
    by: dict[str, int] = {}
    for e in events:
        by[e["source"]] = by.get(e["source"], 0) + 1
    return {"supported": True, "hours": hours, "events": events,
            "by_source": sorted(({"source": k, "count": v} for k, v in by.items()), key=lambda x: -x["count"])}


DEV_TOOLS = {  # id -> (executable, version arguments)
    "python": ("python", ["--version"]), "node": ("node", ["--version"]), "npm": ("npm", ["--version"]),
    "git": ("git", ["--version"]), "vscode": ("code", ["--version"]), "docker": ("docker", ["--version"]),
    "java": ("java", ["-version"]), "ollama": ("ollama", ["--version"]), "pip": ("pip", ["--version"]),
    "go": ("go", ["version"]), "rustc": ("rustc", ["--version"]), "dotnet": ("dotnet", ["--version"]),
}


def dev_tools() -> dict:
    def probe(item):
        tool, (exe, args) = item
        path = shutil.which(exe)
        if not path:
            return tool, {"installed": False}
        try:
            out = subprocess.run([path, *args], capture_output=True, text=True, timeout=8, creationflags=_NO_WINDOW,
                                 encoding="utf-8", errors="replace")
            text = (out.stdout or out.stderr or "").strip().splitlines()
        except (OSError, subprocess.TimeoutExpired):
            text = []
        m = re.search(r"\d+\.\d+(?:\.\d+)?", text[0] if text else "")
        return tool, {"installed": True, "version": m.group(0) if m else "", "path": path}

    with ThreadPoolExecutor(max_workers=6) as pool:
        tools = dict(pool.map(probe, DEV_TOOLS.items()))
    return {"tools": tools, "backend_python": platform.python_version()}


# ---------------------------------------------------------------- analysis
HEAVY_STARTUP = re.compile(r"teams|onedrive|edge|chrome|grammarly|mcafee|norton|spotify|discord|steam|adobe|skype|zoom|"
                           r"dropbox|epic|origin|ubisoft|cortana|whatsapp", re.I)


def _spans_minutes(rows: list[dict]) -> float:
    stamps = [datetime.fromisoformat(r["at"]) for r in rows if r.get("at")]
    return (max(stamps) - min(stamps)).total_seconds() / 60 if len(stamps) >= 2 else 0.0


def week_findings(rows: list[dict]) -> list[dict]:
    """What the last seven days say that one look cannot: days that were much busier than today and which program was
    behind it, and a system drive that is filling up."""
    out: list[dict] = []
    days: dict = {}
    for r in rows:
        days.setdefault(datetime.fromisoformat(r["at"]).astimezone().date(), []).append(r)
    days = {d: v for d, v in days.items() if len(v) >= 60}  # an hour of readings, or the day says little
    today = datetime.now().astimezone().date()
    avg = {d: sum(x["cpu"] for x in v) / len(v) for d, v in days.items()}
    busy = sorted(d for d in days if d != today and avg[d] >= 80)
    if busy and today in days:
        apps: dict[str, int] = {}
        total = 0
        for d in busy:
            for x in days[d]:
                total += 1
                if x["top_app"]:
                    apps[x["top_app"]] = apps.get(x["top_app"], 0) + 1
        name, n = max(apps.items(), key=lambda kv: kv[1]) if apps else ("", 0)
        when = ", ".join(f"{d.day} {d:%b}" for d in busy)
        mean = sum(avg[d] for d in busy) / len(busy)
        who = f" {name} was the busiest program in {n / total * 100:.0f}% of those readings." if n >= total * 0.25 else ""
        better = avg[today] < 70
        out.append({"id": "week", "level": "low" if better else "medium", "kind": "fact", "fixes": [],
                    "title": "It was much busier on earlier days" if better else "Busy for several days",
                    "text": f"The processor averaged {mean:.0f}% on {when}.{who} Today it averages {avg[today]:.0f}%."})
    ends = [(d, days[d][-1]["disk"]) for d in sorted(days) if days[d][-1]["disk"] is not None]
    for i in range(len(ends) - 1, 0, -1):  # after a clean-up, only the days since then count
        if ends[i][1] <= ends[i - 1][1] - 3:
            ends = ends[i:]
            break
    if len(ends) >= 3:
        rate = (ends[-1][1] - ends[0][1]) / (ends[-1][0] - ends[0][0]).days
        if rate >= 0.5:
            left = max(1, round((100 - ends[-1][1]) / rate))
            if left <= 30:
                out.append({"id": "filling", "level": "medium", "kind": "estimate", "fixes": [_FIX_STORAGE, _FIX_BIG],
                            "title": "The system drive is filling up", "text": f"It went from {ends[0][1]:.0f}% to "
                            f"{ends[-1][1]:.0f}% full since {ends[0][0].day} {ends[0][0]:%b}. At this rate it is full in "
                            f"about {left} days."})
    return out


_FIX_STORAGE = {"kind": "open", "app": "storage", "label": "Open Storage settings"}
_FIX_BIG = {"kind": "files", "folder": "downloads", "label": "Show my largest downloads"}
_FIX_STARTUP = {"kind": "open", "app": "startupapps", "label": "Choose startup apps"}
COST = {"high": 25, "medium": 10, "low": 3, "ok": 0}  # health points each finding takes off 100


def analyze(history_rows: list[dict] | None = None, week: list[dict] | None = None) -> dict:
    """What is slowing the PC down: measured facts first, then suggestions, each with the fixes the page can offer.
    Never closes or changes anything itself."""
    lv, pr = live(), processes(15)
    sp = specs()
    findings: list[dict] = []

    def add(level, title, text, kind="fact", fixes=()):
        findings.append({"id": re.sub(r"[^a-z]+", "-", title.lower()), "level": level, "title": title, "text": text,
                         "kind": kind, "fixes": list(fixes)})

    def closers(rows, key, least):
        """The biggest programs PC control may close. The page leaves out the browser it is shown in."""
        return [{"kind": "close", "name": r["name"], "mem_mb": r["mem_mb"], "label": f"Close {r['name'].removesuffix('.exe')}"}
                for r in rows if r.get("closable") and r[key] >= least][:3]

    top_cpu = pr["by_cpu"][0] if pr["by_cpu"] else None
    top_mem = pr["by_mem"][0] if pr["by_mem"] else None
    if lv["cpu"]["percent"] >= 80:
        add("high", "Processor is busy", f"CPU is at {lv['cpu']['percent']:.0f}%"
            + (f", mostly {top_cpu['name']} ({top_cpu['cpu']}%)." if top_cpu else "."), fixes=closers(pr["by_cpu"], "cpu", 5))
    if lv["mem"]["percent"] >= 85:
        add("high", "Memory is nearly full", f"RAM is {lv['mem']['percent']}% used ({lv['mem']['available_gb']} GB free)"
            + (f"; {top_mem['name']} uses the most ({top_mem['mem_mb']} MB)." if top_mem else "."),
            fixes=closers(pr["by_mem"], "mem_mb", 200))
    elif lv["mem"]["percent"] >= 70 and top_mem:
        add("medium", "Memory is filling up", f"RAM is {lv['mem']['percent']}% used; {top_mem['name']} holds "
            f"{top_mem['mem_mb']} MB.", fixes=closers(pr["by_mem"], "mem_mb", 200))
    if lv["mem"]["swap_percent"] >= 60:
        add("medium", "Using the page file", f"The page file is {lv['mem']['swap_percent']}% used, which means Windows "
            "is moving memory to disk. That feels like stutter.")
    sd = lv.get("system_disk")
    if sd and sd["percent"] >= 90:
        add("high", "System drive almost full", f"{sd['mount']} is {sd['percent']}% full ({sd['free_gb']} GB free). "
            "Windows slows down below about 10% free space.", fixes=[_FIX_STORAGE, _FIX_BIG])
    total_ram = (sp.get("ram") or {}).get("total_gb") or lv["mem"]["total_gb"]
    if total_ram and total_ram < 7.5:
        add("medium", "Limited RAM", f"This PC has {total_ram} GB of RAM. Modern browsers and IDEs comfortably need 8 GB "
            "or more, so heavy multitasking will feel slow.", "estimate")
    hdd = [d for d in sp.get("drives", []) if d["type"] == "HDD"]
    if hdd:
        add("medium", "Hard disk drive", f"{hdd[0]['name']} is a spinning hard disk. If Windows runs from it, an SSD "
            "is the single biggest speed upgrade.", "estimate")
    for d in sp.get("drives", []):
        if d["health"] not in ("Healthy", "", "None"):
            add("high", "Drive health", f"{d['name']} reports health: {d['health']}. Back up important files.")
    try:
        st = _cached("startup", 300, startup_apps)
    except Exception:  # noqa: BLE001 - optional
        st = {"apps": []}
    heavy = sorted({a["name"] for a in st.get("apps", []) if HEAVY_STARTUP.search(a["name"] + a["command"])})
    if len(st.get("apps", [])) >= 8 or len(heavy) >= 3:
        add("medium", "Many startup apps", f"{len(st['apps'])} programs start with Windows"
            + (f", including {', '.join(heavy[:6])}" if heavy else "")
            + ". Turning off the ones you don't need makes boot and idle faster.", "suggestion", [_FIX_STARTUP])
    if lv["uptime_h"] > 72:
        add("low", "No restart for a while", f"Running for {int(lv['uptime_h'] // 24)} days. A restart clears leaked "
            "memory and finishes pending updates.", "suggestion")
    if _spans_minutes(history_rows or []) >= 45:  # a few samples are not "all hour"
        cpu_avg = sum(r["cpu"] for r in history_rows) / len(history_rows)
        mem_avg = sum(r["mem"] for r in history_rows) / len(history_rows)
        if cpu_avg >= 60:
            add("medium", "Busy all hour", f"Average CPU over the last hour was {cpu_avg:.0f}%.")
        if mem_avg >= 80:
            add("medium", "High memory all hour", f"Average memory use over the last hour was {mem_avg:.0f}%.")
    b = lv.get("battery")
    if b and not b["plugged"] and b["percent"] <= 20:
        add("medium", "Low battery", f"Battery at {b['percent']}%. Windows may throttle the CPU to save power.")
    for bh in sp.get("battery_health", []):
        if bh.get("wear_pct") and bh["wear_pct"] >= 30:
            add("low", "Battery wear", f"The battery holds about {100 - bh['wear_pct']}% of its original capacity.")
    findings += week_findings(week or [])
    if not findings:
        add("ok", "Nothing overloaded", "CPU, memory and disks are in a healthy range right now.")
    order = {"high": 0, "medium": 1, "low": 2, "ok": 3}
    findings.sort(key=lambda f: order[f["level"]])
    score = max(5, 100 - sum(COST[f["level"]] for f in findings))
    return {"findings": findings, "live": lv, "top_cpu": pr["by_cpu"][:5], "top_mem": pr["by_mem"][:5], "score": score,
            "verdict": "Running well" if score >= 90 else "Fine, with a few things to fix" if score >= 65 else
            "Needs attention", "at": datetime.now(UTC).isoformat()}


def analyze_now(db) -> dict:
    week = _rows(db, HISTORY_DAYS * 24)
    hour = datetime.now(UTC) - timedelta(hours=1)
    return analyze([r for r in week if datetime.fromisoformat(r["at"]) >= hour], week)


# ---------------------------------------------------------------- history (sampled by the background worker)
def sample() -> dict:
    lv = live()
    pr_top = ""
    try:
        by_cpu = processes()["by_cpu"]
        pr_top = by_cpu[0]["name"] if by_cpu else ""
    except (psutil.Error, OSError):
        pass
    _gpu_last.update(at=time.time(), value=gpu_load())
    g = _gpu_last.get("value") or {}
    return {"cpu": lv["cpu"]["percent"], "mem": lv["mem"]["percent"],
            "disk": (lv.get("system_disk") or {}).get("percent"), "rx_kbps": lv["net"]["rx_kbps"],
            "tx_kbps": lv["net"]["tx_kbps"], "gpu": g.get("util"),
            "battery": (lv.get("battery") or {}).get("percent"), "top_app": pr_top[:120]}


def record_sample(db) -> None:
    from ..models import PcSample

    last = db.query(PcSample.at).order_by(PcSample.at.desc()).first()
    if last and settings.jarvis_pc_sample_seconds > 0:  # the backend and the PC bridge may both be running
        at = last[0] if last[0].tzinfo else last[0].replace(tzinfo=UTC)
        if (datetime.now(UTC) - at).total_seconds() < settings.jarvis_pc_sample_seconds * 0.5:
            return
    s = sample()
    db.add(PcSample(at=datetime.now(UTC), **s))
    cutoff = datetime.now(UTC) - timedelta(days=HISTORY_DAYS)
    db.query(PcSample).filter(PcSample.at < cutoff).delete(synchronize_session=False)
    db.commit()
    try:
        from . import pcwatch

        pcwatch.check(db, _battery(), (processes()["by_mem"] or [None])[0])
    except Exception:  # noqa: BLE001 - a failed alert must not stop the readings
        db.rollback()
        log.exception("PC auto-watch failed")
    try:
        from . import pcdaily

        pcdaily.run_due(db)
    except Exception:  # noqa: BLE001
        db.rollback()
        log.exception("ALTRON's scheduled work on this PC failed")


FIELDS = ("cpu", "mem", "disk", "gpu", "rx_kbps", "tx_kbps", "battery", "top_app")
MAX_POINTS = 300  # a chart is a few hundred pixels wide


def _rows(db, hours: int) -> list[dict]:
    from ..models import PcSample

    since = datetime.now(UTC) - timedelta(hours=hours)
    found = (db.query(PcSample.at, *(getattr(PcSample, f) for f in FIELDS)).filter(PcSample.at >= since)
             .order_by(PcSample.at).all())
    return [{"at": r[0].replace(tzinfo=r[0].tzinfo or UTC).isoformat(), **dict(zip(FIELDS, r[1:], strict=True))}
            for r in found]


def _thin(points: list[dict], hours: int) -> tuple[list[dict], int]:
    """Average neighbouring readings into at most MAX_POINTS equal time steps; returns them and the step in seconds."""
    if len(points) <= MAX_POINTS:
        return points, 0
    step = hours * 3600 // MAX_POINTS
    groups: dict[int, list[dict]] = {}
    for p in points:
        groups.setdefault(int(datetime.fromisoformat(p["at"]).timestamp()) // step, []).append(p)
    out = []
    for g in groups.values():
        row = {"at": g[len(g) // 2]["at"]}
        for f in FIELDS[:-1]:
            vals = [p[f] for p in g if p[f] is not None]
            row[f] = round(sum(vals) / len(vals), 1) if vals else None
        names = [p["top_app"] for p in g if p["top_app"]]
        row["top_app"] = max(set(names), key=names.count) if names else ""
        out.append(row)
    return out, step


def history(db, hours: int = 24) -> dict:
    points = _rows(db, hours)

    def stat(key):
        vals = [p[key] for p in points if p[key] is not None]
        return {"avg": round(sum(vals) / len(vals), 1), "max": round(max(vals), 1)} if vals else None

    apps: dict[str, int] = {}
    for p in points:
        if p["top_app"]:
            apps[p["top_app"]] = apps.get(p["top_app"], 0) + 1
    shown, step = _thin(points, hours)
    return {"hours": hours, "points": shown, "step_s": step, "count": len(points),
            "summary": {k: stat(k) for k in ("cpu", "mem", "gpu", "disk")},
            "busiest_apps": sorted(({"name": k, "samples": v} for k, v in apps.items()), key=lambda x: -x["samples"])[:5],
            "interval_s": settings.jarvis_pc_sample_seconds}


class Sampler:
    """Records one PC sample per interval so the dashboard can show trends. Runs only on the user's own PC."""

    def __init__(self, interval: float = 60.0):
        self.interval = interval
        self._task: asyncio.Task | None = None

    async def start(self) -> None:
        if self.interval > 0 and local_ok():
            self._task = asyncio.create_task(self._loop(), name="pc-sampler")

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
            await asyncio.gather(self._task, return_exceptions=True)

    async def _loop(self) -> None:
        from ..db import SessionLocal

        psutil.cpu_percent(None)
        try:  # warm the slow hardware query so the dashboard's first open is instant
            await asyncio.to_thread(specs)
        except Exception:  # noqa: BLE001
            log.exception("PC specs warm-up failed")
        while True:
            try:
                def step():
                    with SessionLocal() as db:
                        record_sample(db)
                await asyncio.to_thread(step)
            except Exception:  # noqa: BLE001
                log.exception("PC sampler error")
            await asyncio.sleep(self.interval)


sampler = Sampler()


# ---------------------------------------------------------------- natural-language answers (JARVIS console / voice)
def _spec_line(s: dict) -> str:
    cpu, ram = s["cpu"], s["ram"]

    def gpu_name(g: dict) -> str:
        if g["shared"]:
            return f"{g['name']} (integrated, shares system RAM)"
        return f"{g['name']} with {g['vram_gb']} GB" if g.get("vram_gb") else g["name"]

    gpu = ", ".join(gpu_name(g) for g in s["gpus"]) or "no GPU reported"
    drives = ", ".join(f"{d['size_gb']:.0f} GB {d['type']}" for d in s["drives"] if d.get("size_gb")) or ""
    machine = " ".join(x for x in (s.get("manufacturer"), s.get("model")) if x) or "this computer"
    build = f" (build {s['os']['build']})" if s["os"].get("build") else ""
    parts = [f"This is a {machine} running {s['os']['name']}{build}",
             f"Processor: {cpu['name']}" + (f", {cpu['cores']} cores / {cpu['threads']} threads" if cpu.get("cores") else ""),
             f"Memory: {ram['total_gb']} GB RAM", f"Graphics: {gpu}"]
    if drives:
        parts.append(f"Storage: {drives}")
    return ". ".join(parts) + "."


PC_PATTERNS: list[tuple[str, re.Pattern]] = [
    ("slow", re.compile(r"\b(slow(ing)?|lag(ging)?|hang(ing)?|freez(e|ing)|sluggish)\b.*\b(pc|computer|laptop|system|it)\b"
                        r"|\bwhat('s| is) (slowing|wrong with)\b|\b(pc|computer|laptop) (is |so )?slow\b")),
    ("startup", re.compile(r"\b(start(s|ing)? (up )?automatically|startup (apps?|programs?|items?)|start with windows|"
                           r"run(s)? at (startup|boot))\b")),
    ("errors", re.compile(r"\b(errors?|crash(es|ed)?|event log|blue ?screen|bsod)\b.*\b(recent|today|occurred|happened|pc|"
                          r"computer|system|windows|lately)\b|\brecent errors?\b")),
    ("top", re.compile(r"\b(most|highest|heaviest|top)\b.*\b(resources?|cpu|ram|memory|power)\b|\b(using|consuming|eating|"
                       r"hogging)\b.*\b(cpu|ram|memory|resources?)\b")),
    ("running", re.compile(r"\b(which|what) (apps?|applications?|programs?|processes?) (are )?(running|open)\b|"
                           r"\brunning (apps?|applications?|programs?|processes?)\b|\bwhat('s| is) running\b")),
    ("windows", re.compile(r"\b(open|active) windows?\b|\bwhich window\b")),
    ("ram", re.compile(r"\bhow much (ram|memory)\b|\b(ram|memory) (is )?(available|free|left|usage|used)\b|\bfree (ram|memory)\b")),
    ("storage", re.compile(r"\bhow much (storage|disk|space|hard ?disk)\b|\b(storage|disk space|free space)\b.*\b(left|remaining|"
                           r"available|free)\b|\bremaining (storage|space)\b")),
    ("gpu", re.compile(r"\b(gpu|graphics card|graphics|vram)\b")),
    ("network", re.compile(r"\b(wi-?fi|ip address|my ip|network (status|details)|internet (connection|status|speed)|"
                           r"am i (online|connected))\b")),
    ("battery", re.compile(r"\bbattery\b")),
    ("temps", re.compile(r"\b(temperature|temp|how hot|overheat(ing)?)\b")),
    ("devices", re.compile(r"\b(microphones?|speakers?|cameras?|webcams?|audio devices?|peripherals?)\b.*\b(have|connected|"
                           r"available|list|which|what)\b|\b(which|what) (microphones?|speakers?|cameras?|webcams?)\b")),
    ("devtools", re.compile(r"\b(python|node(\.js)?|npm|git|java|docker) version\b|\bdev(eloper)? tools\b|"
                            r"\bwhich version of (python|node|git)\b")),
    ("installed", re.compile(r"\binstalled (apps?|applications?|programs?|software)\b|\bis ([\w .+-]{2,40}) installed\b|"
                             r"\bdo i have ([\w .+-]{2,40}) installed\b")),
    ("specs", re.compile(r"\b(specs?|specifications?|configuration|hardware)\b.*\b(pc|computer|laptop|system|machine)\b|"
                         r"\b(pc|computer|laptop|system|machine)('?s)? (specs?|specifications?|configuration|hardware|details)\b|"
                         r"\bunderstand my (pc|computer|laptop|system)\b|\bwhat (pc|computer|laptop) (is this|do i have)\b|"
                         r"\bmy (pc|computer|laptop) (info|information)\b|\bpc intelligence\b")),
    ("status", re.compile(r"\b(system status|system performance|cpu|ram usage|memory usage|how is (my|the) (system|computer|pc)"
                          r"|check (my )?(system|pc|computer)( performance)?)\b")),
]


def match(text: str) -> str | None:
    low = text.lower()
    if re.match(r"^(open|launch|start|close|kill|delete|remove|uninstall|install)\b", low):
        return None
    for key, rx in PC_PATTERNS:
        if rx.search(low):
            return key
    return None


def _top_line(rows: list[dict], key: str, n: int = 4) -> str:
    fmt = (lambda r: f"{r['name']} {r['cpu']}%") if key == "cpu" else (lambda r: f"{r['name']} {r['mem_mb']} MB")
    return ", ".join(fmt(r) for r in rows[:n])


def answer(text: str, db=None) -> dict | None:
    """A measured answer to a PC question, or None when the text isn't one. Blocking: call from a thread."""
    key = match(text)
    if not key:
        return None
    reply = ""
    if key == "specs":
        reply = _spec_line(specs()) + " The full breakdown is in the PC Intelligence tab."
    elif key == "status":
        lv = live()
        g = lv.get("gpu") or {}
        reply = (f"CPU at {lv['cpu']['percent']:.0f} percent, memory at {lv['mem']['percent']} percent "
                 f"({lv['mem']['available_gb']} GB free)" + (f", GPU at {g['util']:.0f} percent" if g.get("util") is not None else "")
                 + (f", system drive {lv['system_disk']['percent']} percent full" if lv.get("system_disk") else "")
                 + (f", battery {lv['battery']['percent']} percent{' and charging' if lv['battery']['plugged'] else ''}"
                    if lv.get("battery") else "") + ".")
    elif key == "running":
        pr = processes(8)
        reply = (f"{pr['programs']} programs are running ({pr['count']} processes). Busiest right now: "
                 f"{_top_line(pr['by_cpu'], 'cpu')}. Largest in memory: {_top_line(pr['by_mem'], 'mem', 3)}.")
    elif key == "top":
        pr = processes(5)
        c, m = pr["by_cpu"][0], pr["by_mem"][0]
        procs = f"across {m['count']} processes" if m["count"] > 1 else "in one process"
        reply = (f"{c['name']} uses the most processor ({c['cpu']}% of the CPU) and {m['name']} the most memory "
                 f"({m['mem_mb']} MB {procs}). Next: {_top_line(pr['by_mem'][1:], 'mem', 3)}.")
    elif key == "windows":
        w = windows()
        if not w["supported"]:
            reply = "I can only list open windows on Windows."
        else:
            names = sorted({x["program"].removesuffix(".exe") for x in w["windows"] if x["program"]})
            f = w["focused"]
            reply = (f"{len(w['windows'])} windows are open, from {', '.join(names[:8])}."
                     + (f" In front: {f['title'][:80]}." if f else ""))
    elif key == "ram":
        lv = live()
        m = lv["mem"]
        reply = (f"{m['available_gb']} GB of {m['total_gb']} GB RAM is available ({m['percent']} percent in use)."
                 + (f" The page file is {m['swap_percent']} percent used." if m["swap_percent"] >= 40 else ""))
    elif key == "storage":
        vols = volumes()
        reply = "Storage: " + "; ".join(f"{v['mount']} has {v['free_gb']} GB free of {v['total_gb']} GB "
                                        f"({v['percent']} percent used)" for v in vols) + "."
    elif key == "gpu":
        s, g = specs(), _gpu_cached() or {}
        names = ", ".join(x["name"] for x in s["gpus"]) or "No graphics adapter was reported"
        util = (f" It's at {g['util']:.0f} percent right now"
                + (f", {g['vram_used_gb']} of {g['vram_total_gb']} GB video memory used" if g.get("vram_total_gb") else "")
                + "." if g.get("util") is not None else " I couldn't read its live load.")
        shared = any(x["shared"] for x in s["gpus"])
        reply = f"Graphics: {names}." + util + (" It's integrated graphics sharing system RAM." if shared else "")
    elif key == "network":
        n = network()
        w = n["wifi"]
        ips = ", ".join(ip for i in n["interfaces"] for ip in i["ipv4"]) or "none"
        reply = (("Online" if n["online"] else "Offline: I couldn't reach the internet")
                 + (f", on Wi-Fi {w['ssid']} at {w.get('signal', '?')} signal ({w.get('rx_mbps', '?')} Mbps link)"
                    if w.get("ssid") else "") + f". Local IP address: {ips}.")
    elif key == "battery":
        b = _battery()
        if not b:
            reply = "This PC has no battery (or Windows doesn't report one)."
        elif b["plugged"]:
            reply = f"Battery at {b['percent']} percent, plugged in."
        else:
            left = f", about {b['minutes_left']} minutes left" if b["minutes_left"] else ""
            reply = f"Battery at {b['percent']} percent, on battery{left}."
    elif key == "temps":
        t = temperatures()
        reply = (" ".join(x for x in [f"CPU {t['cpu_c']}°C." if t["cpu_c"] is not None else "",
                                      f"GPU {t['gpu_c']}°C." if t["gpu_c"] is not None else "", t["note"]] if x)
                 or "This PC doesn't report temperatures to normal programs.")
    elif key == "devices":
        s = specs()
        audio = ", ".join(a["name"] for a in s["audio"]) or "none reported"
        cams = ", ".join(c["name"] for c in s["cameras"]) or "no camera detected"
        reply = f"Audio devices: {audio}. Cameras: {cams}."
    elif key == "devtools":
        d = dev_tools()["tools"]
        have = [f"{k} {v['version']}".strip() for k, v in d.items() if v["installed"]]
        missing = [k for k, v in d.items() if not v["installed"]]
        reply = f"Installed: {', '.join(have) or 'none of the tools I check'}." + (f" Not found: {', '.join(missing)}." if missing else "")
    elif key == "installed":
        apps = installed_apps()
        m = re.search(r"\b(?:is|have) ([\w .+-]{2,40}?) installed\b", text.lower())
        if not apps["supported"]:
            reply = "I can only list installed apps on Windows."
        elif m:
            q = m.group(1).replace("i have ", "").strip()
            word = re.compile(rf"(?<![a-z0-9]){re.escape(q)}(?![a-z0-9])")  # "git" must not match "Digital"
            hits = [a for a in apps["apps"] if word.search(a["name"].lower())]
            on_path = shutil.which(q) if re.fullmatch(r"[\w.+-]+", q) else None  # e.g. python from python.org
            if hits:
                reply = f"Yes: {', '.join(a['name'] + (' ' + a['version'] if a['version'] else '') for a in hits[:4])}."
            elif on_path:
                reply = f"Yes, {q} is installed: {on_path}."
            else:
                reply = f"I don't see {q} among the {apps['count']} installed programs or on the PATH."
        else:
            reply = f"{apps['count']} programs are installed. The searchable list is in the PC Intelligence tab."
    elif key == "startup":
        st = startup_apps()
        names = list(dict.fromkeys(a["name"] for a in st.get("apps", [])))
        reply = (f"{len(names)} programs start automatically: " + ", ".join(names[:12])
                 + ". You can turn them off in Task Manager > Startup apps." if st.get("supported") else
                 "I can only list startup apps on Windows.")
    elif key == "errors":
        e = recent_errors(24, 40)
        if not e["supported"]:
            reply = "I can only read the Windows event log on Windows."
        elif not e["events"]:
            reply = "No errors were logged by Windows in the last 24 hours."
        else:
            top = ", ".join(f"{x['source']} ({x['count']})" for x in e["by_source"][:4])
            reply = (f"Windows logged {len(e['events'])} errors in the last 24 hours, mostly from {top}. "
                     f"Latest: {e['events'][0]['source']}: {e['events'][0]['message'][:140]}")
    elif key == "slow":
        a = analyze_now(db) if db is not None else analyze()
        bad = [f for f in a["findings"] if f["level"] != "ok"]
        reply = ("Here's what I found: " + " ".join(f"{f['title']}: {f['text']}" for f in bad[:4]) if bad else
                 "Nothing looks overloaded right now: CPU, memory and disks are in a healthy range.")
    actions = [{"type": "navigate", "view": "jarvis", "tab": "pc"}] if key in ("specs", "slow", "installed", "startup",
                                                                             "errors") else []
    return {"intent": f"pc_{key}", "category": "system", "reply": reply, "actions": actions, "sources": []}

