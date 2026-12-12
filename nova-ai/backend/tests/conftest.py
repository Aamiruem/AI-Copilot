import os
import tempfile

_tmp = tempfile.mkdtemp()
os.environ.update({
    "DATABASE_URL": f"sqlite+aiosqlite:///{_tmp}/test.db",
    "REDIS_URL": "",
    "VECTOR_STORE": "memory",
    "EMBEDDING_PROVIDER": "hashing",
    "UPLOAD_DIR": f"{_tmp}/uploads",
    "SECRET_KEY": "test-secret-key-for-unit-tests-only",
    "RATE_LIMIT_PER_MINUTE": "1000",
})

import pytest  # noqa: E402
import pytest_asyncio  # noqa: E402
from httpx import ASGITransport, AsyncClient  # noqa: E402

from app.database.session import Base, engine  # noqa: E402
from app.main import app  # noqa: E402
from app.services.llm import LLMProvider, set_llm  # noqa: E402
from app.vectorstore import MemoryVectorStore, set_vector_store  # noqa: E402


class FakeLLM(LLMProvider):
    """Echoes the system prompt's context so tests can assert grounding."""

    def __init__(self):
        self.calls = []

    async def stream(self, messages, *, model=None, temperature=None, max_tokens=None, usage=None):
        self.calls.append(messages)
        if usage is not None:
            usage.model, usage.prompt_tokens, usage.completion_tokens = "fake-model", 10, 5
        system = messages[0]["content"]
        reply = "Grounded answer [1]." if "Context passages" in system else "Hello from the fake model."
        for word in reply.split(" "):
            yield word + " "


@pytest.fixture
def fake_llm():
    llm = FakeLLM()
    set_llm(llm)
    yield llm
    set_llm(None)


@pytest_asyncio.fixture(autouse=True)
async def db():
    set_vector_store(MemoryVectorStore())
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    yield


@pytest_asyncio.fixture
async def client():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        yield c


async def register(client, email="a@example.com", password="password123"):
    r = await client.post("/api/auth/register", json={"email": email, "password": password})
    assert r.status_code == 201, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}, r.json()
