import argparse
import sys
import os

if sys.stdout.encoding and sys.stdout.encoding.lower() != 'utf-8':
    try:
        sys.stdout.reconfigure(encoding='utf-8')
    except Exception:
        pass

from app.core.chunking import RecursiveCharacterTextSplitter
from app.core.embeddings import get_embedding_provider
from app.storage.vector_store import get_vector_store
from app.storage.bm25_index import BM25Index
from app.core.fusion import reciprocal_rank_fusion
from app.core.reranker import get_reranker
from app.config import settings

def main():
    parser = argparse.ArgumentParser(description="Enterprise RAG Engine CLI")
    subparsers = parser.add_subparsers(dest="command")

    # Seed command
    subparsers.add_parser("seed", help="Load sample enterprise documents")

    # Ingest command
    ingest_p = subparsers.add_parser("ingest", help="Ingest a document file")
    ingest_p.add_argument("file_path", help="Path to text or markdown file")

    # Query command
    query_p = subparsers.add_parser("query", help="Execute hybrid search and reranking")
    query_p.add_argument("query_text", help="Question to ask")
    query_p.add_argument("--top-k", type=int, default=3, help="Number of chunks to return")

    args = parser.parse_args()

    splitter = RecursiveCharacterTextSplitter(chunk_size=500, chunk_overlap=100)
    embedding_provider = get_embedding_provider()
    vector_store = get_vector_store()
    bm25 = BM25Index()
    bm25.index_chunks(vector_store.get_all_chunks())
    reranker = get_reranker()

    if args.command == "seed":
        sample_dir = os.path.join(os.path.dirname(__file__), "data", "sample_docs")
        count = 0
        for f in os.listdir(sample_dir):
            if f.endswith(".txt") or f.endswith(".md"):
                p = os.path.join(sample_dir, f)
                with open(p, "r", encoding="utf-8") as file:
                    chunks = splitter.split_documents(f, file.read(), {"source": f})
                    embeddings = embedding_provider.embed_batch([c.text for c in chunks])
                    vector_store.add_chunks(chunks, embeddings)
                    count += len(chunks)
        print(f"✅ Successfully seeded sample documents. Total chunks: {len(vector_store.get_all_chunks())}")

    elif args.command == "ingest":
        if not os.path.exists(args.file_path):
            print(f"❌ File not found: {args.file_path}")
            return
        with open(args.file_path, "r", encoding="utf-8") as f:
            content = f.read()
        filename = os.path.basename(args.file_path)
        chunks = splitter.split_documents(filename, content, {"source": filename})
        embeddings = embedding_provider.embed_batch([c.text for c in chunks])
        vector_store.add_chunks(chunks, embeddings)
        print(f"✅ Ingested {len(chunks)} chunks from {filename}")

    elif args.command == "query":
        q = args.query_text
        print(f"\n🔍 Query: '{q}'\n")

        q_vec = embedding_provider.embed_text(q)
        dense_res = vector_store.search(q_vec, top_k=args.top_k * 2)
        sparse_res = bm25.search(q, top_k=args.top_k * 2)

        fused = reciprocal_rank_fusion(dense_res, sparse_res, k=settings.RRF_K, top_n=args.top_k * 2)
        reranked = reranker.rerank(q, fused, top_k=args.top_k)

        print(f"Top {len(reranked)} Retrieved Chunks:")
        print("=" * 60)
        for idx, (chunk, score, meta) in enumerate(reranked, start=1):
            source = chunk.metadata.get("source", "doc")
            shift = meta.get("rank_shift", 0)
            shift_str = f"+{shift}" if shift > 0 else str(shift)
            print(f"[{idx}] Source: {source} | Score: {score:.4f} | Rank Shift: {shift_str}")
            print(f"    Excerpt: {chunk.text[:200]}...")
            print("-" * 60)
    else:
        parser.print_help()

if __name__ == "__main__":
    main()
