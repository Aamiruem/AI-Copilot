"""Explainable recommendations: catalog items that match what the customer asked about (within their budget),
next-best actions from the CRM state, and the hour they usually reply. `strength` is a keyword-match strength, not a
purchase probability. Precision is measured from the team's accept / dismiss verdicts."""
from __future__ import annotations

import re
from collections import Counter

from sqlalchemy.orm import Session

from ..models import (CallAppointment, CallLead, CrmConversation, CrmDeal, CrmMessage, CrmRecommendation, CrmTask,
                      SupportCustomer, SupportIssue, iso, loads)
from ..support import leads as support_leads, sales as sales_rules
from .core import CrmError, aware, get_settings, local, now

STOP = {"the", "and", "for", "with", "you", "your", "have", "what", "this", "that", "please", "want", "need", "about",
        "price", "details", "from", "there", "will", "would", "like", "know", "much", "send", "available"}
UNITS = {"lakh": 1e5, "lac": 1e5, "lakhs": 1e5, "crore": 1e7, "cr": 1e7, "k": 1e3, "thousand": 1e3}


def rec_dict(r: CrmRecommendation) -> dict:
    return {"id": r.id, "customer_id": r.customer_id, "kind": r.kind, "item": r.item, "reason": r.reason,
            "strength": r.strength, "status": r.status, "created_at": iso(r.created_at),
            "decided_at": iso(r.decided_at)}


def _tokens(text: str) -> set[str]:
    return {w for w in re.split(r"[^\w]+", (text or "").lower()) if len(w) >= 3 and w not in STOP}


BUDGET_RX = re.compile(r"(?:budget|under|below|upto|up to|max(?:imum)?|within|around|about|approx(?:imately)?|"
                       r"spend|afford)\D{0,14}?([\d][\d,.]*)\s*(lakhs?|lac|crore|cr|k|thousand)?(?:\s*(days?|weeks?|"
                       r"months?|years?|hours?|minutes?|units?|people|pieces?|sq|bhk)\b)?")


def budget_from(text: str) -> float | None:
    """'under 60 lakh', 'budget is around 1.5 lakh', 'max ₹50,000' → rupees. 'within 2 weeks' is not a budget."""
    for m in BUDGET_RX.finditer((text or "").lower()):
        if m.group(3):  # a duration or a quantity, not money
            continue
        try:
            value = float(m.group(1).replace(",", "").rstrip("."))
        except ValueError:
            continue
        value *= UNITS.get(m.group(2) or "", 1)
        if value >= 100:  # "under 5" without a unit is not a budget
            return value
    return None


def _customer_text(db: Session, user_id: str, customer: SupportCustomer) -> tuple[str, list[CrmMessage]]:
    msgs: list[CrmMessage] = []
    conv_ids = [c.id for c in db.query(CrmConversation.id).filter(CrmConversation.user_id == user_id,
                                                                  CrmConversation.customer_id == customer.id)]
    if conv_ids:
        msgs = (db.query(CrmMessage).filter(CrmMessage.conversation_id.in_(conv_ids), CrmMessage.direction == "in")
                .order_by(CrmMessage.created_at.desc()).limit(50).all())
    leads = db.query(CallLead).filter(CallLead.user_id == user_id, CallLead.customer_id == customer.id).all()
    parts = [m.body for m in msgs]
    for lead in leads:
        parts += loads(lead.interests, [])
        parts += [f"{k} {v}" for k, v in loads(lead.requirements, {}).items()]
        parts.append(lead.notes)
    return " ".join(parts), msgs


def products(db: Session, user_id: str, customer: SupportCustomer) -> list[dict]:
    text, _ = _customer_text(db, user_id, customer)
    words = _tokens(text)
    budget = budget_from(text)
    out = []
    for item in support_leads.catalog(db, user_id):
        if item.get("availability") == "sold_out":
            continue
        item_words = _tokens(" ".join([item["name"], item.get("category") or "", item.get("location") or "",
                                       (item.get("details") or "")[:300]]))
        overlap = sorted(words & item_words)
        named = item["name"].lower() in text.lower()
        if not overlap and not named:
            continue
        price = item.get("price_min") if item.get("price_min") is not None else item.get("price_max")
        if budget and price is not None and price > budget * 1.1:
            continue
        strength = round(min(1.0, (0.5 if named else 0) + len(overlap) / 4), 2)
        why = "asked about it by name" if named else f"matches what they asked about: {', '.join(overlap[:4])}"
        if budget and price is not None:
            why += f"; within their stated budget of {sales_rules.fmt_money(budget)}"
        out.append({"kind": "product", "item": item["name"], "reason": f"{why}. {sales_rules.item_line(item)}.",
                    "strength": strength})
    return sorted(out, key=lambda r: -r["strength"])[:5]


def best_hour(db: Session, user_id: str, customer: SupportCustomer) -> dict | None:
    _, msgs = _customer_text(db, user_id, customer)
    if len(msgs) < 3:
        return None
    s = get_settings(db, user_id)
    hours = Counter(local(aware(m.created_at), s).hour for m in msgs)
    hour, n = hours.most_common(1)[0]
    return {"kind": "timing", "item": f"Contact around {hour:02d}:00",
            "reason": f"{n} of their last {len(msgs)} messages arrived between {hour:02d}:00 and {hour + 1:02d}:00.",
            "strength": round(n / len(msgs), 2)}


def actions(db: Session, user_id: str, customer: SupportCustomer) -> list[dict]:
    out = []
    t_now = now()
    issues = db.query(SupportIssue).filter(SupportIssue.user_id == user_id, SupportIssue.customer_id == customer.id,
                                           SupportIssue.status.notin_(["resolved", "closed", "dismissed"])).all()
    for i in issues[:2]:
        out.append({"kind": "action", "item": f"Resolve ticket #{i.number} first",
                    "reason": f"Open {i.priority}-priority ticket: {i.title}. Selling before it is fixed risks the "
                              "relationship.", "strength": 0.9})
    leads = db.query(CallLead).filter(CallLead.user_id == user_id, CallLead.customer_id == customer.id,
                                      CallLead.status.notin_(["won", "lost", "not_interested"])).all()
    for lead in leads:
        booked = db.query(CallAppointment).filter(CallAppointment.lead_id == lead.id,
                                                  CallAppointment.status.in_(["booked", "confirmed"])).count()
        if lead.temperature == "hot" and not booked:
            out.append({"kind": "action", "item": "Book a visit or demo",
                        "reason": "Hot lead with no appointment booked.", "strength": 0.8})
    for d in db.query(CrmDeal).filter(CrmDeal.user_id == user_id, CrmDeal.customer_id == customer.id,
                                      CrmDeal.stage.in_(["proposal", "negotiation"])).all():
        idle = (t_now - aware(d.updated_at)).days
        if idle >= 5:
            out.append({"kind": "action", "item": f"Check in on \"{d.title}\"",
                        "reason": f"In {d.stage} with no update for {idle} days.", "strength": 0.7})
    open_tasks = db.query(CrmTask).filter(CrmTask.user_id == user_id, CrmTask.customer_id == customer.id,
                                          CrmTask.status == "open").count()
    if leads and not open_tasks and not out:
        out.append({"kind": "action", "item": "Schedule a follow-up",
                    "reason": "Open lead with no follow-up task planned.", "strength": 0.6})
    return out


def refresh(db: Session, user_id: str, customer_id: str) -> list[dict]:
    """Recompute open recommendations for a customer; decided ones are kept as history."""
    customer = db.get(SupportCustomer, customer_id)
    if customer is None or customer.user_id != user_id:
        raise CrmError("Customer not found", 404)
    found = products(db, user_id, customer) + actions(db, user_id, customer)
    timing = best_hour(db, user_id, customer)
    if timing:
        found.append(timing)
    decided = {(r.kind, r.item) for r in db.query(CrmRecommendation).filter(
        CrmRecommendation.user_id == user_id, CrmRecommendation.customer_id == customer_id,
        CrmRecommendation.status != "open")}
    db.query(CrmRecommendation).filter(CrmRecommendation.user_id == user_id,
                                       CrmRecommendation.customer_id == customer_id,
                                       CrmRecommendation.status == "open").delete(synchronize_session=False)
    seen = set(decided)
    for r in found:  # one per (kind, item), even if the catalog lists an item twice
        if (r["kind"], r["item"]) in seen:
            continue
        seen.add((r["kind"], r["item"]))
        db.add(CrmRecommendation(user_id=user_id, customer_id=customer_id, kind=r["kind"], item=r["item"][:200],
                                 reason=r["reason"][:2000], strength=r["strength"]))
    db.commit()
    return list_for(db, user_id, customer_id)


def list_for(db: Session, user_id: str, customer_id: str) -> list[dict]:
    rows = (db.query(CrmRecommendation).filter(CrmRecommendation.user_id == user_id,
                                               CrmRecommendation.customer_id == customer_id)
            .order_by(CrmRecommendation.status != "open", CrmRecommendation.strength.desc()).limit(30).all())
    return [rec_dict(r) for r in rows]


def decide(db: Session, user_id: str, rec_id: str, accepted: bool) -> dict:
    r = db.get(CrmRecommendation, rec_id)
    if r is None or r.user_id != user_id:
        raise CrmError("Recommendation not found", 404)
    r.status, r.decided_at = ("accepted" if accepted else "dismissed"), now()
    db.commit()
    return rec_dict(r)


def precision(db: Session, user_id: str) -> dict:
    q = db.query(CrmRecommendation).filter(CrmRecommendation.user_id == user_id)
    acc = q.filter(CrmRecommendation.status == "accepted").count()
    dis = q.filter(CrmRecommendation.status == "dismissed").count()
    return {"accepted": acc, "dismissed": dis, "precision": round(acc / (acc + dis), 2) if acc + dis else None,
            "note": "Share of recommendations your team accepted. Shown once at least one has been decided."}
