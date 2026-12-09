"""CRM dashboard metrics and the customer 360 timeline. Every number is counted from stored records; a metric
without enough data is returned as null rather than estimated."""
from __future__ import annotations

from datetime import timedelta
from statistics import median

from sqlalchemy.orm import Session

from ..models import (CallAppointment, CallLead, CrmConversation, CrmDeal, CrmMessage, CrmTask, SupportCall,
                      SupportCustomer, SupportIssue, dumps, iso, loads)
from ..support.service import customer_dict
from . import recommend, sales, whatsapp
from .core import CrmError, aware, now
from .tasks import CLOSED, sla_state


def _first_response_minutes(db: Session, user_id: str, since) -> float | None:
    msgs = (db.query(CrmMessage).filter(CrmMessage.user_id == user_id, CrmMessage.created_at >= since,
                                        CrmMessage.direction.in_(["in", "out"]),
                                        CrmMessage.status.notin_(["draft", "discarded", "failed"]))
            .order_by(CrmMessage.conversation_id, CrmMessage.created_at).all())
    waits, pending, conv = [], None, None
    for m in msgs:
        if m.conversation_id != conv:
            conv, pending = m.conversation_id, None
        if m.direction == "in" and pending is None:
            pending = aware(m.created_at)
        elif m.direction == "out" and pending is not None:
            waits.append((aware(m.created_at) - pending).total_seconds() / 60)
            pending = None
    return round(median(waits), 1) if waits else None


def overview(db: Session, user_id: str) -> dict:
    t_now = now()
    day, week = t_now - timedelta(hours=24), t_now - timedelta(days=7)
    convs = db.query(CrmConversation).filter(CrmConversation.user_id == user_id).all()
    awaiting = 0
    for c in convs:
        if c.status == "closed":
            continue
        last = (db.query(CrmMessage.direction).filter(CrmMessage.conversation_id == c.id,
                                                      CrmMessage.direction.in_(["in", "out"]),
                                                      CrmMessage.status.notin_(["draft", "discarded"]))
                .order_by(CrmMessage.created_at.desc()).first())
        awaiting += bool(last and last[0] == "in")
    msgs_week = db.query(CrmMessage).filter(CrmMessage.user_id == user_id, CrmMessage.created_at >= week).all()
    ai_out = [m for m in msgs_week if m.direction == "out" and m.author == "ai"]
    auto = sum(1 for m in ai_out if loads(m.ai, {}).get("auto") and loads(m.ai, {}).get("kind") != "system")
    approved = sum(1 for m in ai_out if loads(m.ai, {}).get("approved_by"))
    edited = sum(1 for m in ai_out if loads(m.ai, {}).get("edited_by"))
    discarded = sum(1 for m in ai_out if m.status == "discarded")
    reviewed = approved + discarded
    leads = db.query(CallLead).filter(CallLead.user_id == user_id).all()
    issues = db.query(SupportIssue).filter(SupportIssue.user_id == user_id).all()
    open_issues = [i for i in issues if i.status not in CLOSED]
    states = [sla_state(i)["sla_state"] for i in open_issues]
    closed_with_sla = [i for i in issues if i.status in CLOSED and i.sla_due_at is not None]
    tasks_open = db.query(CrmTask).filter(CrmTask.user_id == user_id, CrmTask.status == "open").all()

    def count(rows, attr):
        out: dict[str, int] = {}
        for r in rows:
            out[getattr(r, attr)] = out.get(getattr(r, attr), 0) + 1
        return out

    return {
        "whatsapp": whatsapp.status(),
        "inbox": {"open": sum(1 for c in convs if c.status == "open"), "awaiting_reply": awaiting,
                  "unread": sum(c.unread for c in convs), "with_person": sum(1 for c in convs if c.mode == "human"),
                  "drafts": db.query(CrmMessage).filter(CrmMessage.user_id == user_id,
                                                        CrmMessage.status == "draft").count(),
                  "incoming_24h": sum(1 for m in msgs_week if m.direction == "in" and aware(m.created_at) >= day),
                  "median_first_response_minutes_7d": _first_response_minutes(db, user_id, week)},
        "ai": {"auto_sent_7d": auto, "drafts_approved_7d": approved, "drafts_edited_7d": edited,
               "drafts_discarded_7d": discarded,
               "approval_rate_7d": round(approved / reviewed, 2) if reviewed else None},
        "leads": {"total": len(leads), "new_24h": sum(1 for x in leads if aware(x.created_at) >= day),
                  "by_status": count(leads, "status"), "by_temperature": count(leads, "temperature"),
                  "by_source": count(leads, "source")},
        "pipeline": sales.forecast(db, user_id),
        "tickets": {"open": len(open_issues), "breached": states.count("breached"),
                    "at_risk": states.count("at_risk"),
                    "sla_met_rate": round(sum(1 for i in closed_with_sla if not i.sla_breached)
                                          / len(closed_with_sla), 2) if closed_with_sla else None},
        "tasks": {"open": len(tasks_open),
                  "overdue": sum(1 for t in tasks_open if t.due_at and aware(t.due_at) < t_now),
                  "due_24h": sum(1 for t in tasks_open if t.due_at and t_now <= aware(t.due_at) < t_now
                                 + timedelta(hours=24))},
        "recommendations": recommend.precision(db, user_id),
        "generated_at": iso(t_now),
    }


# ------------------------------------------------------------------ customers
def list_customers(db: Session, user_id: str, q: str = "", limit: int = 200) -> list[dict]:
    rows = (db.query(SupportCustomer).filter(SupportCustomer.user_id == user_id)
            .order_by(SupportCustomer.updated_at.desc()).limit(2000).all())
    needle = q.strip().lower()
    out = []
    for c in rows:
        if needle and needle not in f"{c.name} {c.email} {c.phone} {c.notes}".lower():
            continue
        out.append(customer_dict(c))
        if len(out) >= limit:
            break
    return out


def customer_360(db: Session, user_id: str, customer_id: str) -> dict:
    c = db.get(SupportCustomer, customer_id)
    if c is None or c.user_id != user_id:
        raise CrmError("Customer not found", 404)
    events: list[dict] = []
    convs = db.query(CrmConversation).filter(CrmConversation.customer_id == c.id).all()
    if convs:
        for m in (db.query(CrmMessage).filter(CrmMessage.conversation_id.in_([x.id for x in convs]),
                                              CrmMessage.status.notin_(["draft", "discarded"]))
                  .order_by(CrmMessage.created_at.desc()).limit(100)):
            out_title = "AI assistant reply" if m.author == "ai" else f"Reply by {m.author}"
            events.append({"at": iso(m.created_at), "type": "message", "direction": m.direction,
                           "title": {"in": "Customer (WhatsApp)", "out": out_title,
                                     "note": f"Note by {m.author}"}.get(m.direction, m.direction),
                           "detail": m.body[:300], "status": m.status, "ref": m.conversation_id})
    for call in db.query(SupportCall).filter(SupportCall.customer_id == c.id).limit(50):
        events.append({"at": iso(call.created_at), "type": "call", "title": f"Call ({call.purpose or call.mode})",
                       "detail": call.summary[:300] or call.status,
                       "status": call.status, "ref": call.id})
    issues = db.query(SupportIssue).filter(SupportIssue.customer_id == c.id).all()
    for i in issues:
        events.append({"at": iso(i.detected_at), "type": "ticket", "title": f"Ticket #{i.number}: {i.title}",
                       "detail": i.description[:300], "status": i.status, "ref": i.id})
    leads = db.query(CallLead).filter(CallLead.user_id == user_id, CallLead.customer_id == c.id).all()
    for lead in leads:
        events.append({"at": iso(lead.created_at), "type": "lead", "title": f"Lead from {lead.source}",
                       "detail": ", ".join(loads(lead.interests, [])) or lead.notes[:200], "status": lead.status,
                       "ref": lead.id})
    deals = db.query(CrmDeal).filter(CrmDeal.user_id == user_id, CrmDeal.customer_id == c.id).all()
    for d in deals:
        events.append({"at": iso(d.created_at), "type": "deal", "title": f"Deal: {d.title}",
                       "detail": f"{d.currency} {d.value:,.0f} · {d.stage}", "status": d.stage, "ref": d.id})
    tasks = db.query(CrmTask).filter(CrmTask.user_id == user_id, CrmTask.customer_id == c.id).all()
    for t in tasks:
        events.append({"at": iso(t.created_at), "type": "task", "title": f"Task: {t.title}",
                       "detail": f"due {iso(t.due_at)}" if t.due_at else "", "status": t.status, "ref": t.id})
    lead_ids = [x.id for x in leads]
    if lead_ids:
        for a in db.query(CallAppointment).filter(CallAppointment.lead_id.in_(lead_ids)):
            events.append({"at": iso(a.starts_at), "type": "appointment", "title": f"{a.kind.title()}: {a.item}",
                           "detail": a.notes[:200], "status": a.status, "ref": a.id})
    events.sort(key=lambda e: e["at"] or "", reverse=True)
    return {"customer": customer_dict(c), "timeline": events[:300],
            "leads": [sales.crm_lead_dict(x) for x in leads], "deals": [sales.deal_dict(d, c) for d in deals],
            "open_tickets": sum(1 for i in issues if i.status not in CLOSED),
            "lifetime_won": round(sum(d.value for d in deals if d.stage == "won"), 2),
            "conversations": [x.id for x in convs],
            "recommendations": recommend.list_for(db, user_id, c.id)}


def set_consent(db: Session, user_id: str, customer_id: str, whatsapp_optin: bool, source: str, actor: str) -> dict:
    """Record (or withdraw) WhatsApp opt-in. Templates outside the 24-hour window need it."""
    from ..services.audit import record

    c = db.get(SupportCustomer, customer_id)
    if c is None or c.user_id != user_id:
        raise CrmError("Customer not found", 404)
    channels = [x for x in loads(c.channels, []) if x != "whatsapp"]
    if whatsapp_optin:
        if not source.strip():
            raise CrmError("Say where the customer opted in (e.g. 'web form 12 Dec', 'replied YES on WhatsApp').")
        channels.append("whatsapp")
        c.consent_source, c.consent_at = source.strip()[:200], now()
    c.channels = dumps(channels)
    c.updated_at = now()
    db.commit()
    record(db, "crm.consent", f"customer={c.id}; whatsapp={'yes' if whatsapp_optin else 'no'}", actor=actor,
           user_id=user_id)
    return customer_dict(c)
