"""QA agent: the quality report a package must pass before it is offered for approval.

Every item says what was checked and how:
- rule:  a deterministic check (platform limits, completeness, language script, source domains, copy overlap,
         asset files, video streams)
- model: the language model's review of factual claims and wording against the sources. It is a second opinion,
         not proof; it is labelled as such and never blocks on its own.
Levels: critical (blocks approval, the pipeline sends the package back once for correction), warning, ok.
"""
from __future__ import annotations

import re
from datetime import UTC, datetime
from urllib.parse import urlparse

from sqlalchemy.orm import Session

from ..models import CreatorPackage, loads
from . import studio

OFFICIAL = ("python.org", "pytorch.org", "tensorflow.org", "huggingface.co", "openai.com", "anthropic.com",
            "deepmind.google", "ai.google", "ai.meta.com", "microsoft.com", "nvidia.com", "github.com", "arxiv.org",
            "nature.com", "acm.org", "ieee.org", "who.int", "un.org", "rbi.org.in", "nist.gov")
REFERENCE = ("wikipedia.org", "britannica.com", "developer.mozilla.org", "docs.", "readthedocs.io", "w3.org")
NEWS = ("reuters.com", "apnews.com", "bbc.", "theverge.com", "techcrunch.com", "wired.com", "arstechnica.com",
        "thehindu.com", "indianexpress.com", "livemint.com", "economictimes", "ndtv.com", "hindustantimes.com",
        "nytimes.com", "theguardian.com", "zdnet.com", "venturebeat.com", "technologyreview.com")
_DEVANAGARI = re.compile(r"[ऀ-ॿ]")


def source_tier(url: str) -> str:
    host = (urlparse(url).hostname or "").lower()
    if host.endswith((".gov", ".edu", ".ac.in", ".gov.in", ".nic.in")) or any(host.endswith(d) for d in OFFICIAL):
        return "official"
    if any(d in host for d in REFERENCE):
        return "reference"
    if any(d in host for d in NEWS):
        return "news"
    return "unverified"


def _shingles(text: str, n: int = 8) -> set[str]:
    w = re.findall(r"[\w']+", text.lower())
    return {" ".join(w[i:i + n]) for i in range(len(w) - n + 1)}


def copy_overlap(narration: str, sources: list[dict]) -> list[dict]:
    """Runs of 8+ identical words shared with a source snippet: a sign of copied wording."""
    mine = _shingles(narration)
    hits = []
    for s in sources:
        common = mine & _shingles(f"{s.get('title', '')} {s.get('snippet', '')}")
        if common:
            hits.append({"url": s.get("url", ""), "phrase": sorted(common)[0], "runs": len(common)})
    return hits


def language_ok(language: str, text: str) -> tuple[bool, str]:
    letters = [ch for ch in text if ch.isalpha()]
    if not letters:
        return False, "The script is empty."
    deva = sum(1 for ch in letters if _DEVANAGARI.match(ch)) / len(letters)
    if language == "hi" and deva < 0.5:
        return False, f"Hindi was requested but only {deva:.0%} of the script is in Devanagari."
    if language == "en" and deva > 0.05:
        return False, f"English was requested but {deva:.0%} of the script is in Devanagari."
    if language == "hinglish" and deva > 0.2:
        return False, "Hinglish should be written in Latin letters (Roman Hindi), but much of it is Devanagari."
    return True, {"hi": "Hindi script (Devanagari)", "hinglish": "Hinglish in Latin letters",
                  "en": "English"}.get(language, language)


def _item(area: str, level: str, text: str, how: str = "rule") -> dict:
    return {"area": area, "level": level, "text": text, "how": how}


def content_items(pkg: CreatorPackage) -> list[dict]:
    c = loads(pkg.content, {})
    sources = loads(pkg.sources, [])
    items: list[dict] = []
    result = studio.check(c)
    for e in result["errors"]:
        items.append(_item("Platform specs", "critical", e))
    for w in result["warnings"]:
        if not w.startswith("Check facts") and not w.startswith("No web sources"):
            items.append(_item("Platform specs", "warning", w))
    if not result["errors"]:
        items.append(_item("Platform specs", "ok", "Title, description, tags, hashtags and caption are within "
                                                   "YouTube and Instagram limits."))
    missing = [name for name, ok in (
        ("3+ title options", len(c.get("titles", [])) >= 3), ("hook", bool(c.get("hook"))),
        ("3+ script sections", len(c.get("sections", [])) >= 3), ("description", bool(c.get("description"))),
        ("5+ tags", len(c.get("tags", [])) >= 5), ("thumbnail idea", bool((c.get("thumbnail") or {}).get("headline"))),
        ("Short script", bool((c.get("short") or {}).get("script"))),
        ("Reel caption", bool((c.get("reel") or {}).get("caption")))) if not ok]
    if "hook" in missing or "3+ script sections" in missing:
        items.append(_item("Completeness", "critical", "Missing: " + ", ".join(missing) + "."))
    elif missing:
        items.append(_item("Completeness", "warning", "Missing: " + ", ".join(missing) + "."))
    else:
        items.append(_item("Completeness", "ok", "Every part of the package is present."))
    ok, note = language_ok(pkg.language or "en", c.get("narration", ""))
    items.append(_item("Language", "ok" if ok else "critical", note if not ok else f"Written in {note}."))
    tiers: dict[str, int] = {}
    for s in sources:
        t = source_tier(s.get("url", ""))
        tiers[t] = tiers.get(t, 0) + 1
    if not sources:
        items.append(_item("Sources", "warning", "No web sources: every fact must be checked by you."))
    else:
        trusted = tiers.get("official", 0) + tiers.get("reference", 0) + tiers.get("news", 0)
        summary = ", ".join(f"{n} {t}" for t, n in sorted(tiers.items()))
        items.append(_item("Sources", "ok" if trusted else "warning",
                           f"{len(sources)} sources ({summary})."
                           + ("" if trusted else " None is an official, reference or known news site.")))
    hits = copy_overlap(c.get("narration", ""), sources)
    if hits:
        items.append(_item("Originality", "warning", "Wording matches a source word for word (8+ words): "
                           + "; ".join(f"“{h['phrase']}…” ({h['url']})" for h in hits[:3])
                           + ". Rephrase or quote and credit it."))
    else:
        items.append(_item("Originality", "ok", "No 8-word run copied from the source snippets."))
    items.append(_item("Copyright", "ok", "Visuals are generated by this app and the voice is synthetic: no "
                                          "third-party footage, music or images are used."))
    th = c.get("thumbnail") or {}
    words = len((th.get("headline") or "").split())
    if words > 6:
        items.append(_item("Thumbnail", "warning", f"The thumbnail headline has {words} words: 2-5 read best on a "
                                                   "phone."))
    return items


def asset_items(db: Session, pkg: CreatorPackage) -> list[dict]:
    from ..models import SocialMedia
    from ..social import graphics
    from ..social import service as social
    from . import media

    items: list[dict] = []
    folder = studio.creator_dir(pkg.user_id)
    if pkg.voice_file:
        path = folder / pkg.voice_file
        est = (loads(pkg.content, {}) or {}).get("est_seconds") or 0
        if not path.is_file() or path.stat().st_size < 1000:
            items.append(_item("Audio", "critical", "The voiceover file is missing or empty."))
        elif not pkg.voice_seconds:
            items.append(_item("Audio", "critical", "The voiceover has no measurable length."))
        else:
            off = abs(pkg.voice_seconds - est) / est if est else 0
            items.append(_item("Audio", "warning" if off > 0.4 else "ok",
                               f"Voiceover {pkg.voice_seconds:.0f} s ({path.stat().st_size // 1024} KB, MP3)"
                               + (f"; the script estimate was {est} s." if off > 0.4 else ".")))
            cues = pkg.subtitles.count(" --> ")
            last = media._srt_cues(pkg.subtitles)[-1:] if pkg.subtitles else []
            cover = (last[0][0] + last[0][1]) / pkg.voice_seconds if last else 0
            items.append(_item("Subtitles", "ok" if cues and cover >= 0.9 else "warning",
                               f"{cues} cues timed from the voice, covering {cover:.0%} of it."))
    if pkg.thumbnail_media_id:
        m = db.get(SocialMedia, pkg.thumbnail_media_id)
        files = social.media_paths(m)[0] if m else []
        if not files or not files[0].is_file():
            items.append(_item("Thumbnail", "critical", "The thumbnail image is missing."))
        else:
            colors = social.brand_dict(social.get_brand(db, pkg.user_id))["colors"]
            a = graphics._luminance(graphics._hex(colors.get("text"), "#F8FAFC"))
            b = graphics._luminance(graphics._hex(colors.get("background"), "#0B1020"))
            ratio = (max(a, b) + 0.05) / (min(a, b) + 0.05)
            items.append(_item("Thumbnail", "ok" if ratio >= 4.5 else "warning",
                               f"{m.width} × {m.height} PNG; text contrast {ratio:.1f}:1"
                               + (" (below 4.5:1, hard to read)." if ratio < 4.5 else ".")))
    for kind, meta in (loads(pkg.videos, {}) or {}).items():
        path = folder / meta["file"]
        exe = media.ffmpeg_exe()
        if not path.is_file() or not exe:
            items.append(_item("Video", "critical", f"The {kind} video file is missing."))
            continue
        info = media.probe(exe, path)
        w, h = media.FORMATS[kind]
        good = (info["width"], info["height"]) == (w, h) and info["audio"] and info["seconds"]
        items.append(_item("Video", "ok" if good else "critical",
                           f"{kind.title()} video {info['width']}x{info['height']}, {info['seconds']} s, "
                           f"{info['video']} + {info['audio']}, subtitles {meta.get('subtitles')}."))
        if meta.get("version") and meta["version"] != pkg.version:
            items.append(_item("Video", "warning", f"The {kind} video was rendered from an older version of the "
                                                   "script: render it again."))
    return items


async def ai_review(pkg: CreatorPackage) -> list[dict]:
    """The model checks claims against the sources and flags wording problems. Advisory only."""

    from ..llm import get_provider

    provider = get_provider()
    if not provider.available:
        return [_item("Fact review", "warning", "No language model: claims were not reviewed. Check them yourself.",
                      "model")]
    c = loads(pkg.content, {})
    sources = loads(pkg.sources, [])
    prompt = (
        "You are a strict fact-checker and copy editor for an educational video. List the factual claims in the "
        "SCRIPT (at most 12) and say whether each is supported by a SOURCE (give its number), is common "
        "uncontroversial knowledge, or is unsupported. Also list spelling or grammar problems (at most 6). "
        'Return JSON only: {"claims": [{"claim": str, "support": "source N" | "common knowledge" | "unsupported", '
        '"note": str}], "language_issues": [str]}\n\nSOURCES:\n'
        + ("\n".join(f"[{i}] {s.get('title', '')} | {s.get('url', '')} | {s.get('snippet', '')}"
                     for i, s in enumerate(sources, 1)) or "(none)")
        + f"\n\nSCRIPT:\n{c.get('narration', '')[:9000]}")
    try:
        reply = await provider.complete([{"role": "user", "content": prompt}])
        data = studio._json(reply.content or "")
    except Exception as exc:  # noqa: BLE001 - the review is advisory
        return [_item("Fact review", "warning", f"The model review could not run ({exc}).", "model")]
    claims = [x for x in data.get("claims") or [] if isinstance(x, dict) and x.get("claim")][:12]
    bad = [x for x in claims if str(x.get("support", "")).lower().startswith("unsupported")]
    items = [_item("Fact review", "warning" if bad else "ok",
                   f"{len(claims) - len(bad)} of {len(claims)} claims supported by a source or common knowledge"
                   + (". Unsupported: " + "; ".join(f"“{x['claim'][:140]}”" for x in bad[:5]) if bad else "."),
                   "model")]
    issues = [str(x)[:200] for x in data.get("language_issues") or [] if str(x).strip()][:6]
    items.append(_item("Spelling & grammar", "warning" if issues else "ok",
                       "; ".join(issues) if issues else "No spelling or grammar problems found.", "model"))
    return items


def summarize(items: list[dict], reviewed: bool) -> dict:
    critical = [i for i in items if i["level"] == "critical"]
    warnings = [i for i in items if i["level"] == "warning"]
    score = max(0, 100 - 25 * len(critical) - 5 * len(warnings))
    return {"status": "fail" if critical else "warn" if warnings else "pass", "score": score, "items": items,
            "critical": len(critical), "warnings": len(warnings), "ai_reviewed": reviewed,
            "checked_at": datetime.now(UTC).isoformat()}


async def report(db: Session, pkg: CreatorPackage, *, review: bool = True) -> dict:
    items = content_items(pkg) + asset_items(db, pkg)
    if review:
        items += await ai_review(pkg)
    return summarize(items, review)


def quick(db: Session, pkg: CreatorPackage, previous: dict | None = None) -> dict:
    """Re-check after an edit without a model call; the earlier model review is kept but marked out of date."""
    old = [dict(i, text=i["text"] + " (reviewed before your last edit)") for i in (previous or {}).get("items", [])
           if i.get("how") == "model"]
    return summarize(content_items(pkg) + asset_items(db, pkg) + old, bool(old))
