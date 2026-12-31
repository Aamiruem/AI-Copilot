"""Typed shortcuts for JARVIS: "groq: explain this" sends one request to one model, "/weather Delhi" runs a skill."""

import re

from . import engines
from .actions import _r

_NAMES = r"gemini|openai|chat\s?gpt|gpt|claude|groq|openrouter|gateway|cloud|local|ollama"
_PREFIX = re.compile(rf"^\s*({_NAMES})\s*:\s*(\S.*)$", re.I | re.S)
_ASK = re.compile(r"^\s*(?:please\s+)?ask\s+(gemini|openai|chat\s?gpt|claude|groq)\b[\s,:]*(?:to\s+|about\s+)?(\S.*)$", re.I | re.S)
_ALIAS = {"chatgpt": "openai", "gpt": "openai"}
_SLASH = re.compile(r"^\s*/([a-z]+)(?:\s+(.*?))?\s*$", re.I | re.S)

# command -> (what it does, the sentence it stands for with {x} for the rest of the line, sentence without a rest)
SLASH = {
    "tasks": ("your open tasks", "what are my tasks", "what are my tasks"),
    "reminder": ("/reminder call Sam in 10 minutes", "remind me to {x}", ""),
    "timer": ("/timer 5 minutes", "set a timer for {x}", ""),
    "weather": ("/weather Delhi", "weather in {x}", "weather"),
    "news": ("/news or /news cricket", "news about {x}", "latest news"),
    "search": ("/search solar panels", "search the web for {x}", ""),
    "find": ("/find invoice, in your folders", "find files named {x}", ""),
    "largest": ("the largest files in Downloads, or /largest documents", "largest files in my {x}",
                "largest files in my downloads"),
    "duplicates": ("identical files in Downloads, or /duplicates pictures", "duplicate files in my {x}",
                   "duplicate files in my downloads"),
    "organize": ("tidy Downloads, after you confirm", "organize my downloads", "organize my downloads"),
    "remember": ("/remember I prefer short answers", "remember that {x}", ""),
    "slides": ("/slides solar energy", "make a presentation about {x}", ""),
    "status": ("CPU, memory and battery", "system status", "system status"),
    "brief": ("start my day", "start my day", "start my day"),
}


def label(engine_id: str) -> str:
    return {"cloud": "the cloud model", "local": "the local model", "ollama": "the local model",
            **engines.PROVIDER_LABELS}[engine_id]


def prefix(text: str) -> tuple[str, str]:
    """("groq", "translate this") for "groq: translate this"; also "ask Claude to ...". ("", text) without a prefix."""
    m = _PREFIX.match(text) or _ASK.match(text)
    if not m:
        return "", text
    name = "".join(m.group(1).lower().split())
    return _ALIAS.get(name, name), m.group(2).strip()


def choose(engine_id: str, policy: str) -> tuple[object | None, str, dict | None]:
    """(provider, policy, refusal) for a prefixed request. A prefix never weakens the privacy mode."""
    if engine_id in ("local", "ollama"):
        return None, "local_only", None
    if policy == "local_only":
        return None, policy, _r("engine_blocked", "system", "“This computer only” is on, so I didn't send that to "
                                f"{label(engine_id)}. Change the privacy mode in JARVIS settings first.")
    if engine_id == "cloud":
        return None, "cloud_only", None
    ready = engines.connected_providers()
    if engine_id in ready:
        return ready[engine_id], policy, None
    names = ", ".join(engines.PROVIDER_LABELS[k] for k in ready) or "no cloud model"
    return None, policy, _r("engine_missing", "system", f"{label(engine_id)} isn't connected to Autopilot. Connected now: "
                            f"{names}. You can add a model on the AI Models page.")


def slash(text: str) -> dict | None:
    """{"text": sentence} to run instead, or a ready answer (/help and mistakes); None when it isn't a command."""
    m = _SLASH.match(text)
    if not m:
        return None
    name, rest = m.group(1).lower(), (m.group(2) or "").strip()
    if name == "help":
        lines = [f"/{k}: {about}" for k, (about, _, _) in SLASH.items()]
        return _r("help", "chat", "Here is what you can type:\n" + "\n".join(lines)
                  + "\nStart with “gemini:”, “claude:”, “chatgpt:” or “local:” to choose the model for one request, "
                  "or with “double check:” to compare every connected AI.")
    if name not in SLASH:
        return _r("help", "chat", f"I don't know /{name}. Type /help to see every shortcut.")
    example, with_rest, alone = SLASH[name]
    if rest:
        return {"text": with_rest.replace("{x}", rest)}
    return {"text": alone} if alone else _r("help", "chat", f"Add the details, for example: {example}")
