"""Business reports over a date range: messages, AI handling, leads and conversion, revenue, tickets and SLA,
CSAT, calls, appointments, automations and campaigns. Every number is counted from stored records; a rate with no
data behind it is null, never estimated."""
from __future__ import annotations

from collections import Counter
from datetime import datetime, timedelta

from sqlalchemy.orm import Session

from ..models import (CallAppointment, CallLead, CrmAutomationRun, CrmCampaignRecipient, CrmConversation, CrmDeal,
                      CrmMessage, SupportCall, SupportIssue, iso, loads)
from ..support.sales import fmt_money
from .core import aware, get_settings, local, now
from .tasks import CLOSED

MISSED = {"no_answer", "busy", "failed"}


def _rate(part: int, whole: int) -> float | None:
    return round(part / whole, 2) if whole else None


def _in(dt, since: datetime, until: datetime) -> bool:
    dt = aware(dt)
    return dt is not None and since <= dt < until


def report(db: Session, user_id: str, since: datetime | None = None, until: datetime | None = None) -> dict:
    until = aware(until) or now()
    since = aware(since) or until - timedelta(days=30)
    s = get_settings(db, user_id)

    msgs = (db.query(CrmMessage).filter(CrmMessage.user_id == user_id, CrmMessage.created_at >= since,
                                        CrmMessage.created_at < until).all())
    inbound = [m for m in msgs if m.direction == "in"]
    ai_out = [m for m in msgs if m.direction == "out" and m.author == "ai"]
    auto = [m for m in ai_out if loads(m.ai, {}).get("auto") and loads(m.ai, {}).get("kind") != "system"]
    approved = [m for m in ai_out if loads(m.ai, {}).get("approved_by")]
    discarded = [m for m in ai_out if m.status == "discarded"]
    failed = [m for m in msgs if m.direction == "out" and m.status == "failed"]
    voice = [m for m in inbound if m.kind == "audio"]
    conv_ids = {m.conversation_id for m in inbound}
    handed = (db.query(CrmConversation).filter(CrmConversation.id.in_(conv_ids), CrmConversation.mode == "human")
              .count()) if conv_ids else 0

    leads = (db.query(CallLead).filter(CallLead.user_id == user_id, CallLead.created_at >= since,
                                       CallLead.created_at < until).all())
    deals = db.query(CrmDeal).filter(CrmDeal.user_id == user_id).all()
    won = [d for d in deals if d.stage == "won" and _in(d.closed_at, since, until)]
    lost = [d for d in deals if d.stage == "lost" and _in(d.closed_at, since, until)]
    revenue: dict[str, float] = {}
    for d in won:
        revenue[d.currency] = revenue.get(d.currency, 0) + d.value
    lost_reasons = Counter((d.lost_reason or "not given").strip().lower()[:80] for d in lost).most_common(5)
    lead_ids_won = {d.lead_id for d in won if d.lead_id}

    issues = db.query(SupportIssue).filter(SupportIssue.user_id == user_id).all()
    opened = [i for i in issues if _in(i.detected_at, since, until)]
    resolved = [i for i in issues if _in(i.resolved_at, since, until)]
    with_sla = [i for i in resolved if i.sla_due_at is not None]
    csat = [i.csat for i in issues if i.csat is not None and _in(i.resolved_at or i.updated_at, since, until)]

    calls = (db.query(SupportCall).filter(SupportCall.user_id == user_id, SupportCall.created_at >= since,
                                          SupportCall.created_at < until, SupportCall.mode == "phone").all())
    appts = (db.query(CallAppointment).filter(CallAppointment.user_id == user_id,
                                              CallAppointment.created_at >= since,
                                              CallAppointment.created_at < until).all())
    runs = (db.query(CrmAutomationRun).filter(CrmAutomationRun.user_id == user_id,
                                              CrmAutomationRun.created_at >= since, CrmAutomationRun.created_at < until,
                                              CrmAutomationRun.status.in_(["ok", "partial", "failed"])).all())
    recipients = (db.query(CrmCampaignRecipient).filter(CrmCampaignRecipient.user_id == user_id,
                                                        CrmCampaignRecipient.updated_at >= since,
                                                        CrmCampaignRecipient.updated_at < until).all())

    days: dict[str, dict] = {}
    d0 = local(since, s).date()
    for n in range(min((until - since).days + 1, 92)):
        days[(d0 + timedelta(days=n)).isoformat()] = {"messages": 0, "leads": 0, "won": 0}
    for m in inbound:
        days.setdefault(local(aware(m.created_at), s).date().isoformat(), {"messages": 0, "leads": 0, "won": 0})[
            "messages"] += 1
    for x in leads:
        days.setdefault(local(aware(x.created_at), s).date().isoformat(), {"messages": 0, "leads": 0, "won": 0})[
            "leads"] += 1
    for d in won:
        days.setdefault(local(aware(d.closed_at), s).date().isoformat(), {"messages": 0, "leads": 0, "won": 0})[
            "won"] += 1

    return {
        "range": {"since": iso(since), "until": iso(until)},
        "messages": {"incoming": len(inbound), "outgoing": sum(1 for m in msgs if m.direction == "out"
                                                               and m.status not in {"draft", "discarded"}),
                     "failed": len(failed), "voice_notes": len(voice),
                     "voice_notes_transcribed": sum(1 for m in voice if (m.body or "").strip()),
                     "conversations": len(conv_ids)},
        "ai": {"auto_sent": len(auto), "drafts_approved": len(approved), "drafts_discarded": len(discarded),
               "approval_rate": _rate(len(approved), len(approved) + len(discarded)),
               "handover_rate": _rate(handed, len(conv_ids)),
               "handover_note": "Share of conversations active in the range that are now with a person."},
        "leads": {"created": len(leads), "by_source": dict(Counter(x.source for x in leads)),
                  "by_temperature": dict(Counter(x.temperature for x in leads)),
                  "converted": sum(1 for x in leads if x.status == "won" or x.id in lead_ids_won),
                  "conversion_rate": _rate(sum(1 for x in leads if x.status == "won" or x.id in lead_ids_won),
                                           len(leads))},
        "deals": {"won": len(won), "lost": len(lost), "win_rate": _rate(len(won), len(won) + len(lost)),
                  "revenue": [{"currency": c, "value": round(v, 2), "text": fmt_money(v) if c == "INR"
                               else f"{c} {v:,.0f}"} for c, v in revenue.items()],
                  "top_lost_reasons": [{"reason": r, "count": n} for r, n in lost_reasons]},
        "tickets": {"opened": len(opened), "resolved": len(resolved),
                    "open_now": sum(1 for i in issues if i.status not in CLOSED),
                    "sla_met_rate": _rate(sum(1 for i in with_sla if not i.sla_breached), len(with_sla)),
                    "csat_average": round(sum(csat) / len(csat), 2) if csat else None, "csat_responses": len(csat)},
        "calls": {"total": len(calls), "answered": sum(1 for c in calls if c.answered_at),
                  "missed": sum(1 for c in calls if c.outcome in MISSED),
                  "answer_rate": _rate(sum(1 for c in calls if c.answered_at), len(calls))},
        "appointments": {"booked": len(appts), "done": sum(1 for a in appts if a.status == "done"),
                         "no_show": sum(1 for a in appts if a.status == "no_show"),
                         "cancelled": sum(1 for a in appts if a.status == "cancelled")},
        "automations": {"runs": len(runs), "failed": sum(1 for r in runs if r.status == "failed"),
                        "success_rate": _rate(sum(1 for r in runs if r.status == "ok"), len(runs))},
        "campaigns": {"sent": sum(1 for r in recipients if r.status == "sent"),
                      "sandbox": sum(1 for r in recipients if r.status == "sandbox"),
                      "failed": sum(1 for r in recipients if r.status == "failed"),
                      "skipped": sum(1 for r in recipients if r.status == "skipped")},
        "daily": [{"day": k, **v} for k, v in sorted(days.items())],
    }


def summary_text(r: dict, label: str) -> str:
    rev = ", ".join(x["text"] for x in r["deals"]["revenue"]) or "no won revenue"
    conv = r["leads"]["conversion_rate"]
    sla = r["tickets"]["sla_met_rate"]
    return (f"{label}: {r['messages']['incoming']} WhatsApp message(s) from {r['messages']['conversations']} "
            f"conversation(s); {r['leads']['created']} new lead(s), {r['deals']['won']} deal(s) won ({rev}), "
            f"{r['deals']['lost']} lost. Lead conversion "
            f"{'n/a' if conv is None else f'{conv:.0%}'}. Tickets: {r['tickets']['opened']} opened, "
            f"{r['tickets']['resolved']} resolved, SLA met {'n/a' if sla is None else f'{sla:.0%}'}. "
            f"{r['calls']['total']} call(s), {r['calls']['missed']} missed; {r['appointments']['booked']} "
            f"appointment(s) booked.")


def weekly(db: Session, user_id: str) -> tuple[dict, str]:
    r = report(db, user_id, now() - timedelta(days=7), now())
    return r, summary_text(r, "Last 7 days")
