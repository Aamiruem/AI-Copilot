"""The JARVIS briefing board: calendar, to-do list, goals, rings and bars in one quick answer. Everything is counted
from the user's own records; where there is nothing to count the value is None, never a made-up number."""
from __future__ import annotations

from datetime import UTC, date, datetime, timedelta

from sqlalchemy import update
from sqlalchemy.orm import Session

from ..models import LifeGoal, Notification, Task
from . import core, hub
from . import day as myday

RING_FOR = timedelta(minutes=30)  # an older alarm is not worth ringing any more: the list shows it as overdue


def _pct(done: int, total: int) -> int | None:
    return round(100 * done / total) if total else None


def _share(key: str, label: str, rows: list[dict]) -> dict:
    done = sum(r["done"] for r in rows)
    return {"key": key, "label": label, "done": done, "total": len(rows), "pct": _pct(done, len(rows))}


def view(db: Session, user_id: str, t: Task) -> dict:
    """A task on the user's clock. `from`: its first day when it takes several."""
    day, time = core.task_due(db, user_id, t.due)
    ended = core.to_local(db, user_id, t.done_at)
    return {"id": t.id, "title": t.title, "notes": t.notes, "day": day, "time": time, "priority": t.priority,
            "done": t.status == "done", "done_on": ended.date().isoformat() if ended else "",
            "from": t.start_day if day and t.start_day and t.start_day < day else ""}


def board(db: Session, user_id: str, month: str | None = None) -> dict:
    cal = hub.calendar(db, user_id, month)
    today, first, last = cal["today"], cal["first"], cal["last"]
    now = core.local_now(db, user_id)
    tasks = [view(db, user_id, t) for t in db.query(Task).filter(Task.user_id == user_id).order_by(Task.created_at.desc()).limit(2000)]
    spans = sorted((t for t in tasks if t["from"] and t["from"] <= last and t["day"] >= first), key=lambda t: (t["from"], t["day"]))
    long = {t["id"] for t in spans}
    days = {d: kept for d, evs in cal["days"].items() if (kept := [e for e in evs if e["id"] not in long])}

    rank = {"high": 0, "normal": 1, "low": 2}
    todo = sorted((t for t in tasks if not t["done"]),
                  key=lambda t: (t["day"] or "9999", t["time"] or "99:99", rank.get(t["priority"], 1)))
    finished = sorted((t for t in tasks if t["done"] and t["done_on"]), key=lambda t: t["done_on"], reverse=True)
    for t in todo:
        t["late"] = bool(t["day"]) and (t["day"], t["time"] or "99:99") < (today, now.strftime("%H:%M"))

    # what counts for a day or a month: everything planned until then and still open, and everything finished in it
    due_now = [t for t in tasks if (not t["done"] and t["day"] and t["day"] <= today) or t["done_on"] == today]
    here = today[:7]
    in_month = [t for t in tasks if (t["done_on"][:7] == here if t["done"] else not t["day"] or t["day"][:7] <= here)]
    rows = db.query(LifeGoal).filter(LifeGoal.user_id == user_id, LifeGoal.status != "paused")
    goals = [core.as_dict(g) for g in rows.order_by(LifeGoal.created_at.desc()).limit(50)]
    active = [g for g in goals if g["status"] == "active"]
    habits = myday.habits_today(db, user_id, today)
    kept_up = sum(bool(h["done"]) for h in habits)
    timed = [t for t in todo if t["time"] and (t["day"], t["time"]) >= (today, now.strftime("%H:%M"))]
    week = [(date.fromisoformat(today) - timedelta(days=n)).isoformat() for n in range(6, -1, -1)]
    return {
        "month": cal["month"], "today": today, "now": now.isoformat(timespec="seconds"),
        "days": days, "spans": spans, "todo": todo[:200], "finished": finished[:30],
        "goals": goals, "habits": habits, "alarms": timed[:20],
        "unread": db.query(Notification).filter(Notification.user_id == user_id, Notification.read.is_(False)).count(),
        "rings": [_share("today", "Today", due_now), _share("month", "This month", in_month),
                  {"key": "goals", "label": "Goals", "done": None, "total": len(active),
                   "pct": round(sum(g["progress"] for g in active) / len(active)) if active else None},
                  {"key": "habits", "label": "Habits", "done": kept_up, "total": len(habits), "pct": _pct(kept_up, len(habits))}],
        "bars": [_share(p, label, [t for t in in_month if t["priority"] == p])
                 for p, label in (("high", "High priority"), ("normal", "Normal"), ("low", "Low"))],
        "week": [{"day": d, "done": sum(t["done_on"] == d for t in finished)} for d in week],
    }


def ring_due(db: Session, now: datetime | None = None) -> int:
    """The alarm: one notification when a task with a time becomes due. Safe when two servers run this together."""
    from ..services.notifications import notify

    now = now or datetime.now(UTC)
    # due is text in more than one format, so the day before and after are read too and compared properly below
    near = [(now + timedelta(days=n)).date().isoformat() for n in (-1, 0, 1)]
    rung = 0
    rows = db.query(Task).filter(Task.status == "open", Task.due != "", Task.due != Task.reminded_for,
                                 Task.due >= near[0], Task.due < near[2] + "~").all()
    for t in rows:
        day, time = core.task_due(db, t.user_id, t.due)
        if not time:
            continue
        late = core.local_now(db, t.user_id, now) - datetime.fromisoformat(f"{day}T{time}")
        if not timedelta(0) <= late <= RING_FOR:
            continue
        mine = db.execute(update(Task).where(Task.id == t.id, Task.reminded_for != t.due).values(reminded_for=t.due))
        db.commit()
        if mine.rowcount:
            notify(db, t.user_id, "jarvis.reminder", t.title, f"It is {time}. You asked me to remind you.", "/app/jarvis")
            rung += 1
    return rung
