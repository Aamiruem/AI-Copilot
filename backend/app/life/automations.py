"""Personal automations for My Life. Each one can be switched on or off, given a time, tested ("Run now") and audited
(every run is stored with what it did). They only read your records and send you notifications: none of them sends,
pays, posts or deletes anything.

Daily automations run once a day at or after their local time; "watch" automations check every worker tick.
"""
from __future__ import annotations

import logging
from datetime import datetime, timedelta

from sqlalchemy.orm import Session

from ..models import (LifeAutomation, LifeAutomationRun, LifeJob, LifeProject, LifeStudy, Task, User, dumps, iso,
                      loads, now_utc)
from ..services.notifications import notify
from . import briefing, core, day as myday, finance

log = logging.getLogger(__name__)

CATALOG: list[dict] = [
    {"key": "morning_briefing", "name": "Morning briefing", "trigger": "Daily at your time", "kind": "daily",
     "at": "07:30", "agent": "personal", "does": "Prepares your day: top tasks, deadlines, habits and bills."},
    {"key": "task_manager", "name": "Task manager", "trigger": "Daily at your time", "kind": "daily", "at": "06:00",
     "agent": "personal", "does": "Moves unfinished tasks from earlier days to today so nothing gets lost."},
    {"key": "learning_manager", "name": "Learning manager", "trigger": "Study schedule", "kind": "daily",
     "at": "18:00", "agent": "learning", "does": "Reminds you to study if today's study target isn't met yet."},
    {"key": "career_tracker", "name": "Career tracker", "trigger": "Daily at your time", "kind": "daily",
     "at": "10:00", "agent": "career", "does": "Flags job follow-ups and interviews that are due."},
    {"key": "email_assistant", "name": "Email assistant", "trigger": "New email (checked at your time)",
     "kind": "daily", "at": "09:00", "agent": "communication",
     "does": "Counts and lists your unread emails when a mailbox is connected. Never replies on its own."},
    {"key": "calendar_assistant", "name": "Calendar assistant", "trigger": "Upcoming event", "kind": "watch",
     "at": "", "agent": "personal", "does": "Reminds you about timed tasks starting within the next hour."},
    {"key": "project_tracker", "name": "Project tracker", "trigger": "Daily at your time", "kind": "daily",
     "at": "11:00", "agent": "personal", "does": "Spots active projects with no update for 7 days or overdue."},
    {"key": "finance_manager", "name": "Finance manager", "trigger": "Daily at your time", "kind": "daily",
     "at": "20:00", "agent": "finance", "does": "Updates your spending report and warns about budgets and bills."},
    {"key": "nightly_review", "name": "Nightly review", "trigger": "Daily at your time", "kind": "daily",
     "at": "22:00", "agent": "personal", "does": "Writes your daily performance report and saves it to Reviews."},
    {"key": "problem_solver", "name": "Problem solver", "trigger": "Your request", "kind": "request", "at": "",
     "agent": "problem", "does": "Runs when you describe a problem to JARVIS: root cause, fix and prevention."},
]
BY_KEY = {c["key"]: c for c in CATALOG}


def ensure(db: Session, user_id: str) -> list[LifeAutomation]:
    rows = {a.key: a for a in db.query(LifeAutomation).filter_by(user_id=user_id).all()}
    added = False
    for c in CATALOG:
        if c["key"] not in rows:
            rows[c["key"]] = LifeAutomation(user_id=user_id, key=c["key"], enabled=False, at=c["at"])
            db.add(rows[c["key"]])
            added = True
    if added:
        db.commit()
    return [rows[c["key"]] for c in CATALOG]


def as_dict(a: LifeAutomation) -> dict:
    c = BY_KEY[a.key]
    return {**{k: c[k] for k in ("key", "name", "trigger", "kind", "agent", "does")}, "enabled": a.enabled,
            "at": a.at, "last_run_at": iso(a.last_run_at), "last_status": a.last_status,
            "last_result": a.last_result, "runs": a.runs}


def history(db: Session, user_id: str, key: str = "", limit: int = 50) -> list[dict]:
    q = db.query(LifeAutomationRun).filter_by(user_id=user_id)
    if key:
        q = q.filter_by(key=key)
    return [{"id": r.id, "key": r.key, "name": BY_KEY.get(r.key, {}).get("name", r.key), "trigger": r.trigger,
             "status": r.status, "result": r.result, "created_at": iso(r.created_at)}
            for r in q.order_by(LifeAutomationRun.created_at.desc()).limit(limit)]


def update(db: Session, user_id: str, key: str, enabled: bool | None, at: str | None) -> LifeAutomation:
    if key not in BY_KEY:
        raise core.LifeError("Unknown automation.", 404)
    a = next(x for x in ensure(db, user_id) if x.key == key)
    if at is not None:
        if BY_KEY[key]["kind"] != "daily":
            raise core.LifeError("This automation has no time: it reacts to events.")
        if not core.TIME_RX.match(at):
            raise core.LifeError("Time must look like 07:30.")
        a.at = at
    if enabled is not None:
        a.enabled = bool(enabled)
    db.commit()
    return a


# ---------------------------------------------------------------- the jobs
def _morning(db: Session, user: User, day: str) -> tuple[str, str]:
    r = briefing.morning(db, user)
    notify(db, user.id, "life.briefing", "Your morning briefing is ready", r["text"][:400], "life")
    return "ok", r["text"][:600]


def _tasks(db: Session, user: User, day: str) -> tuple[str, str]:
    n = myday.carry_over(db, user.id)
    return ("ok", f"Moved {n} unfinished task{'s' if n != 1 else ''} to today.") if n else \
        ("skipped", "No unfinished tasks from earlier days.")


def _learning(db: Session, user: User, day: str) -> tuple[str, str]:
    from . import career

    plan = career.summary(db, user.id)["study_plan"]
    if not plan:
        return "skipped", "No active learning items. Add one, or ask JARVIS for a Python, AI/ML or DSA roadmap."
    done = sum(s.minutes for s in db.query(LifeStudy).filter_by(user_id=user.id, day=day).all())
    target = sum(p["today_min"] for p in plan)
    if done >= target:
        return "skipped", f"Today's study target is met ({done} of {target} min)."
    topic = min(plan, key=lambda p: p["pct"])["topic"]
    msg = f"{target - done} minutes of study left today. Suggested: {topic}."
    notify(db, user.id, "life.study", "Time to study, Sir", msg, "life-career")
    return "ok", msg


def _career(db: Session, user: User, day: str) -> tuple[str, str]:
    due = [j for j in db.query(LifeJob).filter_by(user_id=user.id).all()
           if j.next_date and j.next_date <= day and j.status in ("applied", "interview", "wishlist")]
    if not due:
        return "skipped", "No job follow-ups or interviews due. (JARVIS doesn't search job boards or apply for you.)"
    names = ", ".join(f"{j.company} ({j.next_step or j.status})" for j in due[:5])
    notify(db, user.id, "life.career", f"{len(due)} career follow-up{'s' if len(due) != 1 else ''} due", names,
           "life-career")
    return "ok", f"Due: {names}"


def _email(db: Session, user: User, day: str) -> tuple[str, str]:
    from ..jarvis import mailbox

    acc = mailbox.access(user.email)
    if not acc["enabled"]:
        return "skipped", f"No mailbox connected. {acc['reason']}"
    box = mailbox.inbox(limit=10, unread_only=True)
    msgs, total = box.get("items", []), box.get("total", 0)
    if not total:
        return "ok", "Inbox zero: no unread emails."
    top = "; ".join(f"{m.get('from_name') or m.get('from', '')}: {m.get('subject', '')}" for m in msgs[:5])
    head = f"{total} unread, {box.get('needs_reply', 0)} look like they need a reply"
    notify(db, user.id, "life.email", head, top[:400], "altron")
    return "ok", f"{head}. {top}"[:600]


def _calendar(db: Session, user: User, day: str, a: LifeAutomation) -> tuple[str, str]:
    now = core.local_now(db, user.id)
    soon = now + timedelta(hours=1)
    st = loads(a.state, {})
    sent = set(st.get("sent", [])) if st.get("day") == day else set()
    hits = []
    for t in db.query(Task).filter_by(user_id=user.id, status="open").all():
        d, hm = core.task_due(db, user.id, t.due)
        if d != day or not hm or t.id in sent:
            continue
        at = datetime.fromisoformat(f"{d}T{hm}")
        if now <= at <= soon:
            hits.append((hm, t))
    for hm, t in hits:
        notify(db, user.id, "life.event", f"At {hm}: {t.title}", "Starting within the hour.", "life-calendar")
        sent.add(t.id)
    a.state = dumps({"day": day, "sent": sorted(sent)})
    if not hits:
        return "skipped", "Nothing starts in the next hour."
    return "ok", "Reminded: " + ", ".join(f"{hm} {t.title}" for hm, t in hits)


def _projects(db: Session, user: User, day: str) -> tuple[str, str]:
    stale_before = now_utc() - timedelta(days=7)
    out = []
    for p in db.query(LifeProject).filter_by(user_id=user.id, status="active").all():
        upd = p.updated_at if p.updated_at.tzinfo else p.updated_at.replace(tzinfo=stale_before.tzinfo)
        if p.due and p.due < day:
            out.append(f"{p.name} is past its due date ({p.due})")
        elif upd < stale_before:
            out.append(f"{p.name} has had no update for a week")
    if not out:
        return "skipped", "All active projects are moving."
    notify(db, user.id, "life.project", "Projects need attention", "; ".join(out[:5]), "life-projects")
    return "ok", "; ".join(out[:8])


def _finance(db: Session, user: User, day: str) -> tuple[str, str]:
    s = finance.summary(db, user.id, None)
    over = [b["category"] for b in s["budgets"] if b.get("state") == "over"]
    soon = [b["name"] for b in s["bills"] if b.get("state") in ("soon", "overdue")]
    msg = f"Spent {core.money(s['expense'])} this month"
    if s.get("change_pct") is not None:
        msg += f" ({s['change_pct']:+d}% vs last month)"
    if over:
        msg += f". Over budget: {', '.join(over)}"
    if soon:
        msg += f". Bills due soon: {', '.join(soon[:4])}"
    notify(db, user.id, "life.finance", "Spending report updated", msg, "life-finance")
    return "ok", msg + ". (Tracking only: nothing is paid.)"


def _night(db: Session, user: User, day: str) -> tuple[str, str]:
    r = briefing.night(db, user)
    notify(db, user.id, "life.review", "Your daily report is ready", r["text"][:400], "life-reviews")
    return "ok", r["text"][:600]


def _problem(db: Session, user: User, day: str) -> tuple[str, str]:
    return "skipped", "Runs on request: describe a problem on the Agents page and the Problem Solver takes it."


JOBS = {"morning_briefing": _morning, "task_manager": _tasks, "learning_manager": _learning,
        "career_tracker": _career, "email_assistant": _email, "project_tracker": _projects,
        "finance_manager": _finance, "nightly_review": _night, "problem_solver": _problem}


def run_one(db: Session, user: User, key: str, trigger: str = "manual") -> dict:
    if key not in BY_KEY:
        raise core.LifeError("Unknown automation.", 404)
    from .agents import paused

    a = next(x for x in ensure(db, user.id) if x.key == key)
    day = core.today(db, user.id)
    if paused(db, user.id)["paused"]:
        status, result = "skipped", "JARVIS is paused: automations don't run until you resume."
    else:
        try:
            status, result = _calendar(db, user, day, a) if key == "calendar_assistant" else JOBS[key](db, user, day)
        except Exception as exc:  # noqa: BLE001 - recorded honestly as a failure
            log.exception("life automation %s failed", key)
            db.rollback()
            status, result = "failed", f"{type(exc).__name__}: {exc}"[:500]
    a.last_run_at = now_utc()
    if trigger == "schedule" and BY_KEY[key]["kind"] == "watch" and status == "skipped":
        db.commit()  # quiet ticks of a watcher aren't worth an audit row every few minutes
        return {**as_dict(a), "run": {"status": status, "result": result}}
    a.last_status, a.last_result, a.runs = status, result, (a.runs or 0) + 1
    if trigger == "schedule" and BY_KEY[key]["kind"] == "daily":
        a.last_day = day
    db.add(LifeAutomationRun(user_id=user.id, key=key, trigger=trigger, status=status, result=result))
    db.commit()
    return {**as_dict(a), "run": {"status": status, "result": result}}


def due_all(db: Session, at: datetime | None = None) -> int:
    """Worker tick: run every enabled automation that is due. Returns how many ran."""
    ran = 0
    for a in db.query(LifeAutomation).filter_by(enabled=True).all():
        c = BY_KEY.get(a.key)
        if c is None or c["kind"] == "request" or not a.user_id:
            continue
        user = db.get(User, a.user_id)
        if user is None:
            continue
        now = core.local_now(db, user.id, at)
        day = now.date().isoformat()
        if c["kind"] == "daily" and (a.last_day == day or not a.at or now.strftime("%H:%M") < a.at):
            continue
        if c["kind"] == "watch" and a.last_run_at is not None:
            last = a.last_run_at if a.last_run_at.tzinfo else a.last_run_at.replace(tzinfo=now_utc().tzinfo)
            if (at or now_utc()) - last < timedelta(minutes=5):
                continue
        if c["kind"] == "watch" and not db.query(Task).filter_by(user_id=user.id, status="open").count():
            continue
        run_one(db, user, a.key, "schedule")
        ran += 1
    return ran
