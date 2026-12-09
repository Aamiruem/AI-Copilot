"""WhatsApp campaigns: one approved template to a segment of customers who opted in to WhatsApp and have not opted
out. Starting a campaign needs confirmation; the CRM worker sends at most `per_minute` messages a minute and re-checks
consent for every recipient just before sending. Without WhatsApp credentials every message is stored as 'sandbox'
(not sent), and the campaign says so."""
from __future__ import annotations

import logging
import re
from datetime import timedelta

from sqlalchemy.orm import Session

from ..models import CrmCampaign, CrmCampaignRecipient, CrmMessage, SupportCustomer, dumps, iso, loads
from ..support.service import mask_phone
from . import whatsapp
from .core import CrmError, now
from .profile import matches_filters

log = logging.getLogger("copilot.crm.campaigns")
SEGMENT_KEYS = {"lifecycle", "tag", "owner", "location", "category"}


def _eligible(c: SupportCustomer) -> str:
    """'' if the customer may receive a template, else why not."""
    if c.opted_out_at:
        return "opted out"
    if "whatsapp" not in loads(c.channels, []):
        return "no WhatsApp opt-in"
    if not c.phone:
        return "no phone number"
    return ""


def _in_segment(c: SupportCustomer, seg: dict) -> bool:
    if not matches_filters(c, lifecycle=seg.get("lifecycle", ""), tag=seg.get("tag", ""), owner=seg.get("owner", "")):
        return False
    if seg.get("location") and seg["location"].lower() not in c.location.lower():
        return False
    return not (seg.get("category") and seg["category"].lower() != c.category.lower())


def audience(db: Session, user_id: str, segment: dict) -> dict:
    rows = db.query(SupportCustomer).filter(SupportCustomer.user_id == user_id).all()
    included, excluded = [], {}
    for c in rows:
        if not _in_segment(c, segment):
            continue
        why = _eligible(c)
        if why:
            excluded[why] = excluded.get(why, 0) + 1
        else:
            included.append(c)
    return {"customers": included, "count": len(included), "excluded": excluded,
            "sample": [{"name": c.name or "(no name)", "phone": mask_phone(c.phone)} for c in included[:8]]}


def campaign_dict(db: Session, c: CrmCampaign) -> dict:
    stats: dict[str, int] = {}
    for (status,) in db.query(CrmCampaignRecipient.status).filter(CrmCampaignRecipient.campaign_id == c.id):
        stats[status] = stats.get(status, 0) + 1
    ids = [m for (m,) in db.query(CrmCampaignRecipient.message_id).filter(
        CrmCampaignRecipient.campaign_id == c.id, CrmCampaignRecipient.message_id.is_not(None))]
    delivery: dict[str, int] = {}
    if ids:
        for (status,) in db.query(CrmMessage.status).filter(CrmMessage.id.in_(ids)):
            delivery[status] = delivery.get(status, 0) + 1
    return {"id": c.id, "name": c.name, "template": c.template, "language": c.language, "params": loads(c.params, []),
            "segment": loads(c.segment, {}), "status": c.status, "per_minute": c.per_minute,
            "approved_by": c.approved_by, "started_at": iso(c.started_at), "finished_at": iso(c.finished_at),
            "created_at": iso(c.created_at), "recipients": stats, "delivery": delivery,
            "mode": "live" if whatsapp.configured() else "sandbox"}


def get_campaign(db: Session, user_id: str, campaign_id: str) -> CrmCampaign:
    c = db.get(CrmCampaign, campaign_id)
    if c is None or c.user_id != user_id:
        raise CrmError("Campaign not found", 404)
    return c


def list_campaigns(db: Session, user_id: str) -> list[dict]:
    rows = db.query(CrmCampaign).filter(CrmCampaign.user_id == user_id).order_by(CrmCampaign.created_at.desc()).all()
    return [campaign_dict(db, c) for c in rows]


def _clean_segment(seg: dict | None) -> dict:
    return {k: str(v).strip()[:80] for k, v in (seg or {}).items() if k in SEGMENT_KEYS and str(v or "").strip()}


def _validated(data: dict) -> dict:
    name = str(data.get("name") or "").strip()[:120]
    if not name:
        raise CrmError("Give the campaign a name.")
    template = str(data.get("template") or "").strip()
    if not re.fullmatch(r"[a-z0-9_]{1,120}", template):
        raise CrmError("Use the approved WhatsApp template's exact name (lowercase letters, digits, underscores).")
    try:
        per_minute = max(1, min(int(data.get("per_minute") or 20), 60))
    except (TypeError, ValueError) as exc:
        raise CrmError("per_minute must be a number.") from exc
    return {"name": name, "template": template, "language": str(data.get("language") or "en")[:10],
            "params": dumps([str(p)[:200] for p in (data.get("params") or [])][:10]),
            "segment": dumps(_clean_segment(data.get("segment"))), "per_minute": per_minute}


def create_campaign(db: Session, user_id: str, data: dict) -> dict:
    c = CrmCampaign(user_id=user_id, status="draft", **_validated(data))
    db.add(c)
    db.commit()
    return campaign_dict(db, c)


def update_campaign(db: Session, c: CrmCampaign, data: dict) -> dict:
    if c.status != "draft":
        raise CrmError("Only a draft campaign can be edited.", 409)
    merged = {"name": c.name, "template": c.template, "language": c.language, "params": loads(c.params, []),
              "segment": loads(c.segment, {}), "per_minute": c.per_minute,
              **{k: v for k, v in data.items() if v is not None}}
    for k, v in _validated(merged).items():
        setattr(c, k, v)
    db.commit()
    return campaign_dict(db, c)


def preview(db: Session, c: CrmCampaign) -> dict:
    a = audience(db, c.user_id, loads(c.segment, {}))
    return {"count": a["count"], "excluded": a["excluded"], "sample": a["sample"],
            "per_minute": c.per_minute, "minutes": -(-a["count"] // c.per_minute) if a["count"] else 0,
            "mode": "live" if whatsapp.configured() else "sandbox",
            "note": ("Only customers who opted in to WhatsApp and have not opted out are included. "
                     + ("" if whatsapp.configured() else "WhatsApp is not connected: messages will be stored as "
                        "sandbox and NOT sent."))}


def start(db: Session, c: CrmCampaign, confirm: bool, actor: str) -> dict:
    if c.status != "draft":
        raise CrmError("This campaign has already been started.", 409)
    a = audience(db, c.user_id, loads(c.segment, {}))
    if not a["count"]:
        raise CrmError("No opted-in customers match this segment.")
    if not confirm:
        return {"confirm_required": True, **preview(db, c),
                "summary": f"Send template '{c.template}' to {a['count']} opted-in customer(s), "
                           f"{c.per_minute} per minute?"}
    for cust in a["customers"]:
        db.add(CrmCampaignRecipient(campaign_id=c.id, user_id=c.user_id, customer_id=cust.id, status="pending"))
    c.status, c.started_at, c.approved_by = "sending", now(), actor[:160]
    db.commit()
    from ..services.audit import record

    record(db, "crm.campaign", f"started campaign '{c.name}' ({c.template}) to {a['count']} recipients", actor,
           c.user_id)
    return campaign_dict(db, c)


def stop(db: Session, c: CrmCampaign, actor: str) -> dict:
    if c.status != "sending":
        raise CrmError("Only a sending campaign can be stopped.", 409)
    c.status, c.finished_at = "stopped", now()
    db.query(CrmCampaignRecipient).filter(CrmCampaignRecipient.campaign_id == c.id,
                                          CrmCampaignRecipient.status == "pending") \
        .update({"status": "skipped", "error": f"campaign stopped by {actor}"[:500]}, synchronize_session=False)
    db.commit()
    return campaign_dict(db, c)


def _params(raw: list[str], customer: SupportCustomer) -> list[str]:
    first = (customer.name or "there").split(" ")[0]
    return [p.replace("{name}", first).replace("{customer_name}", customer.name or first)
            .replace("{company}", customer.company or "") for p in raw]


async def process(db: Session) -> int:
    """Send the next batch of every sending campaign, within its per-minute rate."""
    from .inbox import conversation_for, send

    from ..models import CrmSettings

    paused = {u for (u,) in db.query(CrmSettings.user_id).filter(CrmSettings.automation_paused.is_(True))}
    sent = 0
    for c in db.query(CrmCampaign).filter(CrmCampaign.status == "sending").all():
        if c.user_id in paused:
            continue
        recent = db.query(CrmCampaignRecipient).filter(CrmCampaignRecipient.campaign_id == c.id,
                                                       CrmCampaignRecipient.status.in_(["sent", "sandbox", "failed"]),
                                                       CrmCampaignRecipient.updated_at >= now() - timedelta(seconds=60)) \
            .count()
        budget = max(0, c.per_minute - recent)
        batch = (db.query(CrmCampaignRecipient).filter(CrmCampaignRecipient.campaign_id == c.id,
                                                       CrmCampaignRecipient.status == "pending")
                 .limit(budget).all()) if budget else []
        for r in batch:
            customer = db.get(SupportCustomer, r.customer_id)
            why = _eligible(customer) if customer else "customer deleted"
            if why:  # consent may have changed since the campaign started
                r.status, r.error, r.updated_at = "skipped", why, now()
                db.commit()
                continue
            conv = conversation_for(db, c.user_id, customer, "whatsapp")
            db.commit()
            try:
                msg = await send(db, conv, "", f"campaign: {c.name}",
                                 template={"name": c.template, "language": c.language,
                                           "params": _params(loads(c.params, []), customer)},
                                 ai={"campaign_id": c.id})
                r.message_id, r.status, r.error = msg.id, msg.status if msg.status in {"sent", "sandbox"} \
                    else "failed", msg.error[:500]
            except CrmError as exc:
                r.status, r.error = "skipped", str(exc)[:500]
            r.updated_at = now()
            db.commit()
            sent += 1
        if not db.query(CrmCampaignRecipient.id).filter(CrmCampaignRecipient.campaign_id == c.id,
                                                        CrmCampaignRecipient.status == "pending").first():
            c.status, c.finished_at = "done", now()
            db.commit()
    return sent
