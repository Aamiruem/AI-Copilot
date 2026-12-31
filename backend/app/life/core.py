"""Life OS core: the user's local day, validated create/update for every Life record, and serializers.

Everything here is the user's own private data: creating or editing it needs no approval. Nothing in the Life OS
sends messages, moves money or touches files: bills are reminders, job applications are a tracker.
"""
import re
from datetime import UTC, date, datetime, timedelta

from sqlalchemy import Boolean, Float, Integer, String, Text
from sqlalchemy.orm import Session

from ..models import (JarvisSettings, LifeBill, LifeBudget, LifeGoal, LifeHabit, LifeItem, LifeJob, LifeLearning,
                      LifeLog, LifeProject, LifeRoutine, LifeSaving, LifeStudy, LifeTxn, Task, now_utc)

AREAS = ("personal", "career", "learning", "health", "finance", "work", "home")
TASK_CATEGORIES = ("personal", "work", "learning", "career", "health", "finance", "home", "errand")
PRIORITIES = ("low", "normal", "high", "urgent")
JOB_STATUSES = ("wishlist", "applied", "interview", "offer", "rejected", "withdrawn")
LOG_KINDS = ("water", "exercise", "walk", "sleep", "steps", "meal")
ROUTINE_KINDS = ("water", "break", "exercise", "walk", "sleep", "meal", "custom")
EXPENSE_CATEGORIES = ("food", "groceries", "transport", "fuel", "rent", "bills", "shopping", "health", "education",
                      "entertainment", "travel", "subscriptions", "family", "gifts", "emi", "other")
INCOME_CATEGORIES = ("salary", "freelance", "business", "interest", "refund", "gift", "other")

DAY_RX = re.compile(r"^\d{4}-\d{2}-\d{2}$")
TIME_RX = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")


class LifeError(Exception):
    def __init__(self, message: str, status: int = 422):
        super().__init__(message)
        self.message = message
        self.status = status


# ------------------------------------------------------------------ the user's clock
def tz_min(db: Session, user_id: str) -> int:
    s = db.get(JarvisSettings, user_id)
    return s.tz_offset_min if s is not None else 330


def local_now(db: Session, user_id: str, at: datetime | None = None) -> datetime:
    """The user's wall-clock time as a naive datetime."""
    return ((at or datetime.now(UTC)) + timedelta(minutes=tz_min(db, user_id))).replace(tzinfo=None)


def today(db: Session, user_id: str, at: datetime | None = None) -> str:
    return local_now(db, user_id, at).date().isoformat()


def shift_day(day: str, n: int) -> str:
    return (date.fromisoformat(day) + timedelta(days=n)).isoformat()


def to_local(db: Session, user_id: str, value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    return (value.astimezone(UTC) + timedelta(minutes=tz_min(db, user_id))).replace(tzinfo=None)


def task_due(db: Session, user_id: str, due: str) -> tuple[str, str]:
    """A task's due value -> (local day, local HH:MM or ""). Accepts a date, a local time or an ISO instant."""
    due = (due or "").strip()
    if not due:
        return "", ""
    if DAY_RX.match(due):
        return due, ""
    try:
        dt = datetime.fromisoformat(due.replace("Z", "+00:00"))
    except ValueError:
        return "", ""
    if dt.tzinfo is not None:  # an instant (JARVIS reminders store UTC) -> the user's clock
        dt = to_local(db, user_id, dt)
    return dt.date().isoformat(), dt.strftime("%H:%M")


# ------------------------------------------------------------------ generic records
# kind -> (model, editable fields, {field: allowed values})
SPECS: dict[str, tuple[type, tuple[str, ...], dict[str, tuple]]] = {
    "tasks": (Task, ("title", "notes", "due", "priority", "status", "category", "estimate_min", "goal_id",
                      "start_day"),
              {"priority": PRIORITIES, "status": ("open", "done"), "category": TASK_CATEGORIES}),
    "goals": (LifeGoal, ("title", "area", "why", "target_date", "progress", "status"),
              {"area": AREAS, "status": ("active", "done", "paused")}),
    "habits": (LifeHabit, ("title", "area", "cadence", "active"),
               {"area": AREAS, "cadence": ("daily", "weekdays", "weekly")}),
    "items": (LifeItem, ("kind", "title", "body", "date", "yearly", "done"), {"kind": ("note", "shopping", "date")}),
    "logs": (LifeLog, ("kind", "amount", "note", "day"), {"kind": LOG_KINDS}),
    "routines": (LifeRoutine, ("kind", "title", "every_min", "start", "end", "enabled"), {"kind": ROUTINE_KINDS}),
    "txns": (LifeTxn, ("kind", "amount", "category", "note", "day"), {"kind": ("expense", "income")}),
    "budgets": (LifeBudget, ("category", "monthly_limit"), {"category": EXPENSE_CATEGORIES}),
    "bills": (LifeBill, ("name", "kind", "amount", "category", "cycle", "next_due", "active"),
              {"kind": ("bill", "subscription"), "cycle": ("weekly", "monthly", "yearly"),
               "category": EXPENSE_CATEGORIES}),
    "savings": (LifeSaving, ("name", "target", "saved", "target_date"), {}),
    "jobs": (LifeJob, ("company", "role", "location", "link", "status", "applied_on", "next_step", "next_date",
                       "skills", "salary", "notes"), {"status": JOB_STATUSES}),
    "learning": (LifeLearning, ("topic", "kind", "level", "target_level", "weekly_hours", "status", "notes"),
                 {"kind": ("skill", "course", "project"), "status": ("active", "done", "paused")}),
    "study": (LifeStudy, ("learning_id", "topic", "minutes", "day", "note"), {}),
    "projects": (LifeProject, ("name", "area", "status", "progress", "repo", "next_step", "due", "notes"),
                 {"area": AREAS, "status": ("idea", "active", "paused", "done")}),
}
REQUIRED = {"tasks": "title", "goals": "title", "habits": "title", "items": "title", "logs": "kind",
            "routines": "title", "txns": "amount", "budgets": "category", "bills": "name", "savings": "name",
            "jobs": "company", "learning": "topic", "study": "minutes", "projects": "name"}
DAY_FIELDS = {"start_day", "target_date", "date", "day", "next_due", "applied_on", "next_date"}
NUMBER_LIMITS = {"progress": (0, 100), "level": (0, 5), "target_level": (0, 5), "estimate_min": (0, 24 * 60),
                 "every_min": (0, 24 * 60), "minutes": (1, 24 * 60), "weekly_hours": (0, 80)}


def spec(kind: str) -> tuple[type, tuple[str, ...], dict]:
    if kind not in SPECS:
        raise LifeError("Unknown kind of record.", 404)
    return SPECS[kind]


def _clean(kind: str, field: str, value, model: type):
    col = model.__table__.columns[field]
    allowed = SPECS[kind][2].get(field)
    if isinstance(col.type, Boolean):
        return bool(value)
    if isinstance(col.type, (Integer, Float)):
        try:
            num = float(value)
        except (TypeError, ValueError):
            raise LifeError(f"{field.replace('_', ' ')} must be a number.") from None
        if num != num or num in (float("inf"), float("-inf")):
            raise LifeError(f"{field.replace('_', ' ')} must be a number.")
        lo, hi = NUMBER_LIMITS.get(field, (0, 1e12))
        if not lo <= num <= hi:
            raise LifeError(f"{field.replace('_', ' ')} must be between {lo:g} and {hi:g}.")
        return int(round(num)) if isinstance(col.type, Integer) else round(num, 2)
    text = "" if value is None else str(value).strip()
    if isinstance(col.type, String) and col.type.length:
        text = text[: col.type.length]
    elif isinstance(col.type, Text):
        text = text[:8000]
    if allowed and text not in allowed:
        raise LifeError(f"{field.replace('_', ' ')} must be one of: {', '.join(allowed)}.")
    if field in DAY_FIELDS and text:
        if not DAY_RX.match(text):
            raise LifeError(f"{field.replace('_', ' ')} must be a date (YYYY-MM-DD).")
        try:
            date.fromisoformat(text)
        except ValueError:
            raise LifeError(f"{field.replace('_', ' ')} is not a real date.") from None
    if field in ("start", "end") and not TIME_RX.match(text):
        raise LifeError(f"{field} must be a time like 09:00.")
    if field in ("link", "repo") and text and not text.startswith(("https://", "http://")):
        raise LifeError("The link must start with https://")
    if field == "due" and text and kind == "projects" and not DAY_RX.match(text):
        raise LifeError("Due must be a date (YYYY-MM-DD).")
    if field == "due" and text and not task_due_ok(text):
        raise LifeError("Due must be a date (YYYY-MM-DD) or a date and time (YYYY-MM-DDTHH:MM).")
    return text


def task_due_ok(text: str) -> bool:
    if DAY_RX.match(text):
        return True
    try:
        datetime.fromisoformat(text.replace("Z", "+00:00"))
        return True
    except ValueError:
        return False


def get(db: Session, kind: str, user_id: str, rid: str):
    model = spec(kind)[0]
    obj = db.get(model, rid)
    if obj is None or obj.user_id != user_id:
        raise LifeError("Not found.", 404)
    return obj


def create(db: Session, kind: str, user_id: str, data: dict, *, created_by: str = "user"):
    model, fields, _ = spec(kind)
    values = {f: _clean(kind, f, data[f], model) for f in fields if f in data and data[f] is not None}
    need = REQUIRED[kind]
    if not values.get(need):
        raise LifeError(f"{need.replace('_', ' ').capitalize()} is required.")
    if kind in ("logs", "txns", "study") and not values.get("day"):
        values["day"] = today(db, user_id)
    if kind == "txns" and values["amount"] <= 0:
        raise LifeError("Amount must be more than zero.")
    if kind == "budgets":
        existing = db.query(LifeBudget).filter_by(user_id=user_id, category=values["category"]).first()
        if existing is not None:  # one budget per category: setting it again updates it
            existing.monthly_limit = values.get("monthly_limit", existing.monthly_limit)
            db.commit()
            return existing
    if kind == "tasks":
        values["created_by"] = created_by
        if values.get("status") == "done":
            values["done_at"] = now_utc()
    if kind == "study" and values.get("learning_id"):
        learning = get(db, "learning", user_id, values["learning_id"])
        values["topic"] = values.get("topic") or learning.topic
    obj = model(user_id=user_id, **values)
    db.add(obj)
    db.commit()
    return obj


def update(db: Session, kind: str, user_id: str, rid: str, data: dict):
    obj = get(db, kind, user_id, rid)
    model, fields, _ = spec(kind)
    for f in fields:
        if f in data and data[f] is not None:
            value = _clean(kind, f, data[f], model)
            if f == REQUIRED[kind] and not value:
                raise LifeError(f"{f.replace('_', ' ').capitalize()} cannot be empty.")
            setattr(obj, f, value)
    if kind == "tasks" and "status" in data:
        obj.done_at = now_utc() if obj.status == "done" else None
    if hasattr(obj, "updated_at"):
        obj.updated_at = now_utc()
    db.commit()
    return obj


def delete(db: Session, kind: str, user_id: str, rid: str) -> None:
    db.delete(get(db, kind, user_id, rid))
    db.commit()


def as_dict(obj) -> dict:
    out = {}
    for c in obj.__table__.columns:
        v = getattr(obj, c.name)
        if isinstance(v, datetime):
            v = (v if v.tzinfo else v.replace(tzinfo=UTC)).isoformat()
        out[c.name] = v
    out.pop("user_id", None)
    return out


def listing(db: Session, kind: str, user_id: str, limit: int = 500, filters: dict | None = None) -> list:
    """Your records of one kind, newest first. `filters` maps column -> value (a record's own `kind` column too)."""
    model = spec(kind)[0]
    q = db.query(model).filter(model.user_id == user_id)
    for k, v in (filters or {}).items():
        if v not in (None, ""):
            q = q.filter(getattr(model, k) == v)
    order = model.created_at
    return q.order_by(order.desc()).limit(limit).all()


def money(value: float, currency: str = "INR") -> str:
    sign = "₹" if currency == "INR" else f"{currency} "
    return f"{sign}{value:,.0f}" if abs(value - round(value)) < 0.005 else f"{sign}{value:,.2f}"
