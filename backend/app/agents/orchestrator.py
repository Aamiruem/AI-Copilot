"""Central orchestrator: Understand -> Plan -> Delegate -> Execute -> Verify.

The orchestrator is a small explicit state machine (no framework lock-in). Each phase emits
structured events, which are persisted and streamed to the UI over WebSockets.
"""
from __future__ import annotations

import json
import logging
import re
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy.orm import Session

from ..config import settings
from ..llm import LLMError, LLMProvider, ToolCall
from ..security.policy import agent_may_use, needs_approval
from ..services import approvals as approval_service
from ..services.audit import record
from ..tools import REGISTRY, ToolContext, ToolError, invoke
from .registry import AGENTS, AgentSpec
from .router import route

log = logging.getLogger("copilot.orchestrator")

Emit = Callable[[str, dict[str, Any]], Awaitable[None]]


@dataclass
class StepResult:
    index: int
    agent: str
    task: str
    output: str


@dataclass
class RunOutcome:
    response: str
    primary_agent: str
    agents: list[str]
    plan: list[dict[str, str]]
    status: str = "completed"
    tool_calls: int = 0
    pending_approvals: list[str] = field(default_factory=list)
    error: str = ""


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


class Orchestrator:
    def __init__(self, provider: LLMProvider, db: Session, emit: Emit, *, run_id: str, conversation_id: str | None,
                 user_id: str | None = None):
        self.provider = provider
        self.user_id = user_id
        self.db = db
        self.emit = emit
        self.run_id = run_id
        self.conversation_id = conversation_id
        self.tool_calls = 0
        self.pending: list[str] = []
        self._requested: set[str] = set()

    # ------------------------------------------------------------------ run
    async def run(self, message: str, requested_agent: str = "auto",
                  history: list[dict[str, str]] | None = None) -> RunOutcome:
        history = history or []
        await self.emit("phase", {"phase": "understand"})
        await self.emit("phase", {"phase": "plan"})
        plan, source, intent = await self.plan(message, requested_agent, history)
        await self.emit("plan", {"steps": plan, "source": source, "intent": intent})

        await self.emit("phase", {"phase": "delegate"})
        results: list[StepResult] = []
        try:
            for i, step in enumerate(plan):
                agent = AGENTS[step["agent"]]
                await self.emit("step_started", {"index": i, "agent": agent.id, "agent_name": agent.name,
                                                 "task": _preview(step["task"], 400)})
                if i == 0:
                    await self.emit("phase", {"phase": "execute"})
                output = await self.execute_step(agent, step["task"], message, history, results, len(plan))
                results.append(StepResult(i, agent.id, step["task"], output))
                await self.emit("step_completed", {"index": i, "agent": agent.id, "preview": _preview(output, 280)})
        except LLMError as exc:
            await self.emit("error", {"message": str(exc)})
            return RunOutcome(
                response=f"⚠️ The language model request failed: {exc}\n\nNo further actions were taken.",
                primary_agent=plan[0]["agent"], agents=[s["agent"] for s in plan], plan=plan, status="failed",
                tool_calls=self.tool_calls, pending_approvals=self.pending, error=str(exc))

        await self.emit("phase", {"phase": "verify"})
        response = await self.verify(message, results)
        return RunOutcome(response=response, primary_agent=results[-1].agent if results else "general",
                          agents=list(dict.fromkeys(r.agent for r in results)), plan=plan,
                          tool_calls=self.tool_calls, pending_approvals=self.pending)

    # ----------------------------------------------------------------- plan
    async def plan(self, message: str, requested: str, history: list[dict]) -> tuple[list[dict], str, str]:
        if requested in AGENTS:
            return [{"agent": requested, "task": message}], "user", "User selected a specific agent."
        if not self.provider.available:
            agent = route(message)
            return [{"agent": agent.id, "task": message}], "router", "Keyword routing (no model configured)."

        roster = "\n".join(f"- {a.id}: {a.description}" + (" [restricted]" if a.status != "available" else "")
                           for a in AGENTS.values())
        recent = "\n".join(f"{m['role']}: {m['content'][:300]}" for m in history[-4:])
        prompt = (
            "You are the central orchestrator of a multi-agent assistant. Decompose the user's request into the "
            f"minimum number of steps (1 to {settings.max_plan_steps}). Most requests need exactly ONE step. Use "
            "several steps only when different specialists must work in sequence (e.g. research, then write code). "
            "Each task must be a self-contained instruction.\n\nAgents:\n" + roster +
            '\n\nReply with JSON only: {"intent": "<one sentence>", "steps": [{"agent": "<id>", "task": "<instruction>"}]}'
        )
        user = (f"Recent conversation:\n{recent}\n\n" if recent else "") + f"User request:\n{message}"
        try:
            reply = await self.provider.complete([{"role": "system", "content": prompt},
                                                  {"role": "user", "content": user}])
            data = extract_json(reply.content) or {}
            steps = [
                {"agent": s["agent"], "task": str(s.get("task") or message)[:4000]}
                for s in data.get("steps", []) if isinstance(s, dict) and s.get("agent") in AGENTS
            ][: settings.max_plan_steps]
            if steps:
                return steps, "planner", str(data.get("intent", ""))[:300]
        except LLMError as exc:
            log.warning("Planner failed, using router: %s", exc)
        agent = route(message)
        return [{"agent": agent.id, "task": message}], "router", "Planner unavailable; keyword routing used."

    # -------------------------------------------------------------- execute
    async def execute_step(self, agent: AgentSpec, task: str, original: str, history: list[dict],
                           previous: list[StepResult], total_steps: int) -> str:
        if not self.provider.available:
            tools = ", ".join(agent.tools) or "none"
            return (f"**{agent.name}** was selected for this request.\n\n"
                    f"- Task: {task}\n- Tools available to this agent: {tools}\n\n"
                    "The orchestration pipeline ran in **demo mode** because no language model is configured, so no "
                    "answer was generated and no tools were executed. Set `LLM_PROVIDER` (openai / anthropic), "
                    "`LLM_BASE_URL`, `LLM_API_KEY` and `LLM_MODEL` in `backend/.env` — a local Ollama model works too.")

        system = agent.system_prompt
        if agent.status != "available":
            system += "\n\nThis agent is RESTRICTED: you have no tools; give guidance only."
        messages: list[dict] = [{"role": "system", "content": system}]
        messages += [{"role": m["role"], "content": m["content"]} for m in history[-settings.history_messages:]]
        if total_steps == 1 and task == original:
            user = original
        else:
            user = f"Original user request:\n{original}\n\nYour assigned step:\n{task}"
            if previous:
                user += "\n\nOutputs from previous steps:\n" + "\n\n".join(
                    f"[{AGENTS[p.agent].name}]\n{p.output[:4000]}" for p in previous)
        messages.append({"role": "user", "content": user})

        specs = [REGISTRY[n].spec() for n in agent.tools if n in REGISTRY]
        for _ in range(settings.max_tool_iterations):
            result = await self.provider.complete(messages, specs or None)
            if not result.tool_calls:
                return result.content.strip() or "(no response)"
            messages.append({"role": "assistant", "content": result.content, "tool_calls": result.tool_calls})
            for call in result.tool_calls:
                output = await self.call_tool(agent, call)
                messages.append({"role": "tool", "tool_call_id": call.id, "name": call.name, "content": output})

        messages.append({"role": "user", "content": "Tool budget reached. Do not call more tools. "
                                                    "Give your best final answer from the results above."})
        result = await self.provider.complete(messages, specs or None)
        return result.content.strip() or "Stopped after reaching the tool-call limit."

    async def call_tool(self, agent: AgentSpec, call: ToolCall) -> str:
        self.tool_calls += 1
        tool = REGISTRY.get(call.name)
        args = call.arguments if isinstance(call.arguments, dict) else {}
        if tool is None or not agent_may_use(agent, call.name):
            await self.emit("tool_denied", {"agent": agent.id, "tool": call.name})
            record(self.db, "tool.denied", f"agent={agent.id}; tool={call.name}", actor=agent.id, user_id=self.user_id)
            return f"ERROR: tool '{call.name}' is not available to the {agent.name}."

        if needs_approval(tool):
            key = f"{tool.name}:{json.dumps(args, sort_keys=True)}"
            if key in self._requested:
                return "PENDING_APPROVAL: this exact action is already waiting for approval. Do not request it again."
            self._requested.add(key)
            approval = approval_service.create(self.db, user_id=self.user_id, tool=tool.name, arguments=args,
                                               agent=agent.id,
                                               run_id=self.run_id, conversation_id=self.conversation_id,
                                               reason=f"{tool.risk} action requested by {agent.name}")
            self.pending.append(approval.id)
            await self.emit("approval_required", {"approval_id": approval.id, "agent": agent.id,
                                                  "tool": tool.name, "risk": tool.risk, "args": _preview(args)})
            return (f"PENDING_APPROVAL (id {approval.id}): '{tool.name}' is a {tool.risk} action and requires human "
                    "approval. It has NOT been executed. Tell the user to review it in the Approvals panel; "
                    "it will run automatically once approved.")

        await self.emit("tool_call", {"agent": agent.id, "tool": tool.name, "risk": tool.risk, "args": _preview(args)})
        started = time.perf_counter()
        ok = True
        try:
            output = await invoke(tool, args, ToolContext(db=self.db, user_id=self.user_id, run_id=self.run_id,
                                                          conversation_id=self.conversation_id, agent=agent.id))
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

    # --------------------------------------------------------------- verify
    async def verify(self, original: str, results: list[StepResult]) -> str:
        if not results:
            return "No steps were executed."
        if len(results) == 1 or not self.provider.available:
            answer = results[-1].output if len(results) == 1 else "\n\n".join(
                f"### {AGENTS[r.agent].name}\n{r.output}" for r in results)
        else:
            joined = "\n\n".join(f"[Step {r.index + 1} — {AGENTS[r.agent].name}]\nTask: {r.task}\n{r.output[:6000]}"
                                 for r in results)
            try:
                reply = await self.provider.complete([
                    {"role": "system", "content":
                        "You are the orchestrator's verifier. Combine the specialist outputs into ONE coherent final "
                        "answer to the user's request. Check that every part of the request is addressed, remove "
                        "repetition, keep code blocks intact, and never claim an action happened unless a step "
                        "output confirms it. Mention unresolved gaps briefly."},
                    {"role": "user", "content": f"User request:\n{original}\n\nSpecialist outputs:\n{joined}"},
                ])
                answer = reply.content.strip() or joined
            except LLMError:
                answer = joined
        if self.pending:
            answer += (f"\n\n---\n⏳ **{len(self.pending)} action(s) awaiting your approval** in the Approvals panel. "
                       "Nothing gated has been executed yet.")
        return answer
