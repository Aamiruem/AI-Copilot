"""Core REST API. Every query is scoped to the authenticated user (tenant isolation)."""
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from ..agents import AGENTS
from ..config import settings
from ..db import get_db
from ..llm import get_provider
from ..memory.knowledge import index_document
from ..memory.knowledge import search as knowledge_search
from ..models import (
    Approval, Conversation, EmailDraft, KnowledgeDoc, McpServer, Run, RunEvent, Task, User, iso, loads,
)
from ..schemas import ApprovalDecision, ChatRequest, ChatResponse, KnowledgeCreate, TaskCreate, TaskUpdate
from ..security.auth import current_user
from ..security.rbac import has
from ..security.rate_limit import chat_limiter
from ..services import approvals as approval_service
from ..services import metrics
from ..services.audit import record
from ..services.chat_service import ConversationNotFound, execute_chat
from ..tools import REGISTRY
from ..tools.files import user_root
from ..tools.productivity import task_dict

router = APIRouter(prefix="/api", tags=["copilot"])


def _owned(db: Session, model, obj_id: str, user: User, label: str):
    obj = db.get(model, obj_id)
    if not obj or obj.user_id != user.id:
        raise HTTPException(404, f"{label} not found")
    return obj


# ----------------------------------------------------------------- system
@router.get("/system")
def system_info(user: User = Depends(current_user)):
    provider = get_provider()
    return {
        "name": settings.app_name, "version": settings.app_version, "environment": settings.environment,
        "provider": provider.name, "model": provider.model, "model_available": provider.available,
        "auto_approve_tools": sorted(settings.auto_approve_set), "search_provider": settings.search_provider,
        "smtp_configured": bool(settings.smtp_host and settings.smtp_from),
        "max_plan_steps": settings.max_plan_steps, "max_tool_iterations": settings.max_tool_iterations,
        "job_concurrency": settings.job_max_concurrency,
        "model_settings": {
            "temperature": settings.llm_temperature, "max_tokens": settings.llm_max_tokens,
            "timeout_seconds": settings.llm_timeout_seconds, "max_retries": settings.llm_max_retries,
            "fallback_provider": settings.llm_fallback_provider, "fallback_model": settings.llm_fallback_model,
            "embedding_model": settings.embedding_model,
            "cost_input_per_1k": settings.llm_cost_input_per_1k, "cost_output_per_1k": settings.llm_cost_output_per_1k,
            "base_url": settings.llm_base_url if has(user, "models.manage") and settings.llm_provider != "demo" else "",
        },
    }


@router.get("/integrations")
def integrations(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Real connection status of every external integration (never returns secrets)."""
    provider = get_provider()
    servers = [s for s in db.query(McpServer).all() if s.visibility == "all" or has(user, "mcp.manage")]
    online = sum(1 for s in servers if s.status == "online")
    search_ok = settings.search_provider == "duckduckgo" or (
        settings.search_provider == "tavily" and bool(settings.tavily_api_key))
    def item(key, name, category, connected, detail, setup, view=""):
        return {"key": key, "name": name, "category": category, "connected": connected, "detail": detail,
                "setup": setup, "view": view}
    return [
        item("llm", "Language model", "AI", provider.available,
             f"{provider.name} · {provider.model}" if provider.available else "Demo mode: no model configured",
             "Set LLM_PROVIDER, LLM_BASE_URL, LLM_API_KEY and LLM_MODEL in backend/.env.", "models"),
        item("llm_fallback", "Fallback model", "AI", bool(settings.llm_fallback_provider),
             f"{settings.llm_fallback_provider} · {settings.llm_fallback_model}" if settings.llm_fallback_provider
             else "Not configured", "Set LLM_FALLBACK_PROVIDER, LLM_FALLBACK_BASE_URL, LLM_FALLBACK_MODEL.", "models"),
        item("embeddings", "Embeddings (semantic search)", "AI", bool(settings.embedding_model),
             settings.embedding_model or "Keyword search only",
             "Set EMBEDDING_MODEL (e.g. nomic-embed-text with Ollama, text-embedding-3-small with OpenAI).",
             "knowledge"),
        item("web_search", "Web search", "Data", search_ok,
             settings.search_provider if search_ok else f"{settings.search_provider}: not configured",
             "SEARCH_PROVIDER=duckduckgo (no key) or tavily with TAVILY_API_KEY."),
        item("email", "Email (SMTP)", "Communication", bool(settings.smtp_host and settings.smtp_from),
             settings.smtp_host or "Not configured",
             "Set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, SMTP_FROM. Sending always needs approval."),
        item("mcp", "MCP servers", "Tools", online > 0, f"{online} of {len(servers)} online" if servers
             else "No servers connected", "Add servers on the MCP Servers page (admin).", "mcp"),
    ]


@router.get("/agents")
def list_agents(user: User = Depends(current_user)):
    return [a.public() for a in AGENTS.values()]


@router.get("/tools")
def list_tools(user: User = Depends(current_user)):
    return [t.public() for t in REGISTRY.values()]


@router.get("/metrics")
def get_metrics(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return metrics.collect(db, user.id)


# ------------------------------------------------------------------- chat
@router.post("/chat", response_model=ChatResponse)
async def chat(req: ChatRequest, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not chat_limiter.allow(f"user:{user.id}"):
        raise HTTPException(429, "Rate limit exceeded. Try again in a minute.")
    if req.agent != "auto" and req.agent not in AGENTS:
        raise HTTPException(400, f"Unknown agent '{req.agent}'.")
    try:
        return await execute_chat(db, req, user.id)
    except ConversationNotFound as exc:
        raise HTTPException(404, "Conversation not found") from exc


@router.get("/conversations")
def conversations(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = (db.query(Conversation).filter(Conversation.user_id == user.id)
            .order_by(Conversation.updated_at.desc()).limit(100).all())
    return [{"id": c.id, "title": c.title, "created_at": iso(c.created_at), "updated_at": iso(c.updated_at)}
            for c in rows]


@router.get("/conversations/{conversation_id}")
def conversation_detail(conversation_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    conv = _owned(db, Conversation, conversation_id, user, "Conversation")
    return {"id": conv.id, "title": conv.title,
            "messages": [{"id": m.id, "role": m.role, "content": m.content, "agent": m.agent, "run_id": m.run_id,
                          "created_at": iso(m.created_at)} for m in conv.messages]}


@router.delete("/conversations/{conversation_id}")
def delete_conversation(conversation_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    conv = _owned(db, Conversation, conversation_id, user, "Conversation")
    db.delete(conv)
    db.commit()
    record(db, "conversation.deleted", f"id={conversation_id}", actor=user.email, user_id=user.id)
    return {"deleted": conversation_id}


@router.get("/runs/{run_id}")
def run_detail(run_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    run = _owned(db, Run, run_id, user, "Run")
    events = db.query(RunEvent).filter(RunEvent.run_id == run_id).order_by(RunEvent.id).all()
    return {"id": run.id, "status": run.status, "request": run.request, "plan": loads(run.plan, []),
            "agents": [a for a in run.agents.split(",") if a], "tool_calls": run.tool_calls,
            "duration_ms": run.duration_ms, "created_at": iso(run.created_at),
            "events": [{"type": e.type, "data": loads(e.data, {}), "ts": iso(e.created_at)} for e in events]}


# -------------------------------------------------------------- approvals
@router.get("/approvals")
def list_approvals(status: str | None = Query(default=None, pattern="^(pending|approved|rejected|executed|failed)$"),
                   user: User = Depends(current_user), db: Session = Depends(get_db)):
    q = db.query(Approval).filter(Approval.user_id == user.id)
    if status:
        q = q.filter(Approval.status == status)
    return [approval_service.as_dict(a) for a in q.order_by(Approval.created_at.desc()).limit(100)]


@router.post("/approvals/{approval_id}/decision")
async def decide_approval(approval_id: str, req: ApprovalDecision, user: User = Depends(current_user),
                          db: Session = Depends(get_db)):
    item = _owned(db, Approval, approval_id, user, "Approval")
    if item.status != "pending":
        raise HTTPException(409, f"Approval already {item.status}")
    item = await approval_service.decide(db, item, req.approved, req.note)
    return approval_service.as_dict(item)


# ------------------------------------------------------------------ tasks
@router.get("/tasks")
def list_tasks(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = (db.query(Task).filter(Task.user_id == user.id)
            .order_by(Task.status, Task.created_at.desc()).limit(200).all())
    return [task_dict(t) for t in rows]


@router.post("/tasks", status_code=201)
def create_task(req: TaskCreate, user: User = Depends(current_user), db: Session = Depends(get_db)):
    task = Task(user_id=user.id, title=req.title, notes=req.notes, due=req.due, priority=req.priority,
                created_by="user")
    db.add(task)
    db.commit()
    return task_dict(task)


@router.patch("/tasks/{task_id}")
def update_task(task_id: str, req: TaskUpdate, user: User = Depends(current_user), db: Session = Depends(get_db)):
    task = _owned(db, Task, task_id, user, "Task")
    if req.status:
        task.status = req.status
    if req.title:
        task.title = req.title
    db.commit()
    return task_dict(task)


@router.delete("/tasks/{task_id}")
def delete_task(task_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    task = _owned(db, Task, task_id, user, "Task")
    db.delete(task)
    db.commit()
    return {"deleted": task_id}


@router.get("/emails")
def list_emails(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = (db.query(EmailDraft).filter(EmailDraft.user_id == user.id)
            .order_by(EmailDraft.created_at.desc()).limit(100).all())
    return [{"id": e.id, "to": e.to, "subject": e.subject, "body": e.body, "status": e.status,
             "created_at": iso(e.created_at)} for e in rows]


# -------------------------------------------------------------- knowledge
@router.get("/knowledge")
def list_knowledge(user: User = Depends(current_user), db: Session = Depends(get_db)):
    from .platform import _doc_dict

    rows = (db.query(KnowledgeDoc).filter(KnowledgeDoc.user_id == user.id)
            .order_by(KnowledgeDoc.created_at.desc()).limit(200).all())
    return [_doc_dict(d) for d in rows]


@router.post("/knowledge", status_code=201)
async def add_knowledge(req: KnowledgeCreate, user: User = Depends(current_user), db: Session = Depends(get_db)):
    doc = KnowledgeDoc(user_id=user.id, title=req.title, content=req.content, source=req.source,
                       size_bytes=len(req.content.encode()))
    db.add(doc)
    db.commit()
    await index_document(db, doc)
    record(db, "knowledge.added", f"id={doc.id}; title={doc.title}", actor=user.email, user_id=user.id)
    return {"id": doc.id, "title": doc.title}


@router.delete("/knowledge/{doc_id}")
def delete_knowledge(doc_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    doc = _owned(db, KnowledgeDoc, doc_id, user, "Document")
    db.delete(doc)
    db.commit()
    return {"deleted": doc_id}


@router.get("/knowledge/search")
def search_knowledge(q: str = Query(min_length=1, max_length=500), user: User = Depends(current_user),
                     db: Session = Depends(get_db)):
    return [{"doc_id": h.doc_id, "title": h.title, "text": h.text, "score": h.score}
            for h in knowledge_search(db, q, 6, user_id=user.id)]


# -------------------------------------------------------------- workspace
@router.get("/workspace")
def workspace_files(user: User = Depends(current_user)):
    root = user_root(user.id)
    files = [{"path": p.relative_to(root).as_posix(), "size": p.stat().st_size} for p in sorted(root.rglob("*"))
             if p.is_file() and ".runs" not in p.relative_to(root).parts]
    return {"root": "workspace", "files": files[:500]}
