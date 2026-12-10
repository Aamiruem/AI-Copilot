"""My Life (Life OS) API: the day dashboard, briefings, voice/text commands and every personal record."""
import json
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..life import briefing, career, commands, core, day as myday, finance, health
from ..life.core import LifeError
from ..models import LifeBill, LifeHabit, LifeReview, LifeSaving, User, loads
from ..security.auth import current_user
from ..security.rate_limit import chat_limiter
from ..services.audit import record

router = APIRouter(prefix="/api/life", tags=["life"])
Kind = Literal["tasks", "goals", "habits", "items", "logs", "routines", "txns", "budgets", "bills", "savings", "jobs",
               "learning", "study", "projects"]


def _err(e: LifeError) -> HTTPException:
    return HTTPException(e.status, e.message)


@router.get("/today")
def today_view(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return briefing.day_overview(db, user)


@router.get("/plan")
def plan(day: str = Query("", max_length=10), user: User = Depends(current_user), db: Session = Depends(get_db)):
    if day and not core.DAY_RX.match(day):
        raise HTTPException(422, "day must be YYYY-MM-DD")
    return myday.plan(db, user.id, day or None)


@router.get("/next")
def next_task(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return myday.now_next(db, user.id)


@router.post("/briefing/{kind}")
def make_briefing(kind: Literal["morning", "tomorrow", "night", "weekly", "monthly", "intro"],
                  user: User = Depends(current_user), db: Session = Depends(get_db)):
    if kind == "morning":
        return briefing.morning(db, user)
    if kind == "tomorrow":
        return briefing.tomorrow(db, user)
    if kind == "night":
        return briefing.night(db, user)
    if kind == "intro":
        return briefing.intro(db, user)
    return briefing.review(db, user, "week" if kind == "weekly" else "month")


@router.get("/reviews")
def reviews(kind: str = Query("", max_length=10), user: User = Depends(current_user), db: Session = Depends(get_db)):
    q = db.query(LifeReview).filter(LifeReview.user_id == user.id)
    if kind:
        q = q.filter(LifeReview.kind == kind)
    rows = q.order_by(LifeReview.created_at.desc()).limit(60).all()
    return [{"id": r.id, "kind": r.kind, "period": r.period, "text": r.text, "data": loads(r.data, {}),
             "created_at": core.as_dict(r)["created_at"]} for r in rows]


class CommandIn(BaseModel):
    text: str = Field(min_length=1, max_length=1000)


@router.post("/command")
def command(body: CommandIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not chat_limiter.allow(f"user:{user.id}"):
        raise HTTPException(429, "Too many requests. Please wait a moment.")
    r = commands.run(db, user, body.text)
    if r is None:
        return {"intent": "life_unknown", "category": "life", "actions": [], "sources": [], "data": {},
                "reply": "I didn't recognise that as a My Life command. Try 'start my day', 'add task call the bank "
                         "tomorrow at 11', 'I spent 250 on lunch', 'I drank two glasses of water' or 'prepare my "
                         "tomorrow'. For anything else, ask JARVIS."}
    return r


@router.post("/tasks/carry-over")
def carry_over(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return {"moved": myday.carry_over(db, user.id)}


@router.post("/habits/{hid}/check")
def check_habit(hid: str, done: bool = True, day: str = Query("", max_length=10),
                user: User = Depends(current_user), db: Session = Depends(get_db)):
    habit = db.get(LifeHabit, hid)
    if habit is None or habit.user_id != user.id:
        raise HTTPException(404, "Not found.")
    d = day or core.today(db, user.id)
    if not core.DAY_RX.match(d) or d > core.today(db, user.id):
        raise HTTPException(422, "You can only check off today or a past day.")
    myday.check_habit(db, user.id, habit, d, done)
    return {"habits": myday.habits_today(db, user.id, core.today(db, user.id))}


@router.get("/health")
def health_view(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return health.summary(db, user.id)


@router.post("/routines/defaults")
def routine_defaults(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return {"added": health.add_defaults(db, user.id)}


@router.get("/finance")
def finance_view(month: str = Query("", max_length=7), user: User = Depends(current_user),
                 db: Session = Depends(get_db)):
    if month and not (len(month) == 7 and month[4] == "-" and month.replace("-", "").isdigit()):
        raise HTTPException(422, "month must be YYYY-MM")
    return finance.summary(db, user.id, month or None)


@router.post("/bills/{bid}/paid")
def bill_paid(bid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """You paid it yourself; this records the expense and moves the due date. Nothing is paid from here."""
    bill = db.get(LifeBill, bid)
    if bill is None or bill.user_id != user.id:
        raise HTTPException(404, "Not found.")
    t = finance.mark_paid(db, user.id, bill)
    return {"bill": core.as_dict(bill), "txn": core.as_dict(t)}


class DepositIn(BaseModel):
    amount: float = Field(ge=-1e9, le=1e9)


@router.post("/savings/{sid}/deposit")
def saving_deposit(sid: str, body: DepositIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    s = db.get(LifeSaving, sid)
    if s is None or s.user_id != user.id:
        raise HTTPException(404, "Not found.")
    return core.as_dict(finance.deposit(db, s, body.amount))


@router.get("/career")
def career_view(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return career.summary(db, user.id)


@router.get("/export")
def export(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """All your My Life data as JSON (yours to keep, edit or delete)."""
    data = {kind: [core.as_dict(r) for r in core.listing(db, kind, user.id, limit=100000)] for kind in core.SPECS}
    record(db, "life.export", "My Life data exported", user.email, user.id)
    return Response(json.dumps(data, indent=1, default=str), media_type="application/json",
                    headers={"Content-Disposition": 'attachment; filename="my-life.json"'})


# ---------------------------------------------------------------- generic records (after the fixed paths above)
@router.get("/{kind}")
def list_records(kind: Kind, status: str = Query("", max_length=12), item_kind: str = Query("", max_length=10),
                 limit: int = Query(300, ge=1, le=2000), user: User = Depends(current_user),
                 db: Session = Depends(get_db)):
    filters: dict[str, Any] = {}
    if status and kind in ("tasks", "goals", "jobs", "learning"):
        filters["status"] = status
    if item_kind and kind in ("items", "logs", "txns", "bills"):
        filters["kind"] = item_kind
    rows = core.listing(db, kind, user.id, limit, filters)
    if kind == "tasks":
        return [myday.task_view(db, user.id, t) for t in rows]
    return [core.as_dict(r) for r in rows]


@router.post("/{kind}", status_code=201)
def create_record(kind: Kind, body: dict[str, Any], user: User = Depends(current_user),
                  db: Session = Depends(get_db)):
    try:
        obj = core.create(db, kind, user.id, body)
    except LifeError as e:
        raise _err(e) from None
    return myday.task_view(db, user.id, obj) if kind == "tasks" else core.as_dict(obj)


@router.patch("/{kind}/{rid}")
def update_record(kind: Kind, rid: str, body: dict[str, Any], user: User = Depends(current_user),
                  db: Session = Depends(get_db)):
    try:
        obj = core.update(db, kind, user.id, rid, body)
    except LifeError as e:
        raise _err(e) from None
    return myday.task_view(db, user.id, obj) if kind == "tasks" else core.as_dict(obj)


@router.delete("/{kind}/{rid}", status_code=204)
def delete_record(kind: Kind, rid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        core.delete(db, kind, user.id, rid)
    except LifeError as e:
        raise _err(e) from None
    return Response(status_code=204)
