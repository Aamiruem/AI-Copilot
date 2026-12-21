"""Core REST API. Every query is scoped to the authenticated user (tenant isolation)."""
import json
import re

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..agents import AGENTS
from ..config import settings
from ..db import get_db
from ..llm import get_provider
from ..llm.providers import setup_problem
from ..memory.knowledge import index_document
from ..memory.knowledge import search as knowledge_search
from ..models import (
    Approval, Conversation, EmailDraft, KnowledgeDoc, McpServer, Message, MessageFeedback, Run, RunEvent, Task, User,
    iso, loads, now_utc,
)
from ..schemas import (
    ApprovalDecision, ChatRequest, ChatResponse, FeedbackCreate, KnowledgeCreate, TaskCreate, TaskUpdate,
)
from ..security.auth import current_user
from ..security.rbac import has
from ..security.rate_limit import chat_limiter
from ..services import approvals as approval_service
from ..services import chat_models
from ..services import knowledge_ask
from ..services import metrics
from ..services.audit import record
from ..services.chat_service import ConversationNotFound, execute_chat
from ..services.chat_service import cancel_run as chat_cancel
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
        "model_setup": "" if provider.available else setup_problem(),  # what to configure, in one sentence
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


def _conv_row(c: Conversation, preview: str = "") -> dict:
    return {"id": c.id, "title": c.title, "created_at": iso(c.created_at), "updated_at": iso(c.updated_at),
            "pinned": bool(c.pinned), "archived": bool(c.archived), "project": c.project or "",
            "shared": bool(c.share_token), "preview": preview}


_MD_NOISE = re.compile(r"[`*_#>|~\[\]]+|!\[[^\]]*\]\([^)]*\)|\$\$?")


def _preview(text: str) -> str:
    """One plain line from a message: the attachment note, Markdown symbols and extra whitespace removed."""
    text = text.split("\n\n📎 Attached:")[0]
    return re.sub(r"\s+", " ", _MD_NOISE.sub("", text)).strip()[:140]


def _previews(db: Session, ids: list[str]) -> dict[str, str]:
    """The latest message of each conversation, in two queries however many conversations are listed."""
    if not ids:
        return {}
    last = (db.query(Message.conversation_id.label("cid"), func.max(Message.created_at).label("at"))
            .filter(Message.conversation_id.in_(ids)).group_by(Message.conversation_id).subquery())
    rows = (db.query(Message.conversation_id, func.substr(Message.content, 1, 400))
            .join(last, (Message.conversation_id == last.c.cid) & (Message.created_at == last.c.at)))
    return {cid: _preview(text or "") for cid, text in rows}


@router.get("/conversations")
def conversations(q: str = Query(default="", max_length=200), archived: bool = False,
                  project: str = Query(default="", max_length=80),
                  user: User = Depends(current_user), db: Session = Depends(get_db)):
    """The user's conversations, pinned first, each with a one-line preview of its latest message. `q` searches
    titles and message text; `archived` lists the archive; `project` lists one project's conversations."""
    query = db.query(Conversation).filter(Conversation.user_id == user.id, Conversation.archived.is_(archived))
    if project.strip():
        query = query.filter(Conversation.project == project.strip())
    if term := q.strip().lower():
        hits = db.query(Message.conversation_id).filter(func.lower(Message.content).contains(term, autoescape=True))
        query = query.filter(func.lower(Conversation.title).contains(term, autoescape=True)
                             | Conversation.id.in_(hits))
    rows = query.order_by(Conversation.pinned.desc(), Conversation.updated_at.desc()).limit(200).all()
    previews = _previews(db, [c.id for c in rows])
    return [_conv_row(c, previews.get(c.id, "")) for c in rows]


class ConversationPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    pinned: bool | None = None
    archived: bool | None = None
    project: str | None = Field(default=None, max_length=80)  # "" removes it from its project


@router.patch("/conversations/{conversation_id}")
def update_conversation(conversation_id: str, req: ConversationPatch, user: User = Depends(current_user),
                        db: Session = Depends(get_db)):
    """Rename, pin / unpin, archive / restore one of the user's conversations."""
    conv = _owned(db, Conversation, conversation_id, user, "Conversation")
    if req.title is not None and req.title.strip():
        conv.title = req.title.strip()[:200]
    if req.pinned is not None:
        conv.pinned = req.pinned
    if req.archived is not None:
        conv.archived = req.archived
        if req.archived:
            conv.pinned = False
    if req.project is not None:
        conv.project = re.sub(r"\s+", " ", req.project).strip()[:80] or None
    db.commit()
    return _conv_row(conv)


@router.delete("/conversations")
def delete_all_conversations(confirm: str = Query(default=""), user: User = Depends(current_user),
                             db: Session = Depends(get_db)):
    """Clear the user's whole chat history. Requires ?confirm=delete-all so it can't happen by accident."""
    if confirm != "delete-all":
        raise HTTPException(400, "Add ?confirm=delete-all to delete every conversation.")
    rows = db.query(Conversation).filter(Conversation.user_id == user.id).all()
    for c in rows:
        db.delete(c)
    db.commit()
    record(db, "conversation.deleted_all", f"count={len(rows)}", actor=user.email, user_id=user.id)
    return {"deleted": len(rows)}


@router.get("/chat/models")
async def chat_model_list(user: User = Depends(current_user)):
    """Models the user may choose in the AI Chat (the configured ones and, with Ollama, the installed ones)."""
    return await chat_models.listing()


@router.get("/conversations/{conversation_id}")
def conversation_detail(conversation_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    conv = _owned(db, Conversation, conversation_id, user, "Conversation")
    ratings = {f.message_id: {"rating": f.rating, "comment": f.comment} for f in
               db.query(MessageFeedback).filter(MessageFeedback.user_id == user.id,
                                                MessageFeedback.message_id.in_([m.id for m in conv.messages]))}
    return {"id": conv.id, "title": conv.title, "pinned": bool(conv.pinned), "archived": bool(conv.archived),
            "project": conv.project or "", "shared": bool(conv.share_token),
            "share_token": conv.share_token or "",
            "messages": [{"id": m.id, "role": m.role, "content": m.content, "agent": m.agent, "run_id": m.run_id,
                          "created_at": iso(m.created_at), "feedback": ratings.get(m.id)} for m in conv.messages]}


@router.get("/conversations/{conversation_id}/export")
def export_conversation(conversation_id: str, format: str = Query(default="md", pattern="^(md|json|txt)$"),
                        user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Download a conversation as Markdown, plain text or JSON (the user's own data only)."""
    conv = _owned(db, Conversation, conversation_id, user, "Conversation")
    safe = re.sub(r"[^A-Za-z0-9._-]+", "-", conv.title).strip("-")[:60] or "conversation"
    if format == "json":
        body = json.dumps({"id": conv.id, "title": conv.title, "exported_at": iso(now_utc()),
                           "messages": [{"role": m.role, "agent": m.agent, "content": m.content,
                                         "created_at": iso(m.created_at)} for m in conv.messages]},
                          ensure_ascii=False, indent=2)
        media, ext = "application/json", "json"
    elif format == "txt":
        names = {a.id: a.name for a in AGENTS.values()}
        parts = [conv.title, f"Exported from {settings.app_name} on {iso(now_utc())}", ""]
        for m in conv.messages:
            who = "You" if m.role == "user" else names.get(m.agent, "Autopilot")
            parts += [f"--- {who} · {iso(m.created_at)} ---", m.content, ""]
        body, media, ext = "\n".join(parts), "text/plain; charset=utf-8", "txt"
    else:
        names = {a.id: a.name for a in AGENTS.values()}
        parts = [f"# {conv.title}", f"_Exported from {settings.app_name} on {iso(now_utc())}_", ""]
        for m in conv.messages:
            who = "You" if m.role == "user" else names.get(m.agent, "Autopilot")
            parts += [f"## {who} · {iso(m.created_at)}", "", m.content, ""]
        body, media, ext = "\n".join(parts), "text/markdown; charset=utf-8", "md"
    record(db, "conversation.exported", f"id={conv.id}; format={format}", actor=user.email, user_id=user.id)
    return Response(content=body, media_type=media,
                    headers={"Content-Disposition": f'attachment; filename="{safe}.{ext}"'})


# --------------------------------------------------------------- feedback
def _owned_message(db: Session, message_id: str, user: User) -> Message:
    msg = db.get(Message, message_id)
    if msg is None or msg.role != "assistant" or msg.conversation.user_id != user.id:
        raise HTTPException(404, "Message not found")
    return msg


@router.put("/messages/{message_id}/feedback")
def give_feedback(message_id: str, req: FeedbackCreate, user: User = Depends(current_user),
                  db: Session = Depends(get_db)):
    """Rate an answer (+1 helpful / -1 not helpful) with an optional note. Notes steer the user's future runs."""
    if req.rating == 0:
        raise HTTPException(422, "Rating must be 1 (helpful) or -1 (not helpful).")
    msg = _owned_message(db, message_id, user)
    fb = db.query(MessageFeedback).filter(MessageFeedback.user_id == user.id,
                                          MessageFeedback.message_id == msg.id).first()
    if fb is None:
        fb = MessageFeedback(user_id=user.id, message_id=msg.id, run_id=msg.run_id, agent=msg.agent)
        db.add(fb)
    fb.rating, fb.comment, fb.updated_at = req.rating, req.comment.strip(), now_utc()
    db.commit()
    record(db, "feedback.given", f"message={msg.id}; agent={msg.agent}; rating={req.rating}", actor=user.email,
           user_id=user.id)
    return {"message_id": msg.id, "rating": fb.rating, "comment": fb.comment}


@router.delete("/messages/{message_id}/feedback")
def remove_feedback(message_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    msg = _owned_message(db, message_id, user)
    db.query(MessageFeedback).filter(MessageFeedback.user_id == user.id, MessageFeedback.message_id == msg.id).delete()
    db.commit()
    return {"message_id": msg.id, "rating": None}


@router.get("/feedback/summary")
def feedback_summary(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Per-agent satisfaction from this user's ratings (admins see everyone's in aggregate, never the notes)."""
    q = db.query(MessageFeedback.agent, MessageFeedback.rating, func.count(MessageFeedback.id))
    if not has(user, "users.view"):
        q = q.filter(MessageFeedback.user_id == user.id)
    by_agent: dict[str, dict[str, int]] = {}
    for agent, rating, n in q.group_by(MessageFeedback.agent, MessageFeedback.rating):
        row = by_agent.setdefault(agent or "orchestrator", {"helpful": 0, "not_helpful": 0})
        row["helpful" if rating > 0 else "not_helpful"] += n
    helpful = sum(r["helpful"] for r in by_agent.values())
    total = helpful + sum(r["not_helpful"] for r in by_agent.values())
    return {"scope": "all users" if has(user, "users.view") else "you", "total": total, "helpful": helpful,
            "satisfaction": round(helpful / total, 3) if total else None,
            "agents": [{"agent": a, **r} for a, r in sorted(by_agent.items(), key=lambda kv: -sum(kv[1].values()))]}


@router.delete("/conversations/{conversation_id}")
def delete_conversation(conversation_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    conv = _owned(db, Conversation, conversation_id, user, "Conversation")
    db.delete(conv)
    db.commit()
    record(db, "conversation.deleted", f"id={conversation_id}", actor=user.email, user_id=user.id)
    return {"deleted": conversation_id}


@router.post("/runs/{run_id}/cancel")
def cancel_run(run_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Stop a chat run in progress (the partial answer is kept). 409 when it has already finished."""
    run = _owned(db, Run, run_id, user, "Run")
    if not chat_cancel(run.id, user.id):
        raise HTTPException(409, f"This run is not in progress (status: {run.status}).")
    return {"run_id": run.id, "cancelling": True}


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
        if req.status == "done" and task.status != "done":
            task.done_at = now_utc()  # counted as finished work on the dashboards
        elif req.status != "done":
            task.done_at = None
        task.status = req.status
    if req.title:
        task.title = req.title
    if req.notes is not None:
        task.notes = req.notes
    if req.due is not None:
        task.due = req.due
    if req.priority:
        task.priority = req.priority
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


class KnowledgeAsk(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    web: bool = False
    thinking: bool = False
    deep: bool = False
    language: str | None = Field(default=None, pattern="^(en|hi)$")


@router.post("/knowledge/ask")
async def ask_knowledge(req: KnowledgeAsk, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Answer from the user's own documents (optionally + web), with sources, passages and citations."""
    if not chat_limiter.allow(f"user:{user.id}"):
        raise HTTPException(429, "Rate limit exceeded. Try again in a minute.")
    result = await knowledge_ask.ask(db, user.id, req.question.strip(), web=req.web, thinking=req.thinking,
                                     deep=req.deep, language=req.language)
    record(db, "knowledge.asked", f"chunks={len(result['chunks'])}; web={req.web}; deep={req.deep}",
           actor=user.email, user_id=user.id)
    return result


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
