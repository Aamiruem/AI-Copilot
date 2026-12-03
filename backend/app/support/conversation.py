"""Voice conversation engine: transparent, empathetic, one question at a time, grounded in evidence.

Deterministic safety intents are handled first and cannot be overridden by the model:
"stop calling me" (opt-out, recorded immediately), "I want a human" (transfer / escalation), "call me later"
(callback), "I don't want to continue" (polite end), language switch, repeat, and silence.
Everything else goes to the language model with the case details, evidence from connected systems and passages
from the company knowledge base. If the knowledge base has nothing relevant the agent says so and escalates
instead of inventing an answer. Without a model, an honest rule-based fallback explains the case status and
offers a human.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any

from ..agents.orchestrator import extract_json
from ..llm import LLMError, LLMProvider

YES = re.compile(r"\b(yes|yeah|yep|sure|ok(ay)?|go ahead|fine|correct|right|resolved|solved|done|haan?|ha|ji|"
                 r"bilkul|theek|thik|sahi)\b|हाँ|हां|जी|ठीक|बिल्कुल", re.IGNORECASE)
NO = re.compile(r"\b(no|nope|not really|nah|nahi|nahin|na)\b|नहीं|ना\b", re.IGNORECASE)
OPT_OUT = re.compile(r"stop calling|don'?t (ever )?call|do not call|never call|remove my (number|name)|"
                     r"unsubscribe|opt ?out|call mat (karo|kariye)|phone mat (karo|kariye)|कॉल मत|फ़?फोन मत", re.IGNORECASE)
HUMAN = re.compile(r"\b(human|real person|actual person|live agent|representative|executive|someone real|"
                   r"talk to (a |an )?(person|agent|someone)|manager|supervisor|insaan|aadmi)\b|इंसान|किसी व्यक्ति",
                   re.IGNORECASE)
LATER = re.compile(r"call (me )?(back )?later|call me tomorrow|not (a )?(good|convenient) time|i'?m busy|"
                   r"busy right now|baad (mein|me)|abhi nahi|kal call|बाद में|अभी नहीं|कल कॉल", re.IGNORECASE)
END = re.compile(r"don'?t want to continue|end (the|this) call|hang up|that'?s all|good ?bye|bye\b|"
                 r"band karo|बंद करो|बस इतना", re.IGNORECASE)
TO_HINDI = re.compile(r"hindi (mein|me|please)|speak (in )?hindi|हिंदी में|हिन्दी में", re.IGNORECASE)
TO_ENGLISH = re.compile(r"(speak |talk )?(in )?english please|english (mein|me)|speak english|अंग्रेज़?ी में",
                        re.IGNORECASE)
REPEAT = re.compile(r"repeat|say (that|it) again|come again|didn'?t (hear|catch|understand)|phir se|dobara|"
                    r"दोबारा|फिर से", re.IGNORECASE)
DIGITS = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "ek": 1, "do": 2, "teen": 3, "char": 4, "chaar": 4,
          "paanch": 5, "panch": 5, "एक": 1, "दो": 2, "तीन": 3, "चार": 4, "पांच": 5, "पाँच": 5}

T = {  # spoken lines (kept short: they are read aloud)
    "en": {
        "open_out": "Hello{name}! Namaste. I'm {assistant}, the automated customer support assistant from {company}. "
                    "I'm an AI assistant, not a person. I'm calling about your support case: {title}. A written note "
                    "of this call is kept on your case, and you can ask for a human or ask me to stop calling at any "
                    "time. Is this a convenient time to talk?",
        "open_in": "Hello! Namaste. You've reached {company} support. I'm {assistant}, an automated assistant, not a "
                   "person. You can ask for a human at any time. How can I help you today?",
        "silence": "Sorry, I didn't catch that. Could you say it again?",
        "silence_end": "I'm having trouble hearing you, so I'll end the call now. We'll follow up on your case. "
                       "Goodbye!",
        "opt_out": "Understood. I've recorded that we should not call you again, and we won't. Your case stays open "
                   "and you can still reach us any time. Goodbye!",
        "human": "Of course. I'm connecting you to a member of our support team now. I've shared a summary so you "
                 "won't need to repeat yourself.",
        "human_later": "Of course. No one from our team is available on this line right now, so I've passed your "
                       "case with a full summary to a human representative. They will contact you. Goodbye!",
        "later": "No problem. I'll arrange a call back {when}. Thank you, and goodbye!",
        "end": "Alright. Thank you for your time. Your case stays open and we'll keep working on it. Goodbye!",
        "confirm": "Has that resolved your issue?",
        "csat": "I'm glad it's sorted. On a scale of one to five, how satisfied are you with this support?",
        "close": "Thank you! I've updated your case. Have a wonderful day!",
        "not_resolved": "I'm sorry it isn't resolved yet. Could you tell me what's still not working?",
        "escalate_unresolved": "I'm sorry I couldn't resolve this myself. I've passed your case to a human "
                               "representative with everything we discussed, and they will contact you. Goodbye!",
        "fallback": "I understand, and I'm sorry for the trouble. Here's what I can see on your case: {status}. "
                    "I can't make changes myself on this call, so I'll pass it to a human representative who can. "
                    "Is that alright?",
        "language": "Sure, I'll continue in English. ",
    },
    "hi": {
        "open_out": "नमस्ते{name}! मैं {assistant} हूँ, {company} की ऑटोमेटेड कस्टमर सपोर्ट असिस्टेंट। मैं एक AI हूँ, "
                    "इंसान नहीं। मैंने आपके सपोर्ट केस, {title}, के बारे में कॉल किया है। इस कॉल का लिखित नोट आपके केस "
                    "में रखा जाएगा, और आप कभी भी किसी इंसान से बात करने या कॉल बंद करने के लिए कह सकते हैं। क्या "
                    "अभी बात करने का सही समय है?",
        "open_in": "नमस्ते! आप {company} सपोर्ट से बात कर रहे हैं। मैं {assistant} हूँ, एक ऑटोमेटेड असिस्टेंट, इंसान नहीं। "
                   "आप कभी भी किसी इंसान से बात करने के लिए कह सकते हैं। मैं आपकी क्या मदद कर सकती हूँ?",
        "silence": "माफ़ कीजिए, मैं सुन नहीं पाई। क्या आप फिर से बता सकते हैं?",
        "silence_end": "मुझे आपकी आवाज़ ठीक से नहीं आ रही, इसलिए मैं कॉल समाप्त कर रही हूँ। हम आपके केस पर आगे संपर्क "
                       "करेंगे। धन्यवाद!",
        "opt_out": "समझ गई। मैंने दर्ज कर लिया है कि आपको दोबारा कॉल नहीं किया जाएगा। आपका केस खुला रहेगा और आप कभी भी "
                   "हमसे संपर्क कर सकते हैं। धन्यवाद!",
        "human": "ज़रूर। मैं आपको अभी हमारी सपोर्ट टीम के एक सदस्य से जोड़ रही हूँ। मैंने पूरी जानकारी साझा कर दी है, ताकि "
                 "आपको दोबारा बताना न पड़े।",
        "human_later": "ज़रूर। अभी इस लाइन पर कोई उपलब्ध नहीं है, इसलिए मैंने आपका केस पूरी जानकारी के साथ हमारी टीम "
                       "के एक सदस्य को भेज दिया है। वे आपसे संपर्क करेंगे। धन्यवाद!",
        "later": "कोई बात नहीं। मैं {when} दोबारा कॉल की व्यवस्था कर देती हूँ। धन्यवाद!",
        "end": "ठीक है। आपके समय के लिए धन्यवाद। आपका केस खुला रहेगा और हम इस पर काम करते रहेंगे। नमस्ते!",
        "confirm": "क्या इससे आपकी समस्या हल हो गई?",
        "csat": "मुझे खुशी है कि यह हल हो गया। एक से पाँच तक, आप इस सहायता से कितने संतुष्ट हैं?",
        "close": "धन्यवाद! मैंने आपका केस अपडेट कर दिया है। आपका दिन शुभ हो!",
        "not_resolved": "माफ़ कीजिए कि यह अभी हल नहीं हुआ। क्या आप बता सकते हैं कि अभी भी क्या ठीक नहीं है?",
        "escalate_unresolved": "माफ़ कीजिए कि मैं इसे खुद हल नहीं कर पाई। मैंने आपका केस पूरी जानकारी के साथ हमारी टीम "
                               "के एक सदस्य को भेज दिया है, वे आपसे संपर्क करेंगे। धन्यवाद!",
        "fallback": "मैं समझती हूँ, असुविधा के लिए माफ़ी चाहती हूँ। आपके केस की स्थिति यह है: {status}। मैं इस कॉल पर "
                    "खुद बदलाव नहीं कर सकती, इसलिए मैं इसे हमारी टीम के एक सदस्य को भेज दूँगी। क्या यह ठीक है?",
        "language": "ज़रूर, अब मैं हिंदी में बात करूँगी। ",
    },
}


def _fx(lang: str) -> str:
    """Which fixed-line table to use for a language."""
    return lang if lang in T else "en"


@dataclass
class Turn:
    say: str
    end: bool = False
    transfer: bool = False
    opt_out: bool = False
    escalate: str = ""  # reason, when the case should go to a human
    callback_at: datetime | None = None
    resolved: bool | None = None
    csat: int | None = None
    language: str = "en"
    stage: str = ""
    meta: dict[str, Any] = field(default_factory=dict)


@dataclass
class CaseContext:
    company: str
    customer_name: str
    title: str
    description: str
    status_line: str
    evidence: list[str]
    knowledge: str  # fenced passages from the knowledge base (or "")
    has_human_line: bool
    assistant_name: str = "Autopilot"
    instructions: str = ""  # the owner's "how to handle calls" block (assistant.instruction_block)
    restricted: tuple[str, ...] = ()  # topics the assistant must decline
    hinglish: bool = False  # caller speaks Hindi in Roman script


def opening(ctx: CaseContext, language: str, direction: str) -> str:
    lang = language if language in T else "en"
    name = f" {ctx.customer_name.split()[0]}" if ctx.customer_name else ""
    key = "open_out" if direction == "outbound" else "open_in"
    return T[lang][key].format(name=name, company=ctx.company, title=ctx.title, assistant=ctx.assistant_name)


def _mentions(text: str, topic: str) -> bool:
    words = [w for w in re.split(r"\W+", topic.lower()) if len(w) > 2]
    return bool(words) and all(w in text.lower() for w in words)


def _when(now: datetime, text: str, lang: str) -> tuple[datetime, str]:
    if re.search(r"tomorrow|kal\b|कल", text, re.IGNORECASE):
        return now + timedelta(days=1), "tomorrow" if lang == "en" else "कल"
    return now + timedelta(hours=2), "in about two hours" if lang == "en" else "लगभग दो घंटे बाद"


def _csat(text: str) -> int | None:
    m = re.search(r"\b([1-5])\b", text)
    if m:
        return int(m.group(1))
    for word, n in DIGITS.items():
        if re.search(rf"(^|\W){re.escape(word)}(\W|$)", text.lower()):
            return n
    return None


async def respond(provider: LLMProvider | None, ctx: CaseContext, state: dict, history: list[dict], text: str,
                  now: datetime | None = None) -> Turn:
    """Advance the conversation by one customer utterance. Mutates `state` (stage, language, counters)."""
    now = now or datetime.now(UTC)
    lang = state.get("language", "en")
    if lang not in T:  # fixed lines exist in en/hi; other languages get English lines, model replies in theirs
        lang = "en" if provider is None or not getattr(provider, "available", False) else lang
    stage = state.get("stage", "greeting")
    text = (text or "").strip()
    prefix = ""

    if not text:
        state["silences"] = state.get("silences", 0) + 1
        if state["silences"] >= 3:
            return Turn(T[_fx(lang)]["silence_end"], end=True, language=lang, stage="ended", meta={"outcome": "no_answer"})
        return Turn(T[_fx(lang)]["silence"], language=lang, stage=stage)
    state["silences"] = 0

    # --- deterministic intents: always honoured, never second-guessed by the model
    if OPT_OUT.search(text):
        return Turn(T[_fx(lang)]["opt_out"], end=True, opt_out=True, language=lang, stage="ended",
                    meta={"outcome": "opted_out"})
    if HUMAN.search(text):
        if ctx.has_human_line:
            return Turn(T[_fx(lang)]["human"], transfer=True, escalate="Customer asked for a human.", language=lang,
                        stage="transferred", meta={"outcome": "human"})
        return Turn(T[_fx(lang)]["human_later"], end=True, escalate="Customer asked for a human.", language=lang,
                    stage="ended", meta={"outcome": "human"})
    if LATER.search(text) and stage in {"greeting", "discuss"}:
        when, words = _when(now, text, lang)
        return Turn(T[_fx(lang)]["later"].format(when=words), end=True, callback_at=when, language=lang, stage="ended",
                    meta={"outcome": "callback"})
    if END.search(text) and stage not in {"csat"}:
        return Turn(T[_fx(lang)]["end"], end=True, language=lang, stage="ended", meta={"outcome": "ended"})
    if TO_HINDI.search(text) and lang != "hi":
        state["language"] = lang = "hi"
        prefix = T["hi"]["language"]
    elif TO_ENGLISH.search(text) and lang != "en":
        state["language"] = lang = "en"
        prefix = T["en"]["language"]
    if REPEAT.search(text) and state.get("last_say"):
        return Turn(state["last_say"], language=lang, stage=stage)
    topic = next((t for t in ctx.restricted if _mentions(text, t)), None)
    if topic:
        say = ("माफ़ कीजिए, मैं इस विषय पर बात नहीं कर सकती। क्या आप किसी इंसान से बात करना चाहेंगे, या मैं किसी और चीज़ में "
               "मदद करूँ?" if _fx(lang) == "hi" else
               "I'm sorry, I can't discuss that topic on this call. Would you like me to connect you to a person, or "
               "is there something else I can help with?")
        return Turn(prefix + say, language=lang, stage=stage if stage != "greeting" else "discuss",
                    meta={"restricted": topic})

    # --- stage machine
    if stage == "greeting":
        if NO.search(text) and not YES.search(text):
            when, words = _when(now, text, lang)
            return Turn(T[_fx(lang)]["later"].format(when=words), end=True, callback_at=when, language=lang,
                        stage="ended", meta={"outcome": "callback"})
        state["stage"] = stage = "discuss"
        if YES.search(text) and len(text.split()) <= 4:
            text = "Yes, please go ahead and explain my case."
    if stage == "confirm":
        if YES.search(text) and not NO.search(text):
            state["stage"] = "csat"
            return Turn(prefix + T[_fx(lang)]["csat"], resolved=True, language=lang, stage="csat")
        state["unresolved_rounds"] = state.get("unresolved_rounds", 0) + 1
        if state["unresolved_rounds"] >= 2:
            return Turn(T[_fx(lang)]["escalate_unresolved"], end=True, resolved=False, language=lang, stage="ended",
                        escalate="Not resolved after two attempts on the call.", meta={"outcome": "unresolved"})
        state["stage"] = "discuss"
        if len(text.split()) <= 3:
            return Turn(prefix + T[_fx(lang)]["not_resolved"], resolved=False, language=lang, stage="discuss")
    if stage == "csat":
        score = _csat(text)
        return Turn(T[_fx(lang)]["close"], end=True, csat=score, language=lang, stage="ended",
                    meta={"outcome": "resolved"})

    # --- discuss: the model reasons over the case, evidence and knowledge base
    if provider is None or not getattr(provider, "available", False):
        state["stage"] = "fallback_offer"
        if stage == "fallback_offer":
            return Turn(T[_fx(lang)]["escalate_unresolved"], end=True, language=lang, stage="ended",
                        escalate="No AI model configured to resolve the case on the call.",
                        meta={"outcome": "unresolved"})
        return Turn(prefix + T[_fx(lang)]["fallback"].format(status=ctx.status_line), language=lang, stage="fallback_offer")

    reply = await _model_reply(provider, ctx, history, text, lang)
    say = prefix + reply.get("reply", "").strip()
    status = reply.get("status")
    if not say.strip():
        say = prefix + T[_fx(lang)]["silence"]
    if status == "needs_human":
        return Turn(say + " " + (T[_fx(lang)]["human"] if ctx.has_human_line else T[_fx(lang)]["human_later"]),
                    transfer=ctx.has_human_line, end=not ctx.has_human_line, language=lang,
                    escalate=str(reply.get("reason") or "The assistant could not resolve it with the information "
                                                         "available."),
                    stage="transferred" if ctx.has_human_line else "ended", meta={"outcome": "human"})
    if status == "solution_given":
        state["stage"] = "confirm"
        return Turn(f"{say} {T[_fx(lang)]['confirm']}", language=lang, stage="confirm")
    return Turn(say, language=lang, stage="discuss")


async def _model_reply(provider: LLMProvider, ctx: CaseContext, history: list[dict], text: str, lang: str) -> dict:
    from .playbooks import LANGUAGES

    if lang == "hi":
        language = ("Hinglish (everyday Hindi mixed with common English words, the way the caller talks; write "
                    "Hindi words in Devanagari so the Hindi voice reads them naturally)" if ctx.hinglish
                    else "Hindi (Devanagari script)")
    elif lang in LANGUAGES and lang != "en":
        language = f"{LANGUAGES[lang][0]} (its own script)"
    else:
        language = "Indian English (use simple Hinglish only if the customer does)"
    evidence = "\n".join(f"- {e}" for e in ctx.evidence) or "- (no system evidence yet)"
    system = (
        f"You are {ctx.assistant_name}, the automated customer support assistant of {ctx.company}, speaking with a "
        "customer on "
        "a phone call. You are an AI and never claim to be human. Speak naturally and warmly like a professional "
        "support executive: acknowledge feelings, use simple language, ask only ONE question at a time, do not repeat "
        "yourself, and keep each reply to at most three short sentences (it is spoken aloud; no lists or markdown).\n"
        "Facts: use ONLY the case details, the SYSTEM EVIDENCE and the KNOWLEDGE passages. Never invent a payment, "
        "refund, delivery or account status, and never say a refund, cancellation, replacement or account change "
        "has happened unless the evidence says so. If the answer depends on policy that is missing or contradictory, "
        "or the customer needs an action you cannot verify, choose needs_human. Sensitive account changes always "
        "need a human with identity verification.\n"
        f"Reply in {language}.\n"
        + (f"\n{ctx.instructions}\n\n" if ctx.instructions else "") +
        'Reply with JSON only: {"reply": "<what to say>", "status": "continue" | "solution_given" | "needs_human", '
        '"reason": "<why, if needs_human>"}. Use solution_given when you have explained a concrete answer or next '
        "step and want to check it resolved the problem.")
    context = (f"CASE: {ctx.title}\nDetails: {ctx.description[:1500]}\nCase status: {ctx.status_line}\n"
               f"SYSTEM EVIDENCE (from connected systems):\n{evidence}\n\nKNOWLEDGE:\n{ctx.knowledge or '(nothing found)'}")
    messages = [{"role": "system", "content": system}, {"role": "user", "content": context}]
    for h in history[-10:]:
        messages.append({"role": "assistant" if h["role"] == "agent" else "user", "content": h["text"]})
    messages.append({"role": "user", "content": text})
    try:
        result = await provider.complete(messages)
    except LLMError as exc:
        return {"reply": "", "status": "needs_human", "reason": f"AI model unavailable: {exc}"[:200]}
    data = extract_json(result.content)
    if data and isinstance(data.get("reply"), str):
        return data
    return {"reply": result.content.strip()[:600], "status": "continue"}
