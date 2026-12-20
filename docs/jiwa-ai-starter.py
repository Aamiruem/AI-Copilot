# Reference only: the "JIWA AI starter" generator script that was pasted into backend/app/main.py on 2026-12-20.
# It is not part of Autopilot and does not run as-is (it writes to /mnt/data). JIWA is built inside Autopilot instead.








from pathlib import Path
import textwrap, zipfile, json, os

root = Path("/mnt/data/jiwa-ai")

files = {}

files["README.md"] = r"""
# JIWA AI — Windows Desktop + Web Dashboard

JIWA is a modular, permission-first personal AI assistant starter. It includes:
- FastAPI backend with chat, health, task, agent and automation endpoints
- React + Vite dashboard
- PySide6 Windows desktop launcher
- Optional OpenAI-compatible LLM integration
- Voice input/output service interfaces
- Explicitly allowlisted desktop actions
- SQLite development database; PostgreSQL-ready configuration
- Docker Compose for API, PostgreSQL and Redis

## Requirements
- Windows 10/11 (64-bit)
- Python 3.11+
- Node.js 20+
- Git
- Optional: Docker Desktop
- An API key for a supported OpenAI-compatible model provider (optional; mock mode works without one)

## 1. Backend setup (PowerShell)
```powershell
cd backend
py -3.11 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r requirements.txt
Copy-Item .env.example .env
```
Edit `.env`. Set `JIWA_API_KEY` and `JIWA_MODEL` if using a hosted model.
Start the API:
```powershell
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```
API docs: http://127.0.0.1:8000/docs

## 2. Dashboard setup
Open another PowerShell:
```powershell
cd frontend
npm install
Copy-Item .env.example .env
npm run dev
```
Open http://127.0.0.1:5173

## 3. Windows desktop launcher
With the backend running:
```powershell
cd desktop
py -3.11 -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python jiwa_desktop.py
```
The desktop launcher opens the local dashboard in a native PySide6 window.

## 4. Docker (optional)
From the project root:
```powershell
Copy-Item backend/.env.example backend/.env
docker compose up --build
```
The API is available at http://localhost:8000. For Docker use, set `DATABASE_URL` to the PostgreSQL service URL in `backend/.env`.

## 5. Safety model
- Desktop control is disabled unless `JIWA_ENABLE_DESKTOP_CONTROL=true`.
- Actions are allowlisted; arbitrary shell execution is not exposed by the API.
- Destructive actions and external communication should require an explicit confirmation UI before implementation.
- Bind the API to localhost by default. Do not expose it publicly without TLS, authentication, rate limiting and network controls.
- Never commit `.env`, API keys, tokens, recordings or personal documents.
- Voice features are optional and may require additional model downloads.

## 6. Voice
The included voice service exposes a safe interface and a browser speech-recognition path where supported. Browser speech APIs vary by browser and may send audio to the browser vendor. For private/offline transcription, install and configure faster-whisper locally; see `app/services/voice.py`.

## 7. Production hardening checklist
Before real deployment:
1. Replace development JWT secret and configure secure secret storage.
2. Enable account registration/invitation flow and enforce strong authentication.
3. Add database migrations (Alembic) and backups.
4. Add per-user authorization to all resources.
5. Add CSRF/CORS policy appropriate to the deployment.
6. Add rate limits, request-size limits and audit retention.
7. Run desktop automation only in an interactive, logged-in Windows session.
8. Add explicit user confirmation for sending messages, deleting files, purchases, installs and other consequential actions.
9. Add automated tests, dependency scanning and signed desktop packaging.
10. Deploy behind HTTPS and a reverse proxy; never expose an unauthenticated local-control endpoint.

This repository is a runnable foundation, not a security-certified autonomous operating system. Validate every integration in your own environment.
"""

files[".gitignore"] = """
.env
.venv/
venv/
__pycache__/
*.py[cod]
.pytest_cache/
node_modules/
dist/
build/
*.sqlite3
*.db
*.log
"""

files[".env.example"] = """
# Copy to backend/.env
JIWA_ENV=development
JIWA_HOST=127.0.0.1
JIWA_PORT=8000
JIWA_API_KEY=
JIWA_BASE_URL=https://api.openai.com/v1
JIWA_MODEL=
JIWA_JWT_SECRET=CHANGE_THIS_TO_A_LONG_RANDOM_SECRET
JIWA_ENABLE_DESKTOP_CONTROL=false
JIWA_ALLOWED_ORIGINS=http://localhost:5173,http://127.0.0.1:5173
DATABASE_URL=sqlite:///./jiwa.db
REDIS_URL=redis://localhost:6379/0
"""

files["backend/requirements.txt"] = """
fastapi>=0.115,<1
uvicorn[standard]>=0.30,<1
pydantic-settings>=2.4,<3
pydantic>=2.8,<3
httpx>=0.27,<1
python-dotenv>=1,<2
SQLAlchemy>=2.0,<3
PyJWT>=2.9,<3
pwdlib[argon2]>=0.2,<1
python-multipart>=0.0.9
pyautogui>=0.9.54; platform_system == "Windows"
pywin32>=306; platform_system == "Windows"
pytest>=8,<9
"""

files["backend/.env.example"] = files[".env.example"]

files["backend/app/__init__.py"] = ""
files["backend/app/core/__init__.py"] = ""
files["backend/app/services/__init__.py"] = ""
files["backend/app/agents/__init__.py"] = ""

files["backend/app/core/config.py"] = r"""
from pydantic_settings import BaseSettings, SettingsConfigDict

class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")
    jiwa_env: str = "development"
    jiwa_host: str = "127.0.0.1"
    jiwa_port: int = 8000
    jiwa_api_key: str = ""
    jiwa_base_url: str = "https://api.openai.com/v1"
    jiwa_model: str = ""
    jiwa_jwt_secret: str = "CHANGE_ME"
    jiwa_enable_desktop_control: bool = False
    jiwa_allowed_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    database_url: str = "sqlite:///./jiwa.db"
    redis_url: str = "redis://localhost:6379/0"

settings = Settings()
"""

files["backend/app/schemas.py"] = r"""
from pydantic import BaseModel, Field
from typing import Literal, Optional
from datetime import datetime

class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=12000)
    conversation_id: Optional[str] = None

class ChatResponse(BaseModel):
    reply: str
    conversation_id: str
    mode: Literal["model", "mock"]

class TaskCreate(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=5000)
    priority: Literal["low", "normal", "high"] = "normal"

class TaskOut(BaseModel):
    id: str
    title: str
    description: str
    priority: str
    status: str
    created_at: datetime

class AutomationRequest(BaseModel):
    action: Literal["open_notepad", "open_calculator", "open_browser"]
    confirmed: bool = False
"""

files["backend/app/services/llm.py"] = r"""
import httpx
from app.core.config import settings

class LLMService:
    async def chat(self, message: str) -> tuple[str, str]:
        if not settings.jiwa_api_key or not settings.jiwa_model:
            return (
                "JIWA is running in local demo mode. Configure JIWA_API_KEY and "
                "JIWA_MODEL in backend/.env to connect an AI model. "
                "I can still demonstrate task management and the dashboard.",
                "mock",
            )
        url = settings.jiwa_base_url.rstrip("/") + "/chat/completions"
        headers = {"Authorization": f"Bearer {settings.jiwa_api_key}"}
        payload = {
            "model": settings.jiwa_model,
            "messages": [
                {"role": "system", "content": (
                    "You are JIWA, a helpful, careful personal AI assistant. "
                    "Be accurate, state uncertainty, and ask before consequential actions. "
                    "Never claim to have performed an action unless a tool confirms it."
                )},
                {"role": "user", "content": message},
            ],
            "temperature": 0.4,
        }
        async with httpx.AsyncClient(timeout=60) as client:
            response = await client.post(url, headers=headers, json=payload)
            response.raise_for_status()
            data = response.json()
        return data["choices"][0]["message"]["content"], "model"

llm_service = LLMService()
"""

files["backend/app/services/automation.py"] = r"""
import subprocess
import platform
from app.core.config import settings

ALLOWED = {
    "open_notepad": ["notepad.exe"],
    "open_calculator": ["calc.exe"],
    "open_browser": ["cmd", "/c", "start", "", "https://www.google.com"],
}

def run_desktop_action(action: str) -> dict:
    if not settings.jiwa_enable_desktop_control:
        raise PermissionError("Desktop control is disabled. Set JIWA_ENABLE_DESKTOP_CONTROL=true.")
    if platform.system() != "Windows":
        raise RuntimeError("This action is supported only on Windows.")
    if action not in ALLOWED:
        raise ValueError("Action is not allowlisted.")
    subprocess.Popen(ALLOWED[action], shell=False)
    return {"action": action, "status": "started"}
"""

files["backend/app/services/voice.py"] = r"""
"""
Voice service integration boundary.

The web UI uses the browser SpeechRecognition / SpeechSynthesis APIs when available.
For private offline transcription, install faster-whisper and load a local model here.
Do not persist microphone audio by default.
"""

files["backend/app/agents/registry.py"] = r"""
AGENTS = [
    {"id": "core", "name": "JIWA Core", "purpose": "Orchestrates requests and tools", "status": "online"},
    {"id": "research", "name": "Research Agent", "purpose": "Plans evidence-based research", "status": "ready"},
    {"id": "coder", "name": "Coder Agent", "purpose": "Software design and coding assistance", "status": "ready"},
    {"id": "data", "name": "Data Agent", "purpose": "SQL, analytics and data interpretation", "status": "ready"},
    {"id": "document", "name": "Document Agent", "purpose": "Document understanding and summaries", "status": "ready"},
]
"""

files["backend/app/db.py"] = r"""
from sqlalchemy import create_engine, String, DateTime, Text
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, sessionmaker
from datetime import datetime, timezone
from uuid import uuid4
from app.core.config import settings

connect_args = {"check_same_thread": False} if settings.database_url.startswith("sqlite") else {}
engine = create_engine(settings.database_url, connect_args=connect_args, pool_pre_ping=True)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)

class Base(DeclarativeBase):
    pass

class Task(Base):
    __tablename__ = "tasks"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text, default="")
    priority: Mapped[str] = mapped_column(String(20), default="normal")
    status: Mapped[str] = mapped_column(String(20), default="queued")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))

def init_db():
    Base.metadata.create_all(bind=engine)
"""

files["backend/app/main.py"] = r"""
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import select
from uuid import uuid4
from app.core.config import settings
from app.schemas import ChatRequest, ChatResponse, TaskCreate, TaskOut, AutomationRequest
from app.services.llm import llm_service
from app.services.automation import run_desktop_action
from app.agents.registry import AGENTS
from app.db import init_db, SessionLocal, Task

app = FastAPI(title="JIWA AI API", version="0.1.0", description="Local-first personal AI assistant API")

origins = [x.strip() for x in settings.jiwa_allowed_origins.split(",") if x.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization"],
)

@app.on_event("startup")
def startup():
    init_db()

@app.get("/api/health")
def health():
    return {"status": "ok", "service": "jiwa-api", "environment": settings.jiwa_env}

@app.get("/api/agents")
def agents():
    return AGENTS

@app.post("/api/chat", response_model=ChatResponse)
async def chat(body: ChatRequest):
    try:
        reply, mode = await llm_service.chat(body.message)
        return ChatResponse(reply=reply, conversation_id=body.conversation_id or str(uuid4()), mode=mode)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Model provider request failed: {type(exc).__name__}")

@app.get("/api/tasks", response_model=list[TaskOut])
def list_tasks():
    with SessionLocal() as db:
        rows = db.scalars(select(Task).order_by(Task.created_at.desc())).all()
        return rows

@app.post("/api/tasks", response_model=TaskOut)
def create_task(body: TaskCreate):
    with SessionLocal() as db:
        item = Task(title=body.title, description=body.description, priority=body.priority)
        db.add(item)
        db.commit()
        db.refresh(item)
        return item

@app.post("/api/automation/run")
def automation(body: AutomationRequest):
    if not body.confirmed:
        raise HTTPException(status_code=409, detail="Explicit confirmation is required.")
    try:
        return run_desktop_action(body.action)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc))
"""

files["backend/tests/test_health.py"] = r"""
from fastapi.testclient import TestClient
from app.main import app

def test_health():
    client = TestClient(app)
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"
"""

files["frontend/package.json"] = json.dumps({
    "name":"jiwa-dashboard","private":True,"version":"0.1.0","type":"module",
    "scripts":{"dev":"vite --host 127.0.0.1","build":"vite build","preview":"vite preview"},
    "dependencies":{"@vitejs/plugin-react":"latest","vite":"latest","typescript":"latest","react":"latest","react-dom":"latest","lucide-react":"latest"},
    "devDependencies":{}
}, indent=2)

files["frontend/index.html"] = """
<!doctype html>
<html lang="en"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width, initial-scale=1.0"/><meta name="theme-color" content="#080d19"/><title>JIWA AI</title></head><body><div id="root"></div><script type="module" src="/src/main.jsx"></script></body></html>
"""

files["frontend/.env.example"] = "VITE_JIWA_API=http://127.0.0.1:8000\n"

files["frontend/src/main.jsx"] = r"""
import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './style.css';
createRoot(document.getElementById('root')).render(<React.StrictMode><App /></React.StrictMode>);
"""

files["frontend/src/App.jsx"] = r"""
import React, { useEffect, useRef, useState } from 'react';
import { Activity, Bot, BrainCircuit, Code2, Cpu, FileText, Mic, MicOff, Plus, Send, ShieldCheck, Sparkles, Terminal, Volume2 } from 'lucide-react';

const API = import.meta.env.VITE_JIWA_API || 'http://127.0.0.1:8000';

export default function App() {
  const [message, setMessage] = useState('');
  const [chat, setChat] = useState([{role:'assistant', content:'Hello. I am JIWA. I can help with research, coding, data analysis and your daily workflows. What shall we work on?'}]);
  const [tasks, setTasks] = useState([]);
  const [agents, setAgents] = useState([]);
  const [health, setHealth] = useState('checking');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [taskTitle, setTaskTitle] = useState('');
  const [notice, setNotice] = useState('');
  const recognition = useRef(null);
  const bottom = useRef(null);

  async function load() {
    try {
      const [h,t,a] = await Promise.all([
        fetch(`${API}/api/health`).then(r=>r.json()),
        fetch(`${API}/api/tasks`).then(r=>r.json()),
        fetch(`${API}/api/agents`).then(r=>r.json())
      ]);
      setHealth(h.status); setTasks(t); setAgents(a);
    } catch { setHealth('offline'); }
  }
  useEffect(()=>{ load(); const id=setInterval(load,10000); return ()=>clearInterval(id); },[]);
  useEffect(()=>bottom.current?.scrollIntoView({behavior:'smooth'}),[chat]);

  async function send(text=message) {
    const value=text.trim(); if(!value || busy) return;
    setMessage(''); setChat(c=>[...c,{role:'user',content:value}]); setBusy(true);
    try {
      const res=await fetch(`${API}/api/chat`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:value})});
      const data=await res.json(); if(!res.ok) throw new Error(data.detail||'Request failed');
      setChat(c=>[...c,{role:'assistant',content:data.reply,mode:data.mode}]);
    } catch(e) { setChat(c=>[...c,{role:'assistant',content:`Connection issue: ${e.message}. Check that the JIWA API is running.`}]); }
    finally { setBusy(false); }
  }

  async function addTask(e) {
    e.preventDefault(); if(!taskTitle.trim()) return;
    try {
      await fetch(`${API}/api/tasks`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:taskTitle,priority:'normal'})});
      setTaskTitle(''); setNotice('Task added'); load();
    } catch { setNotice('Could not reach API'); }
  }

  function toggleVoice() {
    const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
    if(!SR) { setNotice('Speech recognition is not supported in this browser. Try a supported Chromium browser.'); return; }
    if(listening) { recognition.current?.stop(); setListening(false); return; }
    const r=new SR(); r.lang='en-IN'; r.interimResults=false; r.continuous=false;
    r.onresult=e=>{ const spoken=e.results[0][0].transcript; setMessage(spoken); send(spoken); };
    r.onend=()=>setListening(false); r.onerror=()=>{setListening(false);setNotice('Microphone recognition error or permission denied.');};
    recognition.current=r; r.start(); setListening(true);
  }

  function speak(text) {
    if(!('speechSynthesis' in window)) return setNotice('Speech synthesis unavailable in this browser.');
    window.speechSynthesis.cancel();
    const utterance=new SpeechSynthesisUtterance(text); utterance.lang='en-IN'; window.speechSynthesis.speak(utterance);
  }

  return <div className="shell">
    <aside className="sidebar">
      <div className="brand"><div className="brandmark"><BrainCircuit size={25}/></div><div><b>JIWA</b><small>INTELLIGENCE SYSTEM</small></div></div>
      <div className="navlabel">WORKSPACE</div>
      <a className="nav active"><Bot size={17}/> AI Assistant</a>
      <a className="nav"><Activity size={17}/> Task center</a>
      <a className="nav"><Cpu size={17}/> AI agents</a>
      <a className="nav"><FileText size={17}/> Knowledge base</a>
      <a className="nav"><Terminal size={17}/> Automation</a>
      <div className="sidebottom"><div className="secure"><ShieldCheck size={17}/><span>Permission-first control<small>Desktop actions are gated</small></span></div><div className="profile"><div className="avatar">J</div><span>JIWA Workspace<small>Local instance</small></span></div></div>
    </aside>
    <main className="main">
      <header className="topbar"><div><div className="eyebrow">PERSONAL AI OPERATING SYSTEM</div><h1>Command center</h1></div><div className="status"><i className={health==='ok'?'online':'offline'}></i> API {health}</div></header>
      <section className="metrics">
        <div className="metric"><span>CORE STATUS</span><b><i className={health==='ok'?'online':'offline'}></i> {health==='ok'?'Operational':'Unavailable'}</b><small>Local API connection</small></div>
        <div className="metric"><span>AI AGENTS</span><b>{agents.length || '—'} <small>registered</small></b><small>Modular agent registry</small></div>
        <div className="metric"><span>TASKS</span><b>{tasks.length}</b><small>Saved in local database</small></div>
        <div className="metric"><span>SECURITY</span><b><ShieldCheck size={17}/> Protected</b><small>Actions require confirmation</small></div>
      </section>
      <div className="contentgrid">
        <section className="panel chatpanel">
          <div className="panelhead"><div><div className="paneltitle"><Sparkles size={18}/> JIWA conversation</div><small>Ask, plan, reason and create</small></div><span className="tag">LIVE SESSION</span></div>
          <div className="messages">{chat.map((m,i)=><div className={`bubble ${m.role}`} key={i}><div className="bubblelabel">{m.role==='assistant'?'JIWA CORE':'YOU'}</div><p>{m.content}</p>{m.role==='assistant'&&<button className="tiny" onClick={()=>speak(m.content)} title="Read aloud"><Volume2 size={14}/></button>}</div>)}{busy&&<div className="bubble assistant"><div className="bubblelabel">JIWA CORE</div><p className="pulse">Thinking…</p></div>}<div ref={bottom}/></div>
          <div className="composer"><button className={`mic ${listening?'recording':''}`} onClick={toggleVoice} title="Voice input">{listening?<MicOff size={18}/>:<Mic size={18}/>}</button><input value={message} onChange={e=>setMessage(e.target.value)} onKeyDown={e=>e.key==='Enter'&&send()} placeholder="Tell JIWA what you want to accomplish…"/><button className="send" onClick={()=>send()} disabled={busy}><Send size={17}/></button></div>
          <div className="hint">Voice recognition depends on browser support and microphone permission.</div>
        </section>
        <section className="panel agentspanel"><div className="panelhead"><div><div className="paneltitle"><Cpu size={18}/> Agent network</div><small>Specialized capability registry</small></div></div>
          {agents.map(a=><div className="agent" key={a.id}><div className="agenticon">{a.id==='coder'?<Code2 size={17}/>:<Bot size={17}/>}</div><div><b>{a.name}</b><small>{a.purpose}</small></div><span className="ready">{a.status}</span></div>)}
          <div className="note"><ShieldCheck size={17}/> Agents are capability definitions. Tool execution must be explicitly integrated and permissioned.</div>
        </section>
        <section className="panel taskspanel"><div className="panelhead"><div><div className="paneltitle"><Activity size={18}/> Task center</div><small>Capture and track your work</small></div></div>
          <form className="taskform" onSubmit={addTask}><input value={taskTitle} onChange={e=>setTaskTitle(e.target.value)} placeholder="Add a task…"/><button className="add" type="submit"><Plus size={17}/></button></form>
          {tasks.length===0?<div className="empty">No tasks yet. Add your first task above.</div>:tasks.slice(0,7).map(t=><div className="task" key={t.id}><span className="taskdot"/><div><b>{t.title}</b><small>{t.priority} priority · {t.status}</small></div></div>)}
          {notice&&<div className="notice">{notice}</div>}
        </section>
      </div>
      <footer>JIWA AI · Local-first foundation · Keep credentials private · Verify actions before execution</footer>
    </main>
  </div>;
}
"""

files["frontend/src/style.css"] = r"""
@import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Space+Grotesk:wght@400;500;600;700&display=swap');
:root{font-family:'DM Sans',sans-serif;color:#e8eefb;background:#080d19;font-synthesis:none}*{box-sizing:border-box}body{margin:0;min-width:320px;background:radial-gradient(circle at 72% -10%,#162c4b 0,transparent 35%),#080d19}.shell{min-height:100vh;display:flex}.sidebar{width:245px;border-right:1px solid #1c2a40;background:#0a1220;padding:27px 17px;display:flex;flex-direction:column;flex-shrink:0}.brand{display:flex;gap:11px;align-items:center;padding:0 8px 38px}.brandmark{width:42px;height:42px;border-radius:13px;background:linear-gradient(135deg,#1c9ec5,#6257e8);display:grid;place-items:center;box-shadow:0 0 28px #2589ba55}.brand b{font:700 21px 'Space Grotesk';letter-spacing:2px;display:block}.brand small,.profile small{display:block;color:#7e91ac;font-size:9px;letter-spacing:1.4px;margin-top:2px}.navlabel,.eyebrow{font-size:10px;letter-spacing:1.7px;color:#7185a3;font-weight:700}.navlabel{padding:0 10px 12px}.nav{display:flex;align-items:center;gap:12px;color:#91a2bc;padding:12px;border-radius:9px;font-size:13px;margin:2px 0}.nav.active{background:#15324a;color:#71dcf4;border:1px solid #20506a}.sidebottom{margin-top:auto}.secure{display:flex;gap:10px;align-items:center;border:1px solid #21344b;background:#101d2c;border-radius:10px;padding:12px;color:#7ad8bd;font-size:11px}.secure small{display:block;color:#8193a9;font-size:10px;margin-top:3px}.profile{border-top:1px solid #1c2a40;margin-top:20px;padding:19px 5px 0;display:flex;gap:10px;align-items:center;font-size:12px}.avatar{width:34px;height:34px;border-radius:50%;display:grid;place-items:center;background:#24465e;color:#a5eaff;font-weight:700}.main{padding:30px 36px;max-width:1600px;width:100%;margin:auto}.topbar{display:flex;justify-content:space-between;align-items:center;margin-bottom:24px}.topbar h1{font:600 28px 'Space Grotesk';margin:7px 0 0}.status{font-size:12px;color:#9aacbf;border:1px solid #263a51;padding:9px 13px;border-radius:30px;background:#0e1b2a}.online,.offline{width:7px;height:7px;border-radius:50%;display:inline-block;background:#43d6a0;margin-right:5px}.offline{background:#e58a75}.metrics{display:grid;grid-template-columns:repeat(4,1fr);gap:13px;margin-bottom:17px}.metric,.panel{background:linear-gradient(145deg,#111e30,#0d1726);border:1px solid #1e3048;border-radius:13px}.metric{padding:16px}.metric>span{font-size:9px;letter-spacing:1.5px;color:#8497b2}.metric b{display:flex;align-items:center;gap:7px;font:600 17px 'Space Grotesk';margin:10px 0 5px}.metric b small{font:400 11px 'DM Sans';color:#9aabc0}.metric>small{font-size:10px;color:#7487a1}.contentgrid{display:grid;grid-template-columns:minmax(0,1.45fr) minmax(300px,.85fr);gap:15px}.panel{padding:18px;min-width:0}.chatpanel{grid-row:span 2;min-height:590px;display:flex;flex-direction:column}.panelhead{display:flex;align-items:center;justify-content:space-between;padding-bottom:15px;border-bottom:1px solid #203149}.paneltitle{display:flex;align-items:center;gap:8px;font:600 15px 'Space Grotesk'}.paneltitle svg{color:#63cde9}.panelhead small{display:block;color:#8193ab;font-size:10px;margin:5px 0 0}.tag{font-size:9px;letter-spacing:1px;color:#68d9c0;background:#15372f;padding:6px 9px;border-radius:20px}.messages{flex:1;overflow:auto;max-height:470px;padding:18px 4px}.bubble{max-width:88%;padding:12px 14px;border-radius:11px;margin:0 0 13px;position:relative}.bubble.assistant{background:#14283a;border:1px solid #23435a}.bubble.user{background:#25345b;border:1px solid #3c4d7b;margin-left:auto}.bubblelabel{font-size:9px;letter-spacing:1.4px;color:#6ed4ed;font-weight:700}.bubble p{font-size:12px;line-height:1.65;white-space:pre-wrap;margin:7px 0 0}.tiny{border:0;background:transparent;color:#86a6c1;cursor:pointer;padding:4px;margin-top:4px}.composer{display:flex;gap:9px;align-items:center;border:1px solid #2b4560;background:#0a1422;border-radius:10px;padding:7px}.composer input,.taskform input{flex:1;min-width:0;border:0;outline:0;background:transparent;color:#eaf1fc;padding:9px;font:12px 'DM Sans'}.composer input::placeholder,.taskform input::placeholder{color:#647a95}.mic,.send,.add{border:0;cursor:pointer;border-radius:8px;display:grid;place-items:center}.mic{width:36px;height:36px;background:#1b3045;color:#8eb7d0}.mic.recording{background:#713343;color:#fff}.send,.add{width:36px;height:36px;background:#1b9fc1;color:white}.send:disabled{opacity:.5}.hint{font-size:9px;color:#6d819a;margin:9px 3px 0}.agent{display:flex;align-items:center;gap:10px;padding:13px 0;border-bottom:1px solid #1b2a3e}.agenticon{width:34px;height:34px;display:grid;place-items:center;background:#1b3046;color:#7cd7ee;border-radius:9px}.agent b,.task b{font-size:11px;display:block}.agent small,.task small{font-size:9px;color:#8295ad;display:block;margin-top:4px}.ready{margin-left:auto;font-size:9px;color:#67d9b7;background:#14362f;padding:5px 7px;border-radius:12px}.note{display:flex;gap:8px;align-items:flex-start;margin-top:15px;color:#8ca0b7;font-size:10px;line-height:1.5}.note svg{color:#6bd9b8;flex-shrink:0}.taskform{display:flex;gap:6px;margin:14px 0}.taskform input{border:1px solid #263b54;background:#0a1422;border-radius:8px}.task{display:flex;gap:10px;align-items:center;padding:10px 3px;border-bottom:1px solid #1b2a3e}.taskdot{width:7px;height:7px;border-radius:50%;background:#51cbb8}.empty{font-size:11px;color:#8093ad;padding:20px 0}.notice{font-size:10px;color:#71d8bc;margin-top:8px}footer{text-align:center;color:#536984;font-size:9px;margin:22px 0 0}.pulse{animation:pulse 1.2s infinite}@keyframes pulse{50%{opacity:.45}}@media(max-width:900px){.sidebar{width:70px;padding:20px 10px}.brand{padding:0 2px 30px}.brand>div:last-child,.navlabel,.nav:not(.active),.nav.active{font-size:0}.brandmark{width:42px}.nav{justify-content:center}.nav.active{font-size:0}.sidebottom .secure span,.profile span{display:none}.contentgrid{grid-template-columns:1fr}.chatpanel{grid-row:auto;min-height:480px}.metrics{grid-template-columns:repeat(2,1fr)}}@media(max-width:560px){.main{padding:20px 12px}.metrics{grid-template-columns:1fr 1fr;gap:8px}.metric{padding:12px}.metric b{font-size:14px}.topbar h1{font-size:23px}.status{font-size:10px}.sidebar{width:56px}.panel{padding:13px}}
"""

files["desktop/requirements.txt"] = "PySide6>=6.7,<7\n"
files["desktop/jiwa_desktop.py"] = r"""
import sys
from PySide6.QtWidgets import QApplication, QMainWindow, QMessageBox
from PySide6.QtCore import QUrl
from PySide6.QtWebEngineWidgets import QWebEngineView

class JIWAWindow(QMainWindow):
    def __init__(self):
        super().__init__()
        self.setWindowTitle("JIWA AI — Personal Intelligence System")
        self.resize(1440, 920)
        view = QWebEngineView()
        view.setUrl(QUrl("http://127.0.0.1:5173"))
        self.setCentralWidget(view)

if __name__ == "__main__":
    app = QApplication(sys.argv)
    window = JIWAWindow()
    window.show()
    sys.exit(app.exec())
"""

files["docker-compose.yml"] = r"""
services:
  db:
    image: pgvector/pgvector:pg16
    environment:
      POSTGRES_DB: jiwa
      POSTGRES_USER: jiwa
      POSTGRES_PASSWORD: change-this-password
    ports:
      - "5432:5432"
    volumes:
      - jiwa_pg:/var/lib/postgresql/data
  redis:
    image: redis:7-alpine
    ports:
      - "6379:6379"
  api:
    build: ./backend
    env_file:
      - ./backend/.env
    environment:
      DATABASE_URL: postgresql+psycopg://jiwa:change-this-password@db:5432/jiwa
      REDIS_URL: redis://redis:6379/0
    ports:
      - "8000:8000"
    depends_on:
      - db
      - redis
volumes:
  jiwa_pg:
"""

files["backend/Dockerfile"] = r"""
FROM python:3.11-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt psycopg[binary]
COPY app ./app
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
"""

files["backend/app/services/README.md"] = """
# Services extension points

- `llm.py`: OpenAI-compatible chat completion integration.
- `automation.py`: deliberately small Windows action allowlist.
- `voice.py`: integration notes for browser speech APIs or local ASR/TTS.
- Add new tools as narrowly-scoped functions with schema validation, permission checks, audit logs and confirmation gates.
"""

for rel, content in files.items():
    p = root / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(textwrap.dedent(content).lstrip("\n"), encoding="utf-8")

zip_path = Path("/mnt/data/jiwa-ai-starter.zip")
with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as z:
    for p in root.rglob("*"):
        if p.is_file():
            z.write(p, p.relative_to(root.parent))

print(f"Created {zip_path} with {len(files)} files")




from pathlib import Path
import textwrap, zipfile, json

root = Path("/mnt/data/jiwa-ai")
files = {
"README.md": r"""
# JIWA AI — Windows Desktop + Web Dashboard

Runnable local-first foundation with FastAPI, React/Vite, PySide6 desktop shell,
optional OpenAI-compatible model connection, task storage and permission-gated
Windows application launching.

## Requirements
Windows 10/11, Python 3.11+, Node.js 20+, Git. Docker Desktop is optional.
An LLM API key is optional; without it JIWA runs in demo mode.

## Backend (PowerShell)
```powershell
cd backend
py -3.11 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r requirements.txt
Copy-Item .env.example .env
# Edit .env and set JIWA_API_KEY and JIWA_MODEL if using a hosted model.
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```
API docs: http://127.0.0.1:8000/docs

## Dashboard (second PowerShell)
```powershell
cd frontend
npm install
Copy-Item .env.example .env
npm run dev
```
Open http://127.0.0.1:5173

## Windows desktop shell (third PowerShell)
```powershell
cd desktop
py -3.11 -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python jiwa_desktop.py
```
The native window loads the local web dashboard.

## Docker
```powershell
Copy-Item backend/.env.example backend/.env
docker compose up --build
```
API: http://localhost:8000. Change the development database password before use.

## Safety
Desktop control is disabled by default. To enable the three allowlisted demo
actions, set `JIWA_ENABLE_DESKTOP_CONTROL=true` in backend/.env and restart.
The API binds to localhost by default. Do not expose it publicly without HTTPS,
authentication, per-user authorization, rate limits and network restrictions.
Never commit .env files or credentials. Do not add arbitrary shell execution.
Consequential actions (deleting files, sending messages, purchases, installs)
must require explicit confirmation.

## Current scope and production hardening
This is a runnable foundation, not a security-certified autonomous operating
system. The chat, tasks, dashboard, agent registry, desktop shell and basic
allowlisted app launching are implemented. Voice uses browser speech APIs where
supported. Before production, add user accounts, per-user data isolation,
Alembic migrations, backups, audit logs, rate limiting, tests, signed packaging,
monitoring, offline ASR/TTS model management and explicit confirmation flows.
""",
".gitignore": ".env\n.venv/\nvenv/\n__pycache__/\n*.py[cod]\n.pytest_cache/\nnode_modules/\ndist/\nbuild/\n*.sqlite3\n*.db\n*.log\n",
".env.example": """
JIWA_ENV=development
JIWA_HOST=127.0.0.1
JIWA_PORT=8000
JIWA_API_KEY=
JIWA_BASE_URL=https://api.openai.com/v1
JIWA_MODEL=
JIWA_JWT_SECRET=CHANGE_THIS_TO_A_LONG_RANDOM_SECRET
JIWA_ENABLE_DESKTOP_CONTROL=false
JIWA_ALLOWED_ORIGINS=http://localhost:5173,http://127.0.0.1:5173
DATABASE_URL=sqlite:///./jiwa.db
REDIS_URL=redis://localhost:6379/0
""",
"backend/.env.example": """
JIWA_ENV=development
JIWA_HOST=127.0.0.1
JIWA_PORT=8000
JIWA_API_KEY=
JIWA_BASE_URL=https://api.openai.com/v1
JIWA_MODEL=
JIWA_JWT_SECRET=CHANGE_THIS_TO_A_LONG_RANDOM_SECRET
JIWA_ENABLE_DESKTOP_CONTROL=false
JIWA_ALLOWED_ORIGINS=http://localhost:5173,http://127.0.0.1:5173
DATABASE_URL=sqlite:///./jiwa.db
REDIS_URL=redis://localhost:6379/0
""",
"backend/requirements.txt": """
fastapi>=0.115,<1
uvicorn[standard]>=0.30,<1
pydantic-settings>=2.4,<3
pydantic>=2.8,<3
httpx>=0.27,<1
python-dotenv>=1,<2
SQLAlchemy>=2.0,<3
PyJWT>=2.9,<3
pwdlib[argon2]>=0.2,<1
python-multipart>=0.0.9
pytest>=8,<9
pyautogui>=0.9.54; platform_system == "Windows"
pywin32>=306; platform_system == "Windows"
""",
"backend/app/__init__.py": "",
"backend/app/core/__init__.py": "",
"backend/app/services/__init__.py": "",
"backend/app/agents/__init__.py": "",
"backend/app/core/config.py": r"""
from pydantic_settings import BaseSettings, SettingsConfigDict

class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")
    jiwa_env: str = "development"
    jiwa_host: str = "127.0.0.1"
    jiwa_port: int = 8000
    jiwa_api_key: str = ""
    jiwa_base_url: str = "https://api.openai.com/v1"
    jiwa_model: str = ""
    jiwa_jwt_secret: str = "CHANGE_ME"
    jiwa_enable_desktop_control: bool = False
    jiwa_allowed_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    database_url: str = "sqlite:///./jiwa.db"
    redis_url: str = "redis://localhost:6379/0"

settings = Settings()
""",
"backend/app/schemas.py": r"""
from pydantic import BaseModel, Field
from typing import Literal, Optional
from datetime import datetime

class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=12000)
    conversation_id: Optional[str] = None

class ChatResponse(BaseModel):
    reply: str
    conversation_id: str
    mode: Literal["model", "mock"]

class TaskCreate(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=5000)
    priority: Literal["low", "normal", "high"] = "normal"

class TaskOut(BaseModel):
    id: str
    title: str
    description: str
    priority: str
    status: str
    created_at: datetime

class AutomationRequest(BaseModel):
    action: Literal["open_notepad", "open_calculator", "open_browser"]
    confirmed: bool = False
""",
"backend/app/services/llm.py": r"""
import httpx
from app.core.config import settings

class LLMService:
    async def chat(self, message: str) -> tuple[str, str]:
        if not settings.jiwa_api_key or not settings.jiwa_model:
            return ("JIWA is running in demo mode. Add JIWA_API_KEY and JIWA_MODEL "
                    "to backend/.env to connect your model provider.", "mock")
        url = settings.jiwa_base_url.rstrip("/") + "/chat/completions"
        headers = {"Authorization": f"Bearer {settings.jiwa_api_key}"}
        payload = {
            "model": settings.jiwa_model,
            "messages": [
                {"role": "system", "content":
                 "You are JIWA, a careful personal AI assistant. Be accurate, state uncertainty, "
                 "and ask before consequential actions. Never claim a tool action succeeded "
                 "unless a tool confirms it."},
                {"role": "user", "content": message}
            ],
            "temperature": 0.4
        }
        async with httpx.AsyncClient(timeout=60) as client:
            response = await client.post(url, headers=headers, json=payload)
            response.raise_for_status()
            data = response.json()
        return data["choices"][0]["message"]["content"], "model"

llm_service = LLMService()
""",
"backend/app/services/automation.py": r"""
import subprocess
import platform
from app.core.config import settings

ALLOWED = {
    "open_notepad": ["notepad.exe"],
    "open_calculator": ["calc.exe"],
    "open_browser": ["cmd", "/c", "start", "", "https://www.google.com"],
}

def run_desktop_action(action: str) -> dict:
    if not settings.jiwa_enable_desktop_control:
        raise PermissionError("Desktop control is disabled in configuration.")
    if platform.system() != "Windows":
        raise RuntimeError("This action is supported only on Windows.")
    if action not in ALLOWED:
        raise ValueError("Action is not allowlisted.")
    subprocess.Popen(ALLOWED[action], shell=False)
    return {"action": action, "status": "started"}
""",
"backend/app/services/voice.py": """
# Voice integration boundary.
# The React dashboard uses browser SpeechRecognition and SpeechSynthesis when
# available. For private offline transcription, add a locally managed
# faster-whisper model here. Do not persist microphone audio by default.
""",
"backend/app/agents/registry.py": r"""
AGENTS = [
    {"id":"core","name":"JIWA Core","purpose":"Orchestrates requests and tools","status":"online"},
    {"id":"research","name":"Research Agent","purpose":"Plans evidence-based research","status":"ready"},
    {"id":"coder","name":"Coder Agent","purpose":"Software design and coding assistance","status":"ready"},
    {"id":"data","name":"Data Agent","purpose":"SQL, analytics and data interpretation","status":"ready"},
    {"id":"document","name":"Document Agent","purpose":"Document understanding and summaries","status":"ready"},
]
""",
"backend/app/db.py": r"""
from sqlalchemy import create_engine, String, DateTime, Text, select
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, sessionmaker
from datetime import datetime, timezone
from uuid import uuid4
from app.core.config import settings

connect_args = {"check_same_thread": False} if settings.database_url.startswith("sqlite") else {}
engine = create_engine(settings.database_url, connect_args=connect_args, pool_pre_ping=True)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)

class Base(DeclarativeBase):
    pass

class Task(Base):
    __tablename__ = "tasks"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text, default="")
    priority: Mapped[str] = mapped_column(String(20), default="normal")
    status: Mapped[str] = mapped_column(String(20), default="queued")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))

def init_db():
    Base.metadata.create_all(bind=engine)
""",
"backend/app/main.py": r"""
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import select
from uuid import uuid4
from app.core.config import settings
from app.schemas import ChatRequest, ChatResponse, TaskCreate, TaskOut, AutomationRequest
from app.services.llm import llm_service
from app.services.automation import run_desktop_action
from app.agents.registry import AGENTS
from app.db import init_db, SessionLocal, Task

app = FastAPI(title="JIWA AI API", version="0.1.0")
origins = [x.strip() for x in settings.jiwa_allowed_origins.split(",") if x.strip()]
app.add_middleware(CORSMiddleware, allow_origins=origins, allow_credentials=True,
                   allow_methods=["GET","POST","OPTIONS"],
                   allow_headers=["Content-Type","Authorization"])

@app.on_event("startup")
def startup():
    init_db()

@app.get("/api/health")
def health():
    return {"status":"ok","service":"jiwa-api","environment":settings.jiwa_env}

@app.get("/api/agents")
def agents():
    return AGENTS

@app.post("/api/chat", response_model=ChatResponse)
async def chat(body: ChatRequest):
    try:
        reply, mode = await llm_service.chat(body.message)
        return ChatResponse(reply=reply, conversation_id=body.conversation_id or str(uuid4()), mode=mode)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Model provider request failed: {type(exc).__name__}")

@app.get("/api/tasks", response_model=list[TaskOut])
def list_tasks():
    with SessionLocal() as db:
        return db.scalars(select(Task).order_by(Task.created_at.desc())).all()

@app.post("/api/tasks", response_model=TaskOut)
def create_task(body: TaskCreate):
    with SessionLocal() as db:
        item = Task(title=body.title, description=body.description, priority=body.priority)
        db.add(item)
        db.commit()
        db.refresh(item)
        return item

@app.post("/api/automation/run")
def automation(body: AutomationRequest):
    if not body.confirmed:
        raise HTTPException(status_code=409, detail="Explicit confirmation is required.")
    try:
        return run_desktop_action(body.action)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc))
""",
"backend/tests/test_health.py": r"""
from fastapi.testclient import TestClient
from app.main import app

def test_health():
    client = TestClient(app)
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"
""",
"backend/Dockerfile": r"""
FROM python:3.11-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt psycopg[binary]
COPY app ./app
EXPOSE 8000
CMD ["uvicorn","app.main:app","--host","0.0.0.0","--port","8000"]
""",
"frontend/package.json": json.dumps({
    "name":"jiwa-dashboard","private":True,"version":"0.1.0","type":"module",
    "scripts":{"dev":"vite --host 127.0.0.1","build":"vite build","preview":"vite preview"},
    "dependencies":{"@vitejs/plugin-react":"latest","vite":"latest","typescript":"latest","react":"latest","react-dom":"latest","lucide-react":"latest"}
},indent=2),
"frontend/index.html": """<!doctype html><html lang="en"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width, initial-scale=1.0"/><title>JIWA AI</title></head><body><div id="root"></div><script type="module" src="/src/main.jsx"></script></body></html>""",
"frontend/.env.example": "VITE_JIWA_API=http://127.0.0.1:8000\n",
"frontend/src/main.jsx": """import React from 'react';import{createRoot}from'react-dom/client';import App from './App.jsx';import './style.css';createRoot(document.getElementById('root')).render(<React.StrictMode><App/></React.StrictMode>);""",
"frontend/src/App.jsx": r"""
import React,{useEffect,useRef,useState}from'react';
import{Activity,Bot,BrainCircuit,Code2,Cpu,FileText,Mic,MicOff,Plus,Send,ShieldCheck,Sparkles,Volume2}from'lucide-react';
const API=import.meta.env.VITE_JIWA_API||'http://127.0.0.1:8000';
export default function App(){
 const[message,setMessage]=useState(''),[chat,setChat]=useState([{role:'assistant',content:'Hello. I am JIWA. I can help with research, coding, data analysis and workflows. What shall we work on?'}]);
 const[tasks,setTasks]=useState([]),[agents,setAgents]=useState([]),[health,setHealth]=useState('checking'),[busy,setBusy]=useState(false),[listening,setListening]=useState(false),[taskTitle,setTaskTitle]=useState(''),[notice,setNotice]=useState('');
 const recognition=useRef(null),bottom=useRef(null);
 async function load(){try{const[h,t,a]=await Promise.all([fetch(`${API}/api/health`).then(r=>r.json()),fetch(`${API}/api/tasks`).then(r=>r.json()),fetch(`${API}/api/agents`).then(r=>r.json())]);setHealth(h.status);setTasks(t);setAgents(a)}catch{setHealth('offline')}}
 useEffect(()=>{load();const id=setInterval(load,10000);return()=>clearInterval(id)},[]);
 useEffect(()=>bottom.current?.scrollIntoView({behavior:'smooth'}),[chat]);
 async function send(text=message){const value=text.trim();if(!value||busy)return;setMessage('');setChat(c=>[...c,{role:'user',content:value}]);setBusy(true);try{const res=await fetch(`${API}/api/chat`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:value})});const data=await res.json();if(!res.ok)throw Error(data.detail||'Request failed');setChat(c=>[...c,{role:'assistant',content:data.reply,mode:data.mode}])}catch(e){setChat(c=>[...c,{role:'assistant',content:`Connection issue: ${e.message}. Check the JIWA API.`}])}finally{setBusy(false)}}
 async function addTask(e){e.preventDefault();if(!taskTitle.trim())return;try{await fetch(`${API}/api/tasks`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:taskTitle,priority:'normal'})});setTaskTitle('');setNotice('Task added');load()}catch{setNotice('Could not reach API')}}
 function toggleVoice(){const SR=window.SpeechRecognition||window.webkitSpeechRecognition;if(!SR){setNotice('Speech recognition is not supported in this browser.');return}if(listening){recognition.current?.stop();setListening(false);return}const r=new SR();r.lang='en-IN';r.interimResults=false;r.continuous=false;r.onresult=e=>{const spoken=e.results[0][0].transcript;setMessage(spoken);send(spoken)};r.onend=()=>setListening(false);r.onerror=()=>{setListening(false);setNotice('Microphone permission or recognition error.')};recognition.current=r;r.start();setListening(true)}
 function speak(text){if(!('speechSynthesis'in window))return setNotice('Speech synthesis unavailable.');window.speechSynthesis.cancel();const u=new SpeechSynthesisUtterance(text);u.lang='en-IN';window.speechSynthesis.speak(u)}
 return <div className="shell"><aside className="sidebar"><div className="brand"><div className="brandmark"><BrainCircuit size={25}/></div><div><b>JIWA</b><small>INTELLIGENCE SYSTEM</small></div></div><div className="navlabel">WORKSPACE</div><a className="nav active"><Bot size={17}/> AI Assistant</a><a className="nav"><Activity size={17}/> Task center</a><a className="nav"><Cpu size={17}/> AI agents</a><a className="nav"><FileText size={17}/> Knowledge base</a><div className="sidebottom"><div className="secure"><ShieldCheck size={17}/><span>Permission-first control<small>Desktop actions are gated</small></span></div><div className="profile"><div className="avatar">J</div><span>JIWA Workspace<small>Local instance</small></span></div></div></aside>
 <main className="main"><header className="topbar"><div><div className="eyebrow">PERSONAL AI OPERATING SYSTEM</div><h1>Command center</h1></div><div className="status"><i className={health==='ok'?'online':'offline'}></i> API {health}</div></header>
 <section className="metrics"><div className="metric"><span>CORE STATUS</span><b><i className={health==='ok'?'online':'offline'}></i>{health==='ok'?'Operational':'Unavailable'}</b><small>Local API connection</small></div><div className="metric"><span>AI AGENTS</span><b>{agents.length||'—'}</b><small>Registered capabilities</small></div><div className="metric"><span>TASKS</span><b>{tasks.length}</b><small>Saved locally</small></div><div className="metric"><span>SECURITY</span><b><ShieldCheck size={17}/> Protected</b><small>Actions require confirmation</small></div></section>
 <div className="contentgrid"><section className="panel chatpanel"><div className="panelhead"><div><div className="paneltitle"><Sparkles size={18}/> JIWA conversation</div><small>Ask, plan, reason and create</small></div><span className="tag">LIVE SESSION</span></div><div className="messages">{chat.map((m,i)=><div className={`bubble ${m.role}`} key={i}><div className="bubblelabel">{m.role==='assistant'?'JIWA CORE':'YOU'}</div><p>{m.content}</p>{m.role==='assistant'&&<button className="tiny" onClick={()=>speak(m.content)} title="Read aloud"><Volume2 size={14}/></button>}</div>)}{busy&&<div className="bubble assistant"><div className="bubblelabel">JIWA CORE</div><p className="pulse">Thinking...</p></div>}<div ref={bottom}/></div><div className="composer"><button className={`mic ${listening?'recording':''}`} onClick={toggleVoice} title="Voice input">{listening?<MicOff size={18}/>:<Mic size={18}/>}</button><input value={message} onChange={e=>setMessage(e.target.value)} onKeyDown={e=>e.key==='Enter'&&send()} placeholder="Tell JIWA what you want to accomplish..."/><button className="send" onClick={()=>send()} disabled={busy}><Send size={17}/></button></div><div className="hint">Browser voice recognition requires microphone permission and supported browser APIs.</div></section>
 <section className="panel"><div className="panelhead"><div><div className="paneltitle"><Cpu size={18}/> Agent network</div><small>Specialized capability registry</small></div></div>{agents.map(a=><div className="agent" key={a.id}><div className="agenticon">{a.id==='coder'?<Code2 size={17}/>:<Bot size={17}/>}</div><div><b>{a.name}</b><small>{a.purpose}</small></div><span className="ready">{a.status}</span></div>)}<div className="note"><ShieldCheck size={17}/> Agent entries are capability definitions; tool execution must be integrated and permissioned.</div></section>
 <section className="panel"><div className="panelhead"><div><div className="paneltitle"><Activity size={18}/> Task center</div><small>Capture and track your work</small></div></div><form className="taskform" onSubmit={addTask}><input value={taskTitle} onChange={e=>setTaskTitle(e.target.value)} placeholder="Add a task..."/><button className="add" type="submit"><Plus size={17}/></button></form>{tasks.length===0?<div className="empty">No tasks yet. Add your first task above.</div>:tasks.slice(0,7).map(t=><div className="task" key={t.id}><span className="taskdot"/><div><b>{t.title}</b><small>{t.priority} priority · {t.status}</small></div></div>)}{notice&&<div className="notice">{notice}</div>}</section></div><footer>JIWA AI · Local-first foundation · Keep credentials private · Verify actions before execution</footer></main></div>
}
""",
"frontend/src/style.css": r"""
@import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Space+Grotesk:wght@400;500;600;700&display=swap');
:root{font-family:'DM Sans',sans-serif;color:#e8eefb;background:#080d19}*{box-sizing:border-box}body{margin:0;min-width:320px;background:radial-gradient(circle at 72% -10%,#162c4b 0,transparent 35%),#080d19}.shell{min-height:100vh;display:flex}.sidebar{width:245px;border-right:1px solid #1c2a40;background:#0a1220;padding:27px 17px;display:flex;flex-direction:column;flex-shrink:0}.brand{display:flex;gap:11px;align-items:center;padding:0 8px 38px}.brandmark{width:42px;height:42px;border-radius:13px;background:linear-gradient(135deg,#1c9ec5,#6257e8);display:grid;place-items:center}.brand b{font:700 21px 'Space Grotesk';letter-spacing:2px;display:block}.brand small,.profile small{display:block;color:#7e91ac;font-size:9px;letter-spacing:1.4px;margin-top:2px}.navlabel,.eyebrow{font-size:10px;letter-spacing:1.7px;color:#7185a3;font-weight:700}.navlabel{padding:0 10px 12px}.nav{display:flex;align-items:center;gap:12px;color:#91a2bc;padding:12px;border-radius:9px;font-size:13px;margin:2px 0}.nav.active{background:#15324a;color:#71dcf4;border:1px solid #20506a}.sidebottom{margin-top:auto}.secure{display:flex;gap:10px;align-items:center;border:1px solid #21344b;background:#101d2c;border-radius:10px;padding:12px;color:#7ad8bd;font-size:11px}.secure small{display:block;color:#8193a9;font-size:10px;margin-top:3px}.profile{border-top:1px solid #1c2a40;margin-top:20px;padding:19px 5px 0;display:flex;gap:10px;align-items:center;font-size:12px}.avatar{width:34px;height:34px;border-radius:50%;display:grid;place-items:center;background:#24465e;color:#a5eaff;font-weight:700}.main{padding:30px 36px;max-width:1600px;width:100%;margin:auto}.topbar{display:flex;justify-content:space-between;align-items:center;margin-bottom:24px}.topbar h1{font:600 28px 'Space Grotesk';margin:7px 0 0}.status{font-size:12px;color:#9aacbf;border:1px solid #263a51;padding:9px 13px;border-radius:30px;background:#0e1b2a}.online,.offline{width:7px;height:7px;border-radius:50%;display:inline-block;background:#43d6a0;margin-right:5px}.offline{background:#e58a75}.metrics{display:grid;grid-template-columns:repeat(4,1fr);gap:13px;margin-bottom:17px}.metric,.panel{background:linear-gradient(145deg,#111e30,#0d1726);border:1px solid #1e3048;border-radius:13px}.metric{padding:16px}.metric>span{font-size:9px;letter-spacing:1.5px;color:#8497b2}.metric b{display:flex;align-items:center;gap:7px;font:600 17px 'Space Grotesk';margin:10px 0 5px}.metric>small{font-size:10px;color:#7487a1}.contentgrid{display:grid;grid-template-columns:minmax(0,1.45fr) minmax(300px,.85fr);gap:15px}.panel{padding:18px;min-width:0}.chatpanel{grid-row:span 2;min-height:590px;display:flex;flex-direction:column}.panelhead{display:flex;align-items:center;justify-content:space-between;padding-bottom:15px;border-bottom:1px solid #203149}.paneltitle{display:flex;align-items:center;gap:8px;font:600 15px 'Space Grotesk'}.paneltitle svg{color:#63cde9}.panelhead small{display:block;color:#8193ab;font-size:10px;margin:5px 0 0}.tag{font-size:9px;letter-spacing:1px;color:#68d9c0;background:#15372f;padding:6px 9px;border-radius:20px}.messages{flex:1;overflow:auto;max-height:470px;padding:18px 4px}.bubble{max-width:88%;padding:12px 14px;border-radius:11px;margin:0 0 13px}.bubble.assistant{background:#14283a;border:1px solid #23435a}.bubble.user{background:#25345b;border:1px solid #3c4d7b;margin-left:auto}.bubblelabel{font-size:9px;letter-spacing:1.4px;color:#6ed4ed;font-weight:700}.bubble p{font-size:12px;line-height:1.65;white-space:pre-wrap;margin:7px 0 0}.tiny{border:0;background:transparent;color:#86a6c1;cursor:pointer;padding:4px;margin-top:4px}.composer{display:flex;gap:9px;align-items:center;border:1px solid #2b4560;background:#0a1422;border-radius:10px;padding:7px}.composer input,.taskform input{flex:1;min-width:0;border:0;outline:0;background:transparent;color:#eaf1fc;padding:9px;font:12px 'DM Sans'}.composer input::placeholder,.taskform input::placeholder{color:#647a95}.mic,.send,.add{border:0;cursor:pointer;border-radius:8px;display:grid;place-items:center}.mic{width:36px;height:36px;background:#1b3045;color:#8eb7d0}.mic.recording{background:#713343;color:white}.send,.add{width:36px;height:36px;background:#1b9fc1;color:white}.send:disabled{opacity:.5}.hint{font-size:9px;color:#6d819a;margin:9px 3px 0}.agent{display:flex;align-items:center;gap:10px;padding:13px 0;border-bottom:1px solid #1b2a3e}.agenticon{width:34px;height:34px;display:grid;place-items:center;background:#1b3046;color:#7cd7ee;border-radius:9px}.agent b,.task b{font-size:11px;display:block}.agent small,.task small{font-size:9px;color:#8295ad;display:block;margin-top:4px}.ready{margin-left:auto;font-size:9px;color:#67d9b7;background:#14362f;padding:5px 7px;border-radius:12px}.note{display:flex;gap:8px;align-items:flex-start;margin-top:15px;color:#8ca0b7;font-size:10px;line-height:1.5}.note svg{color:#6bd9b8;flex-shrink:0}.taskform{display:flex;gap:6px;margin:14px 0}.taskform input{border:1px solid #263b54;background:#0a1422;border-radius:8px}.task{display:flex;gap:10px;align-items:center;padding:10px 3px;border-bottom:1px solid #1b2a3e}.taskdot{width:7px;height:7px;border-radius:50%;background:#51cbb8}.empty{font-size:11px;color:#8093ad;padding:20px 0}.notice{font-size:10px;color:#71d8bc;margin-top:8px}footer{text-align:center;color:#536984;font-size:9px;margin:22px 0 0}.pulse{animation:pulse 1.2s infinite}@keyframes pulse{50%{opacity:.45}}@media(max-width:900px){.sidebar{width:70px;padding:20px 10px}.brand{padding:0 2px 30px}.brand>div:last-child,.navlabel{display:none}.nav{justify-content:center;font-size:0}.sidebottom .secure span,.profile span{display:none}.contentgrid{grid-template-columns:1fr}.chatpanel{grid-row:auto;min-height:480px}.metrics{grid-template-columns:repeat(2,1fr)}}@media(max-width:560px){.main{padding:20px 12px}.metrics{gap:8px}.metric{padding:12px}.metric b{font-size:14px}.topbar h1{font-size:23px}.sidebar{width:56px}}
""",
"desktop/requirements.txt": "PySide6>=6.7,<7\n",
"desktop/jiwa_desktop.py": r"""
import sys
from PySide6.QtWidgets import QApplication, QMainWindow
from PySide6.QtCore import QUrl
from PySide6.QtWebEngineWidgets import QWebEngineView

class JIWAWindow(QMainWindow):
    def __init__(self):
        super().__init__()
        self.setWindowTitle("JIWA AI — Personal Intelligence System")
        self.resize(1440, 920)
        view = QWebEngineView()
        view.setUrl(QUrl("http://127.0.0.1:5173"))
        self.setCentralWidget(view)

if __name__ == "__main__":
    app = QApplication(sys.argv)
    window = JIWAWindow()
    window.show()
    sys.exit(app.exec())
""",
"docker-compose.yml": r"""
services:
  db:
    image: pgvector/pgvector:pg16
    environment:
      POSTGRES_DB: jiwa
      POSTGRES_USER: jiwa
      POSTGRES_PASSWORD: change-this-password
    ports: ["5432:5432"]
    volumes: [ "jiwa_pg:/var/lib/postgresql/data" ]
  redis:
    image: redis:7-alpine
    ports: ["6379:6379"]
  api:
    build: ./backend
    env_file: ./backend/.env
    environment:
      DATABASE_URL: postgresql+psycopg://jiwa:change-this-password@db:5432/jiwa
      REDIS_URL: redis://redis:6379/0
    ports: ["8000:8000"]
    depends_on: [db, redis]
volumes:
  jiwa_pg:
"""
}

for rel, content in files.items():
    p = root / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(textwrap.dedent(content).lstrip("\n"), encoding="utf-8")

zip_path = Path("/mnt/data/jiwa-ai-starter.zip")
with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as z:
    for p in root.rglob("*"):
        if p.is_file():
            z.write(p, p.relative_to(root.parent))
print(f"Created {zip_path} with {len(files)} files")
