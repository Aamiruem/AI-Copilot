"""Embedding provider abstraction: local sentence-transformers or OpenAI-compatible API."""
import asyncio
import hashlib
import math
import re
from abc import ABC, abstractmethod

import httpx

from app.core.config import get_settings


class EmbeddingProvider(ABC):
    dim: int

    @abstractmethod
    async def embed(self, texts: list[str]) -> list[list[float]]: ...


class LocalEmbeddings(EmbeddingProvider):
    """sentence-transformers model, run in a thread so the event loop stays free."""

    def __init__(self, model_name: str) -> None:
        from sentence_transformers import SentenceTransformer  # heavy import, lazy
        self.model = SentenceTransformer(model_name)
        self.dim = self.model.get_sentence_embedding_dimension()

    async def embed(self, texts):
        vecs = await asyncio.to_thread(self.model.encode, texts, batch_size=32,
                                       normalize_embeddings=True, show_progress_bar=False)
        return [v.tolist() for v in vecs]


class OpenAIEmbeddings(EmbeddingProvider):
    def __init__(self, base_url: str, api_key: str, model: str, dim: int = 1536) -> None:
        self.base_url, self.api_key, self.model, self.dim = base_url.rstrip("/"), api_key, model, dim

    async def embed(self, texts):
        out: list[list[float]] = []
        async with httpx.AsyncClient(timeout=60) as client:
            for i in range(0, len(texts), 96):
                r = await client.post(f"{self.base_url}/embeddings",
                                      headers={"Authorization": f"Bearer {self.api_key}"},
                                      json={"model": self.model, "input": texts[i:i + 96]})
                r.raise_for_status()
                # Gemini leaves "index" out (always for the first item); the sort is stable, so reply order is kept
                out += [d["embedding"] for d in sorted(r.json()["data"], key=lambda d: d.get("index") or 0)]
        if out:
            self.dim = len(out[0])
        return out


class HashingEmbeddings(EmbeddingProvider):
    """Dependency-free hashed bag-of-words vectors. For tests and offline demos only."""

    def __init__(self, dim: int = 384) -> None:
        self.dim = dim

    async def embed(self, texts):
        res = []
        for t in texts:
            v = [0.0] * self.dim
            for tok in re.findall(r"\w+", t.lower()):
                h = int(hashlib.md5(tok.encode()).hexdigest(), 16)
                v[h % self.dim] += 1.0
            n = math.sqrt(sum(x * x for x in v)) or 1.0
            res.append([x / n for x in v])
        return res


_emb: EmbeddingProvider | None = None


def get_embeddings() -> EmbeddingProvider:
    global _emb
    if _emb is None:
        s = get_settings()
        if s.embedding_provider == "openai":
            _emb = OpenAIEmbeddings(s.embedding_base_url or s.llm_base_url,
                                    s.embedding_api_key or s.llm_api_key, s.embedding_model)
        elif s.embedding_provider == "hashing":
            _emb = HashingEmbeddings()
        else:
            _emb = LocalEmbeddings(s.embedding_model)
    return _emb


def set_embeddings(p: EmbeddingProvider | None) -> None:
    global _emb
    _emb = p
