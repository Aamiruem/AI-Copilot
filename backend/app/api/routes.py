"""REST API."""
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from ..agents import AGENTS
from ..config import settings
from ..db import get_db
from ..llm import get_provider
from ..memory.knowledge import search as knowledge_search
from ..models import Approval, AuditEvent, Conversation, EmailDraft, KnowledgeDoc, Run, RunEvent, Task, iso, loads
from ..schemas import (ApprovalDecision, ChatRequest, ChatResponse, KnowledgeCreate, TaskCreate, TaskUpdate)
from ..security.auth import require_api_key
from ..security.rate_limit import limit_chat
from ..services import approvals as approval_service
from ..services import metrics
from ..services.audit import as_dict as audit_dict
from ..services.audit import record
from ..services.chat_service import execute_chat
from ..tools import REGISTRY
from ..tools.files import rel
from ..tools.productivity import task_dict

router = APIRouter(prefix="/api", dependencies=[Depends(require_api_key)])


# ----------------------------------------------------------------- system
@router.get("/system")
def system_info():
    provider = get_provider()
    return {
        "name": settings.app_name, "version": settings.app_version, "environment": settings.environment,
        "provider": provider.name, "model": provider.model, "model_available": provider.available,
        "auto_approve_tools": sorted(settings.auto_approve_set), "search_provider": settings.search_provider,
        "smtp_configured": bool(settings.smtp_host and settings.smtp_from),
        "max_plan_steps": settings.max_plan_steps, "max_tool_iterations": settings.max_tool_iterations,
    }


@router.get("/agents")
def list_agents():
    return [a.public() for a in AGENTS.values()]


@router.get("/tools")
def list_tools():
    return [t.public() for t in REGISTRY.values()]


@router.get("/metrics")
def get_metrics(db: Session = Depends(get_db)):
    return metrics.collect(db)


# ------------------------------------------------------------------- chat
@router.post("/chat", response_model=ChatResponse, dependencies=[Depends(limit_chat)])
async def chat(req: ChatRequest, db: Session = Depends(get_db)):
    if req.agent != "auto" and req.agent not in AGENTS:
        raise HTTPException(400, f"Unknown agent '{req.agent}'.")
    return await execute_chat(db, req)


@router.get("/conversations")
def conversations(db: Session = Depends(get_db)):
    rows = db.query(Conversation).order_by(Conversation.updated_at.desc()).limit(100).all()
    return [{"id": c.id, "title": c.title, "created_at": iso(c.created_at), "updated_at": iso(c.updated_at)}
            for c in rows]


@router.get("/conversations/{conversation_id}")
def conversation_detail(conversation_id: str, db: Session = Depends(get_db)):
    conv = db.get(Conversation, conversation_id)
    if not conv:
        raise HTTPException(404, "Conversation not found")
    return {"id": conv.id, "title": conv.title,
            "messages": [{"id": m.id, "role": m.role, "content": m.content, "agent": m.agent, "run_id": m.run_id,
                          "created_at": iso(m.created_at)} for m in conv.messages]}


@router.delete("/conversations/{conversation_id}")
def delete_conversation(conversation_id: str, db: Session = Depends(get_db)):
    conv = db.get(Conversation, conversation_id)
    if not conv:
        raise HTTPException(404, "Conversation not found")
    db.delete(conv)
    db.commit()
    record(db, "conversation.deleted", f"id={conversation_id}", actor="user")
    return {"deleted": conversation_id}


@router.get("/runs/{run_id}")
def run_detail(run_id: str, db: Session = Depends(get_db)):
    run = db.get(Run, run_id)
    if not run:
        raise HTTPException(404, "Run not found")
    events = db.query(RunEvent).filter(RunEvent.run_id == run_id).order_by(RunEvent.id).all()
    return {"id": run.id, "status": run.status, "request": run.request, "plan": loads(run.plan, []),
            "agents": [a for a in run.agents.split(",") if a], "tool_calls": run.tool_calls,
            "duration_ms": run.duration_ms, "created_at": iso(run.created_at),
            "events": [{"type": e.type, "data": loads(e.data, {}), "ts": iso(e.created_at)} for e in events]}


# -------------------------------------------------------------- approvals
@router.get("/approvals")
def list_approvals(status: str | None = Query(default=None, pattern="^(pending|approved|rejected|executed|failed)$"),
                   db: Session = Depends(get_db)):
    q = db.query(Approval)
    if status:
        q = q.filter(Approval.status == status)
    return [approval_service.as_dict(a) for a in q.order_by(Approval.created_at.desc()).limit(100)]


@router.post("/approvals/{approval_id}/decision")
async def decide_approval(approval_id: str, req: ApprovalDecision, db: Session = Depends(get_db)):
    item = db.get(Approval, approval_id)
    if not item:
        raise HTTPException(404, "Approval not found")
    if item.status != "pending":
        raise HTTPException(409, f"Approval already {item.status}")
    item = await approval_service.decide(db, item, req.approved, req.note)
    return approval_service.as_dict(item)


# ------------------------------------------------------------------ tasks
@router.get("/tasks")
def list_tasks(db: Session = Depends(get_db)):
    rows = db.query(Task).order_by(Task.status, Task.created_at.desc()).limit(200).all()
    return [task_dict(t) for t in rows]


@router.post("/tasks", status_code=201)
def create_task(req: TaskCreate, db: Session = Depends(get_db)):
    task = Task(title=req.title, notes=req.notes, due=req.due, priority=req.priority, created_by="user")
    db.add(task)
    db.commit()
    return task_dict(task)


@router.patch("/tasks/{task_id}")
def update_task(task_id: str, req: TaskUpdate, db: Session = Depends(get_db)):
    task = db.get(Task, task_id)
    if not task:
        raise HTTPException(404, "Task not found")
    if req.status:
        task.status = req.status
    if req.title:
        task.title = req.title
    db.commit()
    return task_dict(task)


@router.delete("/tasks/{task_id}")
def delete_task(task_id: str, db: Session = Depends(get_db)):
    task = db.get(Task, task_id)
    if not task:
        raise HTTPException(404, "Task not found")
    db.delete(task)
    db.commit()
    return {"deleted": task_id}


@router.get("/emails")
def list_emails(db: Session = Depends(get_db)):
    rows = db.query(EmailDraft).order_by(EmailDraft.created_at.desc()).limit(100).all()
    return [{"id": e.id, "to": e.to, "subject": e.subject, "body": e.body, "status": e.status,
             "created_at": iso(e.created_at)} for e in rows]


# -------------------------------------------------------------- knowledge
@router.get("/knowledge")
def list_knowledge(db: Session = Depends(get_db)):
    rows = db.query(KnowledgeDoc).order_by(KnowledgeDoc.created_at.desc()).limit(200).all()
    return [{"id": d.id, "title": d.title, "source": d.source, "chars": len(d.content),
             "preview": d.content[:200], "created_at": iso(d.created_at)} for d in rows]


@router.post("/knowledge", status_code=201)
def add_knowledge(req: KnowledgeCreate, db: Session = Depends(get_db)):
    doc = KnowledgeDoc(title=req.title, content=req.content, source=req.source)
    db.add(doc)
    db.commit()
    record(db, "knowledge.added", f"id={doc.id}; title={doc.title}", actor="user")
    return {"id": doc.id, "title": doc.title}


@router.delete("/knowledge/{doc_id}")
def delete_knowledge(doc_id: str, db: Session = Depends(get_db)):
    doc = db.get(KnowledgeDoc, doc_id)
    if not doc:
        raise HTTPException(404, "Document not found")
    db.delete(doc)
    db.commit()
    return {"deleted": doc_id}


@router.get("/knowledge/search")
def search_knowledge(q: str = Query(min_length=1, max_length=500), db: Session = Depends(get_db)):
    return [{"doc_id": h.doc_id, "title": h.title, "text": h.text, "score": h.score}
            for h in knowledge_search(db, q, 6)]


# -------------------------------------------------------------- workspace
@router.get("/workspace")
def workspace_files():
    root = settings.workspace_path
    files = [{"path": rel(p), "size": p.stat().st_size} for p in sorted(root.rglob("*"))
             if p.is_file() and ".runs" not in p.relative_to(root).parts]
    return {"root": "workspace", "files": files[:500]}


# ------------------------------------------------------------------ audit
@router.get("/audit")
def audit_events(limit: int = Query(default=150, ge=1, le=500), db: Session = Depends(get_db)):
    rows = db.query(AuditEvent).order_by(AuditEvent.created_at.desc()).limit(limit).all()
    return [audit_dict(e) for e in rows]
