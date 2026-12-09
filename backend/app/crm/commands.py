"""Voice / text CRM commands. Each command is a fixed pattern mapped to a workspace-scoped query or action. Nothing
here builds SQL from text or runs arbitrary code. Actions that message a customer or close a deal return a
preview plus a one-time confirmation token (valid 5 minutes) and only run when that token comes back. Every command
is saved to the history with what it did; actions that can be reversed carry an undo record. "The customer" /
"this customer" means the customer open on screen (sent as context) or the last one a command was about."""
from __future__ import annotations

import contextvars
import re
import secrets
import time
from datetime import datetime, timedelta

from sqlalchemy.orm import Session

from ..models import (CallAppointment, CallLead, CrmCommandLog, CrmConversation, CrmDeal, CrmMessage, CrmTask,
                      SupportCustomer, SupportIssue, User, dumps, iso, loads)
from ..support import sales as sales_rules
from . import appointments, inbox, profile, recommend, reports, sales, tasks, understanding
from .core import CrmError, actor_name, aware, get_settings, local, now

CONFIRM_TTL = 300
_pending: dict[str, dict] = {}
_context: contextvars.ContextVar[str] = contextvars.ContextVar("crm_cmd_context", default="")
_resolved: contextvars.ContextVar[str] = contextvars.ContextVar("crm_cmd_resolved", default="")
PRONOUNS = {"the customer", "this customer", "that customer", "him", "her", "them", "the lead", "this lead",
            "the client", "this client", "customer", "client"}
UNDO_HOURS = 24

HELP = ("Try: \"show today's leads\", \"find customers interested in 2BHK\", \"show pending tasks\", "
        "\"create a lead for Priya Sharma phone +91 98765 43210 interested in villa\", \"schedule a callback with "
        "Rahul tomorrow at 5 pm\", \"send a follow-up to Priya\", \"sales report\", \"who has not replied\", "
        "\"summarize today's conversations\", \"top performers\", \"recommend products for Priya\", "
        "\"show open tickets\", \"mark deal Sharma villa as won\", \"stop automatic replies\", \"show failed "
        "messages\", \"show high-priority customers\", \"what is this month's revenue\", \"generate weekly report\", "
        "\"export leads to Excel\", \"why did the customer not convert\", \"create a follow-up task for Priya "
        "tomorrow\", \"schedule a meeting with Priya tomorrow at 4 pm\", \"transfer this customer to a human\", "
        "\"call the customer\".")

NAME = r"(?P<name>[a-zऀ-ॿ][a-zऀ-ॿ .'-]{0,60}?)"
WHEN = (r"(?:\s+(?P<when>(?:today|tonight|tomorrow|day after tomorrow|on |at |next |this |in |monday|tuesday|"
        r"wednesday|thursday|friday|saturday|sunday).*))?")
COMMANDS: list[tuple[str, re.Pattern]] = [
    ("help", re.compile(r"^(?:crm )?(?:help|what can (?:the )?crm do|crm commands)\??$", re.I)),
    ("pause_automation", re.compile(r"\b(?:stop|pause|disable|turn off|halt) (?:all )?(?:the )?(?:automatic|auto|ai) "
                                    r"(?:replies|replying|responses|messages)\b|\b(?:pause|stop|disable|halt) (?:all )?"
                                    r"(?:the )?(?:crm )?automations?\b", re.I)),
    ("resume_automation", re.compile(r"\b(?:resume|restart|enable|turn on|start|unpause) (?:all )?(?:the )?"
                                     r"(?:automatic|auto|ai) (?:replies|replying|responses|messages)\b|"
                                     r"\b(?:resume|enable|restart|unpause) (?:all )?(?:the )?(?:crm )?automations?\b",
                                     re.I)),
    ("failed_messages", re.compile(r"\b(?:failed|undelivered|bounced) (?:whatsapp )?messages\b|"
                                   r"\bmessages? (?:that )?(?:failed|did not deliver|didn'?t deliver)\b", re.I)),
    ("high_priority", re.compile(r"\b(?:high[- ]priority|urgent|critical|priority|vip) (?:customers|chats|"
                                 r"conversations|clients)\b", re.I)),
    ("weekly_report", re.compile(r"\bweekly (?:sales |crm |business )?(?:report|summary)\b|"
                                 r"\b(?:report|summary) (?:for|of) (?:this|the|last) week\b", re.I)),
    ("revenue", re.compile(r"\brevenue\b|\bhow much (?:did we|have we) (?:sell|sold|earn|earned|make|made)\b", re.I)),
    ("export", re.compile(r"\b(?:export|download)\s+(?:all\s+|the\s+|my\s+|our\s+)?(?P<what>leads|customers|contacts|"
                          r"deals|tickets|tasks|appointments|messages|conversations|chats)(?P<rest>.*)$", re.I)),
    ("why_not_converted", re.compile(rf"\bwhy (?:did|didn'?t|hasn'?t|has|is|isn'?t|was|wasn'?t|haven'?t|have)\s+"
                                     rf"{NAME}\s+(?:not\s+|never\s+|yet\s+)*(?:convert|converted|buy|bought|close|"
                                     r"closed|purchase|purchased|sign|signed)\b", re.I)),
    ("follow_up_task", re.compile(rf"^(?:please )?(?:create|add|make|set)(?: a| an)? follow[- ]?up(?: task| reminder)? "
                                  rf"(?:for|with) {NAME}{WHEN}\.?$", re.I)),
    ("schedule_meeting", re.compile(rf"^(?:please )?(?:schedule|book|set up|arrange)(?: a| an)? "
                                    r"(?P<kind>meeting|demo|site visit|visit|appointment|consultation) "
                                    rf"(?:for|with) {NAME}{WHEN}\.?$", re.I)),
    ("transfer", re.compile(rf"^(?:please )?(?:transfer|hand ?over|move|escalate|pass) {NAME} to (?:a |the )?"
                            r"(?:human|person|agent|team|representative|real person)\.?$", re.I)),
    ("call_customer", re.compile(rf"^(?:please )?(?:call|phone|ring|dial) {NAME}"
                                 r"(?:\s+(?P<when>(?:now|today|tomorrow|at |in |on |next ).*))?\.?$", re.I)),
    ("create_lead", re.compile(rf"^(?:please )?(?:create|add|new)(?: a)? lead (?:for |named |called )?{NAME}"
                               r"(?:,?\s+(?:phone|number|mobile)\s+(?P<phone>\+?[\d][\d \-]{7,18}))?"
                               r"(?:,?\s+(?:interested in|for)\s+(?P<interest>.+?))?\.?$", re.I)),
    ("callback", re.compile(rf"^(?:please )?schedule (?:a )?(?:call ?back|callback|call|follow[- ]?up call) "
                            rf"(?:for|with) {NAME}(?:\s+(?P<when>(?:today|tonight|tomorrow|day after tomorrow|on |"
                            r"at |next |this |in |monday|tuesday|wednesday|thursday|friday|saturday|sunday).*))?"
                            r"\.?$", re.I)),
    ("send_follow_up", re.compile(rf"^(?:please )?send (?:a )?follow[- ]?up(?: message)? to {NAME}\.?$", re.I)),
    ("deal_stage", re.compile(r"^(?:please )?(?:mark|move) (?:the )?deal (?P<deal>.+?) (?:as|to) "
                              r"(?P<stage>won|lost|new|contacted|qualified|requirements|proposal|negotiation)"
                              r"(?:\s+(?:because|reason)\s+(?P<reason>.+))?\.?$", re.I)),
    ("recommend", re.compile(rf"^(?:what should i )?recommend(?:ations)?(?: products?)? (?:for|to) {NAME}\??$",
                             re.I)),
    ("interested", re.compile(r"(?:customers|leads|people|clients)\s+(?:who\s+|that\s+|who're\s+)?(?:are\s+|is\s+|were\s+)?"
                              r"interested in\s+"
                              r"(?P<topic>.+?)\??$", re.I)),
    ("today_leads", re.compile(r"\b(?:today'?s|new|latest|fresh) leads\b|\bleads (?:from |of )?today\b", re.I)),
    ("tasks", re.compile(r"\b(?:pending|open|my|overdue|due) (?:crm )?tasks\b|\btasks (?:due )?today\b|"
                         r"\bfollow[- ]?ups? (?:due|pending)\b", re.I)),
    ("not_replied", re.compile(r"\b(?:not|haven'?t|hasn'?t|didn'?t) (?:yet )?repl(?:y|ied)\b|\bunanswered\b|"
                               r"\bawaiting (?:a |our )?reply\b|\bno reply\b", re.I)),
    ("summarize", re.compile(r"\bsummari[sz]e (?:all |today'?s |recent |the |my )*(?:whatsapp |crm )?"
                             r"(?:conversations|chats|messages)\b", re.I)),
    ("report", re.compile(r"\b(?:sales|pipeline|crm|revenue) (?:report|summary|forecast|status)\b|"
                          r"\bforecast\b|\bhow (?:are|is) (?:sales|the pipeline)\b", re.I)),
    ("top", re.compile(r"\btop (?:performers|salespeople|sales ?people|sellers|reps)\b|"
                       r"\bwho (?:sold|closed) the most\b", re.I)),
    ("tickets", re.compile(r"\b(?:open|breached|urgent|pending|support) tickets\b|\bsla (?:status|breaches)\b",
                           re.I)),
]
CRM_WORDS = re.compile(r"\b(revenue|automatic replies|automations?|weekly report|"
                       r"lead|leads|deal|deals|customer|customers|pipeline|whatsapp|callback|call back|"
                       r"follow[- ]?up|ticket|tickets|sales|crm|forecast|replied|interested)\b", re.I)


def parse(text: str) -> tuple[str, dict] | None:
    t = re.sub(r"\s+", " ", (text or "").strip())
    for intent, rx in COMMANDS:
        m = rx.search(t)
        if m:
            return intent, {k: (v or "").strip() for k, v in m.groupdict().items()}
    return None


# ------------------------------------------------------------------ lookups (scoped to the workspace)
def find_customers(db: Session, user_id: str, name: str) -> list[SupportCustomer]:
    name = name.strip().lower()
    if not name:
        return []
    rows = db.query(SupportCustomer).filter(SupportCustomer.user_id == user_id).limit(5000).all()
    exact = [c for c in rows if (c.name or "").lower() == name]
    if exact:
        return exact
    return [c for c in rows if name in (c.name or "").lower()][:6]


def _one_customer(db: Session, user_id: str, name: str) -> SupportCustomer | dict:
    if name.strip().lower() in PRONOUNS:
        cid = _context.get()
        c = db.get(SupportCustomer, cid) if cid else None
        if c is None or c.user_id != user_id:
            return {"intent": "not_found", "items": [],
                    "reply": "Which customer? Open their chat or profile first, or say their name."}
        _resolved.set(c.id)
        return c
    found = find_customers(db, user_id, name)
    if len(found) == 1:
        _resolved.set(found[0].id)
    if not found:
        return {"intent": "not_found", "reply": f"I couldn't find a customer called \"{name}\".", "items": []}
    if len(found) > 1:
        return {"intent": "ambiguous", "kind": "customers",
                "reply": f"{len(found)} customers match \"{name}\": "
                         + ", ".join(c.name for c in found) + ". Say the full name.",
                "items": [{"id": c.id, "name": c.name} for c in found]}
    return found[0]


def _confirm(user_id: str, action: str, args: dict, summary: str) -> dict:
    token = secrets.token_urlsafe(18)
    _pending[token] = {"user_id": user_id, "action": action, "args": args, "expires": time.time() + CONFIRM_TTL}
    for k in [k for k, v in _pending.items() if v["expires"] < time.time()]:
        _pending.pop(k, None)
    return {"token": token, "summary": summary, "expires_in": CONFIRM_TTL}


# ------------------------------------------------------------------ main entry
def _last_context(db: Session, user_id: str) -> str:
    last = (db.query(CrmCommandLog).filter(CrmCommandLog.user_id == user_id,
                                           CrmCommandLog.created_at >= now() - timedelta(minutes=30))
            .order_by(CrmCommandLog.created_at.desc()).first())
    return loads(last.context, {}).get("customer_id", "") if last else ""


async def run(db: Session, user: User, text: str, confirm: str = "", context: dict | None = None) -> dict:
    """Run a command (or a confirmation), keep it in the history, and say whether it can be undone."""
    ctx = str((context or {}).get("customer_id") or "") or _last_context(db, user.id)
    t1, t2 = _context.set(ctx), _resolved.set("")
    failed: CrmError | None = None
    try:
        out = await (_execute(db, user, confirm) if confirm else _dispatch(db, user, text))
    except CrmError as exc:
        failed = exc
        out = {"intent": "error", "reply": str(exc), "items": []}
    finally:
        resolved = _resolved.get()
        _context.reset(t1)
        _resolved.reset(t2)
    undo = out.pop("undo", None) or {}
    status = ("failed" if failed else "preview" if out.get("confirm") else "done" if out.get("done") else "info")
    entry = CrmCommandLog(user_id=user.id, text=(text or f"(confirmed) {out.get('intent', '')}")[:500],
                          intent=str(out.get("intent", ""))[:40], reply=str(out.get("reply", ""))[:4000],
                          status=status, undo=dumps(undo), context=dumps({"customer_id": resolved or ctx}))
    db.add(entry)
    db.commit()
    if failed:
        raise failed
    return {**out, "log_id": entry.id, "can_undo": bool(undo)}


def log_dict(e: CrmCommandLog) -> dict:
    undo = loads(e.undo, {})
    return {"id": e.id, "text": e.text, "intent": e.intent, "reply": e.reply, "status": e.status,
            "can_undo": bool(undo) and e.status == "done", "undo_label": undo.get("label", ""),
            "created_at": iso(e.created_at)}


def history(db: Session, user_id: str, limit: int = 50) -> list[dict]:
    rows = (db.query(CrmCommandLog).filter(CrmCommandLog.user_id == user_id)
            .order_by(CrmCommandLog.created_at.desc()).limit(limit).all())
    return [log_dict(e) for e in rows]


def undo(db: Session, user: User, log_id: str) -> dict:
    e = db.get(CrmCommandLog, log_id)
    if e is None or e.user_id != user.id:
        raise CrmError("Command not found", 404)
    u = loads(e.undo, {})
    if not u or e.status != "done":
        raise CrmError("This command can't be undone." if not u else "This command was already undone.", 409)
    if now() - aware(e.created_at) > timedelta(hours=UNDO_HOURS):
        raise CrmError(f"Undo is available for {UNDO_HOURS} hours after a command.", 409)
    kind, uid = u.get("type"), user.id
    if kind == "cancel_task":
        t = tasks.get_task(db, uid, u["id"])
        tasks.update_task(db, t, {"status": "cancelled"})
        msg = f"Cancelled the task \"{t.title}\"."
    elif kind == "cancel_appointment":
        a = appointments.get_appointment(db, uid, u["id"])
        appointments.update_appointment(db, a, {"status": "cancelled"})
        msg = "Cancelled the appointment."
    elif kind == "delete_lead":
        lead = sales.get_lead(db, uid, u["id"])
        if db.query(CrmDeal.id).filter(CrmDeal.lead_id == lead.id).first():
            raise CrmError("The lead already has a deal, so it was kept.", 409)
        db.delete(lead)
        db.commit()
        msg = "Removed the lead that command created."
    elif kind == "deal_stage":
        d = sales.get_deal(db, uid, u["id"])
        sales.update_deal(db, d, {"stage": u["stage"], "lost_reason": u.get("lost_reason") or ""})
        msg = f"\"{d.title}\" is back in {u['stage']}."
    elif kind == "set_mode":
        conv = inbox.get_conversation(db, uid, u["conversation_id"])
        inbox.set_mode(db, conv, u["mode"], actor_name(user))
        msg = "The AI assistant is handling that chat again." if u["mode"] == "ai" else "Chat is with a person again."
    elif kind == "resume":
        s = get_settings(db, uid)
        s.automation_paused, s.paused_by = False, ""
        db.commit()
        msg = "Automatic replies and automations are running again."
    else:  # pragma: no cover
        raise CrmError("This command can't be undone.", 409)
    e.status = "undone"
    db.commit()
    from ..services.audit import record

    record(db, "crm.command_undo", f"{e.intent}: {msg}", actor=user.email, user_id=uid)
    return {"undone": True, "reply": msg, "entry": log_dict(e)}


def _period(text: str, t_now: datetime, s) -> tuple[datetime, str]:
    loc = local(t_now, s)
    midnight = t_now - timedelta(hours=loc.hour, minutes=loc.minute, seconds=loc.second, microseconds=loc.microsecond)
    t = text.lower()
    if "today" in t:
        return midnight, "today"
    if "yesterday" in t:
        return midnight - timedelta(days=1), "since yesterday"
    if "week" in t:
        return midnight - timedelta(days=loc.weekday()), "this week"
    if "year" in t:
        return midnight - timedelta(days=loc.timetuple().tm_yday - 1), "this year"
    if "7 days" in t or "seven days" in t:
        return t_now - timedelta(days=7), "in the last 7 days"
    if "30 days" in t:
        return t_now - timedelta(days=30), "in the last 30 days"
    return midnight - timedelta(days=loc.day - 1), "this month"


async def _dispatch(db: Session, user: User, text: str) -> dict:
    parsed = parse(text)
    if parsed is None:
        return {"intent": "unknown", "reply": "I didn't recognise that CRM command. " + HELP, "items": []}
    intent, a = parsed
    uid = user.id
    t_now = now()
    s = get_settings(db, uid)

    if intent == "help":
        return {"intent": intent, "reply": HELP, "items": []}

    if intent == "today_leads":
        loc = local(t_now, s)
        start = t_now - timedelta(hours=loc.hour, minutes=loc.minute, seconds=loc.second)
        rows = sales.list_leads(db, uid, since=start)
        hot = sum(1 for r in rows if r["temperature"] == "hot")
        names = ", ".join(r["name"] or r["phone"] for r in rows[:5])
        return {"intent": intent, "kind": "leads", "items": rows,
                "reply": f"{len(rows)} new lead(s) today" + (f", {hot} hot" if hot else "")
                + (f": {names}" + (" and more." if len(rows) > 5 else ".") if rows else ".")}

    if intent == "interested":
        topic = a["topic"].rstrip("?. ")
        rows = sales.list_leads(db, uid, q=topic)
        return {"intent": intent, "kind": "leads", "items": rows,
                "reply": f"{len(rows)} lead(s) mention \"{topic}\""
                + (": " + ", ".join(r["name"] or r["phone"] for r in rows[:5]) + "." if rows else ".")}

    if intent == "tasks":
        scope = "overdue" if "overdue" in text.lower() else "today" if "today" in text.lower() else "open"
        rows = tasks.list_tasks(db, uid, scope=scope)
        overdue = sum(1 for r in rows if r["overdue"])
        return {"intent": intent, "kind": "tasks", "items": rows,
                "reply": f"{len(rows)} {scope if scope != 'open' else 'pending'} task(s)"
                + (f", {overdue} overdue" if overdue and scope != "overdue" else "")
                + (": " + "; ".join(r["title"] for r in rows[:4]) + "." if rows else ".")}

    if intent == "create_lead":
        data = {"name": a["name"].title(), "phone": a.get("phone", ""), "source": "manual",
                "interests": [a["interest"]] if a.get("interest") else []}
        lead = sales.create_lead(db, uid, data, actor_name(user))
        return {"intent": intent, "kind": "leads", "items": [lead], "done": True,
                "undo": {"type": "delete_lead", "id": lead["id"], "label": "Remove this lead"},
                "reply": f"Lead created for {lead['name'] or lead['phone']}"
                + (f", interested in {a['interest']}" if a.get("interest") else "") + "."}

    if intent == "callback":
        c = _one_customer(db, uid, a["name"])
        if isinstance(c, dict):
            return c
        when = sales_rules.parse_when(a.get("when") or "", t_now, s.utc_offset_minutes) if a.get("when") else None
        when = when or t_now + timedelta(hours=2)
        lead = db.query(CallLead).filter(CallLead.user_id == uid, CallLead.customer_id == c.id).first()
        t = tasks.create_task(db, uid, {"title": f"Call back {c.name}", "kind": "callback", "due_at": when,
                                        "customer_id": c.id, "lead_id": lead.id if lead else None},
                              actor_name(user), origin="voice")
        return {"intent": intent, "kind": "tasks", "items": [tasks.task_dict(t, c)], "done": True,
                "undo": {"type": "cancel_task", "id": t.id, "label": "Cancel this callback"},
                "reply": f"Callback with {c.name} scheduled for {sales_rules.when_text(when, s.utc_offset_minutes)}."}

    if intent == "send_follow_up":
        c = _one_customer(db, uid, a["name"])
        if isinstance(c, dict):
            return c
        conv = (db.query(CrmConversation).filter(CrmConversation.user_id == uid, CrmConversation.customer_id == c.id)
                .order_by(CrmConversation.last_message_at.desc()).first())
        if conv is None:
            return {"intent": intent, "reply": f"There is no WhatsApp conversation with {c.name} yet, so I can't "
                                               "message them. Templates need their recorded opt-in.", "items": []}
        block = inbox.send_block_reason(conv, c)
        if block:
            return {"intent": intent, "reply": f"I can't send that now. {block}", "items": []}
        lead = db.query(CallLead).filter(CallLead.user_id == uid, CallLead.customer_id == c.id).first()
        topic = (loads(lead.interests, []) or [""])[0] if lead else ""
        body = (f"Hi {c.name.split(' ')[0] if c.name else 'there'}, just following up on your enquiry"
                f"{' about ' + topic if topic else ''}. Is there anything else I can help you with?")
        return {"intent": intent, "items": [], "reply": f"Ready to send to {c.name} on WhatsApp: \"{body}\". Confirm "
                                                        "to send.",
                "confirm": _confirm(uid, "send", {"conversation_id": conv.id, "body": body},
                                    f"Send WhatsApp to {c.name}: {body}")}

    if intent == "deal_stage":
        needle = a["deal"].strip().strip("\"'").lower()
        deals = [d for d in db.query(CrmDeal).filter(CrmDeal.user_id == uid).all() if needle in d.title.lower()]
        if not deals:
            return {"intent": intent, "reply": f"No deal matches \"{a['deal']}\".", "items": []}
        if len(deals) > 1:
            return {"intent": "ambiguous", "kind": "deals", "items": [sales.deal_dict(d) for d in deals[:6]],
                    "reply": f"{len(deals)} deals match: " + ", ".join(d.title for d in deals[:6]) + "."}
        d, stage = deals[0], a["stage"].lower()
        if stage == "lost" and not a.get("reason"):
            return {"intent": intent, "items": [], "reply": "Say why it was lost, e.g. \"mark deal "
                                                             f"{d.title} as lost because budget too low\"."}
        return {"intent": intent, "items": [sales.deal_dict(d)],
                "reply": f"Move \"{d.title}\" ({d.currency} {d.value:,.0f}) from {d.stage} to {stage}? Confirm to "
                         "apply.",
                "confirm": _confirm(uid, "deal_stage", {"deal_id": d.id, "stage": stage,
                                                        "reason": a.get("reason", "")},
                                    f"Move {d.title} to {stage}")}

    if intent == "report":
        f = sales.forecast(db, uid)
        if not f["currencies"]:
            return {"intent": intent, "kind": "report", "items": [], "data": f,
                    "reply": "There are no deals in the pipeline yet."}
        parts = []
        for r in f["currencies"]:
            fm = lambda v, c=r["currency"]: sales_rules.fmt_money(v, c)  # noqa: E731
            parts.append(f"{r['open_deals']} open deal(s) worth {fm(r['open_pipeline'])}, weighted forecast "
                         f"{fm(r['weighted'])}; won this month {fm(r['won_this_month'])} from "
                         f"{r['won_deals_this_month']} deal(s)")
        return {"intent": intent, "kind": "report", "items": [], "data": f, "reply": ". ".join(parts) + "."}

    if intent == "not_replied":
        awaiting_us = inbox.list_conversations(db, uid, status="awaiting")
        silent = [t for t in tasks.list_tasks(db, uid, scope="open") if t["origin"] == "automation"
                  and t["kind"] == "follow_up"]
        return {"intent": intent, "kind": "conversations", "items": awaiting_us,
                "reply": f"{len(awaiting_us)} conversation(s) are waiting for our reply"
                + (": " + ", ".join(c["name"] for c in awaiting_us[:5]) if awaiting_us else "")
                + f". {len(silent)} lead(s) have not replied to us (follow-up tasks open)."}

    if intent == "summarize":
        since = t_now - timedelta(hours=24)
        convs = [c for c in inbox.list_conversations(db, uid, limit=50) if c["last_message_at"]
                 and c["last_message_at"] >= since.isoformat()]
        lines = [f"{c['name']}: {c['intent'] or 'message'}, {c['sentiment']}"
                 + (", with a person" if c["mode"] == "human" else "")
                 + (f", {c['drafts']} draft(s) waiting" if c["drafts"] else "") for c in convs[:8]]
        return {"intent": intent, "kind": "conversations", "items": convs,
                "reply": f"{len(convs)} conversation(s) in the last 24 hours. " + "; ".join(lines)
                + ("." if lines else "")}

    if intent == "top":
        rows = sales.top_performers(db, uid)
        return {"intent": intent, "kind": "performers", "items": rows,
                "reply": ("Won this month: " + "; ".join(
                    f"{r['owner']} {r['won']} deal(s), {sales_rules.fmt_money(r['value'], r['currency'])}"
                    for r in rows[:5]) + ".") if rows else "No deals have been won this month yet."}

    if intent == "recommend":
        c = _one_customer(db, uid, a["name"])
        if isinstance(c, dict):
            return c
        rows = [r for r in recommend.refresh(db, uid, c.id) if r["status"] == "open"]
        return {"intent": intent, "kind": "recommendations", "items": rows,
                "reply": (f"For {c.name}: " + "; ".join(f"{r['item']} ({r['reason'].split('.')[0]})"
                                                       for r in rows[:3]) + ".") if rows
                else f"Nothing in your catalog matches what {c.name} has asked about yet."}

    if intent == "tickets":
        scope = "breached" if re.search(r"breach", text, re.I) else "open"
        rows = tasks.list_tickets(db, uid, scope=scope)
        breached = sum(1 for r in rows if r["sla_state"] == "breached")
        risk = sum(1 for r in rows if r["sla_state"] == "at_risk")
        return {"intent": intent, "kind": "tickets", "items": rows,
                "reply": f"{len(rows)} {scope} ticket(s): {breached} past SLA, {risk} at risk."}

    if intent == "pause_automation":
        s.automation_paused, s.paused_by = True, actor_name(user)[:160]
        db.commit()
        from ..services.audit import record

        record(db, "crm.automation_paused", "automatic replies, automations and campaigns paused",
               actor=user.email, user_id=uid)
        return {"intent": intent, "done": True, "items": [],
                "undo": {"type": "resume", "label": "Resume automatic replies"},
                "reply": "Paused. The AI will not reply on its own, automation rules and campaigns will not run, and "
                         "nothing queued will be sent until you resume. Opt-out requests are still honoured, and new "
                         "messages still arrive in the inbox."}

    if intent == "resume_automation":
        if not s.automation_paused:
            return {"intent": intent, "items": [], "reply": "Automatic replies are not paused."}
        return {"intent": intent, "items": [],
                "reply": f"Resume automatic replies, automations and campaigns (auto-reply mode: {s.auto_reply})? "
                         "Confirm to resume.",
                "confirm": _confirm(uid, "resume", {}, "Resume automatic replies and automations")}

    if intent == "failed_messages":
        rows = (db.query(CrmMessage).filter(CrmMessage.user_id == uid, CrmMessage.status == "failed",
                                            CrmMessage.created_at >= t_now - timedelta(days=7))
                .order_by(CrmMessage.created_at.desc()).limit(50).all())
        convs = {c.id: c for c in db.query(CrmConversation).filter(
            CrmConversation.id.in_({m.conversation_id for m in rows}))} if rows else {}
        names = {c.id: c.name for c in db.query(SupportCustomer).filter(
            SupportCustomer.id.in_({c.customer_id for c in convs.values()}))} if convs else {}
        items = [{"id": m.id, "conversation_id": m.conversation_id,
                  "name": names.get(convs[m.conversation_id].customer_id, "") if m.conversation_id in convs else "",
                  "body": m.body[:160], "error": m.error[:300], "created_at": iso(m.created_at)} for m in rows]
        return {"intent": intent, "kind": "messages", "items": items,
                "reply": f"{len(items)} message(s) failed in the last 7 days"
                + (": " + "; ".join(f"{i['name'] or 'customer'} ({i['error'][:60]})" for i in items[:3]) + "."
                   if items else ".")}

    if intent == "high_priority":
        hot_tickets = {i.customer_id for i in db.query(SupportIssue).filter(
            SupportIssue.user_id == uid, SupportIssue.priority.in_(["critical", "high"]),
            SupportIssue.status.notin_(tasks.CLOSED))}
        hot_leads = {x.customer_id for x in db.query(CallLead).filter(
            CallLead.user_id == uid, CallLead.temperature == "hot",
            CallLead.status.notin_(["won", "lost", "not_interested"]))}
        rows = [c for c in inbox.list_conversations(db, uid, limit=200) if c["status"] != "closed" and (
            c["priority"] in {"critical", "high"} or c["customer_id"] in hot_tickets
            or c["customer_id"] in hot_leads)]
        return {"intent": intent, "kind": "conversations", "items": rows,
                "reply": f"{len(rows)} high-priority customer(s): high-priority chats, urgent tickets or hot leads"
                + (": " + ", ".join(c["name"] for c in rows[:5]) + "." if rows else ".")}

    if intent == "revenue":
        since, label = _period(text, t_now, s)
        won = [d for d in db.query(CrmDeal).filter(CrmDeal.user_id == uid, CrmDeal.stage == "won").all()
               if d.closed_at and aware(d.closed_at) >= since]
        by_cur: dict[str, float] = {}
        for d in won:
            by_cur[d.currency] = by_cur.get(d.currency, 0) + d.value
        money = ", ".join(sales_rules.fmt_money(v, c) for c, v in by_cur.items())
        return {"intent": intent, "kind": "deals", "items": [sales.deal_dict(d) for d in won],
                "data": {"since": iso(since), "by_currency": by_cur},
                "reply": f"Revenue {label}: {money} from {len(won)} won deal(s)." if won else
                f"No deals were marked won {label}, so recorded revenue is 0."}

    if intent == "weekly_report":
        data, summary = reports.weekly(db, uid)
        return {"intent": intent, "kind": "report", "items": [], "data": data, "reply": summary}

    if intent == "export":
        what = {"contacts": "customers", "conversations": "messages", "chats": "messages"}.get(
            a["what"].lower(), a["what"].lower())
        fmt = "xlsx" if re.search(r"\b(excel|xlsx|spreadsheet|sheet)\b", a.get("rest", ""), re.I) else "csv"
        rest = a.get("rest", "")
        since, label = _period(rest, t_now, s) if re.search(r"today|yesterday|week|month|year|days", rest, re.I) \
            else (None, "all time")
        return {"intent": intent, "items": [], "done": True,
                "download": {"kind": what, "format": fmt, "since": iso(since) if since else ""},
                "reply": f"Your {what} export ({label}, {'Excel' if fmt == 'xlsx' else 'CSV'}) is ready to download."}

    if intent == "why_not_converted":
        c = _one_customer(db, uid, a["name"])
        if isinstance(c, dict):
            return c
        return {"intent": intent, "kind": "reasons", "items": [], **_why_not(db, uid, c, t_now)}

    if intent == "follow_up_task":
        c = _one_customer(db, uid, a["name"])
        if isinstance(c, dict):
            return c
        when = sales_rules.parse_when(a.get("when") or "", t_now, s.utc_offset_minutes) if a.get("when") else None
        when = when or t_now + timedelta(hours=24)
        lead = profile_lead(db, uid, c)
        t = tasks.create_task(db, uid, {"title": f"Follow up with {c.name or 'customer'}", "kind": "follow_up",
                                        "due_at": when, "customer_id": c.id, "lead_id": lead.id if lead else None},
                              actor_name(user), origin="voice")
        return {"intent": intent, "kind": "tasks", "items": [tasks.task_dict(t, c)], "done": True,
                "undo": {"type": "cancel_task", "id": t.id, "label": "Cancel this follow-up"},
                "reply": f"Follow-up with {c.name} set for {sales_rules.when_text(when, s.utc_offset_minutes)}."}

    if intent == "schedule_meeting":
        c = _one_customer(db, uid, a["name"])
        if isinstance(c, dict):
            return c
        when = sales_rules.parse_when(a.get("when") or "", t_now, s.utc_offset_minutes) if a.get("when") else None
        if when is None:
            return {"intent": intent, "items": [],
                    "reply": f"When should the {a['kind']} with {c.name} be? For example \"schedule a {a['kind']} with "
                             f"{c.name} tomorrow at 4 pm\"."}
        appt = appointments.create_appointment(db, uid, {"customer_id": c.id, "kind": a["kind"].lower(),
                                                         "starts_at": when}, actor_name(user))
        return {"intent": intent, "kind": "appointments", "items": [appt], "done": True,
                "undo": {"type": "cancel_appointment", "id": appt["id"], "label": "Cancel this appointment"},
                "reply": f"{a['kind'].title()} with {c.name} booked for "
                         f"{sales_rules.when_text(when, s.utc_offset_minutes)}. Nothing was sent to the customer; "
                         "confirm it with them in the chat."}

    if intent == "transfer":
        c = _one_customer(db, uid, a["name"])
        if isinstance(c, dict):
            return c
        conv = (db.query(CrmConversation).filter(CrmConversation.user_id == uid, CrmConversation.customer_id == c.id)
                .order_by(CrmConversation.last_message_at.desc()).first())
        if conv is None:
            return {"intent": intent, "items": [], "reply": f"There is no chat with {c.name} to transfer."}
        if conv.mode == "human":
            return {"intent": intent, "items": [], "reply": f"{c.name}'s chat is already with a person."}
        inbox.set_mode(db, conv, "human", actor_name(user))
        return {"intent": intent, "items": [], "done": True,
                "undo": {"type": "set_mode", "conversation_id": conv.id, "mode": "ai",
                         "label": "Give the chat back to the AI"},
                "reply": f"{c.name}'s chat is now with a person; the AI has stopped replying there."}

    if intent == "call_customer":
        c = _one_customer(db, uid, a["name"])
        if isinstance(c, dict):
            return c
        when = None
        if a.get("when") and a["when"].lower() != "now":
            when = sales_rules.parse_when(a["when"], t_now, s.utc_offset_minutes)
        try:
            pre = profile.call_customer(db, uid, c, "sales" if profile_lead(db, uid, c) else "follow_up", when,
                                        False, actor_name(user))
        except CrmError as exc:
            return {"intent": intent, "items": [], "reply": f"I can't call {c.name} now. {exc}"}
        purpose = "sales" if profile_lead(db, uid, c) else "follow_up"
        return {"intent": intent, "items": [], "reply": pre["summary"] + " Confirm to queue the call.",
                "confirm": _confirm(uid, "call", {"customer_id": c.id, "purpose": purpose,
                                                  "when": when.isoformat() if when else ""},
                                    f"AI call to {c.name}")}

    return {"intent": "unknown", "reply": HELP, "items": []}  # pragma: no cover


def profile_lead(db: Session, uid: str, c: SupportCustomer) -> CallLead | None:
    return (db.query(CallLead).filter(CallLead.user_id == uid, CallLead.customer_id == c.id,
                                      CallLead.status.notin_(["won", "lost", "not_interested"]))
            .order_by(CallLead.created_at.desc()).first())


def _why_not(db: Session, uid: str, c: SupportCustomer, t_now: datetime) -> dict:
    """Signals from the records that explain a stalled lead. Stated as signals, never as a certain cause."""
    reasons: list[str] = []
    if c.opted_out_at:
        reasons.append("They opted out of messages.")
    leads = (db.query(CallLead).filter(CallLead.user_id == uid, CallLead.customer_id == c.id)
             .order_by(CallLead.created_at.desc()).all())
    lead = leads[0] if leads else None
    if lead is None:
        reasons.append("There is no lead for them, so no sales follow-up was tracked.")
    else:
        if lead.status == "won":
            return {"reply": f"{c.name} did convert: their lead is marked won.", "data": {"status": "won"}}
        req = loads(lead.requirements, {})
        missing = [understanding.LABELS[f].lower() for f in understanding.ASK_ORDER if not req.get(f)]
        if missing:
            reasons.append("We never collected their " + ", ".join(missing) + ".")
        reasons.append(f"Lead is {lead.temperature} (score {lead.score}/100), status {lead.status.replace('_', ' ')}.")
    deals = db.query(CrmDeal).filter(CrmDeal.user_id == uid, CrmDeal.customer_id == c.id).all()
    for d in deals:
        if d.stage == "lost":
            reasons.append(f"Deal \"{d.title}\" was lost: {d.lost_reason or 'no reason recorded'}.")
        elif d.stage not in {"won"} and (t_now - aware(d.updated_at)).days >= 7:
            reasons.append(f"Deal \"{d.title}\" has been in {d.stage} for {(t_now - aware(d.updated_at)).days} days "
                           "without an update.")
    if lead is not None and not deals:
        reasons.append("No deal or proposal was created for them.")
    issues = db.query(SupportIssue).filter(SupportIssue.user_id == uid, SupportIssue.customer_id == c.id,
                                           SupportIssue.status.notin_(tasks.CLOSED)).all()
    if issues:
        reasons.append(f"They have {len(issues)} unresolved ticket(s), e.g. \"{issues[0].title}\".")
    convs = [x.id for x in db.query(CrmConversation.id).filter(CrmConversation.customer_id == c.id)]
    if convs:
        last = (db.query(CrmMessage).filter(CrmMessage.conversation_id.in_(convs),
                                            CrmMessage.direction.in_(["in", "out"]),
                                            CrmMessage.status.notin_(["draft", "discarded"]))
                .order_by(CrmMessage.created_at.desc()).first())
        if last is not None:
            days = (t_now - aware(last.created_at)).days
            if last.direction == "in":
                reasons.append(f"Their last message ({days} day(s) ago) is still waiting for our reply.")
            elif days >= 2:
                reasons.append(f"They have not replied for {days} day(s) since our last message.")
        drafts = db.query(CrmMessage).filter(CrmMessage.conversation_id.in_(convs),
                                             CrmMessage.status == "draft").count()
        if drafts:
            reasons.append(f"{drafts} AI draft repl(ies) to them were never reviewed or sent.")
        sentiments = {x.sentiment for x in db.query(CrmConversation).filter(CrmConversation.id.in_(convs))}
        if sentiments & {"negative", "angry"}:
            reasons.append("The conversation tone was negative.")
    else:
        reasons.append("We have no WhatsApp conversation with them.")
    no_show = db.query(CallAppointment).filter(CallAppointment.user_id == uid, CallAppointment.customer_id == c.id,
                                               CallAppointment.status == "no_show").count()
    if no_show:
        reasons.append(f"They missed {no_show} appointment(s).")
    open_tasks = db.query(CrmTask).filter(CrmTask.user_id == uid, CrmTask.customer_id == c.id,
                                          CrmTask.status == "open", CrmTask.due_at < t_now).count()
    if open_tasks:
        reasons.append(f"{open_tasks} follow-up task(s) for them are overdue.")
    return {"reply": f"Signals from the records for {c.name} (not a certain cause): " + " ".join(reasons),
            "data": {"reasons": reasons}}


async def _execute(db: Session, user: User, token: str) -> dict:
    p = _pending.pop(token, None)
    if p is None or p["expires"] < time.time() or p["user_id"] != user.id:
        return {"intent": "confirm", "reply": "That confirmation expired or was already used. Ask again.",
                "items": []}
    if p["action"] == "send":
        conv = inbox.get_conversation(db, user.id, p["args"]["conversation_id"])
        msg = await inbox.send(db, conv, p["args"]["body"], actor_name(user), ai={"origin": "command"})
        state = {"sandbox": "saved in the sandbox (WhatsApp is not connected, so nothing was sent)",
                 "failed": f"not delivered: {msg.error}"}.get(msg.status, "sent")
        return {"intent": "send_follow_up", "done": msg.status not in {"failed"}, "items": [],
                "reply": f"Follow-up {state}."}
    if p["action"] == "deal_stage":
        d = sales.get_deal(db, user.id, p["args"]["deal_id"])
        before = {"type": "deal_stage", "id": d.id, "stage": d.stage, "lost_reason": d.lost_reason,
                  "label": f"Move back to {d.stage}"}
        out = sales.update_deal(db, d, {"stage": p["args"]["stage"], "lost_reason": p["args"]["reason"]})
        return {"intent": "deal_stage", "done": True, "items": [out], "undo": before,
                "reply": f"\"{out['title']}\" is now {out['stage']}."}
    if p["action"] == "resume":
        s = get_settings(db, user.id)
        s.automation_paused, s.paused_by = False, ""
        db.commit()
        from ..services.audit import record

        record(db, "crm.automation_resumed", "automatic replies and automations resumed", actor=user.email,
               user_id=user.id)
        return {"intent": "resume_automation", "done": True, "items": [],
                "reply": "Automatic replies and automations are running again (within your auto-reply setting)."}
    if p["action"] == "call":
        c = profile.get_customer(db, user.id, p["args"]["customer_id"])
        _resolved.set(c.id)
        when = aware(datetime.fromisoformat(p["args"]["when"])) if p["args"].get("when") else None
        out = profile.call_customer(db, user.id, c, p["args"]["purpose"], when, True, actor_name(user))
        call = out["call"]
        return {"intent": "call_customer", "done": True, "items": [call],
                "reply": f"Call to {c.name or 'the customer'} queued ({call['status']}). {out['note']}"}
    raise CrmError("Unknown action")  # pragma: no cover


async def jarvis_answer(db: Session, user: User, text: str) -> dict | None:
    """JARVIS answers read-only CRM questions from real records; actions open the CRM assistant to be confirmed."""
    if not CRM_WORDS.search(text or ""):
        return None
    parsed = parse(text)
    if parsed is None or parsed[0] == "help":
        return None
    nav = [{"type": "navigate", "view": "crm", "tab": "assistant", "command": text}]
    if parsed[0] in {"create_lead", "callback", "send_follow_up", "deal_stage", "pause_automation",
                     "resume_automation", "follow_up_task", "schedule_meeting", "transfer", "call_customer", "export"}:
        return {"intent": f"crm_{parsed[0]}", "category": "app", "actions": nav, "sources": [],
                "reply": "Opening the CRM assistant so you can review and confirm that."}
    res = await run(db, user, text)
    return {"intent": f"crm_{res['intent']}", "category": "app", "reply": res["reply"], "actions": nav,
            "sources": []}
