"""Health & lifestyle: what you logged today against simple daily targets, and routine reminders.

These are organisation aids, not medical advice: targets are common general guidelines you can change, and nothing
here diagnoses anything.
"""
from datetime import datetime, timedelta

from sqlalchemy.orm import Session

from ..models import LifeLog, LifeRoutine, now_utc
from ..services.notifications import notify
from .core import local_now, shift_day, today

TARGETS = {"water": (8, "glasses"), "exercise": (30, "min"), "walk": (30, "min"), "sleep": (7, "hours"),
           "steps": (6000, "steps")}
DEFAULT_ROUTINES = [
    ("water", "Drink a glass of water", 90, "09:00", "21:00"),
    ("break", "Stand up and stretch for two minutes", 60, "10:00", "19:00"),
    ("exercise", "Time for your exercise", 0, "18:30", "18:30"),
    ("sleep", "Start winding down for sleep", 0, "22:30", "22:30"),
]
DISCLAIMER = "General wellbeing reminders, not medical advice. For health concerns, please consult a doctor."


def totals(db: Session, user_id: str, day: str) -> dict:
    out = {k: 0.0 for k in TARGETS} | {"meal": 0.0}
    for r in db.query(LifeLog).filter_by(user_id=user_id, day=day).all():
        out[r.kind] = out.get(r.kind, 0) + r.amount
    return out


def summary(db: Session, user_id: str, day: str | None = None) -> dict:
    day = day or today(db, user_id)
    t = totals(db, user_id, day)
    rows = []
    for kind, (target, unit) in TARGETS.items():
        rows.append({"kind": kind, "value": round(t.get(kind, 0), 1), "target": target, "unit": unit,
                     "pct": min(100, round(100 * t.get(kind, 0) / target)) if target else 0})
    week = []
    for i in range(6, -1, -1):
        d = shift_day(day, -i)
        w = totals(db, user_id, d)
        week.append({"day": d, "water": w["water"], "exercise": w["exercise"] + w["walk"], "sleep": w["sleep"]})
    routines = db.query(LifeRoutine).filter_by(user_id=user_id).order_by(LifeRoutine.start).all()
    return {"day": day, "today": rows, "week": week, "routines": [_routine(r) for r in routines],
            "disclaimer": DISCLAIMER}


def _routine(r: LifeRoutine) -> dict:
    return {"id": r.id, "kind": r.kind, "title": r.title, "every_min": r.every_min, "start": r.start, "end": r.end,
            "enabled": r.enabled}


def log(db: Session, user_id: str, kind: str, amount: float, note: str = "") -> LifeLog:
    row = LifeLog(user_id=user_id, kind=kind, amount=amount, note=note[:300], day=today(db, user_id))
    db.add(row)
    db.commit()
    return row


def add_defaults(db: Session, user_id: str) -> int:
    """Create the suggested routines you don't have yet (by kind)."""
    have = {r.kind for r in db.query(LifeRoutine).filter_by(user_id=user_id).all()}
    n = 0
    for kind, title, every, start, end in DEFAULT_ROUTINES:
        if kind not in have:
            db.add(LifeRoutine(user_id=user_id, kind=kind, title=title, every_min=every, start=start, end=end))
            n += 1
    db.commit()
    return n


def due_routines(db: Session, at: datetime | None = None) -> int:
    """Send each enabled routine as a notification when it is due in its active window (worker)."""
    at = at or now_utc()
    sent = 0
    for r in db.query(LifeRoutine).filter_by(enabled=True).all():
        if not r.user_id:
            continue
        now_l = local_now(db, r.user_id, at)
        hm = now_l.strftime("%H:%M")
        last_l = local_now(db, r.user_id, r.last_sent_at) if r.last_sent_at else None
        if r.every_min <= 0:  # once a day at `start`
            due = hm >= r.start and (last_l is None or last_l.date() < now_l.date())
            due = due and hm <= _plus(r.start, 60)  # don't fire a missed morning reminder at night
        else:
            due = r.start <= hm <= r.end and (last_l is None or now_l - last_l >= timedelta(minutes=r.every_min))
        if due:
            notify(db, r.user_id, "life.reminder", r.title, "Routine reminder from My Life.", "life-health")
            r.last_sent_at = at
            db.commit()
            sent += 1
    return sent


def _plus(hm: str, mins: int) -> str:
    h, m = map(int, hm.split(":"))
    t = min(h * 60 + m + mins, 23 * 60 + 59)
    return f"{t // 60:02d}:{t % 60:02d}"
