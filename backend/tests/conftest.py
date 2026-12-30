"""Test configuration: isolated temp database + workspace, demo model, real auth."""
import os
import tempfile
import time
import uuid
from pathlib import Path

_TMP = Path(tempfile.mkdtemp(prefix="copilot-test-"))
os.environ.update({
    "JWT_SECRET": "test-jwt-secret-" + "x" * 40,
    "DATABASE_URL": f"sqlite:///{(_TMP / 'test.db').as_posix()}",
    "WORKSPACE_DIR": str(_TMP / "workspace"),
    "LLM_PROVIDER": "demo",
    "LLM_MODEL_STRONG": "",  # this PC's .env may name a second model; the fakes stand in for one
    "AUTO_APPROVE_TOOLS": "",
    "RATE_LIMIT_PER_MINUTE": "1000",
    "AUTH_RATE_LIMIT_PER_MINUTE": "1000",
    "MFA_ATTEMPTS_PER_MINUTE": "1000",
    "SEARCH_PROVIDER": "none",
    "ALLOW_REGISTRATION": "true",
    "JOB_MAX_CONCURRENCY": "2",
    "MCP_HEALTH_INTERVAL_SECONDS": "0",
    "WORKFLOW_SCHEDULER_SECONDS": "0",  # tests call run_due() directly
    "SUPPORT_WORKER_SECONDS": "0",
    "CRM_WORKER_SECONDS": "0",
    "LIFE_WORKER_SECONDS": "0",
    "SOCIAL_WORKER_SECONDS": "0",  # tests call run_due_once() directly
    "JARVIS_WORKER_SECONDS": "0",
    "JARVIS_ALLOW_COMPUTER_CONTROL": "false",  # off by default, whatever this PC's .env says
    "JARVIS_PC_SAMPLE_SECONDS": "0",  # tests call record_sample() directly
    "JARVIS_OLLAMA_URL": "http://127.0.0.1:9",  # no local engine during tests unless a test fakes one
    "REQUIRE_VERIFICATION": "false",  # OTP tests switch it on explicitly
    "EMAIL_OTP_PROVIDER": "console",
    "PC_LINK_FILE": str(_TMP / "pc-link.json"),  # never the real link of this PC
})

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.db import SessionLocal, init_db  # noqa: E402
from app.llm import LLMResult, ToolCall  # noqa: E402
from app.main import app  # noqa: E402

init_db()  # applies the Alembic migrations, so every test run validates them
PASSWORD = "Correct-horse-42"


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


def make_user(client, email: str | None = None, password: str = PASSWORD) -> dict:
    email = email or f"user-{uuid.uuid4().hex[:10]}@example.com"
    r = client.post("/api/auth/register", json={"email": email, "password": password, "name": "Test"})
    assert r.status_code == 201, r.text
    data = r.json()
    return {"email": email, "password": password, "user": data["user"], "token": data["access_token"],
            "refresh": data["refresh_token"], "headers": {"Authorization": f"Bearer {data['access_token']}"}}


@pytest.fixture()
def user(client):
    return make_user(client)


def wait_for(predicate, timeout: float = 15.0, interval: float = 0.05):
    deadline = time.time() + timeout
    while time.time() < deadline:
        value = predicate()
        if value:
            return value
        time.sleep(interval)
    raise AssertionError("condition not met in time")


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


@pytest.fixture(autouse=True)
def _never_touch_this_pc(monkeypatch):
    """No test may change the volume or open a window on the computer it runs on (test_pc_quick uses stand-ins)."""
    from app import pc_apps, pc_quick

    monkeypatch.setattr(pc_quick, "run", lambda text: None)
    monkeypatch.setattr(pc_apps, "installed", lambda: [])
