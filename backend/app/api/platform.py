"""Agent Center, knowledge ingestion (RAG), long-term memory, agent messages, usage/cost and model health."""
from collections import defaultdict
from datetime import UTC, datetime, timedelta
from typing import Literal
from urllib.parse import urlparse

import httpx

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..agents import AGENTS
from ..config import settings
from ..db import get_db
from ..llm import embeddings_enabled, health_check
from ..memory.ingest import SUPPORTED, IngestError, extract_text
from ..memory.knowledge import hybrid_search, index_document
from ..models import (
    AgentConfig,
    AgentMessage,
    Job,
    KnowledgeChunk,
    KnowledgeDoc,
    Memory,
    Run,
    User,
    iso,
    loads,
    now_utc,
)
from ..security.auth import current_user
from ..security.rbac import has, require
from ..security.secret_text import REFUSAL, looks_secret
from ..security.secrets import SecretsError
from ..services import ai_brains, ai_connection
from ..services.audit import record
from ..tools.base import ToolError
from ..tools.web import html_to_text, safe_get

router = APIRouter(prefix="/api", tags=["platform"])


class MemoryCreate(BaseModel):
    content: str = Field(min_length=1, max_length=2000)
    kind: str = Field(default="preference", pattern="^(preference|instruction|fact)$")


class AgentConfigUpdate(BaseModel):
    enabled: bool | None = None
    model: str | None = Field(default=None, max_length=120)


def _doc_dict(d: KnowledgeDoc) -> dict:
    return {"id": d.id, "title": d.title, "source": d.source, "filename": d.filename, "mime": d.mime,
            "size_bytes": d.size_bytes, "chars": len(d.content), "chunks": d.chunk_count,
            "embedded": bool(d.embed_model), "embed_model": d.embed_model, "preview": d.content[:200],
            "created_at": iso(d.created_at)}


# ------------------------------------------------------------- knowledge / RAG
@router.get("/knowledge/status")
def knowledge_status(user: User = Depends(current_user), db: Session = Depends(get_db)):
    docs = db.query(KnowledgeDoc).filter(KnowledgeDoc.user_id == user.id)
    passages, size = (db.query(func.coalesce(func.sum(KnowledgeDoc.chunk_count), 0),
                               func.coalesce(func.sum(KnowledgeDoc.size_bytes), 0))
                      .filter(KnowledgeDoc.user_id == user.id).one())
    return {"semantic_search": embeddings_enabled(), "embedding_model": settings.embedding_model,
            "documents": docs.count(), "embedded_documents": docs.filter(KnowledgeDoc.embed_model != "").count(),
            "passages": int(passages), "total_bytes": int(size),
            "supported_types": sorted(SUPPORTED), "max_upload_mb": settings.upload_max_mb}


@router.post("/knowledge/upload", status_code=201)
async def upload_document(file: UploadFile = File(...), title: str = Form(default=""),
                          user: User = Depends(current_user), db: Session = Depends(get_db)):
    data = await file.read(settings.upload_max_mb * 1024 * 1024 + 1)
    filename = (file.filename or "upload").replace("\\", "/").split("/")[-1][:300]
    try:
        text, mime = extract_text(filename, data)
    except IngestError as exc:
        raise HTTPException(422, str(exc)) from exc
    doc = KnowledgeDoc(user_id=user.id, title=(title.strip() or filename)[:300], source=f"upload:{filename}",
                       content=text, filename=filename, mime=mime, size_bytes=len(data))
    db.add(doc)
    db.commit()
    await index_document(db, doc)
    record(db, "knowledge.uploaded", f"id={doc.id}; file={filename}; chunks={doc.chunk_count}", actor=user.email,
           user_id=user.id)
    return _doc_dict(doc)


@router.post("/knowledge/{doc_id}/reindex")
async def reindex_document(doc_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    doc = db.get(KnowledgeDoc, doc_id)
    if not doc or doc.user_id != user.id:
        raise HTTPException(404, "Document not found")
    await index_document(db, doc)
    return _doc_dict(doc)


def _own_doc(db: Session, user: User, doc_id: str) -> KnowledgeDoc:
    doc = db.get(KnowledgeDoc, doc_id)
    if not doc or doc.user_id != user.id:
        raise HTTPException(404, "Document not found")
    return doc


@router.get("/knowledge/{doc_id}/detail")
def knowledge_detail(doc_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """The full text (capped) and the indexed passages of one document, for the viewer."""
    doc = _own_doc(db, user, doc_id)
    chunks = (db.query(KnowledgeChunk).filter(KnowledgeChunk.doc_id == doc.id).order_by(KnowledgeChunk.idx)
              .limit(500).all())
    return {**_doc_dict(doc), "content": doc.content[:200_000], "truncated": len(doc.content) > 200_000,
            "passages": [{"idx": c.idx, "text": c.text, "embedded": bool(c.embedding)} for c in chunks]}


class DocPatch(BaseModel):
    title: str = Field(min_length=1, max_length=300)


@router.patch("/knowledge/{doc_id}")
def rename_document(doc_id: str, req: DocPatch, user: User = Depends(current_user), db: Session = Depends(get_db)):
    doc = _own_doc(db, user, doc_id)
    doc.title = req.title.strip()
    db.commit()
    return _doc_dict(doc)


@router.post("/knowledge/reindex-all")
async def reindex_all(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Rebuild every document's passages (and embeddings when configured), e.g. after setting EMBEDDING_MODEL."""
    docs = db.query(KnowledgeDoc).filter(KnowledgeDoc.user_id == user.id).limit(500).all()
    for doc in docs:
        await index_document(db, doc)
    record(db, "knowledge.reindexed", f"docs={len(docs)}", actor=user.email, user_id=user.id)
    return {"documents": len(docs), "embedded": sum(1 for d in docs if d.embed_model),
            "passages": sum(d.chunk_count for d in docs)}


class UrlImport(BaseModel):
    url: str = Field(min_length=8, max_length=2000)
    title: str = Field(default="", max_length=300)


@router.post("/knowledge/import-url", status_code=201)
async def import_url(req: UrlImport, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Save a public web page's readable text as a document. Private and internal addresses are refused."""
    url = req.url.strip()
    try:
        resp = await safe_get(url)
    except ToolError as exc:
        raise HTTPException(422, str(exc)) from exc
    except httpx.HTTPError as exc:
        raise HTTPException(502, f"Could not fetch the page ({type(exc).__name__}).") from exc
    if resp.status_code >= 400:
        raise HTTPException(502, f"The page answered HTTP {resp.status_code}.")
    ctype = resp.headers.get("content-type", "")
    if "html" in ctype:
        page_title, text = html_to_text(resp.text)
    elif ctype.startswith("text/") or "json" in ctype:
        page_title, text = "", resp.text
    else:
        raise HTTPException(422, f"Unsupported content type: {ctype or 'unknown'}. Download the file and upload it.")
    if len(text.strip()) < 20:
        raise HTTPException(422, "The page has no readable text (it may need JavaScript to render).")
    host = urlparse(url).hostname or url
    doc = KnowledgeDoc(user_id=user.id, title=(req.title.strip() or page_title or host)[:300],
                       source=f"url:{url}"[:300], content=text[:2_000_000], filename=host[:300], mime="text/html",
                       size_bytes=len(resp.content))
    db.add(doc)
    db.commit()
    await index_document(db, doc)
    record(db, "knowledge.imported_url", f"id={doc.id}; host={host}", actor=user.email, user_id=user.id)
    return _doc_dict(doc)


@router.get("/knowledge/hybrid-search")
async def knowledge_hybrid_search(q: str = Query(min_length=1, max_length=500), k: int = Query(default=6, ge=1, le=20),
                                  user: User = Depends(current_user), db: Session = Depends(get_db)):
    hits, mode = await hybrid_search(db, q, k, user_id=user.id)
    return {"mode": mode, "hits": [{"doc_id": h.doc_id, "title": h.title, "chunk": h.chunk, "text": h.text,
                                    "score": h.score, "keyword_rank": h.keyword_rank, "vector_rank": h.vector_rank}
                                   for h in hits]}


# ------------------------------------------------------------------ memory
@router.get("/memories")
def list_memories(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.query(Memory).filter(Memory.user_id == user.id).order_by(Memory.created_at).all()
    return [{"id": m.id, "kind": m.kind, "content": m.content, "created_at": iso(m.created_at)} for m in rows]


@router.post("/memories", status_code=201)
def add_memory(req: MemoryCreate, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if db.query(Memory).filter(Memory.user_id == user.id).count() >= 50:
        raise HTTPException(409, "Memory is full (50 items). Delete some first.")
    if looks_secret(req.content):
        raise HTTPException(422, REFUSAL)
    m = Memory(user_id=user.id, kind=req.kind, content=req.content.strip())
    db.add(m)
    db.commit()
    record(db, "memory.added", f"id={m.id}; kind={m.kind}", actor=user.email, user_id=user.id)
    return {"id": m.id, "kind": m.kind, "content": m.content, "created_at": iso(m.created_at)}


class MemoryPatch(BaseModel):
    content: str | None = Field(default=None, min_length=1, max_length=2000)
    kind: str | None = Field(default=None, pattern="^(preference|instruction|fact)$")


@router.get("/memories/context")
def memory_context(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Exactly what agents receive from Memory (same order, same 50-item cap as the orchestrator)."""
    from ..agents.orchestrator import memory_block

    items = [m.content for m in db.query(Memory).filter(Memory.user_id == user.id)
             .order_by(Memory.created_at).limit(50)]
    text = memory_block(items) if items else ""
    return {"text": text, "count": len(items), "limit": 50, "chars": len(text),
            "approx_tokens": round(len(text) / 4)}


@router.patch("/memories/{memory_id}")
def update_memory(memory_id: str, req: MemoryPatch, user: User = Depends(current_user),
                  db: Session = Depends(get_db)):
    m = db.get(Memory, memory_id)
    if req.content and looks_secret(req.content):
        raise HTTPException(422, REFUSAL)
    if not m or m.user_id != user.id:
        raise HTTPException(404, "Memory not found")
    if req.content is not None:
        m.content = req.content.strip()
    if req.kind is not None:
        m.kind = req.kind
    db.commit()
    record(db, "memory.updated", f"id={m.id}; kind={m.kind}", actor=user.email, user_id=user.id)
    return {"id": m.id, "kind": m.kind, "content": m.content, "created_at": iso(m.created_at)}


@router.delete("/memories/{memory_id}")
def delete_memory(memory_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    m = db.get(Memory, memory_id)
    if not m or m.user_id != user.id:
        raise HTTPException(404, "Memory not found")
    db.delete(m)
    db.commit()
    return {"deleted": memory_id}


# ------------------------------------------------------------- agent center
@router.get("/agent-center")
def agent_center(user: User = Depends(current_user), db: Session = Depends(get_db)):
    configs = {c.agent_id: c for c in db.query(AgentConfig).all()}
    stats: dict[str, dict] = defaultdict(lambda: {"runs": 0, "completed": 0, "failed": 0, "last_run": None})
    for agents, status, created in (db.query(Run.agents, Run.status, Run.created_at)
                                    .filter(Run.user_id == user.id).order_by(Run.created_at.desc()).limit(2000)):
        for a in (agents or "").split(","):
            if not a:
                continue
            s = stats[a]
            s["runs"] += 1
            if status == "completed":
                s["completed"] += 1
            elif status == "failed":
                s["failed"] += 1
            s["last_run"] = s["last_run"] or iso(created)
    tokens: dict[str, int] = defaultdict(int)
    for source, payload in (db.query(AgentMessage.source, AgentMessage.payload)
                            .filter(AgentMessage.user_id == user.id, AgentMessage.type == "result").limit(5000)):
        t = loads(payload, {}).get("tokens", {})
        tokens[source] += int(t.get("prompt_tokens", 0)) + int(t.get("completion_tokens", 0))
    running_runs = [r for (r,) in db.query(Run.id).filter(Run.user_id == user.id, Run.status == "running")]
    current: dict[str, str] = {}
    if running_runs:
        for m in (db.query(AgentMessage).filter(AgentMessage.run_id.in_(running_runs), AgentMessage.type == "delegate")
                  .order_by(AgentMessage.created_at)):
            current[m.target] = m.content[:160]
        for m in db.query(AgentMessage).filter(AgentMessage.run_id.in_(running_runs), AgentMessage.type == "result"):
            current.pop(m.source, None)
    out = []
    for a in AGENTS.values():
        cfg = configs.get(a.id)
        s = stats[a.id]
        finished = s["completed"] + s["failed"]
        out.append({**a.public(), "enabled": cfg.enabled if cfg else True,
                    "model": (cfg.model if cfg and cfg.model else settings.llm_model) if settings.llm_provider != "demo"
                    else "demo", "model_override": cfg.model if cfg else "",
                    "runs": s["runs"], "completed": s["completed"], "failed": s["failed"],
                    "success_rate": round(100 * s["completed"] / finished, 1) if finished else None,
                    "last_run": s["last_run"], "tokens": tokens.get(a.id, 0), "current_task": current.get(a.id),
                    "state": "working" if a.id in current else ("disabled" if cfg and not cfg.enabled else "idle")})
    return out


@router.patch("/admin/agents/{agent_id}")
def configure_agent(agent_id: str, req: AgentConfigUpdate, admin: User = Depends(current_user),
                    db: Session = Depends(get_db)):
    if req.enabled is not None and not has(admin, "agents.manage"):
        raise HTTPException(403, "Your role does not allow this (agents.manage).")
    if req.model is not None and not has(admin, "models.manage"):
        raise HTTPException(403, "Your role does not allow this (models.manage).")
    if agent_id not in AGENTS:
        raise HTTPException(404, "Unknown agent")
    if agent_id == "general" and req.enabled is False:
        raise HTTPException(400, "The AI Assistant is the routing fallback and cannot be disabled.")
    cfg = db.get(AgentConfig, agent_id) or AgentConfig(agent_id=agent_id)
    if req.enabled is not None:
        cfg.enabled = req.enabled
    if req.model is not None:
        cfg.model = req.model.strip()
    cfg.updated_at = now_utc()
    db.merge(cfg)
    db.commit()
    record(db, "admin.agent_configured", f"agent={agent_id}; enabled={cfg.enabled}; model={cfg.model or 'default'}",
           actor=admin.email, user_id=admin.id)
    return {"agent_id": agent_id, "enabled": cfg.enabled, "model": cfg.model}


@router.post("/admin/llm-health", dependencies=[Depends(require("models.manage"))])
async def llm_health():
    """Real round-trip to the chat and embedding models (uses a few tokens)."""
    return await health_check()


class AiKey(BaseModel):
    key: str = Field(min_length=20, max_length=300, pattern=r"^[A-Za-z0-9._\-]+$")


@router.get("/admin/ai-connection", dependencies=[Depends(require("models.manage"))])
def ai_connection_status(db: Session = Depends(get_db)):
    return ai_connection.status(db)


@router.put("/admin/ai-connection")
async def ai_connection_save(req: AiKey, admin: User = Depends(require("models.manage")),
                             db: Session = Depends(get_db)):
    """Try a Gemini key and, when it works, store it encrypted and use it for the whole app straight away."""
    try:
        out = await ai_connection.connect(db, req.key, admin.email)
    except ai_connection.ConnectionFailed as exc:
        raise HTTPException(400, str(exc)) from exc
    except SecretsError as exc:
        raise HTTPException(503, str(exc)) from exc
    record(db, "admin.ai_connected", f"provider=gemini; model={out['model']}", actor=admin.email, user_id=admin.id)
    return out


@router.delete("/admin/ai-connection")
def ai_connection_remove(admin: User = Depends(require("models.manage")), db: Session = Depends(get_db)):
    out = ai_connection.disconnect(db)
    record(db, "admin.ai_disconnected", "provider=gemini", actor=admin.email, user_id=admin.id)
    return out


class BrainKey(BaseModel):
    key: str = Field(default="", max_length=400, pattern=r"^(?:[A-Za-z0-9._\-]{12,})?$")  # empty: keep the saved key
    model: str = Field(default="", max_length=120, pattern=r"^[A-Za-z0-9._:/\-]*$")
    base_url: str = Field(default="", max_length=200)


class MainBrain(BaseModel):
    main: Literal["", "claude", "openai", "gateway"]


BrainKind = Literal["claude", "openai", "gateway"]


@router.get("/admin/ai-brains", dependencies=[Depends(require("models.manage"))])
def ai_brains_status(db: Session = Depends(get_db)):
    return ai_brains.status(db)


@router.put("/admin/ai-brains")
def ai_brains_main(req: MainBrain, admin: User = Depends(require("models.manage")), db: Session = Depends(get_db)):
    try:
        out = ai_brains.set_main(db, req.main, admin.email)
    except ai_brains.BrainFailed as exc:
        raise HTTPException(400, str(exc)) from exc
    record(db, "admin.ai_main_brain", f"main={req.main or 'platform'}", actor=admin.email, user_id=admin.id)
    return out


@router.put("/admin/ai-brains/{kind}")
async def ai_brains_save(kind: BrainKind, req: BrainKey, admin: User = Depends(require("models.manage")),
                         db: Session = Depends(get_db)):
    """Try a Claude, ChatGPT or gateway key and, when it works, store it encrypted for JARVIS."""
    try:
        out = await ai_brains.connect(db, kind, req.key, req.model, req.base_url, admin.email)
    except ai_brains.BrainFailed as exc:
        raise HTTPException(400, str(exc)) from exc
    except SecretsError as exc:
        raise HTTPException(503, str(exc)) from exc
    record(db, "admin.ai_connected", f"provider={kind}", actor=admin.email, user_id=admin.id)
    return out


@router.delete("/admin/ai-brains/{kind}")
def ai_brains_remove(kind: BrainKind, admin: User = Depends(require("models.manage")), db: Session = Depends(get_db)):
    out = ai_brains.disconnect(db, kind, admin.email)
    record(db, "admin.ai_disconnected", f"provider={kind}", actor=admin.email, user_id=admin.id)
    return out


# -------------------------------------------------------- messages + usage
@router.get("/runs/{run_id}/messages")
def run_messages(run_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    run = db.get(Run, run_id)
    if not run or run.user_id != user.id:
        raise HTTPException(404, "Run not found")
    rows = db.query(AgentMessage).filter(AgentMessage.run_id == run_id).order_by(AgentMessage.created_at).all()
    return [{"id": m.id, "task_id": m.task_id, "parent_task_id": m.parent_task_id, "source": m.source,
             "target": m.target, "type": m.type, "content": m.content, "payload": loads(m.payload, {}),
             "priority": m.priority, "status": m.status, "created_at": iso(m.created_at)} for m in rows]


@router.get("/agent-metrics")
def agent_metrics(days: int = Query(default=14, ge=1, le=90), user: User = Depends(current_user),
                  db: Session = Depends(get_db)):
    """Control-center metrics from the user's own runs: per-day task throughput, agent efficiency (success %),
    error rate, collaborative (multi-agent) output, and the agent collaboration network."""
    now = datetime.now(UTC)
    since = now - timedelta(days=days)
    series: dict[str, dict] = {}
    for i in range(days):
        day = (now - timedelta(days=days - 1 - i)).date().isoformat()
        series[day] = {"day": day, "throughput": 0, "completed": 0, "failed": 0, "collaborative": 0}
    nodes: dict[str, int] = defaultdict(int)
    edges: dict[tuple[str, str], int] = defaultdict(int)
    for status, agents, created in (db.query(Run.status, Run.agents, Run.created_at)
                                    .filter(Run.user_id == user.id, Run.created_at >= since)):
        created = created if created.tzinfo else created.replace(tzinfo=UTC)
        d = series.get(created.date().isoformat())
        names = [a for a in (agents or "").split(",") if a]
        for a in names:
            nodes[a] += 1
        for a, b in zip(names, names[1:], strict=False):  # hand-offs in plan order
            edges[(a, b)] += 1
        if d is None or status not in {"completed", "failed"}:
            continue
        d["throughput"] += 1
        d["completed" if status == "completed" else "failed"] += 1
        if len(names) > 1:
            d["collaborative"] += 1
    rows = []
    for d in series.values():
        done = d["completed"] + d["failed"]
        rows.append({**d, "efficiency": round(100 * d["completed"] / done, 1) if done else None,
                     "error_rate": round(100 * d["failed"] / done, 1) if done else None})
    total = sum(r["throughput"] for r in rows)
    failed = sum(r["failed"] for r in rows)
    return {
        "days": rows,
        "totals": {"throughput": total, "collaborative": sum(r["collaborative"] for r in rows),
                   "efficiency": round(100 * (total - failed) / total, 1) if total else None,
                   "error_rate": round(100 * failed / total, 1) if total else None},
        "network": {"nodes": [{"agent": a, "runs": n} for a, n in sorted(nodes.items(), key=lambda kv: -kv[1])],
                    "edges": [{"source": a, "target": b, "count": n} for (a, b), n in edges.items()]},
    }


@router.get("/usage")
def usage(days: int = Query(default=14, ge=1, le=90), user: User = Depends(current_user),
          db: Session = Depends(get_db)):
    since = datetime.now(UTC) - timedelta(days=days)
    runs = db.query(Run).filter(Run.user_id == user.id, Run.created_at >= since).all()
    by_day: dict[str, dict] = {}
    for i in range(days):
        day = (datetime.now(UTC) - timedelta(days=days - 1 - i)).date().isoformat()
        by_day[day] = {"day": day, "runs": 0, "prompt_tokens": 0, "completion_tokens": 0, "est_cost": 0.0}
    for r in runs:
        created = r.created_at if r.created_at.tzinfo else r.created_at.replace(tzinfo=UTC)
        d = by_day.get(created.date().isoformat())
        if d:
            d["runs"] += 1
            d["prompt_tokens"] += r.prompt_tokens
            d["completion_tokens"] += r.completion_tokens
            d["est_cost"] = round(d["est_cost"] + r.est_cost, 6)
    by_agent: dict[str, int] = defaultdict(int)
    for source, payload in (db.query(AgentMessage.source, AgentMessage.payload)
                            .filter(AgentMessage.user_id == user.id, AgentMessage.type == "result",
                                    AgentMessage.created_at >= since)):
        t = loads(payload, {}).get("tokens", {})
        by_agent[source] += int(t.get("prompt_tokens", 0)) + int(t.get("completion_tokens", 0))
    totals = {"runs": len(runs), "prompt_tokens": sum(r.prompt_tokens for r in runs),
              "completion_tokens": sum(r.completion_tokens for r in runs),
              "est_cost": round(sum(r.est_cost for r in runs), 4),
              "jobs": db.query(func.count(Job.id)).filter(Job.user_id == user.id, Job.created_at >= since).scalar()}
    return {"days": list(by_day.values()), "totals": totals, "cost_tracking": bool(
        settings.llm_cost_input_per_1k or settings.llm_cost_output_per_1k),
        "by_agent": sorted(({"agent": a, "tokens": t} for a, t in by_agent.items()), key=lambda x: -x["tokens"])}
