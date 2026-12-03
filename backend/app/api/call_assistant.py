"""AI call assistant API: the on/off switch and instructions, human agents, call history (search, filters, bulk
actions, export), recordings, live call controls, post-call follow-ups and analytics.

Everything is scoped to the signed-in workspace. Listening to a recording, deleting one, exporting and bulk deletes
are written to the audit log. Live controls act on the real call through Twilio and report the provider's answer;
nothing is shown as done unless Twilio accepted it.
"""
import csv
import io
from datetime import UTC, datetime, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import or_
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import CallFollowUp, SupportAgent, SupportCall, SupportCustomer, User, dumps, iso, loads
from ..security.auth import current_user
from ..services.audit import record
from ..support import assistant, playbooks, service, telephony
from ..support.service import SupportError
from .voice import transfer_numbers, voice_opts

router = APIRouter(prefix="/api/call-assistant", tags=["call-assistant"])
HHMM = r"^([01]\d|2[0-3]):[0-5]\d$"


def _call(db: Session, user: User, call_id: str) -> SupportCall:
    c = db.get(SupportCall, call_id)
    if c is None or c.user_id != user.id:
        raise HTTPException(404, "Call not found")
    return c


def _phone(raw: str) -> str:
    try:
        return service.normalize_phone(raw) if raw.strip() else ""
    except SupportError as exc:
        raise HTTPException(422, str(exc)) from exc


# ------------------------------------------------------------------ status + switch
@router.get("/status")
def status(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """What is ready and what is missing, so the dashboard never claims calls work when they cannot."""
    cfg = assistant.get_config(db, user.id)
    settings = service.get_settings(db, user.id)
    agents = db.query(SupportAgent).filter(SupportAgent.user_id == user.id).all()
    active = (db.query(SupportCall).filter(SupportCall.user_id == user.id,
                                           SupportCall.status.in_(service.ACTIVE_CALL)).count())
    tel = telephony.status_detail()
    missing = []
    if not tel.get("configured"):
        missing.append("Twilio account: set " + ", ".join(tel.get("missing", [])) + " in the server environment.")
    if not settings.inbound_number:
        missing.append("Your Twilio phone number in Support settings → Inbound number, with its Voice webhook set to "
                       "POST {PUBLIC_API_URL}/api/voice/twilio/inbound.")
    if not any(a.status == "available" and a.phone for a in agents) and not settings.human_transfer_number:
        missing.append("A human to transfer to: add an agent with a phone number, or a fallback transfer number.")
    return {"enabled": cfg.enabled, "assistant_name": cfg.assistant_name, "telephony": tel,
            "inbound_number": settings.inbound_number, "ready": tel.get("configured", False) and bool(
                settings.inbound_number), "missing": missing, "active_calls": active,
            "agents": {"total": len(agents), "available": sum(a.status == "available" for a in agents)},
            "recording_enabled": cfg.recording_enabled,
            "pending_followups": db.query(CallFollowUp).filter(CallFollowUp.user_id == user.id,
                                                               CallFollowUp.status == "proposed").count(),
            "unread": db.query(SupportCall).filter(SupportCall.user_id == user.id, SupportCall.read_at.is_(None),
                                                   SupportCall.archived.is_(False),
                                                   SupportCall.status.notin_(["waiting", "scheduled"])).count()}


class ToggleIn(BaseModel):
    enabled: bool


@router.post("/toggle")
def toggle(req: ToggleIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    cfg = assistant.get_config(db, user.id)
    cfg.enabled, cfg.updated_at = req.enabled, datetime.now(UTC)
    db.commit()
    record(db, "assistant.toggled", f"enabled={req.enabled}", actor=user.email, user_id=user.id)
    return status(user, db)


# ------------------------------------------------------------------ instructions / config
class FaqIn(BaseModel):
    q: str = Field(max_length=300)
    a: str = Field(max_length=1500)


class ConfigIn(BaseModel):
    enabled: bool = True
    assistant_name: str = Field(default="Autopilot", min_length=1, max_length=60)
    greeting: str = Field(default="", max_length=600)
    personality: Literal["professional", "friendly", "concise"] = "professional"
    speaking_style: str = Field(default="", max_length=200)
    voice_gender: Literal["female", "male"] = "female"
    speaking_rate: int = Field(default=100, ge=70, le=130)
    business_info: str = Field(default="", max_length=6000)
    faqs: list[FaqIn] = Field(default_factory=list, max_length=60)
    instructions: str = Field(default="", max_length=6000)
    restricted_topics: list[str] = Field(default_factory=list, max_length=40)
    working_days: list[int] = Field(default_factory=lambda: [0, 1, 2, 3, 4, 5], max_length=7)
    hours_start: str = Field(default="00:00", pattern=HHMM)
    hours_end: str = Field(default="23:59", pattern=HHMM)
    after_hours: Literal["ai", "voicemail", "forward"] = "ai"
    forward_number: str = Field(default="", max_length=32)
    screening_rules: dict[str, str] = Field(default_factory=dict)
    blocked_numbers: list[str] = Field(default_factory=list, max_length=500)
    vip_numbers: list[str] = Field(default_factory=list, max_length=500)
    recording_enabled: bool = False
    recording_retention_days: int = Field(default=30, ge=0, le=3650)
    transcript_retention_days: int = Field(default=0, ge=0, le=3650)
    auto_ticket: bool = True
    approve_external: bool = True
    closing_line: str = Field(default="", max_length=300)


@router.get("/config")
def get_config(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return {**assistant.config_dict(assistant.get_config(db, user.id)),
            "languages": [{"code": k, "name": v[0]} for k, v in playbooks.LANGUAGES.items()]}


@router.put("/config")
def put_config(req: ConfigIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if req.hours_start >= req.hours_end:
        raise HTTPException(422, "Working hours must start before they end.")
    if any(d not in range(7) for d in req.working_days):
        raise HTTPException(422, "Working days are 0 (Monday) to 6 (Sunday).")
    for cat, action in req.screening_rules.items():
        if cat not in assistant.CATEGORIES or action not in assistant.ACTIONS:
            raise HTTPException(422, f"Unknown screening rule {cat} → {action}.")
    if req.screening_rules.get("unknown") == "reject":
        raise HTTPException(422, "Unknown callers can't be rejected automatically: a real customer may be calling "
                                 "from a new number. Use voicemail or a human instead.")
    if req.after_hours == "forward" and not req.forward_number:
        raise HTTPException(422, "Add the number to forward to after hours.")
    cfg = assistant.get_config(db, user.id)
    for field in ("enabled", "assistant_name", "greeting", "personality", "speaking_style", "voice_gender",
                  "speaking_rate", "business_info", "instructions", "hours_start", "hours_end", "after_hours",
                  "recording_enabled", "recording_retention_days", "transcript_retention_days", "auto_ticket",
                  "approve_external", "closing_line"):
        value = getattr(req, field)
        setattr(cfg, field, value.strip() if isinstance(value, str) else value)
    cfg.faqs = dumps([f.model_dump() for f in req.faqs if f.q.strip() and f.a.strip()])
    cfg.restricted_topics = dumps([t.strip()[:80] for t in req.restricted_topics if t.strip()])
    cfg.working_days = dumps(sorted(set(req.working_days)))
    cfg.forward_number = _phone(req.forward_number)
    cfg.screening_rules = dumps(req.screening_rules)
    cfg.blocked_numbers = dumps(sorted({_phone(n) for n in req.blocked_numbers if n.strip()}))
    cfg.vip_numbers = dumps(sorted({_phone(n) for n in req.vip_numbers if n.strip()}))
    cfg.updated_at = datetime.now(UTC)
    db.commit()
    record(db, "assistant.config_updated", f"enabled={cfg.enabled}; recording={cfg.recording_enabled}; "
           f"rules={req.screening_rules}", actor=user.email, user_id=user.id)
    return get_config(user, db)


# ------------------------------------------------------------------ human agents
class AgentIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    phone: str = Field(default="", max_length=32)
    email: str = Field(default="", max_length=320)
    department: str = Field(default="support", max_length=30)
    languages: list[str] = Field(default_factory=lambda: ["en", "hi"], max_length=20)
    priority: int = Field(default=5, ge=1, le=10)
    status: Literal["available", "busy", "offline"] = "available"
    notes: str = Field(default="", max_length=1000)


def _agent(db: Session, user: User, agent_id: str) -> SupportAgent:
    a = db.get(SupportAgent, agent_id)
    if a is None or a.user_id != user.id:
        raise HTTPException(404, "Agent not found")
    return a


def _apply_agent(a: SupportAgent, req: AgentIn) -> None:
    if req.department not in assistant.DEPARTMENTS:
        raise HTTPException(422, f"Unknown department '{req.department}'.")
    a.name, a.phone, a.email = req.name.strip(), _phone(req.phone), req.email.strip().lower()
    a.department, a.priority, a.status, a.notes = req.department, req.priority, req.status, req.notes.strip()
    a.languages = dumps([c for c in dict.fromkeys(req.languages) if c in playbooks.LANGUAGES])


@router.get("/agents")
def list_agents(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = (db.query(SupportAgent).filter(SupportAgent.user_id == user.id)
            .order_by(SupportAgent.priority, SupportAgent.name).all())
    return [assistant.agent_dict(a) for a in rows]


@router.post("/agents", status_code=201)
def create_agent(req: AgentIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    a = SupportAgent(user_id=user.id, name=req.name)
    _apply_agent(a, req)
    db.add(a)
    db.commit()
    record(db, "assistant.agent_added", f"agent={a.id}; dept={a.department}", actor=user.email, user_id=user.id)
    return assistant.agent_dict(a)


@router.put("/agents/{agent_id}")
def update_agent(agent_id: str, req: AgentIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    a = _agent(db, user, agent_id)
    _apply_agent(a, req)
    db.commit()
    return assistant.agent_dict(a)


@router.delete("/agents/{agent_id}")
def delete_agent(agent_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    a = _agent(db, user, agent_id)
    db.delete(a)
    db.commit()
    record(db, "assistant.agent_removed", f"agent={agent_id}", actor=user.email, user_id=user.id)
    return {"ok": True}


# ------------------------------------------------------------------ call history
def _filtered(db: Session, user: User, q: str, category: str, outcome: str, direction: str, language: str,
              sentiment: str, box: str, date_from: str, date_to: str):
    query = db.query(SupportCall).filter(SupportCall.user_id == user.id,
                                         SupportCall.status.notin_(["waiting", "scheduled"]))
    query = query.filter(SupportCall.archived.is_(box == "archived")) if box != "all" else query
    if box == "unread":
        query = query.filter(SupportCall.read_at.is_(None), SupportCall.archived.is_(False))
    elif box == "voicemail":
        query = query.filter(SupportCall.voicemail.is_(True))
    if category:
        query = query.filter(SupportCall.category == category)
    if outcome:
        query = query.filter(SupportCall.outcome == outcome)
    if direction:
        query = query.filter(SupportCall.direction == direction)
    if language:
        query = query.filter(SupportCall.language == language)
    if sentiment:
        query = query.filter(SupportCall.sentiment == sentiment)
    for value, op in ((date_from, "ge"), (date_to, "lt")):
        if value:
            try:
                day = datetime.fromisoformat(value).replace(tzinfo=UTC)
            except ValueError as exc:
                raise HTTPException(422, "Dates must be YYYY-MM-DD.") from exc
            query = query.filter(SupportCall.created_at >= day if op == "ge"
                                 else SupportCall.created_at < day + timedelta(days=1))
    if q.strip():
        like = f"%{q.strip()}%"
        customers = [c.id for c in db.query(SupportCustomer.id).filter(
            SupportCustomer.user_id == user.id,
            or_(SupportCustomer.name.ilike(like), SupportCustomer.phone.ilike(like), SupportCustomer.email.ilike(like)))]
        query = query.filter(or_(SupportCall.transcript.ilike(like), SupportCall.summary.ilike(like),
                                 SupportCall.intent.ilike(like), SupportCall.customer_id.in_(customers)))
    return query


def _with_customers(db: Session, rows: list[SupportCall], light: bool = True) -> list[dict]:
    customers = {c.id: c for c in db.query(SupportCustomer).filter(
        SupportCustomer.id.in_({c.customer_id for c in rows if c.customer_id}))}
    out = []
    for c in rows:
        d = service.call_dict(c, customers.get(c.customer_id))
        if light:  # the list stays light: last line only
            d["last_line"] = (d["transcript"][-1]["text"][:160] if d["transcript"] else "")
            d["transcript"] = []
        out.append(d)
    return out


@router.get("/calls")
def history(q: str = "", category: str = "", outcome: str = "", direction: str = "", language: str = "",
            sentiment: str = "", box: Literal["inbox", "unread", "voicemail", "archived", "all"] = "inbox",
            date_from: str = "", date_to: str = "", page: int = Query(1, ge=1),
            page_size: int = Query(25, ge=5, le=100), user: User = Depends(current_user),
            db: Session = Depends(get_db)):
    query = _filtered(db, user, q, category, outcome, direction, language, sentiment, box, date_from, date_to)
    total = query.count()
    rows = query.order_by(SupportCall.created_at.desc()).offset((page - 1) * page_size).limit(page_size).all()
    return {"items": _with_customers(db, rows), "total": total, "page": page,
            "pages": max(1, -(-total // page_size)), "categories": assistant.CATEGORIES,
            "outcomes": assistant.OUTCOME_STATUS}


class BulkIn(BaseModel):
    ids: list[str] = Field(min_length=1, max_length=200)
    action: Literal["read", "unread", "archive", "unarchive", "delete"]


@router.post("/calls/bulk")
async def bulk(req: BulkIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.query(SupportCall).filter(SupportCall.user_id == user.id, SupportCall.id.in_(req.ids)).all()
    done, skipped = 0, []
    for c in rows:
        if req.action == "delete":
            if c.status in service.ACTIVE_CALL:
                skipped.append(c.id)
                continue
            try:
                await _delete_call(db, c)
            except telephony.TelephonyError:
                skipped.append(c.id)
                continue
        elif req.action in {"read", "unread"}:
            c.read_at = datetime.now(UTC) if req.action == "read" else None
        else:
            c.archived = req.action == "archive"
        done += 1
    db.commit()
    record(db, f"assistant.calls_{req.action}", f"count={done}", actor=user.email, user_id=user.id)
    return {"done": done, "skipped": skipped,
            "note": "Some calls were skipped: live calls can't be deleted until they end, and a call whose "
                    "recording Twilio would not delete is kept." if skipped else ""}


async def _delete_call(db: Session, c: SupportCall) -> None:
    if c.recording_sid:
        await telephony.delete_recording(c.recording_sid)  # provider copy first; raises if Twilio refuses
    db.query(CallFollowUp).filter(CallFollowUp.call_id == c.id).delete()
    db.delete(c)


@router.get("/calls/export.csv")
def export_csv(q: str = "", category: str = "", outcome: str = "", direction: str = "", language: str = "",
               sentiment: str = "", box: Literal["inbox", "unread", "voicemail", "archived", "all"] = "all",
               date_from: str = "", date_to: str = "", user: User = Depends(current_user),
               db: Session = Depends(get_db)):
    rows = (_filtered(db, user, q, category, outcome, direction, language, sentiment, box, date_from, date_to)
            .order_by(SupportCall.created_at.desc()).limit(5000).all())
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["date", "direction", "caller", "phone", "category", "urgency", "intent", "language", "sentiment",
                "outcome", "status", "duration_seconds", "voicemail", "summary"])
    for d in _with_customers(db, rows):
        cust = d["customer"] or {}
        w.writerow([d["created_at"], d["direction"], cust.get("name", ""), cust.get("phone", ""), d["category"],
                    d["urgency"], d["intent"], d["language"], d["sentiment"], d["outcome"], d["status"],
                    d["duration_seconds"] if d["duration_seconds"] is not None else "", d["voicemail"],
                    (d["summary"] or "").replace("\n", " ")[:1000]])
    record(db, "assistant.calls_exported", f"rows={len(rows)}", actor=user.email, user_id=user.id)
    return Response(buf.getvalue(), media_type="text/csv",
                    headers={"Content-Disposition": 'attachment; filename="calls.csv"'})


@router.get("/calls/{call_id}")
def get_call(call_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = _call(db, user, call_id)
    if c.read_at is None and c.status not in service.ACTIVE_CALL:
        c.read_at = datetime.now(UTC)
        db.commit()
    d = _with_customers(db, [c], light=False)[0]
    d["followups"] = [assistant.followup_dict(f) for f in db.query(CallFollowUp).filter(
        CallFollowUp.call_id == c.id).order_by(CallFollowUp.created_at)]
    d["actions"] = loads(c.state, {}).get("actions", []) if c.state else []
    return d


@router.delete("/calls/{call_id}")
async def delete_call(call_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = _call(db, user, call_id)
    if c.status in service.ACTIVE_CALL:
        raise HTTPException(409, "End the call before deleting it.")
    try:
        await _delete_call(db, c)
    except telephony.TelephonyError as exc:
        raise HTTPException(502, f"The recording could not be deleted at Twilio, so nothing was deleted: {exc}") \
            from exc
    db.commit()
    record(db, "assistant.call_deleted", f"call={call_id}", actor=user.email, user_id=user.id)
    return {"ok": True}


@router.get("/calls/{call_id}/transcript.txt")
def transcript_txt(call_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = _call(db, user, call_id)
    lines = [f"Call {c.id} — {c.direction} — {iso(c.created_at)}", f"Outcome: {c.outcome or c.status}", ""]
    lines += [f"[{t.get('ts', '')}] {'AI' if t['role'] == 'agent' else 'Caller'}: {t['text']}"
              for t in loads(c.transcript, [])]
    if c.summary:
        lines += ["", "Summary:", c.summary]
    record(db, "assistant.transcript_exported", f"call={call_id}", actor=user.email, user_id=user.id)
    return Response("\n".join(lines), media_type="text/plain; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="call-{call_id[:8]}.txt"'})


@router.get("/calls/{call_id}/recording")
async def get_recording(call_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """The audio is fetched server-side, so the provider URL and credentials never reach the browser."""
    c = _call(db, user, call_id)
    if not c.recording_sid or c.recording_status != "completed":
        raise HTTPException(404, "This call has no recording.")
    try:
        audio = await telephony.fetch_recording(c.recording_sid)
    except telephony.TelephonyError as exc:
        raise HTTPException(502, str(exc)) from exc
    record(db, "assistant.recording_played", f"call={call_id}", actor=user.email, user_id=user.id)
    return Response(audio, media_type="audio/mpeg", headers={"Cache-Control": "no-store"})


@router.delete("/calls/{call_id}/recording")
async def delete_recording(call_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = _call(db, user, call_id)
    if not c.recording_sid:
        raise HTTPException(404, "This call has no recording.")
    try:
        await telephony.delete_recording(c.recording_sid)
    except telephony.TelephonyError as exc:
        raise HTTPException(502, f"Twilio did not delete it: {exc}") from exc
    c.recording_sid, c.recording_url, c.recording_status = "", "", "deleted"
    db.commit()
    record(db, "assistant.recording_deleted", f"call={call_id}", actor=user.email, user_id=user.id)
    return get_call(call_id, user, db)


# ------------------------------------------------------------------ live controls
def _live(db: Session, user: User, call_id: str) -> SupportCall:
    c = _call(db, user, call_id)
    if c.status not in service.ACTIVE_CALL and c.status != "transferred":
        raise HTTPException(409, f"This call is {c.status}; live controls need a call in progress.")
    return c


def _need_provider(c: SupportCall) -> None:
    if c.mode != "phone" or not c.provider_sid:
        raise HTTPException(409, "This is a browser test call; there is no phone line to control.")


def _save_state(db: Session, c: SupportCall, state: dict, user: User, event: str, detail: str = "") -> dict:
    c.state = dumps(state)
    db.commit()
    record(db, f"assistant.live_{event}", f"call={c.id}; {detail}", actor=user.email, user_id=user.id)
    customer = db.get(SupportCustomer, c.customer_id) if c.customer_id else None
    d = service.call_dict(c, customer)
    service._publish(c.user_id, "support_call", d)
    return d


@router.post("/calls/{call_id}/pause")
async def pause(call_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = _live(db, user, call_id)
    state = loads(c.state, {}) or {}
    if c.mode == "phone":
        _need_provider(c)
        cfg = assistant.get_config(db, user.id)
        say = "एक पल रुकिए, कृपया।" if c.language == "hi" else "Please hold for a moment."
        try:
            await telephony.redirect_call(c.provider_sid, telephony.twiml_hold(c.id, say, c.language, voice_opts(cfg)))
        except telephony.TelephonyError as exc:
            raise HTTPException(502, f"Twilio did not put the call on hold: {exc}") from exc
    state["paused"] = True
    state.setdefault("actions", []).append(f"Supervisor {user.email} paused the AI.")
    return _save_state(db, c, state, user, "paused")


@router.post("/calls/{call_id}/resume")
async def resume(call_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = _live(db, user, call_id)
    state = loads(c.state, {}) or {}
    state["paused"] = False  # the caller's hold loop picks this up within a few seconds
    return _save_state(db, c, state, user, "resumed")


class InstructIn(BaseModel):
    text: str = Field(min_length=2, max_length=500)


@router.post("/calls/{call_id}/instruct")
def instruct(call_id: str, req: InstructIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """A note the AI follows from its next reply on this call (it is not spoken)."""
    c = _live(db, user, call_id)
    state = loads(c.state, {}) or {}
    state["operator_notes"] = (state.get("operator_notes", []) + [req.text.strip()])[-10:]
    return _save_state(db, c, state, user, "instructed", req.text[:200])


class TransferIn(BaseModel):
    agent_id: str = ""
    number: str = Field(default="", max_length=32)
    note: str = Field(default="", max_length=300)


@router.post("/calls/{call_id}/transfer")
async def transfer(call_id: str, req: TransferIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Hand the caller to a person now: a chosen agent, a number (e.g. your own phone to take over), or the best
    available agents. The agent first hears the caller's context (warm transfer)."""
    c = _live(db, user, call_id)
    _need_provider(c)
    cfg = assistant.get_config(db, user.id)
    if req.agent_id:
        agent = _agent(db, user, req.agent_id)
        if not agent.phone:
            raise HTTPException(422, f"{agent.name} has no phone number.")
        numbers, who = [agent.phone], agent.name
    elif req.number:
        numbers, who = [_phone(req.number)], "the supervisor"
    else:
        numbers, who = transfer_numbers(db, c, service.get_settings(db, user.id), cfg), "the next available agent"
    if not numbers:
        raise HTTPException(422, "Nobody to transfer to: add an available agent with a phone number.")
    say = ("मैं आपको हमारी टीम के एक सदस्य से जोड़ रही हूँ।" if c.language == "hi"
           else "I'm connecting you to a member of our team now.")
    try:
        await telephony.redirect_call(c.provider_sid,
                                      telephony.twiml_transfer(say, c.language, numbers, c.id, voice_opts(cfg)))
    except telephony.TelephonyError as exc:
        raise HTTPException(502, f"Twilio did not transfer the call: {exc}") from exc
    state = loads(c.state, {}) or {}
    state["paused"] = False
    state.setdefault("actions", []).append(f"Supervisor transferred the call to {who}."
                                           + (f" Note: {req.note}" if req.note else ""))
    service._append(c, "agent", say)
    c.status, c.routing, c.outcome = "transferred", "human", "human"
    return _save_state(db, c, state, user, "transferred", who)


@router.post("/calls/{call_id}/end")
async def end(call_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = _live(db, user, call_id)
    if c.mode == "phone" and c.provider_sid:
        try:
            await telephony.hangup(c.provider_sid)
        except telephony.TelephonyError as exc:
            raise HTTPException(502, f"Twilio did not end the call: {exc}") from exc
    state = loads(c.state, {}) or {}
    state.setdefault("actions", []).append(f"Supervisor {user.email} ended the call.")
    c.state = dumps(state)
    db.commit()
    await service.finish_call(db, c, "ended")
    record(db, "assistant.live_ended", f"call={c.id}", actor=user.email, user_id=user.id)
    return get_call(call_id, user, db)


# ------------------------------------------------------------------ follow-ups
@router.get("/followups")
def followups(status_: str = Query("", alias="status"), user: User = Depends(current_user),
              db: Session = Depends(get_db)):
    query = db.query(CallFollowUp).filter(CallFollowUp.user_id == user.id)
    if status_:
        query = query.filter(CallFollowUp.status == status_)
    return [assistant.followup_dict(f) for f in query.order_by(CallFollowUp.created_at.desc()).limit(300)]


def _followup(db: Session, user: User, fid: str) -> CallFollowUp:
    f = db.get(CallFollowUp, fid)
    if f is None or f.user_id != user.id:
        raise HTTPException(404, "Follow-up not found")
    return f


@router.post("/followups/{fid}/approve")
async def approve(fid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    f = _followup(db, user, fid)
    if f.status != "proposed":
        raise HTTPException(409, f"This follow-up is already {f.status}.")
    f.status, f.decided_by = "approved", user.email
    db.commit()
    return assistant.followup_dict(await assistant.run_followup(db, f, actor=user.email))


@router.post("/followups/{fid}/retry")
async def retry(fid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    f = _followup(db, user, fid)
    if f.status != "failed":
        raise HTTPException(409, "Only a failed follow-up can be retried.")
    return assistant.followup_dict(await assistant.run_followup(db, f, actor=user.email))


@router.post("/followups/{fid}/dismiss")
def dismiss(fid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    f = _followup(db, user, fid)
    if f.status not in {"proposed", "failed"}:
        raise HTTPException(409, f"This follow-up is already {f.status}.")
    f.status, f.decided_by, f.updated_at = "dismissed", user.email, datetime.now(UTC)
    db.commit()
    record(db, "support.followup", f"followup={f.id}; dismissed", actor=user.email, user_id=user.id)
    return assistant.followup_dict(f)


# ------------------------------------------------------------------ analytics
@router.get("/analytics")
def analytics(days: int = Query(30, ge=1, le=365), user: User = Depends(current_user),
              db: Session = Depends(get_db)):
    return assistant.analytics(db, user.id, days)
