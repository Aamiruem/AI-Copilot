"""Does this sentence contain a password, key or card number? Assistants must never put those in long-term memory."""
from __future__ import annotations

import re

_NAMED = re.compile(
    r"\b(?:pass\s?(?:word|code|phrase)|passwd|pwd|pin(?:\s?(?:code|number))?|otp|cvv|api[\s_-]?key|secret[\s_-]?key|"
    r"(?:access|auth|bearer|refresh)[\s_-]?token|private[\s_-]?key|client[\s_-]?secret|recovery[\s_-]?code)s?\b"
    r"[^.\n]{0,40}?(?:\bis\b|\bhai\b|=|:)\s*\S{3,}", re.I)
_SHAPE = re.compile(
    r"\bsk-[A-Za-z0-9_-]{16,}|\bAKIA[0-9A-Z]{16}\b|\bgh[pousr]_[A-Za-z0-9]{30,}|\bAIza[0-9A-Za-z_-]{30,}|"
    r"\bAQ\.[0-9A-Za-z_-]{20,}|\bxox[abpr]-[0-9A-Za-z-]{10,}|\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{5,}|"
    r"-----BEGIN [A-Z ]*PRIVATE KEY-----")
_CARD = re.compile(r"\b(?:\d[ -]?){13,19}\b")

REFUSAL = ("I don't store passwords, keys, PINs or card numbers in memory. Please keep that in a password manager.")
HIDDEN = "[hidden: it looked like a password or key]"


def _luhn(digits: str) -> bool:
    total = 0
    for i, ch in enumerate(reversed(digits)):
        n = int(ch) * (2 if i % 2 else 1)
        total += n - 9 if n > 9 else n
    return total % 10 == 0


def looks_secret(text: str) -> bool:
    t = text or ""
    if _NAMED.search(t) or _SHAPE.search(t):
        return True
    return any(_luhn(re.sub(r"\D", "", m.group())) for m in _CARD.finditer(t))
