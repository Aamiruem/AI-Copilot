"""Vector store abstraction with Qdrant and in-memory implementations.

Every point carries `user_id` and `document_id` payload, and every search is filtered by
`user_id`, so tenants can never retrieve each other's chunks.
"""
import math
import uuid
from abc import ABC, abstractmethod
from dataclasses import dataclass

from app.core.config import get_settings


@dataclass
class Chunk:
    id: str
    text: str
    user_id: str
    document_id: str
    filename: str
    page: int | None
    chunk_index: int


@dataclass
class Hit:
    chunk: Chunk
    score: float


class VectorStore(ABC):
    @abstractmethod
    async def upsert(self, chunks: list[Chunk], vectors: list[list[float]]) -> None: ...

    @abstractmethod
    async def search(self, vector: list[float], user_id: str, k: int,
                     document_ids: list[str] | None = None) -> list[Hit]: ...

    @abstractmethod
    async def all_chunks(self, user_id: str, document_ids: list[str] | None = None) -> list[Chunk]:
        """Used to build the BM25 keyword index for hybrid search."""

    @abstractmethod
    async def delete_document(self, document_id: str) -> None: ...


class MemoryVectorStore(VectorStore):
    def __init__(self) -> None:
        self.points: dict[str, tuple[Chunk, list[float]]] = {}

    async def upsert(self, chunks, vectors):
        for c, v in zip(chunks, vectors):
            self.points[c.id] = (c, v)

    def _match(self, c: Chunk, user_id, doc_ids):
        return c.user_id == user_id and (not doc_ids or c.document_id in doc_ids)

    async def search(self, vector, user_id, k, document_ids=None):
        def cos(a, b):
            na = math.sqrt(sum(x * x for x in a)) or 1
            nb = math.sqrt(sum(x * x for x in b)) or 1
            return sum(x * y for x, y in zip(a, b)) / (na * nb)
        hits = [Hit(c, cos(vector, v)) for c, v in self.points.values()
                if self._match(c, user_id, document_ids)]
        return sorted(hits, key=lambda h: h.score, reverse=True)[:k]

    async def all_chunks(self, user_id, document_ids=None):
        return [c for c, _ in self.points.values() if self._match(c, user_id, document_ids)]

    async def delete_document(self, document_id):
        self.points = {k: v for k, v in self.points.items() if v[0].document_id != document_id}


class QdrantVectorStore(VectorStore):
    def __init__(self, url: str, api_key: str | None, collection: str) -> None:
        from qdrant_client import AsyncQdrantClient
        if url.startswith(("http://", "https://")):
            self.client = AsyncQdrantClient(url=url, api_key=api_key)
        else:  # a folder path: embedded Qdrant on disk, no server needed (one process at a time)
            self.client = AsyncQdrantClient(path=url)
        self.collection = collection
        self._ready = False

    async def _ensure(self, dim: int) -> None:
        if self._ready:
            return
        from qdrant_client import models as qm
        if not await self.client.collection_exists(self.collection):
            await self.client.create_collection(
                self.collection, vectors_config=qm.VectorParams(size=dim, distance=qm.Distance.COSINE))
            for field in ("user_id", "document_id"):
                await self.client.create_payload_index(self.collection, field, qm.PayloadSchemaType.KEYWORD)
        self._ready = True

    def _filter(self, user_id, document_ids):
        from qdrant_client import models as qm
        must = [qm.FieldCondition(key="user_id", match=qm.MatchValue(value=user_id))]
        if document_ids:
            must.append(qm.FieldCondition(key="document_id", match=qm.MatchAny(any=document_ids)))
        return qm.Filter(must=must)

    @staticmethod
    def _to_chunk(pid, p) -> Chunk:
        return Chunk(str(pid), p["text"], p["user_id"], p["document_id"], p["filename"],
                     p.get("page"), p.get("chunk_index", 0))

    async def upsert(self, chunks, vectors):
        from qdrant_client import models as qm
        if not chunks:
            return
        await self._ensure(len(vectors[0]))
        points = [qm.PointStruct(id=c.id, vector=v, payload={
            "text": c.text, "user_id": c.user_id, "document_id": c.document_id,
            "filename": c.filename, "page": c.page, "chunk_index": c.chunk_index})
            for c, v in zip(chunks, vectors)]
        for i in range(0, len(points), 256):
            await self.client.upsert(self.collection, points[i:i + 256])

    async def search(self, vector, user_id, k, document_ids=None):
        await self._ensure(len(vector))
        res = await self.client.query_points(self.collection, query=vector, limit=k,
                                             query_filter=self._filter(user_id, document_ids),
                                             with_payload=True)
        return [Hit(self._to_chunk(p.id, p.payload), p.score) for p in res.points]

    async def all_chunks(self, user_id, document_ids=None):
        if not await self.client.collection_exists(self.collection):
            return []
        out, offset = [], None
        while True:
            pts, offset = await self.client.scroll(self.collection, limit=512, offset=offset,
                                                   scroll_filter=self._filter(user_id, document_ids),
                                                   with_payload=True)
            out += [self._to_chunk(p.id, p.payload) for p in pts]
            if offset is None or len(out) > 20000:
                return out

    async def delete_document(self, document_id):
        from qdrant_client import models as qm
        if not await self.client.collection_exists(self.collection):
            return
        await self.client.delete(self.collection, points_selector=qm.FilterSelector(filter=qm.Filter(
            must=[qm.FieldCondition(key="document_id", match=qm.MatchValue(value=document_id))])))


def new_chunk_id() -> str:
    return str(uuid.uuid4())


_store: VectorStore | None = None


def get_vector_store() -> VectorStore:
    global _store
    if _store is None:
        s = get_settings()
        _store = (QdrantVectorStore(s.qdrant_url, s.qdrant_api_key, s.qdrant_collection)
                  if s.vector_store == "qdrant" else MemoryVectorStore())
    return _store


def set_vector_store(store: VectorStore | None) -> None:
    global _store
    _store = store
