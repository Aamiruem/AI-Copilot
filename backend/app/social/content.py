"""AI content: topic research (with sources), per-platform post generation and the autopilot run.

The model writes from the brand profile and the research results only. It is told never to invent achievements,
clients, testimonials, awards, numbers or capabilities, and every draft still passes the deterministic checks and
risk flags in rules.py before anything can be approved or published.
"""
from __future__ import annotations

import json
import re
from datetime import UTC, datetime
from typing import Any

from sqlalchemy.orm import Session

from ..config import settings
from ..models import SocialAccount, SocialPost, loads
from . import rules, service
from .service import SocialError, activity

GENERIC = ", ".join(f'"{p}"' for p in rules._GENERIC)


def _json(text: str) -> dict:
    """The first JSON object in a model reply (models sometimes wrap it in prose or code fences)."""
    text = (text or "").strip()
    fence = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text, re.S)
    if fence:
        text = fence.group(1)
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        raise SocialError("The model did not return the expected JSON. Try again.")
    try:
        return json.loads(text[start:end + 1])
    except ValueError as exc:
        raise SocialError("The model returned malformed JSON. Try again.") from exc


def _brand_block(brand: dict) -> str:
    links = "; ".join(f"{k}: {v}" for k, v in brand.get("links", {}).items())
    return "\n".join([
        f"Person: {brand.get('person_name', '')}", f"Company: {brand.get('company', '')}",
        f"Tagline: {brand.get('tagline', '')}", f"Roles: {', '.join(brand.get('roles', []))}",
        f"Website: {brand.get('website', '')}", f"Links: {links}", f"Voice: {brand.get('voice', '')}",
        f"Audience: {brand.get('audience', '')}", f"Goals: {', '.join(brand.get('goals', []))}",
        f"Services actually offered: {', '.join(brand.get('services', []))}",
        f"Verified facts you MAY mention (nothing else): {brand.get('facts') or '(none entered)'}",
        f"Never post about: {', '.join(brand.get('avoid', []))}",
        f"Brand hashtags: {' '.join('#' + h for h in brand.get('hashtags', []))}",
        f"Call to action: {brand.get('cta', '')}",
    ])


async def research(db: Session, user_id: str, topic: str = "") -> dict:
    """Web results for the topic (or the brand's content pillars) and, with a model, ideas citing them."""
    from ..tools.base import ToolError
    from ..tools.web import search_web

    brand = service.brand_dict(service.get_brand(db, user_id))
    pillars = brand.get("pillars") or []
    queries = [f"{topic} latest developments"] if topic else [f"{p} news this week" for p in pillars[:3]]
    results, notes = [], []
    if settings.search_provider.lower() == "none":
        notes.append("Web search is turned off (SEARCH_PROVIDER=none): ideas come from your content pillars only.")
    else:
        for q in queries:
            try:
                for r in await search_web(q, 4):
                    if r.get("url") and r["url"] not in {x["url"] for x in results}:
                        results.append({**r, "query": q})
            except ToolError as exc:
                notes.append(f"Search for '{q}' failed: {exc}")
    if results:
        notes.append("Search results carry no reliable publication date: confirm a story is recent before "
                     "calling it news.")
    provider = service._llm()
    ideas: list[dict] = []
    if provider.available:
        recent = [p.title for p in db.query(SocialPost).filter(SocialPost.user_id == user_id).order_by(
            SocialPost.created_at.desc()).limit(15)]
        prompt = (
            "You are a content strategist. Suggest 4 post ideas for this brand. Prefer evergreen, useful, specific "
            "ideas; use a search result only if it is clearly relevant, and then cite its URL. Avoid repeating "
            f"these recent titles: {recent}.\n\nBRAND\n{_brand_block(brand)}\n\nSEARCH RESULTS\n"
            + "\n".join(f"- {r['title']} | {r['url']} | {r['snippet'][:200]}" for r in results[:12])
            + '\n\nReturn JSON only: {"ideas": [{"topic": str, "angle": str, "category": one of '
            f'{list(rules.CATEGORIES)}, "why": str, "source_urls": [str]}}]}}')
        try:
            reply = await provider.complete([{"role": "user", "content": prompt}])
            ideas = [i for i in _json(reply.content or "").get("ideas", []) if i.get("topic")][:6]
            known = {r["url"] for r in results}
            for i in ideas:  # keep only sources that really came from the search
                i["source_urls"] = [u for u in i.get("source_urls", []) if u in known]
                if i.get("category") not in rules.CATEGORIES:
                    i["category"] = "educational"
        except SocialError as exc:
            notes.append(str(exc))
        except Exception as exc:  # noqa: BLE001
            notes.append(f"The language model failed: {exc}")
    if not ideas:
        base = [topic] if topic else pillars[:4]
        ideas = [{"topic": t, "angle": "A practical tip, lesson or example from your own work", "category":
                  "educational", "why": "From your content pillars", "source_urls": []} for t in base if t]
    activity(db, user_id, "research.done", f"{len(results)} sources, {len(ideas)} ideas" + (f" for {topic}" if topic
                                                                                            else ""))
    return {"ideas": ideas, "results": results, "notes": notes, "llm": provider.available}


def _platform_brief(pids: list[str]) -> str:
    lines = []
    for pid in pids:
        p = rules.PLATFORMS[pid]
        extra = {"x": "One idea, punchy, no thread. Links count as 23 characters.",
                 "linkedin": "Hook line, short paragraphs, a practical takeaway, a question to invite comments.",
                 "instagram": "Hook first line, value in short lines, CTA 'link in bio' (links are not clickable).",
                 "facebook": "Conversational, 1-3 short paragraphs.",
                 "threads": "Casual, conversational, at most one topic tag.",
                 "pinterest": "Keyword-rich description; also give pin_title (<=100 chars).",
                 "bluesky": "Concise and conversational; links are fine.",
                 "telegram": "Channel post: a bold first line, short readable lines, one clear takeaway.",
                 "youtube": "Give video_title (<=100 chars), a description with chapters if useful, and tags.",
                 "sandbox": "Any style (test platform)."}.get(pid, "")
        lines.append(f"- {pid}: max {p.max_chars} characters INCLUDING hashtags and link; {p.best_hashtags[0]}-"
                     f"{p.best_hashtags[1]} hashtags. {extra}")
    return "\n".join(lines)


async def generate(db: Session, user_id: str, *, topic: str, platforms: list[str], category: str = "educational",
                   notes: str = "", sources: list[dict] | None = None, link: str = "") -> dict:
    """Draft one content idea for several platforms. Returns a proposal; nothing is saved."""
    platforms = [p for p in dict.fromkeys(platforms) if p in rules.PLATFORMS]
    if not platforms:
        raise SocialError("Choose at least one platform.")
    if not topic.strip():
        raise SocialError("Enter a topic.")
    if category not in rules.CATEGORIES:
        category = "educational"
    brand = service.brand_dict(service.get_brand(db, user_id))
    link = link or brand.get("website", "")
    provider = service._llm()
    if not provider.available:
        return _template(topic, platforms, category, brand, link, sources or [])
    src = "\n".join(f"- {s.get('title', '')} | {s.get('url', '')}" for s in (sources or [])) or "(none)"
    system = (
        "You are a senior social media manager and copywriter. Write ORIGINAL posts, a separate one for each "
        "platform (never the same caption twice).\n"
        "Hard rules:\n"
        "1. Use ONLY facts from BRAND (verified facts, services) and SOURCES. Never invent achievements, clients, "
        "testimonials, awards, revenue, user numbers, certifications, statistics or product capabilities.\n"
        "2. Do not present anything as breaking news. No political or religious content.\n"
        "3. No prices, discounts, guarantees or delivery promises.\n"
        f"4. Avoid generic AI phrases such as {GENERIC}. Be specific and practical.\n"
        "5. Respect each platform's character limit (count the hashtags too). Hashtags go in the 'hashtags' list, "
        "not in the caption.\n"
        "Return JSON only.")
    user = (
        f"TOPIC: {topic}\nCATEGORY: {category}\nNOTES FROM THE OWNER: {notes or '(none)'}\n"
        f"LINK TO USE WHERE USEFUL: {link or '(none)'}\n\nBRAND\n{_brand_block(brand)}\n\nSOURCES\n{src}\n\n"
        f"PLATFORMS\n{_platform_brief(platforms)}\n\n"
        'JSON shape: {"title": str (internal, <=80 chars), "graphic": {"template": "headline"|"tips"|"quote"|'
        '"announcement", "headline": str (<=70 chars), "subline": str (<=110 chars), "points": [str] (2-6 short '
        'points for tips/carousels, "Title: detail" form), "label": str (1-3 words)}, "alt_text": str, '
        '"posts": {"<platform>": {"caption": str, "hashtags": [str], "use_link": bool, "pin_title": str, '
        '"video_title": str, "tags": [str]}}, "claims": [str] (any factual claims you made)}')
    messages = [{"role": "system", "content": system}, {"role": "user", "content": user}]
    try:
        reply = await provider.complete(messages)
        data = _json(reply.content or "")
    except SocialError:
        raise
    except Exception as exc:  # noqa: BLE001
        raise SocialError(f"The language model failed: {exc}") from exc
    proposal = _proposal(data, platforms, category, brand, link, sources or [])
    too_long = [v for v in proposal["variants"] if not v["checks"]["ok"]
                and any("characters" in e or "hashtags" in e for e in v["checks"]["errors"])]
    if too_long:  # one repair round for limit violations
        fix = "; ".join(f"{v['platform']}: {' '.join(v['checks']['errors'])}" for v in too_long)
        messages += [{"role": "assistant", "content": reply.content or ""},
                     {"role": "user", "content": f"Fix these limit problems and return the full JSON again: {fix}"}]
        try:
            reply2 = await provider.complete(messages)
            proposal = _proposal(_json(reply2.content or ""), platforms, category, brand, link, sources or [])
        except Exception:  # noqa: BLE001
            proposal["notes"].append("Some captions are over the limit: shorten them before approving.")
    activity(db, user_id, "content.generated", f"\"{proposal['title']}\" for {', '.join(platforms)}")
    return proposal


def _proposal(data: dict, platforms: list[str], category: str, brand: dict, link: str, sources: list[dict]) -> dict:
    posts = data.get("posts") or {}
    variants = []
    for pid in platforms:
        d = posts.get(pid) or {}
        extra: dict[str, Any] = {}
        if pid == "pinterest":
            extra["pin_title"] = (d.get("pin_title") or data.get("title") or "")[:100]
        if pid == "youtube":
            extra["video_title"] = (d.get("video_title") or data.get("title") or "")[:100]
            extra["tags"] = [str(t) for t in d.get("tags") or []][:15]
        use_link = bool(d.get("use_link")) and pid not in {"instagram"}
        hashtags = rules.normalize_hashtags(d.get("hashtags") or [])[:rules.PLATFORMS[pid].max_hashtags]
        caption = (d.get("caption") or "").strip()
        # the graphic is made after this step, so the preview check assumes one (with alt text) is attached
        variants.append({"platform": pid, "caption": caption, "hashtags": hashtags, "link": link if use_link else "",
                         "extra": extra, "checks": rules.validate(pid, caption, hashtags, link if use_link else "",
                                                                  "alt", 1, extra),
                         "risk_flags": rules.risk_flags(caption, brand.get("avoid"))})
    graphic = data.get("graphic") or {}
    template = graphic.get("template") if graphic.get("template") in {"headline", "tips", "quote",
                                                                       "announcement"} else "headline"
    return {"title": (data.get("title") or "")[:200] or "Untitled", "category": category,
            "graphic": {"template": template, "headline": (graphic.get("headline") or "")[:120],
                        "subline": (graphic.get("subline") or "")[:200],
                        "points": [str(p)[:140] for p in graphic.get("points") or []][:8],
                        "label": (graphic.get("label") or "")[:28]},
            "alt_text": (data.get("alt_text") or "")[:1000], "variants": variants,
            "claims": [str(c)[:200] for c in data.get("claims") or []][:10], "sources": sources,
            "notes": [], "generated_by": "ai"}


def _template(topic: str, platforms: list[str], category: str, brand: dict, link: str, sources: list[dict]) -> dict:
    """No language model configured: a clearly-labelled starting structure to edit, never presented as final."""
    tags = rules.normalize_hashtags(re.findall(r"[A-Za-z][A-Za-z0-9]+", topic)[:2] + brand.get("hashtags", []))
    data = {"title": topic[:80], "graphic": {"template": "headline", "headline": topic[:70],
                                             "subline": brand.get("tagline", ""), "label": category.title()},
            "alt_text": "", "posts": {}}
    for pid in platforms:
        p = rules.PLATFORMS[pid]
        body = (f"{topic}\n\n[Write your key point or lesson here: one specific example from your own work.]\n\n"
                f"{brand.get('cta', '')}").strip()
        if pid in {"x", "bluesky", "threads"}:
            body = f"{topic}: [your one specific takeaway]"
        data["posts"][pid] = {"caption": body[: max(40, p.max_chars - 60)], "hashtags": tags[:p.best_hashtags[1]],
                              "use_link": pid not in {"x", "threads"}, "pin_title": topic[:100],
                              "video_title": topic[:100]}
    out = _proposal(data, platforms, category, brand, link, sources)
    out["generated_by"] = "template"
    out["notes"] = ["No language model is configured, so this is a template to fill in (text in [brackets]). "
                    "Configure a model in AI Models for full AI writing."]
    return out


def what_worked(db: Session, user_id: str) -> str:
    """A short note for the writer from real platform numbers: the best posts of the last 30 days. Empty when
    nothing has been measured yet, so a new account never gets invented 'best practices'."""
    stats = service.analytics(db, user_id, 30)
    top = [p for p in stats["top_posts"] if service.engagement(p.get("metrics") or {}) > 0][:3]
    if not top:
        return ""
    lines = [f"- {p['title']} ({p['platform_name']}, {p['category']}, {service.engagement(p['metrics'])} engagements)"
             for p in top]
    cats = [c["key"] for c in stats["by_category"] if c["avg_engagement"] is not None and c["measured"] >= 2][:1]
    tip = f" {cats[0].title()} posts get the most engagement so far." if cats else ""
    return ("These posts did best with this audience recently (real engagement numbers):\n" + "\n".join(lines)
            + f"\nUse a similar hook, length and format, but do not copy them.{tip}")


async def autopilot_run(db: Session, user_id: str, actor: str = "you", topic: str = "",
                        platforms: list[str] | None = None) -> dict:
    """The daily workflow: research -> ideas -> per-platform posts -> graphic -> checks -> approval routing ->
    scheduling into the next free slots. Publishing and verification then happen in the worker."""
    if not service._llm().available:
        raise SocialError("Autopilot writes posts with the language model: configure one in AI Models first.")
    s = service.get_settings(db, user_id)
    accounts = db.query(SocialAccount).filter(SocialAccount.user_id == user_id,
                                              SocialAccount.status == "connected").all()
    connected = sorted({a.platform for a in accounts} - {"youtube"})  # YouTube takes videos only: see video.py
    if not connected:
        raise SocialError("Connect at least one account (or a Sandbox account to test) before running autopilot.")
    asked = [p for p in (platforms or []) if p in rules.PLATFORMS]
    missing = [rules.PLATFORMS[p].name for p in asked if p not in connected]
    if asked and missing and len(missing) == len(asked):
        raise SocialError(f"Connect {', '.join(missing)} first: no account is connected there yet.")
    platforms = [p for p in asked if p in connected] or connected
    found = await research(db, user_id, topic)
    learned = what_worked(db, user_id)
    created: list[SocialPost] = []
    for idea in found["ideas"][: s.autopilot_ideas]:
        sources = [r for r in found["results"] if r["url"] in idea.get("source_urls", [])]
        proposal = await generate(db, user_id, topic=f"{idea['topic']} — {idea.get('angle', '')}".strip(" —"),
                                  platforms=platforms, category=idea.get("category", "educational"),
                                  sources=[{"title": r["title"], "url": r["url"]} for r in sources], notes=learned)
        needs_image = any(rules.PLATFORMS[p].needs_media for p in platforms)
        media_id = None
        if needs_image or proposal["graphic"].get("headline"):
            size = "portrait" if "instagram" in platforms else "square"
            template = proposal["graphic"]["template"]
            if template == "tips" and len(proposal["graphic"]["points"]) < 2:
                template = "headline"
            m = service.create_media(db, user_id, size=size, template=template, spec=proposal["graphic"],
                                     title=proposal["title"], alt_text=proposal["alt_text"])
            media_id = m.id
        variants = [{"platform": v["platform"], "caption": v["caption"], "hashtags": v["hashtags"], "link": v["link"],
                     "extra": v["extra"], "alt_text": proposal["alt_text"]} for v in proposal["variants"]]
        posts = service.create_group(db, user_id, title=proposal["title"], category=proposal["category"],
                                     variants=variants, media_id=media_id, sources=proposal["sources"],
                                     origin="autopilot", submit=True, actor=actor)
        for p in posts:
            if p.status == "approved" and rules.PLATFORMS[p.platform].publish and p.account_id:
                try:
                    service.schedule(db, p, None, actor=actor)
                except SocialError as exc:
                    activity(db, user_id, "autopilot.unscheduled", f"{p.platform}: {exc}", post_id=p.id, level="warn")
        created += posts
    summary = {"ideas": len(found["ideas"]), "posts": len(created),
               "scheduled": sum(1 for p in created if p.status == "scheduled"),
               "awaiting_approval": sum(1 for p in created if p.status == "pending_approval"),
               "notes": found["notes"], "ran_at": datetime.now(UTC).isoformat(),
               "platforms": platforms, "skipped": missing}
    activity(db, user_id, "autopilot.run", f"{actor}: {summary['posts']} posts, {summary['scheduled']} scheduled, "
             f"{summary['awaiting_approval']} awaiting approval")
    return {**summary, "post_ids": [p.id for p in created],
            "checks": {p.id: loads(p.checks, {}).get("errors", []) for p in created}}
