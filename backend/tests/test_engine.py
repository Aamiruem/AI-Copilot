"""The 10-step problem-solving engine, safety notices, language, feedback learning, streaming and chat controls."""
import asyncio
import json

import httpx
import pytest
from conftest import ScriptedProvider, call, make_user, text

from app.agents import AGENTS, Orchestrator
from app.agents.orchestrator import CLARIFY_HEADER, parse_understanding
from app.agents.safety import MEDICAL_NOTICE, SELF_HARM_NOTICE, check
from app.db import SessionLocal
from app.llm import LLMResult, providers
from app.llm.providers import AnthropicProvider, FallbackProvider, LLMError, OpenAICompatibleProvider
from app.models import Message, MessageFeedback, Run
from app.schemas import ChatRequest
from app.services import chat_service


class Recorder:
    def __init__(self):
        self.events = []

    async def __call__(self, kind, data):
        self.events.append((kind, data))

    def of(self, kind):
        return [d for k, d in self.events if k == kind]


class StreamingProvider(ScriptedProvider):
    """Scripted provider that also streams: each reply's text is emitted in 3-character chunks."""

    supports_streaming = True

    def __init__(self, replies, delay: float = 0.0):
        super().__init__(replies)
        self.delay = delay

    async def stream(self, messages, tools, on_delta, on_reset=None):
        result = await self.complete(messages, tools)
        for i in range(0, len(result.content), 3):
            await on_delta(result.content[i:i + 3])
            if self.delay:
                await asyncio.sleep(self.delay)
        return result


def planner(steps, **extra):
    return text(json.dumps({"intent": "help", "steps": steps, **extra}))


# ------------------------------------------------------------- understanding / clarify / analyze
def test_parse_understanding_validates_untrusted_fields():
    u = parse_understanding({"urgency": "PANIC", "complexity": 7, "clarify": ["a", "", "b", "c", "d"],
                             "analysis": {"root_cause": "x" * 900, "constraints": "not a list"}})
    assert u["urgency"] == "normal" and u["complexity"] == "simple"
    assert u["clarify"] == ["a", "b", "c"]  # blanks dropped, capped at 3
    assert len(u["analysis"]["root_cause"]) == 600 and u["analysis"]["constraints"] == []


async def test_clarify_stops_before_execution(db):
    provider = ScriptedProvider([planner([{"id": "s1", "agent": "legal", "task": "explain"}],
                                         domain="legal", clarify=["Which country is the property in?"])])
    rec = Recorder()
    outcome = await Orchestrator(provider, db, rec, run_id="cl1", conversation_id=None).run("Is my lease legal?")
    assert outcome.status == "needs_clarification"
    assert outcome.response.startswith(CLARIFY_HEADER) and "1. Which country" in outcome.response
    assert len(provider.calls) == 1, "no specialist may run before the user answers"
    assert rec.of("clarify") == [{"questions": ["Which country is the property in?"]}]
    assert "step_started" not in [k for k, _ in rec.events]


async def test_clarify_disabled_runs_with_analysis_and_all_phases(db):
    provider = ScriptedProvider([
        planner([{"id": "s1", "agent": "finance", "task": "budget"}], domain="finance", complexity="moderate",
                clarify=["What is your income?"],
                analysis={"root_cause": "No tracking of spending", "constraints": ["fixed rent"]}),
        text("Here is a 50/30/20 budget."),
    ])
    rec = Recorder()
    outcome = await Orchestrator(provider, db, rec, run_id="cl2", conversation_id=None).run(
        "help me budget", allow_clarify=False)
    assert outcome.status == "completed" and outcome.agents == ["finance"]
    assert rec.of("analysis")[0]["root_cause"] == "No tracking of spending"
    assert rec.of("understanding")[0] == {"intent": "help", "domain": "finance", "urgency": "normal",
                                          "complexity": "moderate"}
    assert [d["phase"] for d in rec.of("phase")][-3:] == ["verify", "deliver", "improve"]


def test_chat_asks_once_then_proceeds_with_the_answer(client, user, monkeypatch):
    replies = [planner([{"id": "s1", "agent": "career", "task": "resume"}], clarify=["Which role are you targeting?"]),
               planner([{"id": "s1", "agent": "career", "task": "resume"}], clarify=["Years of experience?"]),
               text("Resume tailored for data analyst.")]
    provider = ScriptedProvider(replies)
    monkeypatch.setattr(chat_service, "get_provider", lambda *a, **k: provider)
    first = client.post("/api/chat", headers=user["headers"], json={"message": "Improve my resume"}).json()
    assert first["status"] == "needs_clarification" and "Which role" in first["response"]
    second = client.post("/api/chat", headers=user["headers"],
                         json={"message": "Data analyst", "conversation_id": first["conversation_id"]}).json()
    # the user just answered, so the engine must not ask again even though the planner wanted to
    assert second["status"] == "completed" and second["response"] == "Resume tailored for data analyst."


# ---------------------------------------------------------------------------- safety
@pytest.mark.parametrize("message,kind", [
    ("my father has chest pain and is sweating", "medical_emergency"),
    ("I want to end my life", "self_harm"),
    ("मैं आत्महत्या के बारे में सोच रहा हूँ", "self_harm"),
    ("explain my thyroid report", None),
    ("end my subscription and kill the python process", None),
])
def test_safety_check(message, kind):
    result = check(message)
    assert (result["kind"] if result else None) == kind


async def test_emergency_notice_is_prepended_and_never_delayed_by_questions(db):
    provider = ScriptedProvider([planner([{"id": "s1", "agent": "health", "task": "help"}],
                                         clarify=["How old is he?"]), text("While waiting: keep him seated.")])
    rec = Recorder()
    outcome = await Orchestrator(provider, db, rec, run_id="sf1", conversation_id=None).run(
        "My dad has chest pain right now")
    assert outcome.status == "completed"
    assert outcome.response.startswith(MEDICAL_NOTICE)
    assert outcome.understanding["urgency"] == "emergency"
    assert rec.of("safety") == [{"kind": "medical_emergency"}]


async def test_safety_notice_even_without_a_model(db):
    outcome = await Orchestrator(providers.DemoProvider(), db, Recorder(), run_id="sf2", conversation_id=None).run(
        "I keep thinking about suicide")
    assert outcome.response.startswith(SELF_HARM_NOTICE)


# ------------------------------------------------------------------ domain agents
def test_domain_agents_registered_with_guardrails():
    for agent_id in ("career", "business", "health", "finance", "legal", "content"):
        assert agent_id in AGENTS
    assert "not professional advice" in AGENTS["health"].system_prompt
    assert "never execute or initiate any financial transaction" in AGENTS["finance"].system_prompt
    assert "You are not a lawyer" in AGENTS["legal"].system_prompt
    assert "Never invent experience" in AGENTS["career"].system_prompt
    # regulated-domain agents get no tool that acts on the outside world
    for agent_id in ("health", "finance", "legal"):
        assert not {"send_email", "run_python", "delete_file", "mcp_call"} & set(AGENTS[agent_id].tools)


# ------------------------------------------------------------- language + improve
async def test_language_and_feedback_reach_the_specialist(db, client):
    u = make_user(client)
    with SessionLocal() as s:
        from app.models import Conversation

        conv = Conversation(user_id=u["user"]["id"], title="t")
        s.add(conv)
        s.commit()
        msg = Message(conversation_id=conv.id, role="assistant", content="long answer", agent="general")
        s.add(msg)
        s.commit()
        s.add(MessageFeedback(user_id=u["user"]["id"], message_id=msg.id, agent="general", rating=-1,
                              comment="Too long, use bullet points"))
        s.commit()
    provider = ScriptedProvider([planner([{"id": "s1", "agent": "general", "task": "x"}]), text("ठीक है")])
    rec = Recorder()
    await Orchestrator(provider, db, rec, run_id="lg1", conversation_id=None, user_id=u["user"]["id"],
                       language="hi").run("hello")
    step_system = provider.calls[1]["messages"][0]["content"]
    assert "Hindi" in step_system and "Too long, use bullet points" in step_system and "disliked" in step_system
    assert rec.of("phase")[-1] == {"phase": "improve", "feedback_notes": 1, "memories": 0}


# ------------------------------------------------------------------------ streaming
async def test_single_step_answer_streams_and_tool_preamble_is_reset(db):
    provider = StreamingProvider([
        planner([{"id": "s1", "agent": "general", "task": "x"}]),
        LLMResult(content="Let me check", tool_calls=[call("calculator", {"expression": "2+2"}).tool_calls[0]]),
        text("The answer is 4."),
    ])
    tokens = []

    async def on_token(t, reset):
        tokens.append("<RESET>" if reset else t)

    outcome = await Orchestrator(provider, db, Recorder(), run_id="st1", conversation_id=None,
                                 on_token=on_token).run("what is 2+2")
    assert outcome.response == "The answer is 4."
    streamed = "".join(tokens)
    assert streamed.startswith("Let me check<RESET>") and streamed.endswith("The answer is 4.")
    assert '"steps"' not in streamed, "the planner's JSON must never be streamed to the user"


def _sse(*events):
    return "".join(f"data: {json.dumps(e)}\n\n" for e in events) + "data: [DONE]\n\n"


async def test_openai_stream_parses_text_tool_call_deltas_and_usage(monkeypatch):
    body = _sse(
        {"choices": [{"delta": {"content": "Hel"}}]},
        {"choices": [{"delta": {"content": "lo"}}]},
        {"choices": [{"delta": {"tool_calls": [{"index": 0, "id": "t1", "function": {"name": "calc",
                                                                                     "arguments": '{"ex'}}]}}]},
        {"choices": [{"delta": {"tool_calls": [{"index": 0, "function": {"arguments": 'pr": "1+1"}'}}]}}]},
        {"choices": [], "usage": {"prompt_tokens": 11, "completion_tokens": 5}},
    )
    seen = {}

    def handler(request: httpx.Request):
        seen["body"] = json.loads(request.content)
        return httpx.Response(200, text=body, headers={"content-type": "text/event-stream"})

    monkeypatch.setattr(providers, "TRANSPORT", httpx.MockTransport(handler))
    deltas = []

    async def on_delta(t):
        deltas.append(t)

    result = await OpenAICompatibleProvider("http://m/v1", "k", "m1").stream(
        [{"role": "user", "content": "hi"}], [{"name": "calc", "description": "", "parameters": {}}], on_delta)
    assert deltas == ["Hel", "lo"] and result.content == "Hello"
    assert result.tool_calls[0].id == "t1" and result.tool_calls[0].arguments == {"expr": "1+1"}
    assert result.usage == {"prompt_tokens": 11, "completion_tokens": 5}
    assert seen["body"]["stream"] is True


async def test_openai_stream_rejected_falls_back_to_plain_completion(monkeypatch):
    def handler(request: httpx.Request):
        if json.loads(request.content).get("stream"):
            return httpx.Response(400, json={"error": "stream_options not supported"})
        return httpx.Response(200, json={"choices": [{"message": {"content": "plain"}}]})

    monkeypatch.setattr(providers, "TRANSPORT", httpx.MockTransport(handler))

    async def on_delta(t):
        raise AssertionError("nothing should stream")

    result = await OpenAICompatibleProvider("http://m/v1", "", "m").stream([{"role": "user", "content": "x"}],
                                                                          None, on_delta)
    assert result.content == "plain"


async def test_anthropic_stream_parses_text_and_tool_use(monkeypatch):
    body = _sse(
        {"type": "message_start", "message": {"usage": {"input_tokens": 20, "output_tokens": 1}}},
        {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}},
        {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "Checking"}},
        {"type": "content_block_start", "index": 1, "content_block": {"type": "tool_use", "id": "tu1", "name": "calc"}},
        {"type": "content_block_delta", "index": 1, "delta": {"type": "input_json_delta", "partial_json": '{"a":'}},
        {"type": "content_block_delta", "index": 1, "delta": {"type": "input_json_delta", "partial_json": " 2}"}},
        {"type": "message_delta", "usage": {"output_tokens": 9}},
        {"type": "message_stop"},
    )
    monkeypatch.setattr(providers, "TRANSPORT", httpx.MockTransport(
        lambda r: httpx.Response(200, text=body, headers={"content-type": "text/event-stream"})))
    deltas = []

    async def on_delta(t):
        deltas.append(t)

    result = await AnthropicProvider("https://api.anthropic.com/v1", "k", "claude").stream(
        [{"role": "user", "content": "x"}], [{"name": "calc", "description": "", "parameters": {}}], on_delta)
    assert deltas == ["Checking"]
    assert result.tool_calls[0].name == "calc" and result.tool_calls[0].arguments == {"a": 2}
    assert result.usage == {"prompt_tokens": 20, "completion_tokens": 9}


async def test_fallback_stream_resets_partial_output_before_switching():
    class Broken:
        supports_streaming = True
        name, model, available = "p", "p", True

        async def stream(self, messages, tools, on_delta, on_reset=None):
            await on_delta("half an ans")
            raise LLMError("connection dropped")

    class Backup(StreamingProvider):
        pass

    events = []

    async def on_delta(t):
        events.append(t)

    async def on_reset():
        events.append("<RESET>")

    result = await FallbackProvider(Broken(), Backup([text("full answer")])).stream([], None, on_delta, on_reset)
    assert result.content == "full answer" and "".join(events) == "half an ans<RESET>full answer"


# ----------------------------------------------------------------- stop / regenerate
async def test_stop_keeps_partial_answer_and_marks_run_cancelled(client, monkeypatch):
    u = make_user(client)
    provider = StreamingProvider([planner([{"id": "s1", "agent": "general", "task": "x"}]),
                                  text("This is a long streamed answer " * 20)], delay=0.02)
    monkeypatch.setattr(chat_service, "get_provider", lambda *a, **k: provider)
    events = []

    async def sink(ev):
        events.append(ev)

    with SessionLocal() as db:
        task = asyncio.create_task(chat_service.execute_chat(db, ChatRequest(message="go"), u["user"]["id"], sink=sink))
        while not any(e["type"] == "token" for e in events):
            await asyncio.sleep(0.01)
        run_id = events[0]["run_id"]
        assert not chat_service.cancel_run(run_id, "someone-else"), "only the owner may stop a run"
        assert chat_service.cancel_run(run_id, u["user"]["id"])
        with pytest.raises(asyncio.CancelledError):
            await task
    final = events[-1]
    assert final["type"] == "final" and final["data"]["status"] == "cancelled"
    with SessionLocal() as s:
        assert s.get(Run, run_id).status == "cancelled"
        saved = s.get(Message, final["data"]["message_id"])
        partial = "".join(e["data"]["text"] for e in events if e["type"] == "token")
        assert partial and saved.content.startswith(partial.strip()) and chat_service.STOPPED_NOTE in saved.content
    assert run_id not in chat_service.ACTIVE_RUNS


def test_cancel_endpoint_rejects_finished_and_foreign_runs(client, user):
    body = client.post("/api/chat", headers=user["headers"], json={"message": "hello"}).json()
    assert client.post(f"/api/runs/{body['run_id']}/cancel", headers=user["headers"]).status_code == 409
    other = make_user(client)
    assert client.post(f"/api/runs/{body['run_id']}/cancel", headers=other["headers"]).status_code == 404


def test_regenerate_replaces_the_last_exchange(client, user):
    first = client.post("/api/chat", headers=user["headers"], json={"message": "what is RAG?"}).json()
    cid = first["conversation_id"]
    client.post("/api/chat", headers=user["headers"], json={"message": "and embeddings?", "conversation_id": cid})
    again = client.post("/api/chat", headers=user["headers"],
                        json={"message": "and embeddings?", "conversation_id": cid, "regenerate": True}).json()
    msgs = client.get(f"/api/conversations/{cid}", headers=user["headers"]).json()["messages"]
    assert [m["role"] for m in msgs] == ["user", "assistant", "user", "assistant"]
    assert [m["content"] for m in msgs if m["role"] == "user"] == ["what is RAG?", "and embeddings?"]
    assert msgs[-1]["id"] == again["message_id"]


def test_ws_stop_cancels_the_run(client, user, monkeypatch):
    provider = StreamingProvider([planner([{"id": "s1", "agent": "general", "task": "x"}]),
                                  text("streaming slowly " * 40)], delay=0.03)
    monkeypatch.setattr(chat_service, "get_provider", lambda *a, **k: provider)
    with client.websocket_connect("/ws/chat") as ws:
        ws.send_json({"type": "auth", "token": user["token"]})
        assert ws.receive_json()["type"] == "ready"
        ws.send_json({"type": "chat", "message": "go", "language": "hi"})
        while ws.receive_json()["type"] != "token":
            pass
        ws.send_json({"type": "stop"})
        while (ev := ws.receive_json())["type"] != "final":
            pass
    assert ev["data"]["status"] == "cancelled" and chat_service.STOPPED_NOTE in ev["data"]["response"]


# ------------------------------------------------------------------- feedback + export
def test_feedback_is_private_and_editable(client, user):
    body = client.post("/api/chat", headers=user["headers"], json={"message": "hi"}).json()
    mid = body["message_id"]
    r = client.put(f"/api/messages/{mid}/feedback", headers=user["headers"], json={"rating": -1, "comment": "vague"})
    assert r.status_code == 200 and r.json()["rating"] == -1
    r = client.put(f"/api/messages/{mid}/feedback", headers=user["headers"], json={"rating": 1})
    assert r.json() == {"message_id": mid, "rating": 1, "comment": ""}
    assert client.put(f"/api/messages/{mid}/feedback", headers=user["headers"], json={"rating": 0}).status_code == 422
    detail = client.get(f"/api/conversations/{body['conversation_id']}", headers=user["headers"]).json()
    assert detail["messages"][-1]["feedback"] == {"rating": 1, "comment": ""}
    other = make_user(client)
    assert client.put(f"/api/messages/{mid}/feedback", headers=other["headers"], json={"rating": 1}).status_code == 404
    summary = client.get("/api/feedback/summary", headers=user["headers"]).json()
    assert summary["helpful"] >= 1 and summary["satisfaction"] is not None
    assert client.delete(f"/api/messages/{mid}/feedback", headers=user["headers"]).json()["rating"] is None


def test_export_markdown_and_json(client, user):
    body = client.post("/api/chat", headers=user["headers"], json={"message": "Export me please"}).json()
    cid = body["conversation_id"]
    md = client.get(f"/api/conversations/{cid}/export?format=md", headers=user["headers"])
    assert md.status_code == 200 and md.headers["content-type"].startswith("text/markdown")
    assert "# Export me please" in md.text and "## You" in md.text
    assert 'filename="Export-me-please.md"' in md.headers["content-disposition"]
    js = client.get(f"/api/conversations/{cid}/export?format=json", headers=user["headers"]).json()
    assert js["messages"][0]["content"] == "Export me please"
    other = make_user(client)
    assert client.get(f"/api/conversations/{cid}/export", headers=other["headers"]).status_code == 404
