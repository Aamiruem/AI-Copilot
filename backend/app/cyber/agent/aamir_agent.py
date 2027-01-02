#!/usr/bin/env python3
"""Autopilot device agent — reports this device's inventory and health to your Autopilot Cyber Command.

Transparent by design:
- runs in the foreground and prints every report it sends (stop it any time with Ctrl+C);
- only SENDS information (OS, CPU/RAM/disk, network addresses, installed software, firewall state, listening
  ports); it never receives or executes commands, opens no inbound port and installs nothing;
- needs the one-time enrollment token the device owner creates in Cyber Command -> Devices.

Usage:
    python aamir_agent.py --server https://your-aamir-ai-api --token aad_xxx [--interval 60] [--once]

Only the Python standard library is required; if `psutil` is installed, CPU and port data are richer.
"""

from __future__ import annotations  # runs on older Python (3.7+) found on managed devices

import argparse
import json
import os
import platform
import re
import shutil
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid
from datetime import datetime, timezone

VERSION = "1.0.0"
try:
    import psutil  # type: ignore
except ImportError:  # pragma: no cover - optional
    psutil = None


def _run(cmd: list[str], timeout: int = 15) -> str:
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)  # noqa: S603
        return p.stdout if p.returncode == 0 else ""
    except (OSError, subprocess.TimeoutExpired):
        return ""


def _primary_ip(target_host: str = "8.8.8.8") -> str:
    """Address of the interface used to reach the server (UDP connect sends no packet)."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect((target_host, 80))
            return s.getsockname()[0]
    except OSError:
        return ""


def _mac() -> str:
    node = uuid.getnode()
    return ":".join(f"{(node >> s) & 0xFF:02x}" for s in range(40, -1, -8))


def _memory() -> dict:
    if psutil:
        m = psutil.virtual_memory()
        return {"total": m.total, "percent": m.percent}
    if os.path.exists("/proc/meminfo"):
        info = dict(re.findall(r"^(\w+):\s+(\d+)", open("/proc/meminfo").read(), re.M))
        total, avail = int(info.get("MemTotal", 0)) * 1024, int(info.get("MemAvailable", 0)) * 1024
        return {"total": total, "percent": round(100 * (1 - avail / total), 1) if total else None}
    return {"total": None, "percent": None}


def _cpu() -> dict:
    if psutil:
        return {"cores": psutil.cpu_count(), "percent": psutil.cpu_percent(interval=0.5)}
    load = os.getloadavg()[0] if hasattr(os, "getloadavg") else None
    cores = os.cpu_count() or 1
    return {"cores": cores, "percent": round(min(100.0, 100 * load / cores), 1) if load is not None else None}


def _uptime() -> int | None:
    if psutil:
        return int(time.time() - psutil.boot_time())
    if os.path.exists("/proc/uptime"):
        return int(float(open("/proc/uptime").read().split()[0]))
    return None


def _software(limit: int = 400) -> list[dict]:
    items: list[dict] = []
    system = platform.system()
    if system == "Windows":
        try:
            import winreg  # type: ignore

            roots = [
                (winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall"),
                (winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall"),
                (winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Uninstall"),
            ]
            seen = set()
            for hive, path in roots:
                try:
                    key = winreg.OpenKey(hive, path)
                except OSError:
                    continue
                for i in range(winreg.QueryInfoKey(key)[0]):
                    try:
                        sub = winreg.OpenKey(key, winreg.EnumKey(key, i))
                        name = winreg.QueryValueEx(sub, "DisplayName")[0]
                        try:
                            ver = winreg.QueryValueEx(sub, "DisplayVersion")[0]
                        except OSError:
                            ver = ""
                    except OSError:
                        continue
                    if name and name not in seen:
                        seen.add(name)
                        items.append({"name": str(name)[:120], "version": str(ver)[:40]})
        except ImportError:
            pass
    elif system == "Linux":
        out = _run(["dpkg-query", "-W", "-f=${Package}\t${Version}\n"]) or _run(["rpm", "-qa", "--qf", "%{NAME}\t%{VERSION}-%{RELEASE}\n"])
        for line in out.splitlines():
            if "\t" in line:
                n, v = line.split("\t", 1)
                items.append({"name": n[:120], "version": v[:40]})
    elif system == "Darwin":
        for app in sorted(os.listdir("/Applications")) if os.path.isdir("/Applications") else []:
            if app.endswith(".app"):
                items.append({"name": app[:-4][:120], "version": ""})
    return sorted(items, key=lambda x: x["name"].lower())[:limit]


def _firewall() -> dict:
    system = platform.system()
    if system == "Windows":
        out = _run(["netsh", "advfirewall", "show", "allprofiles", "state"])
        states = re.findall(r"State\s+(ON|OFF)", out, re.I)
        return {
            "source": "netsh advfirewall",
            "enabled": bool(states) and all(s.upper() == "ON" for s in states),
            "detail": ", ".join(states) or "unknown",
        }
    if system == "Linux":
        out = _run(["ufw", "status"])
        if out:
            return {"source": "ufw", "enabled": "Status: active" in out, "detail": out.splitlines()[0]}
        out = _run(["firewall-cmd", "--state"])
        if out:
            return {"source": "firewalld", "enabled": out.strip() == "running", "detail": out.strip()}
        return {"source": "none", "enabled": None, "detail": "ufw/firewalld not found or needs root"}
    if system == "Darwin":
        out = _run(["/usr/libexec/ApplicationFirewall/socketfilterfw", "--getglobalstate"])
        return {"source": "socketfilterfw", "enabled": "enabled" in out.lower() if out else None, "detail": out.strip()}
    return {"source": "none", "enabled": None, "detail": "unsupported OS"}


def _listening() -> list[dict]:
    if not psutil:
        return []
    out, seen = [], set()
    try:
        for c in psutil.net_connections(kind="inet"):
            if c.status == psutil.CONN_LISTEN and c.laddr and (c.laddr.port, c.laddr.ip) not in seen:
                seen.add((c.laddr.port, c.laddr.ip))
                out.append({"port": c.laddr.port, "ip": c.laddr.ip})
    except (psutil.AccessDenied, PermissionError):
        pass
    return sorted(out, key=lambda x: x["port"])[:200]


def collect(server_host: str = "8.8.8.8") -> dict:
    """Everything the agent reports. Also used by the API server to enroll itself."""
    try:
        disk = shutil.disk_usage(os.path.abspath(os.sep))
        disk_info = {"total": disk.total, "percent": round(100 * disk.used / disk.total, 1)}
    except OSError:
        disk_info = {"total": None, "percent": None}
    return {
        "agent_version": VERSION,
        "collected_at": datetime.now(timezone.utc).isoformat(),  # noqa: UP017 - py3.7+ compatible
        "hostname": socket.gethostname(),
        "os": {
            "system": platform.system(),
            "release": platform.release(),
            "version": platform.version()[:120],
            "platform": platform.platform()[:160],
            "machine": platform.machine(),
        },
        "cpu": _cpu(),
        "memory": _memory(),
        "disk": disk_info,
        "uptime_seconds": _uptime(),
        "network": {"ip": _primary_ip(server_host), "mac": _mac()},
        "firewall": _firewall(),
        "listening": _listening(),
        "software": _software(),
        "python": platform.python_version(),
    }


def send(server: str, token: str, report: dict) -> dict:
    req = urllib.request.Request(
        f"{server.rstrip('/')}/api/cyber/agent/report",
        data=json.dumps(report).encode(),
        method="POST",
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json", "User-Agent": f"aamir-ai-agent/{VERSION}"},
    )
    with urllib.request.urlopen(req, timeout=30) as resp:  # noqa: S310 - the owner chose the server URL
        return json.loads(resp.read() or b"{}")


def main() -> int:
    ap = argparse.ArgumentParser(description="Autopilot device agent (inventory and health reporting only)")
    ap.add_argument("--server", required=True, help="API base URL, e.g. https://autopilot-api-one.vercel.app")
    ap.add_argument("--token", required=True, help="one-time enrollment token from Cyber Command -> Devices")
    ap.add_argument("--interval", type=int, default=60, help="seconds between reports (min 15)")
    ap.add_argument("--once", action="store_true", help="send one report and exit")
    args = ap.parse_args()
    host = re.sub(r"^https?://", "", args.server).split("/")[0].split(":")[0]
    print(f"Autopilot agent {VERSION} — reporting inventory & health of {socket.gethostname()} to {args.server}")
    print("This agent only sends information; it never runs commands from the server. Press Ctrl+C to stop.\n")
    interval = max(15, args.interval)
    while True:
        report = collect(host)
        try:
            reply = send(args.server, args.token, report)
            interval = max(15, int(reply.get("interval", interval)))
            print(
                f"[{time.strftime('%H:%M:%S')}] sent: cpu {report['cpu']['percent']}% · mem "
                f"{report['memory']['percent']}% · disk {report['disk']['percent']}% · "
                f"{len(report['software'])} apps · firewall {report['firewall']['detail']}"
            )
        except urllib.error.HTTPError as exc:
            print(f"Server refused the report (HTTP {exc.code}): {exc.read().decode(errors='replace')[:200]}")
            if exc.code in (401, 403):
                print("The token is invalid or the device was revoked. Stopping.")
                return 1
        except (urllib.error.URLError, OSError) as exc:
            print(f"Could not reach {args.server}: {exc}. Retrying in {interval}s.")
        if args.once:
            return 0
        try:
            time.sleep(interval)
        except KeyboardInterrupt:
            print("\nStopped.")
            return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        print("\nStopped.")
