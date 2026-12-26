"""Central orchestrator: the 10-step problem-solving engine.

  receive -> understand -> clarify -> analyze -> plan -> delegate -> execute -> verify -> deliver -> improve

One planner call returns the understanding (intent, domain, urgency, complexity), any clarifying questions that
only the user can answer, a root-cause analysis (constraints, dependencies) and the execution plan. If essential
information is missing the run stops at *clarify* and asks; otherwise it continues. A deterministic safety check
(agents/safety.py) adds emergency / crisis information regardless of what the model does. Feedback the user gave
on earlier answers is fed into every specialist (*improve*).

The plan is a small dependency graph. Steps whose prerequisites are satisfied run *concurrently*
(bounded by MAX_PARALLEL_AGENTS), each specialist with its own database session and least-privilege
tool set; dependent steps receive their prerequisites' outputs as shared context. Every hand-off is
recorded as a structured AgentMessage (task id, parent task, source, target, type, priority, status).
For multi-agent runs a QA reviewer checks the combined work before the final synthesis.

The orchestrator is an explicit, framework-free state machine (no lock-in); every phase emits events
that are persisted and streamed to the UI.
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
import time
from collections import Counter
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy.orm import Session

from ..config import settings
from ..db import SessionLocal
from ..llm import LLMError, LLMProvider, LLMResult, ToolCall, routing
from ..models import AgentConfig, AgentMessage, Memory, MessageFeedback, dumps
from ..security.policy import agent_may_use, needs_approval
from ..services import approvals as approval_service
from ..services.audit import record
from ..tools import REGISTRY, ToolContext, ToolError, invoke
from . import safety
from .registry import AGENTS, AgentSpec
from .router import route

log = logging.getLogger("copilot.orchestrator")

Emit = Callable[[str, dict[str, Any]], Awaitable[None]]
TokenSink = Callable[[str, bool], Awaitable[None]]  # (text delta, reset) — streamed answer tokens, not persisted
ProviderFactory = Callable[[str | None], LLMProvider]

PHASES = ("receive", "understand", "clarify", "analyze", "plan", "delegate", "execute", "verify", "deliver", "improve")
LANGUAGES = {
    "en": "English", "hi": "Hindi (Devanagari script)", "ur": "Urdu", "bn": "Bengali", "mr": "Marathi",
    "ta": "Tamil", "te": "Telugu", "gu": "Gujarati", "pa": "Punjabi", "kn": "Kannada", "ml": "Malayalam",
    "es": "Spanish", "fr": "French", "de": "German", "pt": "Portuguese", "it": "Italian", "ru": "Russian",
    "ar": "Arabic", "zh": "Chinese (Simplified)", "ja": "Japanese", "ko": "Korean", "tr": "Turkish",
    "id": "Indonesian",
}
URGENCY = {"low", "normal", "high", "emergency"}
COMPLEXITY = {"simple", "moderate", "complex"}
CLARIFY_HEADER = "Before I start, I need a few details so the solution fits your situation:"

# (user_id, agent_id) -> steps that agent is executing right now (live "working" status; this process only)
ACTIVE_STEPS: Counter = Counter()
ACTIVE_WORK: dict[tuple, str] = {}  # same key -> what that agent is doing now (shown as its current task)
ToolGate = Callable[[AgentSpec, Any, dict], str]  # -> "allow" | "approve" | "deny"


@dataclass
class Roster:
    """A team of agents other than the chat's (e.g. the 27-agent control center).

    lead: requesting this id means "plan across the roster". reviewer: verifies multi-agent work.
    gate: decides each tool call. models: per-agent model overrides. planner_exclude: never planned as a step."""

    agents: dict[str, AgentSpec]
    enabled: set[str]
    lead: str
    reviewer: str
    default: str
    models: dict[str, str] = field(default_factory=dict)
    gate: ToolGate | None = None
    planner_exclude: set[str] = field(default_factory=set)
    always_review: bool = True


def default_gate(agent: AgentSpec, tool: Any, args: dict) -> str:
    if not agent_may_use(agent, tool.name):
        return "deny"
    return "approve" if needs_approval(tool, args) else "allow"


def _clean_list(value: Any, limit: int, size: int) -> list[str]:
    if not isinstance(value, list):
        return []
    return [str(v).strip()[:size] for v in value if str(v).strip()][:limit]


def parse_understanding(data: dict) -> dict[str, Any]:
    """Validate the planner's understanding/analysis fields (model output is untrusted)."""
    analysis = data.get("analysis") if isinstance(data.get("analysis"), dict) else {}
    return {
        "intent": str(data.get("intent", ""))[:300],
        "domain": str(data.get("domain", "general"))[:40] or "general",
        "urgency": data.get("urgency") if data.get("urgency") in URGENCY else "normal",
        "complexity": data.get("complexity") if data.get("complexity") in COMPLEXITY else "simple",
        "clarify": _clean_list(data.get("clarify"), 3, 300),
        "analysis": {"root_cause": str(analysis.get("root_cause", ""))[:600],
                     "constraints": _clean_list(analysis.get("constraints"), 6, 200),
                     "dependencies": _clean_list(analysis.get("dependencies"), 6, 200)},
    }


@dataclass
class StepResult:
    index: int
    id: str
    agent: str
    task: str
    output: str


@dataclass
class RunOutcome:
    response: str
    primary_agent: str
    agents: list[str]
    plan: list[dict[str, Any]]
    status: str = "completed"
    tool_calls: int = 0
    pending_approvals: list[str] = field(default_factory=list)
    error: str = ""
    usage: dict[str, int] = field(default_factory=lambda: {"prompt_tokens": 0, "completion_tokens": 0})
    review: dict[str, Any] | None = None
    understanding: dict[str, Any] | None = None
    safety: dict[str, Any] | None = None


def _preview(value: Any, limit: int = 300) -> Any:
    if isinstance(value, dict):
        return {k: _preview(v, limit) for k, v in value.items()}
    if isinstance(value, str) and len(value) > limit:
        return value[:limit] + "…"
    return value


def extract_json(text: str) -> dict | None:
    """Pull the first JSON object out of a model reply (handles ```json fences and chatter)."""
    fenced = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text, re.S)
    candidates = [fenced.group(1)] if fenced else []
    start = text.find("{")
    if start != -1:
        depth = 0
        for i in range(start, len(text)):
            if text[i] == "{":
                depth += 1
            elif text[i] == "}":
                depth -= 1
                if depth == 0:
                    candidates.append(text[start:i + 1])
                    break
    for c in candidates:
        try:
            value = json.loads(c)
            if isinstance(value, dict):
                return value
        except ValueError:
            continue
    return None


def normalize_plan(raw_steps: list, enabled: set[str], default_task: str, limit: int,
                   agents: dict[str, AgentSpec] | None = None) -> list[dict[str, Any]]:
    """Validate a planner's steps: known+enabled agents, unique ids, dependencies only on *earlier* steps (no cycles)."""
    steps: list[dict[str, Any]] = []
    seen: set[str] = set()
    for i, s in enumerate(raw_steps):
        if not isinstance(s, dict) or s.get("agent") not in (agents or AGENTS) or s["agent"] not in enabled:
            continue
        sid = str(s.get("id") or f"s{i + 1}")[:20]
        if sid in seen:
            sid = f"s{i + 1}"
        deps = [str(d) for d in (s.get("depends_on") or []) if str(d) in seen]
        steps.append({"id": sid, "agent": s["agent"], "task": str(s.get("task") or default_task)[:4000],
                      "depends_on": list(dict.fromkeys(deps))})
        seen.add(sid)
        if len(steps) >= limit:
            break
    return steps


def memory_block(memories: list[str]) -> str:
    """The exact text every agent receives from the user's Memory page (the page shows it as a preview)."""
    return ("The user's saved preferences and standing instructions (from their Memory settings):\n"
            + "\n".join(f"- {m}" for m in memories))


# Appended to every specialist and the synthesiser: what a good answer looks like, whatever the topic.
ANSWER_QUALITY = (
    "How to answer well: lead with the direct answer, then the reasoning that supports it. Work through the problem "
    "step by step before you write, and check facts, numbers and code before giving them. Be specific: exact steps, "
    "commands, figures and examples rather than generalities. When something is uncertain or needs facts you do not "
    "have, say so plainly instead of guessing. Keep the answer as short as the question allows.")
# How answers look in the chat, which renders these Markdown extras. In the answer instructions of chat runs only, so
# the agent router (which reads the task) never sees words like "video" or "chart" from it.
ANSWER_FORMAT = (
    "Formatting (the chat renders it): open longer answers with a one-line summary; use ## headings that start "
    "with one fitting emoji, **bold** for key terms, short lists and tables. Use a callout line \"> 💡 Tip:\" or "
    "\"> ⚠️ Warning:\" when it helps. Numbers that compare well go in one fenced ```chart block (JSON: type bar or "
    "line, title, labels, series with name and values); steps or flows in one ```mermaid block. Put a real image "
    "as ![alt](https URL) and a real video link (YouTube or .mp4) alone on its own line so it plays inline. Only "
    "use URLs you are sure exist, never invent one. A short question gets a short answer without decoration."
)


class Orchestrator:
    def __init__(self, provider: LLMProvider, db: Session, emit: Emit, *, run_id: str, conversation_id: str | None,
                 user_id: str | None = None, provider_factory: ProviderFactory | None = None,
                 session_factory: Callable[[], Session] = SessionLocal, language: str | None = None,
                 on_token: TokenSink | None = None, roster: Roster | None = None, auto_route: bool = False):
        self.provider = provider
        # auto_route: hard requests go to the strong model (llm/routing.py); off when the user picked a model
        self.auto_route = auto_route
        self.roster = roster
        self.agents: dict[str, AgentSpec] = roster.agents if roster else AGENTS
        self.hub = roster.lead if roster else "orchestrator"  # who delegates, reviews and synthesises
        self.gate: ToolGate = (roster.gate if roster and roster.gate else default_gate)
        self.language = language if language in LANGUAGES else None
        self.on_token = on_token
        self.understanding: dict[str, Any] = {}
        self.provider_factory = provider_factory
        self.session_factory = session_factory
        self.user_id = user_id
        self.db = db
        self.emit = emit
        self.run_id = run_id
        self.conversation_id = conversation_id
        self.tool_calls = 0
        self.pending: list[str] = []
        self.usage = {"prompt_tokens": 0, "completion_tokens": 0}
        self._requested: set[str] = set()
        from .custom import sync as sync_custom_agents

        sync_custom_agents(db)
        configs = {c.agent_id: c for c in db.query(AgentConfig).all()}
        self.configs = configs
        self.enabled = (set(roster.enabled) if roster else
                        {a for a in AGENTS if configs.get(a) is None or configs[a].enabled})
        self.memories = ([m.content for m in db.query(Memory).filter(Memory.user_id == user_id)
                          .order_by(Memory.created_at).limit(50)] if user_id else [])
        # improve: the user's recent written feedback on answers steers future answers
        self.feedback = ([(f.rating, f.agent, f.comment) for f in db.query(MessageFeedback)
                          .filter(MessageFeedback.user_id == user_id, MessageFeedback.comment != "")
                          .order_by(MessageFeedback.updated_at.desc()).limit(8)] if user_id else [])

    def guidance(self) -> str:
        """Per-user instructions appended to every specialist and the synthesiser."""
        parts = [ANSWER_QUALITY, ANSWER_FORMAT] if self.conversation_id else [ANSWER_QUALITY]
        if self.memories:
            parts.append(memory_block(self.memories))
        if self.feedback:
            parts.append("Feedback this user gave on earlier answers. Repeat what they liked and avoid what they "
                         "disliked:\n" + "\n".join(
                             f"- {'liked' if r > 0 else 'disliked'} ({self.agents[a].name if a in self.agents else 'answer'}): "
                             f"{c[:300]}" for r, a, c in self.feedback))
        if self.language:
            parts.append(f"Write your answer in {LANGUAGES[self.language]}, unless the user explicitly asks for "
                         "another language. Keep code, commands and proper nouns unchanged.")
        return "\n\n".join(parts)

    # ---------------------------------------------------------- utilities
    def _model_override(self, agent: AgentSpec) -> str:
        if self.roster is not None:
            return self.roster.models.get(agent.id, "")
        cfg = self.configs.get(agent.id)
        return cfg.model if cfg else ""

    def model_name_for(self, agent: AgentSpec) -> str:
        """The model this agent's steps run on ("" in demo mode), without building a provider."""
        if not getattr(self.provider, "available", False):
            return ""
        return ((self._model_override(agent) if self.provider_factory else "") or self._routed_model(agent.id)
                or getattr(self.provider, "model", ""))

    def _routed_model(self, agent_id: str = "") -> str:
        """The strong model when smart routing picks it for this request, else ""."""
        if not self.auto_route or not self.provider_factory or not getattr(self.provider, "available", False):
            return ""
        return routing.route(self.understanding, agent_id)[0]

    def provider_for(self, agent: AgentSpec) -> LLMProvider:
        model = self._model_override(agent) or self._routed_model(agent.id)
        if model and self.provider_factory:
            return self.provider_factory(model)
        return self.provider

    def lead_provider(self) -> LLMProvider:
        """The provider for the final synthesis: the strong model for hard requests."""
        model = self._routed_model()
        return self.provider_factory(model) if model and self.provider_factory else self.provider

    async def complete(self, provider: LLMProvider, messages: list[dict], tools: list[dict] | None = None,
                       stream: bool = False) -> LLMResult:
        """One model call. With stream=True (and a token sink + a streaming provider) answer text is forwarded
        token by token; if the model then decides to call tools instead, the streamed preamble is reset."""
        if stream and self.on_token and getattr(provider, "supports_streaming", False):
            async def delta(text: str) -> None:
                await self.on_token(text, False)

            async def reset() -> None:
                await self.on_token("", True)

            result = await provider.stream(messages, tools, delta, reset)
            if result.tool_calls:
                await self.on_token("", True)
        else:
            result = await provider.complete(messages, tools)
        usage = getattr(result, "usage", None) or {}
        self.usage["prompt_tokens"] += int(usage.get("prompt_tokens", 0))
        self.usage["completion_tokens"] += int(usage.get("completion_tokens", 0))
        return result

    async def message(self, *, task_id: str, source: str, target: str, kind: str, content: str,
                      payload: dict | None = None, status: str = "sent", priority: int = 5) -> None:
        """Record a structured agent-to-agent message and stream it."""
        self.db.add(AgentMessage(user_id=self.user_id, run_id=self.run_id, task_id=f"{self.run_id}:{task_id}",
                                 parent_task_id=self.run_id, source=source, target=target, type=kind,
                                 content=content[:4000], payload=dumps(payload or {}), priority=priority, status=status))
        self.db.commit()
        await self.emit("agent_message", {"task_id": task_id, "source": source, "target": target, "type": kind,
                                          "status": status, "content": _preview(content, 240)})

    # ----------------------------------------------------------------- run
    async def run(self, message: str, requested_agent: str = "auto",
                  history: list[dict[str, str]] | None = None, allow_clarify: bool = True) -> RunOutcome:
        history = history or []
        await self.emit("phase", {"phase": "receive", "chars": len(message)})
        alert = safety.check(message)
        if alert:
            await self.emit("safety", {"kind": alert["kind"]})
            allow_clarify = False  # never hold back an urgent answer behind questions

        await self.emit("phase", {"phase": "understand"})
        if self.roster is not None and requested_agent == self.roster.lead:
            requested_agent = "auto"  # the lead plans across the whole roster
        plan, source, intent = await self.plan(message, requested_agent, history)
        u = self.understanding
        if alert:
            u["urgency"] = "emergency"
        await self.emit("understanding", {k: u.get(k) for k in ("intent", "domain", "urgency", "complexity")})
        if self.auto_route and getattr(self.provider, "available", False):
            first = plan[0]["agent"] if plan else ""
            strong, why = routing.route(u, first)
            await self.emit("model_route", {"model": strong or getattr(self.provider, "model", ""),
                                            "strong": bool(strong), "reason": why})

        await self.emit("phase", {"phase": "clarify", "questions": len(u.get("clarify") or [])})
        if allow_clarify and u.get("clarify"):
            questions = u["clarify"]
            await self.emit("clarify", {"questions": questions})
            response = CLARIFY_HEADER + "\n\n" + "\n".join(f"{i}. {q}" for i, q in enumerate(questions, 1)) + (
                "\n\nReply with whatever you know (\"not sure\" is fine) and I'll take it from there.")
            await self.emit("phase", {"phase": "deliver"})
            return RunOutcome(response=response, primary_agent="orchestrator", agents=[], plan=plan,
                              status="needs_clarification", usage=self.usage, understanding=u)

        await self.emit("phase", {"phase": "analyze"})
        analysis = u.get("analysis") or {}
        if any(analysis.values()):
            await self.emit("analysis", analysis)

        await self.emit("phase", {"phase": "plan"})
        waves = self._waves(plan)
        await self.emit("plan", {"steps": plan, "source": source, "intent": intent,
                                 "parallel": any(len(w) > 1 for w in waves), "waves": [[s["id"] for s in w] for w in waves]})

        await self.emit("phase", {"phase": "delegate"})
        results: dict[str, StepResult] = {}
        semaphore = asyncio.Semaphore(max(1, settings.max_parallel_agents))
        await self.emit("phase", {"phase": "execute"})
        try:
            for wave in waves:
                outs = await asyncio.gather(
                    *(self._run_step(plan.index(s), s, message, history, results, len(plan), semaphore) for s in wave),
                    return_exceptions=True)
                for s, out in zip(wave, outs, strict=True):
                    if isinstance(out, BaseException):
                        raise out
                    results[s["id"]] = out
        except LLMError as exc:
            await self.emit("error", {"message": str(exc)})
            return RunOutcome(
                response=(f"{alert['notice']}\n\n" if alert else "")
                + f"⚠️ The language model request failed: {exc}\n\nNo further actions were taken.",
                primary_agent=plan[0]["agent"], agents=[s["agent"] for s in plan], plan=plan, status="failed",
                tool_calls=self.tool_calls, pending_approvals=self.pending, error=str(exc), usage=self.usage,
                understanding=u, safety=alert)

        ordered = [results[s["id"]] for s in plan]
        await self.emit("phase", {"phase": "verify"})
        review = await self.review(message, ordered)
        await self.emit("phase", {"phase": "deliver"})
        response = await self.synthesize(message, ordered, review)
        if alert:
            response = f"{alert['notice']}\n\n{response}"
        await self.emit("phase", {"phase": "improve", "feedback_notes": len(self.feedback),
                                  "memories": len(self.memories)})
        return RunOutcome(response=response, primary_agent=ordered[-1].agent if ordered else "general",
                          agents=list(dict.fromkeys(r.agent for r in ordered)), plan=plan,
                          tool_calls=self.tool_calls, pending_approvals=self.pending, usage=self.usage, review=review,
                          understanding=u, safety=alert)

    @staticmethod
    def _waves(plan: list[dict]) -> list[list[dict]]:
        """Group steps into waves: every step in a wave has all of its dependencies in earlier waves."""
        done: set[str] = set()
        remaining = list(plan)
        waves = []
        while remaining:
            wave = [s for s in remaining if all(d in done for d in s["depends_on"])]
            if not wave:  # defensive: normalize_plan already prevents cycles
                wave = remaining[:1]
            waves.append(wave)
            done.update(s["id"] for s in wave)
            remaining = [s for s in remaining if s not in wave]
        return waves

    async def _run_step(self, index: int, step: dict, original: str, history: list[dict],
                        results: dict[str, StepResult], total: int, semaphore: asyncio.Semaphore) -> StepResult:
        agent = self.agents[step["agent"]]
        async with semaphore:
            key = (self.user_id, agent.id)
            ACTIVE_STEPS[key] += 1
            ACTIVE_WORK[key] = step["task"][:240]
            try:
                return await self._step_body(index, step, agent, original, history, results, total)
            finally:
                ACTIVE_STEPS[key] -= 1
                if ACTIVE_STEPS[key] <= 0:
                    del ACTIVE_STEPS[key]
                    ACTIVE_WORK.pop(key, None)

    async def _step_body(self, index: int, step: dict, agent: AgentSpec, original: str, history: list[dict],
                         results: dict[str, StepResult], total: int) -> StepResult:
        await self.message(task_id=step["id"], source=self.hub, target=agent.id, kind="delegate",
                           content=step["task"], payload={"depends_on": step["depends_on"]})
        await self.emit("step_started", {"index": index, "id": step["id"], "agent": agent.id,
                                         "agent_name": agent.name, "task": _preview(step["task"], 400),
                                         "depends_on": step["depends_on"]})
        before = dict(self.usage)
        started = time.perf_counter()
        deps = [results[d] for d in step["depends_on"]]
        with self.session_factory() as step_db:
            output = await self.execute_step(agent, step["task"], original, history, deps, total, step_db,
                                             step_id=step["id"])
        ms = round((time.perf_counter() - started) * 1000)
        tokens = {k: self.usage[k] - before[k] for k in self.usage}
        model = self.model_name_for(agent)
        await self.message(task_id=step["id"], source=agent.id, target=self.hub, kind="result",
                           content=output, payload={"ms": ms, "tokens": tokens, "model": model}, status="completed")
        await self.emit("step_completed", {"index": index, "id": step["id"], "agent": agent.id, "ms": ms,
                                           "preview": _preview(output, 280)})
        return StepResult(index, step["id"], agent.id, step["task"], output)

    # ---------------------------------------------------------------- plan
    async def plan(self, message: str, requested: str, history: list[dict]) -> tuple[list[dict], str, str]:
        """Understand + clarify + analyze + plan in one model call. Returns (steps, source, intent); the full
        understanding (domain, urgency, complexity, clarify questions, analysis) is stored on self.understanding."""
        def single(agent_id: str, src: str, why: str) -> tuple[list[dict], str, str]:
            self.understanding = parse_understanding({"intent": why, "domain": agent_id})
            return [{"id": "s1", "agent": agent_id, "task": message, "depends_on": []}], src, why

        def routed() -> AgentSpec:
            if self.roster is None:
                return route(message, enabled=self.enabled)
            pool = self.enabled - self.roster.planner_exclude
            fallback = self.roster.default if self.roster.default in self.enabled else next(iter(sorted(pool)), "")
            return route(message, enabled=pool, agents=self.agents, default=fallback)

        if requested in self.agents:
            if requested in self.enabled:
                return single(requested, "user", "User selected a specific agent.")
            fallback = routed()
            why = "paused or stopped" if self.roster is not None else "disabled by an administrator"
            return single(fallback.id, "router", f"The {self.agents[requested].name} is {why}.")
        if not self.provider.available:
            return single(routed().id, "router", "Keyword routing (no model configured).")

        plannable = self.enabled - (self.roster.planner_exclude if self.roster else set())
        roster = "\n".join(f"- {a.id}: {a.description}" + (" [guidance only]" if a.status != "available" else "")
                           for a in self.agents.values() if a.id in plannable)
        recent = "\n".join(f"{m['role']}: {m['content'][:300]}" for m in history[-4:])
        prompt = (
            "You are the Master Orchestrator of a multi-agent problem-solving system.\n"
            "1. UNDERSTAND the request: intent, domain, urgency and complexity.\n"
            "2. CLARIFY: list questions ONLY when the answer depends on information that only the user has and no "
            "reasonable default exists (for example their country for a legal question, or the target role for a "
            "resume). If you can proceed by stating assumptions, do so and leave clarify empty. At most 3 questions. "
            "Never ask when the conversation already contains the answers.\n"
            "3. ANALYZE the underlying problem: likely root cause, constraints and dependencies (short phrases).\n"
            f"4. PLAN the minimum number of steps (1 to {settings.max_plan_steps}). Most requests need exactly ONE "
            "step. Use several steps only when different specialists are genuinely needed. Steps with no depends_on "
            "run IN PARALLEL; add depends_on (ids of earlier steps) only when a step needs another step's output. "
            "Each task must be a self-contained instruction.\n\nAgents:\n" + roster +
            '\n\nReply with JSON only: {"intent": "<one sentence>", "domain": "<one word>", '
            '"urgency": "low|normal|high|emergency", "complexity": "simple|moderate|complex", "clarify": [], '
            '"analysis": {"root_cause": "", "constraints": [], "dependencies": []}, '
            '"steps": [{"id": "s1", "agent": "<id>", "task": "<instruction>", "depends_on": []}]}'
        )
        user = (f"Recent conversation:\n{recent}\n\n" if recent else "") + f"User request:\n{message}"
        try:
            reply = await self.complete(self.provider, [{"role": "system", "content": prompt},
                                                        {"role": "user", "content": user}])
            data = extract_json(reply.content) or {}
            steps = normalize_plan(data.get("steps", []), plannable, message, settings.max_plan_steps, self.agents)
            if steps:
                self.understanding = parse_understanding(data)
                return steps, "planner", self.understanding["intent"]
        except LLMError as exc:
            log.warning("Planner failed, using router: %s", exc)
        return single(routed().id, "router", "Planner unavailable; keyword routing used.")

    # -------------------------------------------------------------- execute
    async def execute_step(self, agent: AgentSpec, task: str, original: str, history: list[dict],
                           deps: list[StepResult], total_steps: int, step_db: Session, step_id: str = "") -> str:
        if not self.provider.available:
            tools = ", ".join(agent.tools) or "none"
            return (f"**{agent.name}** was selected for this request.\n\n"
                    f"- Task: {task}\n- Tools available to this agent: {tools}\n\n"
                    "The orchestration pipeline ran in **demo mode** because no language model is configured, so no "
                    "answer was generated and no tools were executed. Set `LLM_PROVIDER` (openai / anthropic), "
                    "`LLM_BASE_URL`, `LLM_API_KEY` and `LLM_MODEL` in `backend/.env` — a local Ollama model works too.")

        provider = self.provider_for(agent)
        system = agent.system_prompt
        if agent.status != "available":
            system += "\n\nThis agent is RESTRICTED: you have no tools; give guidance only."
        if guidance := self.guidance():
            system += "\n\n" + guidance
        messages: list[dict] = [{"role": "system", "content": system}]
        messages += [{"role": m["role"], "content": m["content"]} for m in history[-settings.history_messages:]]
        if total_steps == 1 and task == original:
            user = original
        else:
            user = f"Original user request:\n{original}\n\nYour assigned step:\n{task}"
            if deps:
                user += "\n\nOutputs from the steps you depend on:\n" + "\n\n".join(
                    f"[{self.agents[d.agent].name}]\n{d.output[:4000]}" for d in deps)
        messages.append({"role": "user", "content": user})

        specs = [REGISTRY[n].spec() for n in agent.tools if n in REGISTRY]
        stream = total_steps == 1  # a lone specialist's answer IS the final answer, so stream it live
        for _ in range(settings.max_tool_iterations):
            result = await self.complete(provider, messages, specs or None, stream=stream)
            if not result.tool_calls:
                return result.content.strip() or "(no response)"
            messages.append({"role": "assistant", "content": result.content, "tool_calls": result.tool_calls})
            for call in result.tool_calls:
                output = await self.call_tool(agent, call, step_db, step_id=step_id, rationale=result.content or "")
                messages.append({"role": "tool", "tool_call_id": call.id, "name": call.name, "content": output})

        messages.append({"role": "user", "content": "Tool budget reached. Do not call more tools. "
                                                    "Give your best final answer from the results above."})
        result = await self.complete(provider, messages, specs or None, stream=stream)
        return result.content.strip() or "Stopped after reaching the tool-call limit."

    async def call_tool(self, agent: AgentSpec, call: ToolCall, step_db: Session | None = None,
                        step_id: str = "", rationale: str = "") -> str:
        self.tool_calls += 1
        tool = REGISTRY.get(call.name)
        args = call.arguments if isinstance(call.arguments, dict) else {}
        decision = self.gate(agent, tool, args) if tool is not None else "deny"
        if decision == "deny":
            await self.emit("tool_denied", {"agent": agent.id, "tool": call.name})
            record(self.db, "tool.denied", f"agent={agent.id}; tool={call.name}", actor=agent.id, user_id=self.user_id)
            return f"ERROR: tool '{call.name}' is not available to the {agent.name}."

        if decision == "approve":
            key = f"{tool.name}:{json.dumps(args, sort_keys=True)}"
            if key in self._requested:
                return "PENDING_APPROVAL: this exact action is already waiting for approval. Do not request it again."
            self._requested.add(key)
            approval = approval_service.create(self.db, user_id=self.user_id, tool=tool.name, arguments=args,
                                               agent=agent.id, run_id=self.run_id, conversation_id=self.conversation_id,
                                               reason=(" ".join(rationale.split())[:600]
                                                       or f"{tool.risk} action requested by {agent.name}"))
            self.pending.append(approval.id)
            await self.emit("approval_required", {"approval_id": approval.id, "agent": agent.id, "step_id": step_id,
                                                  "tool": tool.name, "risk": tool.risk, "args": _preview(args)})
            return (f"PENDING_APPROVAL (id {approval.id}): '{tool.name}' is a {tool.risk} action and requires human "
                    "approval. It has NOT been executed. Tell the user to review it in the Approvals panel; "
                    "it will run automatically once approved.")

        await self.emit("tool_call", {"agent": agent.id, "tool": tool.name, "risk": tool.risk, "args": _preview(args)})
        started = time.perf_counter()
        ok = True
        ctx = ToolContext(db=step_db or self.db, user_id=self.user_id, run_id=self.run_id,
                          conversation_id=self.conversation_id, agent=agent.id)
        try:
            output = await invoke(tool, args, ctx)
        except ToolError as exc:
            ok, output = False, f"ERROR: {exc}"
        except Exception as exc:  # noqa: BLE001 - a tool bug must never crash the run
            log.exception("Tool %s crashed", tool.name)
            ok, output = False, f"ERROR: tool failed unexpectedly ({type(exc).__name__})."
        ms = round((time.perf_counter() - started) * 1000)
        await self.emit("tool_result", {"agent": agent.id, "tool": tool.name, "ok": ok, "ms": ms,
                                        "preview": _preview(output, 400)})
        record(self.db, "tool.executed", f"agent={agent.id}; tool={tool.name}; ok={ok}; ms={ms}", actor=agent.id,
               user_id=self.user_id)
        return output

    # -------------------------------------------------------- review + synthesis
    async def review(self, original: str, results: list[StepResult]) -> dict[str, Any] | None:
        """QA reviewer checks multi-agent (or complex single-agent) output for gaps, contradictions and errors.
        Read-only: the reviewer gets no tools."""
        worth_reviewing = len(results) >= 2 or (results and self.understanding.get("complexity") == "complex") or (
            bool(results) and self.roster is not None and self.roster.always_review)
        reviewer_id = self.roster.reviewer if self.roster else "testing"
        if (not worth_reviewing or not self.provider.available or not settings.enable_qa_review
                or reviewer_id not in self.enabled):
            return None
        reviewer = self.agents[reviewer_id]
        work = "\n\n".join(f"[{self.agents[r.agent].name} — {r.task}]\n{r.output[:5000]}" for r in results)
        await self.message(task_id="review", source=self.hub, target=reviewer.id, kind="delegate",
                           content="Review the combined specialist outputs before synthesis.")
        key = (self.user_id, reviewer.id)
        ACTIVE_STEPS[key] += 1
        ACTIVE_WORK[key] = "Verifying the combined specialist outputs"
        try:
            reply = await self.complete(self.provider_for(reviewer), [
                {"role": "system", "content": reviewer.system_prompt + "\n\nYou are reviewing other agents' work. "
                 'Reply with JSON only: {"verdict": "pass" | "revise", "issues": ["<concrete issue>", ...]}'},
                {"role": "user", "content": f"User request:\n{original}\n\nWork to review:\n{work}"},
            ])
        except LLMError as exc:
            log.warning("QA review failed: %s", exc)
            return None
        finally:
            ACTIVE_STEPS[key] -= 1
            if ACTIVE_STEPS[key] <= 0:
                del ACTIVE_STEPS[key]
                ACTIVE_WORK.pop(key, None)
        data = extract_json(reply.content) or {}
        verdict = data.get("verdict") if data.get("verdict") in {"pass", "revise"} else "pass"
        issues = [str(i)[:400] for i in (data.get("issues") or []) if str(i).strip()][:10]
        review = {"verdict": verdict, "issues": issues}
        await self.message(task_id="review", source=reviewer.id, target=self.hub, kind="review",
                           content=f"{verdict}: " + ("; ".join(issues) or "no issues"), payload=review, status="completed")
        await self.emit("review", review)
        return review

    async def synthesize(self, original: str, results: list[StepResult], review: dict | None) -> str:
        if not results:
            return "No steps were executed."
        if len(results) == 1 or not self.provider.available:
            answer = results[-1].output if len(results) == 1 else "\n\n".join(
                f"### {self.agents[r.agent].name}\n{r.output}" for r in results)
            if len(results) == 1 and review and review["verdict"] == "revise" and review["issues"]:
                # the answer was already streamed, so QA findings are attached rather than silently rewritten
                answer += "\n\n---\n**Quality check: points to double-check**\n" + "\n".join(
                    f"- {i}" for i in review["issues"])
        else:
            joined = "\n\n".join(f"[Step {r.id} — {self.agents[r.agent].name}]\nTask: {r.task}\n{r.output[:6000]}"
                                 for r in results)
            qa = ""
            if review and review["issues"]:
                qa = "\n\nQA reviewer issues to resolve or state as limitations:\n" + "\n".join(
                    f"- {i}" for i in review["issues"])
            system = ("You are the orchestrator's synthesiser. Combine the specialist outputs into ONE coherent final "
                      "answer to the user's request. Check every part of the request is addressed, resolve conflicts, "
                      "remove repetition, keep code blocks and citations intact, and never claim an action happened "
                      "unless a step output confirms it. Mention unresolved gaps briefly. End with clear next steps "
                      "when the user has something to do.")
            if guidance := self.guidance():
                system += "\n\n" + guidance
            try:
                reply = await self.complete(self.lead_provider(), [
                    {"role": "system", "content": system},
                    {"role": "user", "content": f"User request:\n{original}\n\nSpecialist outputs:\n{joined}{qa}"},
                ], stream=True)
                answer = reply.content.strip() or joined
            except LLMError:
                answer = joined
            await self.message(task_id="synthesis", source=self.hub, target="user", kind="synthesis",
                               content=answer, status="completed")
        if self.pending:
            answer += (f"\n\n---\n⏳ **{len(self.pending)} action(s) awaiting your approval** in the Approvals panel. "
                       "Nothing gated has been executed yet.")
        return answer
