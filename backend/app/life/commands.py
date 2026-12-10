"""Voice and text commands for My Life, in English and common Hinglish ("aaj ka plan", "paani piya", "500 ka kharcha").

Fixed patterns over your own records: each either answers from real data or makes a private change (a task, a log,
an expense entry) and says exactly what it changed. Nothing here sends, pays, deletes or publishes anything.
"""
import re
from difflib import SequenceMatcher

from sqlalchemy.orm import Session

from ..models import LifeGoal, LifeHabit, LifeItem, LifeLearning, Task, User, now_utc
from . import briefing, career, day as myday, finance, health
from .core import EXPENSE_CATEGORIES, LifeError, create, money, shift_day, today

PREFIX = re.compile(r"^\s*(?:(?:hey|ok|okay|hi)\s+)?jarvis[\s,:.!-]*", re.I)
NUM_WORDS = {"a": 1, "an": 1, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "ek": 1, "do": 2,
             "teen": 3, "char": 4}
PAGES = {"life": "life", "life os": "life", "my day": "life", "today": "life", "day": "life", "goals": "life-goals",
         "goal": "life-goals", "habits": "life-goals", "habit": "life-goals", "notes": "life-goals",
         "shopping list": "life-goals", "health": "life-health", "wellness": "life-health", "routines": "life-health",
         "finance": "life-finance", "finances": "life-finance", "money": "life-finance", "budget": "life-finance",
         "budgets": "life-finance", "expenses": "life-finance", "bills": "life-finance", "career": "life-career",
         "jobs": "life-career", "job applications": "life-career", "learning": "life-career",
         "reviews": "life-reviews", "review": "life-reviews", "calendar": "life-calendar",
         "life calendar": "life-calendar", "agents": "life-agents", "life agents": "life-agents",
         "projects": "life-projects", "automations": "life-automations", "life home": "life-home",
         "life dashboard": "life-home", "life memory": "life-memory", "life voice": "life-voice",
         "voice settings": "life-voice", "life control": "life-control", "approval levels": "life-control"}
CATEGORY_WORDS = {
    "food": "food lunch dinner breakfast snack snacks restaurant cafe coffee tea swiggy zomato pizza khana nashta",
    "groceries": "grocery groceries vegetables vegetable fruits milk sabzi ration kirana bigbasket blinkit zepto",
    "transport": "uber ola cab taxi auto rickshaw metro bus train parking toll rapido",
    "fuel": "petrol diesel fuel cng",
    "rent": "rent",
    "bills": "electricity bijli wifi internet broadband recharge phone mobile gas dth",
    "shopping": "amazon flipkart myntra clothes shirt shoes shopping kapde",
    "health": "medicine medicines doctor pharmacy hospital gym dawai",
    "education": "course courses book books udemy coursera fees tuition exam",
    "entertainment": "movie movies netflix game games concert outing",
    "travel": "flight hotel trip holiday",
    "subscriptions": "subscription spotify prime hotstar youtube",
    "gifts": "gift gifts",
    "family": "family parents",
    "emi": "emi loan",
}
INCOME_WORDS = {"salary": "salary payslip", "freelance": "freelance client project gig", "business": "business sales",
                "interest": "interest dividend", "refund": "refund cashback", "gift": "gift"}

R = {k: re.compile(v, re.I) for k, v in {
    "intro": r"\b(introduce yourself|what can my life os do|life os introduction)\b",
    "morning": r"\b(start my day|organi[sz]e my (?:entire |whole )?day|plan my day|daily plan|morning briefing|"
               r"brief me|aaj ka plan|mera din shuru|din shuru karo)\b|^good morning\b",
    "now": r"\b(what should i do(?: now| next)?|what'?s next(?: for me)?|next task|ab kya karu|ab kya karna hai)\b",
    "carry": r"\bmove (?:my |all )?(?:unfinished|pending|remaining|leftover) tasks to tomorrow\b",
    "tomorrow": r"\b(prepare (?:my |for )?tomorrow|plan (?:my )?tomorrow|organi[sz]e (?:my )?tomorrow|"
                r"tomorrow'?s plan|kal (?:ka|ki) (?:plan|planning|schedule))\b",
    "night": r"\b(end my day|night review|end of (?:the )?day (?:report|review)|how was my day|daily review|"
             r"review (?:my )?day|din kaisa raha)\b",
    "weekly": r"\b(weekly review|review (?:my |this )?week|week review)\b",
    "monthly": r"\b(monthly review|review (?:my |this )?month|month review)\b",
    "add_task": r"^(?:please )?(?:add|create|new)(?: a)? (?:task|to-?do)(?: to| for)?[:\s]+(?P<t>.+)$|"
                r"^add (?P<t2>.+?) to my (?:day|tasks|task list|to-?do(?: list)?)$",
    "done_task": r"^(?:mark|tick|check off)\s+(?:the )?(?:task\s+)?(?P<t>.+?)\s+(?:as\s+)?(?:done|complete|completed|"
                 r"finished)$|^(?:i (?:have )?(?:finished|completed|did)|complete(?: the)? task)\s+(?:the )?"
                 r"(?:task\s+)?(?P<t2>.+)$",
    "study_plan": r"\b(?:kal|tomorrow)\b.*\b(?:study|padhai|learn)\b",
    "log_study": r"\b(?:i )?studied (?P<t>.+?) for (?P<n>\d+(?:\.\d+)?)\s*(?P<u>min(?:ute)?s?|hours?|hrs?|h)\b",
    "water": r"\b(?:i )?(?:drank|had|drink|log(?:ged)?)\s+(?P<n>\d+|a|an|one|two|three|four|five|six)?\s*"
             r"(?P<u>glass(?:es)?|cups?|bottles?)?\s*(?:of\s+)?water\b|\b(?P<n2>\d+|ek|do|teen|char)?\s*"
             r"(?:glass\s+)?paani pi(?:ya|li|liya)\b",
    "activity": r"\b(?P<v>exercised|worked out|did (?:a )?workout|walked|went for a walk|slept|log(?:ged)? "
                r"(?:exercise|workout|walk|sleep)|did yoga|ran)\b.*?(?P<n>\d+(?:\.\d+)?)\s*(?P<u>min(?:ute)?s?|"
                r"hours?|hrs?|h)\b",
    "expense": r"(?:^|\b)(?:i )?(?:spent|paid|log(?:ged)? (?:an )?expense(?: of)?|add (?:an )?expense(?: of)?)\s*"
               r"(?:rs\.?|₹|inr)?\s*(?P<amt>\d[\d,]*(?:\.\d+)?)\s*(?:rs|rupees|₹|inr)?\s*(?:on|for|at)?\s*(?P<w>.*)$|"
               r"(?:rs\.?|₹)?\s*(?P<amt2>\d[\d,]*(?:\.\d+)?)\s*(?:rs|rupees|rupaye)?\s*(?:ka|ki)?\s*kharch(?:a|e)?"
               r"\s*(?P<w2>.*)$",
    "income": r"(?:^|\b)(?:i )?(?:received|got paid|earned|add (?:an )?income(?: of)?|log (?:an )?income(?: of)?)\s*"
              r"(?:rs\.?|₹|inr)?\s*(?P<amt>\d[\d,]*(?:\.\d+)?)\s*(?:rs|rupees|₹|inr)?\s*(?:as|from|for)?\s*(?P<w>.*)$",
    "spent_q": r"\b(how much (?:did|have) i spen[dt]|my (?:spending|expenses)|kitna kharch|budget left|"
               r"how much budget)\b",
    "bills": r"\b(my bills|bills due|upcoming bills|which bills|subscriptions? (?:cost|due))\b",
    "habit_done": r"^(?:mark (?:my )?habit|i did my|done with my|completed my habit|habit done:?)\s+(?P<h>.+?)"
                  r"(?:\s+(?:habit|today|done))*$",
    "add_goal": r"^(?:add|set|create)(?: a)?(?: new)? goal[:\s]+(?:to\s+)?(?P<g>.+)$",
    "goals": r"\b(my goals|show (?:my )?goals|goal progress|what are my goals)\b",
    "add_shopping": r"^add (?P<x>.+?) to (?:my |the )?shopping list$|^(?P<x2>.+?) shopping list (?:mein|me) "
                    r"(?:daal do|add karo)$",
    "shopping": r"\b(?:what'?s|show|read|whats) (?:on )?(?:my |the )?shopping list\b",
    "note": r"^(?:take a note|note down|make a note|note)[:\s]+(?P<n>.+)$",
    "add_job": r"^(?:i )?(?:applied|add (?:a )?job application)\s+(?:to|at|for|with)\s+(?P<c>.+?)"
               r"(?:\s+(?:for|as)\s+(?:the |a |an )?(?P<r>.+?)(?:\s+(?:role|position|job))?)?$",
    "jobs": r"\b(my (?:job )?applications|job applications? status|application status|my job search)\b",
    "skill_gap": r"\b(skill gap|skills? gap|what should i learn(?: next)?|which skills? (?:should|do) i (?:learn|need))\b",
    "open": r"^(?:please )?(?:open|show|go to|take me to)\s+(?:my\s+|the\s+)?(?P<p>life os|life|my day|today|goals?|"
            r"habits?|notes|shopping list|health|wellness|routines|finances?|money|budgets?|expenses|bills|career|"
            r"jobs|job applications|learning|reviews?|calendar|life calendar|agents|life agents|projects|automations|"
            r"life home|life dashboard|life memory|life voice|voice settings|life control|approval levels)"
            r"(?:\s+(?:page|dashboard|section|screen))?$",
}.items()}


def _nav(view: str) -> list[dict]:
    return [{"type": "navigate", "view": view}]


def _ans(intent: str, reply: str, view: str | None = "life", data: dict | None = None) -> dict:
    return {"intent": f"life_{intent}", "category": "life", "reply": reply, "actions": _nav(view) if view else [],
            "sources": [], "data": data or {}}


def _num(s: str | None, default: float = 1) -> float:
    if not s:
        return default
    s = s.lower()
    return float(NUM_WORDS.get(s, s.replace(",", ""))) if (s in NUM_WORDS or re.match(r"^[\d,.]+$", s)) else default


def _similar(a: str, b: str) -> float:
    a, b = a.lower().strip(), b.lower().strip()
    if not a or not b:
        return 0
    if a in b or b in a:
        return 0.9
    return SequenceMatcher(None, a, b).ratio()


def _best(cands: list, text: str, attr: str = "title", floor: float = 0.6):
    scored = sorted(((c, _similar(text, getattr(c, attr))) for c in cands), key=lambda x: -x[1])
    return scored[0][0] if scored and scored[0][1] >= floor else None


def _category(text: str, table: dict[str, str], default: str = "other") -> str:
    words = set(re.findall(r"[a-z]+", text.lower()))
    for cat, kws in table.items():
        if words & set(kws.split()):
            return cat
    for cat in table:
        if cat in words:
            return cat
    return default


def parse_when(db: Session, user_id: str, text: str) -> tuple[str, str, str]:
    """Pull 'today / tomorrow / kal / aaj / on YYYY-MM-DD / at 5 pm / at 17:30' out of a task title."""
    day = ""
    t = text
    base = today(db, user_id)
    m = re.search(r"\b(?:on\s+)?(\d{4}-\d{2}-\d{2})\b", t)
    if m:
        day, t = m.group(1), t.replace(m.group(0), " ")
    elif re.search(r"\b(?:tomorrow|kal)\b", t, re.I):
        day, t = shift_day(base, 1), re.sub(r"\b(?:for |by )?(?:tomorrow|kal)\b", " ", t, flags=re.I)
    elif re.search(r"\b(?:today|tonight|aaj)\b", t, re.I):
        day, t = base, re.sub(r"\b(?:for |by )?(?:today|tonight|aaj)\b", " ", t, flags=re.I)
    hm = ""
    m = re.search(r"\b(?:at|by|@)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm|baje)?\b", t, re.I)
    if m and (m.group(3) or m.group(2) or 0 <= int(m.group(1)) <= 23):
        h, mi, ap = int(m.group(1)), int(m.group(2) or 0), (m.group(3) or "").lower()
        if ap == "pm" and h < 12:
            h += 12
        elif ap == "am" and h == 12:
            h = 0
        elif ap in ("", "baje") and 1 <= h <= 7:  # "at 5" most likely means 5 pm
            h += 12
        if h <= 23 and mi <= 59:
            hm = f"{h:02d}:{mi:02d}"
            t = t.replace(m.group(0), " ")
            day = day or base
    return day, hm, re.sub(r"\s+", " ", t).strip(" .,-")


def _priority(text: str) -> tuple[str, str]:
    m = re.search(r"\b(urgent(?:ly)?|high priority|important|low priority)\b", text, re.I)
    if not m:
        return "normal", text
    word = m.group(1).lower()
    p = "urgent" if word.startswith("urgent") else "low" if word.startswith("low") else "high"
    return p, re.sub(r"\s+", " ", text.replace(m.group(0), " ")).strip(" ,.-")


def _period(text: str, day: str) -> tuple[str, str, str]:
    t = text.lower()
    if "today" in t or "aaj" in t:
        return day, day, "today"
    if "yesterday" in t:
        y = shift_day(day, -1)
        return y, y, "yesterday"
    if "this week" in t or "week" in t:
        return shift_day(day, -6), day, "in the last 7 days"
    if "last month" in t:
        pm = finance.prev_month(day[:7])
        first, last = finance._month_bounds(pm)
        return first, last, "last month"
    return f"{day[:7]}-01", day, "this month"


def _study_topics(text: str) -> list[str]:
    m = (re.search(r"mujhe\s+(?P<t>.+?)\s+(?:ki|ka|ke)\s+(?:study|padhai)", text, re.I)
         or re.search(r"(?:study|learn|padhna|padhai)\s+(?P<t>[^.?!]+?)(?:\s*(?:[.?!]|,?\s*(?:make|create|build|bana)"
                      r"\b.*)|$)", text, re.I))
    if not m:
        return []
    raw = re.sub(r"\b(?:schedule|bana do|please)\b", " ", m.group("t"), flags=re.I)
    parts = re.split(r"\s*(?:,|\band\b|\baur\b|&|\+)\s*", raw)
    return [p.strip(" .") for p in parts if 1 < len(p.strip(" .")) <= 60][:5]


def run(db: Session, user: User, text: str) -> dict | None:
    """Answer or act on a My Life command; None when it isn't one (so JARVIS's other skills get it)."""
    raw = PREFIX.sub("", (text or "").strip()).strip().rstrip("?.! ")
    if not raw:
        return None
    uid = user.id
    day = today(db, uid)
    try:
        return _dispatch(db, user, uid, raw, day)
    except LifeError as e:
        return _ans("error", f"I couldn't do that: {e.message}")


def _dispatch(db: Session, user: User, uid: str, raw: str, day: str) -> dict | None:  # noqa: C901
    m = R["open"].match(raw)
    if m:
        view = PAGES.get(m.group("p").lower(), "life")
        names = {"life": "My Day", "life-goals": "goals and habits", "life-health": "health", "life-finance":
                 "money", "life-career": "career and learning", "life-reviews": "reviews",
                 "life-calendar": "your calendar", "life-agents": "the agents", "life-projects": "projects",
                 "life-automations": "automations", "life-home": "your Life home", "life-memory": "memory",
                 "life-voice": "voice settings", "life-control": "control and approvals"}
        return _ans("open", f"Opening {names[view]}, Sir.", view)
    if R["intro"].search(raw):
        r = briefing.intro(db, user)
        return _ans("intro", r["text"], "life", r)
    if R["carry"].search(raw):
        n = myday.carry_over(db, uid)
        return _ans("carry_over", f"Done, Sir. I moved {n} unfinished task{'s' if n != 1 else ''} to tomorrow."
                    if n else "There are no unfinished tasks to move, Sir.")
    if R["study_plan"].search(raw) and (topics := _study_topics(raw)):
        tomorrow = shift_day(day, 1)
        ids = []
        for topic in topics:
            t = create(db, "tasks", uid, {"title": f"Study {topic}", "due": tomorrow, "category": "learning",
                                          "estimate_min": 60, "priority": "high"}, created_by="jarvis")
            ids.append(t.id)
        p = myday.plan(db, uid, tomorrow)
        slots = [f"{b['title'].replace('Study ', '')} at {b['start']}" for b in p["blocks"] if b.get("ref") in ids]
        reply = (f"Certainly, Sir. I've organised tomorrow's learning schedule: {briefing._list(slots, 5)}, an hour "
                 f"each, with short breaks in between." if slots else
                 f"Certainly, Sir. I've added {briefing._list(topics, 5)} as study tasks for tomorrow.")
        return _ans("study_plan", reply, "life", {"tasks": ids})
    if R["tomorrow"].search(raw):
        r = briefing.tomorrow(db, user)
        return _ans("tomorrow", r["text"], "life", r)
    if R["morning"].search(raw):
        r = briefing.morning(db, user)
        return _ans("morning", r["text"], "life", r)
    if R["now"].search(raw):
        r = myday.now_next(db, uid)
        return _ans("now", r["reply"], "life", r)
    if R["night"].search(raw):
        r = briefing.night(db, user)
        return _ans("night", r["text"], "life-reviews", r)
    if R["weekly"].search(raw):
        r = briefing.review(db, user, "week")
        return _ans("weekly", r["text"], "life-reviews", r)
    if R["monthly"].search(raw):
        r = briefing.review(db, user, "month")
        return _ans("monthly", r["text"], "life-reviews", r)
    m = R["add_task"].match(raw)
    if m:
        body = m.group("t") or m.group("t2")
        pr, body = _priority(body)
        d, hm, title = parse_when(db, uid, body)
        if not title:
            return _ans("error", "What should the task say, Sir?")
        due = f"{d}T{hm}" if hm else d
        t = create(db, "tasks", uid, {"title": title[:1].upper() + title[1:], "due": due, "priority": pr},
                   created_by="jarvis")
        when = (" for tomorrow" if d == shift_day(day, 1) else " for today" if d == day else f" for {d}" if d else "")
        return _ans("add_task", f"Added '{t.title}'{when}{f' at {hm}' if hm else ''}"
                    f"{f', {pr} priority' if pr != 'normal' else ''}.", "life", {"task_id": t.id})
    m = R["done_task"].match(raw)
    if m:
        name = (m.group("t") or m.group("t2") or "").strip()
        t = _best(myday.open_tasks(db, uid), name)
        if t is None:
            habit = _best(db.query(LifeHabit).filter_by(user_id=uid, active=True).all(), name)
            if habit is not None:
                myday.check_habit(db, uid, habit, day)
                return _ans("habit_done", f"Nice work, Sir. '{habit.title}' is marked done for today.", "life")
            return _ans("not_found", f"I couldn't find an open task matching '{name}'.", "life")
        create_done(db, t)
        nxt = myday.now_next(db, uid)
        follow = f" Next up: {nxt['task']['title']}." if nxt["task"] else " Your list is clear."
        return _ans("done_task", f"Marked '{t.title}' as done.{follow}", "life")
    m = R["log_study"].search(raw)
    if m:
        mins = _minutes(m.group("n"), m.group("u"))
        topic = m.group("t").strip()
        learn = _best(db.query(LifeLearning).filter_by(user_id=uid).all(), topic, "topic")
        create(db, "study", uid, {"topic": learn.topic if learn else topic, "minutes": mins,
                                  "learning_id": learn.id if learn else None})
        return _ans("log_study", f"Logged {mins} minutes of {learn.topic if learn else topic}.", "life-career")
    m = R["water"].search(raw)
    if m:
        n = _num(m.group("n") or m.group("n2"), 1)
        if (m.group("u") or "").lower().startswith("bottle"):
            n *= 2
        health.log(db, uid, "water", n)
        total = health.totals(db, uid, day)["water"]
        target = health.TARGETS["water"][0]
        left = f" {target - total:g} more to reach your target." if total < target else " Target reached, well done."
        return _ans("water", f"Logged {n:g} glass{'es' if n != 1 else ''} of water. That's {total:g} of {target} "
                    f"today.{left}", "life-health")
    m = R["activity"].search(raw)
    if m:
        v = m.group("v").lower()
        kind = "sleep" if "sle" in v else "walk" if "walk" in v else "exercise"
        unit = m.group("u").lower()
        amount = float(m.group("n"))
        if kind == "sleep":
            amount = amount / 60 if unit.startswith("min") else amount
        else:
            amount = amount * 60 if unit.startswith("h") else amount
        health.log(db, uid, kind, round(amount, 2))
        unit_word = "hours" if kind == "sleep" else "minutes"
        return _ans("activity", f"Logged {amount:g} {unit_word} of {kind}.", "life-health")
    m = R["expense"].search(raw)
    if m:
        amt = float((m.group("amt") or m.group("amt2")).replace(",", ""))
        what = (m.group("w") or m.group("w2") or "").strip(" .")
        cat = _category(what, CATEGORY_WORDS)
        d = shift_day(day, -1) if re.search(r"\byesterday\b", what, re.I) else day
        create(db, "txns", uid, {"kind": "expense", "amount": amt, "category": cat, "note": what[:300], "day": d})
        spent = finance.spent(db, uid, f"{day[:7]}-01", day)
        budget = next((b for b in finance.summary(db, uid, day[:7])["budgets"] if b["category"] == cat), None)
        extra = (f" {cat.capitalize()} budget: {money(budget['spent'])} of {money(budget['limit'])}." if budget else "")
        return _ans("expense", f"Recorded an expense of {money(amt)} for {cat}"
                    f"{f' ({what})' if what and what.lower() != cat else ''}. This month: {money(spent)}.{extra}",
                    "life-finance")
    m = R["income"].search(raw)
    if m:
        amt = float(m.group("amt").replace(",", ""))
        what = (m.group("w") or "").strip(" .")
        cat = _category(what, INCOME_WORDS)
        create(db, "txns", uid, {"kind": "income", "amount": amt, "category": cat, "note": what[:300]})
        return _ans("income", f"Recorded income of {money(amt)} ({cat}).", "life-finance")
    if R["spent_q"].search(raw):
        first, last, label = _period(raw, day)
        cat = _category(raw, CATEGORY_WORDS, "")
        cat = cat if cat in EXPENSE_CATEGORIES else ""
        total = finance.spent(db, uid, first, last, cat)
        reply = f"You spent {money(total)}{f' on {cat}' if cat else ''} {label}."
        if label == "this month":
            s = finance.summary(db, uid, day[:7])
            if s["by_category"] and not cat:
                top = s["by_category"][0]
                reply += f" The biggest category is {top['category']} at {money(top['spent'])}."
            over = [b for b in s["budgets"] if b["state"] != "ok"]
            if over:
                reply += f" {over[0]['category'].capitalize()} budget is at {over[0]['pct']}%."
            elif s["budgets"]:
                left = sum(max(0, b["left"]) for b in s["budgets"])
                reply += f" {money(left)} left across your budgets."
        return _ans("spent", reply, "life-finance")
    if R["bills"].search(raw):
        bills = [b for b in finance.bills_view(db, uid, day) if b["days_left"] is not None and b["days_left"] <= 30]
        if not bills:
            return _ans("bills", "No bills or subscriptions are due in the next 30 days.", "life-finance")
        items = [f"{b['name']} {money(b['amount'])} "
                 + ("overdue" if b["days_left"] < 0 else "today" if b["days_left"] == 0 else f"in {b['days_left']} d")
                 for b in bills]
        return _ans("bills", f"Upcoming: {briefing._list(items, 4)}. I'll remind you, but I never pay them.",
                    "life-finance")
    m = R["habit_done"].match(raw)
    if m:
        habit = _best(db.query(LifeHabit).filter_by(user_id=uid, active=True).all(), m.group("h"))
        if habit is None:
            return _ans("not_found", f"I couldn't find a habit matching '{m.group('h')}'.", "life-goals")
        myday.check_habit(db, uid, habit, day)
        h = next((x for x in myday.habits_today(db, uid, day) if x["id"] == habit.id), None)
        return _ans("habit_done", f"'{habit.title}' done for today. Streak: {h['streak'] if h else 1} day(s).",
                    "life-goals")
    m = R["add_goal"].match(raw)
    if m:
        title = m.group("g").strip(" .")
        g = create(db, "goals", uid, {"title": title[:1].upper() + title[1:], "area": _goal_area(title)})
        return _ans("add_goal", f"Goal added: {g.title}. Break it into tasks and I'll track the progress.",
                    "life-goals")
    if R["goals"].search(raw):
        goals = db.query(LifeGoal).filter_by(user_id=uid, status="active").all()
        if not goals:
            return _ans("goals", "You haven't set any goals yet, Sir. What are your most important goals?",
                        "life-goals")
        return _ans("goals", "Your goals: " + briefing._list([f"{g.title}, {g.progress}%" for g in goals], 5) + ".",
                    "life-goals")
    m = R["add_shopping"].match(raw)
    if m:
        items = re.split(r"\s*(?:,|\band\b|\baur\b)\s*", m.group("x") or m.group("x2"))
        names = [i.strip(" .") for i in items if i.strip(" .")][:10]
        for n in names:
            create(db, "items", uid, {"kind": "shopping", "title": n})
        return _ans("add_shopping", f"Added {briefing._list(names, 10)} to your shopping list.", "life-goals")
    if R["shopping"].search(raw):
        items = db.query(LifeItem).filter_by(user_id=uid, kind="shopping", done=False).all()
        return _ans("shopping", "Your shopping list: " + briefing._list([i.title for i in items], 15) + "."
                    if items else "Your shopping list is empty.", "life-goals")
    m = R["note"].match(raw)
    if m:
        body = m.group("n").strip()
        create(db, "items", uid, {"kind": "note", "title": body[:120], "body": body})
        return _ans("note", "Noted, Sir.", "life-goals")
    m = R["add_job"].match(raw)
    if m:
        company = m.group("c").strip(" .")
        role = (m.group("r") or "").strip(" .")
        create(db, "jobs", uid, {"company": company[:160], "role": role[:160], "status": "applied", "applied_on": day})
        return _ans("add_job", f"Tracking your application to {company}{f' for {role}' if role else ''}. I'll "
                    f"suggest a follow-up if there's no reply in 10 days.", "life-career")
    if R["jobs"].search(raw):
        s = career.summary(db, uid)
        p = s["pipeline"]
        active = p["applied"] + p["interview"] + p["offer"]
        if not s["jobs"]:
            return _ans("jobs", "You aren't tracking any job applications yet.", "life-career")
        reply = (f"You have {active} active application{'s' if active != 1 else ''}: {p['applied']} applied, "
                 f"{p['interview']} interviewing, {p['offer']} offer{'s' if p['offer'] != 1 else ''}.")
        if s["follow_ups"]:
            reply += f" Needs attention: {s['follow_ups'][0]['title']}."
        return _ans("jobs", reply, "life-career")
    if R["skill_gap"].search(raw):
        s = career.summary(db, uid)
        parts = []
        if s["missing_skills"]:
            parts.append("Skills your target jobs ask for that you aren't tracking: "
                         + briefing._list([m["skill"] for m in s["missing_skills"]], 4) + ".")
        if s["gaps"]:
            g = s["gaps"][0]
            parts.append(f"Your biggest gap is {g['topic']}: level {g['level']} of {g['target']}.")
        if not parts:
            parts.append("Add the skills from your target job descriptions and your current levels under Career, "
                         "and I'll show the gaps.")
        return _ans("skill_gap", " ".join(parts), "life-career")
    return None


def create_done(db: Session, t: Task) -> None:
    t.status, t.done_at = "done", now_utc()
    db.commit()


def _minutes(n: str, unit: str) -> int:
    v = float(n)
    return int(round(v * 60 if unit.lower().startswith("h") else v))


def _goal_area(title: str) -> str:
    t = title.lower()
    for area, words in (("career", "job career promotion interview salary"), ("learning", "learn study course "
                        "python ml ai certification"), ("health", "weight run fitness gym sleep health"),
                        ("finance", "save savings money invest debt loan")):
        if set(re.findall(r"[a-z]+", t)) & set(words.split()):
            return area
    return "personal"


async def jarvis_answer(db: Session, user: User, text: str) -> dict | None:
    """Hook for JARVIS's brain: My Life commands answered before the language model."""
    return run(db, user, text)

