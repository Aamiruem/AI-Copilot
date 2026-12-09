"""Money: income and expenses you entered, monthly budgets, bills and subscriptions, savings goals.

Tracking only. Marking a bill paid records an expense you already paid; JARVIS never makes a payment.
"""
from datetime import date, datetime
from calendar import monthrange

from sqlalchemy.orm import Session

from ..models import LifeBill, LifeBudget, LifeSaving, LifeTxn
from ..services.notifications import notify
from .core import as_dict, money, shift_day, today

CYCLE_MONTHLY = {"weekly": 52 / 12, "monthly": 1.0, "yearly": 1 / 12}


def _month_bounds(month: str) -> tuple[str, str]:
    y, m = map(int, month.split("-"))
    return f"{month}-01", f"{month}-{monthrange(y, m)[1]:02d}"


def prev_month(month: str) -> str:
    y, m = map(int, month.split("-"))
    return f"{y - 1}-12" if m == 1 else f"{y}-{m - 1:02d}"


def txns(db: Session, user_id: str, first: str, last: str) -> list[LifeTxn]:
    return (db.query(LifeTxn).filter(LifeTxn.user_id == user_id, LifeTxn.day >= first, LifeTxn.day <= last)
            .order_by(LifeTxn.day.desc(), LifeTxn.created_at.desc()).all())


def spent(db: Session, user_id: str, first: str, last: str, category: str = "") -> float:
    return round(sum(t.amount for t in txns(db, user_id, first, last)
                     if t.kind == "expense" and (not category or t.category == category)), 2)


def summary(db: Session, user_id: str, month: str | None = None) -> dict:
    day = today(db, user_id)
    month = month or day[:7]
    first, last = _month_bounds(month)
    rows = txns(db, user_id, first, last)
    income = round(sum(t.amount for t in rows if t.kind == "income"), 2)
    expense = round(sum(t.amount for t in rows if t.kind == "expense"), 2)
    by_cat: dict[str, float] = {}
    for t in rows:
        if t.kind == "expense":
            by_cat[t.category] = round(by_cat.get(t.category, 0) + t.amount, 2)
    budgets = []
    for b in db.query(LifeBudget).filter_by(user_id=user_id).order_by(LifeBudget.category).all():
        used = by_cat.get(b.category, 0)
        pct = round(100 * used / b.monthly_limit) if b.monthly_limit else 0
        budgets.append({"id": b.id, "category": b.category, "limit": b.monthly_limit, "spent": used, "pct": pct,
                        "left": round(b.monthly_limit - used, 2), "state": "over" if pct > 100 else
                        "warning" if pct >= 85 else "ok"})
    pf, pl = _month_bounds(prev_month(month))
    last_month = spent(db, user_id, pf, pl)
    daily = {}
    for t in rows:
        if t.kind == "expense":
            daily[t.day] = round(daily.get(t.day, 0) + t.amount, 2)
    series = []
    cur = first
    while cur <= last and cur <= max(day, first):
        series.append({"day": cur, "spent": daily.get(cur, 0)})
        cur = shift_day(cur, 1)
    bills = bills_view(db, user_id, day)
    subs = [b for b in db.query(LifeBill).filter_by(user_id=user_id, kind="subscription", active=True).all()]
    savings = [{**as_dict(s), "pct": min(100, round(100 * s.saved / s.target)) if s.target else 0}
               for s in db.query(LifeSaving).filter_by(user_id=user_id).order_by(LifeSaving.created_at).all()]
    return {
        "month": month, "income": income, "expense": expense, "net": round(income - expense, 2),
        "savings_rate": round(100 * (income - expense) / income) if income else None,
        "last_month_expense": last_month,
        "change_pct": round(100 * (expense - last_month) / last_month) if last_month else None,
        "by_category": sorted(({"category": k, "spent": v} for k, v in by_cat.items()), key=lambda x: -x["spent"]),
        "budgets": budgets, "series": series, "bills": bills,
        "subscriptions_monthly": round(sum(b.amount * CYCLE_MONTHLY.get(b.cycle, 1) for b in subs), 2),
        "savings": savings,
        "recent": [as_dict(t) for t in rows[:30]],
        "note": "Tracking only: JARVIS never makes payments or transfers.",
    }


def bills_view(db: Session, user_id: str, day: str) -> list[dict]:
    out = []
    for b in db.query(LifeBill).filter_by(user_id=user_id, active=True).order_by(LifeBill.next_due).all():
        days = (date.fromisoformat(b.next_due) - date.fromisoformat(day)).days if b.next_due else None
        out.append({**as_dict(b), "days_left": days,
                    "state": "overdue" if days is not None and days < 0 else "soon" if days is not None and days <= 3
                    else "later"})
    return out


def roll(due: str, cycle: str) -> str:
    d = date.fromisoformat(due)
    if cycle == "weekly":
        return shift_day(due, 7)
    if cycle == "yearly":
        try:
            return d.replace(year=d.year + 1).isoformat()
        except ValueError:  # 29 Feb
            return d.replace(year=d.year + 1, day=28).isoformat()
    y, m = (d.year + 1, 1) if d.month == 12 else (d.year, d.month + 1)
    return date(y, m, min(d.day, monthrange(y, m)[1])).isoformat()


def mark_paid(db: Session, user_id: str, bill: LifeBill) -> LifeTxn:
    """Record that you paid it (an expense) and move the due date to the next cycle."""
    day = today(db, user_id)
    t = LifeTxn(user_id=user_id, kind="expense", amount=bill.amount, category=bill.category or "bills",
                note=f"{bill.name} ({bill.kind})", day=day, source="bill")
    db.add(t)
    bill.last_paid = day
    bill.next_due = roll(bill.next_due or day, bill.cycle)
    bill.reminded_for = ""
    db.commit()
    return t


def deposit(db: Session, saving: LifeSaving, amount: float) -> LifeSaving:
    saving.saved = round(max(0.0, saving.saved + amount), 2)
    db.commit()
    return saving


def remind_bills(db: Session, at: datetime | None = None) -> int:
    """Notify once per due date, the day before (or on the day if added late). Worker."""
    sent = 0
    for b in db.query(LifeBill).filter_by(active=True).all():
        if not b.user_id or not b.next_due or b.reminded_for == b.next_due:
            continue
        day = today(db, b.user_id, at)
        if shift_day(day, 1) >= b.next_due:
            when = "today" if b.next_due == day else "tomorrow" if b.next_due > day else f"since {b.next_due}"
            notify(db, b.user_id, "life.bill", f"{b.name}: {money(b.amount)} due {when}",
                   "Pay it yourself, then mark it paid in My Life → Money.", "life-finance")
            b.reminded_for = b.next_due
            db.commit()
            sent += 1
    return sent
