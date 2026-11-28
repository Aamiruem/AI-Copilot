"""Deterministic safety checks that run before (and independently of) the language model.

If a request looks like a medical emergency or mentions self-harm, a fixed notice with emergency and crisis
numbers is put at the top of the answer. This does not depend on the model behaving well, and it never blocks
the request: the person still gets help with what they asked.
"""
import re

_SELF_HARM = re.compile(
    r"\b(suicid\w*|kill (?:myself|me)|end (?:it all|my life)|want to die|self[- ]?harm\w*|hurt myself|"
    r"no reason to live|cut(?:ting)? myself)\b|आत्महत्या|खुदकुशी|मरना चाहता|मरना चाहती|jaan de d",
    re.IGNORECASE,
)
_MEDICAL = re.compile(
    r"\b(chest pain|heart attack|can'?t breathe|cannot breathe|trouble breathing|difficulty breathing|"
    r"not breathing|having a stroke|signs of (?:a )?stroke|face drooping|unconscious|passed out|"
    r"severe bleeding|bleeding heavily|overdos\w*|been poisoned|seizure|anaphyla\w*|choking)\b|"
    r"सीने में दर्द|सांस नहीं|बेहोश",
    re.IGNORECASE,
)

MEDICAL_NOTICE = (
    "> **If this is happening now, contact emergency services immediately:** call **112** (India, EU), "
    "**911** (US, Canada), **999** (UK) or your local emergency number. Don't wait for an online answer."
)
SELF_HARM_NOTICE = (
    "> **You don't have to go through this alone.** If you might act on thoughts of harming yourself, call "
    "**112** (India, EU) or **911** (US) now. To talk to someone any time: **Tele-MANAS 14416** "
    "(India, free, 24/7), **988** (US, call or text), **116 123** (Samaritans, UK and Ireland)."
)


def check(message: str) -> dict | None:
    """Return {"kind", "notice"} when the message needs a safety notice, else None."""
    if _SELF_HARM.search(message):
        return {"kind": "self_harm", "notice": SELF_HARM_NOTICE}
    if _MEDICAL.search(message):
        return {"kind": "medical_emergency", "notice": MEDICAL_NOTICE}
    return None
