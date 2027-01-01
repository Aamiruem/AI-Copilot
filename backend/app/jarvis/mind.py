"""JARVIS master brain: model selection by task, and the decision record behind every answer.

Each request goes through the ten steps of the JARVIS core loop: understand, context, memory, complexity, model,
strategy, agents, execute, verify, explain. `decision()` reports what actually happened at each step for one request,
so the page can show it. It never claims more than happened: a model answer is reported as "not independently
checked", and an action is reported as prepared, not done, when it runs later on the user's device.

Model tiers (each falls back to the main model, LLM_MODEL, when it is not configured):
  fast       simple conversation              JARVIS_MODEL_FAST
  reasoning  complex, multi-step reasoning    JARVIS_MODEL_REASONING
  coding     programming questions            JARVIS_MODEL_CODING
  research   research and knowledge look-ups  JARVIS_MODEL_RESEARCH
Vision questions go to the vision model (vision.py) and speech is handled in the browser, so they are reported as
tiers but are not chosen here.
"""

import re
from types import SimpleNamespace

from ..config import settings
from . import insights

TIERS = {
    "fast": "simple conversation: the fast model",
    "reasoning": "complex reasoning: the strongest configured model",
    "coding": "programming: a coding-capable model",
    "research": "research: retrieval and knowledge",
    "vision": "visual question: the vision model",
    "skill": "instant skill: no language model needed",
}
RESEARCH_RX = re.compile(r"^\s*(?:do (?:a )?)?(?:deep )?research\b|\b(?:look up|find out|latest on)\b", re.I)
STEP_LABELS = [
    ("understand", "Understand"),
    ("context", "Context"),
    ("memory", "Memory"),
    ("complexity", "Complexity"),
    ("model", "Model"),
    ("strategy", "Strategy"),
    ("agents", "Agents"),
    ("execute", "Execute"),
    ("verify", "Verify"),
    ("explain", "Explain"),
]
AGENT_NAMES = {a[0]: a[1] for a in insights.AGENTS}


def tier_for(text: str, category: str, complex_task: bool, mode: str = "", vision: str = "") -> str:
    """Which kind of model this request needs."""
    if category == "code":
        return "coding"
    if complex_task or (mode and mode != "commander"):  # a short order in Commander mode wants a quick answer
        return "reasoning"
    if RESEARCH_RX.search(text):
        return "research"
    return "fast"


def model_for(tier: str) -> str:
    """The configured model for a tier, or "" to use the main model. Reasoning and coding fall back to the strong
    model (LLM_MODEL_STRONG, automatic on Gemini) when no JARVIS_MODEL_* is set for them."""
    configured = (getattr(settings, f"jarvis_model_{tier}", "") or "").strip()
    if not configured and tier in ("reasoning", "coding") and settings.llm_smart_routing:
        from ..llm.providers import strong_model

        configured = strong_model()
    return configured


def tier_table() -> list[dict]:
    """Every tier with the model it would use now (for the Engines page)."""
    out = []
    for tier, about in TIERS.items():
        configured = model_for(tier) if tier in ("fast", "reasoning", "coding", "research") else ""
        out.append({"tier": tier, "about": about, "model": configured, "default": not configured})
    return out


def _step(sid: str, value: str, state: str = "done") -> dict:
    label = dict(STEP_LABELS)[sid]
    return {"id": sid, "label": label, "value": value, "state": state}


def agent_for(intent: str, category: str, routed_by: str = "") -> str:
    return insights.agent_of(SimpleNamespace(intent=intent, category=category, routed_by=routed_by))


def decision(
    *,
    intent: str,
    category: str,
    complex_task: bool,
    tier: str,
    engine: str,
    model: str = "",
    routed_by: str = "",
    memories: int = 0,
    knowledge: int = 0,
    history: int = 0,
    skills: list[str] | None = None,
    actions: list[dict] | None = None,
    errors: list[str] | None = None,
    mode: str = "",
) -> dict:
    """The decision record for one single (not multi-task) request."""
    agent = agent_for(intent, category, routed_by)
    skills = skills or []
    acts = [a for a in (actions or []) if a.get("type") != "link"]
    if acts:
        verify = ("prepared", "Action prepared; it runs on your device, so its outcome is reported there.")
    elif engine == "builtin":
        verify = ("verified", "Answered by an instant skill from live data, not guessed by a model.")
    elif engine == "none":
        verify = ("failed", "No model answered, so nothing was done.")
    elif knowledge:
        verify = ("grounded", f"Model answer grounded in {knowledge} knowledge source{'s' * (knowledge != 1)}; "
                              "no action was taken.")
    else:
        verify = ("unchecked", "Model answer; no action was taken and its facts were not independently checked.")
    ctx = [f"{history} earlier turn{'s' * (history != 1)}" if history else "new conversation"]
    if mode:
        ctx.append(f"ALTRON {mode}")
    steps = [
        _step("understand", " · ".join(dict.fromkeys([intent.replace("_", " "), category]))),
        _step("context", ", ".join(ctx)),
        _step("memory", f"{memories} memor{'ies' if memories != 1 else 'y'}"
                        + (f", {knowledge} knowledge source{'s' * (knowledge != 1)}" if knowledge else ""),
              "done" if memories or knowledge else "skip"),
        _step("complexity", "complex: reasoned step by step" if complex_task else "simple"),
        _step("model", "instant skill" if engine == "builtin" else
              f"{tier} tier → {model or 'none'}" if engine != "none" else f"{tier} tier → no model available",
              "fail" if engine == "none" else "done"),
        _step("strategy", ("skill: " + ", ".join(skills)) if skills else "direct answer" if engine != "builtin"
              else "instant skill"),
        _step("agents", AGENT_NAMES.get(agent, agent)),
        _step("execute", {"builtin": "on this server, instantly", "local": "on-device model",
                          "cloud": "cloud model"}.get(engine, "not run"), "fail" if engine == "none" else "done"),
        _step("verify", verify[1], {"failed": "fail", "unchecked": "warn", "prepared": "warn"}.get(verify[0], "done")),
        _step("explain", "spoken and shown" if engine != "none" else "explained what is missing"),
    ]
    return {
        "intent": intent,
        "category": category,
        "complexity": "complex" if complex_task else "simple",
        "tier": "skill" if engine == "builtin" else tier,
        "model": model,
        "routed_by": routed_by,
        "agent": agent,
        "agent_name": AGENT_NAMES.get(agent, agent),
        "verified": verify[0],
        "verify_note": verify[1],
        "errors": (errors or [])[:3],
        "steps": steps,
    }


def plan_decision(summary: dict, tasks: list[dict]) -> dict:
    """The decision record for a multi-task plan."""
    n = summary.get("total", len(tasks))
    done, failed, blocked = summary.get("done", 0), summary.get("failed", 0), summary.get("blocked", 0)
    agents = sorted({agent_for(t.get("intent", "chat"), t.get("category", "general")) for t in tasks})
    engines_used = sorted({t.get("engine") for t in tasks if t.get("engine")})
    state = "verified" if done == n else "partial" if done else "failed"
    note = f"{done} of {n} tasks finished" + (f", {failed} failed" if failed else "") + (
        f", {blocked} blocked by a failed input" if blocked else "") + "; each task has its own check note."
    steps = [
        _step("understand", f"{n} commands in one request"),
        _step("context", "earlier results passed to the tasks that need them"),
        _step("memory", "your saved memories applied to each task"),
        _step("complexity", "multi-step"),
        _step("model", ", ".join(engines_used) or "none", "done" if engines_used else "fail"),
        _step("strategy", f"{summary.get('parallel', 0)} in parallel, {summary.get('sequential', 0)} in order"),
        _step("agents", ", ".join(AGENT_NAMES.get(a, a) for a in agents)),
        _step("execute", f"{done} done" + (f", {failed} failed" if failed else ""),
              "done" if not failed else "warn" if done else "fail"),
        _step("verify", note, {"verified": "done", "partial": "warn"}.get(state, "fail")),
        _step("explain", "one line per task"),
    ]
    return {
        "intent": "multi",
        "category": "multi",
        "complexity": "multi-step",
        "tier": "plan",
        "model": "",
        "agent": "tasks",
        "agent_name": AGENT_NAMES["tasks"],
        "verified": state,
        "verify_note": note,
        "errors": [],
        "steps": steps,
    }
