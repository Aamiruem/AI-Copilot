"""Instant JARVIS skills — the features common to the open-source Jarvis assistants (github.com/topics/jarvis-ai):
time and date, open websites and app pages, play on YouTube, Wikipedia, weather, news headlines, dictionary,
calculator, jokes, system status, timers, reminders, coin/dice, GitHub repository search, presentations (.pptx,
from JARVIS-MARK5) and (desktop app only) launching allow-listed apps.

They are recognised deterministically and answered without a language model, so they are fast and work offline
where the source allows. Each returns {intent, category, reply, actions, sources}. Client actions are executed by
the browser/desktop app: open_url, navigate, timer, launch_app, speak, presentation."""

import ast
import operator
import random
import re
import xml.etree.ElementTree as ET
from datetime import UTC, datetime, timedelta
from urllib.parse import quote, quote_plus

import httpx
import psutil

from . import mailbox

UA = {"User-Agent": "AAMIR-AI-Jarvis/1.0 (personal assistant)"}
SITES = {
    "youtube": "https://www.youtube.com",
    "google": "https://www.google.com",
    "gmail": "https://mail.google.com",
    "github": "https://github.com",
    "maps": "https://maps.google.com",
    "google maps": "https://maps.google.com",
    "wikipedia": "https://www.wikipedia.org",
    "linkedin": "https://www.linkedin.com",
    "twitter": "https://x.com",
    "x": "https://x.com",
    "instagram": "https://www.instagram.com",
    "facebook": "https://www.facebook.com",
    "whatsapp": "https://web.whatsapp.com",
    "stackoverflow": "https://stackoverflow.com",
    "spotify": "https://open.spotify.com",
    "netflix": "https://www.netflix.com",
    "amazon": "https://www.amazon.in",
    "flipkart": "https://www.flipkart.com",
    "chatgpt": "https://chatgpt.com",
    "claude": "https://claude.ai",
    "news": "https://news.google.com",
    "calendar": "https://calendar.google.com",
    "drive": "https://drive.google.com",
}
PAGES = {
    "dashboard": "overview",
    "chat": "workspace",
    "ai chat": "workspace",
    "command center": "command",
    "control center": "control",
    "knowledge base": "knowledge",
    "memory": "memory",
    "agents": "agents",
    "automation": "jobs",
    "reminders": "tasks",
    "approvals": "approvals",
    "settings": "settings",
    "analytics": "analytics",
    "notifications": "notifications",
    "travel": "travel",
    "social": "social",
    "support": "support",
    "cyber": "cyber",
    "cyber command": "cyber",
    "security": "cyber",
    "hack": "cyber-hack",
    "network map": "cyber-network",
    "devices": "cyber-devices",
    "vulnerabilities": "cyber-vulns",
    "incidents": "cyber-incidents",
    "soc": "cyber-soc",
    "terminal": "cyber-terminal",
    "reports": "cyber-reports",
    "profile": "profile",
    "help": "help",
    "models": "models",
    "ml studio": "ml",
    "creator": "creator",
    "creator studio": "creator",
    "youtube studio": "creator",
    "content studio": "creator",
}
APPS = {  # desktop-app allowlist: spoken name -> (app id, label). Electron maps ids to fixed OS commands.
    "calculator": ("calculator", "Calculator"),
    "calc": ("calculator", "Calculator"),
    "notepad": ("notepad", "Notepad"),
    "text editor": ("notepad", "Notepad"),
    "file explorer": ("explorer", "File Explorer"),
    "explorer": ("explorer", "File Explorer"),
    "files": ("explorer", "File Explorer"),
    "settings app": ("settings", "Settings"),
    "system settings": ("settings", "Settings"),
    "paint": ("paint", "Paint"),
    "task manager": ("taskmgr", "Task Manager"),
    "browser": ("browser", "Browser"),
    "chrome": ("browser", "Browser"),
    "google chrome": ("browser", "Browser"),
    "web browser": ("browser", "Browser"),
    "vs code": ("vscode", "VS Code"),
    "vscode": ("vscode", "VS Code"),
    "visual studio code": ("vscode", "VS Code"),
    "code editor": ("vscode", "VS Code"),
    "my development environment": ("vscode", "VS Code"),
    "development environment": ("vscode", "VS Code"),
}
# Things people ask JARVIS that it cannot do yet: answer honestly instead of letting a model pretend.
GAPS = [
    (
        re.compile(r"\b(?:summari[sz]e|read|check|open|show|clean)\b.*\b(?:e-?mails?|inbox|gmail|mailbox)\b"),
        "I can't read your email: no mailbox (Gmail or IMAP) is connected to Autopilot yet. "
        "I can write one for you, though: say “draft an email to …”.",
    ),
    (
        re.compile(
            r"\b(?:organi[sz]e|clean ?up|tidy|sort|delete|move|rename)\b.*\b(?:downloads?|files|folders?|desktop|documents)\b"
        ),
        "I only change files in one way: tidying your Downloads or Desktop folder into sub-folders, after you confirm, with undo. "
        "I never delete, rename or move other files. I can also list or search Downloads, Documents and Desktop.",
    ),
    (
        re.compile(
            r"\b(?:move|click|control|use)\b.*\b(?:mouse|cursor|keyboard)\b"
            r"|\b(?:brightness|shut ?down|restart) (?:my |the )?(?:pc|computer|laptop|screen)\b"
        ),
        "From here I can't do that. On the JARVIS page, open on the PC itself, I move the mouse, type, and shut down, "
        "restart, sleep or lock the PC after your yes. I can't change the brightness.",
    ),
]
JOKES = [
    "I would tell you a UDP joke, but you might not get it.",
    "There are 10 kinds of people: those who understand binary and those who don't.",
    "Why do programmers prefer dark mode? Because light attracts bugs.",
    "A SQL query walks into a bar, walks up to two tables and asks: may I join you?",
    "I changed my password to 'incorrect', so whenever I forget it the computer says: your password is incorrect.",
    "Why did the developer go broke? Because he used up all his cache.",
    "Debugging: being the detective in a crime movie where you are also the murderer.",
]
_OPS = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.Pow: operator.pow,
    ast.Mod: operator.mod,
    ast.FloorDiv: operator.floordiv,
    ast.USub: operator.neg,
    ast.UAdd: operator.pos,
}


def _r(intent, category, reply, actions=None, sources=None):
    return {"intent": intent, "category": category, "reply": reply, "actions": actions or [], "sources": sources or []}


def safe_eval(expr: str) -> float:
    """Arithmetic only: numbers and + - * / // % ** with parentheses. No names, calls or attributes."""
    node = ast.parse(expr, mode="eval").body

    def ev(n):
        if isinstance(n, ast.Constant) and isinstance(n.value, (int, float)):
            return n.value
        if isinstance(n, ast.BinOp) and type(n.op) in _OPS:
            if isinstance(n.op, ast.Pow) and abs(ev(n.right)) > 100:
                raise ValueError("exponent too large")
            return _OPS[type(n.op)](ev(n.left), ev(n.right))
        if isinstance(n, ast.UnaryOp) and type(n.op) in _OPS:
            return _OPS[type(n.op)](ev(n.operand))
        raise ValueError("not arithmetic")

    return ev(node)


def _local_now(tz_min: int) -> datetime:
    return datetime.now(UTC) + timedelta(minutes=tz_min)


async def wikipedia(topic: str) -> dict:
    async with httpx.AsyncClient(timeout=10, headers=UA) as c:
        s = await c.get(
            "https://en.wikipedia.org/w/api.php", params={"action": "opensearch", "search": topic, "limit": 1, "format": "json"}
        )
        hits = s.json()[1] if s.status_code == 200 else []
        if not hits:
            return _r("wikipedia", "knowledge", f"I couldn't find a Wikipedia article for “{topic}”.")
        r = await c.get(f"https://en.wikipedia.org/api/rest_v1/page/summary/{quote(hits[0].replace(' ', '_'))}")
        d = r.json() if r.status_code == 200 else {}
    url = (d.get("content_urls") or {}).get("desktop", {}).get("page", f"https://en.wikipedia.org/wiki/{quote(hits[0])}")
    text = d.get("extract") or "No summary available."
    return _r(
        "wikipedia",
        "knowledge",
        f"According to Wikipedia: {text}",
        [{"type": "link", "url": url, "label": hits[0]}],
        [{"title": f"Wikipedia: {hits[0]}", "url": url}],
    )


async def news(topic: str = "", region: str = "IN") -> dict:
    url = (
        f"https://news.google.com/rss/search?q={quote_plus(topic)}&hl=en-{region}&gl={region}&ceid={region}:en"
        if topic
        else f"https://news.google.com/rss?hl=en-{region}&gl={region}&ceid={region}:en"
    )
    async with httpx.AsyncClient(timeout=10, headers=UA, follow_redirects=True) as c:
        r = await c.get(url)
    items = []
    try:
        for it in ET.fromstring(r.content).iter("item"):
            items.append(
                {
                    "title": (it.findtext("title") or "").strip(),
                    "url": it.findtext("link") or "",
                    "source": it.findtext("source") or "",
                    "date": it.findtext("pubDate") or "",
                }
            )
            if len(items) >= 5:
                break
    except ET.ParseError:
        pass
    if not items:
        return _r("news", "news", "I couldn't load the headlines right now.")
    spoken = "; ".join(i["title"].rsplit(" - ", 1)[0] for i in items[:3])
    return _r(
        "news",
        "news",
        f"Top headlines{f' on {topic}' if topic else ''}: {spoken}.",
        sources=[{"title": i["title"], "url": i["url"]} for i in items],
    )


async def first_video(q: str) -> str:
    """The id of the first YouTube result, or "" when it can't be told (then the results page opens instead)."""
    try:
        async with httpx.AsyncClient(timeout=4, headers={**UA, "Accept-Language": "en"}) as c:
            page = await c.get("https://www.youtube.com/results", params={"search_query": q})
    except httpx.HTTPError:
        return ""
    m = re.search(r'"videoRenderer":\{"videoId":"([\w-]{11})"', page.text) if page.status_code == 200 else None
    return m.group(1) if m else ""


async def define(word: str) -> dict:
    async with httpx.AsyncClient(timeout=10, headers=UA) as c:
        r = await c.get(f"https://api.dictionaryapi.dev/api/v2/entries/en/{quote(word)}")
    if r.status_code != 200:
        return _r("define", "language", f"I couldn't find a definition for “{word}”.")
    e = r.json()[0]
    meanings = [f"({m['partOfSpeech']}) {m['definitions'][0]['definition']}" for m in e.get("meanings", [])[:2]]
    return _r(
        "define",
        "language",
        f"{e.get('word', word)}: " + " ".join(meanings),
        sources=[{"title": "Free Dictionary API", "url": f"https://api.dictionaryapi.dev/api/v2/entries/en/{word}"}],
    )


def system_status() -> dict:
    cpu = psutil.cpu_percent(interval=0.3)
    mem = psutil.virtual_memory().percent
    parts = [f"CPU at {cpu:.0f} percent", f"memory at {mem:.0f} percent"]
    try:
        disk = psutil.disk_usage("/").percent
        parts.append(f"disk {disk:.0f} percent full")
    except OSError:
        pass
    bat = psutil.sensors_battery() if hasattr(psutil, "sensors_battery") else None
    if bat:
        parts.append(f"battery {bat.percent:.0f} percent{' and charging' if bat.power_plugged else ''}")
    return _r("system", "system", "System status: " + ", ".join(parts) + ".")


def _duration(text: str) -> int | None:
    m = re.search(r"(\d+)\s*(second|sec|minute|min|hour|hr)s?", text)
    if not m:
        return None
    n, unit = int(m.group(1)), m.group(2)
    return n * (1 if unit.startswith("sec") else 60 if unit.startswith("min") else 3600)


async def github_search(query: str) -> dict:
    """Top GitHub repositories for a query (public search API, no token). Idea from JARVIS-MARK5's GitHub extension."""
    url = f"https://github.com/search?q={quote_plus(query)}&type=repositories"
    try:
        async with httpx.AsyncClient(timeout=10, headers={**UA, "Accept": "application/vnd.github+json"}) as c:
            r = await c.get(
                "https://api.github.com/search/repositories",
                params={"q": query, "sort": "stars", "order": "desc", "per_page": 5},
            )
        items = r.json().get("items", []) if r.status_code == 200 else None
    except (httpx.HTTPError, ValueError):
        items = None
    link = [{"type": "link", "url": url, "label": "Open on GitHub"}]
    if items is None:
        return _r("github", "web", f"GitHub search is unavailable right now (rate limit or network). Opening the search for {query}.",
                  [{"type": "open_url", "url": url}])
    if not items:
        return _r("github", "web", f"I found no GitHub repositories for “{query}”.", link)

    def stars(n: int) -> str:
        return f"{n / 1000:.1f}k" if n >= 1000 else str(n)

    top = "; ".join(f"{x['full_name']} ({stars(x['stargazers_count'])} stars)" for x in items[:3])
    return _r(
        "github",
        "web",
        f"Top GitHub repositories for {query}: {top}.",
        link,
        [
            {"title": f"{x['full_name']} · ★ {stars(x['stargazers_count'])}", "url": x["html_url"],
             "snippet": (x.get("description") or "")[:200]}
            for x in items
        ],
    )


_LANG_WORDS = {"hindi": "hi", "english": "en", "hinglish": "hinglish"}


def _creator_command(low: str) -> dict | None:
    """Creator Studio voice commands. Starting a package only researches and writes; publishing always waits for
    the creator's approval in the Approval Center."""
    if re.search(r"\bemergency stop\b|\bstop (?:all |every )?(?:the )?(?:automations?|ongoing operations?|"
                 r"operations|running tasks|content tasks)\b|\bstop everything\b", low):
        return _r("emergency_stop", "app", "Emergency stop. Publishing is stopped, the daily autopilot is off, and "
                  "every package being prepared will pause after its current step. Nothing is deleted; resume "
                  "them from Creator Studio.", [{"type": "emergency_stop"}])
    if re.search(r"\b(?:stop|pause|halt|freeze|block)(?: all)?(?: (?:social|my|the))? "
                 r"(?:publishing|uploads|uploading|posting)\b", low):
        return _r("publishing_stop", "app", "Stopping all publishing. Nothing will be sent to any platform until you "
                  "resume it in Creator Studio, Publishing.", [{"type": "publishing_stop"}])
    if re.search(r"\b(?:resume|restart|unpause|start)(?: all)?(?: (?:social|my|the))? (?:publishing|uploads|posting)\b",
                 low):
        return _r("navigate", "app", "Resuming publishing needs your click: I've opened Creator Studio, Publishing.",
                  [{"type": "navigate", "view": "creator", "tab": "publishing"}])
    if re.search(r"\b(?:set ?up|configure|onboard)(?: my)? (?:youtube )?(?:channel|content agency|creator studio|"
                 r"content agent|ai content agent)\b", low):
        return _r("navigate", "app", "Let's set up your content agency. I'll ask one question at a time.",
                  [{"type": "navigate", "view": "creator", "tab": "setup"}])
    if re.search(r"\b(?:show|open)(?: me)?(?: the)? (?:final preview|next upload)\b|"
                 r"\bprepare and verify my next upload\b", low):
        return _r("navigate", "app", "Opening the Approval Center: every package there shows its final preview "
                  "and quality report.", [{"type": "navigate", "view": "creator", "tab": "approvals"}])
    if re.search(r"\b(?:show|open)(?: me)?(?: my)? (?:content )?approval(?:s| queue| center)\b", low):
        return _r("navigate", "app", "Opening your approval queue.",
                  [{"type": "navigate", "view": "creator", "tab": "approvals"}])
    if re.search(r"\b(?:prepare|plan|make|create)(?: me)?(?: my)? (?:next week'?s|weekly) content calendar\b", low):
        return _r("navigate", "app", "Opening the content calendar. Approved packages appear there as drafts you "
                  "can schedule.", [{"type": "navigate", "view": "social-calendar"}])
    if re.search(r"\banaly[sz]e my (?:latest |recent )?(?:videos|posts|reels|content)\b", low):
        return _r("navigate", "app", "Opening Social analytics. It shows only numbers the platforms reported for "
                  "your connected accounts.", [{"type": "navigate", "view": "social-analytics"}])
    m = re.search(r"\b(?:prepare|make|create|write|build)(?: me)?(?: a| an)?(?: complete| full)? "
                  r"(youtube (?:tutorial|video|short)|instagram reel|reel|short|tutorial|video)"
                  r"(?: (?:on|about|for) (.+?))?(?: in (hindi|english|hinglish))?$", low)
    if not m:
        return None
    kind, topic, lang = m.group(1), (m.group(2) or "").strip(" .,"), _LANG_WORDS.get(m.group(3) or "", "")
    if not topic:
        return _r("navigate", "app", f"Which topic should the {kind} be about? Pick one from today's "
                  "opportunities or say: prepare a YouTube tutorial on <topic>.",
                  [{"type": "navigate", "view": "creator", "tab": "opps"}])
    full = "reel" in kind or "short" in kind or "complete" in low or "full" in low
    say = {"hi": " in Hindi", "hinglish": " in Hinglish", "en": " in English"}.get(lang, "")
    return _r("creator_start", "app", f"Preparing a {kind} on {topic}{say}: research, script, QA"
              + (", voiceover, thumbnail and videos" if full else "") + ". It will wait for your approval; "
              "nothing is published.", [{"type": "creator_start", "topic": topic[:200], "language": lang,
                                         "full": full}])


async def quick(text: str, *, tz_min: int = 330, location: str = "", news_topic: str = "", ctx=None) -> dict | None:
    """Return an instant answer, or None when the request needs the language model."""
    from .orders import plain  # local import: orders reads the names above

    for said in (plain(text), text):  # "could you please open the YouTube" is "open youtube"
        if said or said == text:
            if q := await _quick(said, tz_min=tz_min, location=location, news_topic=news_topic, ctx=ctx):
                return q
    return None


async def _quick(text: str, *, tz_min: int, location: str, news_topic: str, ctx) -> dict | None:
    t = text.strip()
    low = re.sub(r"[?!.]+$", "", t.lower()).strip()
    if not low:
        return _r("wake", "chat", "Yes? I'm listening.")
    now = _local_now(tz_min)
    if re.fullmatch(r"(?:what(?:'s| is)? )?(?:the )?(?:current )?time(?: is it| now| please)*|time kya (?:hai|hua)|samay kya hai", low):
        return _r("time", "time", f"It's {now:%I:%M %p}.")
    if re.fullmatch(r"(what('?s| is) )?(the |today'?s )?date( today)?|what day is (it|today)|aaj kya date hai", low):
        return _r("date", "time", f"Today is {now:%A, %d %B %Y}.")
    if m := re.fullmatch(r"(?:open|launch|start) (?:the )?(.+?)(?: app(?:lication)?)?", low):
        target = m.group(1).strip()
        if target in APPS:
            app_id, label = APPS[target]
            return _r("launch_app", "system", f"Opening {label}.", [{"type": "launch_app", "app": app_id, "label": label}])
        if target in PAGES:
            return _r("navigate", "app", f"Opening {target}.", [{"type": "navigate", "view": PAGES[target]}])
        if target in SITES:
            return _r("open_url", "web", f"Opening {target}.", [{"type": "open_url", "url": SITES[target]}])
        if re.fullmatch(r"[a-z0-9-]+(\.[a-z0-9-]+)+(/\S*)?", target):
            return _r("open_url", "web", f"Opening {target}.", [{"type": "open_url", "url": f"https://{target}"}])
    if creator := _creator_command(low):
        return creator
    if re.search(r"\b(?:content|video|youtube|reel|shorts?) (?:opportunit(?:y|ies)|topics?|ideas?)\b|"
                 r"\btrending (?:ai |tech |technology )?topics\b|"
                 r"\btrending (?:topics?|videos?) (?:for|on|in) (?:my )?(?:youtube|channel|niche)\b|"
                 r"\bwhat should i (?:post|make|upload)\b", low):
        return _r("navigate", "app", "Opening Creator Studio. I score topics from YouTube search suggestions and "
                  "Wikipedia interest; press Find opportunities to run a fresh scan.",
                  [{"type": "navigate", "view": "creator"}])
    if m := re.fullmatch(
        r"(?:jarvis,? )?(?:please )?(?:make|create|generate|build|prepare|design|write)(?: me)? (?:a |an |the )?"
        r"(?:ppt|powerpoint|power point|presentation|slides?|slide ?deck|deck)(?: presentation)?"
        r"(?: (?:on|about|for|of|regarding|covering) (.+))?",
        low,
    ):
        topic = (m.group(1) or "").strip()
        if not topic:
            return _r("presentation", "productivity", "On what topic? Say “make a presentation about solar energy”.")
        return _r(
            "presentation",
            "productivity",
            f"Building a presentation on {topic}. It will download in a moment.",
            [{"type": "presentation", "topic": topic[:200]}],
        )
    if m := re.fullmatch(
        r"(?:find|show|list|what(?:'s| is| are)|which are)?(?: me)? ?(?:the |my |all )*(largest|biggest|duplicate|double) "
        r"(?:files?|photos?|pictures?|images?|documents?)?(?: (?:in|on|from) (?:my |the )?"
        r"(downloads?|documents|desktop|pictures|photos)(?: folder)?)?",
        low,
    ):
        kind = "largest" if m.group(1) in ("largest", "biggest") else "duplicates"
        said = m.group(2) or ("pictures" if re.search(r"photo|picture|image", low) else "downloads")
        folder = {"download": "downloads", "photos": "pictures"}.get(said, said)
        what = "the largest files" if kind == "largest" else "identical files"
        return _r(f"{kind}_files", "system", f"Looking for {what} in your {folder}.",
                  [{"type": f"{kind}_files", "folder": folder}])
    # computer control (phase 5): the browser/desktop app runs these against /api/jarvis/computer/* (opt-in, local)
    if re.fullmatch(
        r"(?:please )?(?:organi[sz]e|clean ?up|tidy(?: up)?|sort(?: out)?|arrange) (?:my |the )?(?:downloads?|desktop)(?: folder)?", low
    ):
        folder = "desktop" if "desktop" in low else "downloads"
        return _r(
            "organize",
            "system",
            f"Let me look at your {folder.title()} folder. I'll show you the plan before I move anything.",
            [{"type": "organize", "folder": folder}],
        )
    if m := re.fullmatch(
        r"(?:show|list|open|what(?:'s| is) in)(?: me)? (?:my |the )?(downloads|documents|desktop)(?: folder| files)?"
        r"|(?:show|list)(?: me)? (?:the )?files (?:in|on) (?:my |the )?(downloads|documents|desktop)(?: folder)?",
        low,
    ):
        folder = m.group(1) or m.group(2)
        return _r("list_files", "system", f"Here's what's in your {folder}.", [{"type": "list_files", "folder": folder}])
    if m := re.fullmatch(
        r"(?:find|search for|search|look for|locate) (?:the |my |a )?(?:files? )?(?:named |called )?(.+?) "
        r"(?:in|on|from) (?:my |the )?(?:files|computer|pc|laptop|downloads|documents|desktop)(?: folder)?"
        r"|(?:find|search) (?:my |the )?files? (?:named |called |for |about )?(.+)",
        low,
    ):
        q = (m.group(1) or m.group(2)).strip().strip("\"'“”")
        return _r("search_files", "system", f"Searching your files for “{q}”.", [{"type": "search_files", "q": q[:100]}])
    if m := re.fullmatch(
        r"(?:search|find|look up|show(?: me)?)(?: on)? (?:github|git hub)(?: repos?| repositories| projects)? (?:for |about |on )?(.+)"
        r"|(?:search|find|look up|show(?: me)?) (.+?) (?:repos?|repositories|projects )?(?:on|in) (?:github|git hub)"
        r"|(?:github|git hub) (?:repos?|repositories|projects|search)(?: for| about| on)? (.+)",
        low,
    ):
        return await github_search(next(g for g in m.groups() if g).strip())
    if m := re.fullmatch(r"play (.+?)(?: on youtube)?", low):
        q = "music mix" if m.group(1) in ("music", "some music", "a song", "songs", "gaana") else m.group(1)
        video = await first_video(q)
        if video:
            return _r("youtube", "media", f"Playing {q} on YouTube.",
                      [{"type": "open_url", "url": f"https://www.youtube.com/watch?v={video}"}])
        return _r("youtube", "media", f"Here is {q} on YouTube. Pick the one you want.",
                  [{"type": "open_url", "url": f"https://www.youtube.com/results?search_query={quote_plus(q)}"}])
    if m := re.fullmatch(r"(?:google|search google for|search the web for|search for|look up) (.+)", low):
        q = m.group(1)
        from ..tools.web import search_web

        try:
            res = await search_web(q, 5)
        except Exception:  # noqa: BLE001
            res = []
        reply = (f"Top results for {q}: " + "; ".join(r["title"] for r in res[:3]) + ".") if res else f"Searching for {q}."
        return _r(
            "search",
            "web",
            reply,
            [{"type": "link", "url": f"https://www.google.com/search?q={quote_plus(q)}", "label": "Open in Google"}],
            [{"title": r["title"], "url": r["url"]} for r in res],
        )
    if m := re.fullmatch(r"(?:wikipedia|wiki|who (?:is|was)|tell me about) (.+)", low):
        return await wikipedia(m.group(1))
    if m := re.fullmatch(r"(?:what(?:'s| is) the )?(?:weather|mausam|temperature)(?: (?:in|at|for) (.+?))?(?: today| now)?", low):
        place = m.group(1) or location
        if not place:
            return _r("weather", "weather", "Which city? Tell me “weather in Delhi”, or set your location in JARVIS settings.")
        from ..tools.weather import get_weather

        try:
            return _r("weather", "weather", await get_weather(ctx, place))
        except Exception as exc:  # noqa: BLE001
            return _r("weather", "weather", f"I couldn't get the weather for {place}: {exc}")
    if m := re.fullmatch(r"(?:(?:latest|today'?s|top) )?(?:news|headlines)(?: (?:about|on|for) (.+))?", low):
        return await news(m.group(1) or news_topic)
    if m := re.fullmatch(r"(?:define|meaning of|what does (.+) mean)\s*(.*)", low):
        word = (m.group(1) or m.group(2)).strip().split()[0] if (m.group(1) or m.group(2)).strip() else ""
        if word:
            return await define(word)
    expr = re.sub(r"^(calculate|compute|what is|what's|kitna hai)\s+", "", low).replace("x", "*").replace("^", "**")
    if re.fullmatch(r"[\d\s.+\-*/%()]+", expr) and re.search(r"\d\s*[-+*/%]", expr):
        try:
            v = safe_eval(expr)
            v = int(v) if float(v).is_integer() else round(v, 6)
            return _r("calculate", "math", f"{expr.replace('**', '^')} = {v}")
        except (ValueError, ZeroDivisionError, SyntaxError, OverflowError):
            return _r("calculate", "math", "That calculation isn't valid.")
    if re.search(r"\b(joke|make me laugh|funny)\b", low):
        return _r("joke", "fun", random.choice(JOKES))
    if re.search(r"\b(system status|cpu|ram usage|memory usage|battery|how is (my|the) (system|computer|pc))\b", low):
        return system_status()
    if low.startswith(("set a timer", "set timer", "timer for", "start a timer")):
        secs = _duration(low)
        if not secs:
            return _r("timer", "time", "For how long? Say “set a timer for 5 minutes”.")
        return _r(
            "timer",
            "time",
            f"Timer set for {secs // 60} min {secs % 60} s." if secs >= 60 else f"Timer set for {secs} seconds.",
            [{"type": "timer", "seconds": secs, "label": "Timer"}],
        )
    if m := re.fullmatch(r"remind me (?:to )?(.+?)(?: in (\d+ ?(?:seconds?|secs?|minutes?|mins?|hours?|hrs?)))?", low):
        return {
            "intent": "remind",
            "category": "productivity",
            "title": m.group(1),
            "seconds": _duration(m.group(2) or ""),
            "reply": "",
            "actions": [],
            "sources": [],
        }
    if re.search(r"\b(flip a coin|toss a coin|coin flip)\b", low):
        return _r("coin", "fun", f"It's {random.choice(['heads', 'tails'])}.")
    if re.search(r"\broll (a )?(die|dice)\b", low):
        return _r("dice", "fun", f"You rolled a {random.randint(1, 6)}.")
    for rx, msg in GAPS:
        if rx.search(low) and not low.startswith(("draft", "write", "compose", "how")):
            if rx is GAPS[0][0] and mailbox.configured():  # a mailbox is connected: ALTRON's inbox handles it
                reply = "Opening your inbox in ALTRON. I'll show what needs a reply and draft answers for you to approve."
                return _r("mail", "productivity", reply, [{"type": "navigate", "view": "altron", "tab": "mail"}])
            return _r("unsupported", "system", msg)
    if re.fullmatch(r"(who are you|what('?s| is) your name|introduce yourself)", low):
        return _r(
            "identity",
            "chat",
            "I'm JARVIS, your local-first assistant inside Autopilot. I prefer the model on "
            "your own machine and use the cloud only when I need to.",
        )
    if re.fullmatch(r"(thank you|thanks|shukriya|dhanyavad)( jarvis)?", low):
        return _r("thanks", "chat", "At your service.")
    return None
