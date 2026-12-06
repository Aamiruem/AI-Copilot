"""Public demand signals for a topic. Each function returns real data or raises SignalError; nothing is guessed here.

- YouTube search suggestions: what people type into YouTube search (the public autocomplete endpoint).
- Wikipedia: the most relevant article and its daily page views (Wikimedia REST API), as topic-level interest
  and 30-day growth. It measures interest in the subject, not in one exact video idea.
- YouTube Data API v3 (only with YOUTUBE_API_KEY): videos published on the topic in the last 30 days and how the
  top ones performed, for competition and originality. search.list costs 100 quota units per call.
"""
from __future__ import annotations

import asyncio
import html
import json
import time
from datetime import UTC, date, datetime, timedelta
from urllib.parse import quote

import httpx

from ..config import settings

# Wikimedia asks API clients to identify themselves honestly and to send requests in series, not in parallel
USER_AGENT = "AutopilotCreatorStudio/1.0 (self-hosted content research tool; python-httpx)"
SERIAL_HOSTS = ("wikipedia.org", "wikimedia.org")
TTL = 6 * 3600
_cache: dict[str, tuple[float, object]] = {}
_hosts: dict[tuple[int, str], asyncio.Semaphore] = {}  # per event loop and host


class SignalError(Exception):
    pass


async def _get_json(url: str, params: dict | None = None, *, jsonp: bool = False) -> object:
    key = url + "?" + json.dumps(params or {}, sort_keys=True)
    hit = _cache.get(key)
    if hit and time.time() - hit[0] < TTL:
        return hit[1]
    host = url.split("/")[2]
    limit = 1 if host.endswith(SERIAL_HOSTS) else 2
    sem = _hosts.setdefault((id(asyncio.get_running_loop()), host), asyncio.Semaphore(limit))
    try:
        async with sem, httpx.AsyncClient(timeout=12, headers={"User-Agent": USER_AGENT}) as client:
            hit = _cache.get(key)  # another task may have fetched it while this one waited
            if hit and time.time() - hit[0] < TTL:
                return hit[1]
            for attempt in range(3):
                resp = await client.get(url, params=params)
                if resp.status_code != 429 or attempt == 2:
                    break
                try:
                    wait = float(resp.headers.get("retry-after", ""))
                except ValueError:
                    wait = 1.5 * (attempt + 1)
                await asyncio.sleep(min(max(wait, 0.5), 4))
    except httpx.HTTPError as exc:
        raise SignalError(f"{host} unreachable: {exc.__class__.__name__}") from exc
    if resp.status_code == 404:
        data: object = None
    elif resp.status_code >= 400:
        detail = ""
        try:
            detail = resp.json().get("error", {}).get("message", "")
        except (ValueError, AttributeError):
            pass
        busy = " (rate limited)" if resp.status_code == 429 else ""
        raise SignalError(f"{host} returned HTTP {resp.status_code}{busy}{': ' + detail if detail else ''}")
    else:
        text = resp.text
        if jsonp:  # window.google.ac.h([...])
            text = text[text.find("(") + 1:text.rfind(")")]
        try:
            data = json.loads(text)
        except ValueError as exc:
            raise SignalError(f"{host} returned unreadable data") from exc
    _cache[key] = (time.time(), data)  # single-threaded event loop: no await between read and write
    if len(_cache) > 2000:
        for k in sorted(_cache, key=lambda k: _cache[k][0])[:500]:
            _cache.pop(k, None)
    return data


async def suggestions(term: str, *, lang: str = "en", region: str = "IN") -> list[str]:
    """YouTube's search suggestions for `term`, in YouTube's own order."""
    data = await _get_json("https://suggestqueries-clients6.youtube.com/complete/search",
                           {"client": "youtube", "ds": "yt", "hl": lang, "gl": region, "q": term}, jsonp=True)
    if not isinstance(data, list) or len(data) < 2 or not isinstance(data[1], list):
        return []
    out = []
    for item in data[1]:
        text = item[0] if isinstance(item, list) and item else item
        if isinstance(text, str) and text.strip():
            out.append(text.strip())
    return out


async def wiki_article(term: str, *, lang: str = "en", match=None) -> dict | None:
    """The most relevant Wikipedia article for the term (full-text search), or None. With `match`, the first of the
    top five hits whose title passes it (list pages skipped), still in one request."""
    data = await _get_json(f"https://{lang}.wikipedia.org/w/api.php",
                           {"action": "query", "list": "search", "srsearch": term, "srlimit": 5 if match else 1,
                            "format": "json"})
    hits = (data or {}).get("query", {}).get("search", []) if isinstance(data, dict) else []
    if match:
        hits = [h for h in hits if not h["title"].startswith(("List of", "Lists of")) and match(h["title"])]
    if not hits:
        return None
    title = hits[0]["title"]
    return {"title": title, "url": f"https://{lang}.wikipedia.org/wiki/{quote(title.replace(' ', '_'))}"}


async def pageviews(title: str, *, lang: str = "en", days: int = 60, today: date | None = None) -> list[int]:
    """Daily human page views for the article, oldest first, ending yesterday (UTC)."""
    end = (today or datetime.now(UTC).date()) - timedelta(days=1)
    start = end - timedelta(days=days - 1)
    article = quote(title.replace(" ", "_"), safe="")
    data = await _get_json(
        f"https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/{lang}.wikipedia/all-access/user/"
        f"{article}/daily/{start:%Y%m%d}/{end:%Y%m%d}")
    items = (data or {}).get("items", []) if isinstance(data, dict) else []
    return [int(i.get("views", 0)) for i in items]


def interest(views: list[int]) -> dict | None:
    """Average daily views over the last 30 days and the change against the 30 days before."""
    if len(views) < 14:
        return None
    last, prev = views[-30:], views[-60:-30]
    avg = sum(last) / len(last)
    out = {"avg_daily": round(avg), "days": len(views), "growth": None}
    if len(prev) >= 14:
        p = sum(prev) / len(prev)
        out["growth"] = round(avg / p - 1, 3) if p > 0 else None
    return out


def youtube_enabled() -> bool:
    return bool(settings.youtube_api_key)


async def youtube_landscape(term: str, *, region: str = "IN", lang: str = "en") -> dict:
    """Recent uploads on the topic (YouTube's own approximate count) and the top results' views."""
    if not youtube_enabled():
        raise SignalError("YOUTUBE_API_KEY is not set.")
    since = (datetime.now(UTC) - timedelta(days=30)).strftime("%Y-%m-%dT%H:%M:%SZ")
    found = await _get_json("https://www.googleapis.com/youtube/v3/search", {
        "part": "snippet", "q": term, "type": "video", "order": "relevance", "maxResults": 10,
        "publishedAfter": since, "regionCode": region, "relevanceLanguage": lang, "key": settings.youtube_api_key})
    if not isinstance(found, dict):
        raise SignalError("YouTube search returned nothing.")
    items = found.get("items", [])
    ids = [i["id"]["videoId"] for i in items if i.get("id", {}).get("videoId")]
    stats: dict[str, dict] = {}
    if ids:
        detail = await _get_json("https://www.googleapis.com/youtube/v3/videos", {
            "part": "statistics", "id": ",".join(ids), "key": settings.youtube_api_key})
        for v in (detail or {}).get("items", []) if isinstance(detail, dict) else []:
            stats[v["id"]] = v.get("statistics", {})
    top = []
    for i in items:
        vid = i.get("id", {}).get("videoId")
        if not vid:
            continue
        sn = i.get("snippet", {})
        views = stats.get(vid, {}).get("viewCount")
        top.append({"title": html.unescape(sn.get("title", "")), "channel": html.unescape(sn.get("channelTitle", "")),
                    "published": (sn.get("publishedAt") or "")[:10], "views": int(views) if views else None,
                    "url": f"https://www.youtube.com/watch?v={vid}"})
    seen = [t["views"] for t in top if t["views"] is not None]
    return {"recent_uploads": int(found.get("pageInfo", {}).get("totalResults", 0)), "top": top,
            "median_views": sorted(seen)[len(seen) // 2] if seen else None}
