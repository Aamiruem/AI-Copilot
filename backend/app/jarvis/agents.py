"""JARVIS agents modelled on OpenJarvis's built-in agents (Apache-2.0): morning_digest, deep_research and
monitor_operative. They use real sources only (Open-Meteo, Google News RSS, the web search provider, the user's
reminders, security findings and monitors) and say clearly when a source is unavailable."""

import asyncio
import hashlib
import logging
import re
from datetime import UTC, datetime, timedelta
from functools import lru_cache

import httpx
from sqlalchemy.orm import Session

from ..models import CyberFinding, JarvisMonitor, JarvisSettings, Notification, Task, dumps, iso, loads
from ..tools.web import check_url, html_to_text, safe_get, search_web
from . import actions, engines

log = logging.getLogger("copilot.jarvis")


# ------------------------------------------------------------------ morning digest
async def digest(db: Session, user_id: str, s: JarvisSettings, ctx=None) -> dict:
    now = datetime.now(UTC) + timedelta(minutes=s.tz_offset_min)
    hour = now.hour
    greet = "Good morning" if hour < 12 else "Good afternoon" if hour < 17 else "Good evening"
    sections: list[dict] = [{"title": "Today", "text": f"{now:%A, %d %B %Y}, {now:%I:%M %p}."}]
    from ..life import core
    from ..tools.weather import get_weather

    async def nothing():
        return ""

    # the two slow parts run side by side
    weather, headlines = await asyncio.gather(get_weather(ctx, s.location) if s.location else nothing(),
                                              actions.news(s.news_topic), return_exceptions=True)
    if s.location:
        if isinstance(weather, Exception):
            sections.append({"title": "Weather", "text": f"Unavailable ({weather})."})
        else:
            sections.append({"title": f"Weather in {s.location}", "text": weather[:600]})
    else:
        sections.append({"title": "Weather", "text": "Set your city in JARVIS settings to include the forecast."})
    open_tasks = db.query(Task).filter(Task.user_id == user_id, Task.status == "open").order_by(Task.created_at.desc()).limit(8).all()
    sections.append(
        {
            "title": f"Reminders ({len(open_tasks)} open)",
            "text": "; ".join(
                t.title + (f" (due {' '.join(core.task_due(db, user_id, t.due)).strip()})" if t.due else "") for t in open_tasks
            )
            or "Nothing open.",
        }
    )
    crit = (
        db.query(CyberFinding)
        .filter(CyberFinding.user_id == user_id, CyberFinding.status == "open", CyberFinding.severity.in_(["critical", "high"]))
        .count()
    )
    sections.append(
        {
            "title": "Security",
            "text": f"{crit} open critical/high finding(s) in Cyber Command." if crit else "No open critical or high security findings.",
        }
    )
    unread = (
        db.query(Notification).filter(Notification.user_id == user_id, Notification.read.is_(False)).count()
        if hasattr(Notification, "read")
        else None
    )
    if unread is not None:
        sections.append({"title": "Notifications", "text": f"{unread} unread."})
    mons = db.query(JarvisMonitor).filter(JarvisMonitor.user_id == user_id, JarvisMonitor.enabled.is_(True)).all()
    changed = [
        m.name
        for m in mons
        if m.last_changed and m.last_changed.replace(tzinfo=m.last_changed.tzinfo or UTC) > datetime.now(UTC) - timedelta(hours=24)
    ]
    if mons:
        sections.append(
            {"title": "Monitors", "text": f"{len(mons)} active; changed in the last 24 h: {', '.join(changed) if changed else 'none'}."}
        )
    if isinstance(headlines, Exception):
        sections.append({"title": "Headlines", "text": f"Unavailable ({type(headlines).__name__})."})
    else:
        sections.append(
            {
                "title": f"Headlines{f' — {s.news_topic}' if s.news_topic else ''}",
                "text": headlines["reply"].split(": ", 1)[-1],
                "sources": headlines["sources"][:5],
            }
        )
    opener = f"{greet}."
    try:  # Creator Intelligence: only what is true right now (a scan from today, real pipeline counts)
        from ..creator import pipeline as creator_pipeline
        from ..creator import studio as creator_studio

        prof = creator_studio.get_profile(db, user_id)
        if prof is not None and prof.niche:
            ov = creator_pipeline.overview(db, user_id)
            rep = ov["report"]
            fresh = bool(rep and rep["at"] and rep["at"][:10] == datetime.now(UTC).strftime("%Y-%m-%d"))
            bits = []
            if fresh and rep["top"]:
                bits.append(f"Today's scan found {len(rep['top'])}+ opportunities; top: {rep['top'][0]['topic']} "
                            f"({rep['top'][0]['score']}/100).")
            bits.append(f"Pipeline: {ov['in_progress']} in progress, {ov['waiting']} waiting for your approval, "
                        f"{ov['needs_revision']} need revision.")
            sections.append({"title": "Creator Intelligence", "text": " ".join(bits)})
            opener = (f"{greet}, {prof.address_as or 'Sir'}. JARVIS is online. Your Creator Intelligence System is "
                      "ready." + (" I've checked your content pipeline and found new AI and technology opportunities "
                                  "for YouTube and Instagram. Would you like me to prepare today's content?"
                                  if fresh and rep["top"] else ""))
    except Exception:  # noqa: BLE001 - the briefing never fails because of one section
        log.exception("creator briefing section failed")
    spoken = f"{opener} " + " ".join(f"{x['title']}: {x['text']}" for x in sections)
    return {"greeting": greet, "sections": sections, "spoken": spoken[:3000], "generated_at": datetime.now(UTC).isoformat()}


# ------------------------------------------------------------------ deep research
async def _page(url: str) -> str:
    try:
        check_url(url)
        r = await safe_get(url)
        if "html" not in r.headers.get("content-type", "") and "text" not in r.headers.get("content-type", ""):
            return ""
        return html_to_text(r.text)[1][:3500]
    except Exception:  # noqa: BLE001 - unreachable or blocked page: skip it
        return ""


async def research(question: str, s: JarvisSettings, prefer_cloud: bool = False) -> dict:
    """Search (3 query variants), read the top pages, then answer with numbered citations [n]."""
    queries = [question, f"{question} explained", f"{question} latest"]
    seen, sources = set(), []
    for q in queries:
        try:
            for r in await search_web(q, 5):
                if r["url"] and r["url"] not in seen and len(sources) < 6:
                    seen.add(r["url"])
                    sources.append(r)
        except Exception as exc:  # noqa: BLE001
            log.info("research search failed: %s", exc)
    if not sources:
        return {"answer": "I couldn't reach the web search provider, so I can't research this right now.", "sources": [], "engine": "none"}
    texts = await asyncio.gather(*[_page(src["url"]) for src in sources])
    for src, text in zip(sources, texts, strict=True):
        src["excerpt"] = text or src.get("snippet", "")
    corpus = "\n\n".join(f"[{i + 1}] {src['title']} — {src['url']}\n{src['excerpt'][:2500]}" for i, src in enumerate(sources))
    msgs = [
        {
            "role": "system",
            "content": "You are a careful research analyst. Answer ONLY from the numbered sources. "
            "Cite every claim with [n]. If sources disagree or are thin, say so. "
            "End with a one-line confidence statement.",
        },
        {"role": "user", "content": f"Question: {question}\n\nSources:\n{corpus}"},
    ]
    ans = await engines.answer(msgs, s.policy, prefer_cloud, s.local_model)
    out_sources = [{"n": i + 1, "title": x["title"], "url": x["url"], "snippet": x["excerpt"][:300]} for i, x in enumerate(sources)]
    if ans.engine == "none":
        bullets = "\n".join(f"[{x['n']}] {x['title']}: {x['snippet'][:200]}" for x in out_sources)
        return {
            "answer": "No language model is available to synthesise an answer, so here are the sources I found:\n" + bullets,
            "sources": out_sources,
            "engine": "none",
        }
    return {
        "answer": ans.text,
        "sources": out_sources,
        "engine": ans.engine,
        "model": ans.model,
        "latency_ms": ans.latency_ms,
        "cost_usd": ans.cost_usd,
        "routed_by": ans.routed_by,
    }


# ------------------------------------------------------------------ monitors
async def check_monitor(m: JarvisMonitor) -> tuple[bool, str]:
    """Run one check. Returns (changed_or_alert, status text) and updates the monitor's memory."""
    t0 = datetime.now(UTC)
    try:
        check_url(m.url)
        r = await safe_get(m.url)
        body = html_to_text(r.text)[1] if "html" in r.headers.get("content-type", "") else r.text
        status = f"HTTP {r.status_code}"
        ok = r.status_code < 400
    except Exception as exc:  # noqa: BLE001
        body, status, ok = "", f"unreachable ({type(exc).__name__})", False
    alert = False
    prev = m.last_status or ""  # a new, not yet saved monitor has no defaults applied
    if m.kind == "uptime":
        was_up = not prev.startswith(("unreachable", "HTTP 4", "HTTP 5")) if prev else True
        alert = was_up != ok and bool(prev)
        detail = "up" if ok else "DOWN"
    elif m.kind == "keyword":
        found = bool(m.keyword) and m.keyword.lower() in body.lower()
        alert = found and "keyword found" not in prev
        detail = f"keyword {'found' if found else 'not found'}"
    else:
        digest_ = hashlib.sha256(re.sub(r"\s+", " ", body).strip().encode()).hexdigest() if body else ""
        alert = bool(m.last_hash) and bool(digest_) and digest_ != m.last_hash
        m.last_hash = digest_ or m.last_hash
        detail = "changed" if alert else "unchanged" if prev else "baseline recorded"
    m.last_status = f"{status}; {detail}"[:200]
    m.last_checked = t0
    if alert:
        m.last_changed = t0
    hist = loads(m.history, [])
    hist.append({"t": t0.isoformat(), "status": m.last_status, "alert": alert})
    m.history = dumps(hist[-50:])
    return alert, m.last_status


def monitor_dict(m: JarvisMonitor) -> dict:
    return {
        "id": m.id,
        "name": m.name,
        "url": m.url,
        "kind": m.kind,
        "keyword": m.keyword,
        "interval_min": m.interval_min,
        "enabled": m.enabled,
        "last_status": m.last_status,
        "last_checked": iso(m.last_checked),
        "last_changed": iso(m.last_changed),
        "history": loads(m.history, [])[-15:],
        "created_at": iso(m.created_at),
    }


async def run_due_once() -> int:
    """Background worker step: due monitors and the scheduled daily briefing."""
    from ..db import SessionLocal
    from ..services.notifications import notify

    done = 0
    with SessionLocal() as db:
        now = datetime.now(UTC)
        from ..life import board

        try:  # first and on its own: an alarm must not wait for a slow web page, nor fail with it
            done += board.ring_due(db, now)
        except Exception:  # noqa: BLE001
            db.rollback()
            log.exception("task alarms failed")
        for m in db.query(JarvisMonitor).filter(JarvisMonitor.enabled.is_(True)).all():
            last = m.last_checked.replace(tzinfo=m.last_checked.tzinfo or UTC) if m.last_checked else None
            if last and now - last < timedelta(minutes=m.interval_min):
                continue
            alert, status = await check_monitor(m)
            db.commit()
            done += 1
            if alert:
                notify(db, m.user_id, "jarvis.monitor", f"JARVIS monitor: {m.name}", f"{m.url} — {status}", "/app/jarvis")
        for s in db.query(JarvisSettings).filter(JarvisSettings.digest_enabled.is_(True)).all():
            local = now + timedelta(minutes=s.tz_offset_min)
            if local.strftime("%H:%M") >= s.digest_time and s.last_digest != local.strftime("%Y-%m-%d"):
                d = await digest(db, s.user_id, s)
                s.last_digest = local.strftime("%Y-%m-%d")
                db.commit()
                notify(
                    db,
                    s.user_id,
                    "jarvis.digest",
                    f"{d['greeting']} — your JARVIS briefing",
                    " | ".join(f"{x['title']}: {x['text']}" for x in d["sections"])[:1500],
                    "/app/jarvis",
                )
                done += 1
        # "My profile": refresh the user's portfolio site, GitHub and LeetCode once a day
        from ..services import profile_sync

        done += await profile_sync.run_due_once(db)
        # Creator Studio: the daily "I found five content opportunities" report for users who set a niche
        from ..creator import studio as creator_studio

        done += await creator_studio.run_due_once(db)
    return done


class Worker:
    def __init__(self, interval: float = 60.0):
        self.interval = interval
        self._task: asyncio.Task | None = None

    async def start(self) -> None:
        self._task = asyncio.create_task(self._loop(), name="jarvis-worker")

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
            await asyncio.gather(self._task, return_exceptions=True)

    async def _loop(self) -> None:
        from ..services import control

        while True:
            error = ""
            try:
                if not control.is_halted():
                    await run_due_once()
            except Exception as exc:  # noqa: BLE001
                error = str(exc)
                log.exception("JARVIS worker error")
            control.beat("jarvis", self.interval, error)
            await asyncio.sleep(self.interval)


worker = Worker()


@lru_cache(maxsize=1)
def _tls():
    """One shared TLS setup: loading the certificate list takes about 0.4 s, too long to repeat for every check."""
    return httpx.create_ssl_context()


async def http_ok(url: str) -> bool:
    try:
        async with httpx.AsyncClient(timeout=5, verify=await asyncio.to_thread(_tls)) as c:
            return (await c.get(url)).status_code < 500
    except httpx.HTTPError:
        return False
