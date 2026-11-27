"""Retrieval-augmented memory: chunking + BM25 ranking over the knowledge base.

Pure Python so it runs anywhere. Swap `search` for a vector store (pgvector, Chroma,
Qdrant) with embeddings when the knowledge base grows beyond a few thousand documents.
"""
import math
import re
from collections import Counter
from dataclasses import dataclass

from sqlalchemy.orm import Session

from ..models import KnowledgeDoc

TOKEN = re.compile(r"[a-z0-9]+")
STOP = set("a an and are as at be by for from has have in is it its of on or that the this to was were will with".split())


def tokenize(text: str) -> list[str]:
    return [t for t in TOKEN.findall(text.lower()) if t not in STOP and len(t) > 1]


def chunk(text: str, size: int = 900, overlap: int = 150) -> list[str]:
    text = text.strip()
    if len(text) <= size:
        return [text] if text else []
    chunks, start = [], 0
    while start < len(text):
        end = min(len(text), start + size)
        if end < len(text):  # prefer to break on a paragraph / sentence boundary
            cut = max(text.rfind("\n\n", start, end), text.rfind(". ", start, end))
            if cut > start + size // 2:
                end = cut + 1
        chunks.append(text[start:end].strip())
        if end >= len(text):
            break
        start = max(end - overlap, start + 1)
    return [c for c in chunks if c]


@dataclass
class Hit:
    doc_id: str
    title: str
    text: str
    score: float


def bm25(query: str, passages: list[tuple[str, str, str]], k: int = 4, k1: float = 1.5, b: float = 0.75) -> list[Hit]:
    q_terms = tokenize(query)
    if not q_terms or not passages:
        return []
    docs = [tokenize(p[2]) for p in passages]
    n = len(docs)
    avgdl = sum(len(d) for d in docs) / n or 1
    df = Counter(term for d in docs for term in set(d))
    hits = []
    for (doc_id, title, text), toks in zip(passages, docs, strict=True):
        tf = Counter(toks)
        score = 0.0
        for term in q_terms:
            if term not in tf:
                continue
            idf = math.log(1 + (n - df[term] + 0.5) / (df[term] + 0.5))
            score += idf * tf[term] * (k1 + 1) / (tf[term] + k1 * (1 - b + b * len(toks) / avgdl))
        if score > 0:
            hits.append(Hit(doc_id, title, text, round(score, 3)))
    return sorted(hits, key=lambda h: h.score, reverse=True)[:k]


def search(db: Session, query: str, k: int = 4, *, user_id: str | None = None) -> list[Hit]:
    passages = []
    for doc in db.query(KnowledgeDoc).filter(KnowledgeDoc.user_id == user_id).limit(2000).all():
        for piece in chunk(doc.content):
            passages.append((doc.id, doc.title, piece))
    return bm25(query, passages, k)
