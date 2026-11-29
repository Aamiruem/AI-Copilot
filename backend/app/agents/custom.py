"""Custom agents created in the Control Center.

A custom agent is a role prompt, routing keywords and a subset of the tools the built-in agents already use.
It is registered into the same AGENTS registry, so it runs through the same orchestrator, safety rules,
tool permission checks and approval gates — it can never gain a capability the platform does not already have.
"""
from __future__ import annotations

import re

from sqlalchemy.orm import Session

from ..models import AgentConfig, CustomAgent, dumps, iso, loads, now_utc
from .registry import AGENTS, AgentSpec

PREFIX = "custom-"
_BUILTIN = {k for k in AGENTS if not k.startswith(PREFIX)}


def allowed_tools() -> list[str]:
    return sorted({t for k in _BUILTIN for t in AGENTS[k].tools})


def _spec(row: CustomAgent) -> AgentSpec:
    return AgentSpec(row.id, row.name, row.description or "Custom agent", row.prompt,
                     tuple(loads(row.tools, [])), tuple(loads(row.keywords, [])), "available")


def load_all(db: Session) -> int:
    rows = db.query(CustomAgent).all()
    for k in [k for k in AGENTS if k.startswith(PREFIX)]:
        del AGENTS[k]
    for row in rows:
        AGENTS[row.id] = _spec(row)
    return len(rows)


def sync(db: Session) -> None:
    """Cheap consistency check so every server process sees agents created by another process."""
    ids = {r[0] for r in db.query(CustomAgent.id).all()}
    if ids != {k for k in AGENTS if k.startswith(PREFIX)}:
        load_all(db)


def agent_dict(row: CustomAgent, enabled: bool = True) -> dict:
    return {"id": row.id, "name": row.name, "description": row.description, "prompt": row.prompt,
            "tools": loads(row.tools, []), "keywords": loads(row.keywords, []), "enabled": enabled,
            "created_by": row.created_by, "created_at": iso(row.created_at), "updated_at": iso(row.updated_at)}


def _validate(data: dict) -> dict:
    name = " ".join(str(data.get("name") or "").split())[:80]
    prompt = str(data.get("prompt") or "").strip()
    if len(name) < 3:
        raise ValueError("Give the agent a name (3+ characters).")
    if len(prompt) < 30:
        raise ValueError("Describe the agent's role and how it should work (at least 30 characters).")
    if len(prompt) > 6000:
        raise ValueError("The role prompt is too long (6000 characters max).")
    tools = list(dict.fromkeys(data.get("tools") or []))
    bad = [t for t in tools if t not in allowed_tools()]
    if bad:
        raise ValueError(f"Unknown or not allowed tools: {', '.join(bad)}.")
    keywords = [k.strip().lower()[:40] for k in data.get("keywords") or [] if k and k.strip()][:20]
    return {"name": name, "prompt": prompt, "tools": tools, "keywords": keywords,
            "description": str(data.get("description") or "").strip()[:200]}


def create(db: Session, data: dict, actor: str) -> CustomAgent:
    clean = _validate(data)
    slug = re.sub(r"[^a-z0-9]+", "-", clean["name"].lower()).strip("-")[:30] or "agent"
    agent_id, n = f"{PREFIX}{slug}", 2
    while agent_id in AGENTS or db.get(CustomAgent, agent_id):
        agent_id, n = f"{PREFIX}{slug}-{n}", n + 1
    row = CustomAgent(id=agent_id, name=clean["name"], description=clean["description"], prompt=clean["prompt"],
                      tools=dumps(clean["tools"]), keywords=dumps(clean["keywords"]), created_by=actor)
    db.add(row)
    db.commit()
    AGENTS[row.id] = _spec(row)
    return row


def update(db: Session, row: CustomAgent, data: dict) -> CustomAgent:
    clean = _validate({**agent_dict(row), **{k: v for k, v in data.items() if v is not None}})
    row.name, row.description, row.prompt = clean["name"], clean["description"], clean["prompt"]
    row.tools, row.keywords, row.updated_at = dumps(clean["tools"]), dumps(clean["keywords"]), now_utc()
    db.commit()
    AGENTS[row.id] = _spec(row)
    return row


def delete(db: Session, row: CustomAgent) -> None:
    AGENTS.pop(row.id, None)
    cfg = db.get(AgentConfig, row.id)
    if cfg:
        db.delete(cfg)
    db.delete(row)
    db.commit()
