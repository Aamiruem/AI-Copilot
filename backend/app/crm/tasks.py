"""Tasks, follow-ups and callbacks; tickets with SLA timers (on top of support cases); and the CRM worker that marks
SLA breaches, creates no-reply follow-ups, sends due reminders and a daily summary. Every automatic task carries a
dedupe key, so a worker restart or a second tick never creates it twice."""
from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timedelta

from sqlalchemy.orm import Session

from ..db import SessionLocal
from ..models import (CallLead, CrmConversation, CrmDeal, CrmMessage, CrmSettings, CrmTask, SupportCustomer,
                      SupportIssue)
from ..services.notifications import notify
from ..support.service import SupportError, escalate, issue_dict, log_event, set_status as support_set_status
from .core import CrmError, aware, get_settings, local, now, sla_due

log = logging.getLogger("copilot.crm.tasks")
KINDS = {"task", "follow_up", "callback", "meeting"}
PRIORITIES = {"critical", "high", "medium", "low"}
CLOSED = {"resolved", "closed", "dismissed"}


# ------------------------------------------------------------------ tasks
def task_dict(t: CrmTask, customer: SupportCustomer | None = None) -> dict:
    due = aware(t.due_at)
    return {"id": t.id, "title": t.title, "kind": t.kind, "due_at": t.due_at.isoformat() if t.due_at else None,
            "status": t.status, "priority": t.priority, "customer_id": t.customer_id, "lead_id": t.lead_id,
            "deal_id": t.deal_id, "issue_id": t.issue_id, "assignee": t.assignee, "notes": t.notes,
            "origin": t.origin, "overdue": bool(t.status == "open" and due and due < now()),
            "customer": {"id": customer.id, "name": customer.name} if customer else None,
            "done_at": t.done_at.isoformat() if t.done_at else None, "created_at": t.created_at.isoformat()}


def get_task(db: Session, user_id: str, task_id: str) -> CrmTask:
    t = db.get(CrmTask, task_id)
    if t is None or t.user_id != user_id:
        raise CrmError("Task not found", 404)
    return t


def create_task(db: Session, user_id: str, data: dict, actor: str, origin: str = "manual") -> CrmTask:
    title = str(data.get("title") or "").strip()
    if not title:
        raise CrmError("Give the task a title.")
    key = str(data.get("dedupe_key") or "")[:120]
    if key:
        existing = db.query(CrmTask).filter(CrmTask.user_id == user_id, CrmTask.dedupe_key == key).first()
        if existing:
            return existing
    for ref, model in (("customer_id", SupportCustomer), ("lead_id", CallLead), ("deal_id", CrmDeal),
                       ("issue_id", SupportIssue)):
        if data.get(ref):
            row = db.get(model, data[ref])
            if row is None or row.user_id != user_id:
                raise CrmError(f"{ref.replace('_id', '').title()} not found", 404)
    t = CrmTask(user_id=user_id, title=title[:300], kind=data.get("kind") if data.get("kind") in KINDS else "task",
                due_at=aware(data.get("due_at")),
                priority=data.get("priority") if data.get("priority") in PRIORITIES else "medium",
                customer_id=data.get("customer_id"), lead_id=data.get("lead_id"), deal_id=data.get("deal_id"),
                issue_id=data.get("issue_id"), assignee=str(data.get("assignee") or actor)[:160],
                notes=str(data.get("notes") or "")[:4000], origin=origin, dedupe_key=key)
    if not t.customer_id and t.lead_id:
        t.customer_id = db.get(CallLead, t.lead_id).customer_id
    db.add(t)
    db.commit()
    return t


def update_task(db: Session, t: CrmTask, data: dict) -> dict:
    if data.get("status") is not None:
        if data["status"] not in {"open", "done", "cancelled"}:
            raise CrmError("status must be open, done or cancelled")
        t.status = data["status"]
        t.done_at = now() if t.status == "done" else None
    if "due_at" in data:
        t.due_at, t.reminded_at = aware(data["due_at"]), None
    if data.get("priority") is not None:
        if data["priority"] not in PRIORITIES:
            raise CrmError("Unknown priority.")
        t.priority = data["priority"]
    for k, n in (("title", 300), ("notes", 4000), ("assignee", 160)):
        if data.get(k) is not None:
            setattr(t, k, str(data[k])[:n])
    db.commit()
    return task_dict(t)


def list_tasks(db: Session, user_id: str, *, scope: str = "open", limit: int = 300) -> list[dict]:
    q = db.query(CrmTask).filter(CrmTask.user_id == user_id)
    t_now = now()
    if scope in {"open", "overdue", "today", "upcoming"}:
        q = q.filter(CrmTask.status == "open")
    elif scope == "done":
        q = q.filter(CrmTask.status == "done")
    if scope == "overdue":
        q = q.filter(CrmTask.due_at.is_not(None), CrmTask.due_at < t_now)
    elif scope == "today":
        q = q.filter(CrmTask.due_at.is_not(None), CrmTask.due_at < t_now + timedelta(hours=24))
    elif scope == "upcoming":
        q = q.filter(CrmTask.due_at.is_not(None), CrmTask.due_at >= t_now)
    rows = q.order_by(CrmTask.due_at.is_(None), CrmTask.due_at, CrmTask.created_at.desc()).limit(limit).all()
    ids = {t.customer_id for t in rows if t.customer_id}
    customers = {c.id: c for c in db.query(SupportCustomer).filter(SupportCustomer.id.in_(ids)).all()} if ids else {}
    return [task_dict(t, customers.get(t.customer_id)) for t in rows]


# ------------------------------------------------------------------ tickets (support cases + SLA)
def sla_state(i: SupportIssue) -> dict:
    due = aware(i.sla_due_at)
    if i.status in CLOSED or due is None:
        return {"sla_due_at": due.isoformat() if due else None, "sla_state": "met" if i.status in CLOSED and due
                and not i.sla_breached else ("breached" if i.sla_breached else "none"), "sla_minutes_left": None}
    left = int((due - now()).total_seconds() // 60)
    window = max(1, int((due - aware(i.detected_at)).total_seconds() // 60))
    state = "breached" if i.sla_breached or left < 0 else "at_risk" if left < max(15, window // 4) else "on_track"
    return {"sla_due_at": due.isoformat(), "sla_state": state, "sla_minutes_left": left}


def ticket_dict(i: SupportIssue, customer: SupportCustomer | None = None) -> dict:
    return {**issue_dict(i, customer), **sla_state(i), "sla_breached": i.sla_breached,
            "first_response_at": i.first_response_at.isoformat() if i.first_response_at else None}


def get_ticket(db: Session, user_id: str, issue_id: str) -> SupportIssue:
    i = db.get(SupportIssue, issue_id)
    if i is None or i.user_id != user_id:
        raise CrmError("Ticket not found", 404)
    return i


def list_tickets(db: Session, user_id: str, *, scope: str = "open", limit: int = 300) -> list[dict]:
    q = db.query(SupportIssue).filter(SupportIssue.user_id == user_id)
    if scope == "open":
        q = q.filter(SupportIssue.status.notin_(CLOSED))
    elif scope == "breached":
        q = q.filter(SupportIssue.sla_breached.is_(True), SupportIssue.status.notin_(CLOSED))
    elif scope == "closed":
        q = q.filter(SupportIssue.status.in_(CLOSED))
    rows = q.order_by(SupportIssue.detected_at.desc()).limit(limit).all()
    ids = {i.customer_id for i in rows if i.customer_id}
    customers = {c.id: c for c in db.query(SupportCustomer).filter(SupportCustomer.id.in_(ids)).all()} if ids else {}
    out = [ticket_dict(i, customers.get(i.customer_id)) for i in rows]
    order = {"breached": 0, "at_risk": 1, "on_track": 2, "none": 3, "met": 4}
    return sorted(out, key=lambda t: (order.get(t["sla_state"], 5), t["sla_minutes_left"] or 10**9))


def create_ticket(db: Session, user_id: str, data: dict, actor: str) -> dict:
    from ..support.service import create_manual_issue

    customer = None
    if data.get("customer_id"):
        customer = db.get(SupportCustomer, data["customer_id"])
        if customer is None or customer.user_id != user_id:
            raise CrmError("Customer not found", 404)
    title = str(data.get("title") or "").strip()
    if not title:
        raise CrmError("Give the ticket a title.")
    priority = data.get("priority") if data.get("priority") in PRIORITIES else "medium"
    d = create_manual_issue(db, user_id, customer, title, str(data.get("description") or ""), source="crm",
                            priority=priority)
    issue = db.get(SupportIssue, d["id"])
    issue.sla_due_at = sla_due(get_settings(db, user_id), priority)
    issue.assignee = str(data.get("assignee") or actor)[:160]
    db.commit()
    from .automation import fire_safe, ticket_payload

    fire_safe(db, user_id, "ticket_created", ticket_payload(issue, customer), f"ticket:{issue.id}")
    return ticket_dict(issue, customer)


def update_ticket(db: Session, issue: SupportIssue, data: dict, actor: str) -> dict:
    if data.get("priority") is not None and data["priority"] != issue.priority:
        if data["priority"] not in PRIORITIES:
            raise CrmError("Unknown priority.")
        issue.priority = data["priority"]
        if issue.status not in CLOSED:  # a new priority restarts the clock from when the case was opened
            issue.sla_due_at = sla_due(get_settings(db, issue.user_id), issue.priority, aware(issue.detected_at))
            issue.sla_breached = issue.sla_breached and aware(issue.sla_due_at) < now()
    if data.get("assignee") is not None:
        issue.assignee = str(data["assignee"])[:160]
    db.commit()
    if data.get("status") is not None and data["status"] != issue.status:
        try:
            support_set_status(db, issue, data["status"], actor, str(data.get("note") or ""))
        except SupportError as exc:
            raise CrmError(str(exc)) from exc
    customer = db.get(SupportCustomer, issue.customer_id) if issue.customer_id else None
    return ticket_dict(issue, customer)


# ------------------------------------------------------------------ worker
def _sla_sweep(db: Session, t_now: datetime) -> int:
    due = (db.query(SupportIssue).filter(SupportIssue.sla_due_at.is_not(None), SupportIssue.sla_due_at < t_now,
                                         SupportIssue.sla_breached.is_(False),
                                         SupportIssue.status.notin_(CLOSED)).limit(100).all())
    for issue in due:
        issue.sla_breached = True
        db.commit()
        log_event(db, issue, "sla_breached", "sla", f"SLA breached ({issue.priority} priority).")
        if issue.status != "escalated":
            escalate(db, issue, f"SLA breached for a {issue.priority}-priority ticket.", actor="sla")
        else:
            notify(db, issue.user_id, "crm.sla", f"SLA breached: #{issue.number} {issue.title}", "", link="crm")
    return len(due)


def _no_reply_followups(db: Session, t_now: datetime) -> int:
    made = 0
    for s in db.query(CrmSettings).all():
        cutoff = t_now - timedelta(hours=s.follow_up_hours)
        convs = (db.query(CrmConversation).filter(CrmConversation.user_id == s.user_id,
                                                  CrmConversation.status != "closed",
                                                  CrmConversation.last_message_at < cutoff,
                                                  CrmConversation.last_message_at > cutoff - timedelta(days=7))
                 .limit(200).all())
        for conv in convs:
            last = (db.query(CrmMessage).filter(CrmMessage.conversation_id == conv.id,
                                                CrmMessage.direction.in_(["in", "out"]),
                                                CrmMessage.status.notin_(["draft", "discarded", "failed"]))
                    .order_by(CrmMessage.created_at.desc()).first())
            if last is None or last.direction != "out":
                continue  # the customer spoke last: that is an unanswered message, not a follow-up
            lead = db.query(CallLead).filter(CallLead.user_id == s.user_id,
                                             CallLead.customer_id == conv.customer_id,
                                             CallLead.status.notin_(["won", "lost", "not_interested"])).first()
            if lead is None:
                continue
            key = f"noreply:{conv.id}:{last.id}"
            before = db.query(CrmTask.id).filter(CrmTask.user_id == s.user_id, CrmTask.dedupe_key == key).first()
            if before:
                continue
            create_task(db, s.user_id, {"title": f"Follow up with {lead.name or 'lead'}: no reply in "
                                                 f"{s.follow_up_hours} h", "kind": "follow_up",
                                        "due_at": t_now, "customer_id": conv.customer_id, "lead_id": lead.id,
                                        "dedupe_key": key, "assignee": lead.owner,
                                        "notes": "Outside the 24-hour window only an approved template can be sent."},
                        "automation", origin="automation")
            made += 1
    leads = (db.query(CallLead).filter(CallLead.next_follow_up_at.is_not(None), CallLead.next_follow_up_at <= t_now,
                                       CallLead.status.notin_(["won", "lost", "not_interested"])).limit(200).all())
    for lead in leads:
        key = f"lead:{lead.id}:{aware(lead.next_follow_up_at).isoformat()[:16]}"
        if db.query(CrmTask.id).filter(CrmTask.user_id == lead.user_id, CrmTask.dedupe_key == key).first():
            continue
        create_task(db, lead.user_id, {"title": f"Scheduled follow-up: {lead.name or 'lead'}", "kind": "follow_up",
                                       "due_at": lead.next_follow_up_at, "lead_id": lead.id,
                                       "customer_id": lead.customer_id, "dedupe_key": key, "assignee": lead.owner},
                    "automation", origin="automation")
        made += 1
    return made


def _reminders(db: Session, t_now: datetime) -> int:
    due = (db.query(CrmTask).filter(CrmTask.status == "open", CrmTask.due_at.is_not(None), CrmTask.due_at <= t_now,
                                    CrmTask.reminded_at.is_(None)).limit(200).all())
    for t in due:
        t.reminded_at = t_now
        db.commit()
        notify(db, t.user_id, "crm.task", f"Due: {t.title}", t.notes[:200], link="crm")
    return len(due)


def daily_summary(db: Session, user_id: str) -> str:
    t_now = now()
    day_ago = t_now - timedelta(hours=24)
    leads = db.query(CallLead).filter(CallLead.user_id == user_id, CallLead.created_at >= day_ago).count()
    inbound = db.query(CrmMessage).filter(CrmMessage.user_id == user_id, CrmMessage.direction == "in",
                                          CrmMessage.created_at >= day_ago).count()
    drafts = db.query(CrmMessage).filter(CrmMessage.user_id == user_id, CrmMessage.status == "draft").count()
    overdue = db.query(CrmTask).filter(CrmTask.user_id == user_id, CrmTask.status == "open",
                                       CrmTask.due_at.is_not(None), CrmTask.due_at < t_now).count()
    breached = db.query(SupportIssue).filter(SupportIssue.user_id == user_id, SupportIssue.sla_breached.is_(True),
                                             SupportIssue.status.notin_(CLOSED)).count()
    return (f"Last 24 hours: {leads} new lead(s), {inbound} incoming WhatsApp message(s). Waiting on you: {drafts} "
            f"AI draft(s) to review, {overdue} overdue task(s), {breached} ticket(s) past SLA.")


def _summaries(db: Session, t_now: datetime) -> int:
    sent = 0
    for s in db.query(CrmSettings).all():
        loc = local(t_now, s)
        day = loc.strftime("%Y-%m-%d")
        if loc.hour < 9 or s.last_summary_day == day:
            continue
        s.last_summary_day = day
        db.commit()
        notify(db, s.user_id, "crm.summary", "Your CRM morning summary", daily_summary(db, s.user_id), link="crm")
        sent += 1
    return sent


def _rule_users(db: Session, trigger: str) -> set[str]:
    from ..models import CrmAutomation

    return {u for (u,) in db.query(CrmAutomation.user_id).filter(CrmAutomation.trigger == trigger,
                                                                 CrmAutomation.enabled.is_(True)).distinct()}


def _overdue_triggers(db: Session, t_now: datetime) -> int:
    from .automation import _customer_fields, fire_safe

    users = _rule_users(db, "task_overdue")
    fired = 0
    for uid in users:
        rows = (db.query(CrmTask).filter(CrmTask.user_id == uid, CrmTask.status == "open",
                                         CrmTask.due_at.is_not(None), CrmTask.due_at < t_now,
                                         CrmTask.due_at > t_now - timedelta(days=7)).limit(200).all())
        for t in rows:
            customer = db.get(SupportCustomer, t.customer_id) if t.customer_id else None
            payload = {**_customer_fields(customer), "task_id": t.id, "lead_id": t.lead_id, "deal_id": t.deal_id,
                       "issue_id": t.issue_id, "title": t.title, "kind": t.kind, "priority": t.priority,
                       "assignee": t.assignee,
                       "hours_overdue": round((t_now - aware(t.due_at)).total_seconds() / 3600, 1)}
            fired += len(fire_safe(db, uid, "task_overdue", payload, f"{t.id}:{aware(t.due_at).isoformat()[:16]}"))
    return fired


def _missed_calls(db: Session, t_now: datetime) -> int:
    from ..models import SupportCall
    from .automation import _customer_fields, fire_safe

    fired = 0
    for uid in _rule_users(db, "call_missed"):
        rows = (db.query(SupportCall).filter(SupportCall.user_id == uid, SupportCall.mode == "phone",
                                             SupportCall.outcome.in_(["no_answer", "busy", "failed"]),
                                             SupportCall.created_at > t_now - timedelta(days=2)).limit(200).all())
        for c in rows:
            customer = db.get(SupportCustomer, c.customer_id) if c.customer_id else None
            payload = {**_customer_fields(customer), "call_id": c.id, "lead_id": c.lead_id, "outcome": c.outcome,
                       "purpose": c.purpose, "attempt": c.attempt, "title": customer.name if customer else ""}
            fired += len(fire_safe(db, uid, "call_missed", payload, c.id))
    return fired


async def run_due_once(session_factory=SessionLocal, t_now: datetime | None = None) -> dict:
    from . import automation, campaigns

    t_now = t_now or now()
    with session_factory() as db:
        out = {"sla_breached": _sla_sweep(db, t_now), "follow_ups": _no_reply_followups(db, t_now),
               "reminders": _reminders(db, t_now), "summaries": _summaries(db, t_now),
               "overdue_rules": _overdue_triggers(db, t_now), "missed_call_rules": _missed_calls(db, t_now)}
        out["queued_sent"] = await automation.deliver_queued(db)
        out["campaign_sent"] = await campaigns.process(db)
        return out


class Worker:
    def __init__(self, interval: float = 60.0):
        self.interval = interval
        self._task: asyncio.Task | None = None

    async def start(self) -> None:
        self._task = asyncio.create_task(self._loop(), name="crm-worker")

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
            await asyncio.gather(self._task, return_exceptions=True)

    async def _loop(self) -> None:
        from ..services import control

        while True:
            error = ""
            try:
                if not control.is_halted():
                    await run_due_once()
            except Exception as exc:  # noqa: BLE001
                error = str(exc)
                log.exception("CRM worker error")
            control.beat("crm", self.interval, error)
            await asyncio.sleep(self.interval)


worker = Worker()
