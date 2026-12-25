"""Smart model routing: hard requests go to the strong model, everyday chat stays on the fast one.

The orchestrator's planner already rates each request (intent, domain, complexity). `needs_strong` turns that rating
into a choice, and `route` says which model that is and why, so the run can report it. Routing only happens when the
user has not picked a model in the AI Chat: their choice always wins.
"""
from __future__ import annotations

from ..config import settings
from .providers import strong_model

# specialists whose work is precise enough that the strong model pays off even for moderate requests
HARD_AGENTS = {"coding", "frontend", "backend", "database", "devops", "testing", "security", "data", "finance", "legal"}
HARD_DOMAINS = {"code", "coding", "programming", "software", "engineering", "math", "maths", "mathematics", "science",
                "data", "statistics", "finance", "legal", "law", "security", "medicine", "health", "research"}


def needs_strong(understanding: dict, agent_id: str = "") -> bool:
    """Whether this request (as the planner rated it) deserves the strong model."""
    complexity = str(understanding.get("complexity") or "simple").lower()
    if complexity == "complex":
        return True
    if complexity != "moderate":
        return False
    domain = str(understanding.get("domain") or "").lower()
    return agent_id in HARD_AGENTS or domain in HARD_DOMAINS


def route(understanding: dict, agent_id: str = "") -> tuple[str, str]:
    """(model name or "" for the everyday model, the reason in a few words)."""
    if not settings.llm_smart_routing:
        return "", "smart routing is off"
    model = strong_model()
    if not model:
        return "", "no strong model configured"
    if needs_strong(understanding, agent_id):
        complexity = understanding.get("complexity") or "moderate"
        return model, f"{complexity} {understanding.get('domain') or 'request'}: strong model with extended thinking"
    return "", "everyday request: fast model"
