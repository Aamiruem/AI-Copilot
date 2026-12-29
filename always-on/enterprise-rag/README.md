# 🚀 NexusRAG Enterprise: Production Hybrid RAG Platform

A modular, production-grade **Full-Stack Retrieval-Augmented Generation (RAG)** platform designed for enterprise knowledge retrieval. It features **Hybrid Search (Dense + Sparse BM25)**, **Reciprocal Rank Fusion (RRF)**, **Cross-Encoder Re-Ranking**, **SSE Token Streaming**, and an automated **RAGOps Evaluation Suite (Ragas metrics)**.

---

## 🌟 Key Architectural Capabilities

1. **Hybrid Retrieval (Dense + Sparse)**:
   - **Dense Vectors**: Semantic vector embeddings with cosine similarity.
   - **Sparse Lexical**: Okapi BM25 engine for exact keyword, acronym, and numerical matching.
2. **Reciprocal Rank Fusion (RRF)**:
   - Merges disparate score distributions using $RRF(d) = \sum \frac{1}{k + \text{rank}(d)}$, with $k=60$.
3. **Cross-Encoder Re-Ranking**:
   - Applies deep cross-attention over candidate passages to re-rank the top-$K$ chunks, optimizing context precision and eliminating retrieval noise.
4. **Real-time SSE Streaming UI**:
   - Server-Sent Events (SSE) stream responses token-by-token.
   - Interactive source citations drawer with rank shift telemetry ($\Delta$).
5. **RAGOps Evaluation Benchmark**:
   - Computes standard RAG triad metrics in real-time: **Faithfulness**, **Answer Relevance**, and **Context Precision@K**.
6. **Zero-Configuration / Out-of-the-Box**:
   - Runs out-of-the-box in offline mode with high-speed deterministic local embedding hashing and simulated grounding.
   - Supports plug-and-play toggling to **Google Gemini** or **OpenAI** via `.env`.

---

## 🏗️ Architecture Diagram

```
[ User Query / Document ]
          │
          ▼
┌────────────────────────────────────────────────────────┐
│ FastAPI Async Gateway (SSE & REST API)                 │
└────────────────────────────────────────────────────────┘
          │
          ├───────────────────────────────┐
          ▼                               ▼
┌──────────────────────────┐    ┌───────────────────────────┐
│ Dense Vector Store       │    │ Sparse BM25 Index         │
│ (Cosine Similarity)      │    │ (Term & Document Freq)    │
└──────────────────────────┘    └───────────────────────────┘
          │                               │
          └───────────────┬───────────────┘
                          ▼
┌────────────────────────────────────────────────────────┐
│ Reciprocal Rank Fusion (RRF @ k=60)                    │
└────────────────────────────────────────────────────────┘
                          │
                          ▼
┌────────────────────────────────────────────────────────┐
│ Cross-Encoder Re-Ranking (Rank-Shift Telemetry)        │
└────────────────────────────────────────────────────────┘
                          │
                          ▼
┌────────────────────────────────────────────────────────┐
│ Streaming LLM Generator + Inline Citations             │
└────────────────────────────────────────────────────────┘
                          │
                          ▼
┌────────────────────────────────────────────────────────┐
│ Live RAGOps Evaluation (Faithfulness, Relevance, MAP)  │
└────────────────────────────────────────────────────────┘
```

---

## ⚡ Quickstart

### 1. Run with Python

From the project root:

```powershell
# Navigate to the project directory
cd "C:\Users\My Pc\.gemini\antigravity\scratch\enterprise-rag"

# Install dependencies (if not already installed)
pip install -r requirements.txt

# Start the application server
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Open your browser at **`http://localhost:8000`** to access the web console.

---

### 2. Run the Automated RAGOps Benchmark

Run the automated evaluation benchmark on enterprise test cases:

```powershell
python evaluation/run_benchmark.py
```

---

### 3. CLI Ingestion & Querying

You can query or seed directly from your command line:

```powershell
# Seed built-in enterprise sample documents
python cli.py seed

# Execute a hybrid query
python cli.py query "What is the ARR and revenue growth for Q3?"

# Ingest a custom text or markdown file
python cli.py ingest "C:\path\to\document.txt"
```

---

## ⚙️ Configuration (`.env`)

To switch to cloud LLM providers, copy `.env.example` to `.env` and configure:

```ini
# Choose: 'mock', 'gemini', or 'openai'
LLM_PROVIDER=gemini
GEMINI_API_KEY=your_gemini_api_key_here

# Choose: 'local_fast', 'sentence_transformers', 'gemini', or 'openai'
EMBEDDING_PROVIDER=gemini
```

---

## 🐳 Docker Deployment

To spin up the full stack including Qdrant vector database:

```bash
docker-compose up --build
```
