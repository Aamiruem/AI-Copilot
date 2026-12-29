"""Local Semantic RAG & ML File Intelligence Engine for Skydive."""

from __future__ import annotations

import hashlib
import os
import re
from pathlib import Path
from typing import Any

import numpy as np
from sklearn.cluster import KMeans
from sklearn.decomposition import TruncatedSVD
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity

from config import settings
from database import db, utc_now_iso

EXTENSION_CATEGORIES: dict[str, str] = {
    ".py": "Code & Engineering",
    ".ts": "Code & Engineering",
    ".tsx": "Code & Engineering",
    ".js": "Code & Engineering",
    ".jsx": "Code & Engineering",
    ".json": "Logs & Config",
    ".yaml": "Logs & Config",
    ".yml": "Logs & Config",
    ".toml": "Logs & Config",
    ".env": "Logs & Config",
    ".log": "Logs & Config",
    ".md": "Documents & Notes",
    ".txt": "Documents & Notes",
    ".csv": "AI & Data",
    ".parquet": "AI & Data",
    ".ipynb": "AI & Data",
    ".sql": "AI & Data",
    ".png": "Media & Creative",
    ".jpg": "Media & Creative",
    ".jpeg": "Media & Creative",
    ".webp": "Media & Creative",
    ".mp4": "Media & Creative",
    ".mp3": "Media & Creative",
    ".zip": "Archives & Installers",
    ".tar": "Archives & Installers",
    ".gz": "Archives & Installers",
    ".exe": "Archives & Installers",
    ".msi": "Archives & Installers",
}

TEXT_EXTENSIONS = {
    ".md", ".txt", ".py", ".ts", ".tsx", ".js", ".jsx", ".json",
    ".yaml", ".yml", ".csv", ".sql", ".log", ".ini", ".toml",
}


class RAGEngine:
    """Hybrid TF-IDF + LSA (TruncatedSVD) semantic retriever with KMeans topic clustering."""

    def __init__(self) -> None:
        self.vectorizer: TfidfVectorizer | None = None
        self.svd: TruncatedSVD | None = None
        self.tfidf_matrix = None
        self.lsa_matrix: np.ndarray | None = None
        self.chunk_records: list[dict[str, Any]] = []
        self._seed_sample_workspace_docs()
        self.rebuild_index()

    def _seed_sample_workspace_docs(self) -> None:
        ws = settings.workspace_dir
        ws.mkdir(parents=True, exist_ok=True)
        if any(ws.iterdir()):
            return
        sample_docs = {
            "skydive_architecture.md": (
                "# Skydive AI Operating System\n\n"
                "Skydive integrates four original machine learning engines:\n"
                "1. TF-IDF + Calibrated LinearSVC intent classifier for natural language PC & social commands.\n"
                "2. IsolationForest + Ridge regression telemetry monitor for real-time anomaly detection.\n"
                "3. Hybrid TF-IDF + TruncatedSVD (LSA) RAG knowledge retrieval and KMeans topic clustering.\n"
                "4. Multi-feature Social Media Engagement Predictor & Best-Time-To-Post optimizer.\n"
            ),
            "social_growth_playbook.md": (
                "# Social Automation Playbook\n\n"
                "Best performing technical posts open with a concrete metric or problem hook, stay concise, "
                "use 2 to 4 focused hashtags, include a clear call-to-action, and publish during high-attention "
                "windows (09:00-11:00 and 17:00-19:00 local time). Always review posts in the approval queue "
                "before live webhook or API dispatch.\n"
            ),
            "pc_maintenance_checklist.md": (
                "# PC Automation & Safety Guidelines\n\n"
                "Skydive protects your Windows workstation by classifying terminal commands into Safe, Moderate, "
                "and High-Risk tiers. Read-only diagnostics such as Get-Process, systeminfo, and disk audits run "
                "immediately. File moves, process termination, or destructive commands always require human confirmation.\n"
            ),
        }
        for filename, content in sample_docs.items():
            (ws / filename).write_text(content, encoding="utf-8")

        with db.connect() as conn:
            count = conn.execute("SELECT COUNT(*) AS c FROM rag_documents").fetchone()["c"]
        if count == 0:
            for filename, content in sample_docs.items():
                self.index_text(
                    title=filename,
                    text=content,
                    source_path=str(ws / filename),
                    category="Documents & Notes",
                    rebuild=False,
                )

    @staticmethod
    def _chunk_text(text: str, chunk_size: int = 550, overlap: int = 90) -> list[str]:
        clean = re.sub(r"\s+", " ", text).strip()
        if not clean:
            return []
        if len(clean) <= chunk_size:
            return [clean]
        chunks: list[str] = []
        start = 0
        while start < len(clean):
            end = min(len(clean), start + chunk_size)
            chunks.append(clean[start:end].strip())
            if end >= len(clean):
                break
            start = max(0, end - overlap)
        return chunks

    def index_text(
        self,
        title: str,
        text: str,
        source_path: str = "manual://note",
        category: str = "Documents & Notes",
        rebuild: bool = True,
    ) -> dict[str, Any]:
        chunks = self._chunk_text(text)
        if not chunks:
            raise ValueError("Document content is empty.")
        doc_id = hashlib.sha1(f"{source_path}:{title}".encode("utf-8")).hexdigest()[:12]
        now = utc_now_iso()

        with db.connect() as conn:
            conn.execute("DELETE FROM rag_documents WHERE id = ?", (doc_id,))
            conn.execute(
                """
                INSERT INTO rag_documents (id, title, source_path, category, chunk_count, char_count, indexed_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (doc_id, title, source_path, category, len(chunks), len(text), now),
            )
            conn.executemany(
                "INSERT INTO rag_chunks (doc_id, chunk_index, text) VALUES (?, ?, ?)",
                [(doc_id, idx, ch) for idx, ch in enumerate(chunks)],
            )
        if rebuild:
            self.rebuild_index()
        return {
            "id": doc_id,
            "title": title,
            "source_path": source_path,
            "category": category,
            "chunk_count": len(chunks),
            "char_count": len(text),
        }

    def index_directory(self, directory: Path, max_files: int = 80) -> dict[str, Any]:
        if not directory.exists() or not directory.is_dir():
            raise ValueError(f"Directory does not exist: {directory}")
        indexed: list[dict[str, Any]] = []
        skipped = 0
        for root, dirs, files in os.walk(directory):
            dirs[:] = [d for d in dirs if d not in {"node_modules", ".git", "__pycache__", ".venv", "dist", "data"}]
            for fname in files:
                if len(indexed) >= max_files:
                    break
                fpath = Path(root) / fname
                if fpath.suffix.lower() not in TEXT_EXTENSIONS:
                    skipped += 1
                    continue
                try:
                    if fpath.stat().st_size > 250_000:
                        skipped += 1
                        continue
                    content = fpath.read_text(encoding="utf-8", errors="ignore")
                    if len(content.strip()) < 20:
                        skipped += 1
                        continue
                    cat = self.categorize_file(fpath, content)["category"]
                    meta = self.index_text(
                        title=fpath.name,
                        text=content,
                        source_path=str(fpath),
                        category=cat,
                        rebuild=False,
                    )
                    indexed.append(meta)
                except OSError:
                    skipped += 1
        self.rebuild_index()
        return {"indexed_count": len(indexed), "skipped_count": skipped, "documents": indexed}

    def rebuild_index(self) -> dict[str, Any]:
        with db.connect() as conn:
            rows = conn.execute(
                """
                SELECT c.id AS chunk_id, c.doc_id, c.chunk_index, c.text,
                       d.title, d.source_path, d.category
                FROM rag_chunks c
                JOIN rag_documents d ON d.id = c.doc_id
                ORDER BY c.id ASC
                """
            ).fetchall()

        self.chunk_records = [dict(r) for r in rows]
        if not self.chunk_records:
            self.vectorizer = None
            self.svd = None
            self.tfidf_matrix = None
            self.lsa_matrix = None
            return {"chunks": 0, "documents": 0, "clusters": 0}

        corpus = [r["text"] for r in self.chunk_records]
        self.vectorizer = TfidfVectorizer(
            ngram_range=(1, 2),
            max_features=4000,
            stop_words="english",
            sublinear_tf=True,
        )
        self.tfidf_matrix = self.vectorizer.fit_transform(corpus)

        n_samples, n_features = self.tfidf_matrix.shape
        n_components = min(32, max(2, min(n_samples - 1, n_features - 1)))
        if n_samples >= 3 and n_features >= 3 and n_components >= 2:
            self.svd = TruncatedSVD(n_components=n_components, random_state=42)
            self.lsa_matrix = self.svd.fit_transform(self.tfidf_matrix)
        else:
            self.svd = None
            self.lsa_matrix = self.tfidf_matrix.toarray()

        n_clusters = min(4, max(1, len({r["doc_id"] for r in self.chunk_records})))
        if len(self.chunk_records) >= n_clusters and n_clusters >= 2 and self.lsa_matrix is not None:
            km = KMeans(n_clusters=n_clusters, n_init=5, random_state=42)
            labels = km.fit_predict(self.lsa_matrix)
            doc_clusters: dict[str, int] = {}
            for rec, cid in zip(self.chunk_records, labels):
                doc_clusters.setdefault(rec["doc_id"], int(cid))
            with db.connect() as conn:
                for doc_id, cid in doc_clusters.items():
                    conn.execute(
                        "UPDATE rag_documents SET cluster_id = ? WHERE id = ?",
                        (cid, doc_id),
                    )

        return {
            "chunks": len(self.chunk_records),
            "documents": len({r["doc_id"] for r in self.chunk_records}),
            "clusters": n_clusters,
        }

    def query(self, question: str, top_k: int = 4) -> dict[str, Any]:
        clean = question.strip()
        if not clean or not self.chunk_records or self.vectorizer is None or self.tfidf_matrix is None:
            return {"query": clean, "results": [], "answer": "No indexed documents available yet."}

        q_tfidf = self.vectorizer.transform([clean])
        lex_scores = cosine_similarity(q_tfidf, self.tfidf_matrix)[0]

        if self.svd is not None and self.lsa_matrix is not None:
            q_lsa = self.svd.transform(q_tfidf)
            sem_scores = cosine_similarity(q_lsa, self.lsa_matrix)[0]
            hybrid_scores = 0.55 * lex_scores + 0.45 * np.maximum(0.0, sem_scores)
        else:
            hybrid_scores = lex_scores

        top_indices = np.argsort(hybrid_scores)[::-1][:top_k]
        results = []
        for idx in top_indices:
            score = float(hybrid_scores[idx])
            if score <= 0.02 and results:
                continue
            rec = self.chunk_records[int(idx)]
            results.append(
                {
                    "doc_id": rec["doc_id"],
                    "title": rec["title"],
                    "source_path": rec["source_path"],
                    "category": rec["category"],
                    "chunk_index": rec["chunk_index"],
                    "score": round(score, 4),
                    "snippet": rec["text"],
                }
            )

        if not results:
            answer = "I searched your local knowledge base, but found no closely matching chunks."
        else:
            summary_parts = [f"From **{r['title']}**: {r['snippet']}" for r in results[:2]]
            answer = "\n\n".join(summary_parts)

        return {"query": clean, "results": results, "answer": answer}

    def list_documents(self) -> list[dict[str, Any]]:
        with db.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM rag_documents ORDER BY indexed_at DESC"
            ).fetchall()
            return [dict(r) for r in rows]

    def delete_document(self, doc_id: str) -> bool:
        with db.connect() as conn:
            cur = conn.execute("DELETE FROM rag_documents WHERE id = ?", (doc_id,))
            deleted = cur.rowcount > 0
        if deleted:
            self.rebuild_index()
        return deleted

    def categorize_file(self, path: Path, content_preview: str = "") -> dict[str, Any]:
        ext = path.suffix.lower()
        base_cat = EXTENSION_CATEGORIES.get(ext, "Other Files")
        confidence = 0.88 if ext in EXTENSION_CATEGORIES else 0.52

        text = f"{path.name} {content_preview[:400]}".lower()
        if any(k in text for k in ("dataset", "model", "train", "neural", "sklearn", "telemetry")):
            if base_cat in {"Code & Engineering", "Documents & Notes", "Other Files"}:
                base_cat = "AI & Data"
                confidence = 0.82
        elif any(k in text for k in ("social", "campaign", "hashtag", "linkedin", "twitter")):
            base_cat = "Social & Marketing"
            confidence = 0.85

        return {
            "category": base_cat,
            "confidence": confidence,
            "suggested_folder": base_cat.replace(" & ", "_").replace(" ", "_").lower(),
        }

    def get_stats(self) -> dict[str, Any]:
        docs = self.list_documents()
        svd_dims = int(self.svd.n_components) if self.svd is not None else 0
        return {
            "model_type": "Hybrid TF-IDF + TruncatedSVD (LSA) + KMeans Clustering",
            "document_count": len(docs),
            "chunk_count": len(self.chunk_records),
            "lsa_dimensions": svd_dims,
        }


rag_engine = RAGEngine()
