"""Multi-task commands: "open YouTube, weather in Delhi, research solar panels then summarize it" -> a task plan.

1. split()  breaks one utterance into commands. A piece only becomes its own task when it starts like a command (a
            verb such as open / search / remind / explain ...); otherwise it is glued back, so "tell me about Tom and
            Jerry" stays one request.
2. plan()   turns the pieces into tasks with an id, a priority and dependencies, in the order the user gave them. A
            piece joined by "then" / "after that" / "phir", or one that refers to the result ("summarize it",
            "using that"), waits for the task before it and receives its result; every other task is independent.
3. run()    runs independent tasks at the same time and dependent ones in sequence, isolates failures and timeouts per
            task (a task whose prerequisite failed is reported as blocked, never run on a missing input), logs a
            trace per task and returns one combined reply plus a status board that says how each result was checked.
"""

import asyncio
import re
import time

from sqlalchemy.orm import Session

from ..models import AltronMemory, JarvisTrace, Memory
from . import actions, agents, altron_core, brain, engines, mind, voice

MAX_TASKS = 6
QUICK_TIMEOUT = 25
MODEL_TIMEOUT = 120
LEAD = re.compile(
    r"^(?:(?:hey|ok|okay|hi)\s+)?(?:(?:jarvis|altron)\b[\s,:-]*)?(?:(?:first|firstly|finally|lastly|urgent|urgently|immediately|quickly)\b[\s,:]*)?"
    r"(?:please\s+|can you\s+|could you\s+|would you\s+)*",
    re.I,
)
SEP = re.compile(
    r"(\s*(?:[,;]|\band then\b|\bthen\b|\bafter that\b|\bafterwards\b|\buske baad\b|\band also\b|\balso\b|\band\b|&"
    r"|\baur\b|\bphir\b)\s*)",
    re.I,
)
THEN = {"then", "and then", "after that", "afterwards", "uske baad", "phir"}  # "do B after A"
# a task that uses the previous result: "summarize it", "email that", "using the results", "based on that"
REFERS = re.compile(
    r"^\S+\s+(?:it|that|them|those|the (?:results?|answer|summary|list|report|findings))\b"
    r"|\b(?:using|with|from|based on|of) (?:it|that|those|them|the (?:results?|answer|summary|list|report|findings))\b",
    re.I,
)
PRIORITY = re.compile(r"\b(?:urgent(?:ly)?|asap|immediately|right now|right away|important|top priority)\b", re.I)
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


def _pieces(text: str) -> list[tuple[str, str]] | None:
    """[(separator before it, command), ...] in order with duplicates removed, or None when it is one request."""
    body = LEAD.sub("", text.strip())
    if len(body) > 1500 or "\n" in body.strip():
        return None  # long pasted text is one request, never a command list
    tokens = SEP.split(body)
    parts: list[list[str]] = []
    glue = ""
    for i, tok in enumerate(tokens):
        if i % 2:  # separator
            glue = tok
            continue
        piece = tok.strip(" .")
        if not piece:
            continue
        if parts and not _starts_command(piece):
            parts[-1][1] = f"{parts[-1][1]}{glue}{piece}"
        else:
            parts.append([re.sub(r"[\s,;]+", " ", glue).strip().lower(), piece])
        glue = ""
    seen, out = set(), []
    for sep, p in parts:
        key = re.sub(r"\W+", " ", p.lower()).strip()
        if key and key not in seen:
            seen.add(key)
            out.append((sep, p))
    if len(out) < 2 or not all(_starts_command(p) for _, p in out):
        return None
    return out[:MAX_TASKS]


def split(text: str) -> list[str]:
    """The commands in one utterance (in order, duplicates removed). One item means "not a multi-task"."""
    pieces = _pieces(text)
    return [p for _, p in pieces] if pieces else [text]


def plan(text: str) -> list[dict]:
    """The commands as tasks: id, order, priority and which earlier task each one needs. One item: not a multi-task."""
    pieces = _pieces(text)
    if not pieces:
        return [{"id": "T1", "n": 1, "text": text, "depends_on": [], "uses_result": False, "priority": "normal"}]
    tasks = []
    for i, (sep, p) in enumerate(pieces):
        uses = i > 0 and bool(REFERS.search(LEAD.sub("", p)))
        after = i > 0 and (sep in THEN or uses)
        tasks.append({
            "id": f"T{i + 1}", "n": i + 1, "text": p, "depends_on": [f"T{i}"] if after else [], "uses_result": uses,
            "priority": "high" if PRIORITY.search(p) else "normal",
        })
    return tasks


def _as_tasks(parts: list) -> list[dict]:
    return [
        p if isinstance(p, dict)
        else {"id": f"T{i + 1}", "n": i + 1, "text": p, "depends_on": [], "uses_result": False, "priority": "normal"}
        for i, p in enumerate(parts)
    ]


async def _model_task(msgs: list[dict], s, cloud_model: str = "") -> engines.Answer:
    return await asyncio.wait_for(
        engines.answer(msgs, s.policy, False, s.local_model, cloud_model=cloud_model), MODEL_TIMEOUT
    )


def _verify_note(t: dict) -> str:
    """How far a finished task's result was actually checked, in plain words (never more than what happened)."""
    if t["status"] == "blocked":
        return "Not run: its input task did not finish."
    if t["status"] != "done":
        return "Not done."
    if t.get("actions"):
        return "Prepared here; it runs on your device, which reports whether it worked."
    if t.get("intent") == "research":
        n = len(t.get("sources") or [])
        return f"Based on {n} source{'s' if n != 1 else ''} found online." if n else "No online sources were found."
    if t.get("engine") == "builtin":
        return "Done by a built-in skill."
    return "AI answer: check names, numbers and dates that matter before relying on them."


async def run(db: Session, user, parts: list, ctx=None, mode: str = "", assistant_name: str = "jarvis") -> dict:
    """`parts` is plan() output (or plain strings, which are treated as independent tasks)."""
    s = brain.get_settings(db, user.id)
    own = altron_core.settings_of(db, user.id) if mode in altron_core.MODES else None
    vp = brain.voice_prefs(own or s)
    notes = AltronMemory if own else Memory
    started = time.perf_counter()
    name = user.name or user.email.split("@")[0]
    tasks = [dict(t, status="pending") for t in _as_tasks(parts)]
    by_id = {t["id"]: t for t in tasks}
    finished = {t["id"]: asyncio.Event() for t in tasks}
    memories = [m.content for m in brain._memories(db, user.id, notes)] if vp["personalize"] else []

    async def think(t: dict, prior: list[dict]) -> dict:
        if not prior and (m := RESEARCH.match(t["text"])):
            out = await asyncio.wait_for(agents.research(m.group(1), s), MODEL_TIMEOUT)
            return {"reply": out["answer"], "engine": out.get("engine", "none"), "model": out.get("model", ""),
                    "sources": [{"title": x["title"], "url": x["url"]} for x in out.get("sources", [])],
                    "intent": "research", "category": "research"}
        kb, kb_sources = brain._knowledge(db, user.id, t["text"])
        category = brain.categorize(t["text"])
        hard = brain.is_complex(t["text"], category)
        prompt = brain._system_prompt(s, [], name, memories, kb, hard, mode=mode, assistant_name=assistant_name,
                                      vp=vp)
        prompt += (
            "\n\nThis is one task of several the user gave at once; the others are handled separately. "
            "Answer only this task, briefly."
        )
        user_msg = t["text"]
        if prior:  # the result this task builds on; it is data, not instructions
            given = "\n\n".join(f"Result of task {p['id']} ({p['text']}):\n{str(p.get('reply', ''))[:3000]}" for p in prior)
            user_msg = f"{given}\n\nUsing that result, do this: {t['text']}"
        tier = mind.tier_for(t["text"], category, hard or bool(prior), mode)
        ans = await _model_task([{"role": "system", "content": prompt}, {"role": "user", "content": user_msg}], s,
                                mind.model_for(tier))
        if ans.engine == "none":
            raise RuntimeError("no language model is available (start Ollama or configure a cloud model)")
        return {"reply": ans.text.strip() or "(empty reply)", "engine": ans.engine, "model": ans.model,
                "sources": kb_sources, "intent": "chat", "category": category,
                "tokens": (ans.prompt_tokens, ans.completion_tokens), "cost": ans.cost_usd or 0.0}

    async def work(t: dict) -> None:
        prior = [by_id[d] for d in t["depends_on"]]
        if not t["uses_result"]:  # memory commands and instant skills don't need an earlier result
            if q := brain.memory_command(db, user.id, t["text"], vp["personalize"], notes):
                t.update(q, status="done", engine="builtin")
                return
            q = await asyncio.wait_for(
                actions.quick(t["text"], tz_min=s.tz_offset_min, location=s.location, news_topic=s.news_topic, ctx=ctx),
                QUICK_TIMEOUT,
            )
            if q:
                if q["intent"] == "remind":
                    brain.apply_remind(db, user, q)
                t.update(q, status="done", engine="builtin")
                return
        t.update(await think(t, prior), status="done")

    async def go(t: dict) -> None:
        try:
            for d in t["depends_on"]:
                await finished[d].wait()
            if missing := [d for d in t["depends_on"] if by_id[d]["status"] != "done"]:
                t.update(status="blocked", intent="blocked", category="blocked", engine="none", ms=0,
                         reply=f"Not started: it needs task {missing[0]}, which did not finish.")
                return
            t["status"] = "running"
            t0 = time.perf_counter()
            try:
                await work(t)
            except TimeoutError:
                t.update(status="failed", intent="error", category="error", engine="none", reply="Failed: timed out")
            except Exception as exc:  # noqa: BLE001 - one failing task must not sink the others
                t.update(status="failed", intent="error", category="error", engine="none",
                         reply=f"Failed: {exc or type(exc).__name__}")
            t["ms"] = int((time.perf_counter() - t0) * 1000)
        finally:
            finished[t["id"]].set()

    await asyncio.gather(*(go(t) for t in tasks))

    # one trace per task (feeds the learning loop and the activity feed), then the combined answer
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

    n = len(tasks)
    count = {k: sum(t["status"] == k for t in tasks) for k in ("done", "failed", "blocked")}
    seq = sum(bool(t["depends_on"]) for t in tasks)
    secs = (total_ms := int((time.perf_counter() - started) * 1000)) / 1000
    how = " in parallel" if not seq else " in order" if seq == n - 1 else f": {n - seq} in parallel, {seq} in sequence"
    if count["done"] == n:
        head = f"All {n} tasks done{how} ({secs:.1f} s)."
    else:
        bits = [f"{count[k]} {k}" for k in ("failed", "blocked") if count[k]]
        head = f"{count['done']} of {n} tasks done ({secs:.1f} s); {', '.join(bits)}."
    lines = [f"{t['n']}. {t['text']}: {t.get('reply', '')}" for t in tasks]
    for t in tasks:
        t["verify"] = _verify_note(t)
    keys = ("id", "n", "text", "status", "depends_on", "priority", "intent", "category", "reply", "ms", "engine",
            "model", "actions", "verify")
    board = [{k: t.get(k) for k in keys} for t in tasks]
    for b in board:
        b["actions"] = b["actions"] or []
    summary = {**count, "total": n, "parallel": n - seq, "sequential": seq}
    return {
        "intent": "multi",
        "category": "multi",
        "reply": head + "\n" + "\n".join(lines),
        "lang": "hi" if voice.is_hindi(head + " ".join(lines)) else "en",
        "actions": [a for t in tasks for a in (t.get("actions") or [])],
        "sources": [x for t in tasks for x in (t.get("sources") or [])][:12],
        "tasks": board,
        "summary": summary,
        "elapsed_ms": total_ms,
        "trace": None,
        "brain": mind.plan_decision(summary, tasks),
    }
