"""The CRM customer profile (company, location, category, tags, owner, lifecycle), the side panel shown next to a
WhatsApp chat (lead score with its reasons, collected requirements, the next question, open tickets, deals, next
task, upcoming appointment, call eligibility) and calling a customer from the CRM, which reuses the voice agent's
consent, DND, calling-window and daily-limit checks and its dialer."""
from __future__ import annotations

import re
from datetime import datetime

from sqlalchemy.orm import Session

from ..models import (CallAppointment, CallLead, CrmDeal, CrmTask, SupportCall, SupportCustomer, SupportIssue, dumps,
                      iso, loads)
from ..support import playbooks, telephony
from ..support.service import (SupportError, call_dict, call_eligibility, customer_dict, get_settings as support_settings,
                               next_window_start, schedule_call)
from . import understanding
from .core import CrmError, aware, now
from .tasks import CLOSED, sla_state

LIFECYCLES = {"lead", "prospect", "customer", "inactive"}
CALL_PURPOSES = {"sales", "follow_up", "booking", "reminder", "support", "survey"}


def crm_customer_dict(c: SupportCustomer, full_phone: bool = False) -> dict:
    return {**customer_dict(c, full_phone), "company": c.company, "location": c.location, "category": c.category,
            "tags": loads(c.tags, []), "owner": c.owner, "lifecycle": c.lifecycle}


def get_customer(db: Session, user_id: str, customer_id: str) -> SupportCustomer:
    c = db.get(SupportCustomer, customer_id)
    if c is None or c.user_id != user_id:
        raise CrmError("Customer not found", 404)
    return c


def update_customer(db: Session, c: SupportCustomer, data: dict) -> dict:
    """Edit profile fields. Phone and consent are not edited here: consent has its own audited endpoint."""
    for k, n in (("name", 160), ("company", 160), ("location", 160), ("category", 60), ("owner", 160),
                 ("notes", 4000)):
        if data.get(k) is not None:
            setattr(c, k, str(data[k]).strip()[:n])
    if data.get("email") is not None:
        email = str(data["email"]).strip().lower()
        if email and not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
            raise CrmError("That email address does not look valid.")
        c.email = email[:320]
    if data.get("language") is not None:
        c.language = str(data["language"])[:10]
    if data.get("lifecycle") is not None:
        if data["lifecycle"] not in LIFECYCLES:
            raise CrmError("Lifecycle must be lead, prospect, customer or inactive.")
        c.lifecycle = data["lifecycle"]
    if data.get("tags") is not None:
        tags: list[str] = []
        for t in data["tags"]:
            t = str(t).strip()[:40]
            if t and t.lower() not in {x.lower() for x in tags}:
                tags.append(t)
        c.tags = dumps(tags[:30])
    c.updated_at = now()
    db.commit()
    return crm_customer_dict(c)


def matches_filters(c: SupportCustomer, q: str = "", lifecycle: str = "", tag: str = "", owner: str = "") -> bool:
    if lifecycle and c.lifecycle != lifecycle:
        return False
    if owner and c.owner.lower() != owner.lower():
        return False
    tags = [t.lower() for t in loads(c.tags, [])]
    if tag and tag.lower() not in tags:
        return False
    if q:
        hay = f"{c.name} {c.email} {c.phone} {c.notes} {c.company} {c.location} {c.category} {' '.join(tags)}"
        return q.lower() in hay.lower()
    return True


# ------------------------------------------------------------------ the panel beside a chat
def lead_view(lead: CallLead) -> dict:
    req = loads(lead.requirements, {})
    nxt = understanding.next_question(req)
    fields = [{"field": f, "label": understanding.LABELS[f],
               "value": (req[f]["text"] if isinstance(req.get(f), dict) else req.get(f)) or ""}
              for f in understanding.FIELDS if f != "company"]
    return {"id": lead.id, "status": lead.status, "score": lead.score, "temperature": lead.temperature,
            "score_reasons": req.get("_score_reasons", []), "requirements": fields,
            "missing": [f["label"] for f in fields if not f["value"] and f["field"] in understanding.ASK_ORDER],
            "next_question": nxt[1] if nxt else "", "interests": loads(lead.interests, []), "owner": lead.owner,
            "source": lead.source, "created_at": iso(lead.created_at)}


def panel(db: Session, user_id: str, customer: SupportCustomer) -> dict:
    t_now = now()
    leads = (db.query(CallLead).filter(CallLead.user_id == user_id, CallLead.customer_id == customer.id)
             .order_by(CallLead.created_at.desc()).all())
    open_lead = next((x for x in leads if x.status not in {"won", "lost", "not_interested"}), None)
    tickets = (db.query(SupportIssue).filter(SupportIssue.user_id == user_id, SupportIssue.customer_id == customer.id,
                                             SupportIssue.status.notin_(CLOSED)).all())
    deals = db.query(CrmDeal).filter(CrmDeal.user_id == user_id, CrmDeal.customer_id == customer.id).all()
    task = (db.query(CrmTask).filter(CrmTask.user_id == user_id, CrmTask.customer_id == customer.id,
                                     CrmTask.status == "open")
            .order_by(CrmTask.due_at.is_(None), CrmTask.due_at).first())
    lead_ids = [x.id for x in leads]
    appt = None
    q = db.query(CallAppointment).filter(CallAppointment.user_id == user_id,
                                         CallAppointment.status.in_(["booked", "confirmed"]),
                                         CallAppointment.starts_at >= t_now)
    q = q.filter((CallAppointment.customer_id == customer.id) | (CallAppointment.lead_id.in_(lead_ids))) \
        if lead_ids else q.filter(CallAppointment.customer_id == customer.id)
    appt = q.order_by(CallAppointment.starts_at).first()
    from . import sales

    return {"customer": crm_customer_dict(customer),
            "lead": lead_view(open_lead) if open_lead else None,
            "tickets": [{"id": i.id, "number": i.number, "title": i.title, "priority": i.priority,
                         "status": i.status, **sla_state(i)} for i in tickets],
            "deals": [sales.deal_dict(d, customer) for d in deals if d.stage not in {"won", "lost"}],
            "won_value": round(sum(d.value for d in deals if d.stage == "won"), 2),
            "next_task": ({"id": task.id, "title": task.title, "due_at": iso(task.due_at),
                           "overdue": bool(task.due_at and aware(task.due_at) < t_now)} if task else None),
            "next_appointment": ({"id": appt.id, "kind": appt.kind, "item": appt.item,
                                  "starts_at": iso(appt.starts_at), "status": appt.status} if appt else None),
            "call": call_check(db, user_id, customer)}


# ------------------------------------------------------------------ calling a customer
def call_check(db: Session, user_id: str, customer: SupportCustomer) -> dict:
    s = support_settings(db, user_id)
    ok, reasons = call_eligibility(db, customer, s)
    only_window = len(reasons) == 1 and reasons[0].startswith("Outside the calling window")
    return {"allowed": ok, "reasons": reasons, "can_schedule": ok or only_window,
            "next_window": iso(next_window_start(s)) if only_window else None,
            "telephony": telephony.status_detail()["configured"],
            "telephony_missing": telephony.status_detail()["missing"]}


def call_customer(db: Session, user_id: str, customer: SupportCustomer, purpose: str, when: datetime | None,
                  confirm: bool, actor: str) -> dict:
    """Queue an AI phone call. Refused with every reason if it is not allowed; never reported as placed until the
    dialer actually places it (status 'waiting' / 'scheduled' until then)."""
    if purpose not in CALL_PURPOSES or purpose not in playbooks.PURPOSES:
        raise CrmError("Unknown call purpose.")
    check = call_check(db, user_id, customer)
    if when is None and not check["allowed"]:
        if check["can_schedule"]:
            raise CrmError(f"{check['reasons'][0]} Schedule it for {check['next_window']} instead.", 409)
        raise CrmError("This call is not allowed: " + " ".join(check["reasons"]), 409)
    if when is not None and not check["can_schedule"]:
        blocking = [r for r in check["reasons"] if not r.startswith("Outside the calling window")]
        raise CrmError("This call is not allowed: " + " ".join(blocking), 409)
    if when is not None and aware(when) < now():
        raise CrmError("Pick a time in the future.")
    if not confirm:
        return {"confirm_required": True,
                "summary": f"The AI voice agent will call {customer.name or 'this customer'} "
                           f"({purpose.replace('_', ' ')}) {'at ' + iso(aware(when)) if when else 'now'}. "
                           "It introduces itself as an AI assistant and the customer can ask to stop calls."}
    lead = (db.query(CallLead).filter(CallLead.user_id == user_id, CallLead.customer_id == customer.id,
                                      CallLead.status.notin_(["won", "lost", "not_interested"]))
            .order_by(CallLead.created_at.desc()).first())
    try:
        call = schedule_call(db, None, customer, mode="phone", when=aware(when) if when else None, actor=actor,
                             purpose=purpose, lead_id=lead.id if lead else None)
    except SupportError as exc:
        raise CrmError(str(exc), 409) from exc
    from ..services.audit import record

    record(db, "crm.call", f"customer={customer.id}; purpose={purpose}; call={call.id}", actor=actor,
           user_id=user_id)
    return {"queued": True, "call": call_dict(call, customer),
            "note": "Queued. The dialer re-checks consent, DND and the calling window just before it dials."}


def recent_calls(db: Session, user_id: str, customer_id: str, limit: int = 20) -> list[dict]:
    rows = (db.query(SupportCall).filter(SupportCall.user_id == user_id, SupportCall.customer_id == customer_id)
            .order_by(SupportCall.created_at.desc()).limit(limit).all())
    return [call_dict(c) for c in rows]
