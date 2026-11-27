# Aamir AI Copilot

A multi-agent AI assistant for **web and Windows desktop**. It runs **locally or in the cloud**. A central orchestrator plans each request and hands the steps to 13 specialist agents. Agents act through a permission-checked tool layer. Risky actions wait for a person to approve them, and every action is written to an audit log.

```
                    React command center  ·  Electron desktop app
                                     │  REST + WebSocket (live events)
                              FastAPI backend
                                     │
             ┌──────────── Central AI Orchestrator ────────────┐
             │  Understand → Plan → Delegate → Execute → Verify │
             └──────────────────────────────────────────────────┘
   General · Coding · Research · Browser · Computer* · Data Science · File
   Email · Scheduling · E-commerce · Learning · Automation · Security
                                     │
                     Tool permission layer (least privilege)
        read ─ write ─ execute ─ external ─ destructive  →  approvals
                                     │
   Files (sandbox) · Python (subprocess) · Web search/fetch · SQL · CSV
   Tasks · Email (SMTP) · Knowledge base (RAG) · Security scan · Calculator
                                     │
       SQLite (local) / PostgreSQL (cloud)  ·  Ollama / OpenAI / Anthropic
```
<sub>* The Computer agent is restricted. Desktop control is not enabled, so it only gives guidance.</sub>

## Features

| Module | What it does |
|---|---|
| **AI Chat** | Answers questions and reasons through problems, with conversation memory and history |
| **Voice assistant** | Speech-to-text and text-to-speech through the browser Web Speech API (Chrome/Edge) |
| **Coding agent** | Writes, saves, runs and tests code in a sandboxed workspace; scans the code for security issues |
| **Research / Browser agents** | Searches the web (DuckDuckGo or Tavily) and reads pages; blocks requests to private or internal addresses (SSRF protection) |
| **Data Science agent** | Runs Python, read-only SQL on SQLite files, and CSV profiling |
| **File agent** | Lists, reads and writes workspace files; deleting a file needs approval |
| **Email agent** | Saves drafts freely; **sending needs approval** (SMTP) |
| **Scheduling agent** | Creates, lists and completes tasks and reminders |
| **E-commerce agent** | Answers from your store policies in the knowledge base, drafts customer replies, creates follow-up tasks |
| **Learning agent** | Tutors you with runnable examples and exercises |
| **Automation agent** | Breaks workflows into steps, with approval checkpoints |
| **Security agent** | Defensive only: scans for leaked secrets, injection risks, unsafe deserialization and weak crypto |
| **Knowledge base** | Stores documents and searches them with BM25 for retrieval-augmented answers |
| **Home page** | Landing page with hero, feature sections, a gallery and a full-screen image viewer |
| **Command center** | Live orchestrator map, KPIs, activity feed, agent registry, approvals, tasks and audit log |

## Project structure

```
├── backend/                 Python · FastAPI
│   ├── app/
│   │   ├── main.py          app entrypoint, CORS, security headers
│   │   ├── api/             REST routes + WebSocket event stream
│   │   ├── agents/          orchestrator.py · registry.py (13 agents) · router.py
│   │   ├── tools/           files · python_exec · web · data · productivity · knowledge · security_scan
│   │   ├── memory/          knowledge-base chunking + BM25 retrieval
│   │   ├── llm/             providers: OpenAI-compatible (incl. Ollama), Anthropic, demo
│   │   ├── security/        API-key auth · rate limiting · tool permission policy
│   │   ├── services/        chat pipeline · approvals executor · audit · metrics
│   │   ├── models.py        SQLAlchemy models
│   │   └── config.py        all settings (from .env)
│   ├── tests/               52 pytest tests (API, tools, orchestrator, approvals, providers)
│   └── Dockerfile
├── frontend/                React 18 · JavaScript (JSX) · Vite
│   ├── src/ views/ components/ lib/
│   └── public/images/       product imagery (WebP, 1600px + 800px)
├── desktop/                 Electron shell (sandboxed, auto-starts the local backend)
├── docker-compose.yml       API + web + PostgreSQL (+ optional Ollama)
├── render.yaml              cloud blueprint (API + static web + Postgres)
├── .github/workflows/ci.yml lint, tests, frontend build, Docker builds
└── start-dev.ps1            one-command local start on Windows
```

## Quick start (Windows)

You need **Python 3.11+** and **Node.js 20+**.

```powershell
powershell -ExecutionPolicy Bypass -File .\start-dev.ps1
```

On the first run, the script creates the virtual environment and installs the dependencies. It also generates `backend/.env` with a random API key. It then starts the API and the web UI and opens http://127.0.0.1:5173.

### Manual setup

```powershell
# 1. Backend
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt
Copy-Item .env.example .env        # then set APP_API_KEY to a long random value
uvicorn app.main:app --reload --port 8000

# 2. Frontend (new terminal)
cd frontend
npm install
npm run dev                         # http://127.0.0.1:5173 → Settings → paste your APP_API_KEY

# 3. Desktop app (optional)
cd frontend; npm run build; cd ..\desktop
npm install
npm start                           # starts the backend automatically if it isn't running
```

API docs: http://127.0.0.1:8000/docs

## Connect a language model

Without a model, the app runs in **demo mode**. The full pipeline (routing, events, persistence, UI) still works, but no answer is generated and no tool runs. To connect a model, set it in `backend/.env` and restart the API:

| Provider | Settings |
|---|---|
| **Ollama** (free, local, private) | `LLM_PROVIDER=openai` · `LLM_BASE_URL=http://localhost:11434/v1` · `LLM_API_KEY=ollama` · `LLM_MODEL=llama3.1` |
| **Anthropic** | `LLM_PROVIDER=anthropic` · `LLM_API_KEY=sk-ant-…` · `LLM_MODEL=claude-sonnet-5-5` |
| **OpenAI / OpenRouter / Groq / LM Studio** | `LLM_PROVIDER=openai` · `LLM_BASE_URL=…/v1` · `LLM_API_KEY=…` · `LLM_MODEL=…` |

Tool calling needs a model that supports function calling. For example, `llama3.1` and `qwen2.5` on Ollama support it.

## Security model

- **Authentication.** All `/api/*` routes and the WebSocket require `X-API-Key`. Keys are compared in constant time. If `APP_API_KEY` is unset, the protected routes refuse to run and return 503.
- **Least privilege.** Each agent can only call the tools on its own allow-list. Any other call is denied and logged.
- **Human approval.** These actions always pause in **Approvals** until you decide: `run_python` (execute), `delete_file` (destructive) and `send_email` (external). Approving one runs exactly the stored call, and the result is posted back to the conversation. You can let a tool run unattended with `AUTO_APPROVE_TOOLS`, but only do this inside an isolated container.
- **Sandboxing.**
  - File tools cannot leave `WORKSPACE_DIR` (path traversal is blocked).
  - Python runs in a separate isolated-mode interpreter with a minimal environment and a timeout.
  - SQL connections are opened read-only.
  - Web tools block loopback, private, link-local and metadata IP addresses, including after redirects.
- **Abuse limits.** Rate limiting is applied per client, and tool loops and plan length are bounded.
- **Audit.** Every run, tool call, denial and approval is recorded (see **Audit log**).
- **Headers and CORS.** `nosniff`, `DENY` framing, `no-referrer`, and HSTS in production. CORS only allows exact origins.
- **Desktop.** The Electron renderer has context isolation, runs sandboxed, has no Node integration, and is blocked from opening new windows or navigating away.

> ⚠️ API-key auth is fine for one person running locally or a private deployment. If you expose the app publicly, first add real user accounts (OAuth/OIDC), per-user data isolation and RBAC, put it behind HTTPS, and keep secrets in a secrets manager.

## Deployment

**Local (Docker):** run `docker compose up --build`. The web UI is at http://localhost:8080 and the API at http://localhost:8000; data is stored in PostgreSQL. To run a local model in Docker, add `--profile ollama`.

**Cloud (Render):** push the repo, then in Render choose **New → Blueprint** and use `render.yaml`. This creates the API (Docker), the static web app and PostgreSQL. After the first deploy:
1. Copy the generated `APP_API_KEY`.
2. Set `CORS_ORIGINS` and `VITE_API_BASE` to the real URLs.
3. Add your model key.

The Dockerfiles also work on other container hosts (Railway, Fly.io, Azure Container Apps, AWS ECS). `postgres://` URLs are normalized automatically.

**Windows installer:** run `cd desktop && npm run dist`. This builds an NSIS installer with the web UI bundled. Code-sign it before you distribute it.

## Tests

```powershell
cd backend; .\.venv\Scripts\python -m pytest -q      # 52 tests
cd frontend; npm run build                            # production build
```

CI runs on every push: ruff, pytest, the frontend build, and both Docker image builds.

## Troubleshooting

- **"DLL load failed … Application Control policy has blocked this file".** Windows Smart App Control is blocking a compiled Python extension. `requirements.txt` pins SQLAlchemy 2.0.x, whose compiled speed-ups are optional. If another package gets blocked, reinstall it from source: `pip install --no-binary <pkg> <pkg>`.
- **The UI says "Backend offline".** Check that uvicorn is running on port 8000, and check the URL in **Settings**.
- **401 / 503 errors.** Paste the `APP_API_KEY` from `backend/.env` into **Settings**.
- **Voice input is disabled.** The Web Speech API needs Chrome or Edge. It isn't available in Firefox or inside Electron.

## Roadmap

1. Playwright browser automation in a sandbox, with domain allow-lists and screenshots for each approval
2. Gmail and Google Calendar over OAuth (replacing SMTP), plus GitHub integration for the coding agent
3. Embedding-based vector memory (pgvector) next to BM25
4. Multi-user auth (OIDC), RBAC and per-user workspaces
5. Container-per-run code execution (gVisor/Firecracker) so `run_python` can be auto-approved safely
6. Streaming tokens from the model and real-time voice
