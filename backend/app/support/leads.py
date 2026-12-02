"""Leads, bookings, follow-ups, details and CRM sync for sales / booking / follow-up / reminder / survey calls.

service.py calls:
- sales_context()  -> what the agent may say on this call (catalog, lead so far, playbook, channels available)
- apply_turn()     -> after every utterance: merge lead fields, book / confirm / reschedule, send details
- finish()         -> when the call ends: score, status, automatic follow-up for warm leads, CRM webhook

Consent rules are the ones support calls use: follow-up and reminder PHONE calls go through schedule_call(), which
refuses customers without recorded voice consent, opted-out or DND numbers, and dialling re-checks the calling
window. Details are only sent after the caller said yes on the call.
"""
from __future__ import annotations

import hashlib
import hmac
import ipaddress
import json
import logging
import socket
from datetime import UTC, datetime, timedelta
from urllib.parse import urlparse

import httpx
from sqlalchemy.orm import Session

from ..models import (
    CallAppointment, CallCatalogItem, CallLead, SupportCall, SupportCustomer, SupportSettings, dumps, iso, loads,
)
from ..services import mailer
from . import playbooks, sales, telephony

log = logging.getLogger("copilot.support.leads")
TRANSPORT: httpx.AsyncBaseTransport | None = None  # tests inject a MockTransport for the CRM webhook


# ----------------------------------------------------------------- serialisers
def item_dict(i: CallCatalogItem) -> dict:
    return {"id": i.id, "name": i.name, "category": i.category, "location": i.location, "price_min": i.price_min,
            "price_max": i.price_max, "currency": i.currency, "price_note": i.price_note,
            "availability": i.availability, "units_left": i.units_left, "details": i.details, "link": i.link,
            "active": i.active, "updated_at": iso(i.updated_at), "price_text": sales.price_text(_row(i)),
            "availability_text": sales.availability_text(_row(i))}


def _row(i: CallCatalogItem) -> dict:
    return {"name": i.name, "category": i.category, "location": i.location, "price_min": i.price_min,
            "price_max": i.price_max, "currency": i.currency, "price_note": i.price_note,
            "availability": i.availability, "units_left": i.units_left, "details": i.details}


def lead_dict(lead: CallLead, appointments: list[CallAppointment] | None = None) -> dict:
    return {"id": lead.id, "customer_id": lead.customer_id, "call_id": lead.call_id, "name": lead.name,
            "phone": lead.phone, "email": lead.email, "industry": lead.industry,
            "requirements": loads(lead.requirements, {}), "interests": loads(lead.interests, []),
            "score": lead.score, "temperature": lead.temperature, "status": lead.status,
            "next_follow_up_at": iso(lead.next_follow_up_at), "notes": lead.notes, "details_sent": lead.details_sent,
            "crm_synced_at": iso(lead.crm_synced_at), "crm_error": lead.crm_error, "created_at": iso(lead.created_at),
            "updated_at": iso(lead.updated_at),
            "appointments": [appointment_dict(a) for a in appointments or []]}


def appointment_dict(a: CallAppointment) -> dict:
    return {"id": a.id, "lead_id": a.lead_id, "kind": a.kind, "item": a.item, "starts_at": iso(a.starts_at),
            "status": a.status, "notes": a.notes, "created_at": iso(a.created_at)}


# ----------------------------------------------------------------- context
def catalog(db: Session, user_id: str | None) -> list[dict]:
    rows = (db.query(CallCatalogItem).filter(CallCatalogItem.user_id == user_id, CallCatalogItem.active.is_(True))
            .order_by(CallCatalogItem.name).limit(200).all())
    return [_row(i) for i in rows]


def lead_for(db: Session, call: SupportCall, customer: SupportCustomer | None) -> CallLead | None:
    if call.lead_id:
        return db.get(CallLead, call.lead_id)
    if customer is not None:
        return (db.query(CallLead).filter(CallLead.user_id == call.user_id, CallLead.customer_id == customer.id)
                .order_by(CallLead.updated_at.desc()).first())
    return None


def _next_appointment(db: Session, lead: CallLead | None) -> CallAppointment | None:
    if lead is None:
        return None
    return (db.query(CallAppointment).filter(CallAppointment.lead_id == lead.id,
                                             CallAppointment.status.in_(("booked", "confirmed")))
            .order_by(CallAppointment.starts_at).first())


def sales_context(db: Session, call: SupportCall, customer: SupportCustomer | None, settings: SupportSettings,
                  knowledge: str = "") -> sales.SalesContext:
    lead = lead_for(db, call, customer)
    appt = _next_appointment(db, lead)
    email = (lead.email if lead else "") or (customer.email if customer else "")
    return sales.SalesContext(
        company=settings.company_name, playbook=playbooks.get(settings.industry), purpose=call.purpose,
        customer_name=(lead.name if lead else "") or (customer.name if customer else ""),
        items=catalog(db, call.user_id), knowledge=knowledge,
        requirements=dict(loads(lead.requirements, {})) if lead else {},
        interests=list(loads(lead.interests, [])) if lead else [],
        appointment={"kind": appt.kind, "item": appt.item, "starts_at": _aware(appt.starts_at)} if appt else None,
        has_human_line=bool(settings.human_transfer_number) and call.mode == "phone",
        tz_minutes=settings.utc_offset_minutes, has_email=bool(email),
        can_sms=telephony.sms_configured() and bool(customer and customer.phone), can_email=mailer.configured())


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


# ----------------------------------------------------------------- per-turn actions
def _ensure_lead(db: Session, call: SupportCall, customer: SupportCustomer | None, settings: SupportSettings) -> CallLead:
    lead = lead_for(db, call, customer)
    if lead is None:
        lead = CallLead(user_id=call.user_id, customer_id=customer.id if customer else None, call_id=call.id,
                        name=customer.name if customer else "", phone=customer.phone if customer else "",
                        email=customer.email if customer else "", industry=settings.industry or "general")
        db.add(lead)
        db.flush()
    call.lead_id = lead.id
    return lead


async def apply_turn(db: Session, call: SupportCall, customer: SupportCustomer | None, settings: SupportSettings,
                     meta: dict) -> CallLead | None:
    """Apply what the engine heard. Returns the lead (created on the first useful utterance)."""
    useful = any(k in meta for k in ("fields", "interests", "book", "send_details", "appointment", "rating",
                                     "comment", "status"))
    if not useful and not call.lead_id:
        return None
    lead = _ensure_lead(db, call, customer, settings)
    fields = dict(meta.get("fields") or {})
    if name := fields.pop("name", ""):
        lead.name = lead.name or name
        if customer is not None and not customer.name:
            customer.name = name
    if email := fields.pop("email", ""):
        lead.email = email
        if customer is not None and not customer.email:
            customer.email = email
    if fields:
        req = loads(lead.requirements, {})
        req.update(fields)
        lead.requirements = dumps(req)
    if meta.get("interests"):
        lead.interests = dumps(list(dict.fromkeys(loads(lead.interests, []) + meta["interests"]))[:20])
    if meta.get("status") == "not_interested":
        lead.status = "not_interested"
        lead.next_follow_up_at = None
    if b := meta.get("book"):
        starts = datetime.fromisoformat(b["starts_at"])
        for old in db.query(CallAppointment).filter(CallAppointment.lead_id == lead.id,
                                                    CallAppointment.status.in_(("booked", "confirmed"))):
            if call.purpose == "reminder":  # a reschedule replaces the old booking
                old.status = "cancelled"
        db.add(CallAppointment(user_id=call.user_id, lead_id=lead.id, customer_id=lead.customer_id, call_id=call.id,
                               kind=b.get("kind") or "appointment", item=b.get("item") or "", starts_at=starts))
        lead.status = "visit_booked"
        lead.next_follow_up_at = None
    if meta.get("appointment") == "confirmed" and (appt := _next_appointment(db, lead)):
        appt.status = "confirmed"
    if meta.get("rating") is not None or meta.get("comment"):
        note = f"Survey {datetime.now(UTC):%d %b}: " + (f"{meta['rating']}/5 " if meta.get("rating") else "") + \
            (meta.get("comment") or "")
        lead.notes = (lead.notes + "\n" + note).strip()[-4000:]
    if channel := meta.get("send_details"):
        await send_details(db, lead, customer, settings, channel)
    _rescore(lead, settings)
    lead.updated_at = datetime.now(UTC)
    return lead


def _rescore(lead: CallLead, settings: SupportSettings) -> None:
    pb = playbooks.get(lead.industry or settings.industry)
    booked = lead.status == "visit_booked"
    lead.score, lead.temperature = sales.score(pb, loads(lead.requirements, {}), loads(lead.interests, []), booked)
    if lead.status == "new" and lead.score >= 40:
        lead.status = "qualified"


def details_text(db: Session, lead: CallLead, settings: SupportSettings) -> str:
    items = [i for i in catalog(db, lead.user_id) if i["name"] in loads(lead.interests, [])] or \
        catalog(db, lead.user_id)[:3]
    lines = [f"{settings.company_name}: details you asked for"]
    lines += [sales.item_line(i) for i in items]
    appt = (db.query(CallAppointment).filter(CallAppointment.lead_id == lead.id,
                                             CallAppointment.status.in_(("booked", "confirmed")))
            .order_by(CallAppointment.starts_at).first())
    if appt:
        lines.append(f"Your {appt.kind}{' at ' + appt.item if appt.item else ''}: "
                     f"{sales.when_text(_aware(appt.starts_at), settings.utc_offset_minutes)}")
    return "\n".join(lines)


async def send_details(db: Session, lead: CallLead, customer: SupportCustomer | None, settings: SupportSettings,
                       channel: str) -> str:
    """Send the catalog details the caller agreed to receive. Returns what happened (also kept on the lead)."""
    body = details_text(db, lead, settings)
    sent = set(filter(None, lead.details_sent.split(",")))
    try:
        if channel == "sms" and customer is not None and customer.phone:
            await telephony.send_sms(customer.phone, body)
            sent.add("sms")
        elif channel == "email" and lead.email:
            mailer.send([lead.email], f"{settings.company_name}: the details you asked for", body)
            sent.add("email")
        else:
            lead.notes = (lead.notes + "\nCaller asked for details: send them manually (no SMS/email configured).")
            return "team"
    except Exception as exc:  # noqa: BLE001 - a failed send must not break the call
        log.warning("Sending details failed: %s", exc)
        lead.notes = (lead.notes + f"\nSending details by {channel} failed: {exc}")[-4000:]
        return "failed"
    lead.details_sent = ",".join(sorted(sent))
    return channel


# ----------------------------------------------------------------- end of call
async def finish(db: Session, call: SupportCall, customer: SupportCustomer | None, settings: SupportSettings,
                 schedule_call) -> None:
    """Score, follow-up and reminder calls, CRM sync. `schedule_call` is service.schedule_call (avoids a cycle)."""
    if not call.lead_id:
        return
    lead = db.get(CallLead, call.lead_id)
    if lead is None:
        return
    _rescore(lead, settings)
    now = datetime.now(UTC)
    opted_out = bool(customer and customer.opted_out_at)
    if (lead.status in {"new", "qualified"} and lead.temperature in {"warm", "hot"} and settings.follow_up_days > 0
            and not opted_out and customer is not None):
        lead.next_follow_up_at = now + timedelta(days=settings.follow_up_days)
        lead.status = "follow_up"
        _try_schedule(db, schedule_call, customer, call, lead, "follow_up", lead.next_follow_up_at)
    appt = _next_appointment(db, lead)
    if appt is not None and call.purpose != "reminder" and customer is not None and not opted_out:
        remind_at = _aware(appt.starts_at) - timedelta(days=1)
        if remind_at > now + timedelta(hours=2):
            _try_schedule(db, schedule_call, customer, call, lead, "reminder", remind_at)
    db.commit()
    await push_crm(db, settings, "lead.updated", lead)


def _try_schedule(db: Session, schedule_call, customer: SupportCustomer, call: SupportCall, lead: CallLead,
                  purpose: str, when: datetime) -> None:
    existing = (db.query(SupportCall).filter(SupportCall.lead_id == lead.id, SupportCall.purpose == purpose,
                                             SupportCall.status.in_(("scheduled", "waiting"))).first())
    if existing:
        return
    try:
        schedule_call(db, None, customer, mode=call.mode, when=when, actor="followup", purpose=purpose,
                      lead_id=lead.id)
    except Exception as exc:  # noqa: BLE001 - no consent / opted out / DND: note it, never force the call
        lead.notes = (lead.notes + f"\nNo {purpose.replace('_', ' ')} call scheduled: {exc}")[-4000:]


# ----------------------------------------------------------------- CRM webhook
def _public_https(url: str) -> bool:
    """SSRF guard: https only, and the host must not resolve to a private / loopback / link-local address."""
    p = urlparse(url)
    if p.scheme != "https" or not p.hostname:
        return False
    try:
        infos = socket.getaddrinfo(p.hostname, p.port or 443, proto=socket.IPPROTO_TCP)
    except OSError:
        return False
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            return False
    return True


def sign(secret: str, body: bytes) -> str:
    return "sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()


async def push_crm(db: Session, settings: SupportSettings, event: str, lead: CallLead) -> bool:
    if not settings.crm_webhook_url:
        return False
    appointments = db.query(CallAppointment).filter(CallAppointment.lead_id == lead.id).all()
    payload = {"event": event, "sent_at": iso(datetime.now(UTC)), "company": settings.company_name,
               "lead": lead_dict(lead, appointments)}
    body = json.dumps(payload, ensure_ascii=False).encode()
    secret = crm_secret(settings)
    headers = {"Content-Type": "application/json", "User-Agent": "Autopilot-CRM-Webhook/1.0",
               "X-Autopilot-Event": event}
    if secret:
        headers["X-Autopilot-Signature"] = sign(secret, body)
    if TRANSPORT is None and not _public_https(settings.crm_webhook_url):
        lead.crm_error = "CRM URL must be a public https:// address."
        db.commit()
        return False
    try:
        async with httpx.AsyncClient(timeout=8, transport=TRANSPORT, follow_redirects=False) as client:
            resp = await client.post(settings.crm_webhook_url, content=body, headers=headers)
        ok = resp.status_code < 300
        lead.crm_error = "" if ok else f"CRM answered HTTP {resp.status_code}"
        if ok:
            lead.crm_synced_at = datetime.now(UTC)
    except httpx.HTTPError as exc:
        ok, lead.crm_error = False, f"CRM unreachable ({type(exc).__name__})"
    db.commit()
    return ok


def crm_secret(settings: SupportSettings) -> str:
    from ..security.secrets import SecretsError, decrypt_map

    try:
        return decrypt_map(settings.crm_webhook_secret).get("secret", "") if settings.crm_webhook_secret else ""
    except SecretsError:
        return ""


# ----------------------------------------------------------------- funnel
def funnel(db: Session, user_id: str) -> dict:
    leads = db.query(CallLead).filter(CallLead.user_id == user_id).all()
    calls = db.query(SupportCall).filter(SupportCall.user_id == user_id, SupportCall.purpose != "support").count()
    booked = db.query(CallAppointment).filter(CallAppointment.user_id == user_id,
                                              CallAppointment.status.in_(("booked", "confirmed", "done"))).count()
    by_temp = {t: sum(1 for x in leads if x.temperature == t) for t in ("hot", "warm", "cold")}
    qualified = sum(1 for x in leads if x.score >= 40 or x.status in {"qualified", "visit_booked", "won"})
    return {"calls": calls, "leads": len(leads), "qualified": qualified, "booked": booked,
            "won": sum(1 for x in leads if x.status == "won"), "by_temperature": by_temp,
            "conversion": round(booked / len(leads) * 100) if leads else 0}
