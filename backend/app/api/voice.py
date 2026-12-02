"""Twilio voice webhooks. Every request is verified with X-Twilio-Signature (full URL incl. query + params).

/answer  — the outbound call was answered: greet (AI disclosure first) and listen.
/gather  — Twilio's speech recognition result (or silence): reply, transfer or hang up.
/status  — provider call status (the only source of "connected", "completed", "busy", "no-answer"...).
/inbound — a customer calls the workspace's number.
"""
import logging
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import SupportCall, SupportCustomer, SupportIssue, SupportSettings, dumps
from ..support import service, telephony

router = APIRouter(prefix="/api/voice/twilio", tags=["voice"])
log = logging.getLogger("copilot.voice")


def _xml(body: str) -> Response:
    return Response(content=body, media_type="application/xml")


async def _verified(request: Request) -> dict[str, str]:
    params = {k: str(v) for k, v in (await request.form()).items()}
    path = request.url.path + (f"?{request.url.query}" if request.url.query else "")
    if not telephony.verify(path, params, request.headers.get("X-Twilio-Signature", "")):
        raise HTTPException(403, "Invalid signature")
    return params


def _call(db: Session, request: Request, params: dict) -> SupportCall:
    call = db.get(SupportCall, request.query_params.get("call_id", ""))
    if call is None or (call.provider_sid and params.get("CallSid") and call.provider_sid != params["CallSid"]):
        raise HTTPException(404, "Unknown call")
    return call


@router.post("/answer")
async def answer(request: Request, db: Session = Depends(get_db)):
    params = await _verified(request)
    call = _call(db, request, params)
    call.provider_sid = call.provider_sid or params.get("CallSid", "")
    customer = db.get(SupportCustomer, call.customer_id) if call.customer_id else None
    issue = db.get(SupportIssue, call.issue_id) if call.issue_id else None
    settings = service.get_settings(db, call.user_id)
    greeting = service.call_opening(db, call, customer, issue, settings)
    call.status, call.answered_at = "in_conversation", call.answered_at or datetime.now(UTC)
    call.state = dumps({"stage": "greeting", "language": call.language, "last_say": greeting})
    service._append(call, "agent", greeting)
    db.commit()
    service._publish(call.user_id, "support_call", service.call_dict(call, customer))
    return _xml(telephony.twiml_gather(call.id, greeting, call.language))


@router.post("/gather")
async def gather(request: Request, db: Session = Depends(get_db)):
    params = await _verified(request)
    call = _call(db, request, params)
    if call.status in {"completed", "failed", "cancelled"}:
        return _xml(telephony.twiml_hangup("Goodbye.", call.language))
    turn = await service.handle_turn(db, call, params.get("SpeechResult", ""))
    lang = turn.language or call.language
    if turn.transfer:
        settings = service.get_settings(db, call.user_id)
        return _xml(telephony.twiml_transfer(turn.say, lang, settings.human_transfer_number))
    if turn.end:
        return _xml(telephony.twiml_hangup(turn.say, lang))
    return _xml(telephony.twiml_gather(call.id, turn.say, lang))


@router.post("/status")
async def status(request: Request, db: Session = Depends(get_db)):
    params = await _verified(request)
    call = _call(db, request, params)
    service.apply_provider_status(db, call, params.get("CallStatus", ""), params.get("CallDuration", ""))
    if params.get("CallStatus") == "completed" and not call.summary:
        await service.finish_call(db, call, call.outcome or "ended")
    return {"ok": True}


@router.post("/inbound")
async def inbound(request: Request, db: Session = Depends(get_db)):
    """A customer calls the support number. Inbound calls need no outbound-call consent."""
    params = {k: str(v) for k, v in (await request.form()).items()}
    if not telephony.verify(request.url.path, params, request.headers.get("X-Twilio-Signature", "")):
        raise HTTPException(403, "Invalid signature")
    settings = db.query(SupportSettings).filter(SupportSettings.inbound_number == params.get("To", "")).first()
    if settings is None:
        return _xml(telephony.twiml_hangup("Sorry, this number is not in service.", "en"))
    customer = service.upsert_customer(db, settings.user_id, {"phone": params.get("From", "")}) \
        if params.get("From") else None
    issue = None
    if customer is not None:
        issue = (db.query(SupportIssue).filter(SupportIssue.customer_id == customer.id,
                                               SupportIssue.status.in_(service.OPEN_STATUSES))
                 .order_by(SupportIssue.detected_at.desc()).first())
    call = SupportCall(user_id=settings.user_id, customer_id=customer.id if customer else None,
                       issue_id=issue.id if issue else None, direction="inbound", mode="phone", provider="twilio",
                       provider_sid=params.get("CallSid", ""), status="in_conversation",
                       language=customer.language if customer else "en", started_at=datetime.now(UTC),
                       answered_at=datetime.now(UTC),
                       # a caller with an open case gets support; everyone else the line's configured purpose
                       purpose="support" if issue is not None else (settings.inbound_purpose or "support"))
    db.add(call)
    db.commit()
    greeting = service.call_opening(db, call, customer, issue, settings, "inbound")
    call.state = dumps({"stage": "discuss", "language": call.language, "last_say": greeting})
    service._append(call, "agent", greeting)
    db.commit()
    if issue is not None:
        service.log_event(db, issue, "inbound_call", "voice", "The customer called the support line.")
    service._publish(call.user_id, "support_call", service.call_dict(call, customer))
    return _xml(telephony.twiml_gather(call.id, greeting, call.language))

