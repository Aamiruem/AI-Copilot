"""The Autopilot pipeline: analyze -> plan -> design -> build -> verify <-> fix -> review -> docs -> deliver.

Each phase is resumable: the project row records the next phase, and every build task records its own status, so
Stop / a server restart / unanswered questions pause the run and Resume continues where it stopped.

Honesty rules: a project is "completed" only after its verification really passed, and `verified` says exactly
what ran (tests, a build, or static checks only). Without a language model (demo mode) the Autopilot writes the
working starter template of the chosen stack and says so in the timeline; it never claims custom AI code.
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path

from sqlalchemy.orm import Session

from ..config import settings
from ..db import SessionLocal
from ..hosting import abandoned
from ..llm import LLMError
from ..models import AutopilotCheckpoint, AutopilotEvent, AutopilotProject, AutopilotRun, dumps, loads, new_id
from ..services import audit
from ..services.notifications import notify
from . import router, runner, templates, workspace
from .catalog import (
    AGENT_NAME,
    AGENT_TASK,
    CATEGORIES,
    DEFAULT_SETTINGS,
    DESIGN_STYLES,
    PHASE_DONE,
    PHASE_STATUS,
    PHASES,
    STYLE_PALETTES,
    RUNNING,
    STACKS,
)

log = logging.getLogger(__name__)
_TASKS: dict[str, asyncio.Task] = {}
MAX_LOG = 120_000
MAX_PLAN_FILES = 30


class Pause(Exception):
    """Stop the pipeline without failing (waiting for the user's answers)."""


@dataclass
class Ctx:
    db: Session
    p: AutopilotProject
    run: AutopilotRun
    base: Path
    can_exec: bool
    llm: bool = False
    plan: dict = field(default_factory=dict)


def project_settings(p: AutopilotProject) -> dict:
    return {**DEFAULT_SETTINGS, **(loads(p.settings, {}) or {})}


# ----------------------------------------------------------------- lifecycle
def is_running(project_id: str) -> bool:
    t = _TASKS.get(project_id)
    return t is not None and not t.done()


def start(project_id: str, can_exec: bool, from_phase: str | None = None) -> bool:
    if is_running(project_id):
        return False
    task = asyncio.get_running_loop().create_task(_run(project_id, can_exec, from_phase))
    _TASKS[project_id] = task
    task.add_done_callback(lambda _t: _TASKS.pop(project_id, None) if _TASKS.get(project_id) is _t else None)
    return True


def stop(project_id: str) -> bool:
    t = _TASKS.get(project_id)
    if t is None or t.done():
        return False
    t.cancel()
    return True


def recover_interrupted(db: Session) -> int:
    """At startup: a run that was in progress when the server stopped is marked stopped, ready to resume."""
    rows = db.query(AutopilotProject).filter(AutopilotProject.status.in_(RUNNING), abandoned(AutopilotProject.updated_at)).all()
    for p in rows:
        p.status = "stopped"
        p.current_task = "Interrupted by a server restart. Press Resume to continue."
        db.add(AutopilotEvent(project_id=p.id, agent="Project Manager", kind="error",
                              message="The server restarted during this run. Resume continues from the same step."))
    for r in db.query(AutopilotRun).filter(AutopilotRun.status == "running", abandoned(AutopilotRun.started_at)).all():
        r.status, r.finished_at = "stopped", datetime.now(UTC)
    db.commit()
    return len(rows)


# ----------------------------------------------------------------- timeline
def event(ctx: Ctx, agent: str, kind: str, message: str, task: str | None = None) -> None:
    name = AGENT_NAME.get(agent, agent)
    ctx.db.add(AutopilotEvent(project_id=ctx.p.id, agent=name, kind=kind, message=message[:4000]))
    ctx.p.current_agent = name
    if task is not None:
        ctx.p.current_task = task[:300]
    ctx.p.updated_at = datetime.now(UTC)
    stamp = datetime.now(UTC).strftime("%H:%M:%S")
    ctx.run.log = (ctx.run.log + f"[{stamp}] {name}: {message}\n")[-MAX_LOG:]
    ctx.db.commit()


def _save_plan(ctx: Ctx) -> None:
    ctx.p.plan = dumps(ctx.plan)
    ctx.db.commit()


# ----------------------------------------------------------------- model helpers
async def ask(ctx: Ctx, agent: str, prompt: str, system: str = "", raise_errors: bool = False) -> str | None:
    """One routed model call for `agent`; None when no model answered (the caller falls back).
    With raise_errors the LLMError is logged and re-raised, so the caller can wait and retry."""
    if not ctx.llm:
        return None
    sys_msg = system or (f"You are the {AGENT_NAME[agent]} in an autonomous software team building a real project. "
                         "Be concrete and production-minded. Never invent results.")
    try:
        text, meta = await router.complete(ctx.db, ctx.p.user_id, AGENT_TASK.get(agent, "coding"),
                                           [{"role": "system", "content": sys_msg}, {"role": "user", "content": prompt}],
                                           project_id=ctx.p.id, override=project_settings(ctx.p)["model"])
    except LLMError as exc:
        event(ctx, agent, "error", f"Model call failed: {exc}")
        if raise_errors:
            raise
        return None
    ctx.p.tokens_in += meta["tokens_in"]
    ctx.p.tokens_out += meta["tokens_out"]
    ctx.p.cost = round(ctx.p.cost + meta["cost"], 6)
    event(ctx, agent, "model", f"{meta['model']} · {meta['reason']} · {meta['latency_ms']} ms · "
                               f"{meta['tokens_in']}+{meta['tokens_out']} tokens")
    return text


def parse_json(text: str | None) -> dict | None:
    if not text:
        return None
    t = re.sub(r"^```[a-zA-Z]*\s*|\s*```$", "", text.strip())
    start, end = t.find("{"), t.rfind("}")
    if start < 0 or end <= start:
        return None
    try:
        v = json.loads(t[start:end + 1])
    except ValueError:
        return None
    return v if isinstance(v, dict) else None


def extract_code(text: str) -> str:
    blocks = re.findall(r"```[^\n`]*\n(.*?)```", text, re.S)
    if blocks:
        return max(blocks, key=len).rstrip() + "\n"
    return text.strip() + "\n"


FILE_BLOCK = re.compile(r"(?:^|\n)#{2,4}\s*FILE:\s*`?([^\n`]+?)`?\s*\n```[^\n]*\n(.*?)```", re.S)


def parse_file_blocks(text: str) -> list[tuple[str, str]]:
    return [(path.strip(), body.rstrip() + "\n") for path, body in FILE_BLOCK.findall(text or "")]


# ----------------------------------------------------------------- heuristics (demo mode + fallbacks)
def guess_stack(text: str) -> str:
    t = text.lower()
    if re.search(r"\b(react|vite|spa|single[- ]page)\b", t):
        return "react-vite"
    if re.search(r"\b(express|node\.?js|nodejs|mern)\b", t):
        return "node-express"
    if re.search(r"\b(api|backend|rest|fastapi|django|flask|crud|microservice)\b", t):
        return "python-fastapi"
    if re.search(r"\b(script|cli|command[- ]line|automation|bot|scraper|data science|analysis|ml model)\b", t):
        return "python-cli"
    return "static-web"


FILLER = {"a", "an", "the", "build", "create", "make", "me", "i", "want", "need", "please", "develop", "design", "write",
          "we", "my", "our", "simple", "basic", "new", "some"}
NAME_STOPS = ("with", "that", "which", "where", "using", "so", "including", "to", "and")


def nice_name(text: str) -> str:
    """A short product-style name from a request: 'A landing page for a coffee shop with...' -> 'Coffee Shop Landing
    Page'. Used until a model's analysis suggests a better one."""
    first = re.split(r"[.\n!?:,;(]", text.strip(), maxsplit=1)[0]
    words = re.findall(r"[A-Za-z0-9+#]+", first)
    while words and words[0].lower() in FILLER:
        words.pop(0)
    lower = [w.lower() for w in words]
    for stop in NAME_STOPS:
        if stop in lower[1:]:
            i = lower.index(stop, 1)
            words, lower = words[:i], lower[:i]
    if "for" in lower[1:]:
        i = lower.index("for", 1)
        tail = [w for w in words[i + 1:] if w.lower() not in FILLER][:3]
        words = tail + words[:i] if tail else words[:i]
    words = words[:5]
    return " ".join(w if (w.isupper() and len(w) > 1) else w[:1].upper() + w[1:] for w in words)[:80] or "New Project"


def guess_category(text: str) -> str:
    t = text.lower()
    for cat, words in {"e-commerce": ["online store", "online shop", "e-commerce", "ecommerce", "cart", "checkout",
                                      "sell products"], "portfolio": ["portfolio"],
                       "dashboard": ["dashboard", "admin", "analytics"], "crm-erp": ["crm", "erp", "inventory"],
                       "chatbot": ["chatbot", "chat bot"], "ai-ml": ["machine learning", " ml ", " ai "],
                       "api": ["api", "backend"], "automation": ["automation", "script", "bot"],
                       "saas": ["saas", "subscription"], "website": ["website", "landing", "site"]}.items():
        if any(w in f" {t} " for w in words):
            return cat
    return "web-app"


def guess_features(text: str) -> list[str]:
    parts = re.split(r"[\n.;]|,| with | and |\band\b", text)
    feats = [p.strip(" -*•").strip() for p in parts]
    feats = [re.sub(r"^(a|an|the|some)\s+", "", f, flags=re.I) for f in feats]
    feats = [f[:1].upper() + f[1:] for f in feats if 3 <= len(f) <= 90]
    return feats[1:7] if len(feats) > 1 else feats[:6]


STYLE_FOR = {"portfolio": "Creative portfolio", "dashboard": "Enterprise", "crm-erp": "Enterprise", "saas": "Modern SaaS",
             "ai-ml": "Futuristic AI", "chatbot": "Futuristic AI", "e-commerce": "Modern SaaS", "website": "Modern SaaS"}


def agent_for(path: str) -> str:
    p = path.lower()
    if p.endswith(".md"):
        return "docs"
    if "test" in p:
        return "testing"
    if any(k in p for k in ("model", "schema", "db", "database", "migration", ".sql")):
        return "database"
    if p.endswith((".html", ".css", ".jsx", ".tsx", ".vue")) or p.startswith(("src/", "public/")):
        return "frontend"
    if p.endswith((".js", ".mjs", ".ts")) and not any(k in p for k in ("server", "api", "route", "controller",
                                                                         "middleware", "service")):
        return "frontend"
    if p.endswith(("dockerfile", ".yml", ".yaml", ".toml", ".env.example")):
        return "devops"
    return "backend"


# ----------------------------------------------------------------- phases
async def phase_analyze(ctx: Ctx) -> None:
    p, st = ctx.p, project_settings(ctx.p)
    analysis = ctx.plan.get("analysis")
    if analysis is None:
        event(ctx, "analyst", "step", "Reading the requirement and looking for missing information.",
              "Understanding the project idea")
        data = parse_json(await ask(ctx, "analyst", (
            "Analyse this software project request. Reply with JSON only:\n"
            '{"name": "short product name", "summary": "2-3 sentences", "category": one of '
            f"{json.dumps(CATEGORIES)}, "
            '"features": ["concrete feature", ...up to 8], "questions": [{"q": "question", "why": "why it matters"}],'
            ' "assumptions": ["what you will assume if unanswered"]}\n'
            "Ask at most 3 questions, only about things that would change the architecture; prefer sensible "
            f"assumptions.\n\nREQUEST:\n{p.requirement[:6000]}")))
        if data:
            analysis = {"name": str(data.get("name") or p.name)[:120], "summary": str(data.get("summary") or "")[:1200],
                        "category": data.get("category") if data.get("category") in CATEGORIES else
                        guess_category(p.requirement),
                        "features": [str(f)[:200] for f in (data.get("features") or [])][:8],
                        "assumptions": [str(a)[:300] for a in (data.get("assumptions") or [])][:8]}
            raw = [q if isinstance(q, dict) else {"q": q} for q in (data.get("questions") or [])[:3]
                   if isinstance(q, dict | str)]
            questions = [{"id": f"q{i + 1}", "q": str(q.get("q") or "")[:300], "why": str(q.get("why") or "")[:300],
                          "answer": ""} for i, q in enumerate(raw) if str(q.get("q") or "").strip()]
        else:
            if ctx.llm:
                event(ctx, "analyst", "error", "The model's analysis could not be read; using the request as written.")
            analysis = {"name": p.name, "summary": p.requirement[:600], "category": guess_category(p.requirement),
                        "features": guess_features(p.requirement), "assumptions": []}
            questions = []
        if not analysis["features"]:
            analysis["features"] = guess_features(p.requirement)
        ctx.plan["analysis"] = analysis
        if data and ctx.plan.get("auto_name") and analysis["name"]:
            p.name = analysis["name"][:80]  # the analyst's product name replaces the one guessed from the request
        p.category = analysis["category"]
        if not p.description:
            p.description = analysis["summary"][:1000]
        if questions and st["ask_questions"]:
            p.questions = dumps(questions)
        _save_plan(ctx)
        event(ctx, "analyst", "success", f"Category: {analysis['category']}. {len(analysis['features'])} features"
              + (f", {len(questions)} question(s) for you." if questions and st["ask_questions"] else "."))
    pending = [q for q in loads(p.questions, []) if not q.get("answer")]
    if pending and not ctx.plan.get("questions_skipped"):
        p.status = "needs_input"
        p.current_task = f"Waiting for {len(pending)} answer(s)"
        event(ctx, "analyst", "info", "Paused: answer the questions (or skip them) and the Autopilot continues.")
        raise Pause


def _file_key(path: str) -> str:
    folder, _, name = path.lower().rpartition("/")
    stem, dot, ext = name.rpartition(".")
    stem = stem if dot else name
    return f"{folder}/{stem.rstrip('s').replace('-', '').replace('_', '')}.{ext if dot else ''}"


# Other names models give a starter's entry files; planning them separately only adds dead duplicate files.
STARTER_ALIASES = {
    "static-web": {"script.js": "app.js", "main.js": "app.js", "index.js": "app.js", "main.css": "styles.css",
                   "style.css": "styles.css"},
    "react-vite": {"src/index.jsx": "src/main.jsx"},
}


def same_file(a: str, b: str) -> bool:
    """True for names that mean the same file: style.css / styles.css, README.md / readme.md."""
    return a == b or _file_key(a) == _file_key(b)


async def phase_plan(ctx: Ctx) -> None:
    p = ctx.p
    a = ctx.plan.get("analysis", {})
    answers = [f"Q: {q['q']}\nA: {q['answer'] or '(skipped: use your assumption)'}" for q in loads(p.questions, [])]
    event(ctx, "architect", "step", "Choosing the stack and planning every file.", "Planning the architecture")
    hint = guess_stack(p.requirement + " " + " ".join(a.get("features", [])))
    data = parse_json(await ask(ctx, "architect", (
        "Plan this project. Choose ONE stack id from: "
        + json.dumps({k: v["label"] for k, v in STACKS.items()})
        + ". Reply with JSON only:\n"
        '{"stack": "stack id", "stack_reason": "one sentence", "files": [{"path": "relative/path.ext", '
        '"purpose": "what this file does"}]}\n'
        "List every file the project needs (max 20), including tests and README.md. Paths are relative.\n"
        f"If you pick the {STACKS[hint]['label']}, its starter already has these files (keep their exact names): "
        f"{', '.join(templates.TEMPLATES[hint])}.\n\n"
        f"PROJECT: {a.get('name', p.name)}\nSUMMARY: {a.get('summary', '')}\nFEATURES: {json.dumps(a.get('features', []))}\n"
        f"ANSWERS:\n{chr(10).join(answers) or '(none)'}\n\nREQUEST:\n{p.requirement[:4000]}")))
    stack = data.get("stack") if data and data.get("stack") in STACKS else hint
    if p.stack in STACKS and ctx.plan.get("stack_locked"):
        stack = p.stack
    core = templates.TEMPLATES[stack]
    files: dict[str, dict] = {path: {"path": path, "purpose": "Core file of the " + STACKS[stack]["label"],
                                     "agent": agent_for(path)} for path in core}
    for f in (data or {}).get("files", [])[:MAX_PLAN_FILES]:
        path = str(f.get("path", "") if isinstance(f, dict) else f).strip().replace("\\", "/").lstrip("/")
        if not path or ".." in path.split("/") or path.split("/")[0] in workspace.SKIP_DIRS or len(path) > 150:
            continue
        path = STARTER_ALIASES.get(stack, {}).get(path.lower(), path)  # script.js -> the starter's app.js
        path = next((c for c in core if same_file(c, path)), path)  # README.MD / style.css -> the starter's name
        files[path] = {"path": path, "purpose": str((f.get("purpose") if isinstance(f, dict) else "") or
                                                    files.get(path, {}).get("purpose", ""))[:300],
                       "agent": agent_for(path)}
    plan_files = list(files.values())[:MAX_PLAN_FILES]
    p.stack = stack
    ctx.plan.update({"stack": stack, "stack_label": STACKS[stack]["label"],
                     "stack_reason": (data or {}).get("stack_reason") or "Chosen from the request's keywords.",
                     "files": plan_files,
                     "tasks": [{"id": f"t{i + 1}", "title": f"Write {f['path']}", "agent": f["agent"], "path": f["path"],
                                "status": "pending"} for i, f in enumerate(plan_files)],
                     "test_command": STACKS[stack]["test"], "run_command": STACKS[stack]["run"]})
    _save_plan(ctx)
    event(ctx, "architect", "success", f"Stack: {STACKS[stack]['label']}. {len(plan_files)} files planned.")


async def phase_design(ctx: Ctx) -> None:
    if not STACKS[ctx.p.stack]["preview"]:
        ctx.plan["design"] = {"style": "n/a", "note": "No user interface in this stack."}
        _save_plan(ctx)
        return
    a = ctx.plan.get("analysis", {})
    event(ctx, "designer", "step", "Designing the look: style, colours, type and layout.", "Designing the UI/UX")
    chosen = project_settings(ctx.p).get("design_style") or ""
    chosen = chosen if chosen in DESIGN_STYLES else ""
    default_style = chosen or STYLE_FOR.get(ctx.p.category, "Modern SaaS")
    pick = (f"Use the {chosen} style (the user chose it)." if chosen
            else f"Pick a style from {json.dumps(DESIGN_STYLES)}.")
    data = parse_json(await ask(ctx, "designer", (
        f"Design the UI for: {a.get('name', ctx.p.name)} - {a.get('summary', '')}\nCategory: {ctx.p.category}\n"
        f"{pick} Reply with JSON only:\n"
        '{"style": "...", "palette": {"background": "#hex", "surface": "#hex", "text": "#hex", "muted": "#hex", '
        '"primary": "#hex", "accent": "#hex"}, "font": "font family", "layout": ["section or screen", ...], '
        '"components": ["component", ...], "notes": "one sentence"}\nEnsure WCAG AA text contrast.')))
    design = data or {}
    design["style"] = chosen or (design.get("style") if design.get("style") in DESIGN_STYLES else default_style)
    if not isinstance(design.get("palette"), dict):
        design["palette"] = dict(STYLE_PALETTES.get(design["style"], STYLE_PALETTES["Modern SaaS"]))
    design.setdefault("font", "Inter, system-ui, sans-serif")
    ctx.plan["design"] = design
    _save_plan(ctx)
    event(ctx, "designer", "success", f"Style: {design['style']}; primary {design['palette'].get('primary', '?')}.")


def _brief(ctx: Ctx) -> str:
    a = ctx.plan.get("analysis", {})
    answers = "\n".join(f"- {q['q']} -> {q['answer'] or 'assume'}" for q in loads(ctx.p.questions, []))
    files = "\n".join(f"- {f['path']}: {f['purpose']}" for f in ctx.plan.get("files", []))
    design = ctx.plan.get("design") or {}
    return (f"PROJECT: {a.get('name', ctx.p.name)}\nSUMMARY: {a.get('summary', '')}\n"
            f"FEATURES:\n" + "\n".join(f"- {f}" for f in a.get("features", [])) + "\n"
            f"ASSUMPTIONS: {json.dumps(a.get('assumptions', []))}\nANSWERS:\n{answers or '(none)'}\n"
            f"STACK: {ctx.plan.get('stack_label')}\nDESIGN: {json.dumps(design)[:800]}\nFILE PLAN:\n{files}")


def _context_files(ctx: Ctx, exclude: str, budget: int = 14_000) -> str:
    out, used = [], 0
    for path, body in workspace.text_files(ctx.base, 200_000).items():
        if path == exclude:
            continue
        chunk = body[:3500]
        if used + len(chunk) > budget:
            break
        out.append(f"--- {path} ---\n{chunk}")
        used += len(chunk)
    return "\n".join(out)


async def _draft(ctx: Ctx, t: dict, starter: str | None, purpose: str, context: str) -> str | None:
    """One model call for one planned file; None when the model gave nothing usable."""
    path = t["path"]
    reply = await ask(ctx, t["agent"], (
        f"{_brief(ctx)}\n\nFILES ALREADY WRITTEN:\n{context or '(none yet)'}\n\n"
        + (f"STARTER VERSION OF {path} (extend it to deliver the features; keep it working):\n```\n{starter}\n```\n\n"
           if starter else "")
        + f"Write the complete, final content of `{path}` ({purpose}). It must work with the other "
          "files and the stack. No placeholders or TODOs. Reply with only the file content in one code block."),
        raise_errors=True)
    return extract_code(reply) if reply and reply.strip() else None


def retry_delay(exc: Exception, default: float = 20.0) -> float:
    """Seconds to wait after a failed model call: the provider's own hint (Gemini sends "retryDelay": "37s"), capped."""
    m = re.search(r"(?:retry(?:Delay|[ -]after)\W{0,4}|paused for )(\d+(?:\.\d+)?)", str(exc), re.I)
    return min(60.0, max(2.0, float(m.group(1)))) if m else default


DRAFT_ATTEMPTS = 3  # a busy model (HTTP 429/503) gets two more tries per file before the starter is used


async def phase_build(ctx: Ctx) -> None:
    """Writes the planned files, up to settings.autopilot_parallel_files model drafts at once. Everything runs on this
    one event loop, so the shared database session is never used by two threads, and a resumed run skips done files."""
    p = ctx.p
    stack = p.stack
    core = templates.render(stack, ctx.plan.get("analysis", {}).get("name") or p.name, p.description or p.requirement,
                            ctx.plan.get("analysis", {}).get("features", []))
    tasks = ctx.plan.get("tasks", [])
    purposes = {f["path"]: f["purpose"] for f in ctx.plan.get("files", [])}
    if not ctx.llm:
        event(ctx, "pm", "info", "Demo mode: no language model is connected, so the Autopilot writes the working "
                                 f"starter template of the {STACKS[stack]['label']}. Connect a model for custom code.")
    total = max(1, len(tasks))
    finished = sum(1 for t in tasks if t["status"] == "done")
    pending = [t for t in tasks if t["status"] != "done"]
    width = max(1, settings.autopilot_parallel_files)
    if ctx.llm and width > 1 and len(pending) > 1:
        event(ctx, "pm", "info", f"Writing {len(pending)} files, up to {width} at the same time.")
    slots = asyncio.Semaphore(width)
    in_flight: list[str] = []
    loop = asyncio.get_running_loop()
    cool_down = [0.0]  # loop time until which no new draft starts

    def store(t: dict, content: str | None) -> None:
        nonlocal finished
        path, agent = t["path"], t["agent"]
        if content is None and path in core:
            content = core[path]
            if ctx.llm:
                event(ctx, agent, "info", f"Used the working starter version of {path}.")
        if content is None:
            t["status"] = "skipped"
            event(ctx, agent, "error", f"Skipped {path}: no model output and no starter version.")
        else:
            try:
                workspace.write(ctx.base, path, content)
                t["status"] = "done"
                event(ctx, agent, "file", f"Wrote {path} ({len(content.splitlines())} lines)")
            except workspace.WorkspaceError as exc:
                t["status"] = "skipped"
                event(ctx, agent, "error", f"Could not write {path}: {exc}")
        finished += 1
        p.progress = PHASE_DONE["design"] + round((PHASE_DONE["build"] - PHASE_DONE["design"]) * min(finished, total) / total)
        _save_plan(ctx)

    async def write_one(t: dict) -> None:
        # A sliding window: the next file starts as soon as any slot frees, and it sees every file already written.
        async with slots:
            path = t["path"]
            in_flight.append(path)
            event(ctx, t["agent"], "step", f"Writing {path}",
                  f"Writing {path}" if len(in_flight) == 1 else f"Writing {len(in_flight)} files: " + ", ".join(in_flight))
            content = None
            try:
                for attempt in range(DRAFT_ATTEMPTS if ctx.llm else 0):
                    if (wait := cool_down[0] - loop.time()) > 0:  # the model is busy: every draft waits, none is lost
                        await asyncio.sleep(wait)
                    try:
                        content = await _draft(ctx, t, core.get(path), purposes.get(path, ""), _context_files(ctx, path))
                        break
                    except LLMError as exc:  # rate limit / overload: pause all drafting, then try this file again
                        if attempt + 1 == DRAFT_ATTEMPTS:
                            break
                        delay = retry_delay(exc)
                        cool_down[0] = max(cool_down[0], loop.time() + delay)
                        event(ctx, t["agent"], "info", f"The model is busy; trying {path} again in {round(delay)} s.")
            except Exception as exc:  # noqa: BLE001 - one bad draft must not sink the other files
                log.warning("autopilot draft of %s failed: %s", path, exc)
                event(ctx, t["agent"], "error", f"Drafting {path} failed: {exc}")
            finally:
                in_flight.remove(path)
            store(t, content)

    await asyncio.gather(*(write_one(t) for t in pending))
    done = sum(1 for t in tasks if t["status"] == "done")
    event(ctx, "pm", "success", f"{done} of {len(tasks)} files written.")


def verify_sync(base: Path, stack: str, can_exec: bool, st: dict) -> dict:
    """Static checks, then (when allowed) install + build/test. Returns what really ran."""
    checks = runner.static_check(base)
    errors = [f"{e['file']}:{e['line']}: {e['message']}" for e in checks["errors"]]
    warnings = [f"{w['file']}:{w['line']}: {w['message']}" for w in checks["warnings"]]
    steps: list[dict] = []
    level, notes = "static", []
    if not can_exec:
        notes.append("Commands were not run: your role cannot run code on this server (autopilot.exec).")
    elif not st["run_tests"]:
        notes.append("Running tests is switched off in this project's settings.")
    else:
        files = {f["path"] for f in workspace.tree(base)}
        lang = STACKS[stack]["language"]
        if lang == "python":
            if st["auto_install"] and "requirements.txt" in files:
                steps.append(runner.run(base, "pip install -r requirements.txt", timeout=600))
            has_tests = any(re.search(r"(^|/)test_[^/]*\.py$|_test\.py$", f) for f in files)
            if has_tests:
                r = runner.run(base, "python -m pytest -q -p no:cacheprovider", timeout=300)
                if r["exit_code"] == 5:  # pytest: no tests collected
                    r["ok"] = True
                steps.append(r)
                level = "tests"
            elif "main.py" in files:
                steps.append(runner.run(base, "python main.py --help", timeout=60))
                level = "run"
        elif not runner.node_available():
            notes.append("Node.js is not installed where this backend runs, so JavaScript was checked statically only.")
        elif stack == "static-web":
            for f in sorted(files):
                if f.endswith(".js"):
                    steps.append(runner.run(base, f"node --check {f}", timeout=60))
            level = "checks" if steps else "static"
        else:
            has_modules = (base / "node_modules").is_dir()
            if not has_modules and st["auto_install"]:
                steps.append(runner.run(base, "npm install", timeout=900))
                has_modules = (base / "node_modules").is_dir()
            if not has_modules:
                notes.append("Dependencies are not installed: allow package installs in Settings (or run `npm install`"
                             " in the terminal) so the Autopilot can build and test.")
            elif stack == "react-vite":
                steps.append(runner.run(base, "npm run build", timeout=600))
                level = "build"
            else:
                steps.append(runner.run(base, "npm test", timeout=300))
                level = "tests"
    failed = [s for s in steps if not s["ok"]]
    for s in failed:
        errors.append(f"`{s['command']}` failed (exit {s['exit_code']}):\n{s['output'][-3000:]}")
    ok = not errors
    label = {"tests": "tests", "build": "production build", "run": "run check", "checks": "syntax checks",
             "static": "static checks"}[level]
    summary = (f"Verified: {label} passed" if ok else f"Failing: {label}") + (f". {' '.join(notes)}" if notes else ".")
    return {"ok": ok, "level": level, "errors": errors, "warnings": warnings, "notes": notes, "summary": summary,
            "steps": [{k: s[k] for k in ("command", "exit_code", "ok", "duration_ms", "output")} for s in steps]}


async def phase_verify(ctx: Ctx) -> None:
    event(ctx, "testing", "step", "Checking the code and running the tests.", "Testing the project")
    res = await asyncio.to_thread(verify_sync, ctx.base, ctx.p.stack, ctx.can_exec, project_settings(ctx.p))
    ctx.plan["verification"] = res
    ctx.p.verified = res["summary"][:300]
    _save_plan(ctx)
    for s in res["steps"]:
        event(ctx, "testing", "test" if s["ok"] else "error", f"{s['command']} -> exit {s['exit_code']} "
                                                              f"({s['duration_ms']} ms)")
    event(ctx, "testing", "success" if res["ok"] else "error", res["summary"]
          + (f" {len(res['errors'])} problem(s)." if res["errors"] else ""))


MISSING_RX = re.compile(r"No module named '([A-Za-z0-9_.]+)'|([A-Za-z0-9_.\-]+) is not installed")


def missing_packages(base: Path, res: dict) -> list[str]:
    """Third-party packages the failing run could not import (the project's own modules are code bugs, not these)."""
    out: list[str] = []
    for a, b in MISSING_RX.findall("\n".join(res.get("errors", []))):
        name = a or b
        top = name.split(".")[0]
        if (base / f"{top}.py").exists() or (base / top).is_dir() or name in out:
            continue
        out.append(name)
    return out


async def phase_fix(ctx: Ctx) -> None:
    st = project_settings(ctx.p)
    res = ctx.plan.get("verification") or {}
    rounds = 0
    while not res.get("ok") and rounds < int(st["max_fix_rounds"]):
        if ctx.can_exec and not st["auto_install"] and (missing := missing_packages(ctx.base, res)):
            # Rewriting code cannot install a package: stop here instead of spending fix rounds on it.
            ctx.plan["missing_packages"] = missing
            event(ctx, "testing", "error", f"The tests need packages that are not installed: {', '.join(missing)}. "
                                           "Turn on 'Install packages' in this project's Settings and run the Autopilot "
                                           "again (packages go only into the project's own .deps folder).")
            break
        rounds += 1
        event(ctx, "debugging", "step", f"Fix round {rounds}: {len(res.get('errors', []))} problem(s).",
              f"Fixing errors (round {rounds})")
        changed = 0
        if ctx.llm:
            reply = await ask(ctx, "debugging", (
                f"{_brief(ctx)}\n\nTHE PROJECT FAILS VERIFICATION:\n" + "\n".join(res.get("errors", []))[:6000]
                + f"\n\nPROJECT FILES:\n{_context_files(ctx, '', 20_000)}\n\n"
                "Fix the root causes. For every file you change, reply with its COMPLETE new content as:\n"
                "### FILE: relative/path\n```\n...full content...\n```\nThen one line explaining the fix."))
            for path, body in parse_file_blocks(reply or ""):
                try:
                    workspace.write(ctx.base, path, body)
                    changed += 1
                    event(ctx, "debugging", "file", f"Rewrote {path}")
                except workspace.WorkspaceError as exc:
                    event(ctx, "debugging", "error", f"Ignored {path}: {exc}")
        if not changed:  # no model / no usable fix: restore the starter version of files named in the errors
            core = templates.render(ctx.p.stack, ctx.p.name, ctx.p.description, ctx.plan.get("analysis", {}).get("features", []))
            text = "\n".join(res.get("errors", []))
            for path, body in core.items():
                if path in text:
                    workspace.write(ctx.base, path, body)
                    changed += 1
                    event(ctx, "debugging", "file", f"Restored the working starter version of {path}")
        if not changed:
            event(ctx, "debugging", "error", "No fix could be produced for these errors.")
            break
        res = await asyncio.to_thread(verify_sync, ctx.base, ctx.p.stack, ctx.can_exec, st)
        ctx.plan["verification"] = res
        ctx.p.verified = res["summary"][:300]
        _save_plan(ctx)
        event(ctx, "testing", "success" if res["ok"] else "error", f"Re-test after round {rounds}: {res['summary']}")
    ctx.plan["fix_rounds"] = rounds


SECRET_RX = re.compile(r"(sk-[A-Za-z0-9_\-]{20,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{30,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|"
                       r"(?:api[_-]?key|secret|password)\s*[:=]\s*['\"][^'\"\s]{12,}['\"])", re.I)
UNSAFE = [(re.compile(r"\beval\("), "eval() runs arbitrary code"), (re.compile(r"dangerouslySetInnerHTML"),
          "dangerouslySetInnerHTML can allow XSS"), (re.compile(r"\.innerHTML\s*="), "innerHTML assignment can allow XSS"),
          (re.compile(r"shell\s*=\s*True"), "subprocess with shell=True"), (re.compile(r"pickle\.loads?\("),
          "pickle on untrusted data runs code"), (re.compile(r"debug\s*=\s*True"), "debug mode enabled"),
          (re.compile(r"allow_origins\s*=\s*\[\s*['\"]\*['\"]"), "CORS allows every origin")]


def review_sync(base: Path) -> list[dict]:
    findings = []
    for f in workspace.tree(base):
        if f["size"] > 500_000 and not f["path"].endswith((".png", ".jpg", ".jpeg", ".webp", ".gif")):
            findings.append({"agent": "performance", "file": f["path"], "severity": "low",
                             "message": f"Large file ({f['size'] // 1024} KB)"})
        elif f["size"] > 800_000:
            findings.append({"agent": "performance", "file": f["path"], "severity": "low",
                             "message": f"Heavy image ({f['size'] // 1024} KB): compress it"})
        r = workspace.read(base, f["path"])
        if r["binary"] or f["path"].endswith(".md"):
            continue
        if SECRET_RX.search(r["content"]) and not f["path"].endswith(".env.example"):
            findings.append({"agent": "security", "file": f["path"], "severity": "high",
                             "message": "Looks like a hard-coded secret: move it to an environment variable"})
        for rx, why in UNSAFE:
            if rx.search(r["content"]):
                findings.append({"agent": "security", "file": f["path"], "severity": "medium", "message": why})
    return findings


async def phase_review(ctx: Ctx) -> None:
    event(ctx, "security", "step", "Scanning for secrets, unsafe code and heavy files.", "Security and performance review")
    findings = await asyncio.to_thread(review_sync, ctx.base)
    ctx.plan["review"] = findings
    _save_plan(ctx)
    for f in findings[:20]:
        event(ctx, f["agent"], "error" if f["severity"] == "high" else "info", f"{f['file']}: {f['message']}")
    event(ctx, "security", "success", f"Review done: {len(findings)} finding(s)"
          + (f", {sum(1 for f in findings if f['severity'] == 'high')} high." if findings else "."))


DOCKERFILES = {
    "static-web": "FROM nginx:alpine\nCOPY . /usr/share/nginx/html\nEXPOSE 80\n",
    "react-vite": "FROM node:20-alpine AS build\nWORKDIR /app\nCOPY package*.json ./\nRUN npm install\nCOPY . .\n"
                  "RUN npm run build\n\nFROM nginx:alpine\nCOPY --from=build /app/dist /usr/share/nginx/html\nEXPOSE 80\n",
    "python-fastapi": "FROM python:3.12-slim\nWORKDIR /app\nCOPY requirements.txt .\nRUN pip install --no-cache-dir -r "
                      "requirements.txt\nCOPY . .\nEXPOSE 8000\nCMD [\"uvicorn\", \"app.main:app\", \"--host\", \"0.0.0.0\", "
                      "\"--port\", \"8000\"]\n",
    "python-cli": "FROM python:3.12-slim\nWORKDIR /app\nCOPY requirements.txt .\nRUN pip install --no-cache-dir -r "
                  "requirements.txt\nCOPY . .\nENTRYPOINT [\"python\", \"main.py\"]\n",
    "node-express": "FROM node:20-alpine\nWORKDIR /app\nCOPY package*.json ./\nRUN npm install --omit=dev\nCOPY . .\n"
                    "EXPOSE 3000\nCMD [\"node\", \"server.js\"]\n",
}
GITIGNORE = "node_modules/\ndist/\n.deps/\n.venv/\n__pycache__/\n.pytest_cache/\n.env\n.home/\n.tmp/\n"
ENV_EXAMPLE = {"python-fastapi": "# Copy to .env and fill in. Never commit real secrets.\nPORT=8000\n",
               "node-express": "# Copy to .env and fill in. Never commit real secrets.\nPORT=3000\n",
               "react-vite": "# Vite exposes only VITE_* variables to the browser: never put secrets here.\nVITE_API_URL=\n"}


def deploy_md(name: str, stack: str) -> str:
    static = stack in ("static-web", "react-vite")
    build = "npm run build" if stack == "react-vite" else "(none)"
    out = "dist" if stack == "react-vite" else "."
    lines = [f"# Deploying {name}", "", f"Stack: {STACKS[stack]['label']}", ""]
    if static:
        lines += ["## Vercel / Netlify", "", f"- Build command: `{build}`", f"- Output directory: `{out}`",
                  "- Connect the Git repository and deploy; every push redeploys.", ""]
    else:
        start = "uvicorn app.main:app --host 0.0.0.0 --port $PORT" if stack == "python-fastapi" else (
            "node server.js" if stack == "node-express" else "python main.py")
        install = "pip install -r requirements.txt" if STACKS[stack]["language"] == "python" else "npm install"
        lines += ["## Render / Railway", "", "- New Web Service from the Git repository.", f"- Build command: `{install}`",
                  f"- Start command: `{start}`", "- Set environment variables from `.env.example`.", ""]
    lines += ["## Docker / VPS", "", "```bash", f"docker build -t {templates.slugify(name)} .",
              f"docker run -p 8080:{80 if static else (8000 if stack == 'python-fastapi' else 3000)} "
              f"{templates.slugify(name)}", "```", "",
              "## AWS / Azure / Google Cloud", "",
              "Push the Docker image to the provider's registry (ECR, ACR, Artifact Registry) and run it on App Runner, "
              "Container Apps or Cloud Run.", "",
              "Deploying is never done automatically: publishing, charges and production changes need your approval."]
    return "\n".join(lines) + "\n"


async def phase_docs(ctx: Ctx) -> None:
    p = ctx.p
    event(ctx, "devops", "step", "Writing Dockerfile, .gitignore and the environment template.", "Preparing deployment")
    files = {f["path"] for f in workspace.tree(ctx.base)}
    written = []
    for path, body in (("Dockerfile", DOCKERFILES[p.stack]), (".gitignore", GITIGNORE),
                       (".env.example", ENV_EXAMPLE.get(p.stack)), ("DEPLOY.md", deploy_md(p.name, p.stack))):
        if body and path not in files:
            workspace.write(ctx.base, path, body)
            written.append(path)
    if written:
        event(ctx, "deploy", "file", "Wrote " + ", ".join(written))
    if "README.md" not in files:
        core = templates.render(p.stack, p.name, p.description, ctx.plan.get("analysis", {}).get("features", []))
        workspace.write(ctx.base, "README.md", core.get("README.md", f"# {p.name}\n\n{p.description}\n"))
        event(ctx, "docs", "file", "Wrote README.md")
    event(ctx, "docs", "success", "Documentation and deployment files are ready (nothing was deployed).")


def make_checkpoint(db: Session, p: AutopilotProject, label: str) -> AutopilotCheckpoint:
    cp = AutopilotCheckpoint(id=new_id(), project_id=p.id, label=label[:200])  # id now: it names the ZIP
    n, size = workspace.snapshot(workspace.root(p.user_id, p.folder), p.id, cp.id)
    cp.file_count, cp.size = n, size
    db.add(cp)
    db.commit()
    return cp


async def phase_deliver(ctx: Ctx) -> None:
    p = ctx.p
    res = ctx.plan.get("verification") or {}
    builds = sum(1 for _ in ctx.db.query(AutopilotCheckpoint.id).filter(AutopilotCheckpoint.project_id == p.id)) + 1
    make_checkpoint(ctx.db, p, f"Autopilot build #{builds}")
    if res.get("ok"):
        p.status, p.progress = "completed", 100
        event(ctx, "pm", "success", f"Delivered. {p.verified}", "Delivered")
        notify(ctx.db, p.user_id, "autopilot.completed", f"Project ready: {p.name}", p.verified, link="projects")
    else:
        p.status = "failed"
        event(ctx, "pm", "error", "Finished with problems the Autopilot could not fix. Open the Code tab or ask the AI "
                                  "assistant to fix them, then Run tests.", "Needs attention")
        notify(ctx.db, p.user_id, "autopilot.failed", f"Project needs attention: {p.name}", p.verified, link="projects")


HANDLERS = {"analyze": phase_analyze, "plan": phase_plan, "design": phase_design, "build": phase_build,
            "verify": phase_verify, "fix": phase_fix, "review": phase_review, "docs": phase_docs,
            "deliver": phase_deliver}


async def _run(project_id: str, can_exec: bool, from_phase: str | None) -> None:
    db = SessionLocal()
    ctx: Ctx | None = None
    try:
        p = db.get(AutopilotProject, project_id)
        if p is None:
            return
        run = AutopilotRun(project_id=p.id, user_id=p.user_id, kind="autopilot", status="running",
                           title=f"Autopilot: {p.name}")
        db.add(run)
        db.commit()
        pick = await router.choose(db, p.user_id, "coding", project_settings(p)["model"])
        ctx = Ctx(db=db, p=p, run=run, base=workspace.root(p.user_id, p.folder), can_exec=can_exec,
                  llm=pick["available"], plan=loads(p.plan, {}) or {})
        phase = from_phase or (p.phase if p.phase in PHASES and p.status not in ("completed", "failed") else "analyze")
        if p.status in ("completed", "failed") and not from_phase:
            phase = "build"  # rebuild: keep the analysis and plan, redo the files that are not done
            for t in ctx.plan.get("tasks", []):
                t["status"] = "done" if t["status"] == "done" else "pending"
        event(ctx, "pm", "step", f"Autopilot {'resumed' if phase != 'analyze' else 'started'} at '{phase}'."
              + ("" if ctx.llm else " Demo mode: no language model connected."))
        for ph in PHASES[PHASES.index(phase):]:
            p.phase = ph
            p.status = PHASE_STATUS[ph]
            db.commit()
            if ph == "fix" and (ctx.plan.get("verification") or {}).get("ok"):
                continue
            await HANDLERS[ph](ctx)
            if ph != "deliver":
                p.progress = max(p.progress, PHASE_DONE[ph])
            db.commit()
        p.phase = "deliver"
        run.status = "succeeded" if p.status == "completed" else "failed"
        run.result = dumps({"verified": p.verified, "status": p.status})
        audit.record(db, "autopilot.run", f"{p.name}: {p.status} ({p.verified})", actor="autopilot", user_id=p.user_id)
    except Pause:
        if ctx:
            ctx.run.status = "paused"
    except asyncio.CancelledError:
        if ctx:
            ctx.p.status = "stopped"
            ctx.run.status = "stopped"
            event(ctx, "pm", "info", "Stopped by you. Resume continues from this step.", "Stopped")
        raise
    except Exception as exc:  # noqa: BLE001 - a crash is recorded on the project, never hidden
        log.exception("Autopilot run failed for %s", project_id)
        if ctx:
            ctx.p.status = "failed"
            ctx.run.status = "failed"
            event(ctx, "pm", "error", f"The Autopilot stopped on an internal error: {exc}")
    finally:
        if ctx:
            ctx.run.finished_at = datetime.now(UTC)
            ctx.p.updated_at = datetime.now(UTC)
            db.commit()
        db.close()


# ----------------------------------------------------------------- AI edits from the workspace chat
async def ai_edit(db: Session, p: AutopilotProject, message: str) -> dict:
    run = AutopilotRun(project_id=p.id, user_id=p.user_id, kind="edit", status="running", title=message[:300])
    db.add(run)
    db.commit()
    pick = await router.choose(db, p.user_id, "coding", project_settings(p)["model"])
    ctx = Ctx(db=db, p=p, run=run, base=workspace.root(p.user_id, p.folder), can_exec=False, llm=pick["available"],
              plan=loads(p.plan, {}) or {})
    if not ctx.llm:
        run.status, run.finished_at = "failed", datetime.now(UTC)
        db.commit()
        raise LLMError("No language model is connected, so the AI cannot edit code. Add a model in Settings.")
    reply = await ask(ctx, "frontend" if STACKS.get(p.stack, {}).get("preview") else "backend", (
        f"{_brief(ctx)}\n\nPROJECT FILES:\n{_context_files(ctx, '', 24_000)}\n\nUSER REQUEST: {message}\n\n"
        "Make the change. For every file you create or change, give its COMPLETE content as:\n"
        "### FILE: relative/path\n```\n...full content...\n```\nThen a short summary for the user."))
    changed = []
    for path, body in parse_file_blocks(reply or ""):
        try:
            workspace.write(ctx.base, path, body)
            changed.append(path)
        except workspace.WorkspaceError as exc:
            event(ctx, "frontend", "error", f"Ignored {path}: {exc}")
    summary = FILE_BLOCK.sub("", reply or "").strip()[:2000] or ("Done." if changed else "No file changes were made.")
    for path in changed:
        event(ctx, "frontend", "file", f"AI edit: wrote {path}")
    run.status = "succeeded" if changed else "failed"
    run.result = dumps({"changed": changed, "reply": summary})
    run.finished_at = datetime.now(UTC)
    db.commit()
    return {"changed": changed, "reply": summary, "run_id": run.id}
