import os
import json
import numpy as np
from typing import List, Dict, Any, Tuple, Optional
from app.core.chunking import DocumentChunk
from app.config import settings

class InMemoryVectorStore:
    """
    High-performance in-memory vector index with persistence to disk.
    Computes exact Cosine Similarity with vectorized NumPy operations.
    """
    def __init__(self, storage_dir: Optional[str] = None):
        self.storage_dir = storage_dir or settings.STORAGE_DIR
        os.makedirs(self.storage_dir, exist_ok=True)
        self.chunks: List[DocumentChunk] = []
        self.vectors: np.ndarray = np.empty((0, settings.EMBEDDING_DIM), dtype=np.float32)
        self._load()

    def add_chunks(self, chunks: List[DocumentChunk], embeddings: List[List[float]]):
        if not chunks:
            return

        new_vecs = np.array(embeddings, dtype=np.float32)
        # Normalize vectors for fast dot-product cosine similarity
        norms = np.linalg.norm(new_vecs, axis=1, keepdims=True)
        norms[norms == 0] = 1.0
        new_vecs = new_vecs / norms

        if len(self.chunks) == 0:
            self.vectors = new_vecs
        else:
            self.vectors = np.vstack([self.vectors, new_vecs])

        self.chunks.extend(chunks)
        self.persist()

    def search(self, query_vector: List[float], top_k: int = 10) -> List[Tuple[DocumentChunk, float]]:
        if len(self.chunks) == 0 or self.vectors.shape[0] == 0:
            return []

        q_vec = np.array(query_vector, dtype=np.float32)
        q_norm = np.linalg.norm(q_vec)
        if q_norm > 0:
            q_vec = q_vec / q_norm

        # Matrix-vector dot product
        similarities = np.dot(self.vectors, q_vec)

        # Get top-k indices
        top_k = min(top_k, len(self.chunks))
        top_indices = np.argsort(similarities)[::-1][:top_k]

        results = []
        for idx in top_indices:
            results.append((self.chunks[idx], float(similarities[idx])))

        return results

    def get_all_chunks(self) -> List[DocumentChunk]:
        return self.chunks

    def clear(self):
        self.chunks = []
        self.vectors = np.empty((0, settings.EMBEDDING_DIM), dtype=np.float32)
        self.persist()

    def persist(self):
        chunks_file = os.path.join(self.storage_dir, "chunks.json")
        vectors_file = os.path.join(self.storage_dir, "vectors.npy")

        data = [chunk.to_dict() for chunk in self.chunks]
        with open(chunks_file, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2)

        np.save(vectors_file, self.vectors)

    def _load(self):
        chunks_file = os.path.join(self.storage_dir, "chunks.json")
        vectors_file = os.path.join(self.storage_dir, "vectors.npy")

        if os.path.exists(chunks_file) and os.path.exists(vectors_file):
            try:
                with open(chunks_file, "r", encoding="utf-8") as f:
                    data = json.load(f)
                self.chunks = [DocumentChunk.from_dict(d) for d in data]
                self.vectors = np.load(vectors_file)
            except Exception:
                self.chunks = []
                self.vectors = np.empty((0, settings.EMBEDDING_DIM), dtype=np.float32)

_store_instance = None

def get_vector_store() -> InMemoryVectorStore:
    global _store_instance
    if _store_instance is None:
        _store_instance = InMemoryVectorStore()
    return _store_instance
