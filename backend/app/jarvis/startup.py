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
import re
import time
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


# ------------------------------------------------------------------ the user's name
ASKED_NAME: dict[str, float] = {}  # user id -> when JARVIS asked "what should I call you?"
NAME_RX = re.compile(
    r"^\s*(?:(?:my name is|my name's|call me|you can call me|i am called|mera naam)\s+)?"
    r"([A-Za-z\u0900-\u097F][A-Za-z\u0900-\u097F.'-]*(?:\s+[A-Za-z\u0900-\u097F][A-Za-z\u0900-\u097F.'-]*){0,2})"
    r"(?:\s+hai)?\s*[.!]?\s*$",
    re.I,
)
EXPLICIT_NAME_RX = re.compile(r"^\s*(?:my name is|my name's|call me|you can call me|mera naam)\b", re.I)
# a bare answer is a name only if it doesn't start like a sentence or a command
NOT_NAMES = {
    "yes", "no", "ok", "okay", "hello", "hi", "hey", "thanks", "thank", "stop", "jarvis", "nothing", "i", "i'm", "im",
    "what", "who", "why", "how", "when", "where", "open", "show", "tell", "play", "search", "set", "remind", "start",
    "check", "find", "weather", "news", "time", "help", "please", "the", "my", "it", "is", "are", "can", "do", "go",
    "good", "fine", "sure", "later", "skip", "cancel", "wait", "ruko", "bas", "haan", "nahi",
}


def display_name(user: User) -> str:
    """How JARVIS addresses the user: the first name on the account, or "" when it has none yet."""
    return (user.name or "").strip().split(" ")[0][:40]


def name_command(db: Session, user: User, text: str) -> dict | None:
    """"My name is Aamir" / "call me Aamir" any time, or just "Aamir" right after JARVIS asked for the name."""
    explicit = bool(EXPLICIT_NAME_RX.match(text))
    asked = time.time() - ASKED_NAME.get(user.id, 0) < 600
    if not (explicit or asked):
        return None
    m = NAME_RX.match(text)
    if not m:
        return None
    parts = re.sub(r"\s+hai$", "", m.group(1).strip(), flags=re.I).strip(" .!'-").split()
    if not parts or parts[0].lower() in NOT_NAMES or (not explicit and len(parts) > 2):
        return None
    name = " ".join(w[:1].upper() + w[1:] for w in parts)[:60]
    user.name = name
    db.commit()
    ASKED_NAME.pop(user.id, None)
    first = name.split(" ")[0]
    return {"intent": "set_name", "category": "settings", "actions": [], "sources": [],
            "reply": f"Nice to meet you, {first}. I'll call you {first} from now on. What would you like me to do?"}


def _join(items: list[str]) -> str:
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " and " + items[-1]


def requirements(report: dict) -> list[dict]:
    """What JARVIS still needs to work at full power: failed checks first (it needs them), then optional set-up.
    Hardware and software rows are left out: the PC section reports those from live readings."""
    rows = [c for sec in report["sections"] if not sec["title"].startswith(("Hardware", "Software"))
            for c in sec["checks"] if c["status"] in ("fail", "warn")]
    return sorted(rows, key=lambda c: c["status"] != "fail")


def compose(user: User, tz_min: int, report: dict, pc: dict, fixes: list[dict], next_task: dict | None,
            ) -> tuple[str, str]:
    """(opening, body) of the spoken briefing. The page may say a short hello while the checks run and then speak
    only the body. Every sentence comes from a check that ran just now."""
    local = datetime.now(UTC) + timedelta(minutes=tz_min)
    part = ("Hello" if local.hour < 5 else "Good morning" if local.hour < 12 else "Good afternoon" if local.hour < 17
            else "Good evening")
    clock = f"{local.hour % 12 or 12}:{local:%M %p}"
    name = display_name(user)
    opening = (f"{part}, {name}. Welcome back. JARVIS is online and at your service." if name
               else f"{part}. Welcome. I'm JARVIS, your personal assistant.")
    lines = [f"It's {local:%A}, {local.day} {local:%B}, {clock}."]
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
                lines.append("The other one is on screen." if n == 3 else f"The other {n - 2} are on screen.")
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
    # what JARVIS needs from the user: the essentials with their fix, then how much optional set-up is left
    reqs = requirements(report)
    must = [f"{f['issue']}: {f['detail']}" for f in fixes if f["result"] == "needs_you"]
    must += [f"{c['check']}: {c['fix'] or c['detail']}" for c in reqs if c["status"] == "fail"]
    optional = [c["check"] for c in reqs if c["status"] == "warn"]
    if must:
        lines.append("To work at full power I need your help with " + ("this. " if len(must) == 1 else
                                                                         f"{len(must)} things. ")
                     + " ".join(m.rstrip(".") + "." for m in must[:2])
                     + (" The other one is on screen." if len(must) == 3 else
                        f" The other {len(must) - 2} are on screen." if len(must) > 3 else ""))
    if optional:
        lines.append(f"{len(optional)} optional feature{'s are' if len(optional) != 1 else ' is'} not set up yet, "
                     f"such as {_join([o.split(' (')[0] for o in optional[:2]])}; the list is on screen.")
    if not must and not optional and not pc["issues"] and (pc["available"] or pcinfo.hosted()):
        lines.append("Everything is ready. Nothing needs your attention.")
    if next_task:
        lines.append(f"Your next task is {next_task['title']}" + (f" at {next_task['time']}." if next_task.get("time")
                                                                    else "."))
    lines.append("What would you like me to do?" if name else
                 "Before we start, what should I call you? Just say your name.")
    return opening, " ".join(lines)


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
    opening, body = compose(user, s.tz_offset_min, report, pc, fixes, nxt)
    if not display_name(user):
        ASKED_NAME[user.id] = time.time()  # the next short answer is taken as the name
    return {
        "text": f"{opening} {body}",
        "opening": opening,
        "body": body,
        "name": display_name(user),
        "ask_name": not display_name(user),
        "requirements": requirements(report),
        "report": report,
        "pc": pc,
        "fixes": fixes,
        "good": [c for c in services if c["status"] == "ok"][:10],
        "attention": [c for c in flat if c["status"] == "fail"],
        "next_task": nxt,
        "checked_at": datetime.now(UTC).isoformat(),
    }
