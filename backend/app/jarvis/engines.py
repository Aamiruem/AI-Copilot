"""Local-first engine routing (the core idea of OpenJarvis, Apache-2.0, github.com/open-jarvis/openjarvis):
answer with a model running on this machine (Ollama) whenever possible and use a cloud model only when needed —
the local engine is missing or failing, the user chose cloud, or the learning loop found that local answers for
this kind of question are usually rejected.

Every answer reports engine, model, latency, tokens and an estimated cost. Energy is not measured (that would need
hardware power counters), so it is not shown rather than guessed."""

import time
from dataclasses import dataclass, field
from urllib.parse import urlparse

import httpx

from ..config import settings
from ..llm.providers import LLMResult, OpenAICompatibleProvider, get_provider

# Rough public list prices (USD per 1M input / output tokens) for cost estimates; unknown models show no cost.
PRICES = {
    "gpt-4o-mini": (0.15, 0.6),
    "gpt-4o": (2.5, 10.0),
    "gpt-4.1-mini": (0.4, 1.6),
    "gpt-4.1": (2.0, 8.0),
    "claude-haiku": (1.0, 5.0),
    "claude-sonnet": (3.0, 15.0),
    "claude-opus": (15.0, 75.0),
    "llama-3.1-8b-instant": (0.05, 0.08),
    "llama-3.3-70b": (0.59, 0.79),
    "gemini-2.0-flash": (0.1, 0.4),
}
_LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1", "0.0.0.0", "host.docker.internal"}
_cache: dict = {"at": 0.0, "models": [], "error": ""}


@dataclass
class Answer:
    text: str
    engine: str  # local | cloud | none
    model: str = ""
    latency_ms: int = 0
    prompt_tokens: int = 0
    completion_tokens: int = 0
    cost_usd: float | None = 0.0
    routed_by: str = ""
    errors: list[str] = field(default_factory=list)


def local_models(force: bool = False) -> tuple[list[dict], str]:
    """Installed Ollama models (cached 30 s). Returns (models, error)."""
    if not force and time.time() - _cache["at"] < 30:
        return _cache["models"], _cache["error"]
    # A server on this machine accepts at once; when nothing listens, Windows keeps retrying for 2 s before it says so.
    wait = httpx.Timeout(2.5, connect=0.4 if _is_local_url(settings.jarvis_ollama_url) else 2.5)
    try:
        r = httpx.get(f"{settings.jarvis_ollama_url.rstrip('/')}/api/tags", timeout=wait)
        r.raise_for_status()
        models = [
            {
                "name": m["name"],
                "size": m.get("size"),
                "family": (m.get("details") or {}).get("family", ""),
                "params": (m.get("details") or {}).get("parameter_size", ""),
            }
            for m in r.json().get("models", [])
            # chat-capable only: embedding models (e.g. nomic-embed-text) cannot answer
            if "completion" in (m.get("capabilities") or ["completion"]) and "embed" not in m["name"].lower()
        ]
        err = "" if models else "Ollama is running but has no models (run: ollama pull llama3.2)."
    except (httpx.HTTPError, ValueError) as exc:
        models, err = [], f"Ollama not reachable at {settings.jarvis_ollama_url} ({type(exc).__name__})."
    _cache.update(at=time.time(), models=models, error=err)
    return models, err


def _is_local_url(url: str) -> bool:
    return (urlparse(url).hostname or "") in _LOCAL_HOSTS


def cloud_provider(model: str = ""):
    """The configured platform model, if it is a remote (cloud) endpoint; `model` picks another model on it."""
    p = get_provider(model or None)
    if not p.available:
        return None
    base = getattr(p, "base_url", "") or getattr(getattr(p, "primary", None), "base_url", "")
    if base and _is_local_url(base):
        return None  # the platform model is itself local; JARVIS treats Ollama as the local engine
    return p


def local_provider(model: str = ""):
    models, _ = local_models()
    if not models:
        return None
    names = [m["name"] for m in models]
    chosen = model if model in names else names[0]
    p = OpenAICompatibleProvider(f"{settings.jarvis_ollama_url.rstrip('/')}/v1", "ollama", chosen)
    p.name = "ollama"
    return p


def estimate_cost(model: str, usage: dict) -> float | None:
    m = (model or "").lower()
    for key, (pin, pout) in PRICES.items():
        if key in m:
            return round(usage.get("prompt_tokens", 0) / 1e6 * pin + usage.get("completion_tokens", 0) / 1e6 * pout, 6)
    return None


def plan(policy: str, prefer_cloud: bool, local_model: str, cloud_reason: str = "") -> list[tuple[str, object, str]]:
    """Ordered list of (engine, provider, reason) to try."""
    return [(e, p(), why) for e, p, why in _order(policy, prefer_cloud, cloud_reason, local_model)
            if p() is not None]


def _order(policy: str, prefer_cloud: bool, cloud_reason: str, local_model: str, cloud_model: str = ""):
    """(engine, provider factory, reason). Factories are called only when that engine is tried, so a cloud-first
    answer never waits for the local Ollama probe."""
    cache: dict[str, object] = {}

    def lazy(name, make):
        def get():
            if name not in cache:
                cache[name] = make()
            return cache[name]
        return get

    loc = lazy("local", lambda: local_provider(local_model))
    cld = lazy("cloud", lambda: cloud_provider(cloud_model) if cloud_model else cloud_provider())
    if policy == "cloud_only":
        return [("cloud", cld, "policy: cloud only")]
    if policy == "cloud_first":  # fast, strong cloud model; the local engine answers when the cloud is down
        return [("cloud", cld, "policy: cloud first"), ("local", loc, "fallback: cloud unavailable or failed")]
    if policy == "local_only":
        return [("local", loc, "policy: local only")]
    if prefer_cloud and cld():
        why = cloud_reason or "learned: local answers rejected for this category"
        return [("cloud", cld, why), ("local", loc, "fallback")]
    return [("local", loc, "local-first"), ("cloud", cld, "fallback: local unavailable or failed")]


async def answer(
    messages: list[dict], policy: str = "local_first", prefer_cloud: bool = False, local_model: str = "",
    cloud_reason: str = "", on_delta=None, on_reset=None, cloud_model: str = "",
) -> Answer:
    """With `on_delta` the reply streams token by token (the first words reach the user in about a second). If an
    engine fails after it started writing, `on_reset` tells the caller to clear the partial text, then the next
    engine answers."""
    errors: list[str] = []
    for engine, make, why in _order(policy, prefer_cloud, cloud_reason, local_model, cloud_model):
        provider = make()
        if provider is None:
            continue
        t0 = time.perf_counter()
        wrote = False

        async def delta(text: str) -> None:
            nonlocal wrote
            wrote = True
            await on_delta(text)

        try:
            if on_delta is not None and hasattr(provider, "stream"):
                res: LLMResult = await provider.stream(messages, None, delta, on_reset)
            else:
                res = await provider.complete(messages)
        except Exception as exc:  # noqa: BLE001 - try the next engine
            errors.append(f"{engine}: {exc}")
            if wrote and on_reset is not None:
                await on_reset()
            continue
        ms = int((time.perf_counter() - t0) * 1000)
        usage = res.usage or {}
        model = res.model or getattr(provider, "model", "")
        return Answer(
            text=res.content or "",
            engine=engine,
            model=model,
            latency_ms=ms,
            prompt_tokens=usage.get("prompt_tokens", 0),
            completion_tokens=usage.get("completion_tokens", 0),
            cost_usd=0.0 if engine == "local" else estimate_cost(model, usage),
            routed_by=why if not errors else f"{why} (after: {'; '.join(errors)[:120]})",
            errors=errors,
        )
    return Answer(text="", engine="none", routed_by="no engine available", errors=errors)
