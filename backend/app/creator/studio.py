"""Creator Studio service: find content opportunities, write content packages, voice them, hand them to drafts.

Pipeline: niche -> YouTube search suggestions -> candidate topics -> real signals -> 8-criterion score -> report.
Then, for a topic the user picks: web sources -> the language model writes the package from those sources ->
deterministic checks (YouTube / Instagram limits) -> optional neural voiceover with subtitles and a thumbnail ->
approval creates YouTube + Instagram drafts in Social. Nothing here uploads, posts or spends money.
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import quote_plus

from sqlalchemy.orm import Session

from ..config import settings
from ..models import CreatorPackage, CreatorProfile, CreatorReport, SocialMedia, dumps, iso, loads
from . import scoring, signals
from .signals import SignalError

log = logging.getLogger(__name__)

MAX_CANDIDATES = 10
TOP = 5
WPM = 150  # narration pace used for durations and chapter times
MAX_VOICE_CHARS = 9000  # ~10 minutes of narration
NUMBERS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"]


class CreatorError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


# ===================================================================== profile
def get_profile(db: Session, user_id: str, create: bool = False) -> CreatorProfile | None:
    p = db.get(CreatorProfile, user_id)
    if p is None and create:
        p = CreatorProfile(user_id=user_id)
        db.add(p)
        db.flush()
    return p


def profile_dict(p: CreatorProfile | None) -> dict:
    if p is None:
        return {"configured": False, "niche": "", "audience": "", "pillars": [], "channel_url": "", "language": "en",
                "region": "IN", "tone": "", "address_as": "Sir", "voice": "professional", "daily": True,
                "last_report_day": "", "instagram_niche": "", "brand_style": "", "setup_done": False,
                "brand_name": "", "platforms": [], "cadence": 3, "publish_mode": "approve_each"}
    return {"configured": bool(p.niche), "niche": p.niche, "audience": p.audience, "pillars": loads(p.pillars, []),
            "channel_url": p.channel_url, "language": p.language, "region": p.region, "tone": p.tone,
            "address_as": p.address_as, "voice": p.voice, "daily": p.daily, "last_report_day": p.last_report_day,
            "instagram_niche": p.instagram_niche, "brand_style": p.brand_style, "setup_done": p.setup_done,
            "brand_name": p.brand_name, "platforms": loads(p.platforms, []), "cadence": p.cadence,
            "publish_mode": p.publish_mode}


def update_profile(db: Session, user_id: str, data: dict) -> CreatorProfile:
    p = get_profile(db, user_id, create=True)
    for k in ("niche", "audience", "channel_url", "language", "region", "tone", "address_as", "voice", "daily",
              "instagram_niche", "brand_style"):
        if k in data and data[k] is not None:
            setattr(p, k, data[k].strip() if isinstance(data[k], str) else data[k])
    if data.get("pillars") is not None:
        p.pillars = dumps([s.strip() for s in data["pillars"] if s and s.strip()][:8])
    p.region = (p.region or "IN").upper()
    p.updated_at = datetime.now(UTC)
    db.commit()
    return p


def status() -> dict:
    from ..llm import get_provider

    provider = get_provider()
    voice_ok = True
    try:
        import edge_tts  # noqa: F401
    except ImportError:  # pragma: no cover - installed with requirements
        voice_ok = False
    from . import media  # media imports this module

    video_ok = media.ffmpeg_exe()
    return {
        "sources": [
            {"id": "youtube_suggest", "label": "YouTube search suggestions", "connected": True,
             "measures": "search interest, candidate topics"},
            {"id": "wikipedia", "label": "Wikipedia page views", "connected": True,
             "measures": "audience demand and 30-day growth of the subject"},
            {"id": "youtube_api", "label": "YouTube Data API", "connected": signals.youtube_enabled(),
             "measures": "competition and originality (recent uploads)",
             "setup": "" if signals.youtube_enabled() else "Set YOUTUBE_API_KEY in backend/.env"},
            {"id": "web", "label": "Web search", "connected": settings.search_provider.lower() != "none",
             "measures": "sources for scripts"},
        ],
        "llm": {"available": provider.available, "model": getattr(provider, "model", "")},
        "voice": voice_ok,
        "video_render": bool(video_ok),
        "video_detail": ("FFmpeg: 1080p video + 9:16 Short, voice, subtitles"
                         + (" burned in" if video_ok and media.burns_subtitles(video_ok) else "")
                         if video_ok else "FFmpeg not found: install imageio-ffmpeg"),
        "publishing": "drafts only — you approve, then review and publish from Social (with the rendered videos attached)",
    }


# ===================================================================== discovery
def _words_key(text: str) -> str:
    return " ".join(sorted(scoring.words(text)))


async def candidates(niche: str | list[str], *, lang: str = "en",
                     region: str = "IN") -> tuple[list[dict], list[str]]:
    """Topics people actually search for around the niche (and up to two more pillars), interleaved across a few
    seed phrasings. Each keeps its base topic, the seed it came from and its rank in YouTube's suggestion list
    (YouTube orders suggestions by popularity)."""
    year = datetime.now(UTC).year
    bases = [b for b in ([niche] if isinstance(niche, str) else niche) if b and b.strip()][:3]
    if len(bases) == 1:
        b = bases[0]
        pairs = [(b, b), (b, f"how to {b}"), (b, f"{b} for beginners"), (b, f"{b} vs"), (b, f"{b} {year}")]
    else:
        pairs = [(b, s) for b in bases for s in (b, f"how to {b}", f"{b} {year}")]
    seeds = [s for _, s in pairs]
    base_of = dict((s, b) for b, s in pairs)
    notes: list[str] = []
    lists: list[list[str]] = []
    for s in seeds:
        try:
            lists.append(await signals.suggestions(s, lang=lang, region=region))
        except SignalError as exc:
            notes.append(str(exc))
            lists.append([])
    out, seen = [], {_words_key(b) for b in bases} | {s.lower() for s in seeds}
    for i in range(max((len(x) for x in lists), default=0)):
        for seed, lst in zip(seeds, lists, strict=True):
            if i < len(lst):
                c = lst[i]
                key = _words_key(c)
                if c.lower() in seen or key in seen or len(c) > 80 or not key:
                    continue
                seen.update({c.lower(), key})
                out.append({"topic": c, "seed": seed, "rank": i + 1, "of": len(lst), "base": base_of[seed]})
    return out[:MAX_CANDIDATES + 2 * (len(bases) > 1)], notes


ACRONYMS = {"ai": "artificial intelligence", "ml": "machine learning", "llm": "large language model",
            "llms": "large language model", "nlp": "natural language processing", "seo": "search engine optimization",
            "ui": "user interface", "ux": "user experience", "os": "operating system", "dsa": "data structure algorithm",
            "iot": "internet things", "ar": "augmented reality", "vr": "virtual reality", "gpu": "graphics processing unit"}


def _match_words(text: str) -> set[str]:
    """Words for title matching: acronyms also count as their spelled-out words, and plurals as singulars."""
    ws = scoring.words(text)
    for w in list(ws):
        ws |= scoring.words(ACRONYMS.get(w, ""))
    return ws | {w[:-1] for w in ws if len(w) > 3 and w.endswith("s") and not w.endswith("ss")}


def _title_matches(title: str, topic: str) -> bool:
    """A Wikipedia hit counts only if most words of its title (outside brackets) are in the topic."""
    core = scoring.words(re.sub(r"\(.*?\)", "", title))
    return bool(core) and len(core & _match_words(topic)) * 2 >= len(core)


async def _wiki(term: str, lang: str) -> tuple[dict | None, dict | None]:
    art = await signals.wiki_article(term, lang=lang, match=lambda t: _title_matches(t, term))
    if not art or not _title_matches(art["title"], term):
        return None, None
    return art, signals.interest(await signals.pageviews(art["title"], lang=lang))


# words that only narrow the audience or format: a topic made of the niche plus these is the niche's subject
MODIFIERS = {"beginners", "beginner", "basics", "basic", "course", "full", "tutorial", "tutorials", "guide", "tips",
             "india", "indian", "hindi", "tamil", "telugu", "english", "urdu", "bangla", "marathi", "kannada",
             "malayalam", "free", "online", "easy", "complete", "new", "latest", "today", "explained", "learn",
             "learning", "pdf", "notes", "class", "lecture", "step", "kids", "students", "2024", "2025", "2026",
             "2027", "mobile", "language", "hours", "minutes", "minute", "hour", "day", "days", "series", "part"}
OTHER_LANGS = {"tamil", "telugu", "bangla", "bengali", "kannada", "malayalam", "marathi", "urdu", "gujarati",
               "punjabi", "odia", "assamese", "nepali", "sinhala", "arabic", "spanish", "french", "german",
               "portuguese", "indonesian", "russian", "japanese", "korean", "chinese", "turkish", "vietnamese"}
LANG_WORDS = {"en": {"english"}, "hi": {"hindi"}, "hinglish": {"hindi", "hinglish", "english"}}


def for_language(cands: list[dict], language: str, niche: str) -> tuple[list[dict], int]:
    """Drop suggestions made for a different language's audience ('… in tamil'), unless the niche asks for it."""
    wanted = LANG_WORDS.get(language, set()) | scoring.words(niche)
    keep = [c for c in cands if not (scoring.words(c["topic"]) & OTHER_LANGS) - wanted]
    return keep, len(cands) - len(keep)


WIKI_SEARCHES = 4  # Wikipedia searches per scan beyond the niche's own (Wikimedia rate-limits bursts)


def needs_own_article(topic: str, niche: str) -> bool:
    """True when the topic names something beyond the niche plus audience/format words (e.g. 'podcast', 'vscode')."""
    return bool(scoring.words(topic) - scoring.words(niche) - MODIFIERS)


async def topic_signals(topic: str, *, lang: str = "en", region: str = "IN", notes: list[str] | None = None,
                        niche: str = "", seed: dict | None = None, own_wiki: bool = True) -> dict:
    notes = notes if notes is not None else []
    sig: dict = {"seed": seed} if seed else {}
    wlang = (lang or "en")[:2]
    try:
        sugg = await signals.suggestions(topic, lang=lang, region=region)
        sig["depth"] = sum(1 for s in sugg if s.lower().startswith(topic.lower()) and s.lower() != topic.lower())
    except SignalError as exc:
        notes.append(str(exc))
    try:
        art, interest = await _wiki(topic, wlang) if own_wiki or not niche else (None, None)
        if art is None and niche and niche.lower() != topic.lower():
            art, interest = await _wiki(niche, wlang)
            if art:
                art = {**art, "niche_level": True}
        if art:
            sig["wiki"], sig["interest"] = art, interest
    except SignalError as exc:
        notes.append(str(exc))
        sig["wiki_error"] = str(exc)
    if signals.youtube_enabled():
        try:
            sig["yt"] = await signals.youtube_landscape(topic, region=region, lang=wlang)
        except SignalError as exc:
            notes.append(f"YouTube Data API: {exc}")
    return sig


def _opportunity(topic: str, sig: dict, profile: dict, past: list[str]) -> dict:
    s = scoring.score(topic, sig, profile, past)
    sources = [{"title": f"YouTube search: {topic}",
                "url": f"https://www.youtube.com/results?search_query={quote_plus(topic)}"}]
    if sig.get("wiki"):
        sources.append({"title": f"Wikipedia: {sig['wiki']['title']}", "url": sig["wiki"]["url"]})
    yt = sig.get("yt") or {}
    return {"topic": topic, **s, "sources": sources,
            "signals": {"suggestions": sig.get("depth"), "wiki_article": (sig.get("wiki") or {}).get("title"),
                        "views_per_day": (sig.get("interest") or {}).get("avg_daily"),
                        "growth": (sig.get("interest") or {}).get("growth"),
                        "recent_uploads": yt.get("recent_uploads"), "top_videos": (yt.get("top") or [])[:3]}}


def report_text(address: str, niche: str, opps: list[dict]) -> str:
    if not opps:
        return (f"{address}, I couldn't find content opportunities for {niche} right now: the public sources "
                "returned nothing. I'll try again on the next scan.")
    n = NUMBERS[len(opps)] if len(opps) < len(NUMBERS) else str(len(opps))
    lines = [f"{address}, I found {n} content opportunit{'y' if len(opps) == 1 else 'ies'} for {niche}."]
    for i, o in enumerate(opps, 1):
        facts = [c["note"] for c in o["criteria"].values() if c["basis"] == "measured"][:2]
        lines.append(f"{i}. {o['topic']} — score {o['score']}/100, {o['confidence_label']} confidence. "
                     + " ".join(facts) + f" Suggested: {o['format']}.")
    lines.append("Scores rank these ideas against each other from public signals; they are not a promise of views.")
    if not signals.youtube_enabled():
        lines.append("Competition was not measured: add a YouTube Data API key to include it.")
    return "\n".join(lines)


def _past_topics(db: Session, user_id: str) -> list[str]:
    return [t for (t,) in db.query(CreatorPackage.topic).filter(CreatorPackage.user_id == user_id)
            .order_by(CreatorPackage.created_at.desc()).limit(50)]


async def discover(db: Session, user_id: str, niche: str = "", origin: str = "manual") -> CreatorReport:
    prof = get_profile(db, user_id)
    pd = profile_dict(prof)
    typed = niche.strip()
    niche = (typed or pd["niche"]).strip()
    if not niche:
        raise CreatorError("Tell me your niche first (Creator settings), or type a topic to scan.")
    lang, region = ("hi" if pd["language"] == "hi" else "en"), pd["region"]  # Hinglish searches are Latin-script
    bases = [niche] if typed else [niche] + [p for p in pd["pillars"] if len(p) <= 60][:2]
    cands, notes = await candidates(bases, lang=lang, region=region)
    cands, dropped = for_language(cands, pd["language"], " ".join(bases))
    if dropped:
        notes.append(f"Skipped {dropped} suggestion(s) aimed at another language's audience (e.g. Tamil or Bangla "
                     "tutorials): your channel is in " + LANGUAGES[pd["language"]] + ".")
    if not cands:
        cands = [{"topic": niche, "base": niche}]
    sem = asyncio.Semaphore(4)
    budget = WIKI_SEARCHES
    for c in cands:  # spend the few Wikipedia searches on topics that name something beyond the niche
        c["own_wiki"] = budget > 0 and needs_own_article(c["topic"], c.get("base", niche))
        budget -= c["own_wiki"]

    async def one(c: dict) -> tuple[str, dict]:
        async with sem:
            seed = {k: c[k] for k in ("seed", "rank", "of")} if "seed" in c else None
            return c["topic"], await topic_signals(c["topic"], lang=lang, region=region, notes=notes,
                                                   niche=c.get("base", niche),
                                                   seed=seed, own_wiki=c.get("own_wiki", True))

    results = await asyncio.gather(*(one(c) for c in cands))
    profile = {**pd, "niche": pd["niche"] or niche}
    past = _past_topics(db, user_id)
    opps = sorted((_opportunity(c, s, profile, past) for c, s in results),
                  key=lambda o: (o["score"], o["confidence"]), reverse=True)[:TOP]
    r = CreatorReport(user_id=user_id, niche=niche, opportunities=dumps(opps), notes=dumps(sorted(set(notes))[:10]),
                      text=report_text(pd["address_as"] or "Sir", niche, opps), origin=origin,
                      signals=dumps({"youtube_suggest": True, "wikipedia": True,
                                     "youtube_api": signals.youtube_enabled(), "candidates": len(cands)}))
    db.add(r)
    db.commit()
    return r


def report_dict(r: CreatorReport) -> dict:
    return {"id": r.id, "niche": r.niche, "opportunities": loads(r.opportunities, []), "text": r.text,
            "notes": loads(r.notes, []), "signals": loads(r.signals, {}), "origin": r.origin,
            "created_at": iso(r.created_at)}


# ===================================================================== packages
PACKAGE_SCHEMA = """{
 "titles": [5 YouTube titles, each <= 70 characters, specific, no clickbait the video does not deliver],
 "hook": "first 10-15 seconds of narration",
 "sections": [{"heading": "chapter title (<= 40 chars)", "text": "narration for this part"}] (4-7 sections),
 "cta": "closing call to action, one or two sentences",
 "description": "YouTube description: 2-3 summary lines, then what viewers will learn; no links you were not given",
 "tags": [10-15 search tags],
 "hashtags": [3 hashtags without #],
 "thumbnail": {"headline": "2-5 words", "subline": "<= 8 words", "label": "1-2 words"},
 "short": {"title": "<= 60 chars", "script": "45-second vertical Short narration"},
 "reel": {"script": "30-second Instagram Reel narration", "caption": "Instagram caption", "hashtags": [5 hashtags]},
 "pinned_comment": "a question that invites comments",
 "publishing_notes": "when and how to publish, based only on the signals given"
}"""


def _json(text: str) -> dict:
    text = (text or "").strip()
    fence = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text, re.S)
    if fence:
        text = fence.group(1)
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        raise CreatorError("The model did not return a content package. Try again.", 502)
    try:
        return json.loads(text[start:end + 1])
    except ValueError as exc:
        raise CreatorError("The model returned a malformed package. Try again.", 502) from exc


def _strs(v, limit: int, size: int = 200) -> list[str]:
    return [str(x).strip()[:size] for x in (v or []) if str(x).strip()][:limit] if isinstance(v, list) else []


def clean_content(raw: dict) -> dict:
    """Keep only the expected fields, with the expected types and sizes."""
    th, sh, rl = raw.get("thumbnail") or {}, raw.get("short") or {}, raw.get("reel") or {}
    sections = [{"heading": str(s.get("heading", "")).strip()[:60], "text": str(s.get("text", "")).strip()}
                for s in raw.get("sections") or [] if isinstance(s, dict) and str(s.get("text", "")).strip()][:10]
    c = {"titles": _strs(raw.get("titles"), 6), "hook": str(raw.get("hook", "")).strip(), "sections": sections,
         "cta": str(raw.get("cta", "")).strip(), "description": str(raw.get("description", "")).strip(),
         "tags": _strs(raw.get("tags"), 20, 60), "hashtags": [h.lstrip("#") for h in _strs(raw.get("hashtags"), 10, 40)],
         "thumbnail": {"headline": str(th.get("headline", "")).strip()[:60], "subline": str(th.get("subline", "")).strip()[:80],
                       "label": str(th.get("label", "")).strip()[:24]},
         "short": {"title": str(sh.get("title", "")).strip()[:100], "script": str(sh.get("script", "")).strip()},
         "reel": {"script": str(rl.get("script", "")).strip(), "caption": str(rl.get("caption", "")).strip(),
                  "hashtags": [h.lstrip("#") for h in _strs(rl.get("hashtags"), 30, 40)]},
         "pinned_comment": str(raw.get("pinned_comment", "")).strip()[:500],
         "publishing_notes": str(raw.get("publishing_notes", "")).strip()[:1000]}
    c["title"] = str(raw.get("title") or (c["titles"][0] if c["titles"] else "")).strip()[:200]
    return derive(c)


def _secs(text: str) -> int:
    return round(len(text.split()) / WPM * 60)


def _ts(s: int) -> str:
    return f"{s // 3600}:{s % 3600 // 60:02d}:{s % 60:02d}" if s >= 3600 else f"{s // 60}:{s % 60:02d}"


def derive(c: dict) -> dict:
    """Narration text, length and chapter times, computed from the script (not asked from the model)."""
    parts = [("Intro", c.get("hook", ""))] + [(s["heading"] or f"Part {i}", s["text"])
                                               for i, s in enumerate(c.get("sections", []), 1)]
    if c.get("cta"):
        parts.append(("Wrap-up", c["cta"]))
    chapters, t = [], 0
    for head, text in parts:
        if text.strip():
            chapters.append({"time": _ts(t), "seconds": t, "title": head})
            t += _secs(text)
    narration = "\n\n".join(text.strip() for _, text in parts if text.strip())
    return {**c, "narration": narration, "word_count": len(narration.split()), "est_seconds": t,
            "chapters": chapters}


def check(c: dict) -> dict:
    """YouTube / Instagram limits and reminders. Errors block approval; warnings do not."""
    errors, warnings = [], []
    title = c.get("title", "")
    if not title:
        errors.append("Pick a title.")
    elif len(title) > 100:
        errors.append(f"YouTube titles are limited to 100 characters (this one has {len(title)}).")
    elif len(title) > 70:
        warnings.append("Titles over ~70 characters are cut off in search results.")
    desc = c.get("description", "")
    if len(desc.encode()) > 5000:
        errors.append("The YouTube description is over 5,000 bytes.")
    if "<" in desc or ">" in desc:
        errors.append("YouTube descriptions cannot contain < or >.")
    tag_len = sum(len(t) + (2 if " " in t else 0) for t in c.get("tags", [])) + max(0, len(c.get("tags", [])) - 1)
    if tag_len > 500:
        errors.append(f"YouTube tags are limited to 500 characters in total (these use {tag_len}).")
    if len(c.get("hashtags", [])) > 15:
        errors.append("YouTube ignores every hashtag on a video with more than 15.")
    ch = c.get("chapters", [])
    if len(ch) < 3:
        warnings.append("YouTube shows chapters only with at least 3 of them.")
    elif any(b["seconds"] - a["seconds"] < 10 for a, b in zip(ch, ch[1:], strict=False)):
        warnings.append("Every YouTube chapter must be at least 10 seconds long: lengthen the short parts.")
    if c.get("est_seconds", 0) < 60:
        warnings.append("The script runs under a minute: that is a Short, not a long video.")
    reel = c.get("reel", {})
    if len(reel.get("caption", "")) > 2200:
        errors.append("Instagram captions are limited to 2,200 characters.")
    if len(reel.get("hashtags", [])) > 30:
        errors.append("Instagram allows at most 30 hashtags.")
    if not c.get("sources_count"):
        warnings.append("No web sources were found: verify every fact yourself before publishing.")
    warnings.append("Check facts, numbers and claims against the sources before you publish.")
    return {"ok": not errors, "errors": errors, "warnings": warnings}


async def _sources(topic: str) -> tuple[list[dict], list[str]]:
    from ..tools.base import ToolError
    from ..tools.web import search_web

    if settings.search_provider.lower() == "none":
        return [], ["Web search is off (SEARCH_PROVIDER=none): the script has no sources."]
    try:
        res = await search_web(f"{topic}", 6)
    except ToolError as exc:
        return [], [f"Web search failed: {exc}"]
    return [{"title": r.get("title", "")[:200], "url": r["url"], "snippet": (r.get("snippet") or "")[:300]}
            for r in res if r.get("url")], []


LANGUAGES = {"en": "English", "hi": "Hindi", "hinglish": "Hinglish"}
LANG_RULES = {
    "en": "Write everything in clear, simple English.",
    "hi": "Write the titles, narration, description, Short and Reel in Hindi using Devanagari script. Keep technical "
          "names (Python, AI, API, ChatGPT, GPU) in English letters. Tags may mix Hindi and English.",
    "hinglish": "Write in natural Hinglish: Hindi sentences in Latin letters mixed with English technical words, the "
                "way Indian tech creators speak (for example 'Aaj hum dekhenge ki Python kaise kaam karta hai'). "
                "Never use Devanagari.",
}


def build_prompt(pd: dict, topic: str, opp: dict, sources: list[dict], language: str = "en",
                 instructions: str = "", feedback: list[str] | None = None) -> str:
    """The brief the script agent writes from: profile, measured signals, sources, language and corrections."""
    facts = [f"- {c['note']}" for c in (opp.get("criteria") or {}).values() if c.get("basis") == "measured"]
    return (
        "You are a YouTube and Instagram scriptwriter and strategist for an educational technology channel. Write a "
        "complete, ORIGINAL content package for ONE video.\n"
        "Rules: use only facts supported by the SOURCES below or common, uncontroversial knowledge; never invent "
        "statistics, quotes, studies, prices, dates or personal stories; if a point needs a number you do not have, "
        "say so in plain words. Never copy sentences from the sources or from other creators: explain in your own "
        "words. Include a practical demonstration or example where it helps. Write narration that sounds natural "
        "spoken aloud. No links in the description.\n"
        f"LANGUAGE: {LANG_RULES.get(language, LANG_RULES['en'])}\n\n"
        f"TOPIC: {topic}\nYOUTUBE NICHE: {pd.get('niche') or '(not set)'}\n"
        f"INSTAGRAM NICHE: {pd.get('instagram_niche') or pd.get('niche') or '(not set)'}\n"
        f"AUDIENCE: {pd.get('audience') or '(not set)'}\nBRAND STYLE: {pd.get('brand_style') or '(not set)'}\n"
        f"TONE: {pd.get('tone') or 'clear, friendly, expert'}\n"
        f"SUGGESTED FORMAT: {opp.get('format', 'Long video (8-12 min)')}\n"
        + (f"CREATOR'S INSTRUCTIONS: {instructions}\n" if instructions else "")
        + ("FIX THESE PROBLEMS FROM THE LAST DRAFT:\n" + "\n".join(f"- {f}" for f in feedback) + "\n"
           if feedback else "")
        + "MEASURED SIGNALS:\n" + ("\n".join(facts) or "- none") + "\n\nSOURCES:\n"
        + ("\n".join(f"[{i}] {s['title']} | {s['url']} | {s.get('snippet', '')}" for i, s in enumerate(sources, 1))
           or "(none)")
        + f"\n\nReturn JSON only, exactly this shape:\n{PACKAGE_SCHEMA}")


def autofix(c: dict) -> tuple[dict, list[str]]:
    """Deterministic edits that bring a draft inside platform limits. Returns the content and what was changed."""
    fixes = []
    title = c.get("title", "")
    if len(title) > 100:
        c["title"] = title[:100].rsplit(" ", 1)[0]
        fixes.append("shortened the title to 100 characters")
    if "<" in c.get("description", "") or ">" in c.get("description", ""):
        c["description"] = c["description"].replace("<", "(").replace(">", ")")
        fixes.append("replaced < and > in the description (YouTube rejects them)")
    tags = list(c.get("tags", []))
    while tags and sum(len(t) + (2 if " " in t else 0) for t in tags) + len(tags) - 1 > 500:
        tags.pop()
    if len(tags) != len(c.get("tags", [])):
        fixes.append(f"dropped {len(c['tags']) - len(tags)} tags to stay under 500 characters")
        c["tags"] = tags
    if len(c.get("hashtags", [])) > 15:
        c["hashtags"] = c["hashtags"][:3]
        fixes.append("cut hashtags to 3 (YouTube ignores all of them above 15)")
    reel = c.get("reel") or {}
    if len(reel.get("hashtags", [])) > 30:
        reel["hashtags"] = reel["hashtags"][:30]
        fixes.append("cut Instagram hashtags to 30")
    if len(reel.get("caption", "")) > 2200:
        reel["caption"] = reel["caption"][:2200].rsplit(" ", 1)[0]
        fixes.append("shortened the Instagram caption to 2,200 characters")
    return c, fixes


EDITABLE_STAGES = {"waiting_for_approval", "needs_revision", "rejected", "failed", "cancelled", "paused"}
EDITABLE = {"title", "hook", "sections", "cta", "description", "tags", "hashtags", "thumbnail", "short", "reel",
            "pinned_comment"}


def update_package(db: Session, pkg: CreatorPackage, edits: dict) -> CreatorPackage:
    """Apply the creator's edits as a new version. Approved content must be withdrawn first (pipeline.withdraw)."""
    from . import media, quality

    if pkg.stage == "approved":
        raise CreatorError("This package is approved. Editing it withdraws the approval: confirm that first.", 409)
    if pkg.stage not in EDITABLE_STAGES:
        raise CreatorError("The package is still being prepared: wait for it, pause it, or cancel it first.", 409)
    c = loads(pkg.content, {})
    raw = {**c, **{k: v for k, v in edits.items() if k in EDITABLE and v is not None}}
    keep = {k: c.get(k) for k in ("sources_count", "notes")}
    new = {**clean_content(raw), **keep}
    if "title" in edits and edits["title"] is not None:
        new["title"] = str(edits["title"]).strip()[:200]
    if new == c:
        return pkg
    script_changed = new["narration"] != c.get("narration")
    short_changed = (new.get("short") or {}).get("script") != (c.get("short") or {}).get("script")
    pkg.content = dumps(new)
    pkg.checks = dumps(check(new))
    pkg.version = (pkg.version or 1) + 1
    if script_changed:  # the old voiceover and long video no longer match the script
        if pkg.voice_file:
            _voice_path(pkg).unlink(missing_ok=True)
        pkg.voice_file, pkg.subtitles, pkg.voice_seconds = "", "", None
        media.drop_videos(pkg, ("long",))
    if short_changed:
        if pkg.short_voice_file:
            (creator_dir(pkg.user_id) / pkg.short_voice_file).unlink(missing_ok=True)
        pkg.short_voice_file, pkg.short_subtitles = "", ""
        media.drop_videos(pkg, ("short",))
    report = quality.quick(db, pkg, loads(pkg.quality, {}))
    pkg.quality = dumps(report)
    pkg.stage = "needs_revision" if report["status"] == "fail" else "waiting_for_approval"
    pkg.status = "draft"
    pkg.updated_at = datetime.now(UTC)
    db.commit()
    return pkg


def _progress(pkg: CreatorPackage) -> dict:
    from .pipeline import progress  # pipeline imports this module

    return progress(pkg)


def package_dict(db: Session, pkg: CreatorPackage, full: bool = True) -> dict:
    from ..models import SocialPost
    from ..social.service import LIVE

    c = loads(pkg.content, {})
    q = loads(pkg.quality, {}) or {}
    post_ids = loads(pkg.post_ids, [])
    posts = db.query(SocialPost).filter(SocialPost.id.in_(post_ids)).all() if post_ids else []
    published = [p for p in posts if p.status in LIVE]
    stage = "published" if pkg.stage == "approved" and published else pkg.stage
    d = {"id": pkg.id, "topic": pkg.topic, "status": pkg.status, "stage": stage, "title": c.get("title", ""),
         "language": pkg.language or "en", "full": pkg.full, "version": pkg.version or 1,
         "score": (loads(pkg.opportunity, {}) or {}).get("score"), "est_seconds": c.get("est_seconds"),
         "has_voice": bool(pkg.voice_file), "has_thumbnail": bool(pkg.thumbnail_media_id),
         "videos": sorted((loads(pkg.videos, {}) or {}).keys()), "quality_status": q.get("status"),
         "quality_score": q.get("score"), "error": pkg.error, "progress": _progress(pkg),
         "created_at": iso(pkg.created_at), "updated_at": iso(pkg.updated_at)}
    if not full:
        return d
    thumb = None
    if pkg.thumbnail_media_id:
        m = db.get(SocialMedia, pkg.thumbnail_media_id)
        if m is not None:
            from ..social import service as social

            thumb = social.media_dict(m)
    from .policy import package_sensitive

    return {**d, "content": c, "sources": loads(pkg.sources, []), "checks": loads(pkg.checks, {}),
            "sensitive": package_sensitive(pkg),
            "opportunity": loads(pkg.opportunity, {}), "model": pkg.model, "subtitles": pkg.subtitles,
            "voice_seconds": pkg.voice_seconds, "thumbnail": thumb, "post_ids": post_ids,
            "posts": [{"id": p.id, "platform": p.platform, "status": p.status, "url": p.post_url} for p in posts],
            "quality": q, "stage_log": loads(pkg.stage_log, []), "instructions": pkg.instructions,
            "video_meta": loads(pkg.videos, {}) or {}, "short_subtitles": pkg.short_subtitles,
            "has_short_voice": bool(pkg.short_voice_file), "resume_from": pkg.resume_from}


# ===================================================================== voiceover + subtitles
def creator_dir(user_id: str) -> Path:
    path = settings.workspace_path / "users" / user_id / ".creator"
    path.mkdir(parents=True, exist_ok=True)
    return path


def _voice_path(pkg: CreatorPackage) -> Path:
    return creator_dir(pkg.user_id) / (pkg.voice_file or f"{pkg.id}.mp3")


def speech_text(text: str) -> str:
    t = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", text)
    t = re.sub(r"https?://\S+", "", t)
    t = re.sub(r"[`*_#>|~]", "", t)
    return re.sub(r"[ \t]+", " ", t).strip()


def _wrap(text: str, width: int = 42) -> str:
    lines, cur = [], ""
    for w in text.split():
        if cur and len(cur) + 1 + len(w) > width:
            lines.append(cur)
            cur = w
        else:
            cur = f"{cur} {w}".strip()
    if cur:
        lines.append(cur)
    return "\n".join(lines)


def _stamp(sec: float) -> str:
    ms = max(0, round(sec * 1000))
    return f"{ms // 3600000:02d}:{ms % 3600000 // 60000:02d}:{ms % 60000 // 1000:02d},{ms % 1000:03d}"


def srt(cues: list[tuple[float, float, str]], max_chars: int = 84) -> str:
    """SubRip subtitles from (start s, duration s, sentence). Long sentences are split into readable cues, with the
    sentence's time shared out by character count."""
    out: list[tuple[float, float, str]] = []
    for start, dur, text in cues:
        text = " ".join(text.split())
        if not text:
            continue
        pieces, cur = [], ""
        for w in text.split():
            if cur and len(cur) + 1 + len(w) > max_chars:
                pieces.append(cur)
                cur = w
            else:
                cur = f"{cur} {w}".strip()
        pieces.append(cur)
        total = sum(len(p) for p in pieces) or 1
        t = start
        for p in pieces:
            d = dur * len(p) / total
            out.append((t, d, p))
            t += d
    # the voice service reports sentences that overlap by a few ms: a cue must end before the next one starts
    out = [(s, min(d, out[i + 1][0] - s) if i + 1 < len(out) else d, p) for i, (s, d, p) in enumerate(out)]
    return "\n".join(f"{i}\n{_stamp(s)} --> {_stamp(s + d)}\n{_wrap(p)}\n" for i, (s, d, p) in enumerate(out, 1))


async def _tts(text: str, voice: str, rate: str, pitch: str) -> tuple[bytes, list[tuple[float, float, str]]]:
    import edge_tts

    com = edge_tts.Communicate(text, voice, rate=rate, pitch=pitch, boundary="SentenceBoundary")
    audio, cues = bytearray(), []
    async for chunk in com.stream():
        if chunk["type"] == "audio":
            audio += chunk["data"]
        elif chunk["type"] in ("SentenceBoundary", "WordBoundary"):
            cues.append((chunk["offset"] / 1e7, chunk["duration"] / 1e7, chunk.get("text", "")))
    return bytes(audio), cues


LANG_VOICE = {"hi": "hi-IN", "hinglish": "en-IN"}  # male neural voices: Madhur (Hindi), Prabhat (reads Hinglish)


def voice_for(db: Session, pkg: CreatorPackage, persona: str, text: str) -> tuple[str, str, str]:
    """(voice, rate, pitch) for this package: its language picks the voice, the persona sets the delivery."""
    from ..jarvis import voice as jv

    pd = profile_dict(get_profile(db, pkg.user_id))
    persona = persona if persona in jv.PERSONAS else pd["voice"] if pd["voice"] in jv.PERSONAS else "professional"
    p = jv.PERSONAS[persona]
    voice = jv.pick_voice(persona, LANG_VOICE.get(pkg.language or "en", "auto"), text)
    return voice, f"{p['rate']:+d}%", f"{p['pitch']:+d}Hz"


async def make_voiceover(db: Session, pkg: CreatorPackage, persona: str = "") -> CreatorPackage:
    c = loads(pkg.content, {})
    text = speech_text(c.get("narration", ""))
    if not text:
        raise CreatorError("There is no script to read yet.")
    if len(text) > MAX_VOICE_CHARS:
        raise CreatorError(f"The script is too long for one voiceover ({len(text):,} characters, the limit is "
                           f"{MAX_VOICE_CHARS:,}). Shorten it, or record the long version yourself.")
    voice, rate, pitch = voice_for(db, pkg, persona, text)
    try:
        audio, cues = await _tts(text, voice, rate, pitch)
    except ImportError as exc:  # pragma: no cover
        raise CreatorError("The neural voice is not installed on the server (pip install edge-tts).", 503) from exc
    except Exception as exc:  # noqa: BLE001 - the online voice service failed
        raise CreatorError(f"The voice service failed: {exc}. Try again.", 502) from exc
    if not audio:
        raise CreatorError("The voice service returned no audio. Try again.", 502)
    pkg.voice_file = f"{pkg.id}.mp3"
    _voice_path(pkg).write_bytes(audio)
    pkg.subtitles = srt(cues)
    pkg.voice_seconds = round(max((s + d for s, d, _ in cues), default=0), 1) or None
    pkg.updated_at = datetime.now(UTC)
    db.commit()
    return pkg


def voice_file(pkg: CreatorPackage) -> Path:
    path = _voice_path(pkg)
    if not pkg.voice_file or not path.exists():
        raise CreatorError("No voiceover yet: create it first.", 404)
    return path


# ===================================================================== thumbnail + hand-off
def make_thumbnail(db: Session, pkg: CreatorPackage, spec: dict | None = None) -> CreatorPackage:
    from ..social import service as social
    from ..social.service import SocialError

    c = loads(pkg.content, {})
    th = {**(c.get("thumbnail") or {}), **{k: v for k, v in (spec or {}).items() if v is not None}}
    headline = (th.get("headline") or c.get("title") or pkg.topic).strip()
    try:
        m = social.create_media(db, pkg.user_id, size="youtube", template="headline",
                                spec={"headline": headline[:60], "subline": (th.get("subline") or "")[:80],
                                      "label": (th.get("label") or "")[:24]},
                                title=f"Thumbnail: {pkg.topic}"[:200])
    except SocialError as exc:
        raise CreatorError(str(exc)) from exc
    pkg.thumbnail_media_id = m.id
    if spec:
        c["thumbnail"] = {"headline": headline[:60], "subline": (th.get("subline") or "")[:80],
                          "label": (th.get("label") or "")[:24]}
        pkg.content = dumps(c)
    pkg.updated_at = datetime.now(UTC)
    db.commit()
    return pkg


def approve(db: Session, pkg: CreatorPackage, actor: str = "you",
            platforms: tuple[str, ...] = ("youtube", "instagram")) -> list:
    """Create drafts in Social for the chosen platforms. They are drafts: nothing is published here."""
    from ..social import service as social
    from ..social.service import SocialError

    c = loads(pkg.content, {})
    result = check(c)
    if not result["ok"]:
        raise CreatorError("Fix these first: " + " ".join(result["errors"]))
    desc = c.get("description", "")
    if c.get("chapters") and len(c["chapters"]) >= 3:
        desc += "\n\nChapters\n" + "\n".join(f"{x['time']} {x['title']}" for x in c["chapters"])
    reel = c.get("reel") or {}
    from . import media as studio_media

    def clip(kind: str, script: str) -> str | None:
        """The rendered video as library media, so the approved post publishes the video itself."""
        from ..social import video

        try:
            path = studio_media.video_path(pkg, kind)
        except CreatorError:
            return None
        try:
            return video.adopt(db, pkg.user_id, path, c["title"], script).id
        except SocialError as exc:
            raise CreatorError(f"The {kind} video could not be handed over: {exc}") from exc

    variants = []
    if "youtube" in platforms:
        variants.append({"platform": "youtube", "title": c["title"], "caption": desc,
                         "hashtags": c.get("hashtags", []), "extra": {"video_title": c["title"],
                                                                      "tags": c.get("tags", [])}})
        if long_id := clip("long", c.get("narration", "")):
            variants[-1]["media_id"] = long_id
    if "instagram" in platforms and reel.get("caption"):
        variants.append({"platform": "instagram", "title": c["title"], "caption": reel["caption"],
                         "hashtags": reel.get("hashtags", []),
                         "media_id": clip("short", (c.get("short") or {}).get("script", ""))})
    if not variants:
        raise CreatorError("Choose at least one platform (Instagram needs a Reel caption).")
    sources = [{"title": s.get("title", ""), "url": s["url"]} for s in loads(pkg.sources, []) if s.get("url")]
    try:
        posts = social.create_group(db, pkg.user_id, title=c["title"], category="educational", variants=variants,
                                    media_id=pkg.thumbnail_media_id, sources=sources, origin="ai", actor=actor)
    except SocialError as exc:
        raise CreatorError(str(exc)) from exc
    pkg.status = "approved"
    pkg.stage = "approved"
    pkg.post_ids = dumps([p.id for p in posts])
    pkg.updated_at = datetime.now(UTC)
    db.commit()
    return posts


def delete_package(db: Session, pkg: CreatorPackage) -> None:
    from . import media

    if pkg.voice_file:
        _voice_path(pkg).unlink(missing_ok=True)
    if pkg.short_voice_file:
        (creator_dir(pkg.user_id) / pkg.short_voice_file).unlink(missing_ok=True)
    media.drop_videos(pkg)
    db.delete(pkg)
    db.commit()


# ===================================================================== daily report (JARVIS worker)
async def run_due_once(db: Session) -> int:
    from ..services.notifications import notify

    if not settings.creator_daily:
        return 0
    today = datetime.now(UTC).strftime("%Y-%m-%d")
    n = 0
    for p in db.query(CreatorProfile).filter(CreatorProfile.daily.is_(True), CreatorProfile.niche != "").all():
        if p.last_report_day == today:
            continue
        p.last_report_day = today  # one attempt a day, even if the sources fail
        db.commit()
        try:
            r = await discover(db, p.user_id, origin="daily")
        except Exception:  # noqa: BLE001
            db.rollback()
            log.exception("daily creator report failed")
            continue
        notify(db, p.user_id, "creator.daily", f"Content opportunities for {r.niche}", r.text[:1500], "/app/creator")
        n += 1
    return n
