"""CSV and Excel exports of CRM records, filtered by date. Cells that a spreadsheet would run as a formula are
neutralised (CSV injection), phone numbers are masked unless the caller may see them in full, and every export is
recorded in the audit log by the API."""
from __future__ import annotations

import csv
import io
from datetime import datetime

from sqlalchemy.orm import Session

from ..models import (CallAppointment, CallLead, CrmDeal, CrmMessage, CrmTask, SupportCustomer, SupportIssue, iso,
                      loads)
from ..support.service import mask_phone
from .core import CrmError

KINDS = ["leads", "customers", "deals", "tickets", "tasks", "appointments", "messages"]
FORMULA_START = ("=", "+", "-", "@", "\t", "\r")
MAX_ROWS = 50000


def safe(v) -> str | float | int:
    if v is None:
        return ""
    if isinstance(v, bool):
        return "yes" if v else "no"
    if isinstance(v, (int, float)):
        return v
    if isinstance(v, datetime):
        return iso(v)
    s = str(v)
    return "'" + s if s.startswith(FORMULA_START) else s


def _range(q, col, since: datetime | None, until: datetime | None):
    if since is not None:
        q = q.filter(col >= since)
    if until is not None:
        q = q.filter(col < until)
    return q


def rows(db: Session, user_id: str, kind: str, since: datetime | None = None, until: datetime | None = None,
         full_phone: bool = False) -> tuple[list[str], list[list]]:
    if kind not in KINDS:
        raise CrmError("Unknown export.")
    phone = (lambda p: p) if full_phone else mask_phone
    names = {c.id: c.name for c in db.query(SupportCustomer.id, SupportCustomer.name)
             .filter(SupportCustomer.user_id == user_id)}
    if kind == "leads":
        q = _range(db.query(CallLead).filter(CallLead.user_id == user_id), CallLead.created_at, since, until)
        head = ["created_at", "name", "phone", "email", "source", "status", "temperature", "score", "owner",
                "service", "budget", "timeline", "interests", "notes"]
        out = []
        for x in q.order_by(CallLead.created_at).limit(MAX_ROWS):
            req = loads(x.requirements, {})
            budget = req.get("budget")
            out.append([x.created_at, x.name, phone(x.phone), x.email, x.source, x.status, x.temperature, x.score,
                        x.owner, req.get("service", ""), budget.get("text", "") if isinstance(budget, dict) else "",
                        req.get("timeline", ""), ", ".join(loads(x.interests, [])), x.notes])
        return head, out
    if kind == "customers":
        q = _range(db.query(SupportCustomer).filter(SupportCustomer.user_id == user_id), SupportCustomer.created_at,
                   since, until)
        head = ["created_at", "name", "phone", "email", "company", "location", "category", "tags", "owner",
                "lifecycle", "whatsapp_opt_in", "opted_out"]
        return head, [[c.created_at, c.name, phone(c.phone), c.email, c.company, c.location, c.category,
                       ", ".join(loads(c.tags, [])), c.owner, c.lifecycle, "whatsapp" in loads(c.channels, []),
                       bool(c.opted_out_at)] for c in q.order_by(SupportCustomer.created_at).limit(MAX_ROWS)]
    if kind == "deals":
        q = _range(db.query(CrmDeal).filter(CrmDeal.user_id == user_id), CrmDeal.created_at, since, until)
        head = ["created_at", "title", "customer", "stage", "value", "currency", "probability", "owner",
                "expected_close", "closed_at", "lost_reason"]
        return head, [[d.created_at, d.title, names.get(d.customer_id, ""), d.stage, d.value, d.currency,
                       d.probability if d.probability is not None else "", d.owner, d.expected_close, d.closed_at,
                       d.lost_reason] for d in q.order_by(CrmDeal.created_at).limit(MAX_ROWS)]
    if kind == "tickets":
        q = _range(db.query(SupportIssue).filter(SupportIssue.user_id == user_id), SupportIssue.detected_at,
                   since, until)
        head = ["created_at", "number", "title", "customer", "priority", "status", "category", "source", "assignee",
                "sla_due_at", "sla_breached", "first_response_at", "resolved_at", "csat"]
        return head, [[i.detected_at, i.number, i.title, names.get(i.customer_id, ""), i.priority, i.status,
                       i.category, i.source, i.assignee, i.sla_due_at, i.sla_breached, i.first_response_at,
                       i.resolved_at, i.csat if i.csat is not None else ""]
                      for i in q.order_by(SupportIssue.detected_at).limit(MAX_ROWS)]
    if kind == "tasks":
        q = _range(db.query(CrmTask).filter(CrmTask.user_id == user_id), CrmTask.created_at, since, until)
        head = ["created_at", "title", "kind", "customer", "due_at", "status", "priority", "assignee", "origin",
                "done_at"]
        return head, [[t.created_at, t.title, t.kind, names.get(t.customer_id, ""), t.due_at, t.status, t.priority,
                       t.assignee, t.origin, t.done_at] for t in q.order_by(CrmTask.created_at).limit(MAX_ROWS)]
    if kind == "appointments":
        q = _range(db.query(CallAppointment).filter(CallAppointment.user_id == user_id), CallAppointment.starts_at,
                   since, until)
        head = ["starts_at", "kind", "item", "customer", "status", "notes", "created_at"]
        return head, [[a.starts_at, a.kind, a.item, names.get(a.customer_id, ""), a.status, a.notes, a.created_at]
                      for a in q.order_by(CallAppointment.starts_at).limit(MAX_ROWS)]
    q = _range(db.query(CrmMessage).filter(CrmMessage.user_id == user_id,
                                           CrmMessage.status.notin_(["draft", "discarded"])),
               CrmMessage.created_at, since, until)
    head = ["created_at", "conversation_id", "direction", "kind", "author", "status", "body"]
    return head, [[m.created_at, m.conversation_id, m.direction, m.kind, m.author, m.status, m.body]
                  for m in q.order_by(CrmMessage.created_at).limit(MAX_ROWS)]


def to_csv(head: list[str], data: list[list]) -> bytes:
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(head)
    for r in data:
        w.writerow([safe(v) for v in r])
    return ("\ufeff" + buf.getvalue()).encode("utf-8")  # BOM so Excel opens UTF-8 (₹, Hindi) correctly


def to_xlsx(head: list[str], data: list[list], title: str) -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Font

    wb = Workbook()
    ws = wb.active
    ws.title = title[:31]
    ws.append(head)
    for cell in ws[1]:
        cell.font = Font(bold=True)
    for r in data:
        ws.append([safe(v) for v in r])
    ws.freeze_panes = "A2"
    for i, h in enumerate(head, 1):
        ws.column_dimensions[ws.cell(1, i).column_letter].width = max(12, min(len(h) + 4, 40))
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
