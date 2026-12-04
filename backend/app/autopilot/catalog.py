"""The Autopilot's specialist agents, the stacks it can build, and the pipeline it shows."""
from __future__ import annotations

AGENTS: list[dict] = [
    {"id": "pm", "name": "Project Manager", "role": "Runs the pipeline, tracks tasks and progress, reports."},
    {"id": "analyst", "name": "Requirements Analyst", "role": "Understands the idea, finds missing information."},
    {"id": "architect", "name": "Software Architect", "role": "Chooses the stack and plans every file."},
    {"id": "designer", "name": "UI/UX Designer", "role": "Picks the design style, colours, type and layout."},
    {"id": "frontend", "name": "Frontend Developer", "role": "Writes pages, components, styles and scripts."},
    {"id": "backend", "name": "Backend Developer", "role": "Writes the API, services and business logic."},
    {"id": "database", "name": "Database Engineer", "role": "Designs schemas, models and data access."},
    {"id": "ml", "name": "AI/ML Engineer", "role": "Adds model calls, data pipelines and ML code."},
    {"id": "integration", "name": "API Integration", "role": "Connects third-party APIs and configuration."},
    {"id": "testing", "name": "Testing Agent", "role": "Writes tests, runs checks and the test suite."},
    {"id": "debugging", "name": "Debugging Agent", "role": "Reads failures and fixes the code, then reruns."},
    {"id": "security", "name": "Security Agent", "role": "Scans for secrets, unsafe code and risky settings."},
    {"id": "performance", "name": "Performance Agent", "role": "Checks file sizes, heavy assets and slow patterns."},
    {"id": "devops", "name": "DevOps Agent", "role": "Writes Dockerfile, env template and run scripts."},
    {"id": "docs", "name": "Documentation Agent", "role": "Writes the README, setup and API docs."},
    {"id": "deploy", "name": "Deployment Agent", "role": "Prepares deployment steps for each platform."},
]
AGENT_NAME = {a["id"]: a["name"] for a in AGENTS}

# Stacks the Autopilot generates and verifies end to end. Anything else is mapped to the closest one.
STACKS: dict[str, dict] = {
    "static-web": {"label": "HTML + CSS + JavaScript website", "language": "web", "preview": True,
                   "test": "node --check app.js", "run": "Open index.html (or the Preview tab)."},
    "react-vite": {"label": "React + Vite web app", "language": "node", "preview": True,
                   "test": "npm run build", "run": "npm install && npm run dev"},
    "python-fastapi": {"label": "Python FastAPI backend (REST API + tests)", "language": "python", "preview": False,
                       "test": "python -m pytest -q", "run": "uvicorn app.main:app --reload"},
    "python-cli": {"label": "Python application / automation script", "language": "python", "preview": False,
                   "test": "python -m pytest -q", "run": "python main.py --help"},
    "node-express": {"label": "Node.js + Express REST API", "language": "node", "preview": False,
                     "test": "npm test", "run": "npm install && npm start"},
}

DESIGN_STYLES = ["Minimalist", "Modern SaaS", "Enterprise", "Futuristic AI", "Glassmorphism", "Material-inspired",
                 "Creative portfolio"]

CATEGORIES = ["website", "web-app", "dashboard", "saas", "e-commerce", "crm-erp", "portfolio", "api", "ai-ml",
              "chatbot", "data-science", "automation", "other"]

# The 17 steps of the brief, grouped into the engine's phases (a phase is the unit of resume).
PIPELINE: list[dict] = [
    {"phase": "analyze", "agent": "analyst", "steps": ["Understand the idea", "Find missing information"]},
    {"phase": "plan", "agent": "architect", "steps": ["Development plan", "Choose the technology stack"]},
    {"phase": "design", "agent": "designer", "steps": ["Design the UI/UX"]},
    {"phase": "build", "agent": "pm", "steps": ["Frontend and backend", "Database and models", "Auth and APIs"]},
    {"phase": "verify", "agent": "testing", "steps": ["Install dependencies", "Run the app checks", "Run the tests"]},
    {"phase": "fix", "agent": "debugging", "steps": ["Detect and fix errors"]},
    {"phase": "review", "agent": "security", "steps": ["Security and performance review"]},
    {"phase": "docs", "agent": "docs", "steps": ["Documentation", "Prepare deployment"]},
    {"phase": "deliver", "agent": "pm", "steps": ["Deliver the project"]},
]
PHASES = [p["phase"] for p in PIPELINE]
# progress (%) reached when a phase finishes
PHASE_DONE = {"analyze": 8, "plan": 15, "design": 20, "build": 70, "verify": 80, "fix": 88, "review": 92,
              "docs": 97, "deliver": 100}

RUNNING = {"queued", "analyzing", "planning", "designing", "building", "testing", "fixing", "reviewing",
           "documenting"}
PHASE_STATUS = {"analyze": "analyzing", "plan": "planning", "design": "designing", "build": "building",
                "verify": "testing", "fix": "fixing", "review": "reviewing", "docs": "documenting",
                "deliver": "documenting"}

# Model router: task -> model kinds to prefer, best first (kinds come from services.chat_models.kind_of)
TASKS: dict[str, dict] = {
    "reasoning": {"label": "Requirements and planning", "kinds": ["reasoning", "advanced", "custom", "local", "fast"]},
    "coding": {"label": "Writing code", "kinds": ["advanced", "custom", "reasoning", "local", "fast"]},
    "design": {"label": "UI/UX design", "kinds": ["vision", "advanced", "custom", "local", "fast"]},
    "debugging": {"label": "Debugging and fixes", "kinds": ["reasoning", "advanced", "custom", "local", "fast"]},
    "docs": {"label": "Documentation", "kinds": ["fast", "advanced", "custom", "local", "reasoning"]},
    "review": {"label": "Security review", "kinds": ["reasoning", "advanced", "custom", "local", "fast"]},
}
AGENT_TASK = {"analyst": "reasoning", "architect": "reasoning", "pm": "reasoning", "designer": "design",
              "frontend": "coding", "backend": "coding", "database": "coding", "ml": "coding",
              "integration": "coding", "testing": "coding", "debugging": "debugging", "security": "review",
              "performance": "review", "devops": "docs", "docs": "docs", "deploy": "docs"}

DEFAULT_SETTINGS = {
    "ask_questions": True,  # pause for answers when the analyst finds critical gaps
    "auto_install": False,  # install packages without asking (needs command permission)
    "run_tests": True,  # run the test command (needs command permission)
    "max_fix_rounds": 3,
    "model": "",  # project-wide model override ("" = router decides per task)
}
