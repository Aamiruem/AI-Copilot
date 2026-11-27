"""Keyword router: fallback when no model is available or the planner fails."""
from .registry import AGENTS, AgentSpec


def score_agents(message: str) -> list[tuple[int, AgentSpec]]:
    text = f" {message.lower()} "
    scored = []
    for agent in AGENTS.values():
        hits = sum(1 for kw in agent.keywords if kw in text)
        if hits:
            scored.append((hits, agent))
    return sorted(scored, key=lambda x: x[0], reverse=True)


def route(message: str, requested: str = "auto") -> AgentSpec:
    if requested in AGENTS:
        return AGENTS[requested]
    ranked = score_agents(message)
    return ranked[0][1] if ranked else AGENTS["general"]
