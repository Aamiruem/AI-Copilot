"""CRM API: dashboard, WhatsApp inbox (drafts, takeover, notes, sandbox simulator), leads, deals pipeline, tasks,
tickets with SLAs, customer 360 + consent, recommendations and voice/text commands. Everything is per workspace."""
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..crm import analytics, commands, core, inbox, recommend, sales, tasks
from ..crm.core import CrmError, actor_name
from ..db import get_db
from ..models import User
from ..security.auth import current_user
from ..security.rate_limit import chat_limiter
from ..services.audit import record

router = APIRouter(prefix="/api/crm", tags=["crm"])
Priority = Literal["critical", "high", "medium", "low"]


def _run(fn, *args, **kwargs):
    try:
        return fn(*args, **kwargs)
    except CrmError as exc:
        raise HTTPException(exc.status if exc.status != 400 else 422, str(exc)) from exc


async def _arun(coro):
    try:
        return await coro
    except CrmError as exc:
        raise HTTPException(exc.status if exc.status != 400 else 422, str(exc)) from exc


def _limit(user: User) -> None:
    if not chat_limiter.allow(f"user:{user.id}"):
        raise HTTPException(429, "Too many requests, slow down a little.")


# ------------------------------------------------------------------ overview + settings
@router.get("/overview")
def overview(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return analytics.overview(db, user.id)


class BusinessHours(BaseModel):
    days: list[int] = Field(default_factory=lambda: [0, 1, 2, 3, 4, 5], max_length=7)
    start: str = Field(default="09:30", max_length=5)
    end: str = Field(default="18:30", max_length=5)


class SettingsIn(BaseModel):
    auto_reply: Literal["off", "draft", "auto"] | None = None
    min_confidence: float | None = Field(default=None, ge=0.5, le=0.99)
    greeting: str | None = Field(default=None, max_length=1000)
    away_message: str | None = Field(default=None, max_length=1000)
    business_hours: BusinessHours | None = None
    utc_offset_minutes: int | None = Field(default=None, ge=-720, le=840)
    sla_hours: dict[str, int] | None = None
    follow_up_hours: int | None = Field(default=None, ge=1, le=720)
    wa_phone_number_id: str | None = Field(default=None, max_length=40)


@router.get("/settings")
def get_settings(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return core.settings_dict(core.get_settings(db, user.id))


@router.put("/settings")
def put_settings(body: SettingsIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    data = body.model_dump(exclude_none=True)
    out = _run(core.update_settings, db, user.id, data)
    record(db, "crm.settings", ", ".join(sorted(data)), actor=user.email, user_id=user.id)
    return out


# ------------------------------------------------------------------ inbox
@router.get("/conversations")
def conversations(status: Literal["", "open", "pending", "closed", "awaiting"] = "", q: str = Query("", max_length=80),
                  user: User = Depends(current_user), db: Session = Depends(get_db)):
    return inbox.list_conversations(db, user.id, status=status, q=q)


@router.get("/conversations/{cid}")
def conversation(cid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    conv = _run(inbox.get_conversation, db, user.id, cid)
    inbox.mark_read(db, conv)
    return inbox.thread(db, conv)


class TemplateIn(BaseModel):
    name: str = Field(min_length=1, max_length=120, pattern=r"^[a-z0-9_]+$")
    language: str = Field(default="en", max_length=10)
    params: list[str] = Field(default_factory=list, max_length=10)


class SendIn(BaseModel):
    body: str = Field(default="", max_length=4096)
    template: TemplateIn | None = None


@router.post("/conversations/{cid}/messages")
async def send(cid: str, body: SendIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _limit(user)
    conv = _run(inbox.get_conversation, db, user.id, cid)
    msg = await _arun(inbox.send(db, conv, body.body, actor_name(user),
                                 template=body.template.model_dump() if body.template else None))
    return inbox.message_dict(msg)


class ApproveIn(BaseModel):
    body: str | None = Field(default=None, max_length=4096)


@router.post("/messages/{mid}/approve")
async def approve(mid: str, body: ApproveIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    msg = _run(inbox.get_message, db, user.id, mid)
    out = await _arun(inbox.approve_draft(db, msg, actor_name(user), body.body))
    return inbox.message_dict(out)


@router.post("/messages/{mid}/discard")
def discard(mid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    msg = _run(inbox.get_message, db, user.id, mid)
    _run(inbox.discard_draft, db, msg, actor_name(user))
    return inbox.message_dict(msg)


class NoteIn(BaseModel):
    body: str = Field(min_length=1, max_length=4000)


@router.post("/conversations/{cid}/notes")
def note(cid: str, body: NoteIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    conv = _run(inbox.get_conversation, db, user.id, cid)
    return inbox.message_dict(_run(inbox.add_note, db, conv, body.body, actor_name(user)))


class ModeIn(BaseModel):
    mode: Literal["ai", "human"]


@router.post("/conversations/{cid}/mode")
def mode(cid: str, body: ModeIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    conv = _run(inbox.get_conversation, db, user.id, cid)
    _run(inbox.set_mode, db, conv, body.mode, actor_name(user))
    return inbox.thread(db, conv)


class StatusIn(BaseModel):
    status: Literal["open", "pending", "closed"]


@router.post("/conversations/{cid}/status")
def conv_status(cid: str, body: StatusIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    conv = _run(inbox.get_conversation, db, user.id, cid)
    _run(inbox.set_status, db, conv, body.status)
    return inbox.thread(db, conv)


class SimulateIn(BaseModel):
    phone: str = Field(min_length=6, max_length=32)
    name: str = Field(default="", max_length=160)
    text: str = Field(min_length=1, max_length=4000)


@router.post("/sandbox/inbound")
async def simulate(body: SimulateIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Sandbox: play a customer message through the real pipeline. Replies stay in the sandbox and are never sent."""
    _limit(user)
    return await _arun(inbox.receive(db, user.id, phone=body.phone, name=body.name, text=body.text,
                                     channel="sandbox"))


# ------------------------------------------------------------------ leads
class LeadIn(BaseModel):
    name: str = Field(default="", max_length=160)
    phone: str = Field(default="", max_length=32)
    email: str = Field(default="", max_length=320)
    source: Literal["call", "whatsapp", "manual", "web", "import"] = "manual"
    owner: str = Field(default="", max_length=160)
    notes: str = Field(default="", max_length=4000)
    interests: list[str] = Field(default_factory=list, max_length=20)
    temperature: Literal["hot", "warm", "cold"] = "warm"


class LeadPatch(BaseModel):
    name: str | None = Field(default=None, max_length=160)
    status: Literal["new", "qualified", "visit_booked", "follow_up", "won", "lost", "not_interested"] | None = None
    temperature: Literal["hot", "warm", "cold"] | None = None
    owner: str | None = Field(default=None, max_length=160)
    notes: str | None = Field(default=None, max_length=4000)
    interests: list[str] | None = Field(default=None, max_length=20)
    next_follow_up_at: datetime | None = None


@router.get("/leads")
def leads(status: str = Query("", max_length=20), temperature: str = Query("", max_length=8),
          source: str = Query("", max_length=20), q: str = Query("", max_length=80),
          user: User = Depends(current_user), db: Session = Depends(get_db)):
    return sales.list_leads(db, user.id, status=status, temperature=temperature, source=source, q=q)


@router.post("/leads")
def create_lead(body: LeadIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return _run(sales.create_lead, db, user.id, body.model_dump(), actor_name(user))


@router.patch("/leads/{lid}")
def patch_lead(lid: str, body: LeadPatch, user: User = Depends(current_user), db: Session = Depends(get_db)):
    lead = _run(sales.get_lead, db, user.id, lid)
    return _run(sales.update_lead, db, lead, body.model_dump(exclude_unset=True))


class ConvertIn(BaseModel):
    title: str = Field(default="", max_length=200)
    value: float = Field(default=0, ge=0)


@router.post("/leads/{lid}/deal")
def convert_lead(lid: str, body: ConvertIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    lead = _run(sales.get_lead, db, user.id, lid)
    return _run(sales.convert_lead, db, lead, body.model_dump(), actor_name(user))


# ------------------------------------------------------------------ deals
Stage = Literal["new", "qualified", "proposal", "negotiation", "won", "lost"]


class DealIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    value: float = Field(default=0, ge=0)
    currency: str = Field(default="INR", min_length=3, max_length=3)
    stage: Stage = "new"
    probability: int | None = Field(default=None, ge=0, le=100)
    expected_close: str = Field(default="", max_length=10)
    owner: str = Field(default="", max_length=160)
    notes: str = Field(default="", max_length=4000)
    customer_id: str | None = None
    lead_id: str | None = None
    lost_reason: str = Field(default="", max_length=300)


class DealPatch(BaseModel):
    title: str | None = Field(default=None, max_length=200)
    value: float | None = Field(default=None, ge=0)
    stage: Stage | None = None
    probability: int | None = Field(default=None, ge=0, le=100)
    expected_close: str | None = Field(default=None, max_length=10)
    owner: str | None = Field(default=None, max_length=160)
    notes: str | None = Field(default=None, max_length=4000)
    lost_reason: str | None = Field(default=None, max_length=300)


class MoveIn(BaseModel):
    stage: Stage
    position: int = Field(default=0, ge=0, le=10000)
    lost_reason: str = Field(default="", max_length=300)


@router.get("/deals")
def deals(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return sales.board(db, user.id)


@router.post("/deals")
def create_deal(body: DealIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return _run(sales.create_deal, db, user.id, body.model_dump(), actor_name(user))


@router.patch("/deals/{did}")
def patch_deal(did: str, body: DealPatch, user: User = Depends(current_user), db: Session = Depends(get_db)):
    d = _run(sales.get_deal, db, user.id, did)
    return _run(sales.update_deal, db, d, body.model_dump(exclude_unset=True))


@router.post("/deals/{did}/move")
def move_deal(did: str, body: MoveIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    d = _run(sales.get_deal, db, user.id, did)
    return _run(sales.move_deal, db, d, body.stage, body.position, body.lost_reason)


@router.delete("/deals/{did}")
def delete_deal(did: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    d = _run(sales.get_deal, db, user.id, did)
    record(db, "crm.deal_deleted", f"deal={d.id}; title={d.title[:80]}", actor=user.email, user_id=user.id)
    sales.delete_deal(db, d)
    return {"deleted": True}


@router.get("/forecast")
def forecast(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return {**sales.forecast(db, user.id), "top_performers": sales.top_performers(db, user.id)}


# ------------------------------------------------------------------ tasks
class TaskIn(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    kind: Literal["task", "follow_up", "callback", "meeting"] = "task"
    due_at: datetime | None = None
    priority: Priority = "medium"
    customer_id: str | None = None
    lead_id: str | None = None
    deal_id: str | None = None
    issue_id: str | None = None
    assignee: str = Field(default="", max_length=160)
    notes: str = Field(default="", max_length=4000)


class TaskPatch(BaseModel):
    title: str | None = Field(default=None, max_length=300)
    status: Literal["open", "done", "cancelled"] | None = None
    due_at: datetime | None = None
    priority: Priority | None = None
    assignee: str | None = Field(default=None, max_length=160)
    notes: str | None = Field(default=None, max_length=4000)


@router.get("/tasks")
def list_tasks(scope: Literal["open", "overdue", "today", "upcoming", "done", "all"] = "open",
               user: User = Depends(current_user), db: Session = Depends(get_db)):
    return tasks.list_tasks(db, user.id, scope=scope)


@router.post("/tasks")
def create_task(body: TaskIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    t = _run(tasks.create_task, db, user.id, body.model_dump(), actor_name(user))
    return tasks.task_dict(t)


@router.patch("/tasks/{tid}")
def patch_task(tid: str, body: TaskPatch, user: User = Depends(current_user), db: Session = Depends(get_db)):
    t = _run(tasks.get_task, db, user.id, tid)
    return _run(tasks.update_task, db, t, body.model_dump(exclude_unset=True))


# ------------------------------------------------------------------ tickets
class TicketIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=8000)
    priority: Priority = "medium"
    customer_id: str | None = None
    assignee: str = Field(default="", max_length=160)


class TicketPatch(BaseModel):
    status: Literal["new", "investigating", "contacting", "awaiting_customer", "resolved", "escalated", "closed",
                    "reopened", "dismissed"] | None = None
    priority: Priority | None = None
    assignee: str | None = Field(default=None, max_length=160)
    note: str = Field(default="", max_length=3000)


@router.get("/tickets")
def tickets(scope: Literal["open", "breached", "closed", "all"] = "open", user: User = Depends(current_user),
            db: Session = Depends(get_db)):
    return tasks.list_tickets(db, user.id, scope=scope)


@router.post("/tickets")
def create_ticket(body: TicketIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return _run(tasks.create_ticket, db, user.id, body.model_dump(), actor_name(user))


@router.patch("/tickets/{iid}")
def patch_ticket(iid: str, body: TicketPatch, user: User = Depends(current_user), db: Session = Depends(get_db)):
    issue = _run(tasks.get_ticket, db, user.id, iid)
    return _run(tasks.update_ticket, db, issue, body.model_dump(exclude_unset=True), actor_name(user))


# ------------------------------------------------------------------ customers + recommendations
@router.get("/customers")
def customers(q: str = Query("", max_length=80), user: User = Depends(current_user), db: Session = Depends(get_db)):
    return analytics.list_customers(db, user.id, q)


@router.get("/customers/{cid}")
def customer(cid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return _run(analytics.customer_360, db, user.id, cid)


class ConsentIn(BaseModel):
    whatsapp: bool
    source: str = Field(default="", max_length=200)


@router.put("/customers/{cid}/consent")
def consent(cid: str, body: ConsentIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return _run(analytics.set_consent, db, user.id, cid, body.whatsapp, body.source, user.email)


@router.post("/customers/{cid}/recommendations")
def refresh_recs(cid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return _run(recommend.refresh, db, user.id, cid)


class DecideIn(BaseModel):
    accepted: bool


@router.post("/recommendations/{rid}")
def decide(rid: str, body: DecideIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return _run(recommend.decide, db, user.id, rid, body.accepted)


# ------------------------------------------------------------------ commands
class CommandIn(BaseModel):
    text: str = Field(default="", max_length=500)
    confirm: str = Field(default="", max_length=64)


@router.post("/command")
async def command(body: CommandIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _limit(user)
    if not body.text.strip() and not body.confirm:
        raise HTTPException(422, "Say or type a command.")
    out = await _arun(commands.run(db, user, body.text, body.confirm))
    if body.confirm and out.get("done"):
        record(db, "crm.command", f"{out['intent']}: {out['reply'][:120]}", actor=user.email, user_id=user.id)
    return out
