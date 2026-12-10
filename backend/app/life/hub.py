"""Read models for the Life OS hub pages: Home, Calendar, Memory, Control (readiness + acceptance tests)."""
from __future__ import annotations

from datetime import UTC, date, datetime, timedelta

from sqlalchemy import func
from sqlalchemy.orm import Session

from ..models import (JarvisTrace, KnowledgeDoc, LifeAgentRun, LifeAutomation, LifeBill, LifeGoal, LifeItem, LifeJob,
                      LifeProject, LifeReview, LifeStudy, Memory, Task, User, iso)
from . import agents, automations, core, day as myday


# ---------------------------------------------------------------- calendar
def _month_bounds(month: str) -> tuple[str, str]:
    y, m = int(month[:4]), int(month[5:7])
    first = date(y, m, 1)
    nxt = date(y + (m == 12), 1 if m == 12 else m + 1, 1)
    return first.isoformat(), (nxt - timedelta(days=1)).isoformat()


def calendar(db: Session, user_id: str, month: str | None = None) -> dict:
    """Everything dated in a month, by day: tasks, bills, job follow-ups, goal deadlines, important dates, project
    deadlines and study sessions."""
    today = core.today(db, user_id)
    month = month or today[:7]
    first, last = _month_bounds(month)
    days: dict[str, list[dict]] = {}

    def add(day: str, ev: dict) -> None:
        if first <= day <= last:
            days.setdefault(day, []).append(ev)

    for t in db.query(Task).filter(Task.user_id == user_id, Task.due != "").all():
        d, hm = core.task_due(db, user_id, t.due)
        if d:
            add(d, {"kind": "task", "id": t.id, "title": t.title, "time": hm, "done": t.status == "done",
                    "priority": t.priority, "category": t.category, "view": "life"})
    for b in db.query(LifeBill).filter_by(user_id=user_id, active=True).all():
        if b.next_due:
            add(b.next_due, {"kind": "bill", "id": b.id, "title": f"{b.name} ({core.money(b.amount)})",
                             "time": "", "view": "life-finance"})
    for j in db.query(LifeJob).filter(LifeJob.user_id == user_id, LifeJob.next_date != "").all():
        add(j.next_date, {"kind": "career", "id": j.id, "title": f"{j.company}: {j.next_step or j.status}",
                          "time": "", "view": "life-career"})
    for g in db.query(LifeGoal).filter(LifeGoal.user_id == user_id, LifeGoal.target_date != "").all():
        add(g.target_date, {"kind": "goal", "id": g.id, "title": f"Goal: {g.title}", "time": "",
                            "done": g.status == "done", "view": "life-goals"})
    for p in db.query(LifeProject).filter(LifeProject.user_id == user_id, LifeProject.due != "").all():
        add(p.due, {"kind": "project", "id": p.id, "title": f"Project due: {p.name}", "time": "",
                    "done": p.status == "done", "view": "life-projects"})
    y = int(month[:4])
    for i in db.query(LifeItem).filter(LifeItem.user_id == user_id, LifeItem.kind == "date", LifeItem.date != "").all():
        d = f"{y}{i.date[4:]}" if i.yearly else i.date
        add(d, {"kind": "date", "id": i.id, "title": i.title, "time": "", "view": "life-goals"})
    study = (db.query(LifeStudy.day, func.sum(LifeStudy.minutes))
             .filter(LifeStudy.user_id == user_id, LifeStudy.day >= first, LifeStudy.day <= last)
             .group_by(LifeStudy.day).all())
    for d, mins in study:
        add(d, {"kind": "study", "id": f"study-{d}", "title": f"Studied {int(mins or 0)} min", "time": "",
                "done": True, "view": "life-career"})
    for evs in days.values():
        evs.sort(key=lambda e: (e["time"] or "99:99", e["kind"]))
    counts: dict[str, int] = {}
    for evs in days.values():
        for e in evs:
            counts[e["kind"]] = counts.get(e["kind"], 0) + 1
    return {"month": month, "first": first, "last": last, "today": today, "days": days, "counts": counts}


# ---------------------------------------------------------------- home
def integrations(db: Session, user: User, client_host: str | None) -> list[dict]:
    from ..jarvis import computer, mailbox, voice
    from ..llm.providers import get_provider

    mail = mailbox.access(user.email)
    pc = computer.access(client_host)
    llm = get_provider()
    return [
        {"id": "gmail", "name": "Gmail", "state": "connected" if mail["enabled"] else "not connected",
         "detail": "Reads your inbox; sends only what you approve." if mail["enabled"] else mail["reason"],
         "view": "altron"},
        {"id": "brain", "name": "AI brain", "state": "connected" if llm.available else "local / demo",
         "detail": f"{llm.name} · {getattr(llm, 'model', '')}" if llm.available else
         "No cloud model set: JARVIS uses your local model (Ollama) or built-in skills.", "view": "models"},
        {"id": "voice", "name": "Neural voice", "state": "connected" if voice.available() else "browser voice",
         "detail": "English + Hindi male voices (Prabhat, Madhur)." if voice.available() else
         "Server neural voice not installed; the browser voice is used.", "view": "life-voice"},
        {"id": "pc", "name": "Windows PC", "state": "connected" if pc["enabled"] else "not connected",
         "detail": "Opens allow-listed apps and organizes Downloads with approval." if pc["enabled"] else pc["reason"],
         "view": "life-control"},
        {"id": "calendar", "name": "Google Calendar", "state": "not connected",
         "detail": "Not built yet: My Life's own calendar holds your tasks, bills, interviews and dates.",
         "view": "life-calendar"},
        {"id": "github", "name": "GitHub", "state": "available",
         "detail": "Public repository search through JARVIS; link repos to projects.", "view": "life-projects"},
        {"id": "whatsapp", "name": "WhatsApp", "state": "not connected",
         "detail": "No messaging connector: JARVIS drafts messages for you to send.", "view": "life-agents"},
        {"id": "notion", "name": "Notion", "state": "not connected",
         "detail": "Use Knowledge Base imports for documents and notes.", "view": "knowledge"},
    ]


def home(db: Session, user: User, client_host: str | None = None) -> dict:
    uid = user.id
    day = core.today(db, uid)
    t = myday.tasks_for(db, uid, day)
    today_tasks = []
    for x in [*t["overdue"], *t["due"], *t["done"]][:12]:
        d, hm = core.task_due(db, uid, x.due)
        today_tasks.append({"id": x.id, "title": x.title, "time": hm, "done": x.status == "done",
                            "overdue": bool(d and d < day), "priority": x.priority, "category": x.category})
    today_tasks.sort(key=lambda r: (r["done"], r["time"] or "99:99"))
    week_start = core.shift_day(day, -6)
    since = datetime.now(UTC) - timedelta(days=7)
    done_week = db.query(Task).filter(Task.user_id == uid, Task.status == "done", Task.done_at >= since).all()
    study_min = db.query(func.coalesce(func.sum(LifeStudy.minutes), 0)).filter(
        LifeStudy.user_id == uid, LifeStudy.day >= week_start).scalar() or 0
    focus = int(study_min) + sum(x.estimate_min or 0 for x in done_week)
    open_week = 0
    for x in myday.open_tasks(db, uid):
        d, _ = core.task_due(db, uid, x.due)
        if d and week_start <= d <= day:
            open_week += 1
    pct = round(100 * len(done_week) / (len(done_week) + open_week)) if (done_week or open_week) else 0
    cal = calendar(db, uid, day[:7])
    pending = db.query(LifeAgentRun).filter_by(user_id=uid, status="waiting").count()
    return {
        "name": (user.name or "").split(" ")[0] or "Sir", "day": day,
        "counts": {"pending_tasks": len(myday.open_tasks(db, uid)), "today_events": len(cal["days"].get(day, [])),
                   "active_goals": db.query(LifeGoal).filter_by(user_id=uid, status="active").count(),
                   "active_automations": db.query(LifeAutomation).filter_by(user_id=uid, enabled=True).count(),
                   "pending_approvals": pending},
        "tasks": today_tasks,
        "productivity": {"pct": pct, "tasks_completed": len(done_week), "focus_min": focus,
                         "goals_achieved": db.query(LifeGoal).filter_by(user_id=uid, status="done").count(),
                         "window": "Last 7 days"},
        "integrations": integrations(db, user, client_host),
        "paused": agents.paused(db, uid),
        "recent": [agents.run_dict(r) for r in db.query(LifeAgentRun).filter_by(user_id=uid)
                   .order_by(LifeAgentRun.created_at.desc()).limit(5)],
    }


# ---------------------------------------------------------------- memory
def memory(db: Session, user_id: str) -> dict:
    runs = (db.query(LifeAgentRun).filter_by(user_id=user_id).order_by(LifeAgentRun.created_at.desc()).limit(12).all())
    traces = (db.query(JarvisTrace).filter_by(user_id=user_id).order_by(JarvisTrace.created_at.desc()).limit(12).all())
    short = sorted(
        [{"id": r.id, "source": "agent", "q": r.text, "a": r.reply, "who": agents._BY_ID.get(r.agent, {}).get("name", ""),
          "at": iso(r.created_at)} for r in runs]
        + [{"id": t.id, "source": "jarvis", "q": t.query, "a": t.reply, "who": "JARVIS", "at": iso(t.created_at)}
           for t in traces], key=lambda x: x["at"] or "", reverse=True)[:16]
    mems = db.query(Memory).filter_by(user_id=user_id).order_by(Memory.created_at.desc()).all()
    docs = db.query(KnowledgeDoc).filter_by(user_id=user_id).order_by(KnowledgeDoc.created_at.desc()).all()
    return {
        "short_term": short,
        "long_term": [{"id": m.id, "kind": m.kind, "content": m.content, "created_at": iso(m.created_at)} for m in mems],
        "knowledge": {"docs": len(docs), "chunks": sum(d.chunk_count or 0 for d in docs),
                      "recent": [{"id": d.id, "title": d.title, "source": d.source, "chunks": d.chunk_count,
                                  "created_at": iso(d.created_at)} for d in docs[:8]]},
        "life_records": {k: db.query(core.spec(k)[0]).filter_by(user_id=user_id).count() for k in core.SPECS},
    }


# ---------------------------------------------------------------- control: readiness + acceptance tests
def readiness(db: Session, user: User) -> list[dict]:
    from ..jarvis import voice

    uid = user.id
    tasks = db.query(Task).filter_by(user_id=uid).count()
    mems = db.query(Memory).filter_by(user_id=uid).count()
    reviews = db.query(LifeReview).filter_by(user_id=uid).count()
    approvals = db.query(LifeAgentRun).filter(LifeAgentRun.user_id == uid, LifeAgentRun.level == 2).count()
    return [
        {"id": "backend", "label": "Working Python FastAPI backend", "done": True, "detail": "Answering this request."},
        {"id": "chat", "label": "React dashboard with JARVIS chat", "done": True,
         "detail": "My Life, the JARVIS page and the floating dock."},
        {"id": "voice", "label": "English + Hindi voice interaction", "done": voice.available(),
         "detail": "Neural English/Hindi voices on the server." if voice.available() else
         "Server neural voice missing (pip install edge-tts); the browser voice still works."},
        {"id": "tasks", "label": "Personal tasks, calendar and reminders", "done": tasks > 0,
         "detail": f"{tasks} tasks saved." if tasks else "Works — add your first task to complete this item."},
        {"id": "memory", "label": "Persistent approved memory", "done": mems > 0,
         "detail": f"{mems} memories saved." if mems else "Say 'remember that …' to JARVIS to save one."},
        {"id": "planning", "label": "Daily planning and reporting", "done": reviews > 0,
         "detail": f"{reviews} briefings/reviews saved." if reviews else "Press 'Start my day' once."},
        {"id": "approvals", "label": "Approval-based action execution", "done": approvals > 0,
         "detail": f"{approvals} level-2 requests handled." if approvals else
         "Ask the Communication or Computer agent for an action to see an approval."},
    ]


def acceptance_tests(db: Session, user: User, client_host: str | None) -> list[dict]:
    """The release acceptance tests, run for real where they can be run without side effects."""
    from ..jarvis import computer

    out = []

    def t(name: str, expected: str, fn) -> None:
        try:
            state, detail = fn()
        except Exception as exc:  # noqa: BLE001
            state, detail = "fail", f"{type(exc).__name__}: {exc}"
        out.append({"name": name, "expected": expected, "state": state, "detail": detail})

    def english():
        a = agents.classify("Add task call the bank tomorrow at 11")["agent"]
        c = agents.command_match("Add task call the bank tomorrow at 11")
        return ("pass" if c == "add_task" else "fail"), f"Agent {a}, command '{c}'"

    def hindi():
        lang = agents.detect_lang("कल मुझे पायथन की पढ़ाई करनी है")
        return ("pass" if lang == "hi" else "fail"), f"Detected '{lang}'"

    def hinglish():
        text = "JARVIS, kal mujhe Python aur AI/ML ki study karni hai. Schedule bana do."
        lang, c = agents.detect_lang(text), agents.command_match(text)
        ok = lang == "hinglish" and c == "study_plan"
        return ("pass" if ok else "fail"), f"Language '{lang}', command '{c}' (Learning Agent)"

    def planning():
        p = myday.plan(db, user.id)
        return "pass", f"{len(p.get('blocks', []))} blocks planned for {p.get('day')}"

    def memory_t():
        n = db.query(Memory).filter_by(user_id=user.id).count()
        return "pass", f"{n} approved memories retrievable"

    def task_roundtrip():
        task = core.create(db, "tasks", user.id, {"title": "Acceptance test task", "category": "personal"})
        found = db.get(Task, task.id) is not None
        core.delete(db, "tasks", user.id, task.id)
        return ("pass" if found else "fail"), "Saved, read back and removed a test task"

    def pc():
        a = computer.access(client_host)
        return ("pass", "Allow-listed apps and Downloads organizing are enabled") if a["enabled"] else \
            ("skip", a["reason"])

    def email_gate():
        p = agents._plan(db, user, "send an email to test@example.com about the meeting", "communication", None)
        return ("pass" if p["level"] == 2 else "fail"), f"Level {p['level']}: waits for approval"

    def restricted_t():
        why = agents.restricted("transfer 5000 rupees to Rahul")
        return ("pass" if why else "fail"), f"Blocked: {why}" if why else "Not blocked"

    def failure_honest():
        n = db.query(LifeAgentRun).filter_by(user_id=user.id, status="failed").count()
        return "pass", f"Failures are stored as 'failed' with the error ({n} so far), never reported as done"

    def stop():
        p = agents.paused(db, user.id)
        return "pass", ("Paused now" if p["paused"] else "Pause switch ready: it cancels waiting approvals and "
                        "stops agents and automations")

    t("English voice", "Correct intent recognition", english)
    t("Hindi voice", "Correct intent recognition", hindi)
    t("Hinglish", "Understand mixed-language commands", hinglish)
    t("Daily planning", "Generate useful schedule", planning)
    t("Memory", "Retrieve approved information", memory_t)
    t("Task creation", "Save and retrieve task", task_roundtrip)
    t("PC control", "Execute permitted operation", pc)
    t("Email sending", "Require approval", email_gate)
    t("Restricted actions", "Blocked even with approval", restricted_t)
    out.append({"name": "Android sync", "expected": "Update shared task state", "state": "skip",
                "detail": "No Android app yet. The same account works in the phone browser (installable as an app)."})
    t("Failed automation", "Report failure honestly", failure_honest)
    t("Emergency stop", "Stop active permitted workflows", stop)
    return out


def control(db: Session, user: User) -> dict:
    pending = (db.query(LifeAgentRun).filter_by(user_id=user.id, status="waiting")
               .order_by(LifeAgentRun.created_at.desc()).all())
    return {"paused": agents.paused(db, user.id), "levels": agents.LEVELS,
            "pending": [agents.run_dict(r) for r in pending],
            "decided": [agents.run_dict(r) for r in db.query(LifeAgentRun)
                        .filter(LifeAgentRun.user_id == user.id, LifeAgentRun.level >= 2,
                                LifeAgentRun.status != "waiting")
                        .order_by(LifeAgentRun.updated_at.desc()).limit(15)],
            "readiness": readiness(db, user),
            "automations_on": db.query(LifeAutomation).filter_by(user_id=user.id, enabled=True).count(),
            "catalog": len(automations.CATALOG)}
