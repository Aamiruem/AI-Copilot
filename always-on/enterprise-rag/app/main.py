import os
import json
import time
import asyncio
from typing import List, Optional
from fastapi import FastAPI, UploadFile, File, Form, HTTPException
from fastapi.responses import HTMLResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from app.config import settings
from app.core.chunking import RecursiveCharacterTextSplitter, DocumentChunk
from app.core.embeddings import get_embedding_provider
from app.storage.vector_store import get_vector_store
from app.storage.bm25_index import BM25Index
from app.core.fusion import reciprocal_rank_fusion
from app.core.reranker import get_reranker
from app.core.query_transform import QueryTransformer
from app.core.generator import get_generator
from app.evaluation.ragas_eval import RAGEvaluator

app = FastAPI(
    title=settings.APP_NAME,
    description="Production-Grade Enterprise Hybrid RAG Engine with Cross-Encoder Reranking & RAGOps",
    version="1.0.0"
)

# Shared in-memory singletons
vector_store = get_vector_store()
bm25_index = BM25Index()
embedding_provider = get_embedding_provider()
reranker = get_reranker()
generator = get_generator()
query_transformer = QueryTransformer(generator)
evaluator = RAGEvaluator()
splitter = RecursiveCharacterTextSplitter(
    chunk_size=settings.CHUNK_SIZE,
    chunk_overlap=settings.CHUNK_OVERLAP
)

# Re-index existing chunks in BM25 on startup
existing_chunks = vector_store.get_all_chunks()
if existing_chunks:
    bm25_index.index_chunks(existing_chunks)

# Static files directory
static_dir = os.path.join(os.path.dirname(__file__), "static")
os.makedirs(static_dir, exist_ok=True)
app.mount("/static", StaticFiles(directory=static_dir), name="static")

# Request Models
class IngestTextRequest(BaseModel):
    title: str
    content: str
    category: Optional[str] = "general"

class QueryRequest(BaseModel):
    query: str
    top_k: Optional[int] = 5
    enable_rerank: Optional[bool] = True
    enable_hyde: Optional[bool] = False

@app.get("/", response_class=HTMLResponse)
async def serve_index():
    index_file = os.path.join(static_dir, "index.html")
    if os.path.exists(index_file):
        with open(index_file, "r", encoding="utf-8") as f:
            return HTMLResponse(content=f.read())
    return HTMLResponse("<h2>Enterprise RAG Engine is running.</h2><p>Static index.html loading...</p>")

@app.get("/api/status")
async def get_status():
    total_chunks = len(vector_store.get_all_chunks())
    return {
        "app_name": settings.APP_NAME,
        "status": "healthy",
        "total_chunks_indexed": total_chunks,
        "embedding_provider": settings.EMBEDDING_PROVIDER,
        "embedding_dim": settings.EMBEDDING_DIM,
        "llm_provider": settings.LLM_PROVIDER,
        "reranking_enabled": settings.RERANKING_ENABLED,
        "vector_store_type": settings.VECTOR_STORE_TYPE
    }

@app.post("/api/seed")
async def seed_sample_data():
    sample_dir = os.path.join(os.path.dirname(os.path.dirname(__file__)), "data", "sample_docs")
    if not os.path.exists(sample_dir):
        raise HTTPException(status_code=404, detail="Sample docs directory not found")

    ingested_files = []
    for filename in os.listdir(sample_dir):
        if filename.endswith(".txt") or filename.endswith(".md"):
            filepath = os.path.join(sample_dir, filename)
            with open(filepath, "r", encoding="utf-8") as f:
                content = f.read()

            chunks = splitter.split_documents(
                doc_id=filename,
                text=content,
                metadata={"source": filename, "type": "seed_sample"}
            )
            embeddings = embedding_provider.embed_batch([c.text for c in chunks])
            vector_store.add_chunks(chunks, embeddings)
            ingested_files.append(filename)

    # Refresh BM25
    bm25_index.index_chunks(vector_store.get_all_chunks())

    return {
        "status": "success",
        "message": f"Successfully seeded {len(ingested_files)} sample enterprise documents",
        "files": ingested_files,
        "total_chunks": len(vector_store.get_all_chunks())
    }

@app.post("/api/ingest")
async def ingest_document(
    title: str = Form(...),
    category: str = Form("general"),
    file: Optional[UploadFile] = File(None),
    text_content: Optional[str] = Form(None)
):
    content = ""
    source_name = title

    if file and file.filename:
        source_name = file.filename
        raw_bytes = await file.read()
        content = raw_bytes.decode("utf-8", errors="ignore")
    elif text_content:
        content = text_content
    else:
        raise HTTPException(status_code=400, detail="Must provide either file or text_content")

    if not content.strip():
        raise HTTPException(status_code=400, detail="Document content cannot be empty")

    doc_id = f"doc_{int(time.time())}_{title.lower().replace(' ', '_')[:20]}"
    chunks = splitter.split_documents(
        doc_id=doc_id,
        text=content,
        metadata={"source": source_name, "title": title, "category": category}
    )

    embeddings = embedding_provider.embed_batch([c.text for c in chunks])
    vector_store.add_chunks(chunks, embeddings)
    bm25_index.index_chunks(vector_store.get_all_chunks())

    return {
        "status": "success",
        "doc_id": doc_id,
        "title": title,
        "chunks_created": len(chunks),
        "total_system_chunks": len(vector_store.get_all_chunks())
    }

def run_retrieval_pipeline(query: str, top_k: int = 5, enable_rerank: bool = True, enable_hyde: bool = False):
    start_time = time.time()
    search_query = query

    if enable_hyde:
        search_query = query_transformer.generate_hyde_passage(query)

    # 1. Dense retrieval
    query_vec = embedding_provider.embed_text(search_query)
    dense_results = vector_store.search(query_vec, top_k=top_k * 2)

    # 2. Sparse lexical retrieval
    sparse_results = bm25_index.search(query, top_k=top_k * 2)

    # 3. Reciprocal Rank Fusion (RRF)
    fused_results = reciprocal_rank_fusion(
        dense_results=dense_results,
        sparse_results=sparse_results,
        k=settings.RRF_K,
        top_n=top_k * 2
    )

    # 4. Cross-Encoder Re-Ranking
    if enable_rerank and fused_results:
        final_candidates = reranker.rerank(query, fused_results, top_k=top_k)
    else:
        final_candidates = fused_results[:top_k]

    elapsed_ms = round((time.time() - start_time) * 1000, 2)
    return final_candidates, elapsed_ms

@app.post("/api/query")
async def execute_query(req: QueryRequest):
    candidates, elapsed_ms = run_retrieval_pipeline(
        query=req.query,
        top_k=req.top_k or 5,
        enable_rerank=req.enable_rerank if req.enable_rerank is not None else True,
        enable_hyde=req.enable_hyde or False
    )

    serialized_results = []
    for item in candidates:
        chunk = item[0]
        score = item[1]
        meta = item[2] if len(item) > 2 else {}
        serialized_results.append({
            "chunk_id": chunk.chunk_id,
            "doc_id": chunk.doc_id,
            "text": chunk.text,
            "metadata": chunk.metadata,
            "score": round(score, 4),
            "retrieval_meta": meta
        })

    return {
        "query": req.query,
        "latency_ms": elapsed_ms,
        "total_results": len(serialized_results),
        "results": serialized_results
    }

@app.get("/api/query/stream")
async def stream_query_response(
    query: str,
    top_k: int = 5,
    enable_rerank: bool = True,
    enable_hyde: bool = False
):
    candidates, elapsed_ms = run_retrieval_pipeline(
        query=query,
        top_k=top_k,
        enable_rerank=enable_rerank,
        enable_hyde=enable_hyde
    )

    async def event_generator():
        # First send retrieval telemetry event
        citation_info = []
        contexts = []
        for i, item in enumerate(candidates, start=1):
            chunk = item[0]
            contexts.append(chunk.text)
            meta = item[2] if len(item) > 2 else {}
            citation_info.append({
                "citation_id": i,
                "chunk_id": chunk.chunk_id,
                "source": chunk.metadata.get("source", "doc"),
                "text_snippet": chunk.text[:220] + "...",
                "full_text": chunk.text,
                "rerank_score": meta.get("rerank_score", 0.0),
                "rank_shift": meta.get("rank_shift", 0),
                "initial_rank": meta.get("initial_rank", i)
            })

        yield f"event: telemetry\ndata: {json.dumps({'latency_ms': elapsed_ms, 'citations': citation_info})}\n\n"

        full_answer = []
        async for token in generator.generate_stream(query, candidates):
            full_answer.append(token)
            yield f"event: token\ndata: {json.dumps({'text': token})}\n\n"

        # Automated evaluation metrics event
        answer_text = "".join(full_answer)
        eval_metrics = evaluator.evaluate_query(query, answer_text, contexts)
        yield f"event: evaluation\ndata: {json.dumps(eval_metrics)}\n\n"
        yield "event: done\ndata: {}\n\n"

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no"
        }
    )

@app.post("/api/reset")
async def reset_knowledge_base():
    vector_store.clear()
    bm25_index.index_chunks([])
    return {"status": "success", "message": "Knowledge base reset successfully."}
