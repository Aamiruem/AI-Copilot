"""Cerebro: ULTRON's long-term memory as a searchable graph.

It shares JARVIS's memory store (the `memories` table), so anything you tell either assistant to remember is known
to both. Recall ranks memories and recent conversations by meaning-ish similarity (TF-IDF cosine over words and
word pairs, no external service), and the graph links memories through the topics they share.
"""
from __future__ import annotations

import math
import re
from collections import Counter

from sqlalchemy.orm import Session

from ..models import JarvisTrace, Memory, iso
from ..security.secret_text import REFUSAL, looks_secret

STOP = set(
    "a an the and or but if then so to of in on at for from by with about into over under is are was were be been "
    "am i me my mine you your yours he she it its we our they them their this that these those what which who whom "
    "how when where why do does did done have has had will would can could should may might must not no yes just "
    "very really also too more most some any all each every than as up down out off again once here there now today "
    "tomorrow yesterday please ultron jarvis sir boss remember recall know tell me ko ka ki ke hai hain tha thi mera "
    "meri mere mujhe aur bhi kya kab kaise yeh woh se par main".split()
)
_WORD = re.compile(r"[a-z0-9ऀ-ॿ][a-z0-9+#.ऀ-ॿ-]*", re.I)


def tokens(text: str) -> list[str]:
    out = []
    for w in _WORD.findall((text or "").lower()):
        w = w.strip(".-")
        if len(w) < 2 or w in STOP:
            continue
        if len(w) > 4 and w.endswith("s") and not w.endswith("ss"):
            w = w[:-1]  # plural folding: "projects" ~ "project"
        out.append(w)
    return out


def _terms(text: str) -> Counter:
    t = tokens(text)
    return Counter(t + [f"{a} {b}" for a, b in zip(t, t[1:], strict=False)])


def _vectors(docs: list[str]) -> list[dict[str, float]]:
    tfs = [_terms(d) for d in docs]
    df: Counter = Counter()
    for tf in tfs:
        df.update(tf.keys())
    n = len(docs) or 1
    vecs = []
    for tf in tfs:
        v = {t: (1 + math.log(c)) * math.log(1 + n / df[t]) for t, c in tf.items()}
        norm = math.sqrt(sum(x * x for x in v.values())) or 1.0
        vecs.append({t: x / norm for t, x in v.items()})
    return vecs


def _cos(a: dict[str, float], b: dict[str, float]) -> float:
    if len(a) > len(b):
        a, b = b, a
    return sum(x * b.get(t, 0.0) for t, x in a.items())


def _corpus(db: Session, uid: str) -> list[dict]:
    items = [{"kind": "memory", "id": m.id, "type": m.kind, "text": m.content, "at": iso(m.created_at)}
             for m in db.query(Memory).filter_by(user_id=uid).order_by(Memory.created_at.desc()).limit(400)]
    for t in db.query(JarvisTrace).filter_by(user_id=uid).order_by(JarvisTrace.created_at.desc()).limit(200):
        items.append({"kind": "conversation", "id": t.id, "type": "chat", "text": t.query,
                      "answer": (t.reply or "")[:300], "at": iso(t.created_at)})
    return items


def remember(db: Session, uid: str, fact: str, kind: str = "fact") -> dict:
    fact = re.sub(r"\s+", " ", fact).strip(" .")[:1000]
    if len(fact) < 3:
        raise ValueError("Tell me what to remember, Sir.")
    if looks_secret(fact):
        raise ValueError(f"Sir, {REFUSAL}")
    if kind not in ("fact", "preference", "instruction"):
        kind = "fact"
    dup = db.query(Memory).filter_by(user_id=uid, content=fact).first() or near_duplicate(db, uid, fact)
    if dup:
        return {"id": dup.id, "content": dup.content, "kind": dup.kind, "new": False}
    m = Memory(user_id=uid, kind=kind, content=fact)
    db.add(m)
    db.commit()
    return {"id": m.id, "content": m.content, "kind": m.kind, "new": True}


def near_duplicate(db: Session, uid: str, fact: str, threshold: float = 0.8) -> Memory | None:
    """The same fact in other words ("I like Python" / "i like python!") is not stored twice."""
    mems = db.query(Memory).filter_by(user_id=uid).order_by(Memory.created_at.desc()).limit(400).all()
    if not mems:
        return None
    vecs = _vectors([fact] + [m.content for m in mems])
    best = max(zip(mems, vecs[1:], strict=True), key=lambda mv: _cos(vecs[0], mv[1]))
    return best[0] if _cos(vecs[0], best[1]) >= threshold else None


def recall(db: Session, uid: str, query: str, limit: int = 6) -> dict:
    items = _corpus(db, uid)
    if not items or not tokens(query):
        return {"query": query, "results": []}
    vecs = _vectors([query] + [i["text"] for i in items])
    q = vecs[0]
    scored = []
    for item, v in zip(items, vecs[1:], strict=True):
        s = _cos(q, v) * (1.15 if item["kind"] == "memory" else 1.0)  # saved memories outrank chat history
        if s > 0.05:
            scored.append({**item, "score": round(min(s, 1.0), 3)})
    scored.sort(key=lambda r: r["score"], reverse=True)
    return {"query": query, "results": scored[:limit]}


def forget(db: Session, uid: str, memory_id: str) -> bool:
    m = db.get(Memory, memory_id)
    if not m or m.user_id != uid:
        return False
    db.delete(m)
    db.commit()
    return True


def graph(db: Session, uid: str, max_topics: int = 24) -> dict:
    """Memories and the topics (recurring words) that connect them. Topics come from your own saved memories."""
    mems = db.query(Memory).filter_by(user_id=uid).order_by(Memory.created_at.desc()).limit(120).all()
    per = {m.id: set(tokens(m.content)) for m in mems}
    freq: Counter = Counter()
    for ws in per.values():
        freq.update(ws)
    topics = [w for w, c in freq.most_common(max_topics * 2) if c >= 2 or len(mems) <= 6][:max_topics]
    tset = set(topics)
    nodes = [{"id": f"t:{t}", "label": t, "type": "topic", "weight": freq[t]} for t in topics]
    nodes += [{"id": f"m:{m.id}", "label": m.content[:80], "type": m.kind, "weight": 1} for m in mems]
    edges = []
    for m in mems:
        for t in sorted(per[m.id] & tset):
            edges.append({"from": f"m:{m.id}", "to": f"t:{t}"})
    return {"nodes": nodes, "edges": edges, "memories": len(mems), "topics": len(topics)}
