"""Universal search across a user's conversations, jobs, reminders, documents, memories, agents and MCP tools.

Understands simple natural-language filters ("failed tasks from yesterday", "documents about pricing
last week") and returns typed results with references the UI (and agents) can open or cite.
"""
import re
from dataclasses import asdict, dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import or_
from sqlalchemy.orm import Session

from ..agents import AGENTS
from ..memory.knowledge import hybrid_search
from ..models import Conversation, Job, KnowledgeDoc, McpServer, Memory, Message, Task, User, iso
from ..mcp.service import can_see

TYPES = ("conversations", "jobs", "tasks", "knowledge", "memories", "agents", "mcp")
VIEW = {"conversations": "workspace", "jobs": "jobs", "tasks": "tasks", "knowledge": "knowledge",
        "memories": "memory", "agents": "agents", "mcp": "mcp"}
JOB_STATUSES = ("queued", "paused", "running", "completed", "failed", "cancelled")
STATUS_WORDS = {"failed": "failed", "failing": "failed", "errored": "failed", "error": "failed", "errors": "failed",
                "completed": "completed", "succeeded": "completed", "successful": "completed", "done": "completed",
                "finished": "completed", "running": "running", "queued": "queued", "pending": "queued",
                "paused": "paused", "cancelled": "cancelled", "canceled": "cancelled"}
TYPE_WORDS = {"task": ("jobs", "tasks"), "tasks": ("jobs", "tasks"), "job": ("jobs",), "jobs": ("jobs",),
              "reminder": ("tasks",), "reminders": ("tasks",), "todo": ("tasks",), "todos": ("tasks",),
              "document": ("knowledge",), "documents": ("knowledge",), "doc": ("knowledge",),
              "docs": ("knowledge",), "file": ("knowledge",), "files": ("knowledge",),
              "conversation": ("conversations",), "conversations": ("conversations",), "chat": ("conversations",),
              "chats": ("conversations",), "agent": ("agents",), "agents": ("agents",),
              "memory": ("memories",), "memories": ("memories",), "mcp": ("mcp",), "server": ("mcp",),
              "servers": ("mcp",)}
STOP = set("""a an and are about all any as at be by can did do does explain find for from get give have how i in
into is it list me my of on or please show tell that the their them they this those to was were what when where
which who why with you your yesterday today week month last past recent recently""".split())
MAX_SCAN = 400


@dataclass
class Filters:
    terms: list[str]
    status: str | None = None
    since: datetime | None = None
    until: datetime | None = None
    types: tuple[str, ...] = TYPES
    period: str = ""


@dataclass
class Result:
    type: str
    id: str
    title: str
    snippet: str
    view: str
    status: str = ""
    created_at: str | None = None
    score: float = 0.0


def parse(query: str, types: list[str] | None = None, status: str | None = None,
          tz_offset_minutes: int = 0, now: datetime | None = None) -> Filters:
    """Extract status / time window / type hints; the remaining words are search terms."""
    words = re.findall(r"[\w\-.@]+", query.lower())
    now = now or datetime.now(UTC)
    local_now = now - timedelta(minutes=tz_offset_minutes)  # JS getTimezoneOffset convention
    day_start = local_now.replace(hour=0, minute=0, second=0, microsecond=0)

    def utc(local: datetime) -> datetime:
        return local + timedelta(minutes=tz_offset_minutes)

    f = Filters(terms=[], status=status if status in JOB_STATUSES else None)
    text = " ".join(words)
    if "yesterday" in words:
        f.since, f.until, f.period = utc(day_start - timedelta(days=1)), utc(day_start), "yesterday"
    elif "today" in words:
        f.since, f.period = utc(day_start), "today"
    elif re.search(r"\b(last|past|this) week\b", text):
        f.since, f.period = now - timedelta(days=7), "last 7 days"
    elif re.search(r"\b(last|past|this) month\b", text):
        f.since, f.period = now - timedelta(days=30), "last 30 days"
    elif m := re.search(r"\b(?:last|past) (\d{1,3}) days?\b", text):
        f.since, f.period = now - timedelta(days=int(m.group(1))), f"last {m.group(1)} days"

    hinted: list[str] = []
    for w in words:
        if w in STATUS_WORDS:  # status words filter; they are never search terms ("why they failed")
            f.status = f.status or STATUS_WORDS[w]
            continue
        if w in TYPE_WORDS:
            hinted += [t for t in TYPE_WORDS[w] if t not in hinted]
            continue
        if w not in STOP and not w.isdigit() and len(w) > 1:
            f.terms.append(w)
    f.terms = list(dict.fromkeys(f.terms))[:8]
    if types:
        f.types = tuple(t for t in types if t in TYPES) or TYPES
    elif hinted:
        f.types = tuple(hinted)
    elif f.status:
        f.types = ("jobs",)
    return f


def _when(value: datetime | None) -> datetime | None:
    if value is not None and value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    return value


def _in_window(f: Filters, created: datetime | None) -> bool:
    created = _when(created)
    if created is None:
        return f.since is None and f.until is None
    return (f.since is None or created >= f.since) and (f.until is None or created < f.until)


def _score(f: Filters, title: str, body: str) -> float:
    if not f.terms:
        return 1.0
    t, b = title.lower(), body.lower()
    hits = sum(3 * (term in t) + min(3, b.count(term)) for term in f.terms)
    matched = sum(1 for term in f.terms if term in t or term in b)
    return 0.0 if matched == 0 else hits + 5 * matched / len(f.terms)


def _snippet(text: str, terms: list[str], width: int = 220) -> str:
    flat = re.sub(r"\s+", " ", text).strip()
    low = flat.lower()
    pos = min((low.find(t) for t in terms if t in low), default=0)
    start = max(0, pos - width // 3)
    out = flat[start:start + width]
    return ("…" if start else "") + out + ("…" if start + width < len(flat) else "")


def _like(columns, terms: list[str]):
    return or_(*[c.ilike(f"%{t}%") for c in columns for t in terms])


def _conversations(db: Session, user: User, f: Filters) -> list[Result]:
    q = db.query(Conversation).filter(Conversation.user_id == user.id)
    if f.terms:
        matching = db.query(Message.conversation_id).join(Conversation).filter(
            Conversation.user_id == user.id, _like([Message.content], f.terms))
        q = q.filter(or_(_like([Conversation.title], f.terms), Conversation.id.in_(matching)))
    out = []
    for c in q.order_by(Conversation.updated_at.desc()).limit(MAX_SCAN):
        if not _in_window(f, c.updated_at):
            continue
        msg = None
        if f.terms:
            msg = (db.query(Message).filter(Message.conversation_id == c.id, _like([Message.content], f.terms))
                   .order_by(Message.created_at.desc()).first())
        body = msg.content if msg else ""
        score = _score(f, c.title, body)
        if score:
            out.append(Result("conversations", c.id, c.title, _snippet(body or c.title, f.terms), VIEW["conversations"],
                              created_at=iso(c.updated_at), score=score))
    return out


def _jobs(db: Session, user: User, f: Filters) -> list[Result]:
    q = db.query(Job).filter(Job.user_id == user.id)
    if f.status:
        q = q.filter(Job.status == f.status)
    if f.terms:
        q = q.filter(_like([Job.title, Job.prompt, Job.error, Job.result], f.terms))
    out = []
    for j in q.order_by(Job.created_at.desc()).limit(MAX_SCAN):
        if not _in_window(f, j.finished_at or j.created_at):
            continue
        body = " ".join(x for x in (j.error, j.prompt, j.result) if x)
        score = _score(f, j.title, body)
        if score:
            detail = f"Error: {j.error}" if j.status == "failed" and j.error else (j.result or j.prompt)
            out.append(Result("jobs", j.id, j.title, _snippet(detail, f.terms), VIEW["jobs"], status=j.status,
                              created_at=iso(j.finished_at or j.created_at), score=score))
    return out


def _tasks(db: Session, user: User, f: Filters) -> list[Result]:
    q = db.query(Task).filter(Task.user_id == user.id)
    if f.status in ("completed", "queued"):
        q = q.filter(Task.status == ("done" if f.status == "completed" else "open"))
    elif f.status:
        return []
    if f.terms:
        q = q.filter(_like([Task.title, Task.notes], f.terms))
    out = []
    for t in q.order_by(Task.created_at.desc()).limit(MAX_SCAN):
        score = _score(f, t.title, t.notes)
        if score and _in_window(f, t.created_at):
            out.append(Result("tasks", t.id, t.title, _snippet(t.notes or (f"Due {t.due}" if t.due else ""), f.terms),
                              VIEW["tasks"], status=t.status, created_at=iso(t.created_at), score=score))
    return out


async def _knowledge(db: Session, user: User, f: Filters, limit: int) -> tuple[list[Result], str]:
    if not f.terms:
        docs = db.query(KnowledgeDoc).filter(KnowledgeDoc.user_id == user.id).order_by(
            KnowledgeDoc.created_at.desc()).limit(limit).all()
        return [Result("knowledge", d.id, d.title, _snippet(d.content, []), VIEW["knowledge"],
                       created_at=iso(d.created_at), score=1.0) for d in docs if _in_window(f, d.created_at)], "recent"
    hits, mode = await hybrid_search(db, " ".join(f.terms), k=limit * 2, user_id=user.id)
    out, seen = [], set()
    for h in hits:
        if h.doc_id in seen:
            continue
        doc = db.get(KnowledgeDoc, h.doc_id)
        if doc is None or not _in_window(f, doc.created_at):
            continue
        seen.add(h.doc_id)
        out.append(Result("knowledge", h.doc_id, h.title, _snippet(h.text, f.terms), VIEW["knowledge"],
                          created_at=iso(doc.created_at), score=float(h.score)))
    # Title/substring matches complement ranked retrieval (e.g. "invoice" -> "Invoice policy", "Invoices ...").
    extra = db.query(KnowledgeDoc).filter(KnowledgeDoc.user_id == user.id,
                                          _like([KnowledgeDoc.title, KnowledgeDoc.content], f.terms))
    for doc in extra.order_by(KnowledgeDoc.created_at.desc()).limit(limit):
        if doc.id not in seen and _in_window(f, doc.created_at):
            seen.add(doc.id)
            out.append(Result("knowledge", doc.id, doc.title, _snippet(doc.content, f.terms), VIEW["knowledge"],
                              created_at=iso(doc.created_at), score=_score(f, doc.title, doc.content)))
    return out, mode


def _memories(db: Session, user: User, f: Filters) -> list[Result]:
    q = db.query(Memory).filter(Memory.user_id == user.id)
    if f.terms:
        q = q.filter(_like([Memory.content], f.terms))
    return [Result("memories", m.id, m.content[:80], _snippet(m.content, f.terms), VIEW["memories"], status=m.kind,
                   created_at=iso(m.created_at), score=_score(f, "", m.content))
            for m in q.order_by(Memory.created_at.desc()).limit(MAX_SCAN) if _in_window(f, m.created_at)]


def _agents(f: Filters) -> list[Result]:
    if not f.terms:
        return []
    out = []
    for a in AGENTS.values():
        score = _score(f, a.name, f"{a.description} {' '.join(a.keywords)} {' '.join(a.tools)}")
        if score:
            out.append(Result("agents", a.id, a.name, a.description, VIEW["agents"], status=a.status, score=score))
    return out


def _mcp(db: Session, user: User, f: Filters) -> list[Result]:
    out = []
    for s in db.query(McpServer).order_by(McpServer.name):
        if not can_see(s, user):
            continue
        score = _score(f, s.name, s.description)
        if score:
            out.append(Result("mcp", s.id, s.name, s.description or f"{s.transport} server", VIEW["mcp"],
                              status=s.status, score=score + 1))
        for t in s.tools:
            if not t.enabled:
                continue
            score = _score(f, t.name, f"{t.title} {t.description}")
            if score and f.terms:
                out.append(Result("mcp", s.id, f"{t.name} · {s.name}", t.description[:220], VIEW["mcp"],
                                  status="tool", score=score))
    return out


async def search(db: Session, user: User, query: str, *, types: list[str] | None = None, status: str | None = None,
                 tz_offset_minutes: int = 0, limit: int = 8) -> dict:
    f = parse(query, types, status, tz_offset_minutes)
    groups: dict[str, list[Result]] = {}
    knowledge_mode = ""
    for kind in f.types:
        if kind == "conversations":
            groups[kind] = _conversations(db, user, f)
        elif kind == "jobs":
            groups[kind] = _jobs(db, user, f)
        elif kind == "tasks":
            groups[kind] = _tasks(db, user, f)
        elif kind == "knowledge":
            groups[kind], knowledge_mode = await _knowledge(db, user, f, limit)
        elif kind == "memories":
            groups[kind] = _memories(db, user, f)
        elif kind == "agents":
            groups[kind] = _agents(f)
        elif kind == "mcp":
            groups[kind] = _mcp(db, user, f)
    results: list[dict] = []
    counts = {}
    for kind, items in groups.items():
        items.sort(key=lambda r: (r.score, r.created_at or ""), reverse=True)
        counts[kind] = len(items)
        results += [asdict(r) for r in items[:limit]]
    return {"query": query, "terms": f.terms, "filters": {
        "status": f.status, "period": f.period, "since": iso(f.since), "until": iso(f.until), "types": list(f.types)},
        "counts": counts, "knowledge_mode": knowledge_mode, "results": results}


def format_for_agent(data: dict) -> str:
    if not data["results"]:
        return f"No records matched (filters: {data['filters']})."
    lines = [f"Search filters: {data['filters']}; terms: {data['terms']}"]
    for r in data["results"]:
        status = f" [{r['status']}]" if r["status"] else ""
        lines.append(f"- [{r['type']}:{r['id']}] {r['title']}{status} ({r['created_at'] or 'n/a'}): {r['snippet']}")
    return "\n".join(lines)
