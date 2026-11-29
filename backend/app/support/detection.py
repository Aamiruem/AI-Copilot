"""Problem detection: rules (event types + English/Hindi/Hinglish phrases) + sentiment + optional LLM refinement.

Negative sentiment alone never creates a case: a real problem signal (an event type or a problem phrase) is
required, so an unhappy-but-resolved customer is recorded as feedback, not as an open issue.
"""
from __future__ import annotations

import re
from dataclasses import asdict, dataclass, field

from ..agents.orchestrator import extract_json
from ..llm import LLMError, LLMProvider

CATEGORIES = {
    "payment_failed": "Failed payment",
    "refund": "Refund pending",
    "delivery_delay": "Delayed delivery",
    "missing_order": "Missing order",
    "wrong_product": "Wrong product",
    "damaged_product": "Damaged product",
    "account_access": "Login / account access",
    "otp_failure": "OTP not received",
    "subscription": "Subscription issue",
    "technical_error": "Technical error",
    "security": "Account security incident",
    "service_outage": "Service outage",
    "complaint": "Complaint",
    "unanswered": "Unanswered query",
    "general": "General question",
}
DEFAULT_PRIORITY = {
    "security": "critical", "service_outage": "critical",
    "payment_failed": "high", "missing_order": "high", "otp_failure": "high", "account_access": "high",
    "refund": "medium", "delivery_delay": "medium", "wrong_product": "medium", "damaged_product": "medium",
    "subscription": "medium", "technical_error": "medium", "unanswered": "medium", "complaint": "medium",
    "general": "low",
}
PRIORITY_ORDER = ["low", "medium", "high", "critical"]

# events from connected systems (orders, payments, delivery, auth, helpdesk...)
EVENT_TYPES = {
    "payment.failed": "payment_failed", "payment.declined": "payment_failed", "payment.debited_not_confirmed": "payment_failed",
    "refund.pending": "refund", "refund.delayed": "refund", "refund.failed": "refund",
    "delivery.delayed": "delivery_delay", "shipment.delayed": "delivery_delay", "delivery.failed": "delivery_delay",
    "order.missing": "missing_order", "order.lost": "missing_order", "order.wrong_item": "wrong_product",
    "order.damaged": "damaged_product", "auth.login_failed_repeatedly": "account_access",
    "otp.delivery_failed": "otp_failure", "subscription.payment_failed": "subscription",
    "subscription.cancelled_unexpectedly": "subscription", "app.error": "technical_error",
    "security.suspicious_login": "security", "security.account_takeover": "security", "service.outage": "service_outage",
    "ticket.unanswered": "unanswered", "survey.low_score": "complaint",
}

PATTERNS: list[tuple[str, str]] = [
    ("security", r"hack(ed|ing)?|unauthori[sz]ed (transaction|login|access)|fraud|someone (else )?(logged|accessed)|"
                 r"account (was )?(compromised|stolen)|phishing|scam|धोखा|अनधिकृत"),
    ("service_outage", r"(app|site|website|service|server) (is )?(down|not working for everyone)|outage|"
                       r"nothing is working|पूरी सेवा बंद"),
    ("payment_failed", r"payment (failed|declined|not (going|went) through|stuck|pending)|money (got |was )?"
                       r"(deducted|debited)|amount (deducted|debited)|charged (twice|but)|transaction failed|"
                       r"paise kat gaye|paisa kat|पैसे कट|भुगतान (विफल|फेल)|payment fail"),
    ("refund", r"refund|money back|reimburs|रिफंड|paise wapas|पैसे वापस"),
    ("missing_order", r"(order|package|parcel) (is )?(missing|lost|not (received|delivered|arrived))|never "
                      r"(received|arrived)|didn'?t (get|receive) (my )?(order|package)|order nahi mila|ऑर्डर नहीं मिला"),
    ("delivery_delay", r"(delivery|shipment|order) (is |was )?(late|delayed|taking (so )?long)|not (yet )?delivered|"
                       r"where is my (order|package)|still waiting for (my )?(order|delivery)|delivery kab|डिलीवरी (कब|देर)"),
    ("wrong_product", r"wrong (product|item|size|colou?r)|(received|got|sent) (the )?wrong|galat (product|saman|item)|"
                      r"गलत (सामान|प्रोडक्ट)"),
    ("damaged_product", r"damaged|broken|defective|cracked|torn|not working (out of|after)|toota|टूटा|खराब"),
    ("otp_failure", r"otp (not|nahi|didn'?t|never|isn'?t)|not (getting|receiving) (the |my )?(otp|code|sms)|"
                    r"verification code (not|never)|ओटीपी नहीं"),
    ("account_access", r"can'?t (log ?in|sign ?in|access my account)|cannot (log ?in|sign ?in)|login (fail|issue|"
                       r"problem|error)|locked out|account (locked|blocked|suspended)|forgot (my )?password|"
                       r"login nahi|लॉगिन नहीं"),
    ("subscription", r"subscription|auto[- ]?renew|cancel (my )?(plan|membership)|charged for (a )?(plan|renewal)"),
    ("technical_error", r"error|bug|crash(es|ed|ing)?|not loading|keeps (failing|crashing)|glitch|stuck on|"
                        r"page (is )?blank|500|404"),
    ("unanswered", r"no (one|body) (is )?(replying|responding|answering)|(still )?no (reply|response)|ignored|"
                   r"(waiting|waited) (for )?(\d+|several|many) (days|hours) for (a )?(reply|response)|"
                   r"koi jawab nahi|कोई जवाब नहीं"),
]
_COMPILED = [(c, re.compile(p, re.IGNORECASE)) for c, p in PATTERNS]

NEGATIVE = {
    "angry", "frustrated", "frustrating", "terrible", "worst", "horrible", "useless", "pathetic", "disappointed",
    "disappointing", "unacceptable", "ridiculous", "annoyed", "upset", "awful", "bad", "poor", "hate", "never again",
    "fed up", "waste", "cheated", "complaint", "not happy", "unhappy", "disgusting", "scam", "worst service",
    "बेकार", "घटिया", "परेशान", "नाराज़", "गुस्सा", "bakwas", "bekar", "pareshan", "ghatiya", "naraz",
}
POSITIVE = {
    "thank", "thanks", "great", "good", "excellent", "happy", "resolved", "love", "awesome", "perfect", "helpful",
    "appreciate", "satisfied", "fixed", "धन्यवाद", "शुक्रिया", "badhiya", "shukriya", "dhanyavad", "accha",
}
INTENSIFIERS = re.compile(r"!{2,}|\b(very|so|extremely|totally|completely|bahut|बहुत)\b", re.IGNORECASE)


@dataclass
class Detection:
    is_problem: bool
    category: str
    title: str
    confidence: float
    sentiment: float
    sentiment_label: str
    priority: str
    urgency: str
    signals: list[str] = field(default_factory=list)
    summary: str = ""
    root_cause: str = ""
    method: str = "rules"

    def as_dict(self) -> dict:
        return asdict(self)


def sentiment(text: str) -> tuple[float, str]:
    low = f" {text.lower()} "
    neg = sum(1 for w in NEGATIVE if w in low)
    pos = sum(1 for w in POSITIVE if w in low)
    if neg == pos == 0:
        return 0.0, "neutral"
    score = (pos - neg) / (pos + neg)
    if neg and INTENSIFIERS.search(text):
        score = max(-1.0, score - 0.25)
    label = "angry" if score <= -0.75 and neg >= 2 else "negative" if score < -0.2 else (
        "positive" if score > 0.2 else "neutral")
    return round(score, 2), label


def apply_rules(category: str, text: str, rules: list[dict]) -> str:
    """Admin-configured priority rules: the first matching rule (category and/or keyword) wins."""
    low = text.lower()
    for r in rules:
        cat_ok = not r.get("category") or r["category"] == category
        kw = (r.get("keyword") or "").strip().lower()
        if cat_ok and (not kw or kw in low) and r.get("priority") in PRIORITY_ORDER:
            return r["priority"]
    return DEFAULT_PRIORITY.get(category, "medium")


def detect(text: str, event_type: str = "", rules: list[dict] | None = None) -> Detection:
    text = (text or "").strip()
    signals: list[str] = []
    category = ""
    if event_type:
        category = EVENT_TYPES.get(event_type.lower(), "")
        if category:
            signals.append(f"event:{event_type}")
    hits = [c for c, rx in _COMPILED if rx.search(text)]
    signals += [f"phrase:{c}" for c in hits]
    if not category and hits:
        # the most severe matching category wins (security > outage > payment > ...)
        category = max(hits, key=lambda c: PRIORITY_ORDER.index(DEFAULT_PRIORITY.get(c, "medium")))
    score, label = sentiment(text)
    if not category:
        if label in {"negative", "angry"} and re.search(r"\b(order|payment|delivery|account|app|service|support)\b",
                                                         text, re.IGNORECASE):
            category, conf = "complaint", 0.55  # unhappy about something concrete: worth a human look
            signals.append("sentiment+topic")
        else:
            return Detection(False, "general", "No problem detected", 0.2 if label != "neutral" else 0.1, score,
                             label, "low", "normal", signals,
                             summary="Feedback or general message without a concrete problem signal.")
    else:
        conf = min(0.95, 0.6 + 0.15 * len({s.split(":")[0] for s in signals}) + 0.05 * (len(hits) - 1))
    priority = apply_rules(category, text, rules or [])
    if label == "angry" and priority in {"low", "medium"}:
        priority = PRIORITY_ORDER[PRIORITY_ORDER.index(priority) + 1]
    urgency = "immediate" if priority == "critical" else "high" if priority == "high" else "normal"
    title = CATEGORIES.get(category, "Customer issue")
    return Detection(True, category, title, round(conf, 2), score, label, priority, urgency, signals,
                     summary=text[:300])


async def refine_with_llm(provider: LLMProvider, text: str, base: Detection,
                          rules: list[dict] | None = None) -> Detection:
    """Ask the model to confirm/correct the rules' verdict. The model can only choose known categories."""
    prompt = ("You classify customer support messages. Categories: " + ", ".join(CATEGORIES) +
              ". A message is a problem only if something concrete went wrong for the customer (not just tone). "
              'Reply with JSON only: {"is_problem": true|false, "category": "<one category>", '
              '"title": "<short case title>", "summary": "<one sentence>", "root_cause": "<likely cause, or \'\'>", '
              '"confidence": 0..1}')
    try:
        reply = await provider.complete([{"role": "system", "content": prompt},
                                         {"role": "user", "content": f"Rules suggested: {base.category} "
                                                                     f"({base.confidence}).\nMessage:\n{text[:4000]}"}])
    except LLMError:
        return base
    data = extract_json(reply.content) or {}
    if data.get("category") not in CATEGORIES:
        return base
    out = Detection(**base.as_dict())
    out.method = "rules+llm"
    # a hard signal (an event from a connected system) is evidence; the model cannot talk it away
    hard_signal = any(s.startswith("event:") for s in base.signals)
    out.is_problem = hard_signal or bool(data.get("is_problem", base.is_problem))
    if not out.is_problem:
        return Detection(False, "general", "No problem detected", base.confidence, base.sentiment,
                         base.sentiment_label, "low", "normal", base.signals,
                         summary=str(data.get("summary") or base.summary)[:500], method="rules+llm")
    out.category = base.category if hard_signal else data["category"]
    out.priority = apply_rules(out.category, text, rules or [])
    if out.sentiment_label == "angry" and out.priority in {"low", "medium"}:
        out.priority = PRIORITY_ORDER[PRIORITY_ORDER.index(out.priority) + 1]
    out.urgency = "immediate" if out.priority == "critical" else "high" if out.priority == "high" else "normal"
    out.title = str(data.get("title") or CATEGORIES[out.category])[:200]
    out.summary = str(data.get("summary") or base.summary)[:500]
    out.root_cause = str(data.get("root_cause") or "")[:600]
    try:
        out.confidence = round(max(0.0, min(1.0, float(data.get("confidence", base.confidence)))), 2)
    except (TypeError, ValueError):
        pass
    return out
