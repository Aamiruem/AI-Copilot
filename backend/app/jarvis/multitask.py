"""Multi-task commands: "open YouTube, weather in Delhi and research solar panels" -> three tasks run in parallel.

1. split()  breaks one utterance into independent commands. A piece only becomes its own task when it starts like a
            command (a verb such as open / search / remind / explain ...); otherwise it is glued back, so "tell me about
            Tom and Jerry" stays one request.
2. run()    de-duplicates the pieces, answers each one concurrently (instant skills, memory, deep research, or the
            local-first model), isolates failures and timeouts per task, logs a trace per task and returns one
            combined reply plus a per-task status board.
"""

import asyncio
import re
import time

from sqlalchemy.orm import Session

from ..models import JarvisTrace
from . import actions, agents, brain, engines, voice

MAX_TASKS = 6
QUICK_TIMEOUT = 25
MODEL_TIMEOUT = 120
LEAD = re.compile(r"^(?:(?:hey|ok|okay|hi)\s+)?(?:jarvis\b[\s,:-]*)?(?:please\s+|can you\s+|could you\s+|would you\s+)*", re.I)
SEP = re.compile(r"(\s*(?:[,;]|\band then\b|\bthen\b|\band also\b|\balso\b|\band\b|&|\baur\b|\bphir\b)\s*)", re.I)
VERBS = {
    "open", "launch", "start", "close", "play", "search", "google", "find", "look", "show", "tell", "what", "what's",
    "whats", "who", "how", "when", "where", "why", "set", "remind", "make", "create", "generate", "build", "prepare",
    "write", "draft", "summarize", "summarise", "explain", "research", "analyze", "analyse", "check", "give", "get",
    "read", "translate", "define", "calculate", "compute", "organize", "organise", "list", "flip", "toss", "roll",
    "weather", "news", "remember", "forget", "plan", "compare", "describe", "schedule", "convert", "recommend",
    "suggest", "latest", "today's", "time", "date", "joke", "system", "outline", "brainstorm", "fix", "debug",
}
RESEARCH = re.compile(r"^(?:do (?:a )?)?(?:deep )?research(?: on| about| into)?\s+(.+)$", re.I)


def _starts_command(piece: str) -> bool:
    words = LEAD.sub("", piece).strip().lower().split()
    return bool(words) and words[0].strip(",.:;!?") in VERBS


def split(text: str) -> list[str]:
    """Independent commands in one utterance (in order, duplicates removed). One item means "not a multi-task"."""
    body = LEAD.sub("", text.strip())
    if len(body) > 1500 or "\n" in body.strip():
        return [text]  # long pasted text is one request, never a command list
    tokens = SEP.split(body)
    parts: list[str] = []
    glue = ""
    for i, tok in enumerate(tokens):
        if i % 2:  # separator
            glue = tok
            continue
        piece = tok.strip(" .")
        if not piece:
            continue
        if parts and not _starts_command(piece):
            parts[-1] = f"{parts[-1]}{glue}{piece}"
        else:
            parts.append(piece)
    seen, out = set(), []
    for p in parts:
        key = re.sub(r"\W+", " ", p.lower()).strip()
        if key and key not in seen:
            seen.add(key)
            out.append(p)
    if len(out) < 2 or not all(_starts_command(p) for p in out):
        return [text]
    return out[:MAX_TASKS]


async def _model_task(msgs: list[dict], s) -> engines.Answer:
    return await asyncio.wait_for(engines.answer(msgs, s.policy, False, s.local_model), MODEL_TIMEOUT)


async def run(db: Session, user, parts: list[str], ctx=None) -> dict:
    s = brain.get_settings(db, user.id)
    started = time.perf_counter()
    name = user.name or user.email.split("@")[0]
    tasks: list[dict] = [{"n": i + 1, "text": p, "status": "running"} for i, p in enumerate(parts)]

    # 1) memory commands are instant and touch the database: do them first, in order
    for t in tasks:
        if q := brain.memory_command(db, user.id, t["text"], brain.voice_prefs(brain.get_settings(db, user.id))["personalize"]):
            t.update(q, status="done", engine="builtin", ms=0)

    # 2) instant skills, concurrently
    async def quick(t):
        t0 = time.perf_counter()
        try:
            q = await asyncio.wait_for(
                actions.quick(t["text"], tz_min=s.tz_offset_min, location=s.location, news_topic=s.news_topic, ctx=ctx),
                QUICK_TIMEOUT,
            )
        except Exception as exc:  # noqa: BLE001 - one failing task must not sink the others
            return t, None, exc, t0
        return t, q, None, t0

    open_tasks = [t for t in tasks if t["status"] == "running"]
    for t, q, err, t0 in await asyncio.gather(*(quick(t) for t in open_tasks)):
        ms = int((time.perf_counter() - t0) * 1000)
        if err is not None:
            t.update(status="failed", intent="error", category="error", reply=f"Failed: {err or type(err).__name__}", ms=ms)
        elif q:
            if q["intent"] == "remind":
                brain.apply_remind(db, user, q)
            t.update(q, status="done", engine="builtin", ms=ms)

    # 3) everything else -> deep research or the local-first model, all at once
    llm = [t for t in tasks if t["status"] == "running"]
    memories = [m.content for m in brain._memories(db, user.id)]

    async def think(t):
        t0 = time.perf_counter()
        try:
            if m := RESEARCH.match(t["text"]):
                out = await asyncio.wait_for(agents.research(m.group(1), s), MODEL_TIMEOUT)
                return t, {"reply": out["answer"], "engine": out.get("engine", "none"), "model": out.get("model", ""),
                           "sources": [{"title": x["title"], "url": x["url"]} for x in out.get("sources", [])],
                           "intent": "research", "category": "research"}, None, t0
            kb, kb_sources = brain._knowledge(db, user.id, t["text"])
            category = brain.categorize(t["text"])
            prompt = brain._system_prompt(s, [], name, memories, kb, brain.is_complex(t["text"], category))
            prompt += (
                "\n\nThis is one task of several the user gave at once; the others are handled separately. "
                "Answer only this task, briefly."
            )
            ans = await _model_task([{"role": "system", "content": prompt}, {"role": "user", "content": t["text"]}], s)
            if ans.engine == "none":
                raise RuntimeError("no language model is available (start Ollama or configure a cloud model)")
            return t, {"reply": ans.text.strip() or "(empty reply)", "engine": ans.engine, "model": ans.model,
                       "sources": kb_sources, "intent": "chat", "category": category,
                       "tokens": (ans.prompt_tokens, ans.completion_tokens), "cost": ans.cost_usd or 0.0}, None, t0
        except TimeoutError:
            return t, None, RuntimeError("timed out"), t0
        except Exception as exc:  # noqa: BLE001
            return t, None, exc, t0

    for t, res, err, t0 in await asyncio.gather(*(think(t) for t in llm)):
        ms = int((time.perf_counter() - t0) * 1000)
        if err is not None:
            t.update(status="failed", intent="error", category="error", reply=f"Failed: {err}", ms=ms, engine="none")
        else:
            t.update(res, status="done", ms=ms)

    # 4) one trace per task (feeds the learning loop and the activity feed), then the combined answer
    for t in tasks:
        tok = t.get("tokens") or (0, 0)
        db.add(JarvisTrace(
            user_id=user.id, query=t["text"][:4000], reply=str(t.get("reply", ""))[:8000],
            intent=str(t.get("intent", "chat"))[:30], category=str(t.get("category", "general"))[:30],
            engine=str(t.get("engine", "none"))[:10], model=str(t.get("model", "instant skill"))[:120],
            latency_ms=t.get("ms", 0), prompt_tokens=tok[0], completion_tokens=tok[1], cost_usd=t.get("cost", 0.0),
            routed_by="multi-task",
        ))
    db.commit()

    ok = sum(t["status"] == "done" for t in tasks)
    total_ms = int((time.perf_counter() - started) * 1000)
    head = (
        f"All {len(tasks)} tasks done in parallel ({total_ms / 1000:.1f} s)."
        if ok == len(tasks)
        else f"{ok} of {len(tasks)} tasks done ({total_ms / 1000:.1f} s); {len(tasks) - ok} failed."
    )
    lines = [f"{t['n']}. {t['text']}: {t.get('reply', '')}" for t in tasks]
    reply = head + "\n" + "\n".join(lines)
    board = [
        {k: t.get(k) for k in ("n", "text", "status", "intent", "category", "reply", "ms", "engine", "model", "actions")}
        for t in tasks
    ]
    for b in board:
        b["actions"] = b["actions"] or []
    return {
        "intent": "multi",
        "category": "multi",
        "reply": reply,
        "lang": "hi" if voice.is_hindi(reply) else "en",
        "actions": [a for t in tasks for a in (t.get("actions") or [])],
        "sources": [x for t in tasks for x in (t.get("sources") or [])][:12],
        "tasks": board,
        "elapsed_ms": total_ms,
        "trace": None,
    }
