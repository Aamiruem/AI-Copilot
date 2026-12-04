"""Customer support API: overview, customers + consent, issues (lifecycle), calls (phone + browser test calls),
settings, priority rules and a signed ingestion endpoint for connected systems. All data is per workspace."""
from datetime import UTC, datetime
from typing import Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import (SupportCall, SupportCustomer, SupportEvent, SupportIssue, SupportSettings, User, dumps,
                      iso, loads)
from ..security.auth import current_user
from ..security.rate_limit import RateLimiter, chat_limiter
from ..services.audit import record
from ..security.secrets import encrypt_map
from ..services import mailer
from ..support import detection, playbooks, service
from ..support.service import SupportError

router = APIRouter(prefix="/api/support", tags=["support"])
ingest_limiter = RateLimiter(120)
Channel = Literal["voice", "sms", "whatsapp", "email"]


def _err(exc: SupportError) -> HTTPException:
    return HTTPException(422, str(exc))


def _customer(db: Session, user: User, customer_id: str) -> SupportCustomer:
    c = db.get(SupportCustomer, customer_id)
    if c is None or c.user_id != user.id:
        raise HTTPException(404, "Customer not found")
    return c


def _issue(db: Session, user: User, issue_id: str) -> SupportIssue:
    i = db.get(SupportIssue, issue_id)
    if i is None or i.user_id != user.id:
        raise HTTPException(404, "Case not found")
    return i


def _call(db: Session, user: User, call_id: str) -> SupportCall:
    c = db.get(SupportCall, call_id)
    if c is None or c.user_id != user.id:
        raise HTTPException(404, "Call not found")
    return c


# ------------------------------------------------------------------ overview
@router.get("/overview")
def overview(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return service.overview(db, user.id)


# ------------------------------------------------------------------ customers
class CustomerIn(BaseModel):
    name: str = Field(default="", max_length=160)
    phone: str = Field(default="", max_length=32)
    email: str = Field(default="", max_length=320)
    external_id: str = Field(default="", max_length=120)
    language: Literal["en", "hi"] = "en"
    notes: str = Field(default="", max_length=4000)
    channels: list[Channel] = Field(default_factory=list)
    consent_source: str = Field(default="", max_length=200)  # how/where consent was given
    recording_consent: bool = False
    dnd: bool = False


def _apply_customer(c: SupportCustomer, req: CustomerIn) -> None:
    try:
        c.phone = service.normalize_phone(req.phone) if req.phone else ""
    except SupportError as exc:
        raise _err(exc) from exc
    old_channels = set(loads(c.channels, []))
    c.name, c.email, c.external_id = req.name.strip(), req.email.strip().lower(), req.external_id.strip()
    c.language, c.notes, c.dnd, c.recording_consent = req.language, req.notes, req.dnd, req.recording_consent
    if set(req.channels) != old_channels or req.consent_source.strip() != c.consent_source:
        if req.channels and not req.consent_source.strip():
            raise HTTPException(422, "Record where the customer gave consent (consent source) before enabling "
                                     "a contact channel.")
        c.channels = dumps(sorted(set(req.channels)))
        c.consent_source = req.consent_source.strip()
        c.consent_at = datetime.now(UTC) if req.channels else None
    c.updated_at = datetime.now(UTC)


@router.get("/customers")
def list_customers(q: str = "", user: User = Depends(current_user), db: Session = Depends(get_db)):
    query = db.query(SupportCustomer).filter(SupportCustomer.user_id == user.id)
    if q.strip():
        like = f"%{q.strip()}%"
        query = query.filter(SupportCustomer.name.ilike(like) | SupportCustomer.email.ilike(like)
                             | SupportCustomer.phone.ilike(like) | SupportCustomer.external_id.ilike(like))
    return [service.customer_dict(c) for c in query.order_by(SupportCustomer.created_at.desc()).limit(500)]


@router.post("/customers", status_code=201)
def create_customer(req: CustomerIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = SupportCustomer(user_id=user.id)
    _apply_customer(c, req)
    db.add(c)
    db.commit()
    record(db, "support.customer_created", f"customer={c.id}; channels={c.channels}", actor=user.email, user_id=user.id)
    return service.customer_dict(c, full_phone=True)


@router.get("/customers/{customer_id}")
def get_customer(customer_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = _customer(db, user, customer_id)
    record(db, "support.customer_viewed", f"customer={c.id}", actor=user.email, user_id=user.id)  # PII access log
    issues = db.query(SupportIssue).filter(SupportIssue.customer_id == c.id).order_by(SupportIssue.detected_at.desc())
    calls = db.query(SupportCall).filter(SupportCall.customer_id == c.id).order_by(SupportCall.created_at.desc())
    settings = service.get_settings(db, user.id)
    ok, reasons = service.call_eligibility(db, c, settings)
    return {**service.customer_dict(c, full_phone=True), "issues": [service.issue_dict(i, c) for i in issues.limit(50)],
            "calls": [service.call_dict(x, c) for x in calls.limit(50)],
            "call_eligibility": {"eligible": ok, "reasons": reasons}}


@router.put("/customers/{customer_id}")
def update_customer(customer_id: str, req: CustomerIn, user: User = Depends(current_user),
                    db: Session = Depends(get_db)):
    c = _customer(db, user, customer_id)
    _apply_customer(c, req)
    db.commit()
    record(db, "support.customer_updated", f"customer={c.id}; channels={c.channels}", actor=user.email, user_id=user.id)
    return service.customer_dict(c, full_phone=True)


class OptOut(BaseModel):
    reason: str = Field(default="Customer asked not to be contacted.", max_length=300)
    restore: bool = False


@router.post("/customers/{customer_id}/opt-out")
def customer_opt_out(customer_id: str, req: OptOut, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = _customer(db, user, customer_id)
    if req.restore:
        # re-enabling calls needs fresh consent: the channels must be set again with a consent source
        c.opted_out_at, c.opt_out_reason, c.channels, c.consent_at = None, "", "[]", None
        db.commit()
        record(db, "support.opt_out_removed", f"customer={c.id}", actor=user.email, user_id=user.id)
    else:
        service.opt_out(db, c, req.reason, actor=user.email)
    return service.customer_dict(c, full_phone=True)


@router.delete("/customers/{customer_id}")
def delete_customer(customer_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Data deletion request: removes the customer's personal data and call transcripts; cases are anonymised."""
    c = _customer(db, user, customer_id)
    db.query(SupportCall).filter(SupportCall.customer_id == c.id).delete(synchronize_session=False)
    for i in db.query(SupportIssue).filter(SupportIssue.customer_id == c.id):
        i.customer_id, i.description, i.handover = None, "[deleted at the customer's request]", ""
    db.delete(c)
    db.commit()
    record(db, "support.customer_deleted", f"customer={customer_id}", actor=user.email, user_id=user.id)
    return {"deleted": customer_id}


# ------------------------------------------------------------------ intake + issues
class MessageIn(BaseModel):
    text: str = Field(min_length=1, max_length=8000)
    source: Literal["message", "email", "whatsapp", "web_form", "social", "survey", "ticket", "manual"] = "message"
    customer_id: str | None = None
    customer: dict | None = None  # {name, phone, email, external_id} to find or create the customer


@router.post("/messages", status_code=201)
async def intake_message(req: MessageIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not chat_limiter.allow(f"user:{user.id}"):
        raise HTTPException(429, "Rate limit exceeded. Try again in a minute.")
    customer = _customer(db, user, req.customer_id) if req.customer_id else None
    if customer is None and req.customer:
        try:
            customer = service.upsert_customer(db, user.id, req.customer)
        except SupportError as exc:
            raise _err(exc) from exc
    return await service.intake(db, user.id, text=req.text, source=req.source, customer=customer)


class EventIn(BaseModel):
    event_type: str = Field(default="", max_length=80)
    text: str = Field(default="", max_length=8000)
    source: str = Field(default="event", max_length=40)
    customer: dict = Field(default_factory=dict)
    data: dict = Field(default_factory=dict)


@router.post("/ingest", status_code=202)
async def ingest(req: EventIn, x_support_key: str = Header(default=""), db: Session = Depends(get_db)):
    """For connected systems (shop, payment gateway, courier, helpdesk, website form). Authenticate with the
    workspace's ingestion key in the X-Support-Key header (generated in Support settings)."""
    settings = service.settings_for_key(db, x_support_key)
    if settings is None:
        raise HTTPException(401, "Invalid or missing X-Support-Key.")
    if not ingest_limiter.allow(f"ingest:{settings.user_id}"):
        raise HTTPException(429, "Too many events. Slow down.")
    if not (req.event_type or req.text):
        raise HTTPException(422, "Send an event_type, a text, or both.")
    customer = None
    if req.customer:
        try:
            customer = service.upsert_customer(db, settings.user_id, req.customer)
        except SupportError as exc:
            raise _err(exc) from exc
    result = await service.intake(db, settings.user_id, text=req.text, source=req.source[:40] or "event",
                                  event_type=req.event_type, customer=customer, data=req.data)
    return {"created": result["created"], "updated": result.get("updated", False),
            "issue_id": result["issue"]["id"] if result["issue"] else None,
            "category": result["detection"]["category"], "priority": result["detection"]["priority"]}


@router.get("/issues")
def list_issues(status: str = Query(default="", max_length=40), priority: str = Query(default="", max_length=10),
                q: str = "", user: User = Depends(current_user), db: Session = Depends(get_db)):
    query = db.query(SupportIssue).filter(SupportIssue.user_id == user.id)
    if status == "open":
        query = query.filter(SupportIssue.status.in_(service.OPEN_STATUSES))
    elif status:
        query = query.filter(SupportIssue.status == status)
    if priority:
        query = query.filter(SupportIssue.priority == priority)
    if q.strip():
        query = query.filter(SupportIssue.title.ilike(f"%{q.strip()}%") | SupportIssue.description.ilike(f"%{q.strip()}%"))
    rank = {"critical": 0, "high": 1, "medium": 2, "low": 3}
    rows = query.order_by(SupportIssue.detected_at.desc()).limit(500).all()
    rows.sort(key=lambda i: (i.status not in service.OPEN_STATUSES, rank.get(i.priority, 4)))
    customers = {c.id: c for c in db.query(SupportCustomer).filter(
        SupportCustomer.id.in_({i.customer_id for i in rows if i.customer_id}))}
    return [service.issue_dict(i, customers.get(i.customer_id)) for i in rows]


@router.get("/issues/{issue_id}")
def get_issue(issue_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    i = _issue(db, user, issue_id)
    customer = db.get(SupportCustomer, i.customer_id) if i.customer_id else None
    events = db.query(SupportEvent).filter(SupportEvent.issue_id == i.id).order_by(SupportEvent.id).all()
    calls = db.query(SupportCall).filter(SupportCall.issue_id == i.id).order_by(SupportCall.created_at.desc()).all()
    eligibility = None
    if customer is not None:
        ok, reasons = service.call_eligibility(db, customer, service.get_settings(db, user.id))
        eligibility = {"eligible": ok, "reasons": reasons}
    return {**service.issue_dict(i, customer),
            "timeline": [{"id": e.id, "kind": e.kind, "actor": e.actor, "detail": e.detail, "data": loads(e.data, {}),
                          "created_at": iso(e.created_at)} for e in events],
            "calls": [service.call_dict(c, customer) for c in calls], "call_eligibility": eligibility}


class IssueAction(BaseModel):
    action: Literal["resolve", "reopen", "close", "dismiss", "escalate", "assign", "note", "investigate", "priority"]
    note: str = Field(default="", max_length=3000)
    assignee: str = Field(default="", max_length=160)
    priority: Literal["critical", "high", "medium", "low"] | None = None


@router.post("/issues/{issue_id}/action")
def issue_action(issue_id: str, req: IssueAction, user: User = Depends(current_user), db: Session = Depends(get_db)):
    i = _issue(db, user, issue_id)
    try:
        if req.action == "resolve":
            service.set_status(db, i, "resolved", user.email, req.note)
        elif req.action in {"reopen", "close", "dismiss"}:
            service.set_status(db, i, {"reopen": "reopened", "close": "closed", "dismiss": "dismissed"}[req.action],
                               user.email, req.note)
        elif req.action == "escalate":
            service.escalate(db, i, req.note or "Escalated by a team member.", actor=user.email)
        elif req.action == "assign":
            i.assignee = req.assignee.strip()
            service.log_event(db, i, "assigned", user.email, f"Assigned to {i.assignee or 'nobody'}.")
        elif req.action == "note":
            if not req.note.strip():
                raise HTTPException(422, "Write a note.")
            service.log_event(db, i, "note", user.email, req.note.strip())
        elif req.action == "priority" and req.priority:
            i.priority = req.priority
            service.log_event(db, i, "prioritized", user.email, f"Priority set to {req.priority} by a team member.")
        elif req.action == "investigate":
            service.investigate(db, i, user.id)
    except SupportError as exc:
        raise _err(exc) from exc
    return get_issue(issue_id, user, db)


# ------------------------------------------------------------------ calls
class CallIn(BaseModel):
    issue_id: str | None = None
    customer_id: str | None = None
    mode: Literal["phone", "browser"] = "phone"
    scheduled_at: datetime | None = None
    purpose: Literal["support", "sales", "booking", "follow_up", "reminder", "survey"] = "support"
    lead_id: str | None = None


@router.post("/calls", status_code=201)
async def create_call(req: CallIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    issue = _issue(db, user, req.issue_id) if req.issue_id else None
    customer_id = req.customer_id or (issue.customer_id if issue else None)
    if not customer_id:
        raise HTTPException(422, "This case has no customer to call. Link a customer first.")
    customer = _customer(db, user, customer_id)
    busy = db.query(SupportCall).filter(SupportCall.customer_id == customer.id,
                                        SupportCall.status.in_(service.ACTIVE_CALL)).count()
    if busy:
        raise HTTPException(409, "A call with this customer is already in progress.")
    try:
        call = service.schedule_call(db, issue, customer, mode=req.mode, when=req.scheduled_at, actor=user.email,
                                     purpose=req.purpose, lead_id=req.lead_id)
    except SupportError as exc:
        raise _err(exc) from exc
    if req.mode == "browser" or not req.scheduled_at:
        await service.start_call(db, call)
    record(db, "support.call_requested", f"call={call.id}; mode={req.mode}", actor=user.email, user_id=user.id)
    return service.call_dict(call, customer)


@router.get("/calls")
def list_calls(status: str = "", user: User = Depends(current_user), db: Session = Depends(get_db)):
    query = db.query(SupportCall).filter(SupportCall.user_id == user.id)
    if status == "active":
        query = query.filter(SupportCall.status.in_(service.ACTIVE_CALL))
    elif status:
        query = query.filter(SupportCall.status == status)
    rows = query.order_by(SupportCall.created_at.desc()).limit(300).all()
    customers = {c.id: c for c in db.query(SupportCustomer).filter(
        SupportCustomer.id.in_({c.customer_id for c in rows if c.customer_id}))}
    return [service.call_dict(c, customers.get(c.customer_id)) for c in rows]


@router.get("/calls/{call_id}")
def get_call(call_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = _call(db, user, call_id)
    return service.call_dict(c, db.get(SupportCustomer, c.customer_id) if c.customer_id else None)


class TurnIn(BaseModel):
    text: str = Field(default="", max_length=2000)


@router.post("/calls/{call_id}/turn")
async def call_turn(call_id: str, req: TurnIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Browser test call: the operator speaks (or types) as the customer; the agent answers with the same engine
    used on real phone calls."""
    c = _call(db, user, call_id)
    if c.mode != "browser":
        raise HTTPException(409, "Phone calls are driven by the telephony provider, not by this endpoint.")
    if c.status != "in_conversation":
        raise HTTPException(409, f"This call is {c.status}.")
    if (loads(c.state, {}) or {}).get("paused"):
        raise HTTPException(409, "A supervisor paused the AI on this call. Resume it to continue.")
    if not chat_limiter.allow(f"user:{user.id}"):
        raise HTTPException(429, "Rate limit exceeded. Try again in a minute.")
    turn = await service.handle_turn(db, c, req.text.strip())
    return {"say": turn.say, "end": turn.end or turn.transfer, "transfer": turn.transfer, "language": turn.language,
            "stage": turn.stage, "call": get_call(call_id, user, db)}


@router.post("/calls/{call_id}/end")
async def end_call(call_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = _call(db, user, call_id)
    if c.status in {"waiting", "scheduled"}:
        c.status, c.outcome = "cancelled", "cancelled"
        db.commit()
    elif c.status in service.ACTIVE_CALL:
        if c.mode == "phone" and c.provider_sid:
            from ..support import telephony

            await telephony.hangup(c.provider_sid)
        await service.finish_call(db, c, "ended")
    return get_call(call_id, user, db)


# ------------------------------------------------------------------ settings
class SettingsIn(BaseModel):
    company_name: str = Field(min_length=1, max_length=120)
    call_window_start: str = Field(pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    call_window_end: str = Field(pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    utc_offset_minutes: int = Field(ge=-14 * 60, le=14 * 60)
    max_attempts: int = Field(ge=1, le=5)
    retry_minutes: int = Field(ge=15, le=24 * 60)
    max_calls_per_customer_day: int = Field(ge=1, le=5)
    auto_call: bool = False
    human_transfer_number: str = Field(default="", max_length=32)
    inbound_number: str = Field(default="", max_length=32)
    priority_rules: list[dict] = Field(default_factory=list, max_length=50)
    # call playbooks
    industry: str = Field(default="general", max_length=30)
    inbound_purpose: Literal["support", "sales", "booking", "survey"] = "support"
    languages: list[str] = Field(default_factory=lambda: ["en", "hi"], max_length=20)
    follow_up_days: int = Field(default=2, ge=0, le=30)
    crm_webhook_url: str = Field(default="", max_length=500)
    crm_webhook_secret: str | None = Field(default=None, max_length=200)  # None keeps, "" clears


def _settings_dict(s) -> dict:
    return {"company_name": s.company_name, "call_window_start": s.call_window_start,
            "call_window_end": s.call_window_end, "utc_offset_minutes": s.utc_offset_minutes,
            "max_attempts": s.max_attempts, "retry_minutes": s.retry_minutes,
            "max_calls_per_customer_day": s.max_calls_per_customer_day, "auto_call": s.auto_call,
            "human_transfer_number": s.human_transfer_number, "inbound_number": s.inbound_number,
            "priority_rules": loads(s.priority_rules, []), "ingest_key_set": bool(s.ingest_key_hash),
            "categories": detection.CATEGORIES, "default_priority": detection.DEFAULT_PRIORITY,
            "telephony": service.telephony.status_detail(),
            "industry": s.industry, "inbound_purpose": s.inbound_purpose, "languages": loads(s.languages, ["en"]),
            "follow_up_days": s.follow_up_days, "crm_webhook_url": s.crm_webhook_url,
            "crm_secret_set": bool(s.crm_webhook_secret), "playbooks": playbooks.catalog(),
            "purposes": playbooks.PURPOSES,
            "all_languages": [{"code": k, "name": v[0]} for k, v in playbooks.LANGUAGES.items()],
            "channels": {"sms": service.telephony.sms_configured(), "email": mailer.configured()}}


@router.get("/settings")
def get_settings(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return _settings_dict(service.get_settings(db, user.id))


@router.put("/settings")
def put_settings(req: SettingsIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if req.call_window_start >= req.call_window_end:
        raise HTTPException(422, "The calling window must start before it ends.")
    rules = []
    for r in req.priority_rules:
        if r.get("priority") not in detection.PRIORITY_ORDER:
            raise HTTPException(422, "Each priority rule needs a priority: critical, high, medium or low.")
        if r.get("category") and r["category"] not in detection.CATEGORIES:
            raise HTTPException(422, f"Unknown category '{r['category']}'.")
        if not (r.get("category") or str(r.get("keyword") or "").strip()):
            raise HTTPException(422, "Each priority rule needs a category or a keyword.")
        rules.append({"category": r.get("category") or "", "keyword": str(r.get("keyword") or "").strip()[:80],
                      "priority": r["priority"]})
    s = service.get_settings(db, user.id)
    try:
        s.human_transfer_number = service.normalize_phone(req.human_transfer_number) if req.human_transfer_number else ""
        s.inbound_number = service.normalize_phone(req.inbound_number) if req.inbound_number else ""
    except SupportError as exc:
        raise _err(exc) from exc
    if s.inbound_number and db.query(SupportSettings).filter(SupportSettings.inbound_number == s.inbound_number,
                                                             SupportSettings.user_id != user.id).count():
        db.rollback()
        raise HTTPException(409, "That inbound number is already connected to another workspace.")
    for field in ("company_name", "call_window_start", "call_window_end", "utc_offset_minutes", "max_attempts",
                  "retry_minutes", "max_calls_per_customer_day", "auto_call"):
        setattr(s, field, getattr(req, field))
    if req.industry not in playbooks.PLAYBOOKS:
        raise HTTPException(422, f"Unknown industry '{req.industry}'.")
    langs = [code for code in dict.fromkeys(req.languages) if code in playbooks.LANGUAGES] or ["en"]
    url = req.crm_webhook_url.strip()
    if url and not url.startswith("https://"):
        raise HTTPException(422, "The CRM webhook must be an https:// URL.")
    s.industry, s.inbound_purpose, s.follow_up_days = req.industry, req.inbound_purpose, req.follow_up_days
    s.languages, s.crm_webhook_url = dumps(langs), url
    if req.crm_webhook_secret is not None:
        s.crm_webhook_secret = encrypt_map({"secret": req.crm_webhook_secret}) if req.crm_webhook_secret else ""
    s.priority_rules, s.updated_at = dumps(rules), datetime.now(UTC)
    db.commit()
    record(db, "support.settings_updated", f"auto_call={s.auto_call}; rules={len(rules)}", actor=user.email,
           user_id=user.id)
    return _settings_dict(s)


@router.post("/settings/ingest-key")
def rotate_ingest_key(user: User = Depends(current_user), db: Session = Depends(get_db)):
    key = service.new_ingest_key(db, user.id)
    record(db, "support.ingest_key_rotated", "", actor=user.email, user_id=user.id)
    return {"key": key, "note": "Shown once. Send it as the X-Support-Key header to POST /api/support/ingest."}
