"""JARVIS start-up briefing: what runs when JARVIS opens, before the user says anything.

It checks every system (ultron.boot.diagnostics), reads this PC's health when JARVIS runs on it, fixes what is safe
to fix on its own, and returns one spoken briefing: greeting, the good news, PC health, what it fixed, and what still
needs the user.

Safe automatic recovery only (nothing here sends, deletes, closes, installs or changes the user's files):
  - a background service that stopped responding is restarted (owner/admin only: it affects the whole server)
  - a tripped circuit breaker is reset so the next request tries again (owner/admin only)
  - the local AI engine is probed again when the last probe failed
Everything else (a full disk, a heavy app, the emergency stop, failed jobs that might send or publish) is reported
with its fix and left for the user to decide. Every "fixed" is checked after the fix; a fix that did not hold is
reported as not fixed.
"""

import asyncio
import logging
from datetime import UTC, datetime, timedelta

from sqlalchemy.orm import Session

from ..models import Job, User
from ..security.rbac import has
from ..services import control
from . import brain, engines, pcinfo

log = logging.getLogger(__name__)
NAMES_TIMEOUT = 4  # seconds to find which app causes a problem (skipped when the PC is too slow)
PC_TIMEOUT = 15  # seconds for the PC health read; only fast live readings are used (no PowerShell inventory)


def _workers():
    """name -> the object that runs that background service (imported lazily: they live in other packages)."""
    from ..jarvis.agents import worker as jarvis_worker
    from ..services.jobs import manager as jobs
    from ..services.workflows import scheduler as workflows
    from ..social.service import worker as social
    from ..support.service import worker as support

    return {"jobs": jobs, "workflows": workflows, "support": support, "social": social, "jarvis": jarvis_worker}


def _alive(obj) -> bool:
    t = getattr(obj, "_task", None) or getattr(obj, "_dispatcher", None)
    return bool(t) and not t.done()


async def recover(db: Session, user: User) -> list[dict]:
    """Fix what is safe to fix. Each item: {issue, action, result: fixed|not_fixed|needs_you, detail}."""
    out: list[dict] = []
    admin = has(user, "system.control")

    if control.is_halted():  # a deliberate stop: never lifted automatically
        h = control.halt_state()
        out.append({"issue": "Emergency stop is on", "action": "Left on: only you can lift it",
                    "result": "needs_you", "detail": h.get("reason") or "Resume operations in the Control Center.",
                    "link": "control"})
    else:
        objs = None
        for w in control.workers():
            if w["state"] != "stalled":
                continue
            if not admin:
                out.append({"issue": f"{w['label']} stopped responding", "action": "Needs an administrator",
                            "result": "needs_you", "detail": "Ask an owner or admin to open JARVIS.", "link": ""})
                continue
            objs = objs or _workers()
            obj = objs.get(w["name"])
            try:
                await obj.stop()
                await obj.start()
                ok = _alive(obj)
            except Exception as exc:  # noqa: BLE001 - reported, never raised
                log.warning("restart of %s failed: %s", w["name"], exc)
                ok = False
            out.append({"issue": f"{w['label']} stopped responding", "action": "Restarted it",
                        "result": "fixed" if ok else "not_fixed",
                        "detail": "running again" if ok else "it did not start; see the server log", "link": ""})

    for b in control.breakers():
        if b["state"] != "open":
            continue
        if admin:
            control.breaker(b["name"]).reset()
            out.append({"issue": f"{b['name']} was paused after repeated errors", "action": "Reset it",
                        "result": "fixed", "detail": "the next request tries it again", "link": ""})
        else:
            out.append({"issue": f"{b['name']} is paused after repeated errors", "action": "Retries on its own",
                        "result": "needs_you", "detail": f"retry in {b.get('retry_in_seconds', 0)} s", "link": ""})

    _, err = engines.local_models()
    if err and not pcinfo.hosted():  # on this PC an Ollama that was down may be up now
        models, _ = await asyncio.to_thread(engines.local_models, True)
        out.append({"issue": "Local AI engine was not reachable", "action": "Checked it again",
                    "result": "fixed" if models else "not_fixed",
                    "detail": f"{len(models)} model{'s' * (len(models) != 1)} ready" if models
                    else "Ollama is not running: start it with “ollama serve” (optional)", "link": ""})

    since = datetime.now(UTC) - timedelta(hours=24)
    failed = db.query(Job).filter(Job.user_id == user.id, Job.status == "failed", Job.created_at >= since).count()
    if failed:  # retrying could send or publish twice: the user decides
        out.append({"issue": f"{failed} background task{'s' * (failed != 1)} failed today",
                    "action": "Not retried automatically", "result": "needs_you",
                    "detail": "Retry them from All tasks if they are still needed.", "link": "jobs"})
    return out


async def pc_health(host: str | None) -> dict:
    """This PC's measured health, or why it can't be read from here."""
    acc = pcinfo.access(host)
    if not acc["enabled"]:
        return {"available": False, "reason": acc["reason"], "good": [], "issues": []}
    try:
        lv = await asyncio.wait_for(asyncio.to_thread(vitals), PC_TIMEOUT)
    except Exception as exc:  # noqa: BLE001 - the briefing goes on without it
        return {"available": False, "reason": "busy", "detail": type(exc).__name__, "good": [], "issues": []}
    pr: dict = {}
    if lv["cpu"]["percent"] >= 80 or lv["mem"]["percent"] >= 85:
        # naming the app behind a problem needs the slower process list: best effort, the problem is reported anyway
        try:
            pr = await asyncio.wait_for(asyncio.to_thread(pcinfo.processes, 5), NAMES_TIMEOUT)
        except Exception:  # noqa: BLE001
            pr = {}
    good = []
    if lv["cpu"]["percent"] < 70:
        good.append(f"processor {lv['cpu']['percent']:.0f}% busy")
    if lv["mem"]["percent"] < 70:
        good.append(f"memory {lv['mem']['percent']:.0f}% used")
    sd = lv.get("system_disk")
    if sd and sd["percent"] < 85:
        good.append(f"{sd['free_gb']:.0f} GB free on {_drive(sd['mount'])}")
    b = lv.get("battery")
    if b and (b["plugged"] or b["percent"] > 30):
        good.append(f"battery {b['percent']:.0f}%" + (" and charging" if b["plugged"] else ""))
    return {"available": True, "reason": "", "good": good, "issues": quick_findings(lv, pr),
            "top_mem": [p["name"] for p in pr.get("by_mem", [])[:3]]}


def vitals() -> dict:
    """The few live numbers the briefing needs, read directly (about half a second; no drive or GPU inventory)."""
    import os
    import time

    import psutil

    cpu = psutil.cpu_percent(interval=0.5)
    vm = psutil.virtual_memory()
    mount = os.environ.get("SystemDrive", "C:") + "\\" if os.name == "nt" else "/"
    try:
        du = psutil.disk_usage(mount)
        disk = {"mount": mount, "percent": round(du.percent), "free_gb": round(du.free / 2**30, 1)}
    except OSError:
        disk = None
    batt = psutil.sensors_battery() if hasattr(psutil, "sensors_battery") else None
    return {
        "cpu": {"percent": cpu},
        "mem": {"percent": round(vm.percent)},
        "system_disk": disk,
        "battery": {"percent": round(batt.percent), "plugged": bool(batt.power_plugged)} if batt else None,
        "uptime_h": round((time.time() - psutil.boot_time()) / 3600, 1),
    }


def _drive(mount: str) -> str:
    """'C:\\' -> 'C:' (read aloud as "C"); '/' stays '/'."""
    return mount.rstrip("\\") or mount


def quick_findings(lv: dict, pr: dict) -> list[dict]:
    """PC problems from live readings only (the full analysis with drive and startup inventory is the PC tab's)."""
    out = []

    def add(level, title, text):
        out.append({"level": level, "title": title, "text": text, "kind": "fact"})

    top_cpu = pr["by_cpu"][0] if pr.get("by_cpu") else None
    top_mem = pr["by_mem"][0] if pr.get("by_mem") else None
    sd = lv.get("system_disk")  # first: a full drive does not go away by itself, a busy processor usually does
    if sd and sd["percent"] >= 90:
        add("high", "System drive almost full", f"{_drive(sd['mount'])} is {sd['percent']}% full ({sd['free_gb']} GB free). "
            "Windows slows down below about 10% free space; Disk Cleanup or Storage Sense can free space.")
    if lv["cpu"]["percent"] >= 80:
        add("high", "Processor is busy", f"CPU is at {lv['cpu']['percent']:.0f}%"
            + (f", mostly {top_cpu['name']}." if top_cpu else "."))
    if lv["mem"]["percent"] >= 85:
        add("high", "Memory is nearly full", f"RAM is {lv['mem']['percent']}% used"
            + (f"; {top_mem['name']} uses the most ({top_mem['mem_mb']} MB)." if top_mem else ".")
            + " Closing apps you are not using frees it.")
    b = lv.get("battery")
    if b and not b["plugged"] and b["percent"] <= 20:
        add("medium", "Low battery", f"Battery at {b['percent']}%. Plug in the charger.")
    if lv["uptime_h"] > 72:
        add("low", "No restart for a while", f"Running for {int(lv['uptime_h'] // 24)} days. A restart clears leaked "
            "memory and finishes pending updates.")
    return out


# the checks worth naming out loud when they are fine, in plain words
SPOKEN = {
    "Internet": "the internet",
    "Database": "your data",
    "Cloud engine": "the cloud AI model",
    "Local engine (Ollama)": "the local AI model",
    "Neural voice (male, English + Hindi)": "my voice",
    "Web search": "web search",
}


def _join(items: list[str]) -> str:
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " and " + items[-1]


def compose(user: User, tz_min: int, report: dict, pc: dict, fixes: list[dict], next_task: dict | None) -> str:
    """The spoken briefing. Every sentence comes from a check that ran just now."""
    local = datetime.now(UTC) + timedelta(minutes=tz_min)
    part = ("Hello" if local.hour < 5 else "Good morning" if local.hour < 12 else "Good afternoon" if local.hour < 17
            else "Good evening")
    clock = f"{local.hour % 12 or 12}:{local:%M %p}"
    lines = [f"{part}, Sir. JARVIS is online. It's {local:%A}, {local.day} {local:%B}, {clock}."]
    flat = [c for sec in report["sections"] for c in sec["checks"]]
    good = [SPOKEN[c["check"]] for c in flat if c["status"] == "ok" and c["check"] in SPOKEN]
    lines.append(f"I checked {report['total']} systems." + (f" Working well: {_join(good)}." if good else ""))
    if pc["available"]:
        issues = pc["issues"]
        if not issues:
            lines.append("Your PC looks healthy" + (f": {_join(pc['good'])}." if pc["good"] else "."))
        else:
            n = len(issues)
            lines.append(f"On your PC I found {n} thing{'s' * (n != 1)} to look at"
                         + (f"; {_join(pc['good'])} {'is' if len(pc['good']) == 1 else 'are'} fine." if pc["good"]
                            else "."))
            for i in issues[:2]:
                lines.append(f"{i['title']}: {i['text']}")
            if n > 2:
                lines.append(f"The other {n - 2} {'is' if n == 3 else 'are'} on screen.")
    elif pc["reason"] == "busy":
        lines.append("Your PC was too busy to check just now; ask me for a PC check in a moment.")
    elif pcinfo.hosted():
        lines.append("I can't see your PC from the online server; the desktop app checks it too.")
    fixed = [f for f in fixes if f["result"] == "fixed"]
    if fixed:
        lines.append("I fixed " + _join([f"{f['issue'].lower()} ({f['action'].lower()})" for f in fixed]) + ".")
    broken = [f for f in fixes if f["result"] == "not_fixed"]
    if broken:
        lines.append("I could not fix " + _join([f["issue"].lower() for f in broken]) + ".")
    fails = [c["check"] for c in flat if c["status"] == "fail"]
    needs = [f["issue"] for f in fixes if f["result"] == "needs_you"] + fails
    if needs:
        lines.append(f"These need you: {_join(needs[:3])}" + (f" and {len(needs) - 3} more" if len(needs) > 3 else "")
                     + ". The fixes are on screen.")
    elif not pc["issues"] and (pc["available"] or pcinfo.hosted()):
        lines.append("Nothing needs your attention.")
    if next_task:
        lines.append(f"Your next task is {next_task['title']}" + (f" at {next_task['time']}." if next_task.get("time")
                                                                    else "."))
    lines.append("What would you like me to do?")
    return " ".join(lines)


async def briefing(db: Session, user: User, host: str | None) -> dict:
    from ..life import hub
    from ..ultron import boot

    s = brain.get_settings(db, user.id)
    fixes = await recover(db, user)  # first fix, then check, so the report shows the state after the fixes
    report, pc = await asyncio.gather(boot.diagnostics(db, user, host), pc_health(host))
    try:
        nxt = next((t for t in hub.home(db, user, host)["tasks"] if not t["done"]), None)
    except Exception:  # noqa: BLE001 - the briefing must not fail because My Life could not load
        nxt = None
    flat = [c for sec in report["sections"] for c in sec["checks"]]
    services = [c for sec in report["sections"] if not sec["title"].startswith(("Hardware", "Software"))
                for c in sec["checks"]]
    return {
        "text": compose(user, s.tz_offset_min, report, pc, fixes, nxt),
        "report": report,
        "pc": pc,
        "fixes": fixes,
        "good": [c for c in services if c["status"] == "ok"][:10],
        "attention": [c for c in flat if c["status"] == "fail"],
        "next_task": nxt,
        "checked_at": datetime.now(UTC).isoformat(),
    }
