"""Local Semantic RAG & Knowledge Base API."""

from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from config import settings
from llm_router import generate_hybrid_text
from rag_engine import rag_engine

router = APIRouter(prefix="/api/rag", tags=["rag"])


class IndexNoteRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=120)
    content: str = Field(..., min_length=10)
    category: str = "Documents & Notes"


class IndexDirectoryRequest(BaseModel):
    directory: str | None = None
    max_files: int = Field(default=60, ge=1, le=200)


class RagQueryRequest(BaseModel):
    question: str = Field(..., min_length=1)
    top_k: int = Field(default=4, ge=1, le=10)


@router.get("/documents")
def list_rag_documents() -> dict:
    return {"documents": rag_engine.list_documents(), "stats": rag_engine.get_stats()}


@router.post("/documents")
def index_rag_note(body: IndexNoteRequest) -> dict:
    try:
        doc = rag_engine.index_text(
            title=body.title,
            text=body.content,
            source_path=f"note://{body.title}",
            category=body.category,
        )
        return {"document": doc, "stats": rag_engine.get_stats()}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/index-directory")
def index_rag_directory(body: IndexDirectoryRequest) -> dict:
    target = Path(body.directory).resolve() if body.directory else settings.workspace_dir.resolve()
    try:
        res = rag_engine.index_directory(target, max_files=body.max_files)
        return {**res, "stats": rag_engine.get_stats()}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc


@router.delete("/documents/{doc_id}")
def delete_rag_document(doc_id: str) -> dict:
    if not rag_engine.delete_document(doc_id):
        raise HTTPException(status_code=404, detail="Document not found.")
    return {"deleted": True, "id": doc_id, "stats": rag_engine.get_stats()}


@router.post("/query")
def query_rag(body: RagQueryRequest) -> dict:
    retrieval = rag_engine.query(body.question, top_k=body.top_k)
    context_text = "\n\n".join(
        f"[{r['title']} (score {r['score']})]: {r['snippet']}" for r in retrieval["results"]
    )
    if retrieval["results"]:
        llm_res = generate_hybrid_text(
            prompt=f"Question: {body.question}\n\nRetrieved Context:\n{context_text}\n\nProvide a concise, grounded answer citing the document titles.",
            system_prompt="You are Skydive RAG Copilot. Only rely on provided context.",
            offline_fallback=retrieval["answer"],
        )
        retrieval["answer"] = llm_res["text"]
        retrieval["engine"] = llm_res["engine"]
    else:
        retrieval["engine"] = "skydive-ml-offline"
    return retrieval
