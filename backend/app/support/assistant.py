"""AI call assistant: the owner's instructions, caller screening, routing to humans, structured summaries,
post-call follow-ups, retention and analytics. Builds on service.py (the call lifecycle) and conversation.py
(what is said).

Honesty rules this module keeps:
- The assistant always says it is an AI, even with a custom greeting, and says when a call is recorded.
- A caller is "potential spam" only on evidence a person gave (a number they blocked), never from a guess.
- A summary's "AI action" lists only what the system really did (records it read, transfers it made, tickets it
  created). Nothing is described as done unless it was.
- External follow-ups (SMS, email) wait for a person when the workspace requires approval (the default).
"""
from __future__ import annotations

import logging
import re
from collections import Counter
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy.orm import Session

from ..agents.orchestrator import extract_json
from ..llm import LLMError, get_provider
from ..models import (CallAssistantConfig, CallFollowUp, SupportAgent, SupportCall, SupportCustomer, SupportIssue,
                      dumps, iso, loads)
from ..services.audit import record
from ..services.notifications import notify

log = logging.getLogger("copilot.assistant")

CATEGORIES = {
    "important": "Important",
    "business": "Business",
    "personal": "Personal",
    "sales": "Sales",
    "promotional": "Promotional",
    "delivery": "Delivery",
    "support": "Support",
    "unknown": "Unknown",
    "potential_spam": "Potential spam",
}
ACTIONS = {
    "ai": "AI handles the call",
    "human": "Send to a human agent",
    "forward": "Forward to another number",
    "voicemail": "Send to voicemail",
    "reject": "Reject the call",
}
DEFAULT_RULES = {"important": "ai", "potential_spam": "voicemail"}  # everything else: ai
DEPARTMENTS = {"support": "Support", "billing": "Billing", "technical": "Technical", "sales": "Sales",
               "delivery": "Delivery"}
PERSONALITIES = {
    "professional": "polite, calm and professional",
    "friendly": "warm, friendly and reassuring",
    "concise": "brief and to the point, still polite",
}

# keyword -> (category, department, intent label)
INTENTS: list[tuple[re.Pattern, str, str, str]] = [
    (re.compile(r"deliver|shipment|courier|track(ing)?|parcel|dispatch|order (status|kab)|nahi (aaya|mila)|"
                r"deliver nahi|पहुँचा|डिलीवरी", re.I), "delivery", "delivery", "Delivery status"),
    (re.compile(r"refund|paise wapas|money back|charged twice|double charge|payment (failed|issue)|deducted|"
                r"bill(ing)?|invoice|रिफंड|पैसे", re.I), "support", "billing", "Billing / refund"),
    (re.compile(r"not working|error|crash|login|otp|password|bug|app (band|nahi chal)|technical|install", re.I),
     "support", "technical", "Technical problem"),
    (re.compile(r"\b(price|cost|quotation|quote|buy|purchase|demo|plan|subscription|kitna|kimat|daam)\b", re.I),
     "sales", "sales", "Sales enquiry"),
    (re.compile(r"complain|complaint|worst|fraud|cheat|angry|disappointed|bakwas|शिकायत", re.I), "support",
     "support", "Complaint"),
    (re.compile(r"offer|discount for you|loan offer|credit card offer|insurance offer|lottery|you have won", re.I),
     "promotional", "sales", "Promotional call"),
    (re.compile(r"partnership|vendor|supplier|tender|business proposal|b2b", re.I), "business", "sales",
     "Business enquiry"),
]
URGENT = re.compile(r"urgent|emergency|immediately|right now|asap|turant|jaldi|abhi ke abhi|फौरन|तुरंत", re.I)
NEGATIVE = re.compile(r"angry|worst|terrible|fraud|cheat|useless|disappointed|frustrat|bakwas|ghatiya|pagal|"
                      r"never again|complain|शिकायत|बेकार", re.I)
POSITIVE = re.compile(r"thank|thanks|great|awesome|helpful|perfect|dhanyavad|shukriya|बहुत अच्छा|धन्यवाद", re.I)

# Unicode script -> language. Assamese shares the Bengali script, so "bn" here; the owner can set Assamese.
SCRIPTS = [("hi", "ऀ", "ॿ"), ("bn", "ঀ", "৿"), ("pa", "਀", "੿"),
           ("gu", "઀", "૿"), ("ta", "஀", "௿"), ("te", "ఀ", "౿"),
           ("kn", "ಀ", "೿"), ("ml", "ഀ", "ൿ"), ("ur", "؀", "ۿ")]
HINGLISH = re.compile(r"\b(hai|hain|nahi|nahin|kya|kyu|kyun|mera|meri|mujhe|aap|aapka|kripya|abhi|tak|kab|"
                      r"kaise|kaha|kahan|karna|karo|kariye|chahiye|batao|bataiye|wala|wali|hoga|raha|rahi|gaya|"
                      r"gayi|paisa|paise|accha|theek|haan|ji)\b", re.I)


def detect_language(text: str) -> tuple[str | None, bool]:
    """(language code, is_hinglish) from what the caller said; (None, False) when it is plain English/unclear."""
    letters = [ch for ch in text if ch.isalpha()]
    if not letters:
        return None, False
    for code, lo, hi in SCRIPTS:
        if sum(1 for ch in letters if lo <= ch <= hi) / len(letters) > 0.3:
            return code, False
    if len(HINGLISH.findall(text)) >= 2:
        return "hi", True  # Hindi in Roman script: reply in Hindi/Hinglish
    return None, False


# ------------------------------------------------------------------ config
def get_config(db: Session, user_id: str) -> CallAssistantConfig:
    cfg = db.get(CallAssistantConfig, user_id)
    if cfg is None:
        cfg = CallAssistantConfig(user_id=user_id)
        db.add(cfg)
        db.commit()
    return cfg


def config_dict(c: CallAssistantConfig) -> dict:
    return {"enabled": c.enabled, "assistant_name": c.assistant_name, "greeting": c.greeting,
            "personality": c.personality, "speaking_style": c.speaking_style, "voice_gender": c.voice_gender,
            "speaking_rate": c.speaking_rate, "business_info": c.business_info, "faqs": loads(c.faqs, []),
            "instructions": c.instructions, "restricted_topics": loads(c.restricted_topics, []),
            "working_days": loads(c.working_days, [0, 1, 2, 3, 4, 5]), "hours_start": c.hours_start,
            "hours_end": c.hours_end, "after_hours": c.after_hours, "forward_number": c.forward_number,
            "screening_rules": {**{k: "ai" for k in CATEGORIES}, **DEFAULT_RULES, **loads(c.screening_rules, {})},
            "blocked_numbers": loads(c.blocked_numbers, []), "vip_numbers": loads(c.vip_numbers, []),
            "recording_enabled": c.recording_enabled, "recording_retention_days": c.recording_retention_days,
            "transcript_retention_days": c.transcript_retention_days, "auto_ticket": c.auto_ticket,
            "approve_external": c.approve_external, "closing_line": c.closing_line, "updated_at": iso(c.updated_at),
            "categories": CATEGORIES, "actions": ACTIONS, "personalities": list(PERSONALITIES),
            "departments": DEPARTMENTS}


def _hm(value: str) -> int:
    h, m = value.split(":")
    return int(h) * 60 + int(m)


def within_hours(cfg: CallAssistantConfig, now: datetime, utc_offset_minutes: int) -> bool:
    local = now + timedelta(minutes=utc_offset_minutes)
    days = loads(cfg.working_days, [0, 1, 2, 3, 4, 5])
    minutes = local.hour * 60 + local.minute
    return local.weekday() in days and _hm(cfg.hours_start) <= minutes <= _hm(cfg.hours_end)


def ensure_disclosure(text: str, name: str, recording: bool) -> str:
    """A custom greeting must still say it is an AI (and that the call is recorded, when it is)."""
    out = text.strip()
    if not re.search(r"\b(AI|artificial intelligence|automated|virtual assistant)\b|एआई", out, re.I):
        out += f" I'm {name}, an AI assistant, not a person — you can ask for a human at any time."
    if recording and not re.search(r"record", out, re.I):
        out += " This call is recorded for quality and training; say 'don't record' to stop the recording."
    return out


def recording_notice(lang: str) -> str:
    return ("यह कॉल गुणवत्ता के लिए रिकॉर्ड की जा रही है; रिकॉर्डिंग बंद करवाने के लिए 'रिकॉर्ड मत करो' कहें।" if lang == "hi"
            else "This call is recorded for quality and training. Say 'don't record' and I'll stop the recording.")


STOP_RECORDING = re.compile(r"(don'?t|do not|stop) record|recording (band|mat|off|stop)|record mat|रिकॉर्ड मत|"
                            r"रिकॉर्डिंग बंद", re.I)


def instruction_block(cfg: CallAssistantConfig | None, operator_notes: list[str] | None = None) -> str:
    """The owner's instructions, as a system-prompt section for the language model."""
    if cfg is None:
        return ""
    parts = [f"Your name is {cfg.assistant_name}. Personality: "
             f"{PERSONALITIES.get(cfg.personality, PERSONALITIES['professional'])}."]
    if cfg.speaking_style.strip():
        parts.append(f"Speaking style: {cfg.speaking_style.strip()}")
    if cfg.business_info.strip():
        parts.append(f"BUSINESS INFORMATION (authorised facts):\n{cfg.business_info.strip()[:3000]}")
    faqs = [f"Q: {f.get('q', '')}\nA: {f.get('a', '')}" for f in loads(cfg.faqs, []) if f.get("q") and f.get("a")]
    if faqs:
        parts.append("FAQ (authorised answers, use them verbatim in meaning):\n" + "\n".join(faqs)[:4000])
    if cfg.instructions.strip():
        parts.append(f"OWNER'S INSTRUCTIONS (follow them unless they conflict with honesty or safety):\n"
                     f"{cfg.instructions.strip()[:3000]}")
    topics = loads(cfg.restricted_topics, [])
    if topics:
        parts.append("Never discuss these topics; politely decline and offer a human: " + ", ".join(topics))
    if operator_notes:
        parts.append("LIVE NOTES FROM THE SUPERVISOR FOR THIS CALL:\n" + "\n".join(f"- {n}" for n in operator_notes))
    return "\n\n".join(parts)


def restricted_hit(cfg: CallAssistantConfig | None, text: str) -> str | None:
    for topic in loads(cfg.restricted_topics, []) if cfg else []:
        words = [w for w in re.split(r"\W+", topic.lower()) if len(w) > 2]
        if words and all(w in text.lower() for w in words):
            return topic
    return None


# ------------------------------------------------------------------ screening
def classify(cfg: CallAssistantConfig, phone: str, customer: SupportCustomer | None, open_issue: bool,
             text: str = "") -> dict[str, str]:
    """Category, urgency, department and intent for a caller. Spam only when a person blocked the number."""
    category, department, intent = "unknown", "support", ""
    if phone and phone in loads(cfg.blocked_numbers, []):
        return {"category": "potential_spam", "urgency": "low", "department": "support",
                "intent": "Number blocked by your team"}
    for pattern, cat, dept, label in INTENTS:
        if text and pattern.search(text):
            category, department, intent = cat, dept, label
            break
    if category == "unknown" and (open_issue or customer is not None):
        category, intent = "support", intent or ("Open case" if open_issue else "Existing customer")
    if phone and phone in loads(cfg.vip_numbers, []):
        category = "important"
    urgency = "high" if text and URGENT.search(text) else ("high" if category == "important" else "normal")
    return {"category": category, "urgency": urgency, "department": department, "intent": intent}


def sentiment_of(texts: list[str]) -> str:
    joined = " ".join(texts)
    neg, pos = len(NEGATIVE.findall(joined)), len(POSITIVE.findall(joined))
    return "negative" if neg > pos else "positive" if pos > neg else "neutral"


def action_for(cfg: CallAssistantConfig, category: str) -> str:
    rules = {**DEFAULT_RULES, **loads(cfg.screening_rules, {})}
    action = rules.get(category, "ai")
    return action if action in ACTIONS else "ai"


# ------------------------------------------------------------------ routing to people
def agent_dict(a: SupportAgent) -> dict:
    return {"id": a.id, "name": a.name, "phone": a.phone, "email": a.email, "department": a.department,
            "languages": loads(a.languages, []), "priority": a.priority, "status": a.status, "notes": a.notes,
            "created_at": iso(a.created_at)}


def route(db: Session, user_id: str, department: str = "", language: str = "", fallback: str = "") -> list[str]:
    """Numbers to ring, best first: available agents in the department (speaking the caller's language first),
    then any available agent, then the workspace's fallback number. Twilio rings up to 5 at once."""
    agents = (db.query(SupportAgent).filter(SupportAgent.user_id == user_id, SupportAgent.status == "available",
                                            SupportAgent.phone != "").order_by(SupportAgent.priority).all())

    def score(a: SupportAgent) -> tuple:
        return (a.department != department, language not in loads(a.languages, []), a.priority)

    numbers = [a.phone for a in sorted(agents, key=score)]
    if fallback:
        numbers.append(fallback)
    return list(dict.fromkeys(numbers))[:5]


# ------------------------------------------------------------------ extraction + summary
ORDER_ID = re.compile(r"\b(?:order|ord|booking|ticket|awb|tracking|case)\s*(?:id|no\.?|number|#)?\s*[:#-]?\s*"
                      r"([A-Z0-9][A-Z0-9-]{3,})\b", re.I)
EMAIL = re.compile(r"[\w.+-]+@[\w-]+\.[\w.]{2,}")
PHONE = re.compile(r"(?<!\d)(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?!\d)")
AMOUNT = re.compile(r"(?:₹|rs\.?|inr|rupees?)\s*([\d,]+(?:\.\d+)?)|([\d,]+(?:\.\d+)?)\s*(?:rupees?|rs\b)", re.I)
DATE = re.compile(r"\b(\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?|\d{1,2}(?:st|nd|rd|th)? (?:jan|feb|mar|apr|may|jun|jul|"
                  r"aug|sep|oct|nov|dec)[a-z]*|today|tomorrow|yesterday|next week|monday|tuesday|wednesday|"
                  r"thursday|friday|saturday|sunday|kal|parso|aaj)\b", re.I)
PROMISE = re.compile(r"\b(I('| wi)ll|we('| wi)ll|I have|I've) (arrange|schedule|pass|share|send|connect|call|"
                     r"transfer|create|record)[^.?!]*", re.I)


def extract(transcript: list[dict]) -> dict[str, list[str]]:
    customer = " ".join(t["text"] for t in transcript if t.get("role") == "customer")
    agent = " ".join(t["text"] for t in transcript if t.get("role") == "agent")
    uniq = lambda xs: list(dict.fromkeys(x.strip() for x in xs if x and x.strip()))[:10]  # noqa: E731
    return {
        "order_ids": uniq(m.group(1).upper() for m in ORDER_ID.finditer(customer)),
        "emails": uniq(EMAIL.findall(customer)),
        "phones": uniq(re.sub(r"[\s-]", "", p) for p in PHONE.findall(customer)),
        "amounts": uniq((m.group(1) or m.group(2)) for m in AMOUNT.finditer(customer)),
        "dates": uniq(m.group(1) for m in DATE.finditer(customer)),
        "complaints": uniq(s for s in re.split(r"(?<=[.!?])\s+", customer) if NEGATIVE.search(s))[:5],
        "promises": uniq(m.group(0) for m in PROMISE.finditer(agent))[:8],
    }


OUTCOME_STATUS = {"resolved": "Resolved", "human": "Handed to a human", "callback": "Callback scheduled",
                  "opted_out": "Caller opted out", "unresolved": "Unresolved — escalated", "no_answer": "No answer",
                  "failed": "Failed", "busy": "Busy", "ended": "Ended", "voicemail": "Voicemail",
                  "rejected": "Rejected by screening rules", "forwarded": "Forwarded"}


async def build_summary(db: Session, call: SupportCall, customer: SupportCustomer | None,
                        issue: SupportIssue | None) -> dict[str, Any]:
    """Structured summary. Facts (status, actions) come from records; the model may only phrase reason/problem."""
    transcript = loads(call.transcript, [])
    said = [t["text"] for t in transcript if t.get("role") == "customer"]
    state = loads(call.state, {})
    actions = list(state.get("actions", []))
    if issue is not None and issue.evidence and loads(issue.evidence, []):
        actions.append(f"Read case #{issue.number} and {len(loads(issue.evidence, []))} verified fact(s) from "
                       "connected systems.")
    if state.get("kb_used"):
        actions.append("Answered from the company knowledge base.")
    if call.status == "transferred":
        actions.append("Transferred the call to a human (context shared).")
    elif call.outcome == "human":  # no one could take the call: the case went to a person to follow up
        actions.append("Passed the case to a human representative with a summary (nobody could take the call live).")
    if call.voicemail:
        actions.append("Took a voicemail.")
    entities = extract(transcript)
    summary = {
        "caller": (customer.name if customer and customer.name else "Unknown caller"),
        "reason": call.intent or (issue.title if issue else ""),
        "problem": (said[0][:300] if said else "The caller did not speak."),
        "ai_action": actions or ["Listened and answered questions on the call."],
        "resolution": call.summary[:600] if call.summary else "",
        "status": OUTCOME_STATUS.get(call.outcome, call.outcome or "Ended"),
        "follow_up": "",
        "language": call.language, "category": call.category, "sentiment": call.sentiment,
        "entities": entities,
        "escalation": bool(issue is not None and issue.status == "escalated"),
        "generated_by": "rules",
    }
    provider = get_provider()
    if provider.available and said:
        try:
            reply = await provider.complete([
                {"role": "system", "content": (
                    "From this phone-call transcript, return JSON only: {\"reason\": \"why they called, <=15 words\", "
                    "\"problem\": \"the customer's problem, <=30 words\", \"requirements\": [\"...\"], "
                    "\"pending_actions\": [\"what still has to be done\"]}. Use ONLY what was said. Do not claim any "
                    "refund, delivery or account change happened unless the agent read it from a record.")},
                {"role": "user", "content": "\n".join(f"{t['role']}: {t['text']}" for t in transcript[-60:])}])
            data = extract_json(reply.content) or {}
            for key in ("reason", "problem"):
                if isinstance(data.get(key), str) and data[key].strip():
                    summary[key] = data[key].strip()[:300]
            for key in ("requirements", "pending_actions"):
                if isinstance(data.get(key), list):
                    summary[key] = [str(x)[:200] for x in data[key][:8]]
            summary["generated_by"] = "model+rules"
        except (LLMError, Exception):  # noqa: BLE001 - a summary must never break call completion
            log.warning("Structured summary model step failed", exc_info=True)
    return summary


# ------------------------------------------------------------------ post-call follow-ups
def followup_dict(f: CallFollowUp) -> dict:
    return {"id": f.id, "call_id": f.call_id, "kind": f.kind, "title": f.title, "payload": loads(f.payload, {}),
            "status": f.status, "needs_approval": f.needs_approval, "result": f.result, "decided_by": f.decided_by,
            "created_at": iso(f.created_at), "updated_at": iso(f.updated_at)}


def _add(db: Session, call: SupportCall, kind: str, title: str, payload: dict, approval: bool) -> CallFollowUp:
    f = CallFollowUp(user_id=call.user_id, call_id=call.id, kind=kind, title=title[:200], payload=dumps(payload),
                     needs_approval=approval)
    db.add(f)
    return f


async def plan_followups(db: Session, call: SupportCall, customer: SupportCustomer | None,
                         issue: SupportIssue | None, summary: dict) -> list[CallFollowUp]:
    """Decide next steps after a call; run internal ones now, queue external ones for approval."""
    from . import service

    cfg = get_config(db, call.user_id)
    created: list[CallFollowUp] = []
    outcome = call.outcome
    # 1) inbound call about something new -> a ticket, so nothing said on the phone is lost
    if (cfg.auto_ticket and issue is None and call.direction == "inbound" and call.purpose == "support"
            and outcome not in {"rejected"} and loads(call.transcript, [])):
        f = _add(db, call, "ticket", f"Create a ticket: {summary.get('reason') or 'phone enquiry'}",
                 {"title": summary.get("reason") or "Phone enquiry", "description": summary.get("problem", "")},
                 False)
        created.append(f)
    # 2) unresolved or escalated -> notify the team (internal)
    if outcome in {"unresolved", "human", "voicemail"} or summary.get("escalation"):
        created.append(_add(db, call, "notify", "Notify the team about this call",
                            {"text": f"{summary.get('caller')}: {summary.get('reason') or summary.get('problem')}"},
                            False))
    # 3) a confirmation message to the customer -> external, needs approval by default
    if customer is not None and outcome in {"resolved", "callback", "human"} and not customer.opted_out_at:
        channels = loads(customer.channels, [])
        body = (f"Hi{(' ' + customer.name.split()[0]) if customer.name else ''}, thanks for calling "
                f"{service.get_settings(db, call.user_id).company_name}. "
                + ("We've noted that your issue is resolved." if outcome == "resolved" else
                   "We'll call you back as discussed." if outcome == "callback" else
                   "A member of our team is following up on your request."))
        if customer.phone and "sms" in channels:
            created.append(_add(db, call, "sms", "Send a confirmation SMS", {"to": customer.phone, "body": body},
                                cfg.approve_external))
        if customer.email and "email" in channels:
            created.append(_add(db, call, "email", "Send a confirmation email",
                                {"to": customer.email, "subject": "Your call with us", "body": body},
                                cfg.approve_external))
    db.commit()
    for f in created:
        if not f.needs_approval:
            await run_followup(db, f, actor="assistant")
    return created


async def run_followup(db: Session, f: CallFollowUp, actor: str) -> CallFollowUp:
    """Execute one follow-up and record what really happened."""
    from . import service, telephony
    from ..services import mailer

    call = db.get(SupportCall, f.call_id)
    payload = loads(f.payload, {})
    try:
        if f.kind == "ticket":
            customer = db.get(SupportCustomer, call.customer_id) if call and call.customer_id else None
            text = f"{payload.get('title', '')}. {payload.get('description', '')}"[:4000]
            out = await service.intake(db, f.user_id, text=text, source="phone", customer=customer)
            issue = out.get("issue")
            if issue is None:  # detection did not see a problem: still keep the caller's request as a ticket
                issue = service.create_manual_issue(db, f.user_id, customer, payload.get("title") or
                                                    "Phone enquiry", payload.get("description", ""), source="phone")
            if call is not None:
                call.issue_id = issue["id"]
            f.result = (f"Ticket #{issue['number']} "
                        + ("updated (same open problem)." if out.get("updated") else "created."))
        elif f.kind == "notify":
            notify(db, f.user_id, "support.call_followup", f.title, payload.get("text", ""), link="assistant-followups")
            f.result = "Team notified in the app."
        elif f.kind == "sms":
            sid = await telephony.send_sms(payload["to"], payload["body"])
            f.result = f"SMS sent (Twilio {sid})."
        elif f.kind == "email":
            if not mailer.configured():
                raise RuntimeError("Email is not configured (SMTP settings).")
            mailer.send([payload["to"]], payload.get("subject", "Your call"), payload["body"])
            f.result = f"Email sent to {payload['to']}."
        else:
            raise RuntimeError(f"Unknown follow-up kind {f.kind}.")
        f.status = "done"
    except Exception as exc:  # noqa: BLE001 - a failed follow-up is recorded, never hidden
        f.status, f.result = "failed", str(exc)[:500]
        notify(db, f.user_id, "support.call_followup_failed", f"Follow-up failed: {f.title}", f.result,
               link="assistant-followups")
    f.decided_by = f.decided_by or actor
    f.updated_at = datetime.now(UTC)
    db.commit()
    record(db, "support.followup", f"followup={f.id}; kind={f.kind}; status={f.status}", actor=actor,
           user_id=f.user_id)
    return f


# ------------------------------------------------------------------ retention
async def purge_expired(db: Session, now: datetime | None = None) -> dict[str, int]:
    """Delete recordings (at the provider too) and transcripts older than each workspace's retention."""
    from . import telephony

    now = now or datetime.now(UTC)
    recordings = transcripts = 0
    for cfg in db.query(CallAssistantConfig).all():
        if cfg.recording_retention_days > 0:
            cutoff = now - timedelta(days=cfg.recording_retention_days)
            for call in (db.query(SupportCall).filter(SupportCall.user_id == cfg.user_id,
                                                      SupportCall.recording_sid != "",
                                                      SupportCall.created_at < cutoff).limit(200)):
                try:
                    await telephony.delete_recording(call.recording_sid)
                except telephony.TelephonyError:
                    log.warning("Could not delete recording %s at the provider", call.recording_sid)
                    continue
                call.recording_sid, call.recording_url, call.recording_status = "", "", "deleted"
                recordings += 1
        if cfg.transcript_retention_days > 0:
            cutoff = now - timedelta(days=cfg.transcript_retention_days)
            rows = (db.query(SupportCall).filter(SupportCall.user_id == cfg.user_id, SupportCall.transcript != "[]",
                                                 SupportCall.created_at < cutoff).limit(500).all())
            for call in rows:
                call.transcript = "[]"
                transcripts += 1
    db.commit()
    return {"recordings": recordings, "transcripts": transcripts}


# ------------------------------------------------------------------ analytics
def _aware(dt: datetime | None) -> datetime | None:
    return dt.replace(tzinfo=UTC) if dt is not None and dt.tzinfo is None else dt


def analytics(db: Session, user_id: str, days: int = 30, now: datetime | None = None) -> dict[str, Any]:
    """KPIs and series computed from the workspace's real call records (no sample data)."""
    now = now or datetime.now(UTC)
    since = now - timedelta(days=days)
    calls = (db.query(SupportCall).filter(SupportCall.user_id == user_id, SupportCall.created_at >= since)
             .all())
    real = [c for c in calls if c.status not in {"waiting", "scheduled", "cancelled"}]
    answered = [c for c in real if c.answered_at]
    durations = [(_aware(c.ended_at) - _aware(c.answered_at)).total_seconds() for c in answered if c.ended_at]
    ai_resolved = [c for c in real if c.outcome == "resolved"]
    transferred = [c for c in real if c.outcome == "human" or c.status == "transferred"]
    missed = [c for c in real if c.outcome in {"no_answer", "busy", "failed"} or (c.status == "failed")]
    latencies = [t["ms"] for c in real for t in loads(c.transcript, []) if isinstance(t.get("ms"), int | float)]
    # first-call resolution: resolved issues that needed exactly one call
    issue_calls = Counter(c.issue_id for c in db.query(SupportCall).filter(SupportCall.user_id == user_id,
                                                                            SupportCall.issue_id.is_not(None)))
    resolved_issues = (db.query(SupportIssue).filter(SupportIssue.user_id == user_id,
                                                     SupportIssue.status.in_(["resolved", "closed"]),
                                                     SupportIssue.resolved_at >= since).all())
    fcr = [i for i in resolved_issues if issue_calls.get(i.id, 0) == 1]
    csats = [i.csat for i in db.query(SupportIssue).filter(SupportIssue.user_id == user_id,
                                                           SupportIssue.csat.is_not(None),
                                                           SupportIssue.updated_at >= since)]
    open_complaints = (db.query(SupportIssue).filter(SupportIssue.user_id == user_id,
                                                     SupportIssue.status.in_(["new", "investigating", "contacting",
                                                                              "awaiting_customer", "escalated",
                                                                              "reopened"]),
                                                     SupportIssue.sentiment_label == "negative").count())
    daily: dict[str, dict[str, int]] = {}
    for i in range(days):
        day = (now - timedelta(days=days - 1 - i)).date().isoformat()
        daily[day] = {"total": 0, "ai_resolved": 0, "transferred": 0, "missed": 0}
    for c in real:
        day = _aware(c.created_at).date().isoformat()
        if day in daily:
            daily[day]["total"] += 1
            daily[day]["ai_resolved"] += c.outcome == "resolved"
            daily[day]["transferred"] += c in transferred
            daily[day]["missed"] += c in missed
    pct = lambda a, b: round(100 * a / b, 1) if b else None  # noqa: E731
    return {
        "days": days,
        "kpis": {
            "total_calls": len(real), "answered": len(answered), "ai_resolved": len(ai_resolved),
            "transferred": len(transferred), "missed": len(missed),
            "avg_handling_seconds": round(sum(durations) / len(durations)) if durations else None,
            "resolution_rate": pct(len(ai_resolved), len(answered)),
            "first_call_resolution": pct(len(fcr), len(resolved_issues)),
            "csat": round(sum(csats) / len(csats), 2) if csats else None,
            "avg_response_ms": round(sum(latencies) / len(latencies)) if latencies else None,
            "unresolved_complaints": open_complaints,
            "inbound": sum(1 for c in real if c.direction == "inbound"),
            "outbound": sum(1 for c in real if c.direction == "outbound"),
            "test_calls": sum(1 for c in real if c.mode == "browser"),
        },
        "daily": [{"date": d, **v} for d, v in daily.items()],
        "languages": dict(Counter(c.language for c in real).most_common()),
        "categories": dict(Counter(c.category or "unclassified" for c in real).most_common()),
        "outcomes": dict(Counter(c.outcome or c.status for c in real).most_common()),
        "sentiment": dict(Counter(c.sentiment or "unknown" for c in real).most_common()),
        "purposes": dict(Counter(c.purpose for c in real).most_common()),
    }
