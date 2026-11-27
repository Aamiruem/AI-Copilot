"""Message-format conversion for each provider (no network)."""
from app.llm.providers import AnthropicProvider, OpenAICompatibleProvider, ToolCall

CONVO = [
    {"role": "system", "content": "sys"},
    {"role": "user", "content": "hi"},
    {"role": "assistant", "content": "", "tool_calls": [ToolCall("t1", "calculator", {"expression": "1+1"})]},
    {"role": "tool", "tool_call_id": "t1", "name": "calculator", "content": "2"},
]


def test_openai_conversion():
    out = OpenAICompatibleProvider._convert(CONVO)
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
