"""Voice / text CRM commands. Each command is a fixed pattern mapped to a workspace-scoped query or action. Nothing
here builds SQL from text or runs arbitrary code. Actions that message a customer or close a deal return a
preview plus a one-time confirmation token (valid 5 minutes) and only run when that token comes back."""
from __future__ import annotations

import re
import secrets
import time
from datetime import timedelta

from sqlalchemy.orm import Session

from ..models import CallLead, CrmConversation, CrmDeal, SupportCustomer, User, loads
from ..support import sales as sales_rules
from . import inbox, recommend, sales, tasks
from .core import CrmError, actor_name, get_settings, local, now

CONFIRM_TTL = 300
_pending: dict[str, dict] = {}

HELP = ("Try: \"show today's leads\", \"find customers interested in 2BHK\", \"show pending tasks\", "
        "\"create a lead for Priya Sharma phone +91 98765 43210 interested in villa\", \"schedule a callback with "
        "Rahul tomorrow at 5 pm\", \"send a follow-up to Priya\", \"sales report\", \"who has not replied\", "
        "\"summarize today's conversations\", \"top performers\", \"recommend products for Priya\", "
        "\"show open tickets\", \"mark deal Sharma villa as won\".")

NAME = r"(?P<name>[a-zऀ-ॿ][a-zऀ-ॿ .'-]{0,60}?)"
COMMANDS: list[tuple[str, re.Pattern]] = [
    ("help", re.compile(r"^(?:crm )?(?:help|what can (?:the )?crm do|crm commands)\??$", re.I)),
    ("create_lead", re.compile(rf"^(?:please )?(?:create|add|new)(?: a)? lead (?:for |named |called )?{NAME}"
                               r"(?:,?\s+(?:phone|number|mobile)\s+(?P<phone>\+?[\d][\d \-]{7,18}))?"
                               r"(?:,?\s+(?:interested in|for)\s+(?P<interest>.+?))?\.?$", re.I)),
    ("callback", re.compile(rf"^(?:please )?schedule (?:a )?(?:call ?back|callback|call|follow[- ]?up call) "
                            rf"(?:for|with) {NAME}(?:\s+(?P<when>(?:today|tonight|tomorrow|day after tomorrow|on |"
                            r"at |next |this |in |monday|tuesday|wednesday|thursday|friday|saturday|sunday).*))?"
                            r"\.?$", re.I)),
    ("send_follow_up", re.compile(rf"^(?:please )?send (?:a )?follow[- ]?up(?: message)? to {NAME}\.?$", re.I)),
    ("deal_stage", re.compile(r"^(?:please )?(?:mark|move) (?:the )?deal (?P<deal>.+?) (?:as|to) "
                              r"(?P<stage>won|lost|new|qualified|proposal|negotiation)"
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
CRM_WORDS = re.compile(r"\b(lead|leads|deal|deals|customer|customers|pipeline|whatsapp|callback|call back|"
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
    found = find_customers(db, user_id, name)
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
async def run(db: Session, user: User, text: str, confirm: str = "") -> dict:
    if confirm:
        return await _execute(db, user, confirm)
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

    return {"intent": "unknown", "reply": HELP, "items": []}  # pragma: no cover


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
        out = sales.update_deal(db, d, {"stage": p["args"]["stage"], "lost_reason": p["args"]["reason"]})
        return {"intent": "deal_stage", "done": True, "items": [out],
                "reply": f"\"{out['title']}\" is now {out['stage']}."}
    raise CrmError("Unknown action")  # pragma: no cover


async def jarvis_answer(db: Session, user: User, text: str) -> dict | None:
    """JARVIS answers read-only CRM questions from real records; actions open the CRM assistant to be confirmed."""
    if not CRM_WORDS.search(text or ""):
        return None
    parsed = parse(text)
    if parsed is None or parsed[0] == "help":
        return None
    nav = [{"type": "navigate", "view": "crm", "tab": "assistant", "command": text}]
    if parsed[0] in {"create_lead", "callback", "send_follow_up", "deal_stage"}:
        return {"intent": f"crm_{parsed[0]}", "category": "app", "actions": nav, "sources": [],
                "reply": "Opening the CRM assistant so you can review and confirm that."}
    res = await run(db, user, text)
    return {"intent": f"crm_{res['intent']}", "category": "app", "reply": res["reply"], "actions": nav,
            "sources": []}
