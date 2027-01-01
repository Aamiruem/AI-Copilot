"""ALTRON Super Brain: the layer around the model. It reads a request before anything runs (tone, urgency, how long the
answer should be), brings the notes and the project that belong to it, knows which specialist fits, turns a sentence into
an automation, and finds habits in the execution log. Plain code, no model call, so it costs no waiting time.

It reads words, not feelings: a tone is a guess that only changes how ALTRON answers. It is never stated as a fact."""

from __future__ import annotations

import math
import re
from collections import Counter, defaultdict
from datetime import UTC, datetime, timedelta

from sqlalchemy.orm import Session

from ..models import AltronLog, AltronMemory, AltronTurn, Approval, Job, Workflow

# ------------------------------------------------------------------ reading a request
_TONES = [  # id, words (English, Hinglish, Hindi), how to answer
    ("tired", r"\b(?:tired|exhausted|sleepy|burn(?:t|ed) out|worn out|no energy|drained|thak(?:a|i|e|an| gaya| gayi)?)\b|थक",
     "They may be worn out. One kind sentence first, then make it lighter: offer to take over or postpone one thing."),
    ("frustrated", r"\b(?:frustrat\w+|annoy\w+|angry|fed up|sick of|useless|stupid|hate this|ridiculous|again and again|"
     r"still (?:not|doesn'?t|isn'?t|broken)|nothing works|why (?:is|does) (?:it|this) (?:always|never|still)|gussa|pareshan)\b|"
     r"!{2,}|गुस्सा|परेशान", "They may be frustrated. No cheerfulness and no excuses: say it is annoying, then the fix first."),
    ("stressed", r"\b(?:stress\w*|overwhelm\w*|anxious|anxiety|panic\w*|worried|pressure|too much (?:work|to do)|nervous|"
     r"tension|dar lag)\b|तनाव|टेंशन|घबरा", "They may be under pressure. Stay calm, and give only the one next step that matters most."),
    ("sad", r"\b(?:sad|upset|depress\w*|lonely|heartbroken|crying|feel(?:ing)? (?:low|down|bad)|miss (?:him|her|them)|udaas|"
     r"dukhi)\b|उदास|दुखी", "They may be sad. Be warm and patient, listen first, give advice only if it is wanted."),
    ("confused", r"\b(?:confus\w+|don'?t (?:understand|get it)|makes no sense|no idea|lost here|samajh nahi|what does (?:it|this|that) "
     r"(?:even )?mean)\b|समझ नहीं", "They may be confused. Use plain words, one idea at a time, with a small example."),
    ("happy", r"\b(?:yay|awesome|amazing|excited|great news|i (?:did|made|got) it|finally works|love (?:it|this)|thrilled|"
     r"khush|maza aa)\b|खुश|मज़ा", "They sound pleased. Share it in a few words, then go on."),
]
_TONES = [(i, re.compile(rx, re.I), how) for i, rx, how in _TONES]
_NEGATED = re.compile(r"\b(?:not|never|isn'?t|no longer|nahi)\s+(?:\w+\s+)?$", re.I)
_URGENT = re.compile(r"\b(?:urgent(?:ly)?|asap|emergency|immediately|right now|right away|in a hurry|hurry|deadline (?:is )?"
                     r"(?:today|tonight)|jaldi|turant|abhi ke abhi)\b|जल्दी|तुरंत", re.I)
_SHORT = re.compile(r"\b(?:short(?:ly)?|brief(?:ly)?|quick (?:answer|question)|in one (?:line|sentence|word)|just (?:tell|say|yes)|"
                    r"tl;?dr|yes or no)\b", re.I)
_LONG = re.compile(r"\b(?:in detail|detailed|step by step|explain (?:fully|properly|everything|deeply)|in depth|thorough\w*|"
                   r"complete (?:guide|plan|report)|vistaar)\b", re.I)


def read(text: str) -> dict:
    """{"tone", "how", "urgent", "length"} of one request. An empty tone: nothing in the words shows one."""
    tone, how = "", ""
    for tid, rx, guide in _TONES:
        m = rx.search(text)
        if m and not _NEGATED.search(text[:m.start()]):
            tone, how = tid, guide
            break
    length = "short" if _SHORT.search(text) else "detailed" if _LONG.search(text) else ""
    return {"tone": tone, "how": how, "urgent": bool(_URGENT.search(text)), "length": length}


PERSONALITY = (
    "\nPERSONALITY: natural, confident and calm; you understand humour and may answer a joke with one. You are software: "
    "never claim to have feelings or to be conscious, never use the user's feelings to push them, and never say what they "
    "feel as if you knew it. Do not repeat a question they already answered."
)


def guidance(r: dict) -> str:
    """The reading as instructions for the model."""
    lines = [r["how"]] if r["how"] else []
    if r["urgent"]:
        lines.append("It is urgent: the action first, explanations after it or not at all.")
    if r["length"]:
        lines.append("They asked for a short answer: at most two sentences." if r["length"] == "short"
                     else "They asked for a detailed answer: be complete and well ordered.")
    return PERSONALITY + ("\nTHIS REQUEST (a guess from the words): " + " ".join(lines) if lines else "")


# ------------------------------------------------------------------ memory that belongs to the request
_STOP = set("the a an and or of to in on at is are was were be my your our it this that with for from me i you we they he "
            "she do does did have has had can could would should will please what when where who how why".split())
ALWAYS = ("instruction", "preference")  # rules and preferences hold for every answer


def words(text: str) -> set[str]:
    out = set()
    for w in re.findall(r"[^\W_]+", text.lower()):
        if len(w) > 1 and w not in _STOP:
            out.add(w[:-1] if len(w) > 3 and w.endswith("s") else w)
    return out


def rank(rows: list, text: str) -> list[tuple[float, object]]:
    """Notes that share words with the text, best first. Rare words count more than common ones."""
    want = words(text)
    bags = [(m, words(m.content)) for m in rows]
    seen = Counter(w for _, bag in bags for w in bag)
    scored = [(sum(math.log(1 + len(bags) / seen[w]) for w in want & bag), m) for m, bag in bags]
    return sorted((x for x in scored if x[0] > 0), key=lambda x: -x[0])


def recall(rows: list, text: str, most: int = 30) -> list:
    """The notes an answer gets: all when there are few; otherwise every rule, then the best matches, then the newest."""
    if len(rows) <= most:
        return rows
    picked = [m for m in rows if m.kind in ALWAYS][-most // 2:]
    for m in [m for _, m in rank(rows, text)] + list(reversed(rows)):
        if len(picked) >= most:
            break
        if m not in picked:
            picked.append(m)
    return picked


# ------------------------------------------------------------------ the project being worked on
_PROJECT = re.compile(r"\b(?:continue|resume|go on with|back to|pick up|carry on with)\b.{0,30}\b(?:project|work|"
                      r"where (?:we|i) (?:left|stopped))\b|"
                      r"\bwhere (?:did|were) (?:we|i) (?:stop|leave off|left off)\b|\bproject (?:status|aage badhao|continue)\b", re.I)
_KEEP = re.compile(r"(?:(?:hey |ok )?altron,? )?(?:please )?remember (?:this|my|the) project(?: (?:is|as|called)|[:,])?\s*(.{0,400})", re.I)
_DAILY = re.compile(r"(?:(?:hey |ok )?altron,? )?(?:please )?(?:handle|do|run|manage|start) (?:all )?my "
                    r"(?:daily|day'?s|today'?s) (?:tasks?|work|routine)", re.I)


def asks_project(text: str) -> bool:
    return bool(_PROJECT.search(text))


def project(db: Session, user_id: str, notes: list) -> str:
    """What is known about the current project: the notes saved for it, and what was last asked and answered about it."""
    saved = [m.content for m in notes if m.kind == "project"][-5:]
    since = datetime.now(UTC) - timedelta(days=30)
    turns = (db.query(AltronTurn).filter(AltronTurn.user_id == user_id, AltronTurn.created_at >= since)
             .order_by(AltronTurn.created_at.desc()).limit(60).all())
    about = [t for t in turns if ('"topic":"build"' in t.data.replace(" ", "") or re.search(r"\bproject\b", t.question, re.I))
             and not asks_project(t.question)][:5]
    done = (db.query(AltronLog.title).filter(AltronLog.user_id == user_id, AltronLog.kind == "action", AltronLog.ok.is_(True),
                                             AltronLog.title.icontains("project")).order_by(AltronLog.created_at.desc()).limit(3))
    lines = [f"Saved about the project: {c}" for c in saved]
    lines += [f"Earlier question: {t.question[:300]}\nEarlier answer: {t.reply[:500]}" for t in reversed(about)]
    lines += [f"Done on the PC: {t}" for (t,) in done]
    return "\n".join(lines)


def _say(intent: str, reply: str, category: str = "memory") -> dict:
    return {"intent": intent, "category": category, "reply": reply, "actions": [], "sources": []}


def command(db: Session, user_id: str, text: str, history: list[dict], personalize: bool) -> dict | None:
    """Orders the Super Brain answers itself: remember this project, continue it when nothing is known, the daily tasks."""
    from ..security.secret_text import REFUSAL, looks_secret

    t = re.sub(r"[?!.]+$", "", text.strip())
    if m := _KEEP.fullmatch(t):
        if not personalize:
            return _say("memory_off", "My memory is switched off, so I saved nothing. Switch it on in the Memory Center.")
        about = m.group(1).strip()
        if not about:
            asked = [h["content"].strip() for h in history if h.get("role") == "user" and str(h.get("content") or "").strip()]
            about = "; ".join(a[:130] for a in asked[-3:])
        if not about:
            return _say("memory_ask", "Which project? Say: remember my project is, and then what you are building.")
        if looks_secret(about):
            return _say("memory_refused", REFUSAL)
        if not db.query(AltronMemory).filter(AltronMemory.user_id == user_id, AltronMemory.content == about).first():
            db.add(AltronMemory(user_id=user_id, kind="project", content=about))
            db.commit()
        return _say("memory_save", f"Saved as your project: {about}. Say “continue my project” any time.")
    if _DAILY.fullmatch(t):
        return daily(db, user_id)
    if asks_project(t) and len(t) < 90 and not project(
            db, user_id, db.query(AltronMemory).filter(AltronMemory.user_id == user_id).all()):
        return _say("project_unknown", "I know nothing about a project yet. Tell me: remember my project is, and then what "
                                       "you are building. From then on “continue my project” brings it back.")
    return None


def daily(db: Session, user_id: str) -> dict:
    """What the day holds, from the real records, and how to let ALTRON do more of it."""
    from ..life import day

    rows = day.ranked(db, user_id)
    lines = ["Most important: " + "; ".join(t.title for t, _, _ in rows[:3]) + "." if rows else "You have no open task for today."]
    waiting = db.query(Approval).filter(Approval.user_id == user_id, Approval.status == "pending").count()
    if waiting:
        lines.append(f"{waiting} approval{'s' * (waiting != 1)} wait{'s' * (waiting == 1)} for your yes.")
    flows = [n for (n,) in db.query(Workflow.name).filter(Workflow.user_id == user_id, Workflow.enabled.is_(True),
                                                         Workflow.trigger != "manual").limit(4)]
    if flows:
        lines.append("These run by themselves: " + ", ".join(flows) + ".")
    lines.append("To let me do the rest in one go, say: when I say handle my daily tasks, and then the steps.")
    return _say("daily", " ".join(lines), "productivity")


# ------------------------------------------------------------------ the twelve specialists
AGENTS = [  # id, name, what it does, the page or the fleet agent that does it, words
    ("research", "Research Agent", "Searches, reads and compares sources", "ma-research", "research|compare|latest|find out|sources"),
    ("coding", "Coding Agent", "Plans, writes and debugs code", "ma-coding", r"code|bug|debug|python|javascript|api|website|function"),
    ("pc", "PC Control Agent", "Programs, windows, sound and the mouse", "page:pc",
     "open|close|volume|brightness|window|screenshot|wi-?fi"),
    ("files", "File Management Agent", "Finds, sorts and renames your files", "page:files", "files?|folders?|downloads|duplicate"),
    ("browser", "Browser Agent", "Opens, searches and reads web pages", "page:browser", "browser|web ?page|search the web|tab"),
    ("business", "Business Agent", "Plans, prices and proposals", "ma-business", "business|client|proposal|pricing|strategy"),
    ("data", "Data Analytics Agent", "Tables, numbers and charts", "ma-data", "data|csv|excel|statistics|chart|average"),
    ("automation", "Automation Agent", "Turns repeated work into workflows", "ma-automation",
     "automat\\w+|every (?:day|morning|evening)|schedule"),
    ("security", "Security Agent", "Checks risks, links and settings", "ma-security", "secur\\w+|phishing|malware|password|scam|hack\\w*"),
    ("communication", "Communication Agent", "Mails, messages and posts as drafts", "ma-writing",
     "e-?mail|message|reply|post|caption|letter"),
    ("learning", "Learning Agent", "Explains and teaches step by step", "ma-education", "learn|teach|explain|study|quiz|course"),
    ("system", "System Optimization Agent", "Measures the PC and frees memory", "page:monitor",
     "slow|speed up|optimi[sz]e|memory usage|cpu|performance"),
]
_AGENT_RX = [(a[0], re.compile(rf"\b(?:{a[4]})\b", re.I)) for a in AGENTS]


def agent_for(text: str) -> str:
    """The specialist whose words fit best, or "" when it is a plain question."""
    hits = [(len(rx.findall(text)), -i, aid) for i, (aid, rx) in enumerate(_AGENT_RX)]
    best = max(hits)
    return best[2] if best[0] else ""


def agents(db: Session, user_id: str) -> list[dict]:
    """The twelve with their real record: jobs of the last 30 days and the ones working now."""
    since = datetime.now(UTC) - timedelta(days=30)
    jobs: dict[str, Counter] = defaultdict(Counter)
    for agent, status in db.query(Job.agent, Job.status).filter(Job.user_id == user_id, Job.created_at >= since):
        jobs[agent][status] += 1
    out = []
    for aid, name, about, by, _ in AGENTS:
        mine = jobs[by]
        out.append({"id": aid, "name": name, "about": about, "fleet": "" if by.startswith("page:") else by,
                    "page": by[5:] if by.startswith("page:") else "", "working": mine["running"] + mine["queued"],
                    "done": mine["completed"], "failed": mine["failed"]})
    return out


# ------------------------------------------------------------------ habits: only ever suggested, never run
def _plain(title: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"^(?:hey |ok )?altron[\s,]+", "", title.strip().lower())).strip(" .!?")


def suggestions(db: Session, user_id: str, offset_min: int = 0) -> dict:
    """{"items": habits worth an automation and things that keep failing, "next": what usually follows the last order}."""
    since = datetime.now(UTC) - timedelta(days=21)
    rows = (db.query(AltronLog).filter(AltronLog.user_id == user_id, AltronLog.created_at >= since, AltronLog.kind == "action")
            .order_by(AltronLog.created_at).limit(KEEP).all())
    line = [(_plain(r.title), r.title, r.created_at if r.created_at.tzinfo else r.created_at.replace(tzinfo=UTC), r.ok)
            for r in rows if 3 <= len(_plain(r.title)) <= 80]
    good = [x for x in line if x[3]]
    follows: Counter = Counter()
    for (a, _, at, _), (b, _, bt, _) in zip(good, good[1:], strict=False):
        if a != b and bt - at <= timedelta(minutes=10):
            follows[(a, b)] += 1
    items, used = [], set()
    for (a, b), n in follows.most_common(2):
        if n >= 3 and not used & {a, b}:
            used |= {a, b}
            items.append({"kind": "chain", "text": f"You did “{a}” and then “{b}” {n} times.", "offer": "Make it one phrase",
                          "fill": f"When I say get started, {a} and {b}"})
    times = defaultdict(list)
    for p, _, at, _ in good:
        times[p].append(at + timedelta(minutes=offset_min))
    for p, at in sorted(times.items(), key=lambda x: -len(x[1])):
        if len(items) >= 4:
            break
        if p in used or len({d.date() for d in at}) < 3:
            continue
        items.append({"kind": "repeat", "text": f"You asked “{p}” on {len({d.date() for d in at})} days.",
                      "offer": "Make a short phrase", "fill": f"When I say quick start, {p}"})
    bad = Counter(p for p, _, _, ok in line if not ok)
    for p, n in bad.most_common(1):
        if n >= 2 and (not times[p] or max(x[2] for x in line if x[0] == p and not x[3]) > max(x[2] for x in good if x[0] == p)):
            items.append({"kind": "failing", "text": f"“{p}” failed {n} times.", "offer": "Find out why",
                          "ask": f"“{p}” keeps failing. Why, and how do I fix it?"})
    nxt = ""
    if good and datetime.now(UTC) - good[-1][2] < timedelta(minutes=10):
        after = [(n, b) for (a, b), n in follows.items() if a == good[-1][0] and n >= 2]
        nxt = max(after)[1] if after else ""
    return {"items": items, "next": nxt}


KEEP = 1000


# ------------------------------------------------------------------ an automation from a sentence
_MAKE = re.compile(r"^(?:(?:hey |ok )?altron,? )?(?:please )?(?:create|make|build|set up|add)(?: me)? (?:an? |the )?(?:new )?automation"
                   r"(?: (?:that|to|which|for|where you))?[:,]? (.{4,600})$", re.I | re.S)
_CLOCK = re.compile(r"\b(?:at|around|by) (\d{1,2})(?:[:.](\d{2}))? ?(am|pm|a\.m\.|p\.m\.|o'?clock)?(?!\w)", re.I)
_PART = {"morning": "08:00", "noon": "12:00", "afternoon": "14:00", "evening": "19:00", "night": "21:00"}
_WHEN = re.compile(r"\b(?:every|each) (day|morning|noon|afternoon|evening|night|hour|week|(\d{1,3}) (minutes?|hours?|days?))\b"
                   r"|\b(daily|hourly|weekly)\b", re.I)
_WEEKDAY = re.compile(r"\b(?:every|each|on) (?:mon|tues|wednes|thurs|fri|satur|sun)days?\b|"
                      r"\bevery (?:weekday|weekend|month|year)\b|\bmonthly\b", re.I)
_TIDY = re.compile(r"^(?:organi[sz]e|tidy|clean|sort|arrange)s?(?: up)? (?:my |the )?(downloads?|desktop)(?: folder)?$", re.I)
_HEALTH = re.compile(r"^(?:check|test|measure)s? (?:my |the )?(?:pc|computer|laptop)(?:'s)?(?: health| speed| performance)?$", re.I)
_OUTSIDE = re.compile(r"\b(?:send|post|publish|e-?mail|message|whatsapp|reply|tweet|upload|pay|buy|order|book|transfer|delete)s?\b", re.I)


class PlanError(ValueError):
    pass


def plan_automation(text: str) -> dict:
    """{"title", "do", "trigger", "daily_time", "interval_minutes", "task", "checkpoint"}: nothing is created here."""
    m = _MAKE.match(text.strip())
    body = (m.group(1) if m else text).strip().rstrip(".!")
    if _WEEKDAY.search(body):
        raise PlanError("I can run an automation every day, every few hours or every week, but not on chosen weekdays or months yet.")
    trigger, daily_time, interval = "manual", "", 0
    when, clock = _WHEN.search(body), _CLOCK.search(body)
    if when:
        unit = (when.group(1) or when.group(4)).lower()
        if when.group(2):
            n, of = int(when.group(2)), when.group(3).lower()
            interval = n * (1 if of.startswith("minute") else 60 if of.startswith("hour") else 1440)
        elif unit in ("hour", "hourly"):
            interval = 60
        elif unit in ("week", "weekly"):
            interval = 10080
        trigger = "interval" if interval else "daily"
        daily_time = _PART.get(unit, "09:00")
    if clock and not interval:
        hour, minute, half = int(clock.group(1)), int(clock.group(2) or 0), (clock.group(3) or "").lower()[:1]
        if hour > 23 or minute > 59 or (half in ("a", "p") and not 1 <= hour <= 12):
            raise PlanError("I did not understand the time. Say, for example, at 7 pm.")
        if half == "p" or (not half and hour < 12 and daily_time >= "14:00"):  # "every evening at 7" means 19:00
            hour = hour % 12 + 12
        elif half == "a":
            hour %= 12
        trigger, daily_time = "daily", f"{hour:02d}:{minute:02d}"
    if interval and not 15 <= interval <= 44640:
        raise PlanError("An automation can run every 15 minutes at most, and every 31 days at least.")
    task = body
    for rx in (_CLOCK, _WHEN):
        task = rx.sub(" ", task)
    task = re.sub(r"\s+", " ", task).strip(" ,.")
    task = re.sub(r"^(?:and|to|that)\s+", "", task, flags=re.I)
    if len(task) < 4:
        raise PlanError("Tell me what it should do, for example: organize my downloads every evening.")
    tidy = _TIDY.match(task)
    do = (f"tidy_{'desktop' if tidy.group(1).lower() == 'desktop' else 'downloads'}" if tidy
          else "pc_health" if _HEALTH.match(task) else "workflow")
    title = task[0].upper() + task[1:]
    return {"title": title[:100], "do": do, "trigger": trigger, "daily_time": daily_time if trigger == "daily" else "",
            "interval_minutes": interval, "task": task, "checkpoint": bool(_OUTSIDE.search(task))}


def when_text(p: dict) -> str:
    if p["trigger"] == "manual":
        return "when you start it"
    if p["trigger"] == "daily":
        return f"every day at {p['daily_time']}"
    n = p["interval_minutes"]
    return ("every week" if n == 10080 else "every hour" if n == 60 else f"every {n // 1440} days" if n % 1440 == 0 and n > 1440
            else "every day" if n == 1440 else f"every {n // 60} hours" if n % 60 == 0 else f"every {n} minutes")
