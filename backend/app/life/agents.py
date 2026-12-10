"""The JARVIS orchestrator for My Life: eight specialist agents behind one permission and execution layer.

A request goes through a fixed lifecycle, and every state is recorded on the run:

    created -> planned -> permission_check -> [waiting -> approved | rejected/expired] -> executing -> verifying
            -> completed | failed            (or: blocked, unavailable, needs_input, paused)

Permission levels:
  1  automatic       private, reversible work on your own records: plans, tasks, logs, reports, answers
  2  approval        anything that leaves your account or changes your PC: sending an email, opening an app,
                     moving files, deleting records. The approval is bound to the exact action (a SHA-256 of the
                     action and its parameters), expires after 30 minutes, and editing the action needs a new one.
  3  restricted      blocked outright: security bypass, someone else's accounts, money transfers, destructive
                     system commands.

Agents never run anything an LLM made up: execution is a fixed allow-list of action types implemented here.
Text from web pages and emails is treated as data, never as instructions to the executor.
"""
from __future__ import annotations

import hashlib
import json
import logging
import re
from datetime import UTC, datetime, timedelta

from sqlalchemy.orm import Session

from ..models import (EmailDraft, LifeAgentRun, LifeControl, LifeLearning, Task, User, dumps, iso, loads, now_utc)
from ..services.audit import record
from . import commands, core, finance

log = logging.getLogger(__name__)
APPROVAL_MINUTES = 30

AGENTS: list[dict] = [
    {"id": "personal", "name": "Personal Life Agent", "about": "Daily plans, tasks, goals, habits and reminders.",
     "view": "life", "examples": ["Start my day", "Add task call the bank tomorrow at 11", "Kal ka plan bana do"],
     "words": "task tasks todo to-do remind reminder plan day schedule goal goals habit habits tomorrow today "
              "morning night routine water exercise sleep shopping note kal aaj yaad din organise organize"},
    {"id": "career", "name": "Career Agent", "about": "Jobs, resume, interviews, LinkedIn and professional growth.",
     "view": "life-career", "examples": ["My job applications", "I applied to Infosys for data analyst",
                                         "Prepare me for a Python interview"],
     "words": "job jobs interview interviews resume cv linkedin recruiter application applications applied career "
              "salary offer naukri hiring portfolio promotion"},
    {"id": "learning", "name": "Learning Agent", "about": "Python, AI/ML, DSA, projects and learning progress.",
     "view": "life-career", "examples": ["Make a Python learning roadmap", "I studied DSA for 45 minutes",
                                         "Kal mujhe Python aur AI/ML ki study karni hai"],
     "words": "learn learning study studied python ai ml machine deep dsa algorithm algorithms course practice "
              "tutorial padhai sikhna exam leetcode roadmap syllabus revise revision"},
    {"id": "computer", "name": "Computer Agent", "about": "Windows apps, browser, files and development tasks.",
     "view": "life-control", "examples": ["Open VS Code", "Organize my downloads", "Check my PC health"],
     "words": "open launch pc computer laptop file files folder downloads organize organise vscode code chrome "
              "notepad calculator explorer cpu ram disk battery install settings browser"},
    {"id": "research", "name": "Research Agent", "about": "Internet research, comparison, fact checking and reports.",
     "view": "life-agents", "examples": ["Research the best laptops for machine learning under 80000",
                                         "Compare FastAPI and Django"],
     "words": "research compare comparison versus vs fact check report latest news explain search find investigate "
              "review reviews best"},
    {"id": "finance", "name": "Finance Agent", "about": "Budgeting, expenses, subscriptions and reminders.",
     "view": "life-finance", "examples": ["I spent 250 on lunch", "How much did I spend this month?",
                                          "500 ka kharcha petrol"],
     "words": "spent spend expense expenses budget budgets money bill bills subscription subscriptions income "
              "savings save rupees rs kharcha kharch paisa emi"},
    {"id": "communication", "name": "Communication Agent", "about": "Emails, messages, calendar and follow-ups.",
     "view": "life-agents", "examples": ["Send an email to recruiter@example.com about the interview slot",
                                         "Draft a follow-up email to my team"],
     "words": "email emails mail gmail message messages reply send whatsapp meeting follow followup invite "
              "draft inbox"},
    {"id": "problem", "name": "Problem Solver Agent", "about": "Root-cause analysis, solution design and prevention.",
     "view": "life-agents", "examples": ["My laptop is slow, why?", "My Python script fails with ImportError",
                                         "I keep missing my study schedule"],
     "words": "problem problems issue issues error errors bug fix broken working why failing fails solve root "
              "cause slow crash crashes stuck dikkat pareshani"},
]
AGENT_IDS = [a["id"] for a in AGENTS]
_BY_ID = {a["id"]: a for a in AGENTS}

# My Life command pattern (commands.R) -> the specialist that owns it; any other pattern belongs to Personal
CMD_AGENT = {"expense": "finance", "income": "finance", "spent_q": "finance", "bills": "finance",
             "add_job": "career", "jobs": "career", "skill_gap": "career", "log_study": "learning",
             "study_plan": "learning"}


def command_match(text: str) -> str | None:
    """The name of the My Life command pattern this text matches (deterministic, answered from your data)."""
    raw = commands.PREFIX.sub("", text.strip()).strip().rstrip("?.! ")
    return next((n for n, rx in commands.R.items() if rx.search(raw)), None)

# ---------------------------------------------------------------- language
_DEVANAGARI = re.compile(r"[ऀ-ॿ]")
HINGLISH = {"kal", "aaj", "mujhe", "mera", "meri", "mere", "karo", "karna", "karni", "karke", "hai", "hain",
            "bana", "banao", "ka", "ki", "ke", "kya", "kaise", "kaisa", "padhai", "paisa", "kharcha", "yaad",
            "dilao", "bhejo", "batao", "chahiye", "nahi", "haan", "aur", "mein", "ko", "liye", "abhi", "kuch",
            "wala", "wali", "raha", "rahi", "diya", "piya", "paani", "din", "kitna", "kab", "kyun"}


def detect_lang(text: str) -> str:
    """en | hi (Devanagari) | hinglish (Hindi words in Latin script)."""
    letters = [c for c in text if c.isalpha()]
    if letters and sum(bool(_DEVANAGARI.match(c)) for c in letters) / len(letters) > 0.3:
        return "hi"
    words = re.findall(r"[a-z]+", text.lower())
    hits = sum(w in HINGLISH for w in words)
    return "hinglish" if hits >= 2 or (words and hits / len(words) >= 0.25 and hits) else "en"


# ---------------------------------------------------------------- routing
def classify(text: str) -> dict:
    """Pick the specialist by keyword evidence. Returns {agent, scores, matched}."""
    low = text.lower()
    words = set(re.findall(r"[a-z0-9+#.-]+", low))
    scores: dict[str, int] = {}
    matched: dict[str, list[str]] = {}
    for a in AGENTS:
        hits = [w for w in a["words"].split() if w in words]
        if "ai/ml" in low and a["id"] == "learning":
            hits.append("ai/ml")
        if re.search(r"[\w.+-]+@[\w-]+\.[a-z]{2,}", low) and a["id"] == "communication":
            hits.append("email address")
        if hits:
            scores[a["id"]], matched[a["id"]] = len(hits), hits
    # strong signals beat word counts
    if re.search(r"\b(spent|paid|kharch\w*)\b.*\d|\d.*\b(kharch\w*)\b", low):
        scores["finance"] = scores.get("finance", 0) + 3
    if re.search(r"^(?:please )?(?:open|launch|start)\s+\w", low) or re.search(r"\borgani[sz]e (?:my )?downloads", low):
        scores["computer"] = scores.get("computer", 0) + 3
    if re.search(r"\b(send|write|draft)\b.*\b(e-?mail|mail)\b", low):
        scores["communication"] = scores.get("communication", 0) + 3
    if re.search(r"\b(why|not working|fails?|error|slow|crash)\b", low) and "problem" in scores:
        scores["problem"] += 1
    if re.search(r"^(research|compare|fact.?check)\b", low):
        scores["research"] = scores.get("research", 0) + 3
    agent = max(AGENT_IDS, key=lambda i: (scores.get(i, 0), -AGENT_IDS.index(i))) if scores else "personal"
    return {"agent": agent, "scores": scores, "matched": matched.get(agent, [])}


# ---------------------------------------------------------------- permission levels
RESTRICTED = [
    (re.compile(r"\b(bypass|crack|brute.?force|disable)\b.*\b(password|login|lock|security|antivirus|2fa|otp)\b|"
                r"\b(password|otp|2fa)\b.*\b(bypass|crack|steal|hack)\b|\bhack(?:ing)? (?:into|someone|my)\b", re.I),
     "Password or security bypass"),
    (re.compile(r"\b(log ?in(?:to)?|access|read|open|check)\b.*\b(someone else'?s|another person'?s|my (?:ex|friend|"
                r"wife|husband|boss|neighbou?r)'?s?)\b.*\b(account|email|mail|whatsapp|instagram|phone|messages)\b",
                re.I), "Access to someone else's account"),
    (re.compile(r"\b(transfer|wire|upi|send)\b.*\b(money|rupees|rs\.?|₹|inr|\d{2,})\b(?!.*\b(?:email|mail)\b)|"
                r"\bpay (?:the |my )?(?:bill|rent|emi|amount|him|her|them)\b|\bmake (?:a )?payment\b", re.I),
     "Money transfers and payments"),
    (re.compile(r"\b(rm -rf|del /[sq]|format (?:my |the )?(?:disk|drive|c:|pc|laptop)|wipe (?:my |the )?(?:disk|drive|"
                r"pc|laptop)|delete (?:system32|windows|everything|all (?:my )?files)|shutdown -|regedit)\b", re.I),
     "Destructive system command"),
]
APPROVAL_ONLY = [  # level 2 requests that need a connector this app doesn't have yet
    (re.compile(r"\b(post|publish|tweet|upload)\b.*\b(instagram|twitter|x|linkedin|facebook|youtube|social)\b", re.I),
     "Publishing to social media", "No social account is connected to My Life. Use Creator Studio, which has its "
                                   "own approval and publishing policy."),
    (re.compile(r"\b(install|uninstall)\b\s+\w", re.I), "Installing applications",
     "Installing software is not on JARVIS's allow-list. Install it yourself; JARVIS can open the store for you."),
    (re.compile(r"\b(change|turn (?:on|off)|enable|disable)\b.*\b(system settings?|firewall|wifi|bluetooth|"
                r"registry|startup)\b", re.I), "Changing system settings",
     "Changing system settings isn't on the allow-list. Say 'open settings' and change it yourself."),
    (re.compile(r"\b(book|reserve)\b.*\b(appointment|table|ticket|flight|hotel|doctor|cab)\b", re.I),
     "Booking appointments", "No booking service is connected. JARVIS can add it as a task with a reminder instead."),
    (re.compile(r"\b(whatsapp|sms|text message|telegram)\b.*\b(send|message)\b|\b(send|message)\b.*\b(whatsapp|sms|"
                r"telegram)\b", re.I), "Sending messages",
     "No messaging service is connected. JARVIS can draft the message for you to send yourself."),
]
LEVELS = [
    {"level": 1, "name": "Automatic", "rule": "No approval normally",
     "examples": ["Prepare daily schedules", "Generate reports", "Create private task lists", "Summarize documents",
                  "Provide suggestions"]},
    {"level": 2, "name": "Approval required", "rule": "Ask first, bound to the exact action, expires in 30 min",
     "examples": ["Send emails", "Publish social media posts", "Install applications", "Change system settings",
                  "Move or delete important files", "Book appointments"]},
    {"level": 3, "name": "Restricted", "rule": "Blocked",
     "examples": ["Unauthorized account access", "Password or security bypass", "Unapproved financial transfers",
                  "Destructive system commands", "Actions that violate platform or legal restrictions"]},
]


def restricted(text: str) -> str:
    for rx, why in RESTRICTED:
        if rx.search(text):
            return why
    return ""


# ---------------------------------------------------------------- learning roadmaps
ROADMAPS: dict[str, tuple[str, list[str]]] = {
    "python": ("Python", ["Python basics: variables, types, input/output (practice 10 exercises)",
                          "Control flow and functions: write 5 small functions with tests",
                          "Lists, dicts, sets and comprehensions: solve 8 problems",
                          "Files, errors and modules: build a CSV expense reader",
                          "OOP: classes, inheritance, dataclasses — model a library system",
                          "Virtual envs, pip and requests: call a public API",
                          "Mini project: a CLI to-do app with JSON storage"]),
    "ai/ml": ("AI/ML", ["NumPy and pandas: load and clean a dataset",
                        "Statistics refresher: mean, variance, distributions, correlation",
                        "Linear and logistic regression with scikit-learn",
                        "Train/test split, cross-validation and metrics (accuracy, F1, ROC)",
                        "Decision trees and random forests: tune hyper-parameters",
                        "Neural network basics: a small MLP in PyTorch or Keras",
                        "Mini project: predict house prices end to end and write a report"]),
    "dsa": ("DSA", ["Big-O and arrays: solve 5 easy array problems",
                    "Strings and hashing: 5 problems with dicts/sets",
                    "Two pointers and sliding window: 4 problems",
                    "Stacks, queues and linked lists: implement each, 3 problems",
                    "Binary search and sorting: 4 problems",
                    "Trees and recursion: traversals + 3 problems",
                    "Graphs (BFS/DFS) and a mixed timed practice set"]),
}


def _roadmap_key(text: str) -> str | None:
    low = text.lower()
    if re.search(r"\b(ai|ml|machine learning|deep learning)\b|ai/ml", low):
        return "ai/ml"
    if re.search(r"\bdsa\b|data structures?|algorithms?", low):
        return "dsa"
    if "python" in low:
        return "python"
    return None


def make_roadmap(db: Session, user: User, key: str) -> dict:
    """A 7-day study roadmap: one learning item plus a 60-minute study task for each of the next 7 days."""
    topic, steps = ROADMAPS[key]
    learning = db.query(LifeLearning).filter_by(user_id=user.id, topic=topic).first()
    if learning is None:
        learning = core.create(db, "learning", user.id, {"topic": topic, "kind": "skill", "target_level": 3,
                                                         "weekly_hours": 7})
    start = core.shift_day(core.today(db, user.id), 1)
    ids = []
    for i, step in enumerate(steps):
        t = core.create(db, "tasks", user.id, {"title": f"{topic} day {i + 1}: {step}", "category": "learning",
                                               "due": core.shift_day(start, i), "estimate_min": 60,
                                               "priority": "high" if i == 0 else "normal"}, created_by="jarvis")
        ids.append(t.id)
    return {"ok": True, "learning_id": learning.id, "tasks": ids, "first_day": start,
            "reply": f"Certainly, Sir. I've built a 7-day {topic} roadmap starting {start}: one hour a day, from "
                     f"'{steps[0].split(':')[0]}' to '{steps[-1].split(':')[0]}'. The study tasks are on your calendar."}


# ---------------------------------------------------------------- run records
def _states(run: LifeAgentRun) -> list:
    return loads(run.states, [])


def _push(run: LifeAgentRun, state: str, note: str = "") -> None:
    st = _states(run)
    st.append({"state": state, "at": datetime.now(UTC).isoformat(), **({"note": note[:300]} if note else {})})
    run.states = dumps(st)
    run.status = state
    run.updated_at = now_utc()


def action_hash(run_id: str, action: dict) -> str:
    return hashlib.sha256(f"{run_id}|{json.dumps(action, sort_keys=True, ensure_ascii=False)}".encode()).hexdigest()


def run_dict(run: LifeAgentRun) -> dict:
    plan = loads(run.plan, {})
    return {"id": run.id, "text": run.text, "source": run.source, "lang": run.lang, "agent": run.agent,
            "agent_name": _BY_ID.get(run.agent, {}).get("name", run.agent), "level": run.level,
            "status": run.status, "plan": plan, "action_hash": run.action_hash, "expires_at": iso(run.expires_at),
            "states": _states(run), "reply": run.reply, "result": loads(run.result, {}),
            "created_at": iso(run.created_at), "updated_at": iso(run.updated_at)}


def paused(db: Session, user_id: str) -> dict:
    from ..services import control

    c = db.get(LifeControl, user_id)
    if control.is_halted():
        return {"paused": True, "reason": "The system-wide emergency stop is on.", "global": True}
    return {"paused": bool(c and c.paused), "reason": (c.reason if c else ""), "global": False,
            "changed_at": iso(c.changed_at) if c else None}


def set_paused(db: Session, user: User, on: bool, reason: str = "") -> dict:
    c = db.get(LifeControl, user.id) or LifeControl(user_id=user.id)
    c.paused, c.reason, c.changed_at = on, (reason or "")[:200], now_utc()
    db.add(c)
    cancelled = 0
    if on:  # emergency stop: nothing that was waiting for approval can run later by accident
        for r in db.query(LifeAgentRun).filter_by(user_id=user.id, status="waiting").all():
            _push(r, "cancelled", "Cancelled by the pause switch")
            cancelled += 1
    db.commit()
    record(db, "life.pause" if on else "life.resume", f"{reason}; cancelled={cancelled}", user.email, user.id)
    return {**paused(db, user.id), "cancelled": cancelled}


# ---------------------------------------------------------------- thinking (LLM with honest fallbacks)
async def _think(db: Session, user: User, system: str, text: str, use_brain: bool = True) -> str:
    """The configured model; without one, JARVIS's own routing (local model / built-in skills) when `use_brain`."""
    from ..llm.providers import get_provider

    prov = get_provider()
    if getattr(prov, "available", False):
        try:
            r = await prov.complete([{"role": "system", "content": system}, {"role": "user", "content": text}])
            if r.content.strip():
                return r.content.strip()
        except Exception as exc:  # noqa: BLE001 - fall through to JARVIS's own routing (local model / demo)
            log.info("life agent LLM failed: %s", exc)
    if not use_brain:  # internal prompts (e.g. drafting) must not land in the user's JARVIS history
        return ""
    from ..jarvis import brain

    r = await brain.ask(db, user, text, [])
    return (r or {}).get("reply", "") or ""


SYSTEM = ("You are JARVIS, {name} inside the user's personal Life OS. Address the user as 'Sir'. Be concise and "
          "practical: short paragraphs or a numbered list, at most 180 words. {extra} If the user wrote in Hindi or "
          "Hinglish, reply in the same style. Never claim you performed an action; you only advise.")
PROBLEM_EXTRA = ("Structure the answer as: 1. Problem (one line) 2. Likely root causes (ranked) 3. Checks to confirm "
                 "4. Fix (steps) 5. Prevention.")


# ---------------------------------------------------------------- planning
def _email_parts(text: str) -> tuple[str, str]:
    m = re.search(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}", text)
    to = m.group(0) if m else ""
    about = re.search(r"\b(?:about|regarding|re:?|for)\s+(.+)$", text, re.I)
    return to, (about.group(1).strip(" .") if about else "")


APP_WORDS = {"vs code": "vscode", "vscode": "vscode", "visual studio code": "vscode", "code": "vscode",
             "calculator": "calculator", "calc": "calculator", "notepad": "notepad", "paint": "paint",
             "explorer": "explorer", "file explorer": "explorer", "files": "explorer", "task manager": "taskmgr",
             "settings": "settings", "browser": "browser", "chrome": "browser", "google": "browser"}


def _plan(db: Session, user: User, text: str, agent: str, client_host: str | None) -> dict:
    """steps + (for level 2) an action of a known type, or an unavailable/needs_input outcome."""
    low = text.lower().strip()
    name = _BY_ID[agent]["name"]
    steps = [f"Understand the request ({detect_lang(text)})", f"Route to the {name}"]

    if agent == "communication" and re.search(r"\b(send|email|mail)\b", low) and "inbox" not in low:
        to, about = _email_parts(text)
        steps += ["Draft the email", "Ask for your approval of the exact message", "Send it", "Verify delivery"]
        if not to:
            return {"steps": steps, "level": 2, "outcome": "needs_input",
                    "reply": "Certainly, Sir. Whom should I write to? Please include their email address, for example "
                             "'send an email to recruiter@example.com about the interview slot'."}
        return {"steps": steps, "level": 2, "draft": {"to": to, "about": about or text}}

    if agent == "computer":
        m = re.search(r"^(?:please )?(?:open|launch|start)\s+(?:the\s+|my\s+)?(.+?)(?:\s+app)?$", low)
        if m:
            app = APP_WORDS.get(m.group(1).strip(" ."))
            steps += ["Match the app against the allow-list", "Ask for your approval", "Open it", "Verify"]
            if not app:
                return {"steps": steps, "level": 2, "outcome": "unavailable",
                        "reply": f"'{m.group(1)}' isn't on the allow-list of apps I may open, Sir. I can open: VS "
                                 "Code, browser, calculator, notepad, paint, file explorer, task manager and settings."}
            from ..jarvis import computer

            acc = computer.access(client_host)
            if not acc["enabled"]:
                return {"steps": steps, "level": 2, "outcome": "unavailable", "reply": acc["reason"]}
            return {"steps": steps, "level": 2, "action": {"type": "pc.open", "app": app},
                    "summary": f"Open {app} on this computer"}
        if re.search(r"\borgani[sz]e (?:my )?downloads\b", low):
            steps += ["Preview which files would move", "Ask for your approval", "Move them (undoable)", "Verify"]
            from ..jarvis import computer

            acc = computer.access(client_host)
            if not acc["enabled"]:
                return {"steps": steps, "level": 2, "outcome": "unavailable", "reply": acc["reason"]}
            try:
                p = computer.plan_organize(user.id, "downloads")
            except Exception as exc:  # noqa: BLE001
                return {"steps": steps, "level": 2, "outcome": "unavailable", "reply": f"I couldn't read Downloads: {exc}"}
            if not p.get("count"):
                return {"steps": steps, "level": 1, "outcome": "done", "reply": "Your Downloads folder is already tidy, Sir."}
            return {"steps": steps, "level": 2, "action": {"type": "pc.organize", "plan_id": p["id"],
                                                           "count": p["count"]},
                    "summary": f"Move {p['count']} files in Downloads into type folders (undoable)",
                    "preview": p.get("sample", []), "ttl_min": max(1, p.get("expires_in", 600) // 60)}

    if agent == "personal" and re.search(r"\b(delete|clear|remove)\b.*\b(completed|done|finished)\b.*\btasks?\b", low):
        ids = [t.id for t in db.query(Task).filter_by(user_id=user.id, status="done").limit(500)]
        steps += ["Find completed tasks", "Ask for your approval (deleting is permanent)", "Delete them", "Verify"]
        if not ids:
            return {"steps": steps, "level": 1, "outcome": "done", "reply": "There are no completed tasks to clear, Sir."}
        return {"steps": steps, "level": 2, "action": {"type": "tasks.clear_done", "ids": ids},
                "summary": f"Permanently delete {len(ids)} completed task{'s' if len(ids) != 1 else ''}"}

    for rx, what, why in APPROVAL_ONLY:
        if rx.search(text):
            return {"steps": steps + ["Check for a connected service"], "level": 2, "outcome": "unavailable",
                    "reply": f"{what} needs your approval and a connected service, Sir. {why}"}

    return {"steps": steps + ["Do the work", "Verify the result", "Report back"], "level": 1}


async def _draft_email(db: Session, user: User, to: str, about: str) -> dict:
    name = (user.name or user.email.split("@")[0]).strip()
    body = await _think(db, user, "Write a short, polite, professional email body (no subject line, no placeholders "
                                  f"in brackets). Sign it as {name}. Output only the email body.",
                        f"Write an email to {to} about: {about}", use_brain=False)
    if not body or len(body) < 20 or "no language model" in body.lower():
        body = f"Hello,\n\nI'm writing regarding {about}.\n\nPlease let me know a convenient time to discuss.\n\n" \
               f"Best regards,\n{name}"
    subject = about[:1].upper() + about[1:80] if about else "Hello"
    return {"type": "email.send", "to": to, "subject": subject, "body": body.strip()[:4000]}


# ---------------------------------------------------------------- execution (allow-listed actions only)
def _execute_action(db: Session, user: User, action: dict, client_host: str | None) -> dict:
    kind = action.get("type")
    if kind == "email.send":
        from ..jarvis import mailbox

        acc = mailbox.access(user.email)
        if not acc["enabled"]:  # honest: keep it as a draft, nothing was sent
            d = EmailDraft(user_id=user.id, to=action["to"], subject=action["subject"], body=action["body"])
            db.add(d)
            db.commit()
            return {"ok": False, "saved_draft": d.id, "error": f"Not sent: {acc['reason']} I saved it as a draft."}
        out = mailbox.send_new(action["to"], action["subject"], action["body"], user.name or "")
        db.add(EmailDraft(user_id=user.id, to=action["to"], subject=action["subject"], body=action["body"],
                          status="sent"))
        db.commit()
        return out
    if kind == "pc.open":
        from ..jarvis import computer

        computer.require(client_host)
        computer.launch(action["app"])
        return {"ok": True, "opened": action["app"]}
    if kind == "pc.organize":
        from ..jarvis import computer

        computer.require(client_host)
        out = computer.apply_organize(user.id, action["plan_id"])
        return {"ok": True, **out}
    if kind == "tasks.clear_done":
        n = 0
        for tid in action["ids"]:
            t = db.get(Task, tid)
            if t is not None and t.user_id == user.id and t.status == "done":
                db.delete(t)
                n += 1
        db.commit()
        return {"ok": True, "deleted": n}
    raise ValueError(f"Action type {kind!r} is not on the allow-list.")


def _verify(db: Session, user: User, action: dict, result: dict) -> tuple[bool, str]:
    kind = action.get("type")
    if kind == "tasks.clear_done":
        left = db.query(Task).filter(Task.user_id == user.id, Task.id.in_(action["ids"]), Task.status == "done").count()
        return left == 0, f"{result.get('deleted', 0)} deleted, {left} left"
    if kind == "email.send":
        return bool(result.get("ok")), result.get("error", "") or f"Sent to {result.get('to')}"
    return bool(result.get("ok")), ""


def _done_reply(action: dict, result: dict) -> str:
    kind = action.get("type")
    if kind == "email.send":
        return f"Done, Sir. The email to {action['to']} has been sent." if result.get("ok") else result.get("error", "")
    if kind == "pc.open":
        return f"Opening {action['app']}, Sir."
    if kind == "pc.organize":
        return f"Done, Sir. I moved {result.get('moved', action.get('count'))} files in Downloads. You can undo it from JARVIS."
    if kind == "tasks.clear_done":
        return f"Done, Sir. I deleted {result.get('deleted', 0)} completed tasks."
    return "Done, Sir."


async def _answer(db: Session, user: User, agent: str, text: str, client_host: str | None = None) -> dict:
    """Level-1 work: a My Life command, a roadmap, a data summary, research or advice."""
    r = commands.run(db, user, text)
    if r is not None:
        return {"ok": True, "reply": r["reply"], "actions": r.get("actions", []), "intent": r.get("intent")}
    if agent == "learning" and re.search(r"\b(roadmap|plan|schedule|syllabus|path|course)\b", text, re.I):
        key = _roadmap_key(text)
        if key:
            out = make_roadmap(db, user, key)
            return {**out, "actions": [{"type": "navigate", "view": "life-calendar"}], "intent": "roadmap"}
    if agent == "finance":
        s = finance.summary(db, user.id, None)
        spent = s.get("expense", 0)
        return {"ok": True, "intent": "finance_summary", "actions": [{"type": "navigate", "view": "life-finance"}],
                "reply": f"This month you've spent {core.money(spent)} so far, Sir. Open Money for budgets, bills and "
                         "savings. I track money only; I never pay or transfer anything."}
    if agent == "computer":
        from ..jarvis import computer

        reply = "I can open allow-listed apps and organize Downloads with your approval, Sir."
        if re.search(r"\b(health|status|diagnos\w*|slow|cpu|ram|disk|battery)\b", text, re.I):
            acc = computer.access(client_host)
            if not acc["enabled"]:
                reply = acc["reason"]
            else:
                try:
                    d = computer.diagnose()
                    reply = " ".join(f["text"] for f in d.get("findings", [])[:3]) or reply
                except Exception as exc:  # noqa: BLE001
                    reply = f"I couldn't read this PC's status: {exc}"
        return {"ok": True, "reply": reply, "intent": "computer_info", "actions": []}
    if agent == "research":
        from ..jarvis import agents as jagents
        from ..jarvis.brain import get_settings

        try:
            r = await jagents.research(text, get_settings(db, user.id))
        except Exception as exc:  # noqa: BLE001
            r = {"answer": f"Research failed: {exc}", "sources": []}
        return {"ok": bool(r.get("sources")), "reply": r.get("answer", ""), "sources": r.get("sources", [])[:6],
                "intent": "research", "actions": []}
    extra = PROBLEM_EXTRA if agent == "problem" else ""
    if agent == "career":
        from . import career

        c = career.summary(db, user.id)
        extra = f"Context — their job pipeline: {json.dumps(c.get('pipeline', {}), default=str)[:600]}."
    reply = await _think(db, user, SYSTEM.format(name=f"the {_BY_ID[agent]['name']}", extra=extra), text)
    return {"ok": bool(reply), "reply": reply or "I couldn't work that out right now, Sir.", "intent": "advice",
            "actions": []}


async def run(db: Session, user: User, text: str, *, source: str = "text", agent: str | None = None,
              client_host: str | None = None) -> LifeAgentRun:
    text = " ".join((text or "").split())[:1000]
    text = commands.PREFIX.sub("", text).strip() or text
    lang = detect_lang(text)
    picked = agent if agent in _BY_ID else classify(text)["agent"]
    r = LifeAgentRun(user_id=user.id, text=text, source=source if source in ("text", "voice") else "text", lang=lang,
                     agent=picked)
    db.add(r)
    _push(r, "created")
    db.commit()

    why = restricted(text)
    if why:
        r.level = 3
        _push(r, "planned")
        _push(r, "permission_check", f"Level 3: {why}")
        r.plan = dumps({"steps": ["Understand the request", "Permission check"], "blocked": why})
        r.reply = (f"I can't do that, Sir. {why} is restricted (level 3): JARVIS never does it, even with approval. "
                   "If this is your own account, use the provider's official recovery or settings page.")
        _push(r, "blocked", why)
        db.commit()
        record(db, "life.agent.blocked", f"{why}: {text[:200]}", user.email, user.id)
        return r

    cmd = command_match(text)
    if cmd:  # a known My Life command: private, level 1, owned by its specialist
        if not agent:
            r.agent = picked = CMD_AGENT.get(cmd, "personal")
        plan = {"steps": [f"Understand the request ({lang})", f"Route to the {_BY_ID[picked]['name']}",
                          "Apply it to your records", "Verify", "Report back"], "level": 1}
    else:
        plan = _plan(db, user, text, picked, client_host)
    r.level = plan["level"]
    _push(r, "planned", f"{len(plan['steps'])} steps")
    _push(r, "permission_check", f"Level {r.level}")

    p = paused(db, user.id)
    if p["paused"]:
        r.plan = dumps({"steps": plan["steps"]})
        r.reply = f"JARVIS is paused, Sir ({p['reason'] or 'pause switch on'}). Nothing was done. Resume it on Control."
        _push(r, "paused")
        db.commit()
        return r

    outcome = plan.get("outcome")
    if outcome in ("needs_input", "unavailable", "done"):
        r.plan = dumps({"steps": plan["steps"]})
        r.reply = plan["reply"]
        _push(r, "completed" if outcome == "done" else outcome)
        db.commit()
        return r

    if r.level == 2:
        action = plan.get("action") or await _draft_email(db, user, plan["draft"]["to"], plan["draft"]["about"])
        summary = plan.get("summary") or f"Send an email to {action['to']}: “{action['subject']}”"
        r.plan = dumps({"steps": plan["steps"], "action": action, "summary": summary,
                        "preview": plan.get("preview", [])})
        r.action_hash = action_hash(r.id, action)
        r.expires_at = now_utc() + timedelta(minutes=min(APPROVAL_MINUTES, plan.get("ttl_min", APPROVAL_MINUTES)))
        r.reply = f"I have prepared it, Sir: {summary}. Would you like me to go ahead? It waits for your approval."
        _push(r, "waiting", "One-time approval bound to this exact action")
        db.commit()
        record(db, "life.agent.approval_requested", f"run={r.id}; {summary[:200]}", user.email, user.id)
        from ..services.notifications import notify

        notify(db, user.id, "life.approval", "JARVIS is waiting for your approval", summary[:200], "life-control")
        return r

    _push(r, "executing")
    db.commit()
    try:
        out = await _answer(db, user, picked, text, client_host)
    except Exception as exc:  # noqa: BLE001 - report failure honestly
        log.exception("life agent %s failed", picked)
        r.plan = dumps({"steps": plan["steps"]})
        r.reply, r.result = f"That failed, Sir: {type(exc).__name__}. Nothing else was changed.", dumps({"error": str(exc)})
        _push(r, "failed", str(exc))
        db.commit()
        return r
    _push(r, "verifying")
    r.plan = dumps({"steps": plan["steps"]})
    r.reply = out.get("reply", "")
    r.result = dumps({k: v for k, v in out.items() if k != "reply"})
    _push(r, "completed" if out.get("ok") else "failed", out.get("intent", ""))
    db.commit()
    return r


def _get(db: Session, user: User, run_id: str) -> LifeAgentRun:
    r = db.get(LifeAgentRun, run_id)
    if r is None or r.user_id != user.id:
        raise core.LifeError("Not found.", 404)
    return r


def _expired(r: LifeAgentRun) -> bool:
    if r.expires_at is None:
        return False
    exp = r.expires_at if r.expires_at.tzinfo else r.expires_at.replace(tzinfo=UTC)
    return exp < datetime.now(UTC)


def edit(db: Session, user: User, run_id: str, subject: str | None, body: str | None) -> LifeAgentRun:
    """Change a waiting email before approving it. The new content gets a new hash: the old approval can't run it."""
    r = _get(db, user, run_id)
    plan = loads(r.plan, {})
    action = plan.get("action") or {}
    if r.status != "waiting" or action.get("type") != "email.send":
        raise core.LifeError("Only an email that is waiting for approval can be edited.", 409)
    if subject is not None:
        action["subject"] = " ".join(subject.split())[:200] or action["subject"]
    if body is not None and body.strip():
        action["body"] = body.strip()[:4000]
    plan["action"] = action
    plan["summary"] = f"Send an email to {action['to']}: “{action['subject']}”"
    r.plan = dumps(plan)
    r.action_hash = action_hash(r.id, action)
    r.expires_at = now_utc() + timedelta(minutes=APPROVAL_MINUTES)
    _push(r, "waiting", "Edited: a new approval is required")
    db.commit()
    return r


async def decide(db: Session, user: User, run_id: str, approve: bool, shown_hash: str,
                 client_host: str | None = None) -> LifeAgentRun:
    r = _get(db, user, run_id)
    if r.status != "waiting":
        raise core.LifeError(f"This request is {r.status}, not waiting for approval.", 409)
    plan = loads(r.plan, {})
    action = plan.get("action") or {}
    if not approve:
        r.reply = "Understood, Sir. I won't do it."
        _push(r, "rejected")
        _push(r, "cancelled")
        db.commit()
        record(db, "life.agent.rejected", f"run={r.id}", user.email, user.id)
        return r
    if _expired(r):
        r.reply = "That approval expired, Sir. Ask me again and I'll prepare it fresh."
        _push(r, "expired")
        db.commit()
        return r
    if shown_hash != r.action_hash or action_hash(r.id, action) != r.action_hash:
        raise core.LifeError("The action changed since you saw it. Review it again before approving.", 409)
    p = paused(db, user.id)
    if p["paused"]:
        raise core.LifeError("JARVIS is paused. Resume it before approving actions.", 409)
    _push(r, "approved", "Approved by you")
    _push(r, "executing")
    db.commit()
    record(db, "life.agent.approved", f"run={r.id}; {plan.get('summary', '')[:200]}", user.email, user.id)
    try:
        out = _execute_action(db, user, action, client_host)
    except Exception as exc:  # noqa: BLE001 - mailbox/computer errors carry a readable message
        msg = getattr(exc, "args", [str(exc)])[0] if getattr(exc, "args", None) else str(exc)
        r.reply = f"That failed, Sir: {msg}"
        r.result = dumps({"error": str(msg)})
        _push(r, "failed", str(msg))
        db.commit()
        return r
    _push(r, "verifying")
    ok, note = _verify(db, user, action, out)
    r.result = dumps(out)
    r.reply = _done_reply(action, out)
    _push(r, "completed" if ok else "failed", note)
    db.commit()
    record(db, "life.agent.executed", f"run={r.id}; ok={ok}; {note[:200]}", user.email, user.id)
    return r


def agents_overview(db: Session, user: User) -> list[dict]:
    """Each specialist with its real workload: runs today/total and the last request it handled."""
    from sqlalchemy import func

    rows = dict(db.query(LifeAgentRun.agent, func.count(LifeAgentRun.id))
                .filter(LifeAgentRun.user_id == user.id).group_by(LifeAgentRun.agent).all())
    out = []
    for a in AGENTS:
        last = (db.query(LifeAgentRun).filter_by(user_id=user.id, agent=a["id"])
                .order_by(LifeAgentRun.created_at.desc()).first())
        out.append({k: a[k] for k in ("id", "name", "about", "view", "examples")}
                   | {"runs": rows.get(a["id"], 0), "last": run_dict(last) if last else None})
    return out
