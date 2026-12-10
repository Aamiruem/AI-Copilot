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
    try:
        r = httpx.get(f"{settings.jarvis_ollama_url.rstrip('/')}/api/tags", timeout=2.5)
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


def cloud_provider():
    """The configured platform model, if it is a remote (cloud) endpoint."""
    p = get_provider()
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
    loc, cld = local_provider(local_model), cloud_provider()
    order: list[tuple[str, object, str]] = []
    if policy == "cloud_only":
        order = [("cloud", cld, "policy: cloud only")]
    elif policy == "cloud_first":  # fast, strong cloud model; the local engine answers when the cloud is down
        order = [("cloud", cld, "policy: cloud first"), ("local", loc, "fallback: cloud unavailable or failed")]
    elif policy == "local_only":
        order = [("local", loc, "policy: local only")]
    elif prefer_cloud and cld:
        why = cloud_reason or "learned: local answers rejected for this category"
        order = [("cloud", cld, why), ("local", loc, "fallback")]
    else:
        order = [("local", loc, "local-first"), ("cloud", cld, "fallback: local unavailable or failed")]
    return [(e, p, why) for e, p, why in order if p is not None]


async def answer(
    messages: list[dict], policy: str = "local_first", prefer_cloud: bool = False, local_model: str = "",
    cloud_reason: str = "",
) -> Answer:
    errors: list[str] = []
    for engine, provider, why in plan(policy, prefer_cloud, local_model, cloud_reason):
        t0 = time.perf_counter()
        try:
            res: LLMResult = await provider.complete(messages)
        except Exception as exc:  # noqa: BLE001 - try the next engine
            errors.append(f"{engine}: {exc}")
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
