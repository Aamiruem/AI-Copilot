"""Message-format conversion for each provider (no network)."""
from app.llm.providers import AnthropicProvider, OpenAICompatibleProvider, ToolCall

CONVO = [
    {"role": "system", "content": "sys"},
    {"role": "user", "content": "hi"},
    {"role": "assistant", "content": "", "tool_calls": [ToolCall("t1", "calculator", {"expression": "1+1"})]},
    {"role": "tool", "tool_call_id": "t1", "name": "calculator", "content": "2"},
]


def test_openai_conversion():
    out = OpenAICompatibleProvider("http://model.test/v1", "", "m")._convert(CONVO)
    assert out[2]["tool_calls"][0]["function"]["name"] == "calculator"
    assert out[2]["tool_calls"][0]["function"]["arguments"] == '{"expression": "1+1"}'
    assert out[3] == {"role": "tool", "tool_call_id": "t1", "content": "2"}


def test_anthropic_conversion():
    system, out = AnthropicProvider._convert(CONVO)
    assert system == "sys"
    assert [m["role"] for m in out] == ["user", "assistant", "user"]
    assert out[1]["content"][0] == {"type": "tool_use", "id": "t1", "name": "calculator", "input": {"expression": "1+1"}}
    assert out[2]["content"][0]["type"] == "tool_result"


def test_database_url_normalization():
    from app.db import normalize_url

    assert normalize_url("postgres://u:p@h/db") == "postgresql+psycopg://u:p@h/db"
    assert normalize_url("postgresql://u:p@h/db") == "postgresql+psycopg://u:p@h/db"
    assert normalize_url("postgresql+psycopg://u:p@h/db") == "postgresql+psycopg://u:p@h/db"
    assert normalize_url("sqlite:///x.db") == "sqlite:///x.db"


def test_notification_preview_strips_markdown():
    from app.services.notifications import plain

    assert plain("**Agent** ran. See [the docs](http://a.b) now.\n```py\nx = 1\n```") == "Agent ran. See the docs now."
    assert len(plain("word " * 200)) == 280
    assert plain("## Plan\nUse `get_datetime` and *carefully* run **web_search**") == "Plan Use get_datetime and carefully run web_search"


def test_gemini_tool_calls_carry_thought_signature():
    """Gemini rejects a follow-up turn (HTTP 400) when a tool call comes back without its thought_signature."""
    gemini = OpenAICompatibleProvider("https://generativelanguage.googleapis.com/v1beta/openai", "k", "gemini-2.5-flash")
    signed = {"google": {"thought_signature": "abc"}}
    calls = [ToolCall("a", "calculator", {}, extra=signed), ToolCall("b", "calculator", {})]
    out = gemini._convert([{"role": "assistant", "content": "", "tool_calls": calls}])[0]["tool_calls"]
    assert out[0]["extra_content"] == signed
    assert "extra_content" not in out[1]  # parallel calls: only the first is signed
    unsigned = gemini._convert([{"role": "assistant", "content": "", "tool_calls": calls[1:]}])[0]["tool_calls"]
    assert unsigned[0]["extra_content"]["google"]["thought_signature"] == "skip_thought_signature_validator"
    other = OpenAICompatibleProvider("https://api.openai.com/v1", "k", "gpt")
    sent = other._convert([{"role": "assistant", "content": "", "tool_calls": calls}])[0]["tool_calls"]
    assert all("extra_content" not in c for c in sent)


def test_streamed_parallel_calls_on_one_index_stay_separate(monkeypatch):
    """Gemini sends every parallel call as index 0; OpenAI splits one call's arguments over several chunks."""
    import asyncio

    from app.llm import providers

    def chunk(**call):
        return {"choices": [{"delta": {"tool_calls": [call]}}]}

    async def run(events):
        async def fake(*_):
            for e in events:
                yield e

        async def ignore(_):
            return None

        monkeypatch.setattr(providers, "stream_events", fake)
        return (await OpenAICompatibleProvider("http://model.test", "", "m").stream([], None, ignore)).tool_calls

    gemini = asyncio.run(run([
        chunk(index=0, id="a", function={"name": "weather", "arguments": '{"city": "Delhi"}'}),
        chunk(index=0, id="b", function={"name": "weather", "arguments": '{"city": "Mumbai"}'}),
    ]))
    assert [(c.id, c.name, c.arguments) for c in gemini] == [
        ("a", "weather", {"city": "Delhi"}), ("b", "weather", {"city": "Mumbai"})]
    openai = asyncio.run(run([
        chunk(index=0, id="a", function={"name": "weather", "arguments": '{"city": '}),
        chunk(index=1, id="b", function={"name": "time", "arguments": "{}"}),
        chunk(index=0, function={"arguments": '"Delhi"}'}),
    ]))
    assert [(c.name, c.arguments) for c in openai] == [("weather", {"city": "Delhi"}), ("time", {})]
