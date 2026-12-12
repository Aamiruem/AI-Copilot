"""Asynchronous document indexing: extract -> clean -> chunk -> embed -> upsert.

Runs as a FastAPI background task in the MVP. The function is self-contained (opens its own
DB session), so it can be moved to a Celery/ARQ worker without changes.
"""
import logging
import uuid

from app.core.config import get_settings
from app.database.session import SessionLocal
from app.embeddings import get_embeddings
from app.models import Document
from app.rag.chunking import chunk_text
from app.rag.extract import extract
from app.vectorstore import Chunk, get_vector_store, new_chunk_id

log = logging.getLogger(__name__)


async def index_document(document_id: uuid.UUID) -> None:
    s = get_settings()
    async with SessionLocal() as db:
        doc = await db.get(Document, document_id)
        if doc is None:
            return
        doc.status = "processing"
        await db.commit()
        try:
            segments = extract(doc.storage_path, doc.filename)
            chunks: list[Chunk] = []
            for seg in segments:
                for piece in chunk_text(seg.text, s.chunk_size, s.chunk_overlap):
                    chunks.append(Chunk(new_chunk_id(), piece, str(doc.user_id), str(doc.id),
                                        doc.filename, seg.page, len(chunks)))
            if not chunks:
                raise ValueError("Document contains no text")
            store = get_vector_store()
            await store.delete_document(str(doc.id))  # re-index replaces old vectors
            emb = get_embeddings()
            for i in range(0, len(chunks), 64):
                batch = chunks[i:i + 64]
                await store.upsert(batch, await emb.embed([c.text for c in batch]))
            doc.status, doc.num_chunks, doc.error = "ready", len(chunks), ""
            doc.meta = {**(doc.meta or {}), "pages": len(segments),
                        "characters": sum(len(x.text) for x in segments)}
            log.info("indexed document=%s chunks=%d", doc.id, len(chunks))
        except Exception as e:
            log.exception("indexing failed document=%s", document_id)
            doc.status, doc.error = "failed", str(e)[:500]
        await db.commit()
