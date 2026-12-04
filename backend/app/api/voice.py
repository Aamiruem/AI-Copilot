"""Twilio voice webhooks. Every request is verified with X-Twilio-Signature (full URL incl. query + params).

/answer         — the outbound call was answered: greet (AI disclosure first) and listen.
/gather         — Twilio's speech recognition result (or silence): reply, transfer or hang up.
/status         — provider call status (the only source of "connected", "completed", "busy", "no-answer"...).
/inbound        — a customer calls the workspace's number: screening rules decide AI / human / forward /
                  voicemail / reject (spam only for numbers a person blocked).
/whisper        — what a human agent hears before a transferred caller is connected (warm transfer).
/dial-done      — the transfer ended; if nobody answered, the caller can leave a voicemail instead of being dropped.
/hold           — the caller waits while a supervisor has paused the AI; resumes when they un-pause.
/recording      — recording status from Twilio (recordings start only after the caller has been told).
/voicemail-done — a voicemail was left.
"""
import logging
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import SupportCall, SupportCustomer, SupportIssue, SupportSettings, dumps, loads
from ..services.audit import record
from ..services.notifications import notify
from ..support import assistant, service, telephony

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


def _call(db: Session, request: Request, params: dict, child_leg: bool = False) -> SupportCall:
    """The call a webhook is about. The agent's leg of a transfer has its own CallSid and names the caller's call
    as ParentCallSid."""
    call = db.get(SupportCall, request.query_params.get("call_id", ""))
    sids = {params.get("CallSid", "")} | ({params.get("ParentCallSid", "")} if child_leg else set())
    if call is None or (call.provider_sid and params.get("CallSid") and call.provider_sid not in sids):
        raise HTTPException(404, "Unknown call")
    return call


def voice_opts(cfg) -> dict:
    return {"gender": cfg.voice_gender, "rate": cfg.speaking_rate}


def _state(call: SupportCall) -> dict:
    return loads(call.state, {}) or {}


def _act(call: SupportCall, state: dict, text: str) -> None:
    state.setdefault("actions", []).append(text)
    call.state = dumps(state)


async def _maybe_record(db: Session, call: SupportCall, cfg) -> None:
    """Start recording on the first turn: the caller has already heard the notice and could have said no."""
    state = _state(call)
    if (not cfg.recording_enabled or state.get("no_record") or call.recording_sid or call.mode != "phone"
            or not call.provider_sid or call.recording_status in {"error", "stopped", "deleted"}):
        return
    try:
        call.recording_sid = await telephony.start_recording(call.provider_sid, call.id)
        call.recording_status = "in-progress"
    except telephony.TelephonyError as exc:
        call.recording_status = "error"
        log.warning("Could not start recording for %s: %s", call.id, exc)
    db.commit()


def transfer_numbers(db: Session, call: SupportCall, settings: SupportSettings, cfg) -> list[str]:
    state = _state(call)
    return assistant.route(db, call.user_id, department=state.get("department", ""),
                           language=state.get("language", call.language),
                           fallback=settings.human_transfer_number or cfg.forward_number)


@router.post("/answer")
async def answer(request: Request, db: Session = Depends(get_db)):
    params = await _verified(request)
    call = _call(db, request, params)
    call.provider_sid = call.provider_sid or params.get("CallSid", "")
    customer = db.get(SupportCustomer, call.customer_id) if call.customer_id else None
    issue = db.get(SupportIssue, call.issue_id) if call.issue_id else None
    settings = service.get_settings(db, call.user_id)
    cfg = assistant.get_config(db, call.user_id)
    greeting = service.call_opening(db, call, customer, issue, settings)
    call.status, call.answered_at = "in_conversation", call.answered_at or datetime.now(UTC)
    call.state = dumps({"stage": "greeting", "language": call.language, "last_say": greeting})
    service._append(call, "agent", greeting)
    db.commit()
    service._publish(call.user_id, "support_call", service.call_dict(call, customer))
    return _xml(telephony.twiml_gather(call.id, greeting, call.language, voice_opts(cfg)))


@router.post("/gather")
async def gather(request: Request, db: Session = Depends(get_db)):
    params = await _verified(request)
    call = _call(db, request, params)
    cfg = assistant.get_config(db, call.user_id)
    opts = voice_opts(cfg)
    if call.status in {"completed", "failed", "cancelled"}:
        return _xml(telephony.twiml_hangup("Goodbye.", call.language, opts))
    state = _state(call)
    if state.get("paused"):  # a supervisor paused the AI: keep what was said, keep the caller waiting
        if params.get("SpeechResult"):
            service._append(call, "customer", params["SpeechResult"])
            db.commit()
        return _xml(telephony.twiml_hold(call.id, "", call.language, opts))
    await _maybe_record(db, call, cfg)
    turn = await service.handle_turn(db, call, params.get("SpeechResult", ""))
    lang = turn.language or call.language
    if turn.transfer:
        settings = service.get_settings(db, call.user_id)
        numbers = transfer_numbers(db, call, settings, cfg)
        return _xml(telephony.twiml_transfer(turn.say, lang, numbers, call.id, opts))
    if turn.end:
        return _xml(telephony.twiml_hangup(turn.say, lang, opts))
    return _xml(telephony.twiml_gather(call.id, turn.say, lang, opts))


@router.post("/status")
async def status(request: Request, db: Session = Depends(get_db)):
    params = await _verified(request)
    call = _call(db, request, params)
    service.apply_provider_status(db, call, params.get("CallStatus", ""), params.get("CallDuration", ""))
    if params.get("CallStatus") == "completed" and not call.summary:
        await service.finish_call(db, call, call.outcome or "ended")
    return {"ok": True}


def _finish_without_ai(db: Session, call: SupportCall, outcome: str, summary: str) -> None:
    call.outcome, call.summary = outcome, summary
    if outcome == "rejected":
        call.status, call.ended_at = "completed", datetime.now(UTC)
    db.commit()


@router.post("/inbound")
async def inbound(request: Request, db: Session = Depends(get_db)):
    """A customer calls the support number. Inbound calls need no outbound-call consent."""
    params = {k: str(v) for k, v in (await request.form()).items()}
    if not telephony.verify(request.url.path, params, request.headers.get("X-Twilio-Signature", "")):
        raise HTTPException(403, "Invalid signature")
    settings = db.query(SupportSettings).filter(SupportSettings.inbound_number == params.get("To", "")).first()
    if settings is None:
        return _xml(telephony.twiml_hangup("Sorry, this number is not in service.", "en"))
    cfg = assistant.get_config(db, settings.user_id)
    opts = voice_opts(cfg)
    phone = params.get("From", "")
    try:  # withheld / non-numeric caller IDs ("anonymous") are answered as unknown callers
        norm = service.normalize_phone(phone) if phone else ""
    except service.SupportError:
        norm = ""
    before = (db.query(SupportCustomer).filter(SupportCustomer.user_id == settings.user_id,
                                               SupportCustomer.phone == norm).first() if norm else None)
    # a caller is "known" only if the business has real details for them, not just a number from an earlier call
    known = before if before is not None and (before.name or before.email or before.external_id) else None
    customer = service.upsert_customer(db, settings.user_id, {"phone": norm}) if norm else None
    issue = None
    if customer is not None:
        issue = (db.query(SupportIssue).filter(SupportIssue.customer_id == customer.id,
                                               SupportIssue.status.in_(service.OPEN_STATUSES))
                 .order_by(SupportIssue.detected_at.desc()).first())
    cls = assistant.classify(cfg, norm or phone, known, issue is not None)
    now = datetime.now(UTC)
    # what happens to this call: AI off -> people; outside hours -> the after-hours rule; else the category rule
    if not cfg.enabled:
        action, why = ("human" if assistant.route(db, settings.user_id, fallback=settings.human_transfer_number
                                                  or cfg.forward_number) else "voicemail"), "AI assistant is off"
    elif not assistant.within_hours(cfg, now, settings.utc_offset_minutes):
        action, why = {"ai": "ai", "voicemail": "voicemail", "forward": "forward"}.get(cfg.after_hours, "ai"), \
            "outside working hours"
    else:
        action, why = assistant.action_for(cfg, cls["category"]), f"rule for {cls['category'].replace('_', ' ')}"
    lang = customer.language if customer else "en"
    call = SupportCall(user_id=settings.user_id, customer_id=customer.id if customer else None,
                       issue_id=issue.id if issue else None, direction="inbound", mode="phone", provider="twilio",
                       provider_sid=params.get("CallSid", ""), status="in_conversation", language=lang,
                       started_at=now, answered_at=now, category=cls["category"], urgency=cls["urgency"],
                       intent=cls["intent"], routing=action,
                       # a caller with an open case gets support; everyone else the line's configured purpose
                       purpose="support" if issue is not None else (settings.inbound_purpose or "support"))
    db.add(call)
    db.commit()
    state = {"stage": "discuss", "language": lang, "department": cls["department"], "screening": why}
    company, name = settings.company_name, cfg.assistant_name
    numbers: list[str] = []
    if action == "forward":
        numbers = [n for n in [cfg.forward_number or settings.human_transfer_number] if n]
    elif action == "human":
        numbers = assistant.route(db, settings.user_id, cls["department"], lang,
                                  settings.human_transfer_number or cfg.forward_number)
    if action in {"forward", "human"} and not numbers:
        action = "ai" if cfg.enabled else "voicemail"  # nobody to send it to: never drop the caller
        call.routing = action
    record(db, "support.inbound_screened", f"call={call.id}; category={cls['category']}; action={action}; {why}",
           actor="assistant", user_id=settings.user_id)

    if action == "reject":
        _finish_without_ai(db, call, "rejected", f"Rejected by your screening rule ({why}).")
        service._publish(call.user_id, "support_call", service.call_dict(call, customer))
        return _xml(telephony.twiml_reject())
    if action == "voicemail":
        say = (f"Thank you for calling {company}. I'm {name}, an automated assistant. Nobody can take your call "
               "right now. Please leave your name, number and message after the beep, and we'll get back to you.")
        call.voicemail, call.outcome = True, "voicemail"
        state["stage"] = "voicemail"
        call.state = dumps(state)
        service._append(call, "agent", say)
        db.commit()
        service._publish(call.user_id, "support_call", service.call_dict(call, customer))
        return _xml(telephony.twiml_voicemail(call.id, say, lang, opts))
    if action in {"forward", "human"}:
        say = f"Thank you for calling {company}. This is {name}, an automated assistant. Connecting you now."
        call.status, call.outcome = "transferred", "forwarded" if action == "forward" else "human"
        state["stage"] = "transferred"
        call.state = dumps(state)
        service._append(call, "agent", say)
        db.commit()
        service._publish(call.user_id, "support_call", service.call_dict(call, customer))
        return _xml(telephony.twiml_transfer(say, lang, numbers, call.id, opts))

    greeting = service.call_opening(db, call, customer, issue, settings, "inbound")
    state["last_say"] = greeting
    call.state = dumps(state)
    service._append(call, "agent", greeting)
    db.commit()
    if issue is not None:
        service.log_event(db, issue, "inbound_call", "voice", "The customer called the support line.")
    if cls["urgency"] == "high" or cls["category"] == "important":
        notify(db, call.user_id, "support.important_call", "Important caller on the line",
               f"{customer.name or service.mask_phone(customer.phone) if customer else 'Caller'} — "
               f"{cls['intent'] or cls['category']}", link="support-calls")
    service._publish(call.user_id, "support_call", service.call_dict(call, customer))
    return _xml(telephony.twiml_gather(call.id, greeting, call.language, opts))


@router.post("/whisper")
async def whisper(request: Request, db: Session = Depends(get_db)):
    """Heard only by the agent who picks up, before the caller is connected: who it is and why they called."""
    params = await _verified(request)
    call = _call(db, request, params, child_leg=True)
    customer = db.get(SupportCustomer, call.customer_id) if call.customer_id else None
    said = [t["text"] for t in loads(call.transcript, []) if t.get("role") == "customer"]
    who = customer.name if customer and customer.name else "an unknown caller"
    parts = [f"Transferred call from {who}."]
    if call.intent:
        parts.append(f"Reason: {call.intent}.")
    if said:
        parts.append(f"They said: {said[-1][:200]}")
    if call.sentiment == "negative":
        parts.append("The caller sounds upset.")
    parts.append("Connecting now.")
    state = _state(call)
    _act(call, state, "A human agent answered the transfer (context whispered to them).")
    db.commit()
    return _xml(telephony.twiml_say(" ".join(parts), "en"))


@router.post("/dial-done")
async def dial_done(request: Request, db: Session = Depends(get_db)):
    params = await _verified(request)
    call = _call(db, request, params)
    cfg = assistant.get_config(db, call.user_id)
    lang = call.language
    if params.get("DialCallStatus") == "completed":
        return _xml(f"{telephony.HEAD}<Hangup/></Response>")  # the agent and caller talked; the call is over
    state = _state(call)
    _act(call, state, f"Nobody answered the transfer ({params.get('DialCallStatus', 'no answer')}); offered "
                      "voicemail.")
    call.voicemail, call.outcome = True, "voicemail"
    db.commit()
    say = ("Sorry, nobody from our team could take your call right now. Please leave your message after the beep, "
           "and we'll call you back.")
    service._append(call, "agent", say)
    db.commit()
    return _xml(telephony.twiml_voicemail(call.id, say, lang, voice_opts(cfg)))


@router.post("/hold")
async def hold(request: Request, db: Session = Depends(get_db)):
    params = await _verified(request)
    call = _call(db, request, params)
    cfg = assistant.get_config(db, call.user_id)
    opts = voice_opts(cfg)
    if call.status in {"completed", "failed", "cancelled"}:
        return _xml(telephony.twiml_hangup("Goodbye.", call.language, opts))
    if _state(call).get("paused"):
        return _xml(telephony.twiml_hold(call.id, "", call.language, opts))
    say = ("धन्यवाद, इंतज़ार के लिए। मैं वापस आ गई हूँ — बताइए, मैं क्या मदद करूँ?" if call.language == "hi"
           else "Thank you for waiting. I'm back — how can I help?")
    service._append(call, "agent", say)
    db.commit()
    return _xml(telephony.twiml_gather(call.id, say, call.language, opts))


@router.post("/recording")
async def recording(request: Request, db: Session = Depends(get_db)):
    params = await _verified(request)
    call = _call(db, request, params)
    sid, status_ = params.get("RecordingSid", ""), params.get("RecordingStatus", "")
    if sid and (not call.recording_sid or call.recording_sid == sid or call.voicemail):
        call.recording_sid = sid
    call.recording_status = status_ or call.recording_status
    if params.get("RecordingDuration", "").isdigit():
        call.recording_seconds = int(params["RecordingDuration"])
    call.recording_url = params.get("RecordingUrl", "")[:400]
    db.commit()
    if status_ == "completed" and _state(call).get("no_record") and not call.voicemail and call.recording_sid:
        # the caller said "don't record": delete what was captured before they said it
        try:
            await telephony.delete_recording(call.recording_sid)
            call.recording_sid, call.recording_url, call.recording_status = "", "", "deleted"
            record(db, "support.recording_deleted", f"call={call.id}; reason=caller opt-out", actor="assistant",
                   user_id=call.user_id)
        except telephony.TelephonyError as exc:
            notify(db, call.user_id, "support.recording_delete_failed", "Delete a call recording by hand",
                   f"The caller asked not to be recorded, but deleting it failed: {exc}", link="assistant-history")
        db.commit()
    return {"ok": True}


@router.post("/voicemail-done")
async def voicemail_done(request: Request, db: Session = Depends(get_db)):
    params = await _verified(request)
    call = _call(db, request, params)
    customer = db.get(SupportCustomer, call.customer_id) if call.customer_id else None
    call.voicemail, call.outcome = True, call.outcome or "voicemail"
    if params.get("RecordingSid"):
        call.recording_sid = params["RecordingSid"]
        call.recording_status = "completed"
        if params.get("RecordingDuration", "").isdigit():
            call.recording_seconds = int(params["RecordingDuration"])
    state = _state(call)
    _act(call, state, "Took a voicemail.")
    db.commit()
    who = customer.name or service.mask_phone(customer.phone) if customer else "unknown caller"
    notify(db, call.user_id, "support.voicemail", f"New voicemail from {who}",
           f"{call.recording_seconds or 0}s message. Open the call history to listen.", link="assistant-history")
    service._publish(call.user_id, "support_call", service.call_dict(call, customer))
    return _xml(telephony.twiml_hangup("Thank you. Your message has been recorded. Goodbye.", call.language,
                                       voice_opts(assistant.get_config(db, call.user_id))))
