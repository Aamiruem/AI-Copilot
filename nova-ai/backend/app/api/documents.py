"""Knowledge base: upload (multi-file), list, re-index, delete (file + embeddings)."""
import hashlib
import uuid
from pathlib import Path

from fastapi import APIRouter, BackgroundTasks, Depends, File, HTTPException, UploadFile
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, rate_limit
from app.core.config import get_settings
from app.database.session import get_db
from app.models import AuditLog, Document, User
from app.rag.extract import SUPPORTED
from app.schemas import DocumentOut
from app.vectorstore import get_vector_store
from app.workers.indexing import index_document

router = APIRouter(prefix="/documents", tags=["documents"])


async def _owned(db: AsyncSession, user: User, did: uuid.UUID) -> Document:
    doc = await db.get(Document, did)
    if doc is None or doc.user_id != user.id:
        raise HTTPException(404, "Document not found")
    return doc


@router.post("", response_model=list[DocumentOut], status_code=201, dependencies=[Depends(rate_limit)])
async def upload(background: BackgroundTasks, files: list[UploadFile] = File(...),
                 user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    s = get_settings()
    if len(files) > 20:
        raise HTTPException(400, "Upload at most 20 files at once")
    root = Path(s.upload_dir) / str(user.id)
    root.mkdir(parents=True, exist_ok=True)
    created = []
    for f in files:
        name = Path(f.filename or "file").name[:200]  # strips any path components
        ext = Path(name).suffix.lower()
        if ext not in SUPPORTED:
            raise HTTPException(415, f"{name}: unsupported type. Allowed: {', '.join(sorted(SUPPORTED))}")
        data = await f.read(s.max_upload_mb * 1024 * 1024 + 1)
        if len(data) > s.max_upload_mb * 1024 * 1024:
            raise HTTPException(413, f"{name}: larger than {s.max_upload_mb} MB")
        if not data:
            raise HTTPException(400, f"{name}: empty file")
        digest = hashlib.sha256(data).hexdigest()
        doc_id = uuid.uuid4()
        path = root / f"{doc_id}{ext}"
        path.write_bytes(data)
        doc = Document(id=doc_id, user_id=user.id, filename=name, content_type=f.content_type or "",
                       size_bytes=len(data), sha256=digest, storage_path=str(path))
        db.add(doc)
        created.append(doc)
    db.add(AuditLog(user_id=user.id, action="documents_upload", detail={"count": len(created)}))
    await db.commit()
    for doc in created:
        background.add_task(index_document, doc.id)
    return created


@router.get("", response_model=list[DocumentOut])
async def list_documents(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    return (await db.execute(select(Document).where(Document.user_id == user.id)
                             .order_by(Document.created_at.desc()))).scalars().all()


@router.get("/{did}", response_model=DocumentOut)
async def get_document(did: uuid.UUID, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    return await _owned(db, user, did)


@router.post("/{did}/reindex", response_model=DocumentOut)
async def reindex(did: uuid.UUID, background: BackgroundTasks, user: User = Depends(get_current_user),
                  db: AsyncSession = Depends(get_db)):
    doc = await _owned(db, user, did)
    doc.status = "queued"
    await db.commit()
    background.add_task(index_document, doc.id)
    return doc


@router.delete("/{did}", status_code=204)
async def delete_document(did: uuid.UUID, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    doc = await _owned(db, user, did)
    await get_vector_store().delete_document(str(doc.id))
    Path(doc.storage_path).unlink(missing_ok=True)
    db.add(AuditLog(user_id=user.id, action="document_delete", detail={"filename": doc.filename}))
    await db.delete(doc)
    await db.commit()
