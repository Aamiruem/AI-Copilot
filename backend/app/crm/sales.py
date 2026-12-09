"""Leads (shared with the voice agent's CallLead) and the deals pipeline. Forecasts use only entered deal values and
stage probabilities (or a per-deal override): they are arithmetic, not predictions."""
from __future__ import annotations

from datetime import datetime

from sqlalchemy.orm import Session

from ..models import CallLead, CrmDeal, SupportCustomer, dumps, iso, loads
from ..support.leads import lead_dict
from ..support.service import SupportError, mask_phone, normalize_phone, upsert_customer
from .core import CrmError, now

STAGES = [("new", "New lead"), ("contacted", "Contacted"), ("qualified", "Qualified"),
          ("requirements", "Requirement collected"), ("proposal", "Proposal sent"), ("negotiation", "Negotiation"),
          ("won", "Won"), ("lost", "Lost")]
STAGE_IDS = [s for s, _ in STAGES]
PROBABILITY = {"new": 10, "contacted": 15, "qualified": 25, "requirements": 40, "proposal": 50, "negotiation": 75,
               "won": 100, "lost": 0}
LEAD_STATUSES = {"new", "contacted", "qualified", "visit_booked", "follow_up", "won", "lost", "not_interested"}
TEMPERATURES = {"hot", "warm", "cold"}
SOURCES = {"call", "whatsapp", "manual", "web", "import"}


# ------------------------------------------------------------------ leads
def crm_lead_dict(lead: CallLead) -> dict:
    d = lead_dict(lead)
    d.update({"source": lead.source, "owner": lead.owner, "phone": mask_phone(lead.phone)})
    return d


def get_lead(db: Session, user_id: str, lead_id: str) -> CallLead:
    lead = db.get(CallLead, lead_id)
    if lead is None or lead.user_id != user_id:
        raise CrmError("Lead not found", 404)
    return lead


def list_leads(db: Session, user_id: str, *, status: str = "", temperature: str = "", source: str = "",
               q: str = "", since: datetime | None = None, limit: int = 200) -> list[dict]:
    query = db.query(CallLead).filter(CallLead.user_id == user_id)
    if status:
        query = query.filter(CallLead.status == status)
    if temperature:
        query = query.filter(CallLead.temperature == temperature)
    if source:
        query = query.filter(CallLead.source == source)
    if since:
        query = query.filter(CallLead.created_at >= since)
    rows = query.order_by(CallLead.created_at.desc()).limit(1000).all()
    needle = q.strip().lower()
    out = []
    for lead in rows:
        hay = " ".join([lead.name, lead.email, lead.notes, lead.interests, lead.requirements, lead.phone]).lower()
        if needle and needle not in hay:
            continue
        out.append(crm_lead_dict(lead))
        if len(out) >= limit:
            break
    return out


def create_lead(db: Session, user_id: str, data: dict, actor: str) -> dict:
    name = str(data.get("name") or "").strip()
    if not name and not data.get("phone"):
        raise CrmError("A lead needs at least a name or a phone number.")
    try:
        phone = normalize_phone(data["phone"]) if data.get("phone") else ""
    except SupportError as exc:
        raise CrmError(str(exc)) from exc
    if phone:
        dup = db.query(CallLead).filter(CallLead.user_id == user_id, CallLead.phone == phone,
                                        CallLead.status.notin_(["won", "lost", "not_interested"])).first()
        if dup:
            raise CrmError(f"An open lead with this phone already exists ({dup.name or 'unnamed'}).", 409)
    customer = upsert_customer(db, user_id, {"name": name, "phone": phone, "email": data.get("email") or ""}) \
        if (phone or data.get("email")) else None
    source = data.get("source") if data.get("source") in SOURCES else "manual"
    interests = [str(i)[:160] for i in (data.get("interests") or []) if str(i).strip()][:20]
    lead = CallLead(user_id=user_id, customer_id=customer.id if customer else None, name=name[:160], phone=phone,
                    email=str(data.get("email") or "").strip().lower()[:320], source=source,
                    owner=str(data.get("owner") or actor)[:160], notes=str(data.get("notes") or "")[:4000],
                    interests=dumps(interests),
                    temperature=data.get("temperature") if data.get("temperature") in TEMPERATURES else "warm",
                    score=int(data.get("score") or 40), status="new")
    db.add(lead)
    db.commit()
    from .automation import fire_safe, lead_payload

    fire_safe(db, user_id, "lead_created", lead_payload(lead, customer), f"lead:{lead.id}")
    return crm_lead_dict(lead)


def update_lead(db: Session, lead: CallLead, data: dict) -> dict:
    if data.get("status") is not None:
        if data["status"] not in LEAD_STATUSES:
            raise CrmError("Unknown lead status.")
        lead.status = data["status"]
    if data.get("temperature") is not None:
        if data["temperature"] not in TEMPERATURES:
            raise CrmError("temperature must be hot, warm or cold")
        lead.temperature = data["temperature"]
    for k, n in (("owner", 160), ("notes", 4000), ("name", 160)):
        if data.get(k) is not None:
            setattr(lead, k, str(data[k])[:n])
    if data.get("interests") is not None:
        lead.interests = dumps([str(i)[:160] for i in data["interests"]][:20])
    if "next_follow_up_at" in data:
        lead.next_follow_up_at = data["next_follow_up_at"]
    lead.updated_at = now()
    db.commit()
    return crm_lead_dict(lead)


# ------------------------------------------------------------------ deals
def deal_dict(d: CrmDeal, customer: SupportCustomer | None = None) -> dict:
    prob = d.probability if d.probability is not None else PROBABILITY.get(d.stage, 0)
    return {"id": d.id, "customer_id": d.customer_id, "lead_id": d.lead_id, "title": d.title, "value": d.value,
            "currency": d.currency, "stage": d.stage, "probability": prob,
            "probability_source": "override" if d.probability is not None else "stage default",
            "weighted": round(d.value * prob / 100, 2), "expected_close": d.expected_close, "owner": d.owner,
            "notes": d.notes, "lost_reason": d.lost_reason, "position": d.position,
            "customer": {"id": customer.id, "name": customer.name} if customer else None,
            "closed_at": iso(d.closed_at), "created_at": iso(d.created_at), "updated_at": iso(d.updated_at)}


def get_deal(db: Session, user_id: str, deal_id: str) -> CrmDeal:
    d = db.get(CrmDeal, deal_id)
    if d is None or d.user_id != user_id:
        raise CrmError("Deal not found", 404)
    return d


def _check_date(v: str) -> str:
    v = (v or "").strip()
    if v:
        try:
            datetime.strptime(v, "%Y-%m-%d")
        except ValueError as exc:
            raise CrmError("expected_close must be YYYY-MM-DD") from exc
    return v


def _apply_stage(d: CrmDeal, stage: str, lost_reason: str = "") -> None:
    if stage not in STAGE_IDS:
        raise CrmError("Unknown stage.")
    if stage == "lost" and not (lost_reason or d.lost_reason):
        raise CrmError("Say why the deal was lost; it improves future forecasts and coaching.")
    d.stage = stage
    if lost_reason:
        d.lost_reason = lost_reason[:300]
    d.closed_at = now() if stage in {"won", "lost"} else None


def deal_payload(d: CrmDeal, customer: SupportCustomer | None) -> dict:
    from .automation import _customer_fields

    return {**_customer_fields(customer), "deal_id": d.id, "lead_id": d.lead_id, "title": d.title, "value": d.value,
            "currency": d.currency, "owner": d.owner, "lost_reason": d.lost_reason}


def _closed_hook(db: Session, d: CrmDeal, before: str) -> None:
    if d.stage in {"won", "lost"} and d.stage != before:
        from .automation import fire_safe

        customer = db.get(SupportCustomer, d.customer_id) if d.customer_id else None
        if d.stage == "won" and customer is not None and customer.lifecycle in {"lead", "prospect"}:
            customer.lifecycle = "customer"
            db.commit()
        fire_safe(db, d.user_id, f"deal_{d.stage}", deal_payload(d, customer), f"{d.id}:{iso(d.closed_at)}")


def create_deal(db: Session, user_id: str, data: dict, actor: str) -> dict:
    title = str(data.get("title") or "").strip()
    if not title:
        raise CrmError("Give the deal a title.")
    value = float(data.get("value") or 0)
    if value < 0:
        raise CrmError("Deal value cannot be negative.")
    customer_id = data.get("customer_id")
    if customer_id:
        c = db.get(SupportCustomer, customer_id)
        if c is None or c.user_id != user_id:
            raise CrmError("Customer not found", 404)
    lead_id = data.get("lead_id")
    if lead_id:
        lead = get_lead(db, user_id, lead_id)
        customer_id = customer_id or lead.customer_id
    stage = data.get("stage") or "new"
    last = (db.query(CrmDeal.position).filter(CrmDeal.user_id == user_id, CrmDeal.stage == stage)
            .order_by(CrmDeal.position.desc()).first())
    d = CrmDeal(user_id=user_id, customer_id=customer_id, lead_id=lead_id, title=title[:200], value=value,
                currency=str(data.get("currency") or "INR")[:3].upper(), owner=str(data.get("owner") or actor)[:160],
                expected_close=_check_date(data.get("expected_close") or ""), notes=str(data.get("notes") or "")[:4000],
                position=(last[0] + 1) if last else 0)
    _apply_stage(d, stage, data.get("lost_reason") or "")
    if data.get("probability") is not None:
        d.probability = max(0, min(int(data["probability"]), 100))
    db.add(d)
    db.commit()
    _closed_hook(db, d, "")
    return deal_dict(d, db.get(SupportCustomer, customer_id) if customer_id else None)


def update_deal(db: Session, d: CrmDeal, data: dict) -> dict:
    if data.get("title") is not None:
        if not str(data["title"]).strip():
            raise CrmError("Give the deal a title.")
        d.title = str(data["title"]).strip()[:200]
    if data.get("value") is not None:
        if float(data["value"]) < 0:
            raise CrmError("Deal value cannot be negative.")
        d.value = float(data["value"])
    if "probability" in data:
        d.probability = None if data["probability"] is None else max(0, min(int(data["probability"]), 100))
    for k, n in (("owner", 160), ("notes", 4000)):
        if data.get(k) is not None:
            setattr(d, k, str(data[k])[:n])
    if data.get("expected_close") is not None:
        d.expected_close = _check_date(data["expected_close"])
    before = d.stage
    if data.get("stage") is not None and data["stage"] != d.stage:
        _apply_stage(d, data["stage"], data.get("lost_reason") or "")
    d.updated_at = now()
    db.commit()
    _closed_hook(db, d, before)
    return deal_dict(d, db.get(SupportCustomer, d.customer_id) if d.customer_id else None)


def move_deal(db: Session, d: CrmDeal, stage: str, position: int, lost_reason: str = "") -> dict:
    """Drag-and-drop: put the deal at `position` in `stage` and renumber that column."""
    before = d.stage
    if stage != d.stage:
        _apply_stage(d, stage, lost_reason)
    column = (db.query(CrmDeal).filter(CrmDeal.user_id == d.user_id, CrmDeal.stage == stage, CrmDeal.id != d.id)
              .order_by(CrmDeal.position, CrmDeal.created_at).all())
    position = max(0, min(int(position), len(column)))
    column.insert(position, d)
    for i, deal in enumerate(column):
        deal.position = i
    d.updated_at = now()
    db.commit()
    _closed_hook(db, d, before)
    return deal_dict(d)


def delete_deal(db: Session, d: CrmDeal) -> None:
    db.delete(d)
    db.commit()


def board(db: Session, user_id: str) -> dict:
    deals = db.query(CrmDeal).filter(CrmDeal.user_id == user_id).order_by(CrmDeal.position, CrmDeal.created_at).all()
    ids = {d.customer_id for d in deals if d.customer_id}
    customers = {c.id: c for c in db.query(SupportCustomer).filter(SupportCustomer.id.in_(ids)).all()} if ids else {}
    columns = []
    for sid, label in STAGES:
        items = [deal_dict(d, customers.get(d.customer_id)) for d in deals if d.stage == sid]
        columns.append({"id": sid, "label": label, "probability": PROBABILITY[sid], "deals": items,
                        "count": len(items), "total": round(sum(i["value"] for i in items), 2),
                        "weighted": round(sum(i["weighted"] for i in items), 2)})
    return {"stages": columns, "forecast": forecast(db, user_id, deals)}


def forecast(db: Session, user_id: str, deals: list[CrmDeal] | None = None) -> dict:
    deals = deals if deals is not None else db.query(CrmDeal).filter(CrmDeal.user_id == user_id).all()
    month = now().strftime("%Y-%m")
    by_cur: dict[str, dict] = {}
    for d in deals:
        row = by_cur.setdefault(d.currency, {"currency": d.currency, "open_pipeline": 0.0, "weighted": 0.0,
                                             "won_this_month": 0.0, "won_deals_this_month": 0,
                                             "lost_deals_this_month": 0, "open_deals": 0})
        prob = d.probability if d.probability is not None else PROBABILITY.get(d.stage, 0)
        if d.stage not in {"won", "lost"}:
            row["open_pipeline"] += d.value
            row["weighted"] += d.value * prob / 100
            row["open_deals"] += 1
        elif d.closed_at and iso(d.closed_at)[:7] == month:
            if d.stage == "won":
                row["won_this_month"] += d.value
                row["won_deals_this_month"] += 1
            else:
                row["lost_deals_this_month"] += 1
    rows = []
    for r in by_cur.values():
        closed = r["won_deals_this_month"] + r["lost_deals_this_month"]
        rows.append({**{k: round(v, 2) if isinstance(v, float) else v for k, v in r.items()},
                     "win_rate_this_month": round(r["won_deals_this_month"] / closed, 2) if closed else None})
    return {"currencies": rows, "method": "Σ value × stage probability (or your override) over open deals"}


def convert_lead(db: Session, lead: CallLead, data: dict, actor: str) -> dict:
    interests = loads(lead.interests, [])
    deal = create_deal(db, lead.user_id, {"title": data.get("title") or f"{lead.name or 'Lead'}"
                                          + (f" – {interests[0]}" if interests else ""),
                                          "value": data.get("value") or 0, "lead_id": lead.id,
                                          "customer_id": lead.customer_id, "stage": "qualified",
                                          "owner": lead.owner or actor}, actor)
    if lead.status in {"new", "follow_up"}:
        lead.status = "qualified"
        db.commit()
    return deal


def top_performers(db: Session, user_id: str) -> list[dict]:
    month = now().strftime("%Y-%m")
    out: dict[str, dict] = {}
    for d in db.query(CrmDeal).filter(CrmDeal.user_id == user_id, CrmDeal.stage == "won").all():
        if not d.closed_at or iso(d.closed_at)[:7] != month:
            continue
        row = out.setdefault(d.owner or "Unassigned", {"owner": d.owner or "Unassigned", "won": 0, "value": 0.0,
                                                       "currency": d.currency})
        row["won"] += 1
        row["value"] += d.value
    return sorted(out.values(), key=lambda r: (-r["value"], -r["won"]))
