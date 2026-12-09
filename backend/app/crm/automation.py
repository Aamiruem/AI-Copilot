"""No-code CRM automations: WHEN a trigger fires, IF every condition matches, THEN run the actions in order.

Rules are saved disabled. Every save is a new version (the old one is kept and can be restored). Enabling a rule that
messages customers needs an explicit confirmation. Each event runs a rule at most once (idempotent on the event key),
actions never fire further triggers (no loops), and every run is logged with what each step did or why it failed.
Messages to customers are queued and sent by the CRM worker within WhatsApp's rules (opt-in, 24-hour window,
approved templates); a step that cannot send says so instead of pretending."""
from __future__ import annotations

import contextvars
import logging
import re
from datetime import timedelta

from sqlalchemy.orm import Session

from ..models import (CallLead, CrmAutomation, CrmAutomationRun, CrmConversation, CrmMessage, SupportCustomer,
                      SupportIssue, dumps, iso, loads)
from ..services.notifications import notify
from ..support.service import mask_phone
from .core import CrmError, get_settings, now

log = logging.getLogger("copilot.crm.automation")

TRIGGERS = {
    "message_received": "A WhatsApp message arrives",
    "lead_created": "A new lead is created",
    "ticket_created": "A ticket is created",
    "task_overdue": "A task becomes overdue",
    "deal_won": "A deal is won",
    "deal_lost": "A deal is lost",
    "appointment_created": "An appointment is booked",
    "voice_note_received": "A voice note arrives",
    "call_missed": "A call to a customer is not answered",
}
COMMON_FIELDS = ["customer_name", "customer_location", "customer_category", "customer_lifecycle", "customer_tags",
                 "customer_company", "customer_owner"]
FIELDS = {
    "message_received": ["text", "intent", "sentiment", "kind", "lead_temperature", "lead_score", "service", "budget"],
    "lead_created": ["lead_source", "lead_temperature", "lead_score", "service", "budget", "business_type",
                     "timeline"],
    "ticket_created": ["priority", "category", "title", "source"],
    "task_overdue": ["title", "kind", "priority", "assignee", "hours_overdue"],
    "deal_won": ["title", "value", "currency", "owner"],
    "deal_lost": ["title", "value", "currency", "owner", "lost_reason"],
    "appointment_created": ["kind", "item", "starts_at"],
    "voice_note_received": ["transcribed", "text"],
    "call_missed": ["outcome", "purpose", "attempt"],
}
OPS = {"equals": "is", "not_equals": "is not", "contains": "contains", "not_contains": "does not contain",
       "gt": "is greater than", "lt": "is less than", "in": "is one of", "exists": "is filled in"}
ACTIONS = {
    "create_lead": {"label": "Create a lead", "params": []},
    "assign_owner": {"label": "Assign an owner", "params": ["owner"]},
    "set_priority": {"label": "Set priority", "params": ["priority"]},
    "add_tag": {"label": "Add a tag to the customer", "params": ["tag"]},
    "notify": {"label": "Notify the team", "params": ["title", "body"]},
    "create_task": {"label": "Create a task", "params": ["title", "due_hours", "priority"]},
    "create_ticket": {"label": "Create a ticket", "params": ["title", "priority"]},
    "handover": {"label": "Hand the chat to a person", "params": []},
    "send_template": {"label": "Send an approved WhatsApp template", "params": ["template", "language", "params"]},
    "send_reply": {"label": "Send a WhatsApp reply (inside the 24-hour window)", "params": ["text"]},
    "set_lifecycle": {"label": "Set lifecycle stage", "params": ["lifecycle"]},
    "set_temperature": {"label": "Set lead temperature", "params": ["temperature"]},
}
EXTERNAL = {"send_template", "send_reply"}  # these reach customers: enabling needs confirmation
PRIORITIES = {"critical", "high", "medium", "low"}
LIFECYCLES = {"lead", "prospect", "customer", "inactive"}
TEMPERATURES = {"hot", "warm", "cold"}
MAX_RULES_PER_TRIGGER = 50

_in_action: contextvars.ContextVar[bool] = contextvars.ContextVar("crm_in_action", default=False)


# ------------------------------------------------------------------ catalog + serialisers
def catalog() -> dict:
    return {"triggers": [{"id": k, "label": v, "fields": COMMON_FIELDS + FIELDS[k]} for k, v in TRIGGERS.items()],
            "ops": [{"id": k, "label": v} for k, v in OPS.items()],
            "actions": [{"id": k, **v, "external": k in EXTERNAL} for k, v in ACTIONS.items()],
            "placeholders": ["{customer_name}", "{service}", "{title}"]}


def automation_dict(a: CrmAutomation) -> dict:
    actions = loads(a.actions, [])
    return {"id": a.id, "name": a.name, "trigger": a.trigger, "trigger_label": TRIGGERS.get(a.trigger, a.trigger),
            "conditions": loads(a.conditions, []), "actions": actions, "enabled": a.enabled, "version": a.version,
            "external": any(x.get("type") in EXTERNAL for x in actions),
            "versions": [{"version": h.get("version"), "saved_at": h.get("saved_at"), "saved_by": h.get("saved_by")}
                         for h in loads(a.history, [])][-20:],
            "runs": a.runs, "failures": a.failures,
            "success_rate": round((a.runs - a.failures) / a.runs, 2) if a.runs else None,
            "last_run_at": iso(a.last_run_at), "created_at": iso(a.created_at), "updated_at": iso(a.updated_at)}


def run_dict(r: CrmAutomationRun) -> dict:
    return {"id": r.id, "automation_id": r.automation_id, "trigger": r.trigger, "version": r.version,
            "status": r.status, "event_key": r.event_key, "detail": loads(r.detail, []),
            "created_at": iso(r.created_at)}


# ------------------------------------------------------------------ validation + CRUD
def _validate(data: dict) -> tuple[str, str, list[dict], list[dict]]:
    name = str(data.get("name") or "").strip()[:120]
    if not name:
        raise CrmError("Give the automation a name.")
    trigger = data.get("trigger")
    if trigger not in TRIGGERS:
        raise CrmError("Choose a trigger.")
    allowed = set(COMMON_FIELDS + FIELDS[trigger])
    conditions = []
    for c in data.get("conditions") or []:
        field, op = str(c.get("field") or ""), str(c.get("op") or "")
        if field not in allowed:
            raise CrmError(f"'{field}' is not available for this trigger.")
        if op not in OPS:
            raise CrmError(f"Unknown condition '{op}'.")
        value = c.get("value")
        if op in {"gt", "lt"}:
            try:
                value = float(value)
            except (TypeError, ValueError) as exc:
                raise CrmError(f"'{field} {OPS[op]}' needs a number.") from exc
        elif op == "in":
            value = [str(v).strip() for v in (value if isinstance(value, list) else str(value or "").split(","))
                     if str(v).strip()]
            if not value:
                raise CrmError(f"'{field} is one of' needs at least one value.")
        elif op != "exists":
            value = str(value or "").strip()[:200]
        conditions.append({"field": field, "op": op, "value": value})
    actions = []
    for a in data.get("actions") or []:
        kind = a.get("type")
        if kind not in ACTIONS:
            raise CrmError(f"Unknown action '{kind}'.")
        params = {k: a.get(k) for k in ACTIONS[kind]["params"] if a.get(k) not in (None, "")}
        if kind == "assign_owner" and not params.get("owner"):
            raise CrmError("Assign an owner: say who.")
        if kind in {"set_priority", "create_ticket"} and params.get("priority", "medium") not in PRIORITIES:
            raise CrmError("Priority must be critical, high, medium or low.")
        if kind == "set_priority" and not params.get("priority"):
            raise CrmError("Set priority: choose one.")
        if kind == "add_tag" and not str(params.get("tag") or "").strip():
            raise CrmError("Add a tag: give the tag.")
        if kind == "create_task" and not str(params.get("title") or "").strip():
            raise CrmError("Create a task: give it a title.")
        if kind == "send_template" and not re.fullmatch(r"[a-z0-9_]{1,120}", str(params.get("template") or "")):
            raise CrmError("Send a template: use the approved template's name (lowercase, digits, underscores).")
        if kind == "send_reply" and not str(params.get("text") or "").strip():
            raise CrmError("Send a reply: write the message.")
        if kind == "set_lifecycle" and params.get("lifecycle") not in LIFECYCLES:
            raise CrmError("Lifecycle must be lead, prospect, customer or inactive.")
        if kind == "set_temperature" and params.get("temperature") not in TEMPERATURES:
            raise CrmError("Temperature must be hot, warm or cold.")
        if kind == "create_task" and params.get("due_hours") is not None:
            try:
                params["due_hours"] = max(0.0, min(float(params["due_hours"]), 24 * 90))
            except (TypeError, ValueError) as exc:
                raise CrmError("Create a task: due in hours must be a number.") from exc
        if kind == "send_template":
            raw = params.get("params") or []
            params["params"] = [str(p)[:200] for p in (raw if isinstance(raw, list) else str(raw).split("|"))][:10]
        actions.append({"type": kind, **{k: (str(v)[:1000] if isinstance(v, str) else v) for k, v in params.items()}})
    if not actions:
        raise CrmError("Add at least one action.")
    if len(actions) > 10 or len(conditions) > 10:
        raise CrmError("Keep a rule to at most 10 conditions and 10 actions.")
    return name, trigger, conditions, actions


def get_automation(db: Session, user_id: str, automation_id: str) -> CrmAutomation:
    a = db.get(CrmAutomation, automation_id)
    if a is None or a.user_id != user_id:
        raise CrmError("Automation not found", 404)
    return a


def list_automations(db: Session, user_id: str) -> list[dict]:
    rows = db.query(CrmAutomation).filter(CrmAutomation.user_id == user_id).order_by(CrmAutomation.created_at).all()
    return [automation_dict(a) for a in rows]


def create_automation(db: Session, user_id: str, data: dict, actor: str) -> dict:
    name, trigger, conditions, actions = _validate(data)
    if db.query(CrmAutomation).filter(CrmAutomation.user_id == user_id,
                                      CrmAutomation.trigger == trigger).count() >= MAX_RULES_PER_TRIGGER:
        raise CrmError("Too many automations on this trigger.")
    a = CrmAutomation(user_id=user_id, name=name, trigger=trigger, conditions=dumps(conditions),
                      actions=dumps(actions), enabled=False, version=1,
                      history=dumps([_snapshot(name, trigger, conditions, actions, 1, actor)]))
    db.add(a)
    db.commit()
    return automation_dict(a)


def _snapshot(name, trigger, conditions, actions, version, actor) -> dict:
    return {"version": version, "name": name, "trigger": trigger, "conditions": conditions, "actions": actions,
            "saved_at": iso(now()), "saved_by": actor}


def update_automation(db: Session, a: CrmAutomation, data: dict, actor: str) -> dict:
    name, trigger, conditions, actions = _validate({**automation_dict(a), **data})
    external = any(x["type"] in EXTERNAL for x in actions)
    was_external = any(x.get("type") in EXTERNAL for x in loads(a.actions, []))
    if a.enabled and external and not was_external:
        a.enabled = False  # a rule that now messages customers must be re-confirmed before it runs
    a.name, a.trigger, a.conditions, a.actions = name, trigger, dumps(conditions), dumps(actions)
    a.version += 1
    history = loads(a.history, [])
    history.append(_snapshot(name, trigger, conditions, actions, a.version, actor))
    a.history = dumps(history[-30:])
    a.updated_at = now()
    db.commit()
    return automation_dict(a)


def restore_version(db: Session, a: CrmAutomation, version: int, actor: str) -> dict:
    old = next((h for h in loads(a.history, []) if h.get("version") == version), None)
    if old is None:
        raise CrmError("That version is not in the history.", 404)
    return update_automation(db, a, {"name": old["name"], "trigger": old["trigger"],
                                     "conditions": old["conditions"], "actions": old["actions"]}, actor)


def set_enabled(db: Session, a: CrmAutomation, enabled: bool, confirm: bool, actor: str) -> dict:
    if enabled and any(x.get("type") in EXTERNAL for x in loads(a.actions, [])) and not confirm:
        raise CrmError("This rule sends WhatsApp messages to customers. Confirm to enable it: it only messages "
                       "opted-in customers, inside the 24-hour window or with an approved template.", 428)
    a.enabled = bool(enabled)
    a.updated_at = now()
    db.commit()
    from ..services.audit import record

    record(db, "crm.automation", f"{'enabled' if enabled else 'disabled'} automation '{a.name}' (v{a.version})"
           + (" after confirming it messages customers" if enabled and confirm else ""), actor, a.user_id)
    return automation_dict(a)


def delete_automation(db: Session, a: CrmAutomation) -> None:
    db.delete(a)
    db.commit()


def list_runs(db: Session, user_id: str, automation_id: str = "", limit: int = 100) -> list[dict]:
    q = db.query(CrmAutomationRun).filter(CrmAutomationRun.user_id == user_id)
    if automation_id:
        q = q.filter(CrmAutomationRun.automation_id == automation_id)
    return [run_dict(r) for r in q.order_by(CrmAutomationRun.created_at.desc()).limit(limit)]


# ------------------------------------------------------------------ payloads
def _customer_fields(c: SupportCustomer | None) -> dict:
    if c is None:
        return {}
    return {"customer_id": c.id, "customer_name": c.name, "customer_location": c.location,
            "customer_category": c.category, "customer_lifecycle": c.lifecycle, "customer_tags": loads(c.tags, []),
            "customer_company": c.company, "customer_owner": c.owner}


def _req_fields(requirements: str) -> dict:
    req = loads(requirements, {})
    budget = req.get("budget")
    return {"service": req.get("service") or "", "business_type": req.get("business_type") or "",
            "timeline": req.get("timeline") or "",
            "budget": budget.get("amount") if isinstance(budget, dict) else None}


def lead_payload(lead: CallLead, customer: SupportCustomer | None) -> dict:
    return {**_customer_fields(customer), "lead_id": lead.id, "lead_source": lead.source,
            "lead_temperature": lead.temperature, "lead_score": lead.score, **_req_fields(lead.requirements),
            "title": lead.name}


def ticket_payload(issue: SupportIssue, customer: SupportCustomer | None) -> dict:
    return {**_customer_fields(customer), "issue_id": issue.id, "priority": issue.priority,
            "category": issue.category, "title": issue.title, "source": issue.source}


def message_payload(db: Session, conv: CrmConversation, msg: CrmMessage, customer: SupportCustomer | None) -> dict:
    from .agent import open_lead

    lead = open_lead(db, conv.user_id, customer) if customer else None
    ai = loads(msg.ai, {})
    out = {**_customer_fields(customer), "conversation_id": conv.id, "message_id": msg.id, "text": msg.body,
           "intent": ai.get("intent") or conv.intent, "sentiment": ai.get("sentiment") or conv.sentiment,
           "kind": msg.kind, "transcribed": bool(msg.body.strip())}
    if lead:
        out.update({"lead_id": lead.id, "lead_temperature": lead.temperature, "lead_score": lead.score,
                    **_req_fields(lead.requirements)})
    return out


# ------------------------------------------------------------------ evaluation
def _value(payload: dict, field: str):
    return payload.get(field)


def check(cond: dict, payload: dict) -> bool:
    v, op, want = _value(payload, cond["field"]), cond["op"], cond.get("value")
    if op == "exists":
        return v not in (None, "", [], {})
    if op in {"gt", "lt"}:
        try:
            num = float(v)
        except (TypeError, ValueError):
            return False
        return num > float(want) if op == "gt" else num < float(want)
    if isinstance(v, list):
        items = [str(x).lower() for x in v]
        if op in {"equals", "contains"}:
            return str(want).lower() in items
        if op in {"not_equals", "not_contains"}:
            return str(want).lower() not in items
        if op == "in":
            return bool(set(items) & {str(w).lower() for w in want})
    text = "" if v is None else str(v).lower()
    if op == "equals":
        return text == str(want).lower()
    if op == "not_equals":
        return text != str(want).lower()
    if op == "contains":
        return str(want).lower() in text
    if op == "not_contains":
        return str(want).lower() not in text
    if op == "in":
        return text in {str(w).lower() for w in want}
    return False


def matches(conditions: list[dict], payload: dict) -> tuple[bool, list[str]]:
    failed = [f"{c['field']} {OPS[c['op']]} {c.get('value', '')}".strip() for c in conditions
              if not check(c, payload)]
    return not failed, failed


def _fill(template: str, payload: dict) -> str:
    def sub(m: re.Match) -> str:
        v = payload.get(m.group(1))
        return "" if v is None or isinstance(v, (dict, list)) else str(v)

    return re.sub(r"\{(\w+)\}", sub, template or "")


# ------------------------------------------------------------------ actions
def _customer(db: Session, user_id: str, payload: dict) -> SupportCustomer | None:
    c = db.get(SupportCustomer, payload["customer_id"]) if payload.get("customer_id") else None
    return c if c is not None and c.user_id == user_id else None


def _conversation(db: Session, user_id: str, payload: dict, customer: SupportCustomer | None):
    if payload.get("conversation_id"):
        conv = db.get(CrmConversation, payload["conversation_id"])
        if conv is not None and conv.user_id == user_id:
            return conv
    if customer is None:
        return None
    return (db.query(CrmConversation).filter(CrmConversation.user_id == user_id,
                                             CrmConversation.customer_id == customer.id)
            .order_by(CrmConversation.last_message_at.desc()).first())


def _step(db: Session, a: CrmAutomation, action: dict, payload: dict, test: bool) -> dict:
    kind, user_id = action["type"], a.user_id
    customer = _customer(db, user_id, payload)
    label = ACTIONS[kind]["label"]
    if test:
        return {"action": kind, "status": "would_run", "detail": f"Would: {label.lower()}"
                + (f" ({', '.join(f'{k}={v}' for k, v in action.items() if k != 'type')})" if len(action) > 1 else "")}
    needs_customer = {"add_tag", "set_lifecycle", "create_lead", "send_template", "send_reply", "handover"}
    if kind in needs_customer and customer is None:
        return {"action": kind, "status": "skipped", "detail": "This event has no customer."}

    if kind == "create_lead":
        from .agent import open_lead

        lead = open_lead(db, user_id, customer)
        if lead:
            return {"action": kind, "status": "skipped", "detail": "The customer already has an open lead."}
        lead = CallLead(user_id=user_id, customer_id=customer.id, name=customer.name, phone=customer.phone,
                        source="whatsapp" if payload.get("conversation_id") else "manual", status="new",
                        temperature="warm", score=10, owner=customer.owner,
                        notes=f"Created by automation '{a.name}'.")
        db.add(lead)
        db.commit()
        payload["lead_id"] = lead.id
        return {"action": kind, "status": "ok", "detail": f"Lead created for {customer.name or 'the customer'}."}
    if kind == "assign_owner":
        owner = str(action["owner"])[:160]
        changed = []
        if customer is not None:
            customer.owner = owner
            changed.append("customer")
        if payload.get("lead_id") and (lead := db.get(CallLead, payload["lead_id"])) and lead.user_id == user_id:
            lead.owner = owner
            changed.append("lead")
        if payload.get("conversation_id") and (conv := _conversation(db, user_id, payload, customer)):
            conv.assignee = owner
            changed.append("chat")
        if payload.get("issue_id") and (issue := db.get(SupportIssue, payload["issue_id"])) \
                and issue.user_id == user_id:
            issue.assignee = owner
            changed.append("ticket")
        db.commit()
        if not changed:
            return {"action": kind, "status": "skipped", "detail": "Nothing to assign on this event."}
        return {"action": kind, "status": "ok", "detail": f"Assigned {', '.join(changed)} to {owner}."}
    if kind == "set_priority":
        pr = action["priority"]
        if payload.get("issue_id") and (issue := db.get(SupportIssue, payload["issue_id"])) \
                and issue.user_id == user_id:
            from .tasks import update_ticket

            update_ticket(db, issue, {"priority": pr}, f"automation:{a.name}")
            return {"action": kind, "status": "ok", "detail": f"Ticket priority set to {pr}."}
        conv = _conversation(db, user_id, payload, customer)
        if conv is not None:
            conv.priority = pr
            db.commit()
            return {"action": kind, "status": "ok", "detail": f"Chat priority set to {pr}."}
        return {"action": kind, "status": "skipped", "detail": "No ticket or chat on this event."}
    if kind == "add_tag":
        tag = str(action["tag"]).strip()[:40]
        tags = loads(customer.tags, [])
        if tag.lower() in {t.lower() for t in tags}:
            return {"action": kind, "status": "skipped", "detail": f"Already tagged '{tag}'."}
        customer.tags = dumps((tags + [tag])[:30])
        db.commit()
        return {"action": kind, "status": "ok", "detail": f"Tagged '{tag}'."}
    if kind == "notify":
        title = _fill(action.get("title") or a.name, payload)[:200]
        notify(db, user_id, "crm.automation", title, _fill(action.get("body") or "", payload)[:500], link="crm")
        return {"action": kind, "status": "ok", "detail": f"Notified: {title}"}
    if kind == "create_task":
        from .tasks import create_task

        due = now() + timedelta(hours=float(action.get("due_hours") or 0))
        t = create_task(db, user_id, {"title": _fill(action["title"], payload), "kind": "follow_up",
                                      "due_at": due, "priority": action.get("priority") or "medium",
                                      "customer_id": customer.id if customer else None,
                                      "lead_id": payload.get("lead_id"), "issue_id": payload.get("issue_id"),
                                      "deal_id": payload.get("deal_id"),
                                      "dedupe_key": f"auto:{a.id}:{payload.get('_event_key', '')}"[:120],
                                      "assignee": (customer.owner if customer else "")},
                        f"automation:{a.name}", origin="automation")
        return {"action": kind, "status": "ok", "detail": f"Task '{t.title}' created."}
    if kind == "create_ticket":
        from .tasks import create_ticket

        if customer is None:
            return {"action": kind, "status": "skipped", "detail": "This event has no customer."}
        t = create_ticket(db, user_id, {"customer_id": customer.id,
                                        "title": _fill(action.get("title") or a.name, payload),
                                        "priority": action.get("priority") or "medium",
                                        "description": str(payload.get("text") or "")[:2000]},
                          f"automation:{a.name}")
        payload["issue_id"] = t["id"]
        return {"action": kind, "status": "ok", "detail": f"Ticket #{t.get('number')} created."}
    if kind == "handover":
        conv = _conversation(db, user_id, payload, customer)
        if conv is None:
            return {"action": kind, "status": "skipped", "detail": "No chat with this customer."}
        conv.mode = "human"
        db.commit()
        notify(db, user_id, "crm.handover", f"Automation '{a.name}' handed a chat to the team",
               customer.name or mask_phone(customer.phone), link="crm")
        return {"action": kind, "status": "ok", "detail": "Chat handed to a person; the AI stops replying there."}
    if kind in {"send_template", "send_reply"}:
        return _queue_message(db, a, action, payload, customer)
    if kind == "set_lifecycle":
        customer.lifecycle = action["lifecycle"]
        db.commit()
        return {"action": kind, "status": "ok", "detail": f"Lifecycle set to {customer.lifecycle}."}
    if kind == "set_temperature":
        lead = db.get(CallLead, payload["lead_id"]) if payload.get("lead_id") else None
        if lead is None or lead.user_id != user_id:
            return {"action": kind, "status": "skipped", "detail": "This event has no lead."}
        lead.temperature = action["temperature"]
        db.commit()
        return {"action": kind, "status": "ok", "detail": f"Lead marked {lead.temperature}."}
    return {"action": kind, "status": "skipped", "detail": "Unknown action."}


def _queue_message(db: Session, a: CrmAutomation, action: dict, payload: dict, customer: SupportCustomer) -> dict:
    from .inbox import conversation_for, send_block_reason

    kind = action["type"]
    conv = _conversation(db, a.user_id, payload, customer)
    if conv is None:
        conv = conversation_for(db, a.user_id, customer, "whatsapp")
        db.commit()
    template = None
    if kind == "send_template":
        template = {"name": action["template"], "language": action.get("language") or "en",
                    "params": [_fill(p, payload) for p in action.get("params") or []]}
        body = f"[template {template['name']}] " + " | ".join(template["params"])
    else:
        body = _fill(action["text"], payload).strip()
        if not body:
            return {"action": kind, "status": "failed", "detail": "The reply is empty after filling placeholders."}
    reason = send_block_reason(conv, customer, template["name"] if template else "")
    if reason:
        return {"action": kind, "status": "failed", "detail": f"Not sent: {reason}"}
    msg = CrmMessage(conversation_id=conv.id, user_id=a.user_id, direction="out",
                     kind="template" if template else "text", body=body[:4096], status="queued",
                     author=f"automation: {a.name}"[:160],
                     ai=dumps({"automation_id": a.id, "template": template, "auto": True}))
    db.add(msg)
    db.commit()
    return {"action": kind, "status": "ok", "detail": "Queued; the worker sends it within WhatsApp's rules.",
            "message_id": msg.id}


async def deliver_queued(db: Session, limit: int = 50) -> int:
    """Send queued automation / campaign messages, re-checking the rules at send time."""
    from .inbox import _deliver, _first_response, send_block_reason

    from ..models import CrmSettings

    paused = {u for (u,) in db.query(CrmSettings.user_id).filter(CrmSettings.automation_paused.is_(True))}
    sent = 0
    for msg in db.query(CrmMessage).filter(CrmMessage.status == "queued").order_by(CrmMessage.created_at) \
            .limit(limit).all():
        if msg.user_id in paused:
            continue  # held, not dropped: it goes out (if still allowed) after the team resumes
        conv = db.get(CrmConversation, msg.conversation_id)
        customer = db.get(SupportCustomer, conv.customer_id) if conv and conv.customer_id else None
        template = loads(msg.ai, {}).get("template")
        reason = send_block_reason(conv, customer, (template or {}).get("name", "")) if conv else "Chat deleted."
        if reason:
            msg.status, msg.error = "failed", f"Not sent: {reason}"[:1000]
            db.commit()
            continue
        msg.status = "sending"
        conv.last_message_at = now()
        _first_response(db, conv)
        db.commit()
        await _deliver(db, msg, conv, template)
        sent += 1
    return sent


# ------------------------------------------------------------------ firing
def _execute(db: Session, a: CrmAutomation, payload: dict, event_key: str, test: bool = False) -> CrmAutomationRun:
    ok, failed = matches(loads(a.conditions, []), payload)
    steps: list[dict] = []
    if not ok:
        status = "skipped"
        steps.append({"action": "conditions", "status": "skipped", "detail": "Did not match: " + "; ".join(failed)})
    else:
        token = _in_action.set(True)
        try:
            for action in loads(a.actions, []):
                try:
                    steps.append(_step(db, a, action, payload, test))
                except CrmError as exc:
                    db.rollback()
                    steps.append({"action": action.get("type"), "status": "failed", "detail": str(exc)})
                except Exception as exc:  # noqa: BLE001 - one broken step must not break the rest
                    db.rollback()
                    log.exception("Automation step failed")
                    steps.append({"action": action.get("type"), "status": "failed",
                                  "detail": f"Unexpected error: {type(exc).__name__}"})
        finally:
            _in_action.reset(token)
        bad = sum(s["status"] == "failed" for s in steps)
        status = "test" if test else "failed" if bad == len(steps) else "partial" if bad else "ok"
    run = CrmAutomationRun(automation_id=a.id, user_id=a.user_id, trigger=a.trigger, version=a.version,
                           status=status, event_key=event_key[:120], detail=dumps(steps))
    db.add(run)
    if not test and status != "skipped":
        a.runs += 1
        a.failures += status == "failed"
        a.last_run_at = now()
    db.commit()
    return run


def fire(db: Session, user_id: str, trigger: str, payload: dict, event_key: str) -> list[dict]:
    """Run every enabled rule on this trigger once for this event. Returns the run logs."""
    if _in_action.get() or trigger not in TRIGGERS or not user_id:
        return []
    rules = (db.query(CrmAutomation).filter(CrmAutomation.user_id == user_id, CrmAutomation.trigger == trigger,
                                            CrmAutomation.enabled.is_(True)).order_by(CrmAutomation.created_at).all())
    if not rules or get_settings(db, user_id).automation_paused:
        return []
    key = f"{trigger}:{event_key}"[:120]
    out = []
    for a in rules:
        if db.query(CrmAutomationRun.id).filter(CrmAutomationRun.automation_id == a.id,
                                                CrmAutomationRun.event_key == key).first():
            continue  # this event already ran this rule (webhook retry, worker restart)
        out.append(run_dict(_execute(db, a, {**payload, "_event_key": key}, key)))
    return out


def fire_safe(db: Session, user_id: str, trigger: str, payload: dict, event_key: str) -> list[dict]:
    """fire() for hooks inside other flows: an automation problem never breaks the flow that triggered it."""
    try:
        return fire(db, user_id, trigger, payload, event_key)
    except Exception:  # noqa: BLE001
        db.rollback()
        log.exception("Automation trigger %s failed", trigger)
        return []


def test_run(db: Session, a: CrmAutomation, customer_id: str = "", sample: dict | None = None) -> dict:
    """Evaluate the rule against a real customer (or sample values) and show what WOULD happen. Changes nothing."""
    payload = dict(sample or {})
    if customer_id:
        c = db.get(SupportCustomer, customer_id)
        if c is None or c.user_id != a.user_id:
            raise CrmError("Customer not found", 404)
        payload = {**_customer_fields(c), **payload}
        from .agent import open_lead

        lead = open_lead(db, a.user_id, c)
        if lead:
            payload = {**lead_payload(lead, c), **payload}
    run = _execute(db, a, payload, f"test:{now().isoformat()}", test=True)
    d = run_dict(run)
    d["matched"] = run.status == "test"
    return d
