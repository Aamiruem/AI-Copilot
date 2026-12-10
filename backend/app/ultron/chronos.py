"""Chronos: the status briefing ("Ultron, status report") and the predictive fatigue read.

Everything is measured, never guessed: tasks and focus time come from Life OS, the work-session length comes from
when you last talked to ULTRON or JARVIS, and machine load comes from the machine the backend runs on (your PC when
you run it locally, the cloud server otherwise, and the briefing says which).
"""
from __future__ import annotations

from datetime import UTC, datetime, timedelta

from sqlalchemy.orm import Session

from ..jarvis import computer
from ..models import JarvisTrace, UltronLog, User


def _activity(db: Session, uid: str, now: datetime) -> list[datetime]:
    since = now - timedelta(hours=14)
    stamps = [r[0] for r in db.query(JarvisTrace.created_at).filter(
        JarvisTrace.user_id == uid, JarvisTrace.created_at >= since)]
    stamps += [r[0] for r in db.query(UltronLog.created_at).filter(
        UltronLog.user_id == uid, UltronLog.created_at >= since)]
    return sorted(s if s.tzinfo else s.replace(tzinfo=UTC) for s in stamps)


def session_minutes(stamps: list[datetime], now: datetime, gap_min: int = 45) -> int:
    """Length of the current unbroken work session: activity with no gap longer than `gap_min` minutes."""
    if not stamps or (now - stamps[-1]) > timedelta(minutes=gap_min):
        return 0
    start = stamps[-1]
    for s in reversed(stamps[:-1]):
        if start - s > timedelta(minutes=gap_min):
            break
        start = s
    return int((now - start).total_seconds() // 60)


def fatigue(session_min: int, local_hour: int, cpu: float | None) -> dict:
    """A simple, explainable score (0-100): long sessions and late hours raise it. Not a medical measure."""
    score, why = 0, []
    if session_min >= 50:
        score += min(55, 15 + (session_min - 50) // 4)
        why.append(f"{session_min} minutes without a long break")
    if local_hour >= 23 or local_hour < 5:
        score += 30
        why.append("it's very late")
    elif local_hour >= 21:
        score += 15
        why.append("it's late evening")
    if cpu is not None and cpu >= 85:
        score += 5
        why.append("the machine is under heavy load")
    score = min(100, score)
    level = "high" if score >= 60 else "medium" if score >= 30 else "low"
    tip = {"high": "Take a proper 15-minute break: stand up, water, eyes off the screen.",
           "medium": "A 5-minute break in the next half hour will keep you sharp.",
           "low": "You're fresh. Good time for the hardest task on your list."}[level]
    return {"score": score, "level": level, "reasons": why, "advice": tip}


def _machine(client_host: str | None) -> dict:
    try:
        import psutil

        cpu = psutil.cpu_percent(interval=0.2)
        mem = psutil.virtual_memory().percent
        batt = psutil.sensors_battery() if hasattr(psutil, "sensors_battery") else None
    except Exception:  # noqa: BLE001 - telemetry is optional
        return {"cpu": None, "memory": None, "battery": None, "where": "unknown"}
    local = computer.access(client_host)["local"]
    return {"cpu": round(cpu), "memory": round(mem),
            "battery": None if batt is None else {"percent": round(batt.percent), "plugged": bool(batt.power_plugged)},
            "where": "this PC" if local else "the server"}


def briefing(db: Session, user: User, client_host: str | None = None, tz_offset_min: int = 0) -> dict:
    from ..life import hub

    now = datetime.now(UTC)
    local = now + timedelta(minutes=tz_offset_min)
    h = hub.home(db, user, client_host)
    open_tasks = [t for t in h["tasks"] if not t["done"]]
    nxt = open_tasks[0] if open_tasks else None
    overdue = sum(t["overdue"] for t in open_tasks)
    mach = _machine(client_host)
    sess = session_minutes(_activity(db, user.id, now), now)
    fat = fatigue(sess, local.hour, mach["cpu"])
    greet = "Good morning" if local.hour < 12 else "Good afternoon" if local.hour < 17 else "Good evening"
    parts = [f"{greet}, Boss. It's {local:%H:%M}."]
    if nxt:
        parts.append(f"Next up: {nxt['title']}" + (f" at {nxt['time']}." if nxt["time"] else "."))
    else:
        parts.append("Your task list for today is clear.")
    if overdue:
        parts.append(f"{overdue} task{'s are' if overdue != 1 else ' is'} overdue.")
    c = h["counts"]
    if c["pending_approvals"]:
        parts.append(f"{c['pending_approvals']} action{'s' if c['pending_approvals'] != 1 else ''} wait for your "
                     "approval.")
    if mach["cpu"] is not None:
        parts.append(f"{mach['where'][0].upper()}{mach['where'][1:]} is at {mach['cpu']}% CPU and {mach['memory']}% memory.")
    if mach["battery"]:
        b = mach["battery"]
        parts.append(f"Battery {b['percent']}%{', charging' if b['plugged'] else ''}.")
    if fat["level"] != "low":
        parts.append(fat["advice"])
    return {"speech": " ".join(parts), "time": local.strftime("%H:%M"), "next_task": nxt, "overdue": overdue,
            "counts": c, "productivity": h["productivity"], "machine": mach, "session_min": sess, "fatigue": fat,
            "tasks": h["tasks"][:8]}
