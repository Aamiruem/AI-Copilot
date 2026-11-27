"""Test configuration: isolated temp database + workspace, demo model, known API key."""
import os
import tempfile
from pathlib import Path

_TMP = Path(tempfile.mkdtemp(prefix="copilot-test-"))
os.environ.update({
    "APP_API_KEY": "test-secret-key-123456",
    "DATABASE_URL": f"sqlite:///{(_TMP / 'test.db').as_posix()}",
    "WORKSPACE_DIR": str(_TMP / "workspace"),
    "LLM_PROVIDER": "demo",
    "AUTO_APPROVE_TOOLS": "",
    "RATE_LIMIT_PER_MINUTE": "1000",
    "SEARCH_PROVIDER": "none",
})

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.db import SessionLocal, init_db  # noqa: E402
from app.llm import LLMResult, ToolCall  # noqa: E402
from app.main import app  # noqa: E402

init_db()
HEADERS = {"X-API-Key": os.environ["APP_API_KEY"]}


@pytest.fixture()
def client():
    with TestClient(app) as c:
        yield c


@pytest.fixture()
def db():
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()


class ScriptedProvider:
    """Fake LLM: returns queued responses in order, records every request."""

    name = "scripted"
    model = "fake-1"
    available = True

    def __init__(self, replies: list[LLMResult]):
        self.replies = list(replies)
        self.calls: list[dict] = []

    async def complete(self, messages, tools=None):
        self.calls.append({"messages": list(messages), "tools": tools})
        if not self.replies:
            return LLMResult(content="done")
        return self.replies.pop(0)


def text(content: str) -> LLMResult:
    return LLMResult(content=content)


def call(name: str, args: dict, cid: str = "c1") -> LLMResult:
    return LLMResult(tool_calls=[ToolCall(id=cid, name=name, arguments=args)])
