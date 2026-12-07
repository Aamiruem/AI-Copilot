"""AI Autopilot API: projects, the autonomous pipeline, the code workspace, checkpoints and the model router.

Every project belongs to one user; every route checks ownership. Running commands (terminal, tests, installs)
needs `autopilot.exec` and AUTOPILOT_EXEC=true, because they execute on this server; everyone else gets static
checks. The preview is served from a signed, expiring URL with a sandbox CSP (the iframe cannot send auth headers).
"""
from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import io
import mimetypes
import shutil
import time
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, File, HTTPException, Query, Response, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..autopilot import engine, router as model_router, runner, templates, workspace
from ..autopilot.catalog import (
    AGENTS,
    DEFAULT_SETTINGS,
    DESIGN_STYLES,
    PIPELINE,
    RUNNING,
    STACKS,
    STYLE_PALETTES,
    TASKS,
)
from ..config import settings
from ..db import get_db
from ..llm import LLMError, health_check
from ..models import (
    AutopilotCheckpoint,
    AutopilotEvent,
    AutopilotProject,
    AutopilotRun,
    User,
    dumps,
    iso,
    loads,
    new_id,
)
from ..security.auth import current_user
from ..security.rbac import has, require
from ..services import audit, chat_models

router = APIRouter(prefix="/api/autopilot", tags=["autopilot"])
PREVIEW_TTL = 3600


# ----------------------------------------------------------------- helpers
def can_exec(user: User) -> bool:
    return settings.autopilot_exec and has(user, "autopilot.exec")


def _own(db: Session, user: User, project_id: str) -> AutopilotProject:
    p = db.get(AutopilotProject, project_id)
    if p is None or p.user_id != user.id:
        raise HTTPException(404, "Project not found")
    return p


def _base(p: AutopilotProject):
    return workspace.root(p.user_id, p.folder)


def _fail(exc: Exception, code: int = 400) -> HTTPException:
    return HTTPException(code, str(exc))


def project_dict(p: AutopilotProject, *, full: bool = False) -> dict:
    plan = loads(p.plan, {}) or {}
    tasks = plan.get("tasks", [])
    d = {"id": p.id, "name": p.name, "description": p.description, "category": p.category, "stack": p.stack,
         "stack_label": STACKS.get(p.stack, {}).get("label", ""), "status": p.status, "phase": p.phase,
         "progress": p.progress, "current_agent": p.current_agent, "current_task": p.current_task,
         "verified": p.verified, "archived": p.archived, "running": engine.is_running(p.id),
         "tasks_total": len(tasks), "tasks_done": sum(1 for t in tasks if t.get("status") == "done"),
         "tokens": p.tokens_in + p.tokens_out, "cost": p.cost, "folder": f"projects/{p.folder}",
         "preview": bool(STACKS.get(p.stack, {}).get("preview")),
         "created_at": iso(p.created_at), "updated_at": iso(p.updated_at)}
    if full:
        d.update({"requirement": p.requirement, "plan": plan, "questions": loads(p.questions, []),
                  "settings": engine.project_settings(p), "tokens_in": p.tokens_in, "tokens_out": p.tokens_out})
    return d


def run_dict(r: AutopilotRun, *, log: bool = False) -> dict:
    d = {"id": r.id, "kind": r.kind, "status": r.status, "title": r.title, "result": loads(r.result, {}),
         "started_at": iso(r.started_at), "finished_at": iso(r.finished_at)}
    if log:
        d["log"] = r.log
    return d


def event_dict(e: AutopilotEvent) -> dict:
    return {"id": e.id, "agent": e.agent, "kind": e.kind, "message": e.message, "at": iso(e.at)}


def checkpoint_dict(c: AutopilotCheckpoint) -> dict:
    return {"id": c.id, "label": c.label, "file_count": c.file_count, "size": c.size, "created_at": iso(c.created_at)}


def _unique_folder(user_id: str, name: str) -> str:
    base = templates.slugify(name)
    folder = base
    while (workspace.user_root(user_id) / "projects" / folder).exists():
        folder = f"{base}-{new_id()[:6]}"
    return folder


# ----------------------------------------------------------------- overview
@router.get("/overview")
async def overview(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.query(AutopilotProject).filter(AutopilotProject.user_id == user.id).all()
    live = [p for p in rows if p.status in RUNNING and not p.archived]
    failed_runs = (db.query(AutopilotRun).filter(AutopilotRun.user_id == user.id, AutopilotRun.status == "failed",
                                                 AutopilotRun.kind.in_(("autopilot", "test"))).count())
    listing = await chat_models.listing()
    pick = await model_router.choose(db, user.id, "coding")
    recent = (db.query(AutopilotEvent).join(AutopilotProject, AutopilotProject.id == AutopilotEvent.project_id)
              .filter(AutopilotProject.user_id == user.id).order_by(AutopilotEvent.at.desc()).limit(12).all())
    names = {p.id: p.name for p in rows}
    working = {p.current_agent for p in live if p.current_agent}
    return {
        "counts": {"total": len([p for p in rows if not p.archived]), "active": len(live),
                   "completed": sum(1 for p in rows if p.status == "completed" and not p.archived),
                   "failed_builds": failed_runs, "needs_input": sum(1 for p in rows if p.status == "needs_input"),
                   "archived": sum(1 for p in rows if p.archived), "agents_working": len(working)},
        "activity": [project_dict(p) for p in sorted(live, key=lambda p: p.updated_at, reverse=True)],
        "recent_events": [{**event_dict(e), "project": names.get(e.project_id, "")}
                          for e in recent],
        "agents": [{**a, "working": a["name"] in working} for a in AGENTS],
        "model": {"available": pick["available"], "provider": listing.get("provider"), "default": listing.get("default"),
                  "coding_model": pick["model"], "note": listing.get("note", "")},
        "can_exec": can_exec(user), "exec_enabled": settings.autopilot_exec,
        "stacks": [{"id": k, **v} for k, v in STACKS.items()], "design_styles": DESIGN_STYLES,
        "style_palettes": STYLE_PALETTES, "pipeline": PIPELINE,
    }


# ----------------------------------------------------------------- projects
class ProjectIn(BaseModel):
    requirement: str = Field(min_length=3, max_length=20_000)
    name: str = Field(default="", max_length=200)
    start: bool = True
    stack: str = ""
    settings: dict = Field(default_factory=dict)


class ProjectPatch(BaseModel):
    name: str | None = Field(default=None, max_length=200)
    description: str | None = Field(default=None, max_length=4000)
    requirement: str | None = Field(default=None, max_length=20_000)
    stack: str | None = None
    settings: dict | None = None


def _clean_settings(raw: dict, allowed_models: set[str]) -> dict:
    out = {}
    for k, v in raw.items():
        if k not in DEFAULT_SETTINGS:
            continue
        if k == "max_fix_rounds":
            out[k] = max(0, min(5, int(v)))
        elif k == "model":
            if v and v not in allowed_models:
                raise HTTPException(400, f"Model '{v}' is not offered by this server.")
            out[k] = str(v or "")
        elif k == "design_style":
            if v and v not in DESIGN_STYLES:
                raise HTTPException(400, f"Unknown design style '{v}'.")
            out[k] = str(v or "")
        else:
            out[k] = bool(v)
    return out


@router.get("/projects")
def list_projects(archived: bool = False, q: str = "", user: User = Depends(current_user), db: Session = Depends(get_db)):
    query = db.query(AutopilotProject).filter(AutopilotProject.user_id == user.id, AutopilotProject.archived == archived)
    if q.strip():
        like = f"%{q.strip()}%"
        query = query.filter(AutopilotProject.name.ilike(like) | AutopilotProject.description.ilike(like))
    return [project_dict(p) for p in query.order_by(AutopilotProject.updated_at.desc()).limit(500)]


@router.post("/projects", status_code=201)
async def create_project(req: ProjectIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    name = req.name.strip() or engine.nice_name(req.requirement)
    st = _clean_settings(req.settings, await chat_models.allowed())
    p = AutopilotProject(user_id=user.id, name=name, requirement=req.requirement.strip(),
                         folder=_unique_folder(user.id, name), settings=dumps(st), status="draft")
    plan = {"auto_name": not req.name.strip()}
    if req.stack:
        if req.stack not in STACKS:
            raise HTTPException(400, "Unknown stack")
        p.stack = req.stack
        plan["stack_locked"] = True
    p.plan = dumps(plan)
    db.add(p)
    db.commit()
    _base(p)
    audit.record(db, "autopilot.project_created", name, actor=user.email, user_id=user.id)
    if req.start:
        p.status = "queued"
        db.commit()
        engine.start(p.id, can_exec(user))
    return project_dict(p, full=True)


@router.get("/projects/{project_id}")
def get_project(project_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = _own(db, user, project_id)
    runs = (db.query(AutopilotRun).filter(AutopilotRun.project_id == p.id).order_by(AutopilotRun.started_at.desc())
            .limit(30).all())
    cps = (db.query(AutopilotCheckpoint).filter(AutopilotCheckpoint.project_id == p.id)
           .order_by(AutopilotCheckpoint.created_at.desc()).all())
    return {**project_dict(p, full=True), "runs": [run_dict(r) for r in runs],
            "checkpoints": [checkpoint_dict(c) for c in cps], "can_exec": can_exec(user), "pipeline": PIPELINE,
            "stacks": [{"id": k, "label": v["label"]} for k, v in STACKS.items()]}


@router.get("/projects/{project_id}/events")
def project_events(project_id: str, after: str = "", limit: int = Query(default=300, le=1000),
                   user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = _own(db, user, project_id)
    q = db.query(AutopilotEvent).filter(AutopilotEvent.project_id == p.id)
    if after:
        try:
            q = q.filter(AutopilotEvent.at > datetime.fromisoformat(after.replace("Z", "+00:00")))
        except ValueError as exc:
            raise HTTPException(400, "Bad 'after' timestamp") from exc
    rows = q.order_by(AutopilotEvent.at.desc()).limit(limit).all()
    return [event_dict(e) for e in reversed(rows)]


@router.patch("/projects/{project_id}")
async def update_project(project_id: str, req: ProjectPatch, user: User = Depends(current_user),
                         db: Session = Depends(get_db)):
    p = _own(db, user, project_id)
    if req.name is not None and req.name.strip():
        p.name = req.name.strip()
    if req.description is not None:
        p.description = req.description
    if req.requirement is not None and req.requirement.strip():
        p.requirement = req.requirement.strip()
    if req.stack is not None:
        if req.stack and req.stack not in STACKS:
            raise HTTPException(400, "Unknown stack")
        if engine.is_running(p.id):
            raise HTTPException(409, "Stop the Autopilot before changing the stack.")
        p.stack = req.stack
        plan = loads(p.plan, {}) or {}
        plan["stack_locked"] = bool(req.stack)
        p.plan = dumps(plan)
    if req.settings is not None:
        st = engine.project_settings(p)
        st.update(_clean_settings(req.settings, await chat_models.allowed()))
        p.settings = dumps(st)
    p.updated_at = datetime.now(UTC)
    db.commit()
    return project_dict(p, full=True)


class StartIn(BaseModel):
    from_phase: str = ""
    restart: bool = False


@router.post("/projects/{project_id}/start")
async def start_project(project_id: str, req: StartIn | None = None, user: User = Depends(current_user),
                  db: Session = Depends(get_db)):
    p = _own(db, user, project_id)
    req = req or StartIn()
    if p.archived:
        raise HTTPException(409, "Restore the project from the archive first.")
    if engine.is_running(p.id):
        raise HTTPException(409, "The Autopilot is already working on this project.")
    from_phase = req.from_phase or None
    if req.restart:
        p.plan, p.questions, p.progress, p.phase, p.verified = dumps({}), "[]", 0, "", ""
        from_phase = "analyze"
    if from_phase and from_phase not in engine.PHASES:
        raise HTTPException(400, "Unknown phase")
    p.status = "queued"
    db.commit()
    engine.start(p.id, can_exec(user), from_phase)
    return project_dict(p, full=True)


@router.post("/projects/{project_id}/stop")
async def stop_project(project_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = _own(db, user, project_id)
    if not engine.stop(p.id):
        if p.status in RUNNING:
            p.status = "stopped"
            db.commit()
        return project_dict(p)
    for _ in range(40):  # let the run record its stop
        await asyncio.sleep(0.05)
        if not engine.is_running(p.id):
            break
    db.refresh(p)
    return project_dict(p)


class AnswersIn(BaseModel):
    answers: dict[str, str] = Field(default_factory=dict)
    skip: bool = False


@router.post("/projects/{project_id}/answers")
async def answer_questions(project_id: str, req: AnswersIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = _own(db, user, project_id)
    questions = loads(p.questions, [])
    for q in questions:
        if q["id"] in req.answers:
            q["answer"] = str(req.answers[q["id"]])[:2000]
    p.questions = dumps(questions)
    if req.skip:
        plan = loads(p.plan, {}) or {}
        plan["questions_skipped"] = True
        p.plan = dumps(plan)
    db.commit()
    if p.status == "needs_input" and not engine.is_running(p.id):
        p.status = "queued"
        db.commit()
        engine.start(p.id, can_exec(user))
    return project_dict(p, full=True)


@router.post("/projects/{project_id}/duplicate", status_code=201)
def duplicate_project(project_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    src = _own(db, user, project_id)
    name = f"{src.name} (copy)"[:200]
    p = AutopilotProject(user_id=user.id, name=name, description=src.description, requirement=src.requirement,
                         category=src.category, stack=src.stack, folder=_unique_folder(user.id, name),
                         status="completed" if src.status == "completed" else "draft", phase=src.phase,
                         progress=src.progress, verified=src.verified, questions=src.questions, plan=src.plan,
                         settings=src.settings)
    db.add(p)
    db.commit()
    data, _ = workspace.zip_bytes(_base(src))
    workspace.unzip_into(_base(p), data)
    return project_dict(p)


class ArchiveIn(BaseModel):
    archived: bool = True


@router.post("/projects/{project_id}/archive")
def archive_project(project_id: str, req: ArchiveIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = _own(db, user, project_id)
    if req.archived and engine.is_running(p.id):
        raise HTTPException(409, "Stop the Autopilot first.")
    p.archived = req.archived
    db.commit()
    return project_dict(p)


@router.delete("/projects/{project_id}", status_code=204)
def delete_project(project_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = _own(db, user, project_id)
    engine.stop(p.id)
    shutil.rmtree(_base(p), ignore_errors=True)
    workspace.drop_checkpoints(p.id)
    audit.record(db, "autopilot.project_deleted", p.name, actor=user.email, user_id=user.id)
    db.delete(p)
    db.commit()
    return Response(status_code=204)


@router.get("/projects/{project_id}/export")
def export_project(project_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = _own(db, user, project_id)
    data, _ = workspace.zip_bytes(_base(p))
    return Response(content=data, media_type="application/zip",
                    headers={"Content-Disposition": f'attachment; filename="{templates.slugify(p.name)}.zip"'})


@router.post("/projects/import", status_code=201)
async def import_project(file: UploadFile = File(...), user: User = Depends(current_user), db: Session = Depends(get_db)):
    data = await file.read(workspace.MAX_IMPORT_BYTES + 1)
    if len(data) > workspace.MAX_IMPORT_BYTES:
        raise HTTPException(413, "The archive is larger than 50 MB.")
    name = (file.filename or "Imported project").rsplit(".", 1)[0][:120] or "Imported project"
    p = AutopilotProject(user_id=user.id, name=name, requirement=f"Imported from {file.filename}",
                         folder=_unique_folder(user.id, name), status="draft")
    db.add(p)
    db.commit()
    try:
        n = workspace.unzip_into(_base(p), data)
    except workspace.WorkspaceError as exc:
        shutil.rmtree(_base(p), ignore_errors=True)
        db.delete(p)
        db.commit()
        raise _fail(exc) from exc
    files = {f["path"] for f in workspace.tree(_base(p))}
    p.stack = ("react-vite" if "vite.config.js" in files or "vite.config.ts" in files else
               "node-express" if "package.json" in files else
               "python-fastapi" if any(f.endswith("main.py") for f in files) and "requirements.txt" in files else
               "python-cli" if any(f.endswith(".py") for f in files) else "static-web")
    readme = next((f for f in files if f.lower() == "readme.md"), None)
    if readme:
        p.description = workspace.read(_base(p), readme)["content"][:1000]
    p.plan = dumps({"stack": p.stack, "stack_label": STACKS[p.stack]["label"], "stack_locked": True,
                    "analysis": {"name": name, "summary": p.description[:600], "category": "other", "features": []},
                    "files": [{"path": f, "purpose": "Imported", "agent": engine.agent_for(f)} for f in sorted(files)][:200],
                    "tasks": [], "test_command": STACKS[p.stack]["test"], "run_command": STACKS[p.stack]["run"]})
    p.phase = "verify"
    db.add(AutopilotEvent(project_id=p.id, agent="Project Manager", kind="file",
                          message=f"Imported {n} files from {file.filename}; detected {STACKS[p.stack]['label']}."))
    db.commit()
    engine.make_checkpoint(db, p, "Imported")
    return project_dict(p)


@router.post("/requirements/extract")
async def extract_requirements(file: UploadFile = File(...), user: User = Depends(current_user)):
    """Text from an uploaded requirements document (.txt, .md, .pdf) to prefill the Autopilot box."""
    data = await file.read(10 * 1024 * 1024 + 1)
    if len(data) > 10 * 1024 * 1024:
        raise HTTPException(413, "The document is larger than 10 MB.")
    name = (file.filename or "").lower()
    if name.endswith(".pdf"):
        from pypdf import PdfReader

        try:
            reader = PdfReader(io.BytesIO(data))
            text = "\n".join((page.extract_text() or "") for page in reader.pages[:40])
        except Exception as exc:  # noqa: BLE001 - any unreadable PDF
            raise HTTPException(400, f"Could not read that PDF: {exc}") from exc
    elif name.endswith((".txt", ".md", ".markdown", ".rst")):
        text = data.decode("utf-8", errors="replace")
    else:
        raise HTTPException(400, "Upload a .txt, .md or .pdf file.")
    text = text.strip()
    if not text:
        raise HTTPException(400, "No text found in that document (scanned PDFs need OCR first).")
    return {"text": text[:20_000], "truncated": len(text) > 20_000}


# ----------------------------------------------------------------- code workspace
@router.get("/projects/{project_id}/files")
def files(project_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return workspace.tree(_base(_own(db, user, project_id)))


@router.get("/projects/{project_id}/file")
def read_file(project_id: str, path: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        return workspace.read(_base(_own(db, user, project_id)), path)
    except workspace.WorkspaceError as exc:
        raise _fail(exc, 404) from exc


class FileIn(BaseModel):
    path: str = Field(min_length=1, max_length=300)
    content: str = Field(default="", max_length=1_000_000)


@router.put("/projects/{project_id}/file")
def write_file(project_id: str, req: FileIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = _own(db, user, project_id)
    try:
        workspace.write(_base(p), req.path, req.content)
    except workspace.WorkspaceError as exc:
        raise _fail(exc) from exc
    p.updated_at = datetime.now(UTC)
    db.commit()
    return {"ok": True, "path": req.path}


@router.delete("/projects/{project_id}/file")
def delete_file(project_id: str, path: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        workspace.delete(_base(_own(db, user, project_id)), path)
    except workspace.WorkspaceError as exc:
        raise _fail(exc, 404) from exc
    return {"ok": True}


class CommandIn(BaseModel):
    command: str = Field(min_length=1, max_length=2000)


@router.post("/projects/{project_id}/exec")
async def exec_command(project_id: str, req: CommandIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = _own(db, user, project_id)
    if not settings.autopilot_exec:
        raise HTTPException(403, "Running commands is switched off on this server (AUTOPILOT_EXEC=false).")
    if not has(user, "autopilot.exec"):
        raise HTTPException(403, "Your role cannot run commands on this server (autopilot.exec). Ask an admin.")
    try:
        runner.build_argv(req.command)
    except runner.CommandError as exc:
        raise _fail(exc) from exc
    run = AutopilotRun(project_id=p.id, user_id=user.id, kind="command", status="running", title=req.command[:300])
    db.add(run)
    db.commit()
    timeout = 900 if req.command.split()[0] in ("npm", "pip") else 300
    res = await asyncio.to_thread(runner.run, _base(p), req.command, timeout)
    run.status = "succeeded" if res["ok"] else "failed"
    run.log = res["output"]
    run.result = dumps({k: res[k] for k in ("exit_code", "duration_ms", "timed_out")})
    run.finished_at = datetime.now(UTC)
    db.commit()
    audit.record(db, "autopilot.command", f"{p.name}: {req.command[:200]} -> {res['exit_code']}", actor=user.email,
                 user_id=user.id)
    return {**res, "run_id": run.id}


@router.post("/projects/{project_id}/test")
async def test_project(project_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = _own(db, user, project_id)
    if engine.is_running(p.id):
        raise HTTPException(409, "The Autopilot is working on this project; it runs the tests itself.")
    if not p.stack:
        raise HTTPException(409, "The project has no stack yet: run the Autopilot first.")
    run = AutopilotRun(project_id=p.id, user_id=user.id, kind="test", status="running", title="Run checks and tests")
    db.add(run)
    db.commit()
    res = await asyncio.to_thread(engine.verify_sync, _base(p), p.stack, can_exec(user), engine.project_settings(p))
    plan = loads(p.plan, {}) or {}
    plan["verification"] = res
    p.plan = dumps(plan)
    p.verified = res["summary"][:300]
    if p.status in ("completed", "failed", "draft", "stopped"):
        p.status = "completed" if res["ok"] else "failed"
    run.status = "succeeded" if res["ok"] else "failed"
    run.log = "\n\n".join(f"$ {s['command']}\n{s['output']}" for s in res["steps"]) + (
        "\n\n" + "\n".join(res["errors"]) if res["errors"] else "")
    run.result = dumps({"summary": res["summary"], "level": res["level"]})
    run.finished_at = datetime.now(UTC)
    db.add(AutopilotEvent(project_id=p.id, agent="Testing Agent", kind="success" if res["ok"] else "error",
                          message=f"Manual test run: {res['summary']}"))
    db.commit()
    return {**res, "run_id": run.id}


class ChatIn(BaseModel):
    message: str = Field(min_length=2, max_length=4000)


@router.post("/projects/{project_id}/ai-edit")
async def ai_edit(project_id: str, req: ChatIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = _own(db, user, project_id)
    if engine.is_running(p.id):
        raise HTTPException(409, "Wait for the Autopilot to finish (or stop it) before editing with AI.")
    try:
        return await engine.ai_edit(db, p, req.message)
    except LLMError as exc:
        raise HTTPException(409, str(exc)) from exc


@router.get("/projects/{project_id}/runs/{run_id}")
def get_run(project_id: str, run_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = _own(db, user, project_id)
    r = db.get(AutopilotRun, run_id)
    if r is None or r.project_id != p.id:
        raise HTTPException(404, "Run not found")
    return run_dict(r, log=True)


# ----------------------------------------------------------------- checkpoints (versions)
class CheckpointIn(BaseModel):
    label: str = Field(default="", max_length=200)


@router.post("/projects/{project_id}/checkpoints", status_code=201)
def create_checkpoint(project_id: str, req: CheckpointIn, user: User = Depends(current_user),
                      db: Session = Depends(get_db)):
    p = _own(db, user, project_id)
    cp = engine.make_checkpoint(db, p, req.label.strip() or f"Checkpoint {datetime.now(UTC):%Y-%m-%d %H:%M} UTC")
    return checkpoint_dict(cp)


@router.post("/projects/{project_id}/checkpoints/{checkpoint_id}/restore")
def restore_checkpoint(project_id: str, checkpoint_id: str, user: User = Depends(current_user),
                       db: Session = Depends(get_db)):
    p = _own(db, user, project_id)
    cp = db.get(AutopilotCheckpoint, checkpoint_id)
    if cp is None or cp.project_id != p.id:
        raise HTTPException(404, "Checkpoint not found")
    if engine.is_running(p.id):
        raise HTTPException(409, "Stop the Autopilot first.")
    engine.make_checkpoint(db, p, f"Before restoring '{cp.label}'")
    try:
        n = workspace.restore(_base(p), p.id, cp.id)
    except workspace.WorkspaceError as exc:
        raise _fail(exc, 410) from exc
    db.add(AutopilotEvent(project_id=p.id, agent="Project Manager", kind="file",
                          message=f"Restored checkpoint '{cp.label}' ({n} files)."))
    db.commit()
    return {"ok": True, "files": n}


@router.delete("/projects/{project_id}/checkpoints/{checkpoint_id}", status_code=204)
def delete_checkpoint(project_id: str, checkpoint_id: str, user: User = Depends(current_user),
                      db: Session = Depends(get_db)):
    p = _own(db, user, project_id)
    cp = db.get(AutopilotCheckpoint, checkpoint_id)
    if cp is None or cp.project_id != p.id:
        raise HTTPException(404, "Checkpoint not found")
    workspace.checkpoint_path(p.id, cp.id).unlink(missing_ok=True)
    db.delete(cp)
    db.commit()
    return Response(status_code=204)


# ----------------------------------------------------------------- live preview
def _sign(project_id: str, exp: int) -> str:
    mac = hmac.new(settings.jwt_secret.encode(), f"ap-preview:{project_id}:{exp}".encode(), hashlib.sha256).digest()
    return f"{exp}.{base64.urlsafe_b64encode(mac[:18]).decode().rstrip('=')}"


def _check(project_id: str, token: str) -> bool:
    try:
        exp = int(token.split(".", 1)[0])
    except ValueError:
        return False
    return exp >= time.time() and hmac.compare_digest(_sign(project_id, exp), token)


@router.get("/projects/{project_id}/preview-url")
def preview_url(project_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = _own(db, user, project_id)
    base = _base(p)
    root = "dist/" if (base / "dist" / "index.html").is_file() else ""
    entry = f"{root}index.html"
    if not (base / entry).is_file():
        raise HTTPException(404, "No index.html to preview yet" + (" (build the React app first: npm run build)."
                                                                    if p.stack == "react-vite" else "."))
    token = _sign(p.id, int(time.time()) + PREVIEW_TTL)
    return {"path": f"/api/autopilot/preview/{p.id}/{token}/{entry}", "expires_in": PREVIEW_TTL,
            "built": bool(root)}


def _frame_origins() -> list[str]:
    return [o for o in settings.cors_origin_list if o.startswith(("http://", "https://")) and "*" not in o]


@router.get("/preview/{project_id}/{token}/{path:path}", include_in_schema=False)
def preview(project_id: str, token: str, path: str, db: Session = Depends(get_db)):
    if not _check(project_id, token):
        raise HTTPException(403, "This preview link has expired. Reopen the preview.")
    p = db.get(AutopilotProject, project_id)
    if p is None:
        raise HTTPException(404, "Not found")
    base = _base(p)
    try:
        target = workspace.resolve(base, path or "index.html")
    except workspace.WorkspaceError as exc:
        raise HTTPException(404, "Not found") from exc
    if target.is_dir():
        target = target / "index.html"
    if not target.is_file():
        raise HTTPException(404, "Not found")
    media = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
    if target.suffix in (".js", ".mjs", ".jsx"):
        media = "text/javascript"
    return FileResponse(target, media_type=media, headers={
        # opaque origin: the page can run its own scripts but cannot reach this API's origin or the user's session
        # framable only by this app's own web origins (the CORS list), never by other sites
        "Content-Security-Policy": "sandbox allow-scripts allow-forms allow-modals allow-popups; frame-ancestors "
                                   + " ".join(["'self'", *_frame_origins()]),
        "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer"})


# ----------------------------------------------------------------- model router
@router.get("/router")
async def get_router(days: int = Query(default=30, ge=1, le=90), user: User = Depends(current_user),
                     db: Session = Depends(get_db)):
    listing = await chat_models.listing()
    routes = model_router.routes_for(db, user.id)
    tasks = []
    for task, meta in TASKS.items():
        pick = await model_router.choose(db, user.id, task)
        tasks.append({"task": task, "label": meta["label"], "prefers": meta["kinds"], "route": routes.get(task, ""),
                      "model": pick["model"], "reason": pick["reason"]})
    data = model_router.analytics(db, user.id, days)
    return {"provider": listing.get("provider"), "default": listing.get("default"), "note": listing.get("note", ""),
            "models": listing.get("models", []), "tasks": tasks, "stats": data["per_model"], "analytics": data,
            "insights": model_router.insights(listing, routes, data),
            "fallback": settings.llm_fallback_model or "", "fallback_provider": settings.llm_fallback_provider or "",
            "embeddings": settings.embedding_model or "", "can_check": has(user, "models.manage")}


class RoutesIn(BaseModel):
    routes: dict[str, str] = Field(default_factory=dict)


@router.put("/router")
async def put_router(req: RoutesIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        model_router.save_routes(db, user.id, req.routes, await chat_models.allowed())
    except ValueError as exc:
        raise _fail(exc) from exc
    return await get_router(30, user, db)


@router.post("/router/check")
async def check_router(user: User = Depends(require("models.manage"))):
    """A real round-trip to the configured model (and embeddings): latency and whether it answers."""
    return await health_check()
