"""Smart model routing: hard requests go to the strong model with extended thinking, everyday chat stays fast."""
import pytest

from app.config import GEMINI_BASE_URL, settings
from app.jarvis import mind
from app.llm import get_provider, routing
from app.llm.providers import STRONG_GEMINI, FallbackProvider, OpenAICompatibleProvider, strong_model
from app.services import chat_models

FIELDS = ("llm_provider", "llm_base_url", "llm_api_key", "llm_model", "llm_model_strong", "llm_smart_routing",
          "llm_strong_reasoning_effort", "llm_fallback_provider", "llm_fallback_model", "llm_model_choices",
          "jarvis_model_reasoning", "jarvis_model_coding")


@pytest.fixture
def gemini():
    saved = {f: getattr(settings, f) for f in FIELDS}
    for name, value in {"llm_provider": "openai", "llm_base_url": GEMINI_BASE_URL, "llm_api_key": "test-key",
                        "llm_model": "gemini-2.5-flash", "llm_model_strong": "", "llm_smart_routing": True,
                        "llm_strong_reasoning_effort": "high", "llm_fallback_provider": "openai",
                        "llm_fallback_model": "gemini-3.5-flash-lite", "llm_model_choices": "",
                        "jarvis_model_reasoning": "", "jarvis_model_coding": ""}.items():
        setattr(settings, name, value)
    yield
    for name, value in saved.items():
        setattr(settings, name, value)


def test_strong_model_is_automatic_on_gemini(gemini):
    assert strong_model() == STRONG_GEMINI
    settings.llm_model_strong = "off"
    assert strong_model() == ""
    settings.llm_model_strong = "gemini-custom"
    assert strong_model() == "gemini-custom"


def test_no_strong_model_without_gemini(gemini):
    settings.llm_base_url = "http://localhost:11434/v1"
    assert strong_model() == ""


def test_strong_provider_thinks_and_falls_back_to_the_everyday_model(gemini):
    p = get_provider(STRONG_GEMINI)
    assert isinstance(p, FallbackProvider)
    assert isinstance(p.primary, OpenAICompatibleProvider)
    assert p.primary.model == STRONG_GEMINI
    body, _ = p.primary._request([{"role": "user", "content": "hi"}], None)
    assert body["reasoning_effort"] == "high"
    assert STRONG_GEMINI in p.primary.label  # its own circuit breaker
    assert p.fallback.model == "gemini-2.5-flash"
    # the everyday model sends no reasoning_effort and keeps the shared breaker label
    everyday = get_provider()
    body, _ = everyday.primary._request([{"role": "user", "content": "hi"}], None)
    assert "reasoning_effort" not in body
    assert everyday.primary.label == f"Model endpoint {GEMINI_BASE_URL.rstrip('/')}"


@pytest.mark.parametrize(("understanding", "agent", "strong"), [
    ({"complexity": "simple", "domain": "coding"}, "coding", False),
    ({"complexity": "moderate", "domain": "travel"}, "general", False),
    ({"complexity": "moderate", "domain": "coding"}, "general", True),
    ({"complexity": "moderate", "domain": "general"}, "backend", True),
    ({"complexity": "complex", "domain": "cooking"}, "general", True),
])
def test_route(gemini, understanding, agent, strong):
    model, reason = routing.route(understanding, agent)
    assert (model == STRONG_GEMINI) is strong
    assert reason


def test_routing_can_be_turned_off(gemini):
    settings.llm_smart_routing = False
    assert routing.route({"complexity": "complex"})[0] == ""
    assert mind.model_for("reasoning") == ""


def test_jarvis_reasoning_and_coding_use_the_strong_model(gemini):
    assert mind.model_for("reasoning") == STRONG_GEMINI
    assert mind.model_for("coding") == STRONG_GEMINI
    assert mind.model_for("fast") == ""
    settings.jarvis_model_reasoning = "my-reasoner"
    assert mind.model_for("reasoning") == "my-reasoner"


async def test_chat_offers_the_strong_model(gemini):
    models = {m["id"]: m for m in (await chat_models.listing())["models"]}
    assert models[STRONG_GEMINI]["source"] == "strong"
    assert models[STRONG_GEMINI]["kind"] == "reasoning"


class _Model:
    name = model = "m"
    available = supports_streaming = True

    def __init__(self, answer, silent=0.0, fails=False):
        self.answer, self.silent, self.fails, self.tools, self.cancelled = answer, silent, fails, None, False

    async def complete(self, messages, tools=None):
        import asyncio

        from app.llm.providers import LLMError, LLMResult

        self.tools = tools
        try:
            await asyncio.sleep(self.silent)
        except asyncio.CancelledError:
            self.cancelled = True
            raise
        if self.fails:
            raise LLMError("busy")
        return LLMResult(content=self.answer, model=self.answer)

    async def stream(self, messages, tools, on_delta, on_reset=None):
        res = await self.complete(messages, tools)
        await on_delta(res.content)
        return res


@pytest.mark.anyio
@pytest.mark.parametrize("streamed", [True, False])
async def test_a_silent_model_gets_company_and_a_quick_one_does_not(streamed):
    async def ask(primary, fallback):
        said = []

        async def delta(text):
            said.append(text)

        p = FallbackProvider(primary, fallback, patience=0.05)
        tools = [{"name": "t"}]
        res = await (p.stream([], tools, delta) if streamed else p.complete([], tools))
        assert not streamed or said == [res.content]
        return res.content

    stuck, quick = _Model("strong", silent=30), _Model("everyday")
    assert await ask(stuck, quick) == "everyday"
    assert stuck.cancelled and quick.tools == [{"name": "t"}]
    unused = _Model("everyday")
    assert await ask(_Model("strong"), unused) == "strong" and unused.tools is None
    assert await ask(_Model("strong", fails=True), _Model("everyday")) == "everyday"
    assert await ask(_Model("strong", silent=0.1), _Model("everyday", silent=0.1, fails=True)) == "strong"


@pytest.mark.anyio
async def test_a_stuck_model_is_not_waited_for_again_until_it_had_a_rest(monkeypatch):
    from app.llm import providers

    monkeypatch.setattr(providers, "_slow_until", {})
    stuck = _Model("strong", silent=30)
    stuck.model = "stuck-one"
    p = FallbackProvider(stuck, _Model("everyday"), patience=1.2)
    assert p._wait() == 1.2
    assert (await p.complete([])).content == "everyday"
    assert p._wait() == 1.0  # asked again, but not waited for
    monkeypatch.setitem(providers._slow_until, "stuck-one", 0)
    stuck.silent = 0
    assert p._wait() == 1.2 and (await p.complete([])).content == "strong"
