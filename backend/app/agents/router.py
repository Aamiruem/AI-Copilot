"""Keyword router: fallback when no model is available or the planner fails."""
from .registry import AGENTS, AgentSpec


def score_agents(message: str, enabled: set[str] | None = None,
                 agents: dict[str, AgentSpec] | None = None) -> list[tuple[int, AgentSpec]]:
    text = f" {message.lower()} "
    scored = []
    for agent in (agents or AGENTS).values():
        if enabled is not None and agent.id not in enabled:
            continue
        hits = sum(1 for kw in agent.keywords if kw in text)
        if hits:
            scored.append((hits, agent))
    return sorted(scored, key=lambda x: x[0], reverse=True)


def route(message: str, requested: str = "auto", enabled: set[str] | None = None,
          agents: dict[str, AgentSpec] | None = None, default: str = "general") -> AgentSpec:
    pool = agents or AGENTS
    if requested in pool and (enabled is None or requested in enabled):
        return pool[requested]
    ranked = score_agents(message, enabled, pool)
    return ranked[0][1] if ranked else pool[default]
