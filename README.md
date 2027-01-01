# Autopilot — Universal Intelligent Problem Solver

A multi-agent AI platform for **web and Windows desktop** that helps people solve real problems. It runs **locally or in the cloud**. Every request goes through a 10-step engine (*receive → understand → clarify → analyze → plan → delegate → execute → verify → deliver → improve*): the Master Orchestrator works out the intent and root cause, asks only the questions it must, and hands the steps to 27 specialist agents; independent agents work in parallel, exchange structured messages, and a QA reviewer checks multi-agent work before the final answer. Agents act through a permission-checked tool layer. Risky actions wait for a person to approve them, and every action is written to an audit log. Each user signs in to a private workspace and can queue many tasks at once; independent tasks run in parallel with live progress.

```
                    React command center  ·  Electron desktop app
                                     │  REST + WebSocket (live events)
                              FastAPI backend
                                     │
             ┌──────────── Central AI Orchestrator ────────────┐
             │  Understand → Plan → Delegate → Execute → Verify │
             └──────────────────────────────────────────────────┘
   Career · Business · Developer · Data Science · Education · Research · Content
   Healthcare info · Finance education · Legal info · Personal assistant · Automation
   Security · QA · RAG · Email · File · Browser · Computer* · DevOps · SEO · NLP …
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
| **Problem-solving engine** | 10 visible steps per request. One planner call returns intent, domain, urgency, complexity, clarifying questions (only when the answer depends on something only you know), a root-cause analysis (constraints, dependencies) and the plan. The run stops to ask, then continues with your answer; it never asks twice in a row and never in unattended background jobs. Live status: Pending, Planning, Running, Waiting for approval, Completed, Failed. |
| **Domain specialists** | Career (resume, ATS, interviews, skill gaps), Business (plans, market and competitor research, marketing), Healthcare information, Finance education, Legal information and Content creation agents, plus Developer, Education, Data Science, Research, Personal Assistant, Automation, Cybersecurity and Quality Assurance. Health, finance and legal agents are information-only, say when to see a professional, and have no tools that act on the outside world. |
| **Safety notices** | A deterministic check (English and Hindi) puts emergency numbers (112 / 911 / 999) or crisis lines (Tele-MANAS 14416, 988, Samaritans 116 123) at the top of the answer for medical emergencies or self-harm, whatever the model does. Such requests are never held back by clarifying questions. |
| **Chat controls** | Answers stream token by token. **Stop** ends a run and keeps the partial answer; **Regenerate** replaces the last answer; **Copy**; **Export** as Markdown, JSON or print/PDF; 👍/👎 with an optional note. |
| **Learning from feedback** | Your notes on answers ("too long, use bullet points") are given to every agent in your later runs. *Analytics → Answer quality* shows satisfaction per agent. |
| **Languages** | English and Hindi interface. With Hindi selected, agents answer in Hindi and voice input / read-aloud use `hi-IN`. Strings not yet translated fall back to English. |
| **Accounts** | Registration and sign-in with Argon2 password hashing, 15-minute access tokens and rotating refresh tokens. **Two-step verification** with any authenticator app (TOTP + 10 recovery codes) and **Sign in with Google** (OpenID Connect + PKCE). The first account becomes admin. Each user's data is private to them. |
| **Customer support** | Problem detection from messages and system events, priority rules, consent-checked AI phone calls (Twilio) in 16 languages, browser test calls, evidence-based resolution, human handover, follow-ups and CSAT, plus an AI sales and booking call agent for every industry: catalog answers, lead scoring, visit booking, reminders, CRM sync (see *Customer support*). |
| **Automation & knowledge** | Workflow builder with schedules, parallel steps and approval checkpoints; Knowledge Ask with Web Search / Thinking / Deep Search; hands-free voice mode; agent performance charts. |
| **Public website** | Home, features, AI solutions, pricing, about, blog (admin-managed), docs, contact form (saved + admin inbox), privacy, terms and 404, each with its own URL, title, canonical link and structured data. |
| **ML Studio** | Train scikit-learn models on published datasets or your CSV, with held-out metrics vs a baseline, explained predictions, history and versions. |
| **SEO & analytics** | Metadata, Open Graph / Twitter cards, JSON-LD, canonical URL, `robots.txt` and `sitemap.xml` generated at build time. Optional Google Analytics 4 that loads only after the visitor accepts, and Search Console verification. |
| **Task Manager** | Queue many tasks at once. Independent tasks run **in parallel** (with a concurrency limit); chained tasks wait for their prerequisites and receive their results. Priorities, pause, resume, cancel and retry are supported, and the queue survives restarts. |
| **Live updates & notifications** | A per-user WebSocket pushes job status, run progress and notifications. The bell and toasts show completed or failed tasks and approval requests. |
| **Admin dashboard** | Database health and latency, worker load, model status, uptime and live connections. Manage users (roles, disable) and view the audit trail for all users. |
| **Privacy controls** | Users can delete their conversations, memory, tasks, jobs and notifications in one step. Changing a password signs out every other session. |
| **AI Chat** | Answers questions and reasons through problems, with conversation memory and history |
| **Voice assistant** | Speech-to-text and text-to-speech through the browser Web Speech API (Chrome/Edge) |
| **Coding agent** | Writes, saves, runs and tests code in your private sandboxed workspace; scans the code for security issues |
| **Research / Browser agents** | Searches the web (DuckDuckGo or Tavily) and reads pages; blocks requests to private or internal addresses (SSRF protection) |
| **Data Science agent** | Runs Python, read-only SQL on SQLite files, and CSV profiling |
| **File agent** | Lists, reads and writes workspace files; deleting a file needs approval |
| **Email agent** | Saves drafts freely; **sending needs approval** (SMTP) |
| **Scheduling agent** | Creates, lists and completes reminders |
| **E-commerce agent** | Answers from your store policies in the knowledge base, drafts customer replies, creates follow-up tasks |
| **Learning agent** | Tutors you with runnable examples and exercises |
| **Automation agent** | Breaks workflows into steps, with approval checkpoints |
| **Security agent** | Defensive only: scans for leaked secrets, injection risks, unsafe deserialization and weak crypto |
| **Parallel multi-agent orchestration** | The planner builds a dependency graph; independent specialists run at the same time (`MAX_PARALLEL_AGENTS`), dependent steps receive their prerequisites' outputs, every hand-off is a structured agent message, and a QA reviewer checks multi-agent output before synthesis |
| **RAG knowledge base** | Upload PDF, DOCX, XLSX, CSV, TXT, Markdown or HTML. Text is extracted, chunked and embedded; search is hybrid (BM25 + vectors, reciprocal-rank fusion) with numbered citations. Retrieved text is fenced as untrusted data (prompt-injection defence) |
| **Long-term memory** | Preferences and standing instructions you save are given to every agent; private and deletable |
| **Agent Center** | Live state, current task, model, runs, success rate and tokens for every agent; admins can disable agents and set a per-agent model |
| **Usage & costs** | Token usage from provider responses per day and per agent, with cost estimates from your configured prices |
| **Model layer** | Retries with backoff (429/5xx), optional fallback model, per-agent models, token metering, and a live health check for the chat and embedding models |
| **More specialists** | RAG, Frontend, Backend, Database, DevOps, QA Reviewer, SEO (real `seo_audit` tool) and NLP agents |
| **Home page** | Landing page with hero, feature sections, a gallery and a full-screen image viewer |
| **Command center** | Live orchestrator map, KPIs, activity feed and agent registry |

## Project structure

```
├── backend/                 Python · FastAPI
│   ├── app/
│   │   ├── main.py          app entrypoint, CORS, security headers, job-manager lifecycle
│   │   ├── api/             auth.py · routes.py · jobs.py (jobs, notifications, admin) · ws.py
│   │   ├── agents/          orchestrator.py (10-step engine) · registry.py (27 agents) · router.py · safety.py
│   │   ├── tools/           files · python_exec · web · data · productivity · knowledge · security_scan
│   │   ├── memory/          ingest.py (file extraction) · knowledge.py (chunking, embeddings, hybrid search)
│   │   ├── llm/             providers: OpenAI-compatible (incl. Ollama), Anthropic, demo
│   │   ├── security/        JWT + Argon2 auth · RBAC · rate limiting · tool permission policy
│   │   ├── services/        chat pipeline · jobs (concurrent queue) · events · notifications · approvals · audit
│   │   ├── models.py        SQLAlchemy models (every user-owned row has user_id)
│   │   └── config.py        all settings (from .env)
│   ├── migrations/          Alembic migrations (applied automatically on startup)
│   ├── tests/               235 pytest tests (support + voice, workflows, engine, streaming, MFA, OAuth, auth, isolation, jobs, RAG, API, tools)
│   └── Dockerfile
├── frontend/                React 18 · JavaScript (JSX) · Vite
│   ├── src/ views/ components/ lib/
│   └── public/images/       product imagery (WebP, 1600px + 800px)
├── desktop/                 Electron shell (sandboxed, auto-starts the local backend)
├── docker-compose.yml       API + web + PostgreSQL (+ optional Ollama)
├── render.yaml              cloud blueprint (API + static web + Postgres)
├── .github/workflows/ci.yml lint, tests, format check, frontend build, Docker builds
├── start-dev.ps1            one-command local start on Windows
└── start-dev.sh             one-command local start on macOS / Linux
```

## Quick start

You need **Python 3.11+** and **Node.js 20+**.

```powershell
# Windows
powershell -ExecutionPolicy Bypass -File .\start-dev.ps1
```
```bash
# macOS / Linux
./start-dev.sh
```

On the first run, the script creates the virtual environment, installs the dependencies and generates `backend/.env` with a random `JWT_SECRET`. It then starts the API and the web UI. Open http://127.0.0.1:5173 and **create the first account — it becomes the administrator**.

### Manual setup

```powershell
# 1. Backend
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1                    # macOS/Linux: source .venv/bin/activate
pip install -r requirements-dev.txt
Copy-Item .env.example .env                     # then set JWT_SECRET to a long random value:
python -c "import secrets; print(secrets.token_urlsafe(48))"
python run.py                                   # or: uvicorn app.main:app --reload --port 8000 (applies migrations)

# 2. Frontend (new terminal)
cd frontend
npm install
npm run dev                                     # http://127.0.0.1:5173 → create your account

# 3. Desktop app (optional)
cd frontend; npm run build; cd ..\desktop
npm install
npm start                                       # starts the backend automatically if it isn't running
```

API docs: http://127.0.0.1:8000/docs. Use **Authorize** with a token from `POST /api/auth/login`.

## Connect a language model

Without a model, the app runs in **demo mode**. The full pipeline (routing, jobs, events, persistence, UI) still works, but no answer is generated and no tool runs. To connect a model, set it in `backend/.env` and restart the API:

| Provider | Settings |
|---|---|
| **Ollama** (free, local, private) | `LLM_PROVIDER=openai` · `LLM_BASE_URL=http://localhost:11434/v1` · `LLM_API_KEY=ollama` · `LLM_MODEL=llama3.1` |
| **Anthropic** | `LLM_PROVIDER=anthropic` · `LLM_API_KEY=sk-ant-…` · `LLM_MODEL=claude-sonnet-5-5` |
| **OpenAI / OpenRouter / Groq / LM Studio** | `LLM_PROVIDER=openai` · `LLM_BASE_URL=…/v1` · `LLM_API_KEY=…` · `LLM_MODEL=…` |

**Live server (Render):** the model key is a dashboard secret, never in git. After putting `LLM_API_KEY` in `backend/.env`, run `powershell -ExecutionPolicy Bypass -File .\connect-ai-model.ps1` once: it copies the key to the `aamir-ai-api` service, redeploys and waits until `/health` reports `model_available: true`.

Tool calling needs a model that supports function calling. For example, `llama3.1` and `qwen2.5` on Ollama support it.

To let people pick a model in the AI Chat, list extra ones in `LLM_MODEL_CHOICES` (comma-separated, same provider), for example `LLM_MODEL_CHOICES=gpt-4o-mini,gpt-4o`. With Ollama, every installed model is offered automatically. A chat request can only name a model from that list; anything else falls back to the default.

## AI Chat

The chat (**Workspace**, `/app/workspace`) has its own design system (violet + cyan, dark and light palettes, scoped to `frontend/src/views/ai-chat.css`): a collapsible chat sidebar, a header with the model selector, a welcome screen for new chats and a floating composer. The live agent trace is optional (header menu). Below 1100 px the sidebar becomes a drawer; on phones the attachment, tools and mode menus and every dialog become bottom sheets.

| Area | What works |
|---|---|
| Sidebar | New chat; search (titles and message text); **Recent** grouped by Today / Yesterday / Previous 7 days / Previous 30 days / Older with a one-line preview of each chat's latest message; **Pinned**; **Projects** (file any chat under a project with "Move to project"); **Saved responses**; **Archived**. Per chat: rename, pin, move to project, archive / restore, export (.md, .txt, .json), delete (confirmation dialog). Profile menu: account settings, AI preferences, usage, keyboard shortcuts, help |
| Header | Click the title to rename; **model selector** grouped into Smart Auto, Advanced, Fast, Reasoning, Vision, Local and Custom — only models the server really offers (`GET /api/chat/capabilities`), with live status; new chat, **share** (read-only link), export (PDF, Markdown, TXT, JSON), more (trace, settings, shortcuts, clear conversation) |
| Welcome | Animated SVG orb, four feature cards (Ask / Create / Analyze files / Write code), "pick up where you left off" with your real recent chats, and eight starting points (`frontend/src/lib/chatSuggestions.js`). Cards fill the composer, turn on the matching answer mode and, for file cards, open the file picker |
| Composer | Enter to send and Shift+Enter for a new line (configurable); grows as you type; **+** menu (file, image, audio, video, camera, record); **Tools**; **answer mode**; dictation; voice conversation; send / stop. Drag and drop, paste images, up to 5 attachments with real upload progress (%), preview, play, retry on failure and remove. **Quick actions** for what is attached (describe / OCR / list objects / compare images, transcribe / summarize / translate audio, summarize / timeline video, summarize / compare documents, analyze data) |
| Attachments | **Documents:** PDF, DOCX, PPTX, XLSX, CSV/TSV, TXT, MD, JSON, HTML, XML, RTF (.doc/.xls/.ppt give a "save as" hint). **Images:** text read on the device (OCR), objects detected on the device (MediaPipe EfficientDet-Lite0, can be turned off), plus a description when a vision model is connected. **Audio:** MP3, WAV, M4A, AAC, OGG, FLAC, WEBM. **Video:** MP4, MOV, WEBM, MKV/AVI when the browser can play them |
| Audio and video | Transcribed **on your device** with Whisper (transformers.js in a Web Worker), with `[mm:ss]` timestamps. Video frames are also read across the clip. The transcript is saved to the knowledge base and attached, so follow-up questions use it too. The media file itself is never uploaded |
| Answer modes | Auto, Instant, Deep reasoning, Research, Coding, Learning, Creative, Data analysis, Document analysis, Vision, Agent — plus Deep research, Mathematics, Homework, Business, Troubleshooting, Problem-solving, Personal assistant, Document creation, Translation, Diagram, Code execution. Each sends `mode` with the message and changes the orchestrator's instructions (`backend/app/services/chat_context.py`) |
| Tools | Web search, deep research, file analysis, image generation, data analysis, code execution, document creation (and slide decks), translation, math solver, voice tools, diagram generation, study tools (quiz, flashcards), knowledge base on/off, read answers aloud. A tool is enabled only when `GET /api/chat/capabilities` reports its integration; otherwise it is locked and shows the setup step (image generation has no provider yet) |
| Answers | Markdown with tables, task lists, callouts and syntax-coloured code (copy and download); LaTeX math via KaTeX; Mermaid diagrams; ` ```chart ` JSON rendered as bar or line charts; **source cards** for the links an answer cites. KaTeX and Mermaid load only when an answer needs them, and run in safe modes (`trust:false`, `securityLevel:'strict'`) |
| Answer actions | Copy, read aloud and stop, regenerate, like / dislike (with a note), share, **save**, continue, improve, make shorter or longer, explain simply, translate (23 languages), download as Markdown or TXT, print or save as PDF. Edit and resend your last question. Timestamps on every message |
| Activity | The "thinking" line only reports real run events: reading attachments, the tool in use (searching sources, running code, reading your documents…), agents working, reviewing, writing. Esc stops generation |
| Sharing | `POST /api/conversations/{id}/share` creates an unguessable read-only link (`/share/<token>`, no sign-in, rate-limited, no ids or owner returned); `DELETE` turns it off immediately |
| Settings | **Appearance:** theme (dark, light, system, JARVIS), chat accent colour, text size, message density, starting points, trace. **AI:** default model, default mode, response style, length, language, Enter behaviour, knowledge base, object detection. **Voice:** auto-read, voice, speed, microphone choice and test, speech-to-text model. **Privacy:** memory review, stored files, delete all chats, delete saved responses, reset settings |
| Shortcuts | Ctrl/⌘+Shift+O new chat · Ctrl/⌘+Shift+S chat list · Ctrl/⌘+Shift+L focus the message box · Ctrl/⌘+Shift+; copy the last answer · Esc stop |

Speech-to-text runs on ONNX Runtime WASM, which is **self-hosted** under `/ort/` (like Tesseract under `/tesseract/`) because the Content-Security-Policy blocks CDN scripts. The Whisper weights download once from huggingface.co (about 40 MB for tiny) and are cached by the browser.

## Concurrent tasks

Submit tasks in the **Task Manager** or through the API:

```http
POST /api/jobs/batch
{ "jobs": [
    { "title": "Backend",  "prompt": "Build a FastAPI todo API",  "agent": "coding" },
    { "title": "Frontend", "prompt": "Build a React todo UI",     "agent": "coding" },
    { "title": "Docs",     "prompt": "Write a README for both",   "depends_on": ["$0", "$1"] } ] }
```

- Backend and Frontend run at the same time. Docs starts only after both have completed, and their results are passed to it as input.
- `JOB_MAX_CONCURRENCY` (default 3) caps how many jobs run at once per API process.
- Priorities run from 1 (highest) to 9 (lowest).
- Failed jobs are retried up to `JOB_MAX_ATTEMPTS` times. If a job fails or is cancelled, the jobs that depend on it fail with the reason.
- Jobs are claimed with a conditional database update, so no job runs twice, even with several API replicas on one database.
- On a restart, interrupted jobs go back into the queue.
- `POST /api/jobs/{id}/action` takes `cancel`, `pause`, `resume` or `retry`. Live status arrives on `/ws/events`.

The queue runs in-process on asyncio, with its state in the database. To scale across many machines, the executor can move to Celery or Dramatiq workers on Redis; the `JobManager` interface is deliberately small to allow that.

## Sign-in, verification and one-time codes

- **Email verification.** New accounts verify their email with a one-time code before they get a session. In development without SMTP, the code is written to the backend log (look for `DEV ONLY`). That console provider is refused in production, so a deployment needs `SMTP_*` settings. Accounts that existed before this feature count as verified.
- **Sign in with a code** (no password) and **forgot password**, by email, SMS or WhatsApp. SMS and WhatsApp go to a phone number the user has verified in **Profile → Mobile number**.
- **Providers:** SMTP for email, **Twilio** or **MSG91** for SMS, and the **WhatsApp Business Cloud API** (an approved authentication template) for WhatsApp. All settings are in `backend/.env.example`.
- **Protections:**
  - Codes come from a CSPRNG and only an HMAC of each code is stored.
  - Codes expire (10 minutes by default) and work once. Five wrong guesses lock a code; resending doesn't reset the count.
  - There's a 60-second resend cooldown and a limit of 5 codes per address per hour, plus per-IP rate limits.
  - Sign-in and reset responses never reveal whether an account exists.
- **Delivery status** is taken from the provider's response and updated by signed webhooks: Twilio `X-Twilio-Signature`, and Meta `X-Hub-Signature-256` plus the verify-token handshake. Set `PUBLIC_API_URL` to enable them. A failed delivery is shown as a failure with the provider's own error, never as a success.

What depends on your accounts: email needs an SMTP account. SMS needs a Twilio or MSG91 account, and sending to Indian numbers needs DLT registration of the sender and template. WhatsApp needs a Meta Business account, a verified WhatsApp number and an approved authentication template. The integrations are tested against each provider's documented request format with mocked responses; they have **not** been run against live accounts.

### Roles

| Role | Can do |
|---|---|
| **Super Admin** | Everything, including granting or removing Admin and Super Admin. The first account and the earliest existing admin get this role. |
| **Admin** | Manage users (non-admin roles, enable/disable), system status and the full audit log, agents, models and MCP |
| **Developer** | MCP servers and tool permissions, per-agent models and model checks, agents |
| **Agent Operator** | Enable or disable agents |
| **User** | Use the platform with their own private data |

Every rule is enforced on the server (`backend/app/security/rbac.py`). The UI hides only what your role can't use. Nobody can change their own role or disable their own account.

## Public website

Visitors who aren't signed in see a public website instead of the sign-in screen.

- **Pages:** `/` (home), `/features`, `/solutions`, `/pricing`, `/about`, `/blog` (search, tag filter, pagination), `/blog/<slug>`, `/docs`, `/contact`, `/privacy`, `/terms`, and a real 404 page.
- **Sign-in pages:** `/login`, `/register`, `/forgot-password` and `/reset-password`.
- **The app:** lives under `/app/<section>`, so every section has its own address and Back/Forward works. The desktop app still opens straight into the app.
- **Live numbers:** marketing pages show real counts from `GET /api/site/facts` (agents, tools, languages), never hard-coded numbers.
- **SEO:** every page sets its own title, description, canonical URL and Open Graph tags. Inner pages also carry breadcrumb JSON-LD, and blog articles carry `BlogPosting` JSON-LD. Error pages are `noindex` with no canonical URL.
- **Sitemap:** the build writes `sitemap.xml` with every public page (when `VITE_SITE_URL` is set). `robots.txt` keeps crawlers out of `/app`.
- **Contact form:** saved in the database, with a hidden honeypot field against bots and 5 messages per minute per network. Only a one-way hash of the sender's IP address is stored. Users with the `content.manage` permission (Admin, Super Admin) are notified.
- **Website content (in-app, admins):**
  - Write Markdown blog posts with a preview, then publish or unpublish them. Drafts are never public.
  - Work through the contact inbox: new → read → replied → archived.
  - New installations start with one published, factual introduction post.
- **Review the legal pages first:** *Privacy* and *Terms* describe what this software actually stores. Check them against your own business before publishing; they are not legal advice.

## ML Studio (machine learning)

**ML Studio** in the sidebar trains real scikit-learn models.

- **Data:** four published datasets with citations (Wisconsin breast cancer, diabetes progression, wine, iris), or your own CSV of up to 5 MB and 50,000 rows. The medical datasets are marked educational only.
- **Explore before training:** column types, missing values and distributions.
- **Pipeline:**
  - Missing values are filled (median for numbers, most frequent for categories).
  - Numbers are scaled, and text categories are one-hot encoded.
  - Algorithms: logistic or linear regression, ridge, random forest, gradient boosting.
- **Honest evaluation:**
  - Metrics are measured on a 20% held-out test split the model never saw, plus 5-fold cross-validation.
  - They are shown next to a naive baseline: always guess the most common class, or always predict the average. The UI warns when a model doesn't beat the baseline.
  - Classification shows accuracy, precision, recall, F1, ROC AUC and a confusion matrix. Regression shows R², MAE and RMSE.
  - Permutation importance shows which inputs matter most.
- **Predictions:**
  - Inputs are validated, and each result comes with a per-input "what if this were typical" explanation and confidence scores.
  - You are warned about inputs outside the training range or categories never seen in training.
  - Every prediction is kept in a history.
- **Versions and monitoring:** **Retrain** creates a new version with the same settings. Each model shows how many predictions it made and how often inputs looked unusual.
- **Windows note:** Windows *Smart App Control* can block newly released NumPy/SciPy builds (`DLL load failed … Application Control policy`). Established builds worked here (NumPy 2.3, SciPy 1.16, scikit-learn 1.7). If ML Studio reports that scikit-learn is unusable, install those versions. Linux, Docker and CI are not affected.

## Weather tool (free API)

The AI Assistant and the Personal Assistant can call `get_weather` (current conditions and a 3-day forecast) through **Open-Meteo**, which needs no API key.

- Results are cached for 15 minutes, failures are reported clearly, and every answer credits Open-Meteo (CC BY 4.0).
- **Licence:** Open-Meteo is free only for **non-commercial use** (under 10,000 calls a day). For commercial use, set `OPEN_METEO_API_KEY` from a paid plan, or set `WEATHER_ENABLED=false`.

## Customer support: problem detection and AI voice resolution

**Customer support** in the sidebar turns Autopilot into an AI support team for your business. It detects customer problems, prioritises them, calls customers who gave consent, talks naturally in Indian English or Hindi, and resolves cases with evidence.

**How a case flows.** Every step is written to the case timeline with the agent that did it, so every case has a traceable lifecycle.

1. **Detection.** The Problem Detection Agent reads messages you paste, website forms, WhatsApp or email text, and events from connected systems (`POST /api/support/ingest`, authenticated with the workspace key in `X-Support-Key`).
   - Rules cover event types (`payment.failed`, `delivery.delayed`, `otp.delivery_failed`, `security.suspicious_login`…) and English, Hindi and Hinglish phrases. A configured model refines the result.
   - Negative sentiment alone never opens a case. A report about a problem that is already open updates that case and raises its priority.
2. **Analysis.**
   - The Sentiment, Customer Intelligence and Root Cause agents add context.
   - The Research Agent searches your knowledge base for a suggested solution. When nothing relevant is found, it says so.
   - Priority (critical, high, medium or low) comes from defaults plus your rules in *Support settings*.
3. **Resolution Agent.** *Investigate* checks your business systems connected through MCP (orders, payments, couriers, CRM). Only lines the tools return are recorded as evidence. Refunds, cancellations and account changes are never performed by this step.
4. **Voice Calling Agent.**
   - Before every dial it checks consent: voice consent with a recorded source, not opted out, not on DND, inside the calling window, and under the daily cap.
   - Calls outside the window are moved to the next window. "No answer" and "busy" are retried up to the configured limit.
5. **Conversation.**
   - The agent says it is an AI at the start of every call, asks one question at a time and uses only the case evidence and your knowledge base.
   - It always honours these phrases, whatever the model says:
     - "Stop calling me": recorded immediately, and every scheduled call is cancelled.
     - "I want a human": transfer to your human line, or escalation.
     - "Call me later" and "I don't want to continue".
     - "Hindi mein baat karo" (switch to Hindi).
   - Missing or contradictory policy leads to escalation, never a guess.
6. **QA and follow-up.**
   - A case becomes *resolved* only when the customer confirms it on the call (with a 1–5 satisfaction score) or a team member records the evidence.
   - A call ending never closes a case. *Closed* needs a resolved case and a person.
   - The Follow-up Agent reminds you 3 days later.
7. **Human Escalation Agent.** The handover includes:
   - the customer (with masked number)
   - a summary and the evidence
   - the transcript and the actions already tried
   - the reason for escalating and the recommended next step

**Pages.** *Support overview* (KPIs, the priority queue and a message checker), *Cases*, *Customers* (contact details, consent, opt-out and data deletion), *Call center* (live status, transcripts, summaries) and *Support settings*.

**Test without a phone line.** On any case, *Test call in browser* runs the same conversation engine. Answer by microphone or by typing, and the agent speaks through your speakers. This is how to rehearse calls before buying a number.

**Phone calls (Twilio).**

1. Set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_VOICE_NUMBER` and an **https** `PUBLIC_API_URL`.
2. For inbound calls, point the number's *A call comes in* webhook to `<PUBLIC_API_URL>/api/voice/twilio/inbound` and enter the number in *Support settings*.
3. Speech recognition uses Twilio `<Gather input="speech">` in `en-IN` or `hi-IN`. Speech uses neural voices (`VOICE_EN`, `VOICE_HI`).
4. Every webhook is verified with `X-Twilio-Signature`. A call shows *connected* only when Twilio reports it.
5. Calling Indian numbers needs India calling on your Twilio account and the applicable TRAI/DLT registrations. Exotel and other Indian providers are not integrated yet; the provider code is isolated in `backend/app/support/telephony.py`.

**Compliance support.**
- Consent source and timestamp, channels, recording consent, DND and opt-out are stored for each customer.
- Opt-outs are permanent until fresh consent is recorded.
- Phone numbers are masked in lists, and viewing a full customer record is written to the audit log.
- *Delete data* removes a customer's personal data and call transcripts, and anonymises their cases.

These controls help you follow DPDP and TRAI rules, but they don't replace legal advice for your use case.

### AI call agent for every type of call (leads, bookings, follow-ups)

The same voice agent also runs **sales and booking calls**, configured by an **industry playbook** and a **call type**:

| | |
|---|---|
| Industries | Real estate · Healthcare / clinic · Education / coaching · Automobile dealer · Hotel / restaurant · Salon / spa · Insurance / finance · Retail / e-commerce · Any business |
| Call types | Support case · Enquiry (answer, qualify, book) · Booking · Follow-up · Appointment reminder · Feedback survey |
| Languages | English, Hindi, Tamil, Telugu, Marathi, Bengali, Gujarati, Kannada, Malayalam, Punjabi, Urdu, Spanish, French, German, Arabic, Portuguese (“speak in Tamil” switches) |

What it does on a call, 24/7:
- **Answers price and availability questions** from *Catalog & pricing* (projects, properties, services, models…, editable or imported from CSV; “85 lakh” / “1.2 crore” understood). It never invents a price: anything not in the catalog is passed to your team.
- **Qualifies the caller** with the playbook's questions (real estate: area, flat/villa/BHK, budget, timeline, home loan, self-use or investment) and scores the lead 0–100: hot / warm / cold.
- **Books the visit / appointment / test drive** from natural speech (“Saturday 11 am”, “kal shaam 5 baje”) after the caller confirms, and queues a **reminder call** the day before.
- **Sends the details by SMS or email** only after the caller says yes, and only promises it when SMS (`TWILIO_FROM_NUMBER`) or SMTP is configured; otherwise it says your team will send them and flags the lead.
- **Follows up warm leads** automatically after *N* days (Support settings), through the same consent, DND and calling-window rules.
- **Syncs your CRM**: every new/updated lead and booking is POSTed as JSON to your webhook (HubSpot, Zoho, Salesforce via Zapier/Make, or your API) with `X-Autopilot-Signature: sha256=<HMAC of the body>`; the secret is stored encrypted, the URL must be public https.
- **Works without an AI model** (rule-based understanding); with a model the replies are more natural, but prices still come only from the catalog.

Safety is shared with support calls: AI disclosure in the greeting, “stop calling” opt-out, human transfer, call-back-later, and an inbound caller with an open support case always gets support. Screens: **Leads & bookings** (funnel, test calls, leads, bookings) and **Catalog & pricing**; settings under *Support settings → AI call agent*. API: `/api/support/catalog`, `/leads`, `/appointments`, `/crm/test`; calls take `purpose` (`sales`, `booking`, `follow_up`, `reminder`, `survey`).

## Themes, phone layout and JARVIS states

- **Themes:** Light, Dark, **JARVIS** (holographic: deep navy #080D18, cards #111B2B, cyan #00D9FF, blue #4285F4, purple #8B5CF6, Google-style status colours) and **Auto** (follows the device). Pick it from the theme menu in the top bar or in Settings; it is remembered per browser.
- **Phones (under 760px):** a rounded search pill with voice search (mic) at the top, and a bottom navigation bar (Home, Chat, a raised JARVIS button, Tasks, Menu); the floating JARVIS panel sits above it. iOS: visible-height layout (`dvh`), no zoom on focus, safe-area insets.
- **JARVIS states:** IDLE, LISTENING, THINKING, PROCESSING (answer takes over 1.2 s), EXECUTING (running actions), SPEAKING, COMPLETED, ERROR, each with its own colour and motion on the console core and the Command Center reactor.
- **No dead buttons:** a browser audit inspects every visible button and link on all 60 app screens for a real handler (2026-12-02: 5,245 checked, 0 dead).

## Command Center and Control Center

Two connected pages in the sidebar (under Workspace).

**Command Center**: one command, typed or spoken, becomes a real operation.
- **Control commands** run on the real task queue, and every one is logged in the execution timeline:
  - “stop everything” cancels active tasks and the current answer.
  - “pause all” / “continue the previous task” pause and resume queued work. Continue also retries the last unfinished task, or reopens the last conversation.
  - “retry failed”, and “what’s running?” for status.
  - “remind me to … tomorrow at 9 am / in 20 minutes” creates a reminder.
  - “open the control center” goes to a page.
  - “… in the background” queues a background task.

  The parser strips the wake word, tolerates typos in short commands (“stpo”) and understands a few Hindi words (रोको, जारी).
- **Everything else** goes to the multi-agent orchestrator, which plans the work, picks agents and tools, and asks for approval before risky actions. The answer streams in, with the agents involved shown.
- **Voice** (Web Speech API in Chrome, Edge and Safari):
  - Push-to-talk (Ctrl+Shift+Space) or hands-free mode with a wake word (default “jarvis”), plus a live transcript.
  - Spoken replies, which stop the moment you start talking. Choose English (India/US/UK) or Hindi.
- **Dashboard:** running, queued, completed and failed tasks with per-task controls, the execution timeline, background worker status and recent conversations. Press `/` to focus the command bar and `Esc` to stop.

**Control Center**:
- **Execution:**
  - Pause, resume, stop, retry and **restart** (a fresh copy of a finished task) for each task, plus bulk pause / resume / cancel / retry.
  - **Emergency shutdown** (admins): cancels running tasks for everyone, keeps queued work queued, and blocks the task queue, workflow scheduler, support worker and social publisher until resumed. It stays on after a restart and is logged and notified.
- **Agents:** start/stop each agent, plus its runs, success rate, tokens and current task. The **Agent Builder** creates custom agents from a role prompt, routing keywords and a subset of existing tools, under the same safety rules and approval gates as the built-in agents.
- **Automations:** enable, disable or run workflows now.
- **System:**
  - Health: database latency, model, and real CPU / memory / disk via psutil. It says so when metrics are unavailable.
  - **Background worker heartbeats:** a worker is only shown as running if it reported recently.
  - **Circuit breakers:** LLM calls fail fast after repeated failures, so a configured fallback model takes over; admins can reset them.
  - Integrations, per-user limits (active and daily background tasks), voice settings, and links to memory, notifications, tool permissions and the system log.

## Cyber Command (authorized security testing, SOC and labs)

A dark SOC-style module under **Cyber Command** in the sidebar (and the red **⚡ HACK** button in the top bar).
Everything shown comes from real checks — nothing is simulated, and a tool is only "installed" if its binary was found.

| Centre | What it does |
|---|---|
| Command Center | Live topology of your targets/hosts/services, critical incidents, posture trend, alerts, AI command bar (text + voice) |
| ⚡ HACK | 14 operations → configure → scope review (target, owner, authorization, allowed hosts, tools, intensity, time limit) → confirm → live console with Pause / Resume / Stop / Cancel / Retry / Emergency Stop |
| Network map | Force-directed / tree / radial map (pan, zoom, drag) with a Device List and Threats panel (last seen, MAC, IP, search/sort/filter) |
| Devices | Consent-based enrollment: the owner runs the visible, read-only agent (`backend/app/cyber/agent/aamir_agent.py`, stdlib only) with a one-time token; OS, CPU/RAM/disk, software inventory, firewall, listening ports, posture checks. "Enroll this server" for the API host. No remote commands, ever |
| Vulnerabilities | Findings prioritised by severity + linked CVEs; live CVE/CVSS from the NVD API and the CISA KEV catalogue (cached; optional `NVD_API_KEY`) |
| Incidents | Detect → Analyse → Contain → Respond → Recover → Closed with playbooks (exposure, malware, phishing, brute force), checklist, timeline, evidence |
| Command library | 47 reference commands with syntax, parameters, example, expected output, OS, risk class and permission (never executed) |
| SOC monitor | psutil host telemetry, listening services, connections, processes, ARP cache, sign-in activity, event timeline |
| Targets & scope | Loopback (auto), private networks (written authorization + admin approval), internet hosts (token at `/.well-known/aamir-ai-verify.txt`) |
| Tool center | ~47 tools (Nmap, ZAP, Trivy, YARA, Wazuh…) with detected path/version, install commands and safe configuration |
| Terminal | Allowlisted, scope-checked commands (`help` lists them) — not a host shell; multiple sessions, history, Tab completion |
| Lab center | Juice Shop / DVWA / WebGoat / Ubuntu / Kali containers (Docker or Podman) bound to 127.0.0.1 + analysis toolkit |
| Academy & intel | 15 lessons, 10 CTF challenges (flags checked server-side), MITRE ATT&CK coverage from your findings |
| Reports | Findings with evidence, confidence, ATT&CK, remediation; HTML (print to PDF), CSV, JSON; retests |
| Control | 15 scoped agents, running jobs, security policy (admin), emergency shutdown |

Every Cyber Command page has an **Operations** menu: pause all / resume all, emergency stop, **lock session** (password
re-check on the server) and **kill all sessions** (revokes every refresh token).

Checks run in Python (TCP connect audit with banners, TLS/certificates/legacy protocols, security headers, cookies,
CORS, sensitive-file exposure, OpenAPI/auth checks, reflected-input and SQL-error detection at deep intensity, static
malware/forensic analysis, log and phishing analysis). `nmap`, `clamscan` and `yara-python` are used automatically
when installed. Safeguards: every host is re-resolved before contact (DNS-rebinding protection), out-of-scope redirects
are refused, requests are paced per intensity, runs have time limits and a concurrency cap, the platform-wide emergency
stop also halts assessments, and every action is in the audit log.

Settings: `CYBER_ALLOW_LOCAL_TARGETS` (default `true` — **set `false` on a shared/hosted server** so users cannot probe
the server's own ports), `CYBER_MAX_CONCURRENT` (3), `CYBER_LAB_RUNTIME` (`docker`). On `ENVIRONMENT=production`, server
processes/connections in the SOC view are shown to admins only.

## JARVIS (local-first voice assistant)

**JARVIS** (sidebar, top of Workspace) is a personal assistant that runs on your own machine first. It combines the
ideas of [OpenJarvis](https://github.com/open-jarvis/openjarvis) (Stanford Hazy Research, Apache-2.0) with the features
common across the open-source projects under [topics/jarvis-ai](https://github.com/topics/jarvis-ai), plus the
presentation maker, GitHub search and clap detector of [JARVIS-MARK5](https://github.com/Likhithsai2580/JARVIS-MARK5)
(MIT). It is a native re-implementation on this stack; no third-party code was copied.

| Feature | How it works |
|---|---|
| Command Center | The default JARVIS view: a holographic workshop HUD. Live telemetry of the machine running the API (CPU per core, memory, disk, network rate, battery, uptime), engine status, the task command center (pause / resume / cancel / retry background jobs), JARVIS activity feed, alerts (approvals, monitors, stalled workers, notifications) and the emergency stop (admins). Command bar and mic drive the same JARVIS console. Data: `GET /api/jarvis/hud`, polled every 2.5 s |
| Multi-task commands | “Open YouTube, weather in Delhi and research fusion power” is split into independent tasks that run in parallel (instant skills, deep research, or the model), each with its own status, timing and trace; one failure never sinks the others, duplicates are dropped. Phrases like “Tom and Jerry” stay one request |
| Computer control (opt-in, your PC only) | Set `JARVIS_ALLOW_COMPUTER_CONTROL=true` in `backend/.env` and run the backend on your own computer. Then JARVIS can open allow-listed apps from the browser (Calculator, Notepad, File Explorer, Paint, Task Manager, Settings, browser, VS Code; no shell), list and search Downloads, Documents and Desktop (“show my downloads”, “find invoice on my computer”), and tidy Downloads into category sub-folders (“organize my downloads”): it shows the plan, moves only after you say yes / thumbs up, never deletes or overwrites, skips partial downloads, and “undo” puts everything back (journal in `backend/data/jarvis_undo`). Requests from any other machine get 403, so a hosted server never touches files. Endpoints: `/api/jarvis/computer/*` |
| PC Intelligence (your PC only, read-only) | JARVIS tab **PC Intelligence**: hardware and Windows details (model, CPU, RAM modules, GPU and video memory, drives and their health, BIOS, audio devices, cameras), live CPU / memory / GPU / system drive / network / battery, the busiest programs (grouped by name), a ranked “what's slowing it down” analysis (each finding labelled measured, estimate or suggestion), 1 h to 7 day history charts (one sample a minute, kept 7 days), and startup apps, installed apps, open windows, network and Wi-Fi, recent Windows errors, services, developer tool versions and temperatures (when Windows exposes them). Ask in words: “understand my PC”, “what is slowing down my computer?”, “which app uses the most memory?”, “is Git installed?”, “what errors happened recently?”. Answers are measured, never generated. On by default (`JARVIS_PC_INSIGHT`, `JARVIS_PC_SAMPLE_SECONDS=60`) but it only answers this same machine and switches itself off on hosted servers (Render, Heroku, Cloud Run, Vercel), where JARVIS says it can't see your PC instead of describing the server. On the hosted site, the page reads your PC through the **PC bridge** instead (see below). Nothing is closed, changed or deleted. Endpoints: `/api/jarvis/pc/*` |
| Honest limits | Requests JARVIS can't do yet (read your email, delete or rename files, move the mouse) get a plain “not connected yet” answer instead of a made-up result |
| Local-first engines | Auto-detects Ollama (`JARVIS_OLLAMA_URL`, default `http://127.0.0.1:11434`) and answers on-device; the platform's cloud model is only a fallback. Policies: local first / local only / cloud only. Every answer shows engine, model, latency, tokens and cost ($0 on-device) |
| Learning loop | 👍/👎 on answers are stored as traces. If ≥3 rated local answers in a category are mostly 👎, that category routes to the cloud first; good ratings route it back |
| Instant skills | Time/date, open websites and app pages, play on YouTube, Wikipedia, weather, Google News headlines, dictionary, safe calculator, jokes, system status, timers, reminders, coin/dice — no model needed. In the desktop app: open allow-listed PC apps (Calculator, Notepad, Explorer, Paint, Task Manager, Settings, browser) |
| Voice | Natural neural male voice (`edge-tts`, Microsoft's online neural voices) played through a Web Audio chain: clarity EQ → per-sentence loudness normalization → volume 0–100% × boost (Normal 1× / Loud 1.8× / Max 2.8×) → compressor → limiter, so it is loud and never clips. Five personalities (Professional, Deep, Natural Indian-English, Command, Calm), Hindi voice for Hindi replies, speed/pitch, speaker selection, sentence-by-sentence prefetch for a fast start. Falls back to the on-device browser voice when the service is unreachable or when you choose it (the neural voice sends the spoken text online). Push-to-talk or hands-free “Hey Jarvis”; barge-in |
| Voice center | Live mic / listening / processing / speaking / engine status, real-time waveform, test, interrupt, mute, microphone check, wake word, language — saved per user |
| Intelligence | Long-term memory you control (“remember that …”, “what do you remember about me”, “forget …”; also on the Memory page), answers grounded in your knowledge base with citations, conversation continuity across reloads, smart routing (complex tasks → stronger cloud model when configured), replies in English, Hindi or Hinglish to match you |
| Skills | agentskills.io `SKILL.md` files installed from GitHub or pasted; applied when a request matches. Instructions only — bundled scripts are never run |
| From JARVIS-MARK5 | **Presentations**: “make a presentation about solar energy” → a themed 16:9 PowerPoint (.pptx) downloads; the outline comes from the local-first model, or from the Wikipedia article when no model is available (`POST /api/jarvis/presentation`). **GitHub search**: “search GitHub for …” → top repositories by stars (public API, no token). **Clap to wake**: clap twice to start listening; detection runs in the browser on the microphone level, nothing is recorded |
| Agents | Morning briefing (date, weather, reminders, security, monitors, headlines; read aloud; optional daily notification), deep research (3 searches → read pages → answer with [n] citations), monitors (page change / keyword / uptime, alerts in notifications) |
| Doctor | Checks local and cloud engines, search, weather, news, Wikipedia, the background worker, disk space and the emergency stop |

Quick start for the local brain: install [Ollama](https://ollama.com), then `ollama pull qwen2.5:1.5b` (small) or
`ollama pull llama3.2`. `JARVIS_WORKER_SECONDS` (default 60) runs monitors and the scheduled briefing.

## ALTRON (AI intelligence core)

ALTRON is its own page in the app, at `/altron` (it opens `/app/altron`). It uses the same sign-in as the rest of Autopilot, but keeps its own voice settings, conversations, memory and activity log. The button is pinned in the main menu.

| Group | Pages |
|---|---|
| ALTRON | Intelligence Core, Super Brain, AI Conversation, Voice Intelligence |
| This PC | PC Intelligence, Application Manager, File Intelligence, Browser Intelligence, System Monitor |
| Work | Automation Center, AI Agents, Knowledge Base, Memory Center, Inbox, Social media, Eyes |
| Control | Activity Logs, Security Center, Settings |

Automation, agents and the knowledge base are the app's own engines shown in ALTRON's colours, so a workflow or document made in one place is there in the other.

**Super Brain** (`backend/app/jarvis/super_brain.py`) is the layer around the AI model. It uses plain code and makes no model call of its own.

- Before the answer, it reads the tone, urgency and wanted length from the words of the request. The tone is a guess that only changes how ALTRON answers.
- It adds the matching notes, and the saved project when you say “continue my project”. Save one with “remember my project is …”.
- It looks for habits in the activity log and suggests an automation. It never runs a suggestion by itself.
- The Super Brain page shows the ten steps of the last request as they were recorded.

**Automations from a sentence:** “create an automation that organizes my downloads every evening” shows a plan and waits for your yes. Tidying Downloads or the Desktop and the PC check run on the PC itself while the API is running (`pcdaily.py`); everything else becomes a workflow for the agents. Every day, every few hours or days, and every week are possible. Chosen weekdays and months are not.

**Set up**

1. Install and start the app as in [Quick start](#quick-start). The database tables (`altron_settings`, `altron_chats`, `altron_turns`, `altron_memories`, `altron_log`, migration `0043_altron`) are created when the API starts.
2. [Connect a language model](#connect-a-language-model). Direct orders such as “open VS Code” or “volume 40” work without one; conversation does not.
3. To let ALTRON act on your PC, set `JARVIS_ALLOW_COMPUTER_CONTROL=true` in `backend/.env` and restart the API. Then choose what it may do in **Security Center**. PC control works on Windows only.
4. On the hosted site, also install the [PC bridge](#pc-bridge-pc-intelligence-on-the-hosted-site). After an update, restart the bridge (or sign in to Windows again) so that it has the new routes.
5. Open `/altron` in Chrome or Edge, allow the microphone and say “Hey ALTRON”. It listens for its name only while the page is open and **Always listen** is on.

ALTRON adds no environment variables of its own. Gmail and social accounts are connected in the app.

**Managing the pages by voice:** these orders need no AI model (typing them works too).

| Say | What happens |
|---|---|
| “What can I say” | Shows the list of orders; each one can also be pressed |
| “Press refresh”, “press change network” | Presses that button; words beside it tell equal buttons apart |
| “Show numbers”, then “seven” | Numbers every button on the screen, the open page first |
| “Write my office opens at 9 in something to remember” | Fills that box. Password boxes are refused |
| “Turn off use my memory in answers” | Flips that switch |
| “Go to files”, “next page”, “scroll down” | Moves around |
| “Connect Telegram”, “connect Gmail” | Opens the form. You paste the key or app password yourself |

Buttons that send, publish, remove or stop something, and everything on the Security page except stopping, ask for a yes first. The browser opens a file or screen chooser only after a real click.

**What asks first:** closing programs, changing a running project, switching radios off, restarting or shutting down, and anything that sends, publishes, buys or deletes. Terminal commands come from a fixed list. **Stop everything** ends the running steps and cancels your own background tasks; **Emergency stop** in Security Center also stops the agents. Switching ALTRON off there makes the server refuse its requests until you switch it on again.

**API:** `/api/altron/*` (settings, status, live, brain, stop, chats, memories, automations, read-file, log, page), documented at `/docs`.

**Test and build**

```powershell
cd backend; .\.venv\Scripts\python -m pytest -q tests/test_altron_core.py tests/test_super_brain.py tests/test_jarvis_pcdesk.py
cd ..\frontend; npx vitest run altron; npm run build     # production files in frontend/dist
```

## Travel & bookings

**Travel & bookings** in the sidebar works through the loop understand → search → compare → authorise → book → verify → track.

- **Flights:**
  - Live offers come from **Duffel**, a licensed airline booking API, with the airline's total price (fare + taxes), baggage, refund and change rules.
  - Results are ranked **cheapest / best value / premium / fastest**.
  - Booking re-checks the live price, then waits for your approval of the exact amount. The booking is CONFIRMED only after the airline PNR and e-ticket numbers are read back.
  - Cancellation shows the refund quote first, and the refund is tracked.
  - Set `DUFFEL_ACCESS_TOKEN`. A free `duffel_test_` token works against Duffel's sandbox airline.
- **Hotels:** Duffel Stays search, rooms, quote, booking and verification. Your Duffel account needs Stays access. Without it, the app opens Booking.com pre-filled.
- **Trains, cabs, metro, food, shopping:** IRCTC, Uber, Ola, Rapido, Swiggy, Zomato, Amazon, Flipkart and Myntra have no public booking APIs for third-party apps, and the app never scrapes them or automates logins, OTPs or CAPTCHAs. Instead it:
  - opens their official sites or apps, pre-filled where they support it (Uber/Ola pickup and drop, store searches, Google Maps transit);
  - shows real road distance and time (OpenStreetMap + OSRM);
  - lets you **record** the PNR or order ID afterwards.

  Rail RAC and waiting-list tickets stay **PENDING**; only CNF counts as confirmed.
- **Price comparison:** final cost = base + taxes + service fees + booking charges + delivery + optional − discounts, ranked cheapest / best value / premium with the reason for each.
- **Statuses:** CONFIRMED, PENDING, FAILED, CANCELLED, REFUND PENDING, REFUNDED and VERIFICATION REQUIRED. A timeout while booking is never retried automatically. An offer that is booked, or being booked, can't be booked twice.
- **Authorisation (Travel settings):**
  - **Search only**, **Confirm before payment** (default) or **Preauthorized** (within per-booking and monthly limits, chosen providers and categories, refundable only).
  - Card numbers, CVV, banking passwords and OTPs are never asked for or stored. Traveller identity details are encrypted.
- **Destinations & trips:**
  - Research a place: OpenStreetMap location, REST Countries facts, GOV.UK travel advice, Wikivoyage summary, Open-Meteo forecast for the exact coordinates, and official visa links. Visa approval is never claimed.
  - AI destination suggestions (needs a model).
  - Day-by-day itineraries, with budget / standard / premium totals calculated from your own figures.
- **Dashboard:** upcoming bookings, an expense tracker (confirmed bookings are added automatically, refunds subtracted), provider status and an activity log.

## Social media studio

**Social media** in the sidebar runs the whole loop: create, design, review, schedule, publish, verify, analyse.

- **Automation & brand:** the brand profile is the only source of facts the AI may use. It never invents clients, awards, numbers or certifications. Choose a mode:
  - **Approval:** every post waits for you.
  - **Semi-automatic:** chosen categories go out on their own.
  - **Autopilot:** routine posts go out on their own.

  In every mode, posts that mention prices, guarantees, claims, politics or religion, personal contact details or news wait for a person.
- **Create a post:**
  - Research a topic (web search, with sources) or get ideas from your content pillars.
  - Write a separate post per platform with AI, or write by hand. A live checker shows character limits (X counts links as 23), hashtag limits, missing images or alt text, generic phrases and risk flags.
  - Design branded graphics (posters, tips cards, quotes, carousels with a PDF for LinkedIn) at each platform's size.
- **Video studio:** make a short video from a topic (AI script, voice in English, Hindi or Hinglish, captions, brand look), write the scenes yourself, or upload a clip and edit it (trim, shape, speed, mute, text, logo). Post it to YouTube, Instagram, Facebook, LinkedIn, X, Threads, Telegram, Bluesky and Pinterest.
- **Daily video:** *Automation & brand* makes one video a day from your topic queue, or from your content pillars when the queue is empty. It waits for approval unless you choose automatic posting; sensitive wording always waits. The server must be running at that time.
- **NEXORA AI** is the full video editor. Import videos, pictures and music, then cut, trim, reorder, layer and undo on a timeline that plays the whole edit. Each clip has speed, volume, fades, colour look, text, rotation and framing.
  - *Auto tools* remove silence, make a short from the loudest moments, add an AI voice with captions, and write captions (needs `STT_API_URL` and `STT_API_KEY`). **Auto edit** does these cuts in one press. Every tool is one undo step.
  - **Export video** renders on the server with FFmpeg, up to 30 minutes. Finished clips are kept, so a second export only redoes what changed. The result appears in the Video studio, ready to post.
- **Calendar:** drag a scheduled post to another day, or press + on a day to create a post for it. A planned post is scheduled for its time as soon as it is approved.
- **Video limits:** Instagram and Threads download the file from `PUBLIC_API_URL`. YouTube keeps uploads from unaudited API projects private. Videos live in the workspace folder, so on a host with a temporary disk they are lost on redeploy. `SOCIAL_VIDEO_MAX_MB` sets the upload limit.
- **Platforms (official APIs only):** LinkedIn, X, Facebook Pages, Instagram (professional accounts), Threads, Pinterest and Bluesky. Connect them on *Social accounts* with tokens from each developer portal. Tokens are verified, then stored encrypted.
  - **YouTube:** connect a channel with a Google OAuth client and refresh token, and videos are uploaded and read back for you. Without a connected channel, upload the video yourself and paste its URL.
  - **Sandbox:** a test platform that runs the full workflow without posting anywhere.
- **Verification:**
  - A post is **SUCCESS** only after it was read back from the platform with matching text, or after you confirmed it by its URL, which is recorded as a manual confirmation.
  - The other statuses are **SCHEDULED**, **PENDING**, **FAILED** and **VERIFICATION REQUIRED**.
  - LinkedIn does not let ordinary apps read posts back, so LinkedIn posts need a one-click confirmation.
- **Reliability:**
  - A post with a platform ID is never published twice.
  - A timeout while creating a post is never retried automatically, because the post may already exist.
  - Rate limits and connection failures are retried a bounded number of times (`SOCIAL_MAX_RETRIES`).
  - Expired tokens mark the account and notify you. X and Pinterest tokens renew themselves when client credentials are set.
- **Calendar, analytics, leads:**
  - The calendar shows posts per day, with posting times and a minimum gap between posts on one account.
  - Analytics shows only numbers the platforms reported (Sandbox posts are excluded), plus weekly/monthly reports and a CSV export.
  - Leads tracks enquiries, with reply drafts that never promise prices or dates. Replies are never sent automatically.
- **Public images:** Instagram and Threads download images from `PUBLIC_API_URL/api/social/public-media/<token>/…`, so set `PUBLIC_API_URL` to the API's public https address.

## PC bridge (PC Intelligence on the hosted site)

A hosted server cannot see your computer. The **PC bridge** (`backend/app/pcbridge.py`) is a small read-only service that runs on your PC and gives the hosted Autopilot site PC Intelligence for the computer you are using.

- **Install once** in the project folder:

  ```powershell
  powershell -ExecutionPolicy Bypass -File pc-bridge\install-pc-bridge.ps1
  ```

  It starts at once and then at every Windows sign-in, with no window. It waits up to 10 minutes for the project drive, for when the project is on a USB drive. The log is `%LOCALAPPDATA%\Autopilot\pc-bridge.log`. To remove it, run `pc-bridge\uninstall-pc-bridge.ps1`.
- **How the page uses it:** PC Intelligence uses the normal API when the backend runs on your PC. When the backend is hosted, the page reads `http://127.0.0.1:8765/bridge/pc/*` instead, and PC questions in its Ask box are answered from your PC. The first time, Chrome or Edge may ask to let the site access apps on this device: choose Allow. Safari does not allow a site to reach `127.0.0.1`.
- **Safety:**
  - It is read-only.
  - It listens on 127.0.0.1 only and answers only this computer.
  - The Host header must be 127.0.0.1 or localhost, which blocks DNS rebinding.
  - Browsers may read its answers only from the app's own origins: the Vercel and Render sites, and local dev on ports 5173 and 4173. Add origins with `PC_BRIDGE_ORIGINS`.
- **Samples:** it records the one-minute history samples while it runs. When the full backend also runs, the two do not record the same minute twice.

## Creator Studio (YouTube and Instagram)

**Creator Studio** (under *Social media*) is the creator command center. It finds content opportunities from real data, has a team of agents prepare complete packages, and waits for your approval. It never uploads or publishes anything.

The page has five tabs:

- **Overview:** today's report, packages, work in progress, packages waiting for you, approvals, the average QA score, packages started per day over 14 days, the top opportunities, a live workflow (opportunities → agents → revision → approval → drafts → published) and the status of each data source. Every number is counted from your own data.
- **Opportunities:** scored topics, with the language and full-production choice for the package.
- **Pipeline:** start a package and watch the agents work on it. You can pause, resume, cancel, retry from the failed step, regenerate with notes, edit, and preview the media.
- **Approval Center:** review the package and the QA report, choose platforms, then approve, reject with a reason, edit or regenerate. It also shows the decision history.
- **Settings:** your creator identity. **Use the AI & technology identity** fills in a preset (niche "AI tools", pillars such as AI agents and Python machine learning, Hinglish, deep voice) that you can change before saving.

### Opportunities

- Candidate topics are YouTube's own search suggestions. A channel scan searches your niche and your first two pillars, so keep them short search phrases. Suggestions aimed at another language's audience (for example "… in tamil") are skipped unless your niche asks for that language.
- Each topic gets a score from 0 to 100, built from eight criteria: audience demand, search interest, competition, growth potential, audience relevance, channel relevance, originality and ease of production. Every criterion is labelled:
  - **Measured:** taken from a real signal.
    - Search interest comes from the topic's rank in YouTube's suggestions.
    - Demand and 30-day growth come from Wikipedia page views of the matching article. Common acronyms count (AI matches "Artificial intelligence"); when no article matches the topic, its seed's article is used and the note says so.
    - Competition and originality come from the YouTube Data API, and only when `YOUTUBE_API_KEY` is set.
  - **Estimate:** a stated rule applied to the wording or to your profile.
  - **No data:** left out of the score, and the weights of the other criteria are rebalanced.
- Confidence is the share of the score that was measured. Scores rank ideas against each other; they are not a forecast of views.
- **Daily report:** for users who set a niche (and `CREATOR_DAILY=true`), the JARVIS worker sends one notification a day: "Sir, I found five content opportunities…".

### The pipeline (needs a language model)

Each package is a background job moving through a state machine:

understanding → researching → planning → generating → editing → producing (full production only) → validating → waiting for approval

Side states:

- **needs revision:** the QA agent found a critical problem.
- **paused:** stopped between steps; it can resume.
- **cancelled** and **failed:** retry continues from the failed step.
- **approved:** only you can approve.
- **published:** shown only when a linked Social post is live.

At most two packages run at once per user.

- **Research agent:** gathers web sources, which are treated as untrusted input.
- **Script agent:** writes in English, Hindi (Devanagari) or Hinglish (Latin letters), never inventing statistics, quotes or stories. A package contains five titles, a hook, a sectioned script, a call to action, a description, tags, hashtags, a thumbnail idea, a Short script, an Instagram Reel script with caption, and a pinned comment.
- **Editor agent:** applies YouTube and Instagram limits:
  - title 100 characters
  - description 5,000 bytes, with no angle brackets
  - tags 500 characters
  - at most 15 hashtags
  - chapter rules
  - Instagram's 2,200-character caption and 30 hashtags
- **Media agent** (full production):
  - **Voiceover:** a neural voice (edge-tts). SRT subtitles are timed from the voice's sentence timings.
  - **Thumbnail:** a branded 1280 × 720 thumbnail.
  - **Videos:** a 1920 × 1080 video with burned-in subtitles and a 1080 × 1920 Short/Reel with its own voice. Both are rendered with FFmpeg (bundled through `imageio-ffmpeg`), with loudness-normalized audio.
  - Every file is checked before it is used: each video is probed for size, audio track and length, and must match its voice to within 1.5 seconds.
- **QA agent:** writes a quality report covering platform specs, completeness, language, sources (official, reference or news), originality (copied 8-word runs), copyright, audio, subtitle coverage, thumbnail contrast and video checks, plus a model review of facts and grammar, labelled as the model's opinion. Content problems are sent back to the script agent once; if they remain, the package is marked *needs revision*.

### Approval

- Approval is the only step towards publishing. Approving version *N* creates drafts in *Posts & approvals* for the platforms you choose: a YouTube draft (title, description with chapters, tags, thumbnail) and an Instagram draft. Each decision is recorded with the content version and a hash of the content.
- Editing or regenerating an approved package withdraws the approval and removes its unpublished drafts; the new version must be approved again.
- **Not built in:**
  - YouTube upload: the YouTube API needs OAuth app verification.
  - Google Trends: it has no official API.
  - Platform analytics: these appear in Social analytics only for connected accounts.

### JARVIS commands

- "find five YouTube topics for my channel" or "trending AI topics" opens Opportunities.
- "prepare a complete YouTube tutorial on AI agents in Hinglish" starts a package.
- "show my approval queue" opens the Approval Center.
- "prepare next week's content calendar" opens the Social calendar.

Endpoints are under `/api/creator/*`.

## Automation workflows

**Automation → Workflows** runs agent steps on a trigger: manual, every N minutes (at least 15), or daily at a local time.

- Steps run in order and receive the previous step's result, or run **in parallel** with the previous step.
- A step marked **Wait for my approval** starts paused, and the workflow continues only when you approve it in Automation or from the notification.
- If a step fails, the rest of the run stops, and you get one summary notification for the whole run.
- Six templates are included: daily briefing, weekly market report, email campaign with approval, support follow-up, SEO monitor and lead qualification.
- CRM, ERP and email systems connect through MCP servers.

## Knowledge Ask, voice mode and the control center

- **Knowledge Base → Ask your knowledge base** returns the source documents, the exact passages used and an answer with numbered references. Optional toggles:
  - **Web Search:** live web sources, cited as `[W1]`.
  - **Thinking:** a short summary of how the answer was reached.
  - **Deep Search:** the model rewrites the question several ways and reads more passages.
- **Voice mode** (the waveform button in AI Chat) is a hands-free conversation with the whole agent team. It listens, answers in the chat, reads the answer aloud and listens again, in English or Hindi. It needs Chrome or Edge.
- **AI Agents** shows task throughput, agent efficiency, error rate and collaborative (multi-agent) output per day, plus which agents hand work to each other. All of it is computed from your own runs.
- Every product image is shown complete, never cropped. Click a page image to see it full screen.

## Two-step verification (authenticator apps)

- Users turn it on in **Profile → Two-step verification**: scan the QR code (or type the key) into Google Authenticator, Microsoft Authenticator, Authy, 1Password or similar, then confirm with a code.
- They get **10 single-use recovery codes**, shown once. Enabling MFA signs out every other session.
- Every sign-in method then asks for the code: password, email/SMS code, password reset and Google.
- TOTP follows RFC 6238 (SHA-1, 6 digits, 30 s) with ±1 step for clock drift, and a code is never accepted twice. The secret is encrypted at rest; recovery codes are stored as hashes. Attempts are limited per account (`MFA_ATTEMPTS_PER_MINUTE`) and per IP.
- Lost phone and codes: an admin can use **Reset 2FA** on the user in **Admin**, which also signs that user out.

## Sign in with Google

1. In Google Cloud Console → *APIs & Services → Credentials*, create an **OAuth client ID** of type *Web application*.
2. Add your web app's URL under *Authorised JavaScript origins*, and `<PUBLIC_API_URL>/api/auth/oauth/google/callback` under *Authorised redirect URIs*.
3. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `PUBLIC_API_URL` on the API, and make sure the web app's origin is in `CORS_ORIGINS`. The button then appears on the sign-in page.

How it works: authorization-code flow with PKCE and `nonce`, with state kept in an encrypted, HttpOnly, 10-minute cookie (login-CSRF protection). The ID token's issuer, audience, expiry, nonce and `email_verified` are checked. The browser is sent back only to an origin listed in `CORS_ORIGINS`, with a one-time 60-second ticket in the URL fragment. New Google users get an account if registration is open. An existing account is linked only if its email is already verified; otherwise the user signs in once with a password or email code first. Google sign-in is hidden in the desktop app.

## SEO, Google Analytics and Search Console

Set these on the **web** build (they are public, so never put secrets in `VITE_*`):

| Variable | Effect |
|---|---|
| `VITE_SITE_URL` | Canonical URL, absolute `og:url` / `og:image`, `hreflang`, JSON-LD `url`, and `sitemap.xml` (linked from `robots.txt`) |
| `VITE_GOOGLE_SITE_VERIFICATION` | `google-site-verification` meta tag for Search Console's *HTML tag* method |
| `VITE_GA_MEASUREMENT_ID` | GA4 (`G-…`). Visitors see a consent banner; Google's script is loaded only after **Accept**, and a Global Privacy Control signal counts as decline. Only section names are sent as page views. Ad storage, ad personalisation and Google Signals stay off. Users can change their choice in **Settings → Privacy & analytics**. |

The app's pages sit behind sign-in, so only the public entry page is in the sitemap.

## MCP servers (Model Context Protocol)

Admins connect external MCP servers on the **MCP Servers** page. The client uses the official `mcp` Python SDK and supports both transports:

- **stdio:** the backend starts a local process, e.g. `npx -y @modelcontextprotocol/server-filesystem C:/data`. Only launchers listed in `MCP_ALLOWED_COMMANDS` may run. stdio is off in production unless `MCP_ALLOW_STDIO=true`.
- **Streamable HTTP:** a remote server URL plus optional headers (https required in production).

What you get:

- **Discovery** of tools, resources and prompt templates ("Discover tools"). Re-running discovery keeps each tool's permission settings.
- **Permissions:** per-server visibility (all users or admins only), and per-tool *enabled* and *agents need approval* switches. New tools always start approval-required, because tool annotations from a server are untrusted.
- **Execution:** arguments are validated against the tool's JSON Schema before anything is sent. Each server has its own timeout, retries with backoff (connection failures only, never a call that may have run) and a per-minute rate limit.
- **Logs and health:** every discovery, call, resource read and prompt fetch is logged with status and timing. A background monitor pings enabled servers every `MCP_HEALTH_INTERVAL_SECONDS` and alerts admins when one goes offline.
- **Secrets:** env vars and headers are encrypted at rest (Fernet; key from `SECRETS_KEY` or derived from `JWT_SECRET`). The API only ever returns their names.
- **Agents** reach MCP through two tools, `mcp_list_tools` and `mcp_call` (AI Assistant and Automation Agent), which use the same permission, approval and logging path.

Note: each stdio operation starts the server process, so the first call to a Python- or Node-based server can take several seconds. HTTP servers avoid that cost.

## Universal search

Press **Ctrl+K** (⌘K) or use the top search bar. It searches conversations, background tasks (including failure errors), reminders, documents (hybrid keyword + semantic search), memories, agents and MCP tools. It understands simple filters in plain language ("failed tasks from yesterday", "pricing documents last week"). **Ask AI** hands the question to the orchestrator, which uses the `search_workspace` tool and cites results as `[type:id]`.

## Database migrations

The schema is managed by **Alembic** (`backend/migrations/`), and the API runs `alembic upgrade head` automatically on startup. After changing `app/models.py`:

```powershell
cd backend
.\.venv\Scripts\python -m alembic revision --autogenerate -m "describe the change"
.\.venv\Scripts\python -m alembic upgrade head
```

Review the generated file before you commit it. The tests apply every migration to a fresh database on each run.

## Security model

- **Authentication.**
  - Passwords are hashed with Argon2id, and login timing is the same whether or not the account exists.
  - Access tokens are HS256 JWTs signed with `JWT_SECRET` and expire after 15 minutes.
  - Refresh tokens are random, stored only as SHA-256 hashes, and **rotated on every use**. Replaying an old refresh token revokes the whole session family.
  - Sign-in and registration are rate-limited.
  - Email verification and one-time codes (email, SMS, WhatsApp) are described under *Sign-in, verification and one-time codes*.
  - WebSockets authenticate with the first message, so tokens never appear in URLs or logs.
- **Authorization.**
  - Five roles (Super Admin, Admin, Developer, Agent Operator, User) with a permission matrix enforced on every endpoint (see *Roles*).
  - Every user-owned row carries a `user_id`, and every query filters on it. Another user's IDs return 404.
  - Each user gets a separate sandbox folder: `WORKSPACE_DIR/users/<id>`.
- **Least privilege.** Each agent can only call the tools on its own allow-list. Any other call is denied and logged.
- **Human approval.** These actions always pause in **Approvals** until the owner decides: `run_python` (execute), `delete_file` (destructive) and `send_email` (external). Approving one runs exactly the stored call. You can let a tool run unattended with `AUTO_APPROVE_TOOLS`, but only do this inside an isolated container.
- **Sandboxing.**
  - File tools cannot leave the user's folder (path traversal is blocked).
  - Python runs in a separate isolated-mode interpreter with a minimal environment and a timeout.
  - SQL connections are opened read-only.
  - Web tools block loopback, private, link-local and metadata IP addresses, including after redirects.
- **MCP.** Only admins can add, change or remove servers. stdio launchers are allow-listed, and server secrets are encrypted at rest and never returned. Every MCP tool call is validated against its schema, rate-limited, logged, and approval-gated for agents unless an admin relaxes that tool.
- **Abuse limits.** Rate limiting is applied per user and per IP. Tool loops, plan length, concurrency and job runtime are all bounded.
- **Audit.** Sign-ins, failed logins, runs, tool calls, denials, approvals, job actions and admin changes are all recorded.
- **Headers and CORS.** `nosniff`, `DENY` framing, `no-referrer`, and HSTS in production. CORS only allows exact origins.
- **Desktop.** The Electron renderer has context isolation, runs sandboxed, has no Node integration, and is blocked from opening new windows or navigating away.

> ⚠️ Before a public launch, also put the API behind HTTPS and keep `JWT_SECRET`, `SECRETS_KEY` and model keys in a secrets manager. Set `ALLOW_REGISTRATION=false` if sign-up should be closed. Changing `SECRETS_KEY` (or `JWT_SECRET` when `SECRETS_KEY` is unset) makes stored MFA secrets unreadable.

## Deployment

**Local (Docker):** run `docker compose up --build`. The web UI is at http://localhost:8080 and the API at http://localhost:8000; data is stored in PostgreSQL. To run a local model in Docker, add `--profile ollama`. Put `JWT_SECRET` in `backend/.env` first.

**Cloud (Render), going live:**

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/Aamiruem/AI-Copilot)

The button opens Render with this repository's `render.yaml` already selected. The steps it performs:


1. Sign in at [render.com](https://render.com) with GitHub and give Render access to this repository.
2. Choose **New → Blueprint**, pick the repository, then **Apply**. `render.yaml` creates `aamir-ai-api` (Docker), `aamir-ai` (the website, a static site with security headers) and the `aamir-ai-db` PostgreSQL database. It also generates `JWT_SECRET` and `SECRETS_KEY`.
3. When the deploys finish, open `https://aamir-ai.onrender.com` and create the first account. It becomes the **Super Admin**. Then set `ALLOW_REGISTRATION=false` on the API if sign-up should be closed.
4. On the API service's **Environment** tab, add your model (`LLM_PROVIDER`, `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`) and SMTP settings. Email verification is required only when SMTP is set.
5. If Render assigned different URLs because a name was taken, update `VITE_API_BASE` (web) and `CORS_ORIGINS` / `PUBLIC_API_URL` (API) to the real URLs, then redeploy.

**Automatic deploys:** every push to `main` runs GitHub CI (lint, 285 tests, formatting, production build, Docker builds). Render redeploys both services **only after those checks pass** (`autoDeployTrigger: checksPass`). A failing commit never goes live: when the site says the server runs an older version, look at the last run under **Actions** on GitHub first.

**Stays awake:** `.github/workflows/live-check.yml` asks the API for its health every 10 minutes, so the free server does not fall asleep while your PC is off. GitHub can start such checks late, and stops them after 60 days without a commit. A run fails, and GitHub tells you, when the server does not answer.

**Free-plan limits:**

- Free web services sleep after about 15 minutes idle, so the first request then takes up to a minute.
- Free PostgreSQL databases expire after 30 days unless upgraded.
- The container disk is temporary, so uploaded workspace files are lost on each redeploy. Add a Render disk, or move to a paid plan, for real use.

The Dockerfiles also work on other container hosts (Railway, Fly.io, Azure Container Apps, AWS ECS). `postgres://` URLs are normalized automatically.

**Custom domain (optional).** The `.onrender.com` addresses are free and already use HTTPS. To use your own domain:

1. **Buy the domain** from any registrar (GoDaddy, Namecheap, Hostinger, Cloudflare Registrar…). On 2026-11-29, `aamir-ai.com`, `aamirai.in`, `aamirai.app` and `aamirai.co.in` were not in the public registries, so they were likely available; `aamirai.com` was taken. Check again at your registrar before paying.
2. **Add the domain in Render.**
   - On the website service (`aamir-ai`): **Settings → Custom Domains** → add `www.your-domain` and `your-domain`.
   - On the API service (`aamir-ai-api`): add `api.your-domain`.
3. **Create the DNS records** at your registrar. Render shows the exact values:

   | Type | Name | Value |
   |---|---|---|
   | CNAME | `www` | `aamir-ai.onrender.com` |
   | CNAME | `api` | `aamir-ai-api.onrender.com` |
   | A (or ALIAS/ANAME) | `@` | the IP address Render shows for the root domain |

   Render issues the HTTPS certificates automatically once DNS resolves. That can take minutes or up to a day.
4. **Point the app at the new addresses,** then redeploy both services:
   - API service: `CORS_ORIGINS=https://www.your-domain,https://your-domain` and `PUBLIC_API_URL=https://api.your-domain`.
   - Website service: `VITE_API_BASE=https://api.your-domain` and `VITE_SITE_URL=https://www.your-domain`.
   - If you use Twilio or Google sign-in, update their callback URLs to the `api.` address.
5. **Search Console:** add the domain as a property, copy the HTML-tag value into `VITE_GOOGLE_SITE_VERIFICATION`, redeploy, verify, then submit `https://www.your-domain/sitemap.xml`.

**Windows installer:** run `cd desktop && npm run dist`. This builds an NSIS installer with the web UI bundled. Code-sign it before you distribute it.

## Tests

```powershell
cd backend; .\.venv\Scripts\python -m pytest -q      # 285 tests (MCP tests run a real MCP server)
cd frontend; npm run format:check; npm test; npm run build   # formatting + Vitest + production build
```

CI runs on every push: ruff, pytest, the Prettier check, the frontend build, and both Docker image builds.

## Troubleshooting

- **"DLL load failed … Application Control policy has blocked this file".** Windows Smart App Control is blocking a compiled Python extension. `requirements.txt` pins SQLAlchemy 2.0.x, whose compiled speed-ups are optional. If another package gets blocked, reinstall it from source: `pip install --no-binary <pkg> <pkg>`.
- **`ImportError: attempted relative import with no known parent package`.** Start the server with `python run.py` from `backend/` (running `python app/main.py` now hands off to it automatically), and use the virtual environment's Python.
- **Requests hang, or two servers are running.** On Windows, two servers can bind the same port without an error, and requests then go to whichever copy is stuck. `python run.py` now refuses to start when the port is taken and tells you what is there. Close the other server window, or find it with `netstat -ano | findstr :8000`.
- **The UI says "Backend offline".** Check that uvicorn is running on port 8000. The server URL can be changed on the sign-in screen or in **Settings**.
- **"Server not configured: set JWT_SECRET".** Add a 32+ character `JWT_SECRET` to `backend/.env` and restart the API.
- **Startup fails with "table already exists".** The database was created before migrations existed. Move `backend/data/copilot.db` aside and restart; a new database is created.
- **Voice input is disabled.** The Web Speech API needs Chrome or Edge. It isn't available in Firefox or inside Electron.

## Status

| Area | State |
|---|---|
| Accounts, roles, per-user isolation, privacy deletion | Implemented and tested |
| Concurrent jobs (priorities, dependencies, cancel/pause/resume/retry, recovery), live events, notifications | Implemented and tested |
| 10-step engine (clarify, root-cause analysis, deliver, improve), 27 agents incl. career/business/health/finance/legal/content, safety notices, parallel execution, QA review, tool permissions, approvals, audit | Implemented and tested (unit tests + end-to-end against a mock OpenAI-compatible server) |
| RAG: upload/extraction (PDF, DOCX, XLSX, CSV, TXT, MD, HTML), chunking, hybrid search, citations | Implemented and tested; semantic search needs an embedding model (`EMBEDDING_MODEL`) |
| Long-term memory, Agent Center, usage and cost metering, retries, fallback, model health check | Implemented and tested |
| Alembic migrations, SQLite (local) / PostgreSQL (cloud) | Implemented; PostgreSQL path not exercised in local tests |
| LLM providers (Ollama/OpenAI-compatible, Anthropic) | Implemented; waiting on your model endpoint or API key |
| Web search (Tavily), email sending (SMTP) | Implemented; waiting on credentials |
| Email verification, sign in with a code, password reset by code, phone verification; Twilio, MSG91 and WhatsApp Cloud API delivery with signed status webhooks | Implemented and tested (provider APIs against mocked responses; live delivery waits on your provider accounts) |
| Five-role RBAC (Super Admin, Admin, Developer, Agent Operator, User) | Implemented and tested |
| MCP client: stdio + Streamable HTTP, discovery, per-tool permissions, schema validation, encrypted secrets, rate limits, retries, logs, health monitor, agent tools | Implemented and tested against a real MCP server (both transports) |
| Universal search (Ctrl+K) with natural-language filters, Ask AI, voice search | Implemented and tested |
| Design system: dark/light/system themes, custom accent, 15-section navigation, notification center with preferences (mute, email, browser alerts) | Implemented; verified in a browser at desktop and phone widths |
| Docker, Compose, Render, CI | Configuration provided; not deployed from here (Docker isn't installed on this machine) |
| Streaming answers, Stop, Regenerate, Copy, Export (MD/JSON/PDF), feedback that steers later runs | Implemented and tested (backend tests + browser check against a mock streaming model) |
| Authenticator-app MFA with recovery codes; Sign in with Google (OIDC + PKCE) | Implemented and tested (Google against mocked token responses; live sign-in waits on your Google OAuth client) |
| English / Hindi interface and answers; SEO metadata, sitemap, robots; consent-gated GA4 | Implemented; Hindi covers navigation, sign-in, chat, the live trace, settings and MFA, and other pages are still English |
| Customer support: detection, priorities, consent, Twilio voice calls (signed webhooks), browser test calls, escalation, follow-up; workflows; Knowledge Ask; voice mode; agent charts | Implemented and tested (Twilio against mocked API responses and signed webhooks; live calls wait on your Twilio account and number) |
| Public website + blog/contact admin, ML Studio, Open-Meteo weather tool, Vitest frontend tests | Implemented and tested (backend pytest, Vitest, and a browser check of every public page, the contact form, ML training and the admin inbox) |
| Live deployment | **Not deployed yet.** CI (tests + Docker builds) passes on `main`. Use the *Deploy to Render* button (see *Deployment*): the site will be `https://aamir-ai.onrender.com` and the API `https://aamir-ai-api.onrender.com` (both names were free on 2026-11-29) |
| Agent Builder, Exotel / SIP telephony, WhatsApp and social inboxes (live), billing, voice/telephony, OCR / image understanding, ML training workspace, Redis/Celery workers | **Not implemented yet** (see roadmap). Gmail, Calendar and GitHub can already be connected through their MCP servers |

## Roadmap

1. Hindi for the remaining pages, and more languages
2. Redis-backed workers (Celery/Dramatiq) and Redis pub/sub for multi-machine scale
3. pgvector/Qdrant storage for very large knowledge bases, a cross-encoder reranker, and OCR for scanned PDFs
4. ML workspace: dataset upload, training with scikit-learn, metrics and a model registry
5. Playwright browser automation in a sandbox, with domain allow-lists and screenshots for each approval
6. Gmail, Google Calendar and GitHub over OAuth
7. Container-per-run code execution (gVisor/Firecracker) so `run_python` can be auto-approved safely
8. File and image attachments in chat (OCR, image understanding) and audio transcription
9. Agent Builder and a visual drag-and-drop workflow builder (next phase)
10. Social media unified inbox (official APIs), billing and subscriptions
11. Exotel / SIP telephony, Twilio Media Streams for lower-latency barge-in, and call recording with consent
