"""Hybrid retrieval: dense vectors + BM25 keywords, fused with Reciprocal Rank Fusion,
optionally reranked by a cross-encoder, then filtered by a relevance threshold."""
import asyncio
import logging
import re

from rank_bm25 import BM25Okapi

from app.core.config import get_settings
from app.embeddings import get_embeddings
from app.vectorstore import Chunk, Hit, get_vector_store

log = logging.getLogger(__name__)
_TOKEN = re.compile(r"\w+")
_reranker = None


def _tok(s: str) -> list[str]:
    return [t for t in _TOKEN.findall(s.lower()) if len(t) > 1]


def _get_reranker():
    global _reranker
    name = get_settings().reranker_model
    if name and _reranker is None:
        from sentence_transformers import CrossEncoder
        _reranker = CrossEncoder(name)
    return _reranker


async def hybrid_search(queries: list[str], user_id: str, document_ids: list[str] | None = None,
                        k: int | None = None) -> list[Hit]:
    s = get_settings()
    k = k or s.retrieval_top_k
    store, emb = get_vector_store(), get_embeddings()
    pool = k * 4

    vectors = await emb.embed(queries)
    dense_lists = await asyncio.gather(*[store.search(v, user_id, pool, document_ids) for v in vectors])

    corpus = await store.all_chunks(user_id, document_ids)
    sparse_lists: list[list[tuple[Chunk, float]]] = []
    if corpus:
        bm25 = BM25Okapi([_tok(c.text) or ["_"] for c in corpus])
        for q in queries:
            scores = bm25.get_scores(_tok(q))
            ranked = sorted(zip(corpus, scores), key=lambda x: x[1], reverse=True)[:pool]
            sparse_lists.append([(c, sc) for c, sc in ranked if sc > 0])

    # Reciprocal Rank Fusion across every (query x method) ranking
    fused: dict[str, float] = {}
    best_dense: dict[str, float] = {}
    by_id: dict[str, Chunk] = {}
    for hits in dense_lists:
        for rank, h in enumerate(hits):
            by_id[h.chunk.id] = h.chunk
            fused[h.chunk.id] = fused.get(h.chunk.id, 0) + 1 / (60 + rank)
            best_dense[h.chunk.id] = max(best_dense.get(h.chunk.id, 0), h.score)
    for ranked in sparse_lists:
        for rank, (c, _) in enumerate(ranked):
            by_id[c.id] = c
            fused[c.id] = fused.get(c.id, 0) + 1 / (60 + rank)

    candidates = sorted(fused, key=fused.get, reverse=True)[: k * 2]
    if not candidates:
        return []

    reranker = _get_reranker()
    if reranker is not None:
        pairs = [(queries[0], by_id[cid].text) for cid in candidates]
        scores = await asyncio.to_thread(reranker.predict, pairs)
        import math
        rel = {cid: 1 / (1 + math.exp(-float(sc))) for cid, sc in zip(candidates, scores)}
    else:
        # Relevance = dense cosine similarity, with a small boost for keyword-matched chunks
        kw = {c.id for lst in sparse_lists for c, _ in lst[:k]}
        rel = {cid: min(1.0, best_dense.get(cid, 0.0) + (0.15 if cid in kw else 0)) for cid in candidates}

    ordered = sorted(candidates, key=lambda c: rel[c], reverse=True)
    hits = [Hit(by_id[c], round(rel[c], 4)) for c in ordered if rel[c] >= s.min_relevance][:k]
    log.info("retrieval queries=%d corpus=%d returned=%d", len(queries), len(corpus), len(hits))
    return hits
