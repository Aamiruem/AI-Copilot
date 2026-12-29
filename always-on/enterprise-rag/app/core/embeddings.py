import abc
import hashlib
import numpy as np
from typing import List
from app.config import settings

class BaseEmbeddingProvider(abc.ABC):
    @abc.abstractmethod
    def embed_text(self, text: str) -> List[float]:
        """Embed a single text string into a float vector."""
        pass

    @abc.abstractmethod
    def embed_batch(self, texts: List[str]) -> List[List[float]]:
        """Embed a batch of text strings into float vectors."""
        pass

class LocalFastEmbeddingProvider(BaseEmbeddingProvider):
    """
    High-speed deterministic semantic hashing & frequency vectorizer.
    Generates high-dimensional normalized unit vectors without external network calls or heavy weights.
    Ideal for local offline testing, CI/CD, and standalone development.
    """
    def __init__(self, dim: int = 384):
        self.dim = dim

    def embed_text(self, text: str) -> List[float]:
        tokens = text.lower().split()
        if not tokens:
            return [0.0] * self.dim

        vec = np.zeros(self.dim, dtype=np.float32)
        for token in tokens:
            # MD5 hash to deterministic bucket
            h = int(hashlib.md5(token.encode('utf-8')).hexdigest(), 16)
            idx = h % self.dim
            sign = 1.0 if ((h >> 4) % 2 == 0) else -1.0
            vec[idx] += sign

        # Add 3-gram character shingles for subword matching
        for i in range(len(text) - 2):
            shingle = text[i:i+3].lower()
            h = int(hashlib.sha256(shingle.encode('utf-8')).hexdigest(), 16)
            idx = h % self.dim
            vec[idx] += 0.5

        # L2 Normalization
        norm = np.linalg.norm(vec)
        if norm > 0:
            vec = vec / norm
        return vec.tolist()

    def embed_batch(self, texts: List[str]) -> List[List[float]]:
        return [self.embed_text(t) for t in texts]

class SentenceTransformerEmbeddingProvider(BaseEmbeddingProvider):
    def __init__(self, model_name: str = "all-MiniLM-L6-v2"):
        try:
            from sentence_transformers import SentenceTransformer
            self.model = SentenceTransformer(model_name)
        except Exception as e:
            raise RuntimeError(f"Failed to load SentenceTransformer: {e}")

    def embed_text(self, text: str) -> List[float]:
        vec = self.model.encode(text, normalize_embeddings=True)
        return vec.tolist()

    def embed_batch(self, texts: List[str]) -> List[List[float]]:
        vecs = self.model.encode(texts, normalize_embeddings=True)
        return vecs.tolist()

class GeminiEmbeddingProvider(BaseEmbeddingProvider):
    def __init__(self, api_key: str):
        self.api_key = api_key
        try:
            import google.generativeai as genai
            genai.configure(api_key=api_key)
            self.genai = genai
        except ImportError:
            raise RuntimeError("google-generativeai package not installed")

    def embed_text(self, text: str) -> List[float]:
        res = self.genai.embed_content(
            model="models/text-embedding-004",
            content=text
        )
        return res['embedding']

    def embed_batch(self, texts: List[str]) -> List[List[float]]:
        return [self.embed_text(t) for t in texts]

def get_embedding_provider() -> BaseEmbeddingProvider:
    provider = settings.EMBEDDING_PROVIDER.lower()
    if provider == "sentence_transformers":
        try:
            return SentenceTransformerEmbeddingProvider(settings.EMBEDDING_MODEL)
        except Exception:
            return LocalFastEmbeddingProvider(settings.EMBEDDING_DIM)
    elif provider == "gemini" and settings.GEMINI_API_KEY:
        try:
            return GeminiEmbeddingProvider(settings.GEMINI_API_KEY)
        except Exception:
            return LocalFastEmbeddingProvider(settings.EMBEDDING_DIM)
    
    return LocalFastEmbeddingProvider(settings.EMBEDDING_DIM)
