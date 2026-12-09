"""My Day: which tasks matter today, what to do right now, and a time-blocked plan for a day.

Events come from what the app really knows: tasks with a time, appointments booked in the CRM / call agent and
interview dates on job applications. No calendar is connected, and the plan says so instead of guessing.
"""
from datetime import datetime, timedelta

from sqlalchemy.orm import Session

from ..models import CallAppointment, LifeHabit, LifeHabitLog, LifeJob, LifeLearning, Task, now_utc
from .core import as_dict, local_now, shift_day, task_due, to_local, today

DAY_START, DAY_END = "09:00", "21:00"
DEFAULT_TASK_MIN = 30
PRIORITY_POINTS = {"urgent": 45, "high": 30, "normal": 12, "low": 0}


def task_view(db: Session, user_id: str, t: Task, day: str | None = None) -> dict:
    d, hm = task_due(db, user_id, t.due)
    day = day or today(db, user_id)
    out = as_dict(t)
    out.update(due_day=d, due_time=hm, overdue=bool(t.status == "open" and d and d < day))
    return out


def score(db: Session, user_id: str, t: Task, day: str, now_hm: str) -> tuple[int, list[str]]:
    d, hm = task_due(db, user_id, t.due)
    pts, why = PRIORITY_POINTS.get(t.priority, 12), []
    if t.priority in ("urgent", "high"):
        why.append(f"{t.priority} priority")
    if d and d < day:
        pts += 50
        why.append("overdue")
    elif d == day:
        pts += 30
        why.append("due today")
        if hm and hm >= now_hm:
            mins = _mins(hm) - _mins(now_hm)
            if mins <= 120:
                pts += 25
                why.append(f"due in {mins} min" if mins else "due now")
    elif d and d <= shift_day(day, 2):
        pts += 12
        why.append("due soon")
    if t.goal_id:
        pts += 10
        why.append("moves a goal")
    if 0 < (t.estimate_min or 0) <= 15:
        pts += 5
        why.append("quick win")
    return pts, why


def _ts(value: datetime | None) -> datetime:
    """Sort key: rows read back from SQLite are naive, fresh ones aware."""
    return value.replace(tzinfo=None) if value else datetime.min


def _mins(hm: str) -> int:
    h, m = hm.split(":")
    return int(h) * 60 + int(m)


def _hm(mins: int) -> str:
    mins = max(0, min(mins, 24 * 60 - 1))
    return f"{mins // 60:02d}:{mins % 60:02d}"


def open_tasks(db: Session, user_id: str) -> list[Task]:
    return db.query(Task).filter(Task.user_id == user_id, Task.status == "open").all()


def tasks_for(db: Session, user_id: str, day: str) -> dict:
    """Open tasks for `day` (due that day, overdue, or undated) and the tasks finished that day."""
    due_today, overdue, anytime = [], [], []
    for t in open_tasks(db, user_id):
        d, _ = task_due(db, user_id, t.due)
        if not d:
            anytime.append(t)
        elif d < day:
            overdue.append(t)
        elif d == day:
            due_today.append(t)
    done = [t for t in db.query(Task).filter(Task.user_id == user_id, Task.status == "done", Task.done_at.isnot(None))
            .order_by(Task.done_at.desc()).limit(200).all()
            if (to_local(db, user_id, t.done_at) or datetime.min).date().isoformat() == day]
    return {"due": due_today, "overdue": overdue, "anytime": anytime, "done": done}


def ranked(db: Session, user_id: str, day: str | None = None) -> list[tuple[Task, int, list[str]]]:
    day = day or today(db, user_id)
    now_hm = local_now(db, user_id).strftime("%H:%M") if day == today(db, user_id) else DAY_START
    groups = tasks_for(db, user_id, day)
    pool = groups["overdue"] + groups["due"] + groups["anytime"]
    out = [(t, *score(db, user_id, t, day, now_hm)) for t in pool]
    return sorted(out, key=lambda x: (-x[1], _ts(x[0].created_at)))


def now_next(db: Session, user_id: str) -> dict:
    """The single best thing to do now, with the reason, or an honest 'nothing pending'."""
    r = ranked(db, user_id)
    ahead = ""
    if not r:  # today is clear: suggest getting ahead on the next two days
        day = today(db, user_id)
        soon = []
        for t in open_tasks(db, user_id):
            d, _ = task_due(db, user_id, t.due)
            if d and day < d <= shift_day(day, 2):
                soon.append((t, *score(db, user_id, t, day, DAY_START)))
        r = sorted(soon, key=lambda x: (-x[1], _ts(x[0].created_at)))
        ahead = "Today's list is clear. To get ahead, "
    if not r:
        return {"task": None, "reasons": [], "reply": "Nothing is pending on your list, Sir. A good moment for a "
                                                     "study session or a habit."}
    t, pts, why = r[0]
    because = f" ({', '.join(why)})" if why else ""
    est = f" It should take about {t.estimate_min} minutes." if t.estimate_min else ""
    return {"task": task_view(db, user_id, t), "reasons": why, "score": pts,
            "reply": f"{ahead}I recommend you start with: {t.title}{because}.{est}"}


def habits_today(db: Session, user_id: str, day: str) -> list[dict]:
    wd = datetime.fromisoformat(day).weekday()
    done = {h.habit_id for h in db.query(LifeHabitLog).filter_by(user_id=user_id, day=day).all()}
    out = []
    for h in db.query(LifeHabit).filter_by(user_id=user_id, active=True).order_by(LifeHabit.created_at).all():
        if h.cadence == "weekdays" and wd >= 5:
            continue
        out.append({"id": h.id, "title": h.title, "area": h.area, "cadence": h.cadence, "done": h.id in done,
                    "streak": streak(db, user_id, h, day)})
    return out


def streak(db: Session, user_id: str, h: LifeHabit, day: str) -> int:
    days = {r.day for r in db.query(LifeHabitLog.day).filter_by(habit_id=h.id).all()}
    n, cur = 0, day if day in days else shift_day(day, -1)  # today not done yet doesn't break the streak
    while cur in days:
        n += 1
        cur = shift_day(cur, -7 if h.cadence == "weekly" else -1)
        if h.cadence == "weekdays":
            while datetime.fromisoformat(cur).weekday() >= 5:
                cur = shift_day(cur, -1)
    return n


def check_habit(db: Session, user_id: str, habit: LifeHabit, day: str, done: bool = True) -> None:
    row = db.query(LifeHabitLog).filter_by(habit_id=habit.id, day=day).first()
    if done and row is None:
        db.add(LifeHabitLog(habit_id=habit.id, user_id=user_id, day=day))
    elif not done and row is not None:
        db.delete(row)
    db.commit()


def fixed_events(db: Session, user_id: str, day: str) -> list[dict]:
    ev = []
    for t in open_tasks(db, user_id):
        d, hm = task_due(db, user_id, t.due)
        if d == day and hm:
            ev.append({"start": hm, "end": _hm(_mins(hm) + (t.estimate_min or DEFAULT_TASK_MIN)), "title": t.title,
                       "kind": "task", "ref": t.id})
    lo = datetime.fromisoformat(day) - timedelta(days=1)
    for a in db.query(CallAppointment).filter(CallAppointment.user_id == user_id,
                                              CallAppointment.status.in_(("booked", "confirmed")),
                                              CallAppointment.starts_at >= lo,
                                              CallAppointment.starts_at <= lo + timedelta(days=3)).all():
        loc = to_local(db, user_id, a.starts_at)
        if loc and loc.date().isoformat() == day:
            hm = loc.strftime("%H:%M")
            ev.append({"start": hm, "end": _hm(_mins(hm) + 60), "title": f"{a.kind}{f' · {a.item}' if a.item else ''}",
                       "kind": "appointment", "ref": a.id})
    for j in db.query(LifeJob).filter_by(user_id=user_id, next_date=day).all():
        if j.status in ("applied", "interview", "offer"):
            ev.append({"start": "", "end": "", "title": f"{j.next_step or 'Next step'}: {j.role} at {j.company}",
                       "kind": "career", "ref": j.id})
    return sorted(ev, key=lambda e: e["start"] or "99")


def study_block(db: Session, user_id: str, day: str) -> dict | None:
    items = db.query(LifeLearning).filter_by(user_id=user_id, status="active").all()
    if not items:
        return None
    items.sort(key=lambda x: (-(x.target_level - x.level), x.created_at))
    top = items[0]
    weekend = datetime.fromisoformat(day).weekday() >= 5
    mins = max(15, int(round((top.weekly_hours * 60 / 7) / 15) * 15)) if top.weekly_hours else 30
    return {"title": f"Study: {top.topic}", "minutes": mins + (15 if weekend else 0), "ref": top.id}


def plan(db: Session, user_id: str, day: str | None = None) -> dict:
    """A time-blocked plan: fixed events first, then the highest-scoring tasks in the free time, a study block
    and short breaks after long stretches. Conflicts between fixed events are reported, never silently moved."""
    day = day or today(db, user_id)
    is_today = day == today(db, user_id)
    start = _mins(DAY_START)
    if is_today:
        now_m = _mins(local_now(db, user_id).strftime("%H:%M"))
        start = max(start, ((now_m + 14) // 15) * 15)
    end = _mins(DAY_END)
    events = fixed_events(db, user_id, day)
    timed = [e for e in events if e["start"]]
    conflicts = []
    for a, b in zip(timed, timed[1:], strict=False):
        if b["start"] < a["end"]:
            conflicts.append(f"{a['title']} ({a['start']}-{a['end']}) overlaps {b['title']} ({b['start']})")
    busy = [(_mins(e["start"]), _mins(e["end"])) for e in timed]
    placed_refs = {e["ref"] for e in timed if e["kind"] == "task"}
    queue = [(t, why) for t, _, why in ranked(db, user_id, day) if t.id not in placed_refs]
    study = study_block(db, user_id, day)
    blocks, unscheduled, cursor, worked = [], [], start, 0

    def free_at(m: int, length: int) -> int | None:
        while m + length <= end:
            clash = next(((s, e) for s, e in busy if s < m + length and m < e), None)
            if clash is None:
                return m
            m = clash[1]
        return None

    items = [(t.title, t.estimate_min or DEFAULT_TASK_MIN, "task", t.id, why) for t, why in queue]
    if study:
        items.insert(min(2, len(items)), (study["title"], study["minutes"], "study", study["ref"], ["learning plan"]))
    for title, length, kind, ref, why in items:
        if worked >= 90:
            at = free_at(cursor, 10)
            if at is not None:
                blocks.append({"start": _hm(at), "end": _hm(at + 10), "title": "Short break", "kind": "break"})
                cursor, worked = at + 10, 0
        at = free_at(cursor, length)
        if at is None:
            unscheduled.append({"title": title, "kind": kind, "ref": ref})
            continue
        blocks.append({"start": _hm(at), "end": _hm(at + length), "title": title, "kind": kind, "ref": ref,
                       "why": why})
        cursor, worked = at + length, worked + length
    blocks += [e for e in timed]
    blocks.sort(key=lambda b: b["start"])
    return {
        "day": day,
        "blocks": blocks,
        "all_day": [e for e in events if not e["start"]],
        "unscheduled": unscheduled,
        "conflicts": conflicts,
        "habits": habits_today(db, user_id, day),
        "note": "No calendar is connected: events come from timed tasks, CRM appointments and interview dates.",
    }


def carry_over(db: Session, user_id: str) -> int:
    """Move today's unfinished dated tasks (and overdue ones) to tomorrow, keeping their time of day."""
    day = today(db, user_id)
    tomorrow = shift_day(day, 1)
    moved = 0
    for t in open_tasks(db, user_id):
        d, hm = task_due(db, user_id, t.due)
        if d and d <= day:
            t.due = f"{tomorrow}T{hm}" if hm else tomorrow
            moved += 1
    db.commit()
    return moved


def overview_counts(db: Session, user_id: str, day: str) -> dict:
    g = tasks_for(db, user_id, day)
    week_start = shift_day(day, -6)
    week_done = sum(1 for t in db.query(Task).filter(Task.user_id == user_id, Task.status == "done",
                                                     Task.done_at >= now_utc() - timedelta(days=8)).all()
                    if (to_local(db, user_id, t.done_at) or datetime.min).date().isoformat() >= week_start)
    week_created = db.query(Task).filter(Task.user_id == user_id,
                                         Task.created_at >= now_utc() - timedelta(days=7)).count()
    return {"due_today": len(g["due"]), "overdue": len(g["overdue"]), "anytime": len(g["anytime"]),
            "done_today": len(g["done"]), "done_week": week_done, "created_week": week_created}
