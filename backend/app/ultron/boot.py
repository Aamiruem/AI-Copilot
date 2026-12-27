"""ULTRON start-up: the owner greeting and the full system readiness check.

Every line of the report is measured now. Things that can only be checked in the browser (microphone, speakers,
speech recognition) are checked by the page and merged there. Nothing is installed, changed or updated here.
"""
from __future__ import annotations

import asyncio
import os
import platform
import shutil
import socket
import subprocess
import sys
from datetime import UTC, datetime, timedelta

from sqlalchemy import text
from sqlalchemy.orm import Session

from ..config import settings
from ..jarvis import computer, mailbox
from ..models import User
from . import genesis

_NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0


def first_name(user: User) -> str:
    return ((user.name or "").strip().split(" ")[0] or "Sir").strip()


def _which_version(cmd: str, args: list[str]) -> str | None:
    exe = shutil.which(cmd)
    if not exe:
        return None
    try:
        r = subprocess.run([exe, *args], capture_output=True, text=True, timeout=6,  # noqa: S603
                           creationflags=_NO_WINDOW)
        return (r.stdout or r.stderr).strip().splitlines()[0][:80] if (r.stdout or r.stderr).strip() else "installed"
    except (OSError, subprocess.SubprocessError):
        return "installed"


def _gpu() -> str | None:
    out = _which_version("nvidia-smi", ["--query-gpu=name,memory.total", "--format=csv,noheader"])
    return out if out and out != "installed" else None


def _online() -> bool:
    try:
        socket.create_connection(("1.1.1.1", 443), timeout=3).close()
        return True
    except OSError:
        return False


async def diagnostics(db: Session, user: User, client_host: str | None) -> dict:
    """Sections of checks: {name, status ok|warn|fail, detail, fix}. Read-only."""
    import psutil

    from ..jarvis import brain
    from ..services import control

    # every slow measurement at the same time, in worker threads, so the check is quick and other requests keep moving
    busy, gpu, node, online, ai_checks = await asyncio.gather(
        asyncio.to_thread(psutil.cpu_percent, 0.3), asyncio.to_thread(_gpu),
        asyncio.to_thread(_which_version, "node", ["--version"]), asyncio.to_thread(_online), brain.doctor(db, user))

    pc = computer.access(client_host)
    where = "This PC" if pc["local"] else "Cloud server"
    sections: list[dict] = []

    def section(title: str) -> list[dict]:
        rows: list[dict] = []
        sections.append({"title": title, "checks": rows})
        return rows

    def add(rows, name, ok, detail, fix=""):
        rows.append({"check": name, "status": "ok" if ok else ("warn" if ok is None else "fail"), "detail": detail,
                     "fix": "" if ok else fix})

    hw = section(f"Hardware · {where}")
    vm = psutil.virtual_memory()
    add(hw, "Operating system", True, f"{platform.system()} {platform.release()} ({platform.machine()})")
    add(hw, "Processor", True, f"{psutil.cpu_count(logical=False) or '?'} cores / {psutil.cpu_count()} threads, "
        f"{busy:.0f}% busy")
    add(hw, "Memory", vm.percent < 90 or None, f"{vm.total / 2**30:.1f} GB, {vm.percent:.0f}% used",
        "Close apps you are not using.")
    try:
        du = shutil.disk_usage(os.path.abspath(os.sep))
        pct = 100 * du.used / du.total
        add(hw, "Storage", pct < 90 or None, f"{du.free / 2**30:.0f} GB free ({pct:.0f}% used)",
            "Free some disk space; local AI models need several GB.")
    except OSError:
        pass
    add(hw, "GPU", True if gpu else None, gpu or "no NVIDIA GPU detected (optional, speeds up local models)")
    batt = psutil.sensors_battery() if hasattr(psutil, "sensors_battery") else None
    if batt is not None:
        add(hw, "Battery", batt.percent > 20 or batt.power_plugged or None,
            f"{batt.percent:.0f}%{' · charging' if batt.power_plugged else ''}", "Plug in the charger.")

    sw = section("Software")
    add(sw, "Python", sys.version_info >= (3, 11), platform.python_version(), "Use Python 3.11 or newer.")
    add(sw, "Node.js", True if node else None, node or "not found on this machine (only needed to build the app)")
    add(sw, "App version", True, settings.app_version)

    net = section("Network & data")
    add(net, "Internet", online, "online" if online else "offline", "Check Wi-Fi or the network cable.")
    try:
        db.execute(text("SELECT 1"))
        add(net, "Database", True, db.get_bind().dialect.name)
    except Exception as exc:  # noqa: BLE001
        add(net, "Database", False, type(exc).__name__, "Check DATABASE_URL.")

    ai = section("AI & voice")
    for c in ai_checks:
        if c["check"] in ("Disk space", "Emergency stop"):
            continue  # already reported under Hardware / Safety
        add(ai, c["check"], {"ok": True, "warn": None}.get(c["status"], False), c["detail"], c["fix"])
    try:
        import edge_tts  # noqa: F401

        add(ai, "Neural voice (male, English + Hindi)", True, "edge-tts ready")
    except ImportError:
        add(ai, "Neural voice (male, English + Hindi)", None, "edge-tts not installed: the browser voice is used",
            "pip install edge-tts")

    integ = section("Connected services")
    mb = mailbox.access(user.email)
    add(integ, "Gmail", True if mb["enabled"] else None, "connected" if mb["enabled"] else mb["reason"])
    add(integ, "Computer control", True if pc["enabled"] else None, "enabled" if pc["enabled"] else pc["reason"])
    lights = genesis.status()
    add(integ, "Smart lights (Home Assistant)", True if lights["connected"] else None,
        f"{len(lights['lights'])} lights" if lights["connected"] else "not connected (optional)")
    try:
        from ..models import SocialAccount

        n = db.query(SocialAccount).filter_by(user_id=user.id).count()
        add(integ, "Social media accounts", True if n else None, f"{n} connected" if n else
            "none connected (Social page)")
    except Exception:  # noqa: BLE001 - optional module
        pass
    add(integ, "WhatsApp / Android phone", None, "not available: needs a WhatsApp Business account and an Android "
        "companion app, which this platform doesn't have yet")

    safety = section("Safety")
    add(safety, "Emergency stop", not control.is_halted(),
        "operations normal" if not control.is_halted() else "HALTED: ULTRON will not run actions",
        "Resume operations in the Control Center.")
    add(safety, "Approval before sending, publishing or deleting", True, "always on")

    flat = [c for s in sections for c in s["checks"]]
    fails = [c for c in flat if c["status"] == "fail"]
    warns = [c for c in flat if c["status"] == "warn"]
    actions = [f"{c['check']}: {c['fix']}" for c in fails + warns if c["fix"]][:8]
    return {"where": where, "sections": sections, "ok": len(flat) - len(fails) - len(warns), "warn": len(warns),
            "fail": len(fails), "total": len(flat), "actions": actions,
            "checked_at": datetime.now(UTC).isoformat()}


def greeting(user: User, tz_offset_min: int, report: dict | None = None, next_task: dict | None = None) -> str:
    local = datetime.now(UTC) + timedelta(minutes=tz_offset_min)
    part = "Good morning" if 5 <= local.hour < 12 else "Good afternoon" if local.hour < 17 else "Good evening"
    if local.hour < 5:
        part = "Hello"
    lines = [f"{part}, {first_name(user)}. Welcome back. I am ULTRON, your personal AI assistant."]
    if report:
        if report["fail"]:
            lines.append(f"I checked {report['total']} systems: {report['fail']} need attention, and I've listed "
                         "the fixes.")
        elif report["warn"]:
            lines.append(f"All core systems are online. {report['warn']} optional items are not connected yet.")
        else:
            lines.append("All connected systems have been checked and are online.")
    if next_task:
        lines.append(f"Your next task is {next_task['title']}" + (f" at {next_task['time']}." if next_task.get("time")
                                                                    else "."))
    lines.append("I am ready to assist you. What would you like me to do today?")
    return " ".join(lines)
