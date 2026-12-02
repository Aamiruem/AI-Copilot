"""Sales / booking / follow-up / reminder / survey calls (every call type that is not a support case).

Per utterance:
1. Safety first (shared with support calls): stop calling -> opt-out, ask for a human -> transfer, "call me later"
   -> callback, "end the call" -> polite end, language switch, repeat, silence. Never overridden by a model.
2. Rule-based understanding that works with NO language model: catalog questions (price / availability of the
   projects or services you list), qualification answers (budget, location, type, timeline ...), a date/time for a
   visit, yes/no to confirm a booking or to receive details, "not interested".
3. With a model, the reply is phrased naturally from the same facts (catalog + knowledge base), and the model may
   add extracted fields; prices and availability still come only from the catalog rows.

The engine returns a conversation.Turn whose meta carries actions for service.py: lead fields, interests, booking,
send_details, appointment confirmation/cancellation and the final outcome.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any

from ..agents.orchestrator import extract_json
from ..llm import LLMError, LLMProvider
from . import conversation as cv
from . import playbooks

# a price QUESTION ("what is the price", "kitna hai"), not the caller stating their own budget
PRICE_Q = re.compile(r"price|cost|\brate\b|kitna|kitne|kya rate|daam|कीमत|दाम|कितने|कितना|how much|\bemi\b", re.I)
AVAIL_Q = re.compile(r"availab|vacan|left|sold|ready to move|possession|uplabdh|उपलब्ध|khali|units", re.I)
LIST_Q = re.compile(r"what (?:projects|properties|options|services|courses|models|do you have)|which (?:projects|"
                    r"options)|show me|tell me about|details|kaun kaun|options|projects|properties", re.I)
BOOK_Q = re.compile(r"visit|book|appointment|schedule|slot|test ?drive|come (?:and )?see|see the|demo|meet|"
                    r"reservation|reserve|counsel+ing|dekhna|dekhne|milna|बुक|विज़िट|मिलना", re.I)
NOT_INTERESTED = re.compile(r"not interested|no thanks|no thank you|already (?:bought|booked|purchased)|don'?t need|"
                            r"nahi chahiye|interest nahi|ज़रूरत नहीं|रुचि नहीं", re.I)
EMAIL_RX = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+")
NAME_RX = re.compile(r"(?:my name is|this is|i am|i'm|mera naam|मेरा नाम)\s+([A-Za-zऀ-ॿ]+(?:\s+[A-Za-z]+)?)",
                     re.I)
SMS_RX = re.compile(r"\bsms\b|text|message|whatsapp|phone par|मैसेज", re.I)
EMAIL_WORD = re.compile(r"e-?mail|mail|ईमेल", re.I)

WEEKDAYS = {"monday": 0, "tuesday": 1, "wednesday": 2, "thursday": 3, "friday": 4, "saturday": 5, "sunday": 6,
            "somvar": 0, "mangalvar": 1, "budhvar": 2, "guruvar": 3, "shukravar": 4, "shanivar": 5, "ravivar": 6}
MONTHS = {m: i + 1 for i, m in enumerate(["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov",
                                          "dec"])}

L = {  # spoken lines for non-support calls (en / hi); other languages are translated by the model when available
    "en": {
        "open_sales_in": "Hello! Namaste. Thank you for calling {company}. I'm Autopilot, an AI assistant, not a person. "
                         "I can tell you about our {items}, prices and availability, and book a {booking} for you. "
                         "You can ask for a human at any time. How can I help you?",
        "open_sales_out": "Hello{name}! Namaste. I'm Autopilot, an AI assistant calling from {company}, not a person. "
                          "You recently showed interest in our {items}. I can share prices and availability or book a "
                          "{booking}. You can ask me to stop calling at any time. Is this a good time?",
        "open_follow_up": "Hello{name}! Namaste. I'm Autopilot, an AI assistant from {company}, following up on your "
                          "interest in {interest}. Would you like the latest prices and availability, or shall I book "
                          "a {booking}? You can ask me to stop calling at any time.",
        "open_reminder": "Hello{name}! Namaste. I'm Autopilot, an AI assistant from {company}. This is a reminder of "
                         "your {booking}{item} on {when}. Will you be able to make it?",
        "open_survey": "Hello{name}! Namaste. I'm Autopilot, an AI assistant from {company}. Could you spare one minute "
                       "for feedback? On a scale of one to five, how was your experience with us?",
        "ask_time": "Sure. Which day and time would suit you for the {booking}?",
        "confirm_booking": "I can book a {booking}{item} for {when}. Shall I confirm it?",
        "booked": "Done. Your {booking}{item} is booked for {when}. ",
        "offer_details": "Shall I send you the details{channel}?",
        "details_sent": "I'll send them right away. ",
        "details_team": "I'll ask our team to send them to you shortly. ",
        "no_details": "No problem. ",
        "other_time": "No problem. Which other day and time would suit you?",
        "next": "{answer}{question}",
        "all_set": "Thank you, that's everything I need. Would you like me to book a {booking}?",
        "no_catalog": "I don't have the latest prices and availability with me right now, so I'll ask our team to "
                      "share them with you. ",
        "close": "Thank you for your time{name}. Have a wonderful day!",
        "not_interested": "No problem at all, thank you for letting me know. I won't trouble you further. Goodbye!",
        "reminder_ok": "Wonderful, see you then. Thank you!",
        "reminder_change": "No problem. Would you like to reschedule? Which day and time would suit you?",
        "survey_comment": "Thank you. Is there anything we could do better?",
        "survey_done": "Thank you for your feedback, it really helps us. Goodbye!",
        "fallback_q": "Could you tell me a little more about what you're looking for?",
    },
    "hi": {
        "open_sales_in": "नमस्ते! {company} को कॉल करने के लिए धन्यवाद। मैं Autopilot हूँ, एक AI असिस्टेंट, इंसान नहीं। मैं "
                         "आपको हमारे {items}, कीमत और उपलब्धता के बारे में बता सकती हूँ और आपके लिए {booking} बुक कर सकती "
                         "हूँ। आप कभी भी किसी इंसान से बात करने के लिए कह सकते हैं। मैं आपकी क्या मदद करूँ?",
        "open_sales_out": "नमस्ते{name}! मैं Autopilot हूँ, {company} की AI असिस्टेंट, इंसान नहीं। आपने हाल ही में हमारे "
                          "{items} में रुचि दिखाई थी। मैं कीमत और उपलब्धता बता सकती हूँ या {booking} बुक कर सकती हूँ। आप "
                          "कभी भी कॉल बंद करने के लिए कह सकते हैं। क्या अभी बात करने का सही समय है?",
        "open_follow_up": "नमस्ते{name}! मैं Autopilot हूँ, {company} की AI असिस्टेंट। आपकी {interest} में रुचि के बारे में "
                          "फ़ॉलो-अप कर रही हूँ। क्या आप नई कीमत और उपलब्धता जानना चाहेंगे, या मैं {booking} बुक कर दूँ?",
        "open_reminder": "नमस्ते{name}! मैं Autopilot हूँ, {company} की AI असिस्टेंट। यह आपकी {when} की {booking}{item} "
                         "का रिमाइंडर है। क्या आप आ पाएँगे?",
        "open_survey": "नमस्ते{name}! मैं Autopilot हूँ, {company} की AI असिस्टेंट। क्या आप एक मिनट फ़ीडबैक दे सकते हैं? "
                       "एक से पाँच तक, हमारे साथ आपका अनुभव कैसा रहा?",
        "ask_time": "ज़रूर। {booking} के लिए आपको कौन सा दिन और समय ठीक लगेगा?",
        "confirm_booking": "मैं {when} के लिए {booking}{item} बुक कर सकती हूँ। क्या मैं इसे कन्फ़र्म कर दूँ?",
        "booked": "हो गया। आपकी {booking}{item} {when} के लिए बुक हो गई है। ",
        "offer_details": "क्या मैं आपको पूरी जानकारी{channel} भेज दूँ?",
        "details_sent": "मैं अभी भेज रही हूँ। ",
        "details_team": "मैं हमारी टीम से आपको जल्द ही जानकारी भेजने के लिए कहूँगी। ",
        "no_details": "कोई बात नहीं। ",
        "other_time": "कोई बात नहीं। कौन सा दूसरा दिन और समय ठीक रहेगा?",
        "next": "{answer}{question}",
        "all_set": "धन्यवाद, मुझे सारी जानकारी मिल गई। क्या मैं आपके लिए {booking} बुक कर दूँ?",
        "no_catalog": "अभी मेरे पास नई कीमत और उपलब्धता नहीं है, इसलिए मैं हमारी टीम से आपको जानकारी भेजने के लिए कहूँगी। ",
        "close": "आपके समय के लिए धन्यवाद{name}। आपका दिन शुभ हो!",
        "not_interested": "कोई बात नहीं, बताने के लिए धन्यवाद। मैं आपको और परेशान नहीं करूँगी। नमस्ते!",
        "reminder_ok": "बहुत बढ़िया, तब मिलते हैं। धन्यवाद!",
        "reminder_change": "कोई बात नहीं। क्या आप समय बदलना चाहेंगे? कौन सा दिन और समय ठीक रहेगा?",
        "survey_comment": "धन्यवाद। क्या हम कुछ बेहतर कर सकते हैं?",
        "survey_done": "आपके फ़ीडबैक के लिए धन्यवाद। नमस्ते!",
        "fallback_q": "क्या आप थोड़ा और बता सकते हैं कि आप क्या ढूंढ रहे हैं?",
    },
}


@dataclass
class SalesContext:
    company: str
    playbook: playbooks.Playbook
    purpose: str
    customer_name: str
    items: list[dict]  # catalog rows (dicts: name, category, location, price_min, price_max, currency, ...)
    knowledge: str
    requirements: dict = field(default_factory=dict)
    interests: list[str] = field(default_factory=list)
    appointment: dict | None = None  # for reminders: {"kind", "item", "starts_at" (aware datetime)}
    has_human_line: bool = False
    tz_minutes: int = 330
    has_email: bool = False  # the caller's email is known
    can_sms: bool = False  # SMS sending is configured (Twilio)
    can_email: bool = False  # email sending is configured (SMTP)


# ----------------------------------------------------------------- formatting
def fmt_money(v: float | None, currency: str = "INR") -> str:
    if v is None:
        return ""
    if currency == "INR":
        if v >= 1e7:
            return f"₹{v / 1e7:.2f}".rstrip("0").rstrip(".") + " crore"
        if v >= 1e5:
            return f"₹{v / 1e5:.2f}".rstrip("0").rstrip(".") + " lakh"
        return f"₹{v:,.0f}"
    return f"{currency} {v:,.0f}"


def price_text(item: dict) -> str:
    lo, hi, cur = item.get("price_min"), item.get("price_max"), item.get("currency") or "INR"
    if lo is None and hi is None:
        return "price on request"
    if lo is not None and hi is not None and hi > lo:
        p = f"{fmt_money(lo, cur)} to {fmt_money(hi, cur)}"
    else:
        p = fmt_money(lo if lo is not None else hi, cur)
    return f"{p} {item.get('price_note') or ''}".strip()


def availability_text(item: dict) -> str:
    a = item.get("availability") or "available"
    if a == "sold_out":
        return "currently sold out"
    if item.get("units_left") is not None:
        return f"{'only ' if a == 'limited' else ''}{item['units_left']} left"
    return "limited availability" if a == "limited" else "available"


def item_line(item: dict) -> str:
    where = f" in {item['location']}" if item.get("location") else ""
    kind = f" ({item['category']})" if item.get("category") else ""
    return f"{item['name']}{kind}{where}: {price_text(item)}, {availability_text(item)}"


def catalog_text(items: list[dict]) -> str:
    if not items:
        return "(no catalog entries: do not quote any price or availability)"
    return "\n".join(f"- {item_line(i)}" + (f". {i['details'][:300]}" if i.get("details") else "") for i in items[:40])


def when_text(dt: datetime, tz_minutes: int) -> str:
    local = dt + timedelta(minutes=tz_minutes)
    return local.strftime("%A %d %B at %I:%M %p").replace(" 0", " ")


# ----------------------------------------------------------------- understanding (no model needed)
def parse_when(text: str, now: datetime, tz_minutes: int = 330) -> datetime | None:
    """A day and/or time in what the caller said, as an aware UTC datetime (business local time). None if absent."""
    t = text.lower()
    local_now = now + timedelta(minutes=tz_minutes)
    day = None
    if re.search(r"day after tomorrow|parson|परसों", t):
        day = local_now.date() + timedelta(days=2)
    elif re.search(r"tomorrow|\bkal\b|कल", t):
        day = local_now.date() + timedelta(days=1)
    elif re.search(r"today|\baaj\b|आज|this evening|tonight", t):
        day = local_now.date()
    else:
        for name, wd in WEEKDAYS.items():
            if re.search(rf"\b{name}\b", t):
                ahead = (wd - local_now.weekday()) % 7 or 7
                day = local_now.date() + timedelta(days=ahead)
                break
    if day is None and (m := re.search(r"\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([a-z]{3})[a-z]*\b", t)):
        if m.group(2) in MONTHS:
            year = local_now.year
            try:
                cand = local_now.replace(month=MONTHS[m.group(2)], day=int(m.group(1))).date()
                day = cand if cand >= local_now.date() else cand.replace(year=year + 1)
            except ValueError:
                day = None
    hour = minute = None
    if m := re.search(r"\b(\d{1,2})(?::|\.)?(\d{2})?\s*(am|pm|a\.m\.|p\.m\.|baje|बजे)", t):
        hour, minute = int(m.group(1)), int(m.group(2) or 0)
        mer = m.group(3)
        if mer.startswith("p") and hour < 12:
            hour += 12
        elif mer.startswith("a") and hour == 12:
            hour = 0
        elif mer in {"baje", "बजे"} and hour < 8:  # "5 baje" in a business context means 5 pm
            hour += 12
    elif re.search(r"morning|subah|सुबह", t):
        hour, minute = 11, 0
    elif re.search(r"afternoon|dopahar|दोपहर", t):
        hour, minute = 14, 0
    elif re.search(r"evening|shaam|शाम|tonight", t):
        hour, minute = 17, 0
    if day is None and hour is None:
        return None
    if day is None:
        day = local_now.date()
        if (hour, minute) <= (local_now.hour, local_now.minute):
            day += timedelta(days=1)
    if hour is None:
        hour, minute = 11, 0
    if not (0 <= hour <= 23 and 0 <= (minute or 0) <= 59):
        return None
    local = datetime(day.year, day.month, day.day, hour, minute or 0, tzinfo=UTC)
    return local - timedelta(minutes=tz_minutes)


def match_items(items: list[dict], text: str) -> list[dict]:
    t = text.lower()
    hits = []
    for i in items:
        words = [w for w in re.split(r"[^\w]+", i["name"].lower()) if len(w) >= 4]
        if i["name"].lower() in t or any(w in t for w in words) or (
                i.get("location") and i["location"].split(",")[0].strip().lower() in t):
            hits.append(i)
    return hits


def extract(pb: playbooks.Playbook, items: list[dict], text: str) -> dict:
    """Fields the caller just gave, by pattern (budget, type, timeline ...), plus name / email / location."""
    found: dict[str, str] = {}
    for f in pb.fields:
        for pat in f.patterns:
            if m := re.search(pat, text, re.I):
                found[f.key] = m.group(0).strip()
                break
    if any(f.key == "location" for f in pb.fields):
        locs = {i["location"].split(",")[0].strip() for i in items if i.get("location")}
        for loc in locs:
            if loc and loc.lower() in text.lower():
                found["location"] = loc
                break
        else:
            if m := re.search(r"\b(?:in|near|at|around)\s+([A-Z][a-zA-Z]+(?:\s[A-Z][a-zA-Z]+)?)", text):
                found["location"] = m.group(1)
    if m := NAME_RX.search(text):
        found["name"] = m.group(1).strip().title()
    if m := EMAIL_RX.search(text):
        found["email"] = m.group(0).lower()
    return found


def score(pb: playbooks.Playbook, requirements: dict, interests: list[str], booked: bool) -> tuple[int, str]:
    """0-100 and hot / warm / cold. Answered qualification questions, interest in a listed item, a near timeline and
    a booked visit all raise it."""
    s = sum(f.weight for f in pb.fields if requirements.get(f.key))
    s += 10 if interests else 0
    if re.search(r"immediately|asap|urgent|this (?:week|month)|turant|jaldi|is mahine|within \d+ (?:days|weeks)",
                 str(requirements.get("timeline", "")), re.I):
        s += 15
    s += 30 if booked else 0
    s = max(0, min(100, s))
    return s, "hot" if s >= 70 else "warm" if s >= 40 else "cold"


def _first(name: str) -> str:
    return f" {name.split()[0]}" if name else ""


def _line(lang: str, key: str, **kw) -> str:
    table = L.get(lang) or L["en"]
    return (table.get(key) or L["en"][key]).format(**kw)


def opening(ctx: SalesContext, language: str, direction: str) -> str:
    lang = language if language in L else "en"
    pb = ctx.playbook
    kw = {"company": ctx.company, "items": pb.items, "booking": pb.booking, "name": _first(ctx.customer_name),
          "interest": (ctx.interests[0] if ctx.interests else pb.items)}
    if ctx.purpose == "reminder" and ctx.appointment:
        kw.update(item=f" at {ctx.appointment['item']}" if ctx.appointment.get("item") else "",
                  when=when_text(ctx.appointment["starts_at"], ctx.tz_minutes),
                  booking=ctx.appointment.get("kind") or pb.booking)
        return _line(lang, "open_reminder", **kw)
    if ctx.purpose == "survey":
        return _line(lang, "open_survey", **kw)
    if ctx.purpose == "follow_up":
        return _line(lang, "open_follow_up", **kw)
    return _line(lang, "open_sales_out" if direction == "outbound" else "open_sales_in", **kw)


def _next_question(ctx: SalesContext, lang: str) -> str | None:
    for f in ctx.playbook.fields:
        if not ctx.requirements.get(f.key):
            return f.question_hi if lang == "hi" else f.question_en
    return None


def _answer_catalog(ctx: SalesContext, text: str) -> str:
    """A spoken answer from catalog rows only (prices / availability / options)."""
    if not (PRICE_Q.search(text) or AVAIL_Q.search(text) or LIST_Q.search(text)):
        return ""
    if not ctx.items:
        return L["en"]["no_catalog"]
    hits = match_items(ctx.items, text)
    if not hits:  # no specific item named: filter by what we know (location / type), else list the first few
        loc = str(ctx.requirements.get("location", "")).lower()
        kind = str(ctx.requirements.get("type") or ctx.requirements.get("model") or "").lower()
        hits = [i for i in ctx.items if (not loc or loc in (i.get("location") or "").lower())
                and (not kind or kind in f"{i.get('category', '')} {i['name']}".lower())] or ctx.items
    hits = hits[:3]
    return " ".join(item_line(i) + "." for i in hits) + " "


# ----------------------------------------------------------------- the engine
async def respond(provider: LLMProvider | None, ctx: SalesContext, state: dict, history: list[dict], text: str,
                  now: datetime | None = None) -> cv.Turn:
    now = now or datetime.now(UTC)
    lang = state.get("language", "en")
    stage = state.get("stage", "greeting")
    text = (text or "").strip()
    meta: dict[str, Any] = {}
    prefix = ""

    # 1) safety: identical rules to support calls
    if not text:
        state["silences"] = state.get("silences", 0) + 1
        if state["silences"] >= 3:
            return cv.Turn(_cv(lang, "silence_end"), end=True, language=lang, stage="ended", meta={"outcome": "no_answer"})
        return cv.Turn(_cv(lang, "silence"), language=lang, stage=stage)
    state["silences"] = 0
    if cv.OPT_OUT.search(text):
        return cv.Turn(_cv(lang, "opt_out"), end=True, opt_out=True, language=lang, stage="ended",
                       meta={"outcome": "opted_out", "status": "not_interested"})
    if cv.HUMAN.search(text):
        if ctx.has_human_line:
            return cv.Turn(_cv(lang, "human"), transfer=True, escalate="Caller asked for a human.", language=lang,
                           stage="transferred", meta={"outcome": "human"})
        return cv.Turn(_cv(lang, "human_later"), end=True, escalate="Caller asked for a human.", language=lang,
                       stage="ended", meta={"outcome": "human"})
    if cv.LATER.search(text) and stage in {"greeting", "discuss"}:
        when, words = cv._when(now, text, lang if lang in cv.T else "en")
        return cv.Turn(_cv(lang, "later").format(when=words), end=True, callback_at=when, language=lang,
                       stage="ended", meta={"outcome": "callback"})
    if cv.END.search(text) and stage not in {"survey_rate", "survey_comment"}:
        return cv.Turn(_line(lang, "close", name=_first(ctx.customer_name)), end=True, language=lang, stage="ended",
                       meta={"outcome": "ended"})
    if (code := _language_request(text)) and code != lang:
        state["language"] = lang = code
        prefix = cv.T["hi"]["language"] if code == "hi" else cv.T["en"]["language"] if code == "en" else ""
    if cv.REPEAT.search(text) and state.get("last_say"):
        return cv.Turn(state["last_say"], language=lang, stage=stage)
    if NOT_INTERESTED.search(text) and stage not in {"survey_rate", "survey_comment"}:
        return cv.Turn(_line(lang, "not_interested"), end=True, language=lang, stage="ended",
                       meta={"outcome": "ended", "status": "not_interested"})

    # 2) understanding
    fields = extract(ctx.playbook, ctx.items, text)
    interests = [i["name"] for i in match_items(ctx.items, text)]
    if fields:
        meta["fields"] = fields
        ctx.requirements.update({k: v for k, v in fields.items() if k not in {"name", "email"}})
    if interests:
        meta["interests"] = interests
        ctx.interests = list(dict.fromkeys(ctx.interests + interests))
        # asking about a listed project already tells us where: don't ask "which area?" next
        picked = next((i for i in ctx.items if i["name"] == interests[0]), {})
        if picked.get("location") and not ctx.requirements.get("location") and any(
                f.key == "location" for f in ctx.playbook.fields):
            ctx.requirements["location"] = picked["location"].split(",")[0].strip()
            meta.setdefault("fields", {})["location"] = ctx.requirements["location"]
    when = parse_when(text, now, ctx.tz_minutes)
    yes = bool(cv.YES.search(text)) and not cv.NO.search(text)
    no = bool(cv.NO.search(text)) and not cv.YES.search(text)
    pb = ctx.playbook
    item_name = (ctx.interests[0] if ctx.interests else (ctx.appointment or {}).get("item", ""))
    item_part = f" at {item_name}" if item_name else ""

    def turn(say: str, new_stage: str, **kw) -> cv.Turn:
        return cv.Turn(prefix + say, language=lang, stage=new_stage, meta=meta, **kw)

    # 3) purpose-specific stages
    if ctx.purpose == "survey":
        if stage in {"greeting", "survey_rate"}:
            rating = cv._csat(text)
            if rating is None:
                return turn(_cv(lang, "csat"), "survey_rate")
            meta["rating"] = rating
            return turn(_line(lang, "survey_comment"), "survey_comment", csat=rating)
        meta.update(comment=text[:500], outcome="survey_done")
        return turn(_line(lang, "survey_done"), "ended", end=True)

    if ctx.purpose == "reminder" and stage == "greeting":
        if yes:
            meta.update(appointment="confirmed", outcome="confirmed")
            return turn(_line(lang, "reminder_ok"), "ended", end=True)
        if no or when:
            meta["appointment"] = "reschedule"
            if when:
                state["proposed"] = when.isoformat()
                return turn(_line(lang, "confirm_booking", booking=pb.booking, item=item_part,
                                  when=when_text(when, ctx.tz_minutes)), "confirm_booking")
            return turn(_line(lang, "reminder_change"), "ask_time")

    if stage == "confirm_booking":
        if yes:
            at = datetime.fromisoformat(state.pop("proposed"))
            meta["book"] = {"starts_at": at.isoformat(), "item": item_name, "kind": pb.booking}
            channel = " by SMS or email" if ctx.has_email and ctx.can_email else " by SMS" if ctx.can_sms else ""
            say = _line(lang, "booked", booking=pb.booking, item=item_part, when=when_text(at, ctx.tz_minutes))
            return turn(say + _line(lang, "offer_details", channel=channel if lang == "en" else ""), "offer_details")
        if when:
            state["proposed"] = when.isoformat()
            return turn(_line(lang, "confirm_booking", booking=pb.booking, item=item_part,
                              when=when_text(when, ctx.tz_minutes)), "confirm_booking")
        return turn(_line(lang, "other_time"), "ask_time")

    if stage == "offer_details":
        if yes or SMS_RX.search(text) or EMAIL_WORD.search(text):
            meta["send_details"], said = _details(ctx, lang, text)
            meta["outcome"] = "booked"
            return turn(said + _line(lang, "close", name=_first(ctx.customer_name)), "ended", end=True)
        meta["outcome"] = "booked"
        return turn(_line(lang, "no_details") + _line(lang, "close", name=_first(ctx.customer_name)), "ended", end=True)

    if when and (stage in {"ask_time", "offer_booking"} or BOOK_Q.search(text)):
        state["proposed"] = when.isoformat()
        return turn(_line(lang, "confirm_booking", booking=pb.booking, item=item_part,
                          when=when_text(when, ctx.tz_minutes)), "confirm_booking")
    if stage == "offer_booking" and yes or BOOK_Q.search(text) and not when:
        return turn(_line(lang, "ask_time", booking=pb.booking), "ask_time")
    if stage == "offer_booking" and no:
        return turn(_line(lang, "offer_details", channel=" by SMS" if lang == "en" and ctx.can_sms else ""),
                    "offer_details_only")
    if stage == "offer_details_only":
        said = ""
        if yes or SMS_RX.search(text) or EMAIL_WORD.search(text):
            meta["send_details"], said = _details(ctx, lang, text)
        meta["outcome"] = "qualified"
        return turn(said + _line(lang, "close", name=_first(ctx.customer_name)), "ended", end=True)

    # 4) discuss: answer from the catalog, then ask the next qualification question
    answer = _answer_catalog(ctx, text)
    if answer and answer == state.get("last_answer") and not (PRICE_Q.search(text) or AVAIL_Q.search(text)):
        answer = ""  # never read the same catalog line twice in a row unless asked again
    state["last_answer"] = answer or state.get("last_answer", "")
    question = _next_question(ctx, lang)
    if provider is not None and getattr(provider, "available", False):
        reply = await _model_reply(provider, ctx, history, text, lang, answer, question)
        if reply:
            for k, v in (reply.get("fields") or {}).items():
                if isinstance(v, str) and v.strip() and k in {f.key for f in pb.fields} | {"name", "email"}:
                    meta.setdefault("fields", {})[k] = v.strip()[:200]
                    if k not in {"name", "email"}:
                        ctx.requirements[k] = v.strip()[:200]
            if reply.get("status") == "needs_human":
                return cv.Turn(prefix + reply["reply"] + " " + _cv(lang, "human_later"), end=not ctx.has_human_line,
                               transfer=ctx.has_human_line, escalate=str(reply.get("reason") or "Needs a human."),
                               language=lang, stage="ended", meta={**meta, "outcome": "human"})
            if reply.get("status") == "offer_booking":
                return turn(reply["reply"], "offer_booking")
            return turn(reply["reply"], "discuss")
    if question is None:
        return turn(answer + _line(lang, "all_set", booking=pb.booking), "offer_booking")
    return turn(_line(lang, "next", answer=answer, question=question), "discuss")


def _details(ctx: SalesContext, lang: str, text: str) -> tuple[str, str]:
    """(channel, sentence). Only promises an immediate send when that channel is configured."""
    wants_email = bool(EMAIL_WORD.search(text))
    if wants_email and ctx.has_email and ctx.can_email:
        return "email", _line(lang, "details_sent")
    if ctx.can_sms and not wants_email:
        return "sms", _line(lang, "details_sent")
    if ctx.has_email and ctx.can_email:
        return "email", _line(lang, "details_sent")
    return "team", _line(lang, "details_team")


def _cv(lang: str, key: str) -> str:
    return (cv.T.get(lang) or cv.T["en"])[key]


def _language_request(text: str) -> str | None:
    t = text.lower()
    if not re.search(r"speak|talk|baat|in |mein|me\b|please|language|bhasha|भाषा|में", t):
        return None
    for word, code in playbooks.LANGUAGE_WORDS.items():
        if word in t:
            return code
    return None


async def _model_reply(provider: LLMProvider, ctx: SalesContext, history: list[dict], text: str, lang: str,
                       answer: str, question: str | None) -> dict | None:
    pb = ctx.playbook
    language = playbooks.language_name(lang)
    system = (
        f"You are Autopilot, an AI voice assistant for {ctx.company} ({pb.label}), on a phone call. You are an AI and "
        "never claim to be human. Sound like a warm, professional sales executive: short natural sentences, at most "
        "three, no lists or markdown, ONE question at a time.\n"
        f"Your goals: answer questions about the {pb.items}, understand what the caller needs, and offer to book a "
        f"{pb.booking} when they are interested.\n"
        "Prices, availability and offers: use ONLY the CATALOG lines (and KNOWLEDGE passages). If something is not "
        "there, say you will have the team confirm it; never invent a price, discount, unit count, date or legal "
        "promise. Do not pressure the caller.\n"
        f"Reply in {language}.\n"
        'Reply with JSON only: {"reply": "<what to say>", "status": "continue" | "offer_booking" | "needs_human", '
        '"fields": {"<field>": "<answer heard>"}, "reason": "<if needs_human>"}. '
        f"Known fields: {', '.join(f.key for f in pb.fields)}, name, email. Use offer_booking when you just asked "
        f"whether they want to book a {pb.booking}.")
    context = (f"CATALOG:\n{catalog_text(ctx.items)}\n\nKNOWLEDGE:\n{ctx.knowledge or '(nothing)'}\n\n"
               f"What we know about the caller: {ctx.requirements or '(nothing yet)'}; interested in: "
               f"{', '.join(ctx.interests) or '(not said)'}.\n"
               f"Facts you may state now: {answer or '(none)'}\n"
               f"Next useful question: {question or f'offer to book a {pb.booking}'}")
    messages = [{"role": "system", "content": system}, {"role": "user", "content": context}]
    for h in history[-10:]:
        messages.append({"role": "assistant" if h["role"] == "agent" else "user", "content": h["text"]})
    messages.append({"role": "user", "content": text})
    try:
        result = await provider.complete(messages)
    except LLMError:
        return None
    data = extract_json(result.content)
    if data and isinstance(data.get("reply"), str) and data["reply"].strip():
        return data
    return None
