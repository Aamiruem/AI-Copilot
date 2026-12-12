# Nova AI — RAG chatbot platform (Phase 1 MVP)

A full-stack AI assistant: streaming chat, a document knowledge base with hybrid retrieval and citations, specialist agents, JWT auth, analytics, and Docker deployment. Everything in this phase is wired end to end. No buttons are fake and no responses are hardcoded.

## Architecture

```
Next.js (React, Tailwind, Zustand, React Query, Framer Motion)
   │  REST + Server-Sent Events (token streaming)
FastAPI (async) ── PostgreSQL (users, chats, messages, documents, usage, audit)
   │            ── Redis (rate limiting; task coordination in phase 2)
   │            ── Qdrant (chunk vectors, filtered by user_id)
   ├─ LLMProvider ── any OpenAI-compatible API (OpenAI, Ollama, vLLM, Groq…) + model fallback
   ├─ EmbeddingProvider ── sentence-transformers (local) or OpenAI-compatible /embeddings
   └─ Supervisor ── routes each turn to a specialist: RAG, Coding, SQL, Data, Writing, Planning, General
```

**RAG pipeline:** upload → extract (PDF/DOCX/PPTX/XLSX/CSV/TXT, with tables as Markdown and page numbers) → clean → recursive chunking with overlap → embed → Qdrant → *query rewriting* (follow-ups become standalone queries) → **hybrid search** (dense + BM25, fused with Reciprocal Rank Fusion) → optional cross-encoder **rerank** → relevance threshold → grounded prompt → streamed answer with `[n]` citations, a page reference, and a relevance score for each source. When nothing relevant is found, the model is told to say the information is not in the knowledge base.

### Why these choices
| Choice | Reason |
|---|---|
| FastAPI + async SQLAlchemy | Native async for streaming and I/O-heavy LLM calls; Pydantic validation on every endpoint |
| OpenAI-compatible provider interface | One adapter covers OpenAI, Ollama, vLLM, LM Studio, Groq and Together; swap providers with env vars |
| Qdrant | Payload filtering for tenant isolation, a managed cloud option, and fast HNSW search |
| BM25 + vectors + RRF | Keyword search catches exact terms (IDs, names) that embeddings miss |
| SSE over WebSockets for chat | Simpler, proxy-friendly, and enough for one-way token streams |
| Opaque, hashed refresh tokens with rotation | A stolen refresh token stops working after one use; tokens can be revoked server-side |

## Features in this phase
- **Auth:** register, login, JWT access tokens, rotating refresh tokens, logout, email verification, forgot/reset password, RBAC (the first user becomes admin), rate limiting (Redis, with an in-memory fallback), audit log
- **Chat:** streaming, stop, regenerate, edit & resend, multi-turn memory, multiple sessions, search (titles and message text), rename, delete, export to MD/TXT/PDF, copy, feedback 👍/👎, Markdown with syntax-highlighted code and copy buttons
- **Knowledge base:** multi-file and drag-and-drop upload, background indexing with live status, re-index, delete (removes the file and its vectors), per-user isolation
- **Agents:** a supervisor routes each turn to a specialist (shown on each answer)
- **Voice:** mic dictation (Web Speech API) and read-aloud replies (speechSynthesis)
- **UI:** dark/light glass design, responsive sidebar and mobile drawer; pages for chat, knowledge base, analytics (with an admin platform view), and settings (model, temperature, theme)
- **Ops:** structured JSON logs with request IDs, `/api/health`, `/api/health/ready`, Alembic migrations, Docker, CI

## Quick start (Docker)
```bash
cp .env.example .env          # set SECRET_KEY and LLM_API_KEY (or point LLM_BASE_URL at Ollama)
docker compose up --build
# Frontend: http://localhost:3000    API docs (Swagger): http://localhost:8000/api/docs
```
For a fully local setup: `docker compose --profile local up`, then run `docker compose exec ollama ollama pull llama3.1` and set `LLM_BASE_URL=http://ollama:11434/v1`, `LLM_MODEL=llama3.1`.

## Local development
```bash
# backend
cd backend && python -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt -r requirements-ml.txt
docker compose up -d postgres redis qdrant
ENVIRONMENT=development uvicorn main:app --reload
pytest -q                      # 12 tests: auth, RBAC, RAG, citations, tenant isolation, export…

# frontend
cd frontend && npm install && cp .env.example .env.local && npm run dev
```
To skip PyTorch, set `EMBEDDING_PROVIDER=openai` and leave out `requirements-ml.txt`.
To run without any external services, set `VECTOR_STORE=memory` and `DATABASE_URL=sqlite+aiosqlite:///./dev.db`. This needs `pip install aiosqlite`.

## API overview (full OpenAPI at `/api/docs`)
| Method | Path | Purpose |
|---|---|---|
| POST | `/api/auth/register` · `/login` · `/refresh` · `/logout` | Auth & tokens |
| POST | `/api/auth/verify-email` · `/forgot-password` · `/reset-password` | Account flows |
| GET/PATCH | `/api/auth/me` | Profile & preferences |
| POST | `/api/chat/stream` | SSE chat (`meta`, `citations`, `token`, `done`, `error`) |
| GET/PATCH/DELETE | `/api/conversations[/{id}]` | History, search (`?q=`), rename, delete |
| GET | `/api/conversations/{id}/export?format=md\|txt\|pdf` | Export |
| POST | `/api/conversations/messages/{id}/feedback` | Feedback |
| POST/GET/DELETE | `/api/documents[/{id}]`, `/{id}/reindex` | Knowledge base |
| GET | `/api/models`, `/api/analytics/me`, `/api/admin/stats` | Models, analytics |

## Production deployment
1. **Database:** managed PostgreSQL (Neon, RDS, Railway). Set `DATABASE_URL=postgresql+asyncpg://…`. The container runs `alembic upgrade head` on start.
2. **Vectors:** Qdrant Cloud. Set `QDRANT_URL` and `QDRANT_API_KEY`.
3. **Redis:** Upstash, Railway or ElastiCache. Set `REDIS_URL`.
4. **Backend:** deploy `backend/Dockerfile` to Render, Railway, Fly or ECS. Set `ENVIRONMENT=production`, a strong `SECRET_KEY`, `CORS_ORIGINS=["https://your-app.vercel.app"]`, `FRONTEND_URL`, and SMTP settings. Mount persistent storage at `/app/uploads`, or move uploads to S3 (planned for phase 2).
5. **Frontend:** import `frontend/` into Vercel and set `NEXT_PUBLIC_API_URL=https://api.yourdomain.com/api`.
6. Put the API behind HTTPS, and disable proxy buffering for `/api/chat/stream` (the `X-Accel-Buffering: no` header is already sent).

## Roadmap: next phases
- **Phase 2, agents:** a LangGraph state graph with tool calling, multi-step plans, execution logs stored in the DB, human approval for sensitive tools, and per-agent tool permissions. Also a web-research agent and a sandboxed Python data-analysis tool.
- **Phase 2, workers:** move `index_document` to Celery/ARQ on Redis (it is already self-contained), and add S3 storage.
- **Phase 3, file intelligence:** OCR for scanned PDFs, image understanding with vision models, Whisper transcription for audio uploads, and multi-document comparison.
- **Phase 3, voice:** realtime voice conversations with VAD and barge-in, plus voice selection and speed.
- **Phase 4:** admin user management, API-key settings UI, model management UI, error monitoring (Sentry/OpenTelemetry), and httpOnly-cookie sessions.

## Project structure
```
backend/app/{api,core,models,schemas,services,agents,rag,embeddings,vectorstore,database,workers,utils}
backend/{tests,alembic,main.py}
frontend/{app,components,hooks,services,stores,styles}
docker-compose.yml  .env.example  .github/workflows/ci.yml
```
