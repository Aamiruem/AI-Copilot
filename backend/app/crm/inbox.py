"""WhatsApp inbox: receive (idempotent), send within the rules (opt-out, 24-hour window, approved templates), AI
drafts awaiting approval, human takeover, internal notes and delivery statuses."""
from __future__ import annotations

import logging

from sqlalchemy.orm import Session

from ..config import settings
from ..models import CrmConversation, CrmMessage, SupportCustomer, SupportIssue, User, dumps, iso, loads
from ..services.notifications import notify
from ..support.service import SupportError, mask_phone, normalize_phone, upsert_customer
from . import whatsapp
from .core import CrmError, now

log = logging.getLogger("copilot.crm")
STATUS_ORDER = ["sending", "sent", "delivered", "read"]
CLOSED_TICKET = {"resolved", "closed", "dismissed"}


# ------------------------------------------------------------------ serialisers
def message_dict(m: CrmMessage) -> dict:
    return {"id": m.id, "conversation_id": m.conversation_id, "direction": m.direction, "kind": m.kind,
            "body": m.body, "media": loads(m.media, {}), "status": m.status, "author": m.author,
            "ai": loads(m.ai, {}), "error": m.error, "created_at": iso(m.created_at)}


def conversation_dict(c: CrmConversation, customer: SupportCustomer | None = None, last: CrmMessage | None = None,
                      drafts: int = 0) -> dict:
    return {"id": c.id, "customer_id": c.customer_id, "channel": c.channel,
            "contact": mask_phone(c.contact), "name": (customer.name if customer else "") or mask_phone(c.contact),
            "status": c.status, "mode": c.mode, "assignee": c.assignee, "intent": c.intent,
            "sentiment": c.sentiment, "priority": c.priority, "unread": c.unread,
            "last_inbound_at": iso(c.last_inbound_at), "last_message_at": iso(c.last_message_at),
            "window_open": whatsapp.window_open(c.last_inbound_at),
            "opted_out": bool(customer and customer.opted_out_at),
            "consent": bool(customer and "whatsapp" in loads(customer.channels, [])),
            "last_message": ({"body": last.body[:160], "direction": last.direction, "status": last.status}
                             if last else None),
            "drafts": drafts, "created_at": iso(c.created_at)}


# ------------------------------------------------------------------ routing
def route_user(db: Session, phone_number_id: str) -> str | None:
    """Which workspace owns an incoming WhatsApp number: the one that claimed it, else (for the platform's own
    number) the super admin."""
    from ..models import CrmSettings

    if phone_number_id:
        claim = db.query(CrmSettings).filter(CrmSettings.wa_phone_number_id == phone_number_id).first()
        if claim:
            return claim.user_id
    if phone_number_id and phone_number_id == settings.whatsapp_phone_number_id:
        owner = db.query(User).filter(User.role == "super_admin").order_by(User.created_at).first()
        return owner.id if owner else None
    return None


def get_conversation(db: Session, user_id: str, conversation_id: str) -> CrmConversation:
    c = db.get(CrmConversation, conversation_id)
    if c is None or c.user_id != user_id:
        raise CrmError("Conversation not found", 404)
    return c


def conversation_for(db: Session, user_id: str, customer: SupportCustomer, channel: str) -> CrmConversation:
    conv = (db.query(CrmConversation).filter(CrmConversation.user_id == user_id,
                                             CrmConversation.customer_id == customer.id,
                                             CrmConversation.channel == channel)
            .order_by(CrmConversation.last_message_at.desc()).first())
    if conv is None:
        conv = CrmConversation(user_id=user_id, customer_id=customer.id, channel=channel, contact=customer.phone)
        db.add(conv)
        db.flush()
    elif conv.status == "closed":
        conv.status, conv.mode = "open", "ai"
    return conv


# ------------------------------------------------------------------ receive
async def receive(db: Session, user_id: str, *, phone: str, text: str, name: str = "", kind: str = "text",
                  media: dict | None = None, provider_id: str = "", channel: str = "whatsapp") -> dict:
    """Store an incoming message once (webhooks are retried) and let the AI agent handle it."""
    if provider_id and db.query(CrmMessage.id).filter(CrmMessage.user_id == user_id,
                                                      CrmMessage.provider_message_id == provider_id).first():
        return {"duplicate": True}
    try:
        phone = normalize_phone(phone)
    except SupportError as exc:
        raise CrmError(str(exc)) from exc
    if kind == "audio" and not text.strip():  # a voice note: transcribe it when credentials allow
        from .media import voice_text

        text, media = await voice_text(kind, media or {}, channel)
    customer = upsert_customer(db, user_id, {"phone": phone, "name": name} if name else {"phone": phone})
    conv = conversation_for(db, user_id, customer, channel)
    msg = CrmMessage(conversation_id=conv.id, user_id=user_id, direction="in", kind=kind, body=text[:8000],
                     media=dumps(media or {}), status="received", provider_message_id=provider_id[:160],
                     author="customer")
    db.add(msg)
    t = now()
    conv.last_inbound_at = conv.last_message_at = t
    conv.unread += 1
    if conv.status == "pending":
        conv.status = "open"
    db.commit()

    from . import agent

    from . import automation

    try:
        result = await agent.handle(db, conv, msg, customer)
    finally:  # rules run even if the AI step failed; they never break receiving
        payload = automation.message_payload(db, conv, msg, customer)
        automation.fire_safe(db, user_id, "message_received", payload, msg.id)
        if kind == "audio":
            automation.fire_safe(db, user_id, "voice_note_received", payload, msg.id)
    return {"duplicate": False, "conversation_id": conv.id, "message_id": msg.id, **result}


# ------------------------------------------------------------------ send
def send_block_reason(conv: CrmConversation, customer: SupportCustomer | None, template: str = "") -> str:
    """Why a message may not go out right now ('' when it may)."""
    if customer and customer.opted_out_at:
        return "This customer opted out of WhatsApp messages."
    if conv.channel == "whatsapp" and not template and not whatsapp.window_open(conv.last_inbound_at):
        return ("The 24-hour reply window is closed. Only an approved WhatsApp template can be sent now, and only "
                "to a customer who has opted in.")
    if template and not (customer and "whatsapp" in loads(customer.channels, [])):
        return "Templates go only to customers who opted in to WhatsApp. Record their consent first."
    return ""


async def _deliver(db: Session, msg: CrmMessage, conv: CrmConversation, template: dict | None = None) -> None:
    """Send through the Cloud API, or mark it as a sandbox message (never sent) when WhatsApp is not connected."""
    if conv.channel != "whatsapp" or not whatsapp.configured():
        msg.status = "sandbox"
        db.commit()
        return
    try:
        if template:
            pid = await whatsapp.send_template(conv.contact, template["name"], template.get("language") or "en",
                                               template.get("params") or [])
        else:
            pid = await whatsapp.send_text(conv.contact, msg.body)
        msg.provider_message_id, msg.status, msg.error = pid[:160], "sent", ""
    except whatsapp.WhatsAppError as exc:
        msg.status, msg.error = "failed", str(exc)[:1000]
        log.warning("WhatsApp send failed: %s", exc)
    db.commit()


def _first_response(db: Session, conv: CrmConversation) -> None:
    if not conv.customer_id:
        return
    open_ticket = (db.query(SupportIssue).filter(SupportIssue.user_id == conv.user_id,
                                                 SupportIssue.customer_id == conv.customer_id,
                                                 SupportIssue.first_response_at.is_(None),
                                                 SupportIssue.status.notin_(CLOSED_TICKET)).all())
    for issue in open_ticket:
        issue.first_response_at = now()


async def send(db: Session, conv: CrmConversation, body: str, author: str, *, template: dict | None = None,
               ai: dict | None = None) -> CrmMessage:
    customer = db.get(SupportCustomer, conv.customer_id) if conv.customer_id else None
    body = (body or "").strip()
    if not body and not template:
        raise CrmError("Write a message first.")
    reason = send_block_reason(conv, customer, (template or {}).get("name", ""))
    if reason:
        raise CrmError(reason, 409)
    text = body or f"[template {template['name']}] " + " | ".join(template.get("params") or [])
    msg = CrmMessage(conversation_id=conv.id, user_id=conv.user_id, direction="out",
                     kind="template" if template else "text", body=text[:4096], status="sending", author=author[:160],
                     ai=dumps(ai or {}))
    db.add(msg)
    conv.last_message_at, conv.unread = now(), 0
    _first_response(db, conv)
    db.commit()
    await _deliver(db, msg, conv, template)
    return msg


def get_message(db: Session, user_id: str, message_id: str) -> CrmMessage:
    m = db.get(CrmMessage, message_id)
    if m is None or m.user_id != user_id:
        raise CrmError("Message not found", 404)
    return m


async def approve_draft(db: Session, msg: CrmMessage, author: str, body: str | None = None) -> CrmMessage:
    """Send an AI draft (optionally edited). Claims the draft first so a double click never sends twice."""
    conv = db.get(CrmConversation, msg.conversation_id)
    customer = db.get(SupportCustomer, conv.customer_id) if conv.customer_id else None
    reason = send_block_reason(conv, customer)
    if reason:
        raise CrmError(reason, 409)
    claimed = (db.query(CrmMessage).filter(CrmMessage.id == msg.id, CrmMessage.status == "draft")
               .update({"status": "sending"}, synchronize_session=False))
    db.commit()
    if claimed != 1:
        raise CrmError("This draft was already sent or discarded.", 409)
    db.refresh(msg)
    info = loads(msg.ai, {})
    if body is not None and body.strip() and body.strip() != msg.body:
        info["edited_by"] = author[:160]
        msg.body = body.strip()[:4096]
    info["approved_by"] = author[:160]
    msg.ai, msg.created_at = dumps(info), now()
    conv.last_message_at, conv.unread = now(), 0
    _first_response(db, conv)
    db.commit()
    await _deliver(db, msg, conv)
    return msg


def discard_draft(db: Session, msg: CrmMessage, author: str) -> None:
    if msg.status != "draft":
        raise CrmError("Only drafts can be discarded.", 409)
    info = loads(msg.ai, {})
    info["discarded_by"] = author[:160]
    msg.status, msg.ai = "discarded", dumps(info)
    db.commit()


def add_note(db: Session, conv: CrmConversation, body: str, author: str) -> CrmMessage:
    if not body.strip():
        raise CrmError("Write a note first.")
    msg = CrmMessage(conversation_id=conv.id, user_id=conv.user_id, direction="note", body=body.strip()[:4000],
                     status="note", author=author[:160])
    db.add(msg)
    db.commit()
    return msg


def set_mode(db: Session, conv: CrmConversation, mode: str, actor: str) -> None:
    if mode not in {"ai", "human"}:
        raise CrmError("mode must be ai or human")
    conv.mode = mode
    conv.assignee = actor[:160] if mode == "human" else ""
    db.add(CrmMessage(conversation_id=conv.id, user_id=conv.user_id, direction="note", status="note", author="system",
                      body=f"{actor} took over the conversation." if mode == "human"
                      else f"{actor} handed the conversation back to the AI assistant."))
    db.commit()


def set_status(db: Session, conv: CrmConversation, status: str) -> None:
    if status not in {"open", "pending", "closed"}:
        raise CrmError("status must be open, pending or closed")
    conv.status = status
    db.commit()


def apply_status(db: Session, provider_id: str, status: str, error: str = "") -> bool:
    """Delivery receipts from the Cloud API; they can arrive out of order, so never move backwards."""
    if not provider_id:
        return False
    msg = db.query(CrmMessage).filter(CrmMessage.provider_message_id == provider_id,
                                      CrmMessage.direction == "out").first()
    if msg is None:
        return False
    status = "failed" if status in {"failed", "undelivered"} else status
    if status != "failed" and msg.status in STATUS_ORDER and status in STATUS_ORDER \
            and STATUS_ORDER.index(status) <= STATUS_ORDER.index(msg.status):
        return True
    if status in STATUS_ORDER or status == "failed":
        msg.status = status
    if error:
        msg.error = error[:1000]
    db.commit()
    if status == "failed":
        notify(db, msg.user_id, "crm.failed", "A WhatsApp message was not delivered", error[:200], link="crm")
    return True


def list_conversations(db: Session, user_id: str, *, status: str = "", q: str = "", limit: int = 100) -> list[dict]:
    query = db.query(CrmConversation).filter(CrmConversation.user_id == user_id)
    if status == "awaiting":
        query = query.filter(CrmConversation.status != "closed")
    elif status:
        query = query.filter(CrmConversation.status == status)
    convs = query.order_by(CrmConversation.last_message_at.desc()).limit(500).all()
    ids = [c.customer_id for c in convs if c.customer_id]
    customers = {c.id: c for c in db.query(SupportCustomer).filter(SupportCustomer.id.in_(ids)).all()} if ids else {}
    out = []
    needle = q.strip().lower()
    for c in convs:
        cust = customers.get(c.customer_id)
        if needle and needle not in ((cust.name if cust else "") + " " + c.contact).lower():
            continue
        last = (db.query(CrmMessage).filter(CrmMessage.conversation_id == c.id, CrmMessage.status != "discarded",
                                            CrmMessage.direction != "note")
                .order_by(CrmMessage.created_at.desc()).first())
        if status == "awaiting" and not (last and last.direction == "in"):
            continue
        drafts = db.query(CrmMessage).filter(CrmMessage.conversation_id == c.id, CrmMessage.status == "draft").count()
        out.append(conversation_dict(c, cust, last, drafts))
        if len(out) >= limit:
            break
    return out


def thread(db: Session, conv: CrmConversation) -> dict:
    customer = db.get(SupportCustomer, conv.customer_id) if conv.customer_id else None
    msgs = (db.query(CrmMessage).filter(CrmMessage.conversation_id == conv.id, CrmMessage.status != "discarded")
            .order_by(CrmMessage.created_at).limit(500).all())
    drafts = sum(1 for m in msgs if m.status == "draft")
    return {**conversation_dict(conv, customer, msgs[-1] if msgs else None, drafts),
            "messages": [message_dict(m) for m in msgs],
            "send_block": send_block_reason(conv, customer),
            "whatsapp": whatsapp.status(),
            "profile": _panel(db, conv, customer)}


def _panel(db: Session, conv: CrmConversation, customer: SupportCustomer | None) -> dict | None:
    if customer is None:
        return None
    from .profile import panel

    return panel(db, conv.user_id, customer)


def mark_read(db: Session, conv: CrmConversation) -> None:
    conv.unread = 0
    db.commit()


def last_inbound(db: Session, conv: CrmConversation) -> CrmMessage | None:
    return (db.query(CrmMessage).filter(CrmMessage.conversation_id == conv.id, CrmMessage.direction == "in")
            .order_by(CrmMessage.created_at.desc()).first())


def awaiting_reply(conv: CrmConversation, last: CrmMessage | None) -> bool:
    return bool(last and last.direction == "in" and conv.status != "closed")

