"""Appointments (meetings, site visits, demos) on the voice agent's CallAppointment table, so bookings made on a
call and in the CRM are one list. Booking one marks the lead as visit_booked and creates a meeting task with a
reminder; nothing is sent to the customer automatically."""
from __future__ import annotations

from datetime import timedelta

from sqlalchemy.orm import Session

from ..models import CallAppointment, CallLead, SupportCustomer, iso
from .core import CrmError, aware, now

STATUSES = {"booked", "confirmed", "cancelled", "done", "no_show"}


def appointment_dict(a: CallAppointment, customer: SupportCustomer | None = None) -> dict:
    return {"id": a.id, "lead_id": a.lead_id, "customer_id": a.customer_id, "kind": a.kind, "item": a.item,
            "starts_at": iso(a.starts_at), "status": a.status, "notes": a.notes,
            "customer": {"id": customer.id, "name": customer.name} if customer else None,
            "past": bool(aware(a.starts_at) < now()), "created_at": iso(a.created_at)}


def get_appointment(db: Session, user_id: str, appointment_id: str) -> CallAppointment:
    a = db.get(CallAppointment, appointment_id)
    if a is None or a.user_id != user_id:
        raise CrmError("Appointment not found", 404)
    return a


def list_appointments(db: Session, user_id: str, scope: str = "upcoming", limit: int = 300) -> list[dict]:
    q = db.query(CallAppointment).filter(CallAppointment.user_id == user_id)
    t_now = now()
    if scope == "upcoming":
        q = q.filter(CallAppointment.starts_at >= t_now - timedelta(hours=2),
                     CallAppointment.status.in_(["booked", "confirmed"])).order_by(CallAppointment.starts_at)
    elif scope == "past":
        q = q.filter(CallAppointment.starts_at < t_now).order_by(CallAppointment.starts_at.desc())
    else:
        q = q.order_by(CallAppointment.starts_at.desc())
    rows = q.limit(limit).all()
    ids = {a.customer_id for a in rows if a.customer_id}
    lead_ids = {a.lead_id for a in rows if a.lead_id and not a.customer_id}
    leads = {x.id: x for x in db.query(CallLead).filter(CallLead.id.in_(lead_ids))} if lead_ids else {}
    ids |= {x.customer_id for x in leads.values() if x.customer_id}
    customers = {c.id: c for c in db.query(SupportCustomer).filter(SupportCustomer.id.in_(ids))} if ids else {}

    def cust(a):
        cid = a.customer_id or (leads[a.lead_id].customer_id if a.lead_id in leads else None)
        return customers.get(cid)

    return [appointment_dict(a, cust(a)) for a in rows]


def create_appointment(db: Session, user_id: str, data: dict, actor: str) -> dict:
    starts = aware(data.get("starts_at"))
    if starts is None:
        raise CrmError("Pick a date and time.")
    if starts < now() - timedelta(minutes=5):
        raise CrmError("That time is in the past.")
    customer = lead = None
    if data.get("lead_id"):
        lead = db.get(CallLead, data["lead_id"])
        if lead is None or lead.user_id != user_id:
            raise CrmError("Lead not found", 404)
    cid = data.get("customer_id") or (lead.customer_id if lead else None)
    if cid:
        customer = db.get(SupportCustomer, cid)
        if customer is None or customer.user_id != user_id:
            raise CrmError("Customer not found", 404)
    if customer is None and lead is None:
        raise CrmError("Choose the customer or lead the appointment is with.")
    if lead is None and customer is not None:
        lead = (db.query(CallLead).filter(CallLead.user_id == user_id, CallLead.customer_id == customer.id,
                                          CallLead.status.notin_(["won", "lost", "not_interested"]))
                .order_by(CallLead.created_at.desc()).first())
    clash = (db.query(CallAppointment).filter(CallAppointment.user_id == user_id,
                                              CallAppointment.status.in_(["booked", "confirmed"]),
                                              CallAppointment.starts_at > starts - timedelta(minutes=30),
                                              CallAppointment.starts_at < starts + timedelta(minutes=30)).first())
    if clash and not data.get("allow_overlap"):
        raise CrmError(f"Another appointment is booked at {iso(clash.starts_at)}. Pick another time or allow the "
                       "overlap.", 409)
    a = CallAppointment(user_id=user_id, lead_id=lead.id if lead else None,
                        customer_id=customer.id if customer else None,
                        kind=str(data.get("kind") or "meeting")[:40], item=str(data.get("item") or "")[:160],
                        starts_at=starts, status="booked", notes=str(data.get("notes") or "")[:4000])
    db.add(a)
    if lead is not None and lead.status in {"new", "contacted", "qualified", "follow_up"}:
        lead.status = "visit_booked"
    db.commit()
    from .tasks import create_task

    who = (customer.name if customer else "") or (lead.name if lead else "") or "customer"
    create_task(db, user_id, {"title": f"{a.kind.title()} with {who}" + (f" ({a.item})" if a.item else ""),
                              "kind": "meeting", "due_at": starts, "customer_id": a.customer_id,
                              "lead_id": a.lead_id, "dedupe_key": f"appt:{a.id}", "assignee": actor,
                              "notes": a.notes}, actor, origin="manual")
    from .automation import _customer_fields, fire_safe

    fire_safe(db, user_id, "appointment_created",
              {**_customer_fields(customer), "appointment_id": a.id, "lead_id": a.lead_id, "kind": a.kind,
               "item": a.item, "starts_at": iso(a.starts_at), "title": who}, f"appt:{a.id}")
    return appointment_dict(a, customer)


def update_appointment(db: Session, a: CallAppointment, data: dict) -> dict:
    if data.get("status") is not None:
        if data["status"] not in STATUSES:
            raise CrmError("Unknown appointment status.")
        a.status = data["status"]
    if data.get("starts_at") is not None:
        starts = aware(data["starts_at"])
        if starts < now() - timedelta(minutes=5):
            raise CrmError("That time is in the past.")
        a.starts_at = starts
        from ..models import CrmTask

        task = db.query(CrmTask).filter(CrmTask.user_id == a.user_id, CrmTask.dedupe_key == f"appt:{a.id}").first()
        if task is not None:
            task.due_at, task.reminded_at = starts, None
    for k, n in (("notes", 4000), ("item", 160), ("kind", 40)):
        if data.get(k) is not None:
            setattr(a, k, str(data[k])[:n])
    if a.status in {"cancelled", "done", "no_show"}:
        from ..models import CrmTask

        task = db.query(CrmTask).filter(CrmTask.user_id == a.user_id, CrmTask.dedupe_key == f"appt:{a.id}").first()
        if task is not None and task.status == "open":
            task.status = "done" if a.status == "done" else "cancelled"
            task.done_at = now() if a.status == "done" else None
    db.commit()
    customer = db.get(SupportCustomer, a.customer_id) if a.customer_id else None
    return appointment_dict(a, customer)
