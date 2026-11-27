"""Parallel multi-agent orchestration, plan validation, agent config, memory injection and usage metering."""
import asyncio
import json
import time

from app.agents import AGENTS, Orchestrator
from app.agents.orchestrator import normalize_plan
from app.llm import LLMResult
from app.models import AgentConfig, AgentMessage, Memory
from app.services import chat_service


class SmartProvider:
    """Routes by prompt: planner / step / reviewer / synthesiser. Steps sleep to expose (non-)parallelism."""

    name = "smart"
    available = True

    def __init__(self, plan: dict, delay: float = 0.3, model: str = "base"):
        self.plan, self.delay, self.model = plan, delay, model
        self.active = self.peak = 0
        self.systems: list[str] = []
        self.models_used: list[str] = []

    async def complete(self, messages, tools=None):
        system = messages[0]["content"]
        self.systems.append(system)
        self.models_used.append(self.model)
        usage = {"prompt_tokens": 100, "completion_tokens": 20}
        if "central orchestrator" in system:
            return LLMResult(content=json.dumps(self.plan), usage=usage)
        if "reviewing other agents" in system:
            return LLMResult(content='{"verdict": "pass", "issues": []}', usage=usage)
        if "synthesiser" in system:
            return LLMResult(content="SYNTHESIS", usage=usage)
        self.active += 1
        self.peak = max(self.peak, self.active)
        try:
            await asyncio.sleep(self.delay)
        finally:
            self.active -= 1
        return LLMResult(content=f"done: {messages[-1]['content'][-40:]}", usage=usage)


async def _noop(kind, data):
    pass


def test_normalize_plan_rejects_unknown_agents_forward_deps_and_cycles():
    raw = [{"id": "a", "agent": "research", "task": "x", "depends_on": ["b"]},  # forward ref -> dropped
           {"id": "b", "agent": "nope", "task": "y"},                              # unknown agent -> dropped
           {"id": "c", "agent": "coding", "task": "z", "depends_on": ["a", "a", "zzz"]},
           {"id": "d", "agent": "seo", "task": "w"}]                               # disabled below
    steps = normalize_plan(raw, enabled=set(AGENTS) - {"seo"}, default_task="t", limit=4)
    assert [(s["id"], s["agent"], s["depends_on"]) for s in steps] == [("a", "research", []), ("c", "coding", ["a"])]


async def test_independent_agents_run_in_parallel(db):
    plan = {"steps": [{"id": "fe", "agent": "frontend", "task": "build UI"},
                      {"id": "be", "agent": "backend", "task": "build API"},
                      {"id": "db", "agent": "database", "task": "design schema"},
                      {"id": "docs", "agent": "general", "task": "document it", "depends_on": ["fe", "be", "db"]}]}
    provider = SmartProvider(plan, delay=0.3)
    events = []

    async def rec(kind, data):
        events.append((kind, data))

    started = time.perf_counter()
    outcome = await Orchestrator(provider, db, rec, run_id="par1", conversation_id=None).run("build an app")
    elapsed = time.perf_counter() - started
    assert provider.peak == 3  # three independent specialists at once (MAX_PARALLEL_AGENTS=3)
    assert elapsed < 1.1  # 2 waves x 0.3s, not 4 x 0.3s sequentially
    plan_event = next(d for k, d in events if k == "plan")
    assert plan_event["parallel"] is True and plan_event["waves"] == [["fe", "be", "db"], ["docs"]]
    # the dependent step started only after all three prerequisites completed
    order = [(k, d.get("id")) for k, d in events if k in {"step_started", "step_completed"}]
    assert order.index(("step_started", "docs")) > max(order.index(("step_completed", s)) for s in ("fe", "be", "db"))
    assert outcome.response == "SYNTHESIS"
    assert outcome.usage["prompt_tokens"] == 100 * 7  # planner + 4 steps + review + synthesis


async def test_parallelism_is_bounded(db, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "max_parallel_agents", 2)
    plan = {"steps": [{"id": f"s{i}", "agent": "general", "task": f"t{i}"} for i in range(4)]}
    provider = SmartProvider(plan, delay=0.1)
    await Orchestrator(provider, db, _noop, run_id="par2", conversation_id=None).run("many things")
    assert provider.peak == 2


async def test_disabled_agents_and_memory_injection(db):
    db.merge(AgentConfig(agent_id="coding", enabled=False))
    db.add(Memory(user_id=None, content="Always answer in British English."))
    db.commit()
    try:
        plan = {"steps": [{"id": "s1", "agent": "coding", "task": "x"}, {"id": "s2", "agent": "general", "task": "y"}]}
        provider = SmartProvider(plan, delay=0)
        orch = Orchestrator(provider, db, _noop, run_id="cfg1", conversation_id=None, user_id=None)
        orch.memories = ["Always answer in British English."]  # user_id=None skips loading; inject directly
        outcome = await orch.run("do it")
        assert outcome.agents == ["general"]  # disabled coding agent dropped from the plan
        assert "coding" not in provider.systems[0]  # ...and hidden from the planner's roster
        step_system = next(s for s in provider.systems if "AI Assistant" in s)
        assert "British English" in step_system
        # explicitly requesting a disabled agent falls back with an explanation
        fallback = await Orchestrator(SmartProvider(plan, delay=0), db, _noop, run_id="cfg2",
                                      conversation_id=None).plan("fix this python bug", "coding", [])
        assert fallback[0][0]["agent"] != "coding" and "disabled" in fallback[2]
    finally:
        db.query(AgentConfig).delete()
        db.query(Memory).filter(Memory.user_id.is_(None)).delete()
        db.commit()


async def test_per_agent_model_override(db):
    db.merge(AgentConfig(agent_id="general", enabled=True, model="big-model"))
    db.commit()
    try:
        made = []

        def factory(model):
            made.append(model)
            return SmartProvider({}, delay=0, model=model)

        orch = Orchestrator(SmartProvider({}, delay=0), db, _noop, run_id="m1", conversation_id=None,
                            provider_factory=factory)
        await orch.run("hello", requested_agent="general")
        assert made == ["big-model"]
    finally:
        db.query(AgentConfig).delete()
        db.commit()


def test_usage_cost_and_agent_messages_persisted(client, user, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "llm_cost_input_per_1k", 1.0)
    monkeypatch.setattr(settings, "llm_cost_output_per_1k", 2.0)
    plan = {"steps": [{"id": "a", "agent": "research", "task": "r"}, {"id": "b", "agent": "data", "task": "d"}]}
    monkeypatch.setattr(chat_service, "get_provider", lambda *a, **k: SmartProvider(plan, delay=0))
    body = client.post("/api/chat", headers=user["headers"], json={"message": "research and analyse"}).json()
    final = body["events"][-1]["data"]
    # planner + 2 steps + review + synthesis = 5 calls x (100 in, 20 out)
    assert final["usage"]["prompt_tokens"] == 500 and final["usage"]["completion_tokens"] == 100
    assert final["usage"]["est_cost"] == 0.7  # 0.5 * 1.0 + 0.1 * 2.0
    from app.db import SessionLocal

    with SessionLocal() as s:
        kinds = [m.type for m in s.query(AgentMessage).filter(AgentMessage.run_id == body["run_id"])]
    assert kinds.count("delegate") == 3 and kinds.count("result") == 2 and "review" in kinds and "synthesis" in kinds
    usage = client.get("/api/usage", headers=user["headers"]).json()
    assert usage["totals"]["prompt_tokens"] >= 500 and usage["by_agent"]
