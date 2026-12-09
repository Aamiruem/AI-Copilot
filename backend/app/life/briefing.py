"""Briefings and reviews JARVIS speaks: start my day, what's next, night review, prepare tomorrow, weekly and monthly
reviews, and the first-run introduction. Every number comes from your own records; suggestions are rules over those
numbers, never invented facts.
"""
import json
from datetime import date, datetime, timedelta

from sqlalchemy.orm import Session

from ..config import settings
from ..models import LifeGoal, LifeHabitLog, LifeItem, LifeJob, LifeReview, LifeStudy, LifeTxn, Task, User, now_utc
from . import career, day as myday, finance, health
from .core import local_now, money, shift_day, to_local, today


def _name(user: User) -> str:
    return "Sir"


def _greeting(hour: int) -> str:
    return "Good morning" if hour < 12 else "Good afternoon" if hour < 17 else "Good evening"


def _list(items: list[str], limit: int = 3) -> str:
    items = items[:limit]
    if not items:
        return ""
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " and " + items[-1]


def save(db: Session, user_id: str, kind: str, period: str, text: str, data: dict) -> None:
    row = db.query(LifeReview).filter_by(user_id=user_id, kind=kind, period=period).first()
    if row is None:
        row = LifeReview(user_id=user_id, kind=kind, period=period)
        db.add(row)
    row.text, row.data, row.created_at = text, json.dumps(data, default=str)[:200000], now_utc()
    db.commit()


def deadlines(db: Session, user_id: str, day: str, within: int = 3) -> list[str]:
    horizon = shift_day(day, within)
    out = []
    for t in myday.open_tasks(db, user_id):
        d, _ = myday.task_due(db, user_id, t.due)
        if d and day < d <= horizon:
            out.append(f"{t.title} ({'tomorrow' if d == shift_day(day, 1) else d})")
    for b in finance.bills_view(db, user_id, day):
        if b["days_left"] is not None and b["days_left"] <= within:
            when = "today" if b["days_left"] == 0 else "overdue" if b["days_left"] < 0 else f"in {b['days_left']} d"
            out.append(f"{b['name']} {money(b['amount'])} {when}")
    for g in db.query(LifeGoal).filter_by(user_id=user_id, status="active").all():
        if g.target_date and day <= g.target_date <= shift_day(day, 14):
            out.append(f"goal '{g.title}' by {g.target_date} ({g.progress}% done)")
    for i in db.query(LifeItem).filter_by(user_id=user_id, kind="date").all():
        nxt = _next_date(i, day)
        if nxt and day <= nxt <= horizon:
            out.append(f"{i.title} on {nxt}")
    return out


def _next_date(item: LifeItem, day: str) -> str:
    if not item.date:
        return ""
    if not item.yearly:
        return item.date
    y = int(day[:4])
    for year in (y, y + 1):
        try:
            d = date(year, int(item.date[5:7]), int(item.date[8:10])).isoformat()
        except ValueError:
            d = date(year, 2, 28).isoformat()
        if d >= day:
            return d
    return ""


def suggestions(db: Session, user_id: str, day: str) -> list[str]:
    out = []
    g = myday.tasks_for(db, user_id, day)
    if len(g["overdue"]) >= 3:
        out.append(f"{len(g['overdue'])} tasks are overdue. Reschedule or drop the ones that no longer matter.")
    hs = health.summary(db, user_id, day)["today"]
    water = next(r for r in hs if r["kind"] == "water")
    if local_now(db, user_id).hour >= 15 and water["value"] < water["target"] / 2:
        out.append(f"Only {water['value']:g} of {water['target']} glasses of water so far today.")
    fin = finance.summary(db, user_id, day[:7])
    for b in fin["budgets"]:
        if b["state"] != "ok":
            out.append(f"{b['category'].capitalize()} budget is at {b['pct']}% ({money(b['spent'])} of "
                       f"{money(b['limit'])}).")
    car = career.summary(db, user_id)
    if car["follow_ups"]:
        out.append(f"{len(car['follow_ups'])} job follow-up(s) need attention: {car['follow_ups'][0]['title']}.")
    behind = [p for p in car["study_plan"] if p["week_target_min"] and p["pct"] < 40]
    if behind and date.fromisoformat(day).weekday() >= 3:
        out.append(f"You're behind on {behind[0]['topic']} this week ({behind[0]['week_done_min']} of "
                   f"{behind[0]['week_target_min']} min).")
    return out


def morning(db: Session, user: User) -> dict:
    uid = user.id
    now = local_now(db, uid)
    day = now.date().isoformat()
    p = myday.plan(db, uid, day)
    top = myday.ranked(db, uid, day)[:3]
    counts = myday.overview_counts(db, uid, day)
    dl = deadlines(db, uid, day)
    habits = [h["title"] for h in p["habits"] if not h["done"]]
    parts = [f"{_greeting(now.hour)}, {_name(user)}. It's {now.strftime('%A, %d %B')}, {now.strftime('%I:%M %p')}."]
    pending = counts["due_today"] + counts["overdue"] + counts["anytime"]
    if pending:
        parts.append(f"You have {pending} pending task{'s' if pending != 1 else ''}"
                     + (f", {counts['overdue']} of them overdue" if counts["overdue"] else "") + ".")
    else:
        parts.append("Your task list is clear.")
    if top:
        parts.append(f"Your priorities: {_list([t.title for t, _, _ in top])}.")
    timed = [b for b in p["blocks"] if b["kind"] in ("appointment",) or (b["kind"] == "task" and b.get("why") is None)]
    if timed:
        parts.append("On the schedule: " + _list([f"{b['title']} at {b['start']}" for b in timed]) + ".")
    if p["all_day"]:
        parts.append("Also today: " + _list([e["title"] for e in p["all_day"]]) + ".")
    if dl:
        parts.append(f"Coming up: {_list(dl)}.")
    if p["conflicts"]:
        parts.append(f"Heads up, a conflict: {p['conflicts'][0]}.")
    if habits:
        parts.append(f"Habits for today: {_list(habits)}.")
    study = myday.study_block(db, uid, day)
    if study:
        parts.append(f"I've set aside {study['minutes']} minutes for {study['title'].replace('Study: ', '')}.")
    tips = suggestions(db, uid, day)
    if tips:
        parts.append(tips[0])
    first = next((b for b in p["blocks"] if b["kind"] in ("task", "study")), None)
    parts.append(f"Shall we begin with {first['title']} at {first['start']}?" if first else
                 "Would you like to add your first task for today?")
    text = " ".join(parts)
    data = {"plan": p, "priorities": [myday.task_view(db, uid, t, day) for t, _, _ in top], "counts": counts,
            "deadlines": dl, "suggestions": tips}
    save(db, uid, "morning", day, text, data)
    return {"kind": "morning", "day": day, "text": text, **data}


def tomorrow(db: Session, user: User) -> dict:
    uid = user.id
    day = shift_day(today(db, uid), 1)
    p = myday.plan(db, uid, day)
    leftovers = myday.tasks_for(db, uid, today(db, uid))
    carry = len(leftovers["due"]) + len(leftovers["overdue"])
    dl = deadlines(db, uid, day, within=2)
    parts = [f"Here is your plan for {date.fromisoformat(day).strftime('%A, %d %B')}, {_name(user)}."]
    work = [b for b in p["blocks"] if b["kind"] in ("task", "study", "appointment")]
    if work:
        parts.append("Schedule: " + _list([f"{b['title']} at {b['start']}" for b in work], 4) + ".")
    else:
        parts.append("Nothing is scheduled yet.")
    if p["all_day"]:
        parts.append("Also: " + _list([e["title"] for e in p["all_day"]]) + ".")
    if dl:
        parts.append(f"Deadlines: {_list(dl)}.")
    if carry:
        parts.append(f"{carry} unfinished task{'s' if carry != 1 else ''} from today can move to tomorrow: say "
                     f"'move my unfinished tasks to tomorrow' or use the button.")
    text = " ".join(parts)
    data = {"plan": p, "carry_over": carry, "deadlines": dl}
    save(db, uid, "tomorrow", day, text, data)
    return {"kind": "tomorrow", "day": day, "text": text, **data}


def night(db: Session, user: User) -> dict:
    uid = user.id
    day = today(db, uid)
    g = myday.tasks_for(db, uid, day)
    habits = myday.habits_today(db, uid, day)
    hs = {r["kind"]: r for r in health.summary(db, uid, day)["today"]}
    spent_today = finance.spent(db, uid, day, day)
    study_min = sum(s.minutes for s in db.query(LifeStudy).filter_by(user_id=uid, day=day).all())
    done_h = sum(1 for h in habits if h["done"])
    parts = [f"Here's your day in review, {_name(user)}."]
    parts.append(f"You completed {len(g['done'])} task{'s' if len(g['done']) != 1 else ''}"
                 + (f": {_list([t.title for t in g['done']])}" if g["done"] else "") + ".")
    pending = len(g["due"]) + len(g["overdue"])
    if pending:
        parts.append(f"{pending} task{'s are' if pending != 1 else ' is'} still pending.")
    if habits:
        parts.append(f"Habits: {done_h} of {len(habits)} done.")
    parts.append(f"Water: {hs['water']['value']:g} of {hs['water']['target']} glasses.")
    if spent_today:
        parts.append(f"You spent {money(spent_today)} today.")
    if study_min:
        parts.append(f"You studied for {study_min} minutes.")
    nxt = tomorrow(db, user)
    first = next((b for b in nxt["plan"]["blocks"] if b["kind"] in ("task", "study", "appointment")), None)
    if first:
        parts.append(f"Tomorrow starts with {first['title']} at {first['start']}.")
    tips = suggestions(db, uid, day)
    if tips:
        parts.append(f"One suggestion: {tips[0]}")
    parts.append("Rest well.")
    text = " ".join(parts)
    data = {"done": [t.title for t in g["done"]], "pending": pending, "habits_done": done_h, "habits": len(habits),
            "water": hs["water"]["value"], "spent": spent_today, "study_min": study_min, "suggestions": tips}
    save(db, uid, "night", day, text, data)
    return {"kind": "night", "day": day, "text": text, **data}


def review(db: Session, user: User, period: str = "week") -> dict:
    """Weekly (last 7 days) or monthly (this calendar month) review."""
    uid = user.id
    day = today(db, uid)
    first = shift_day(day, -6) if period == "week" else f"{day[:7]}-01"
    done = [t for t in db.query(Task).filter(Task.user_id == uid, Task.status == "done",
                                             Task.done_at >= now_utc() - timedelta(days=40)).all()
            if (to_local(db, uid, t.done_at) or datetime.min).date().isoformat() >= first]
    created = db.query(Task).filter(Task.user_id == uid, Task.created_at >= now_utc() - timedelta(days=40)).all()
    created = [t for t in created if (to_local(db, uid, t.created_at) or datetime.min).date().isoformat() >= first]
    days = (date.fromisoformat(day) - date.fromisoformat(first)).days + 1
    habit_logs = db.query(LifeHabitLog).filter(LifeHabitLog.user_id == uid, LifeHabitLog.day >= first).count()
    habit_possible = len([h for h in myday.habits_today(db, uid, day)]) * days
    exp = finance.spent(db, uid, first, day)
    inc = round(sum(t.amount for t in finance.txns(db, uid, first, day) if t.kind == "income"), 2)
    study = sum(s.minutes for s in db.query(LifeStudy).filter(LifeStudy.user_id == uid, LifeStudy.day >= first).all())
    jobs = db.query(LifeJob).filter(LifeJob.user_id == uid, LifeJob.applied_on >= first).count()
    goals = db.query(LifeGoal).filter_by(user_id=uid, status="active").all()
    label = "week" if period == "week" else date.fromisoformat(first).strftime("%B")
    parts = [f"Your {'weekly' if period == 'week' else 'monthly'} review for {label}, {_name(user)}."]
    parts.append(f"You completed {len(done)} task{'s' if len(done) != 1 else ''} and added {len(created)}.")
    if habit_possible:
        parts.append(f"Habit consistency: {round(100 * habit_logs / habit_possible)}%.")
    parts.append(f"Spending: {money(exp)}" + (f", income {money(inc)}" if inc else "") + ".")
    if study:
        parts.append(f"Study time: {study // 60} h {study % 60} min.")
    if jobs:
        parts.append(f"Job applications sent: {jobs}.")
    if goals:
        parts.append("Goals: " + _list([f"{g.title} {g.progress}%" for g in goals], 4) + ".")
    tips = suggestions(db, uid, day)
    if tips:
        parts.append("To improve: " + " ".join(tips[:2]))
    text = " ".join(parts)
    data = {"from": first, "to": day, "tasks_done": len(done), "tasks_added": len(created),
            "habit_pct": round(100 * habit_logs / habit_possible) if habit_possible else None,
            "expense": exp, "income": inc, "study_min": study, "applications": jobs,
            "goals": [{"title": g.title, "progress": g.progress} for g in goals], "suggestions": tips}
    kind = "weekly" if period == "week" else "monthly"
    save(db, uid, kind, first if period == "week" else day[:7], text, data)
    return {"kind": kind, "text": text, **data}


def intro(db: Session, user: User) -> dict:
    """First activation: who JARVIS is, what it can do here, what is connected, and the questions to start."""
    from ..jarvis import mailbox

    connected = {
        "language_model": settings.llm_provider not in ("", "demo"),
        "voice": True,
        "gmail": mailbox.configured() and mailbox.may_use(user.email),
        "computer_control": bool(settings.jarvis_allow_computer_control),
        "calendar": False,
    }
    goals = db.query(LifeGoal).filter_by(user_id=user.id, status="active").count()
    text = (
        "Hello, Sir. I am JARVIS, your personal life operating system. I can plan your day, track your tasks, "
        "habits, health routines, money, job applications and learning, brief you every morning and review your "
        "day every night, all by voice or text. "
        + ("A language model is connected for open questions. " if connected["language_model"] else
           "No cloud language model is configured, so open questions use the local model if one is running. ")
        + ("Your Gmail is connected for reading and drafts. " if connected["gmail"] else
           "Email is not connected. ")
        + "No calendar is connected yet, so your schedule comes from your tasks and appointments. "
        + "I always ask before sending messages, spending money, deleting anything or changing your system. "
        + ("Tell me your most important goals for this year, and I'll build your first daily plan." if not goals
           else "Say 'start my day' whenever you're ready.")
    )
    return {"text": text, "connected": connected, "has_goals": bool(goals)}


def day_overview(db: Session, user: User) -> dict:
    """Everything the My Life dashboard shows, in one call."""
    uid = user.id
    now = local_now(db, uid)
    day = now.date().isoformat()
    tasks = myday.tasks_for(db, uid, day)
    fin = finance.summary(db, uid, day[:7])
    hs = health.summary(db, uid, day)
    car = career.summary(db, uid)
    return {
        "now": now.isoformat(timespec="minutes"), "day": day, "greeting": f"{_greeting(now.hour)}, {_name(user)}",
        "counts": myday.overview_counts(db, uid, day),
        "next": myday.now_next(db, uid),
        "plan": myday.plan(db, uid, day),
        "tasks": {k: [myday.task_view(db, uid, t, day) for t in v] for k, v in tasks.items()},
        "health": hs["today"],
        "money": {k: fin[k] for k in ("month", "income", "expense", "net", "budgets", "bills", "series",
                                      "subscriptions_monthly", "savings_rate")},
        "career": {"pipeline": car["pipeline"], "follow_ups": car["follow_ups"], "study_plan": car["study_plan"]},
        "deadlines": deadlines(db, uid, day),
        "suggestions": suggestions(db, uid, day),
        "goals": [{"id": g.id, "title": g.title, "progress": g.progress, "area": g.area, "target_date": g.target_date}
                  for g in db.query(LifeGoal).filter_by(user_id=uid, status="active").order_by(LifeGoal.created_at)],
        "shopping": [{"id": i.id, "title": i.title, "done": i.done} for i in
                     db.query(LifeItem).filter_by(user_id=uid, kind="shopping", done=False).limit(20)],
        "today_spent": finance.spent(db, uid, day, day),
        "txn_count": db.query(LifeTxn).filter_by(user_id=uid).count(),
    }
