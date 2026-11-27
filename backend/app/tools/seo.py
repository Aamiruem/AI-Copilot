"""Technical SEO audit of a public page (read-only, SSRF-protected fetch)."""
import json
import re
from html import unescape
from urllib.parse import urljoin, urlparse

import httpx

from .base import ToolError, register, schema
from .web import safe_get


def _attr(tag: str, name: str) -> str:
    m = re.search(rf'{name}\s*=\s*["\']([^"\']*)["\']', tag, re.I)
    return unescape(m.group(1)).strip() if m else ""


def audit_html(html: str, url: str) -> dict:
    head = html[:200_000]
    title_m = re.search(r"<title[^>]*>(.*?)</title>", head, re.I | re.S)
    title = unescape(re.sub(r"\s+", " ", title_m.group(1))).strip() if title_m else ""
    metas = re.findall(r"<meta\b[^>]*>", head, re.I)
    meta = {(_attr(t, "name") or _attr(t, "property")).lower(): _attr(t, "content") for t in metas}
    links = re.findall(r"<link\b[^>]*>", head, re.I)
    canonical = next((_attr(t, "href") for t in links if _attr(t, "rel").lower() == "canonical"), "")
    h1 = re.findall(r"<h1\b[^>]*>(.*?)</h1>", html, re.I | re.S)
    imgs = re.findall(r"<img\b[^>]*>", html, re.I)
    no_alt = [t for t in imgs if not re.search(r"\balt\s*=", t, re.I)]
    html_tag = re.search(r"<html\b[^>]*>", head, re.I)
    html_lang = _attr(html_tag.group(0), "lang") if html_tag else ""
    jsonld = []
    for block in re.findall(r'<script[^>]+application/ld\+json[^>]*>(.*?)</script>', html, re.I | re.S):
        try:
            data = json.loads(block)
            items = data if isinstance(data, list) else [data]
            jsonld += [str(i.get("@type", "?")) for i in items if isinstance(i, dict)]
        except ValueError:
            jsonld.append("INVALID JSON-LD")
    host = urlparse(url).netloc
    anchors = [_attr(a, "href") for a in re.findall(r"<a\b[^>]*>", html, re.I)]
    internal = [a for a in anchors if a and (a.startswith("/") or urlparse(urljoin(url, a)).netloc == host)]

    issues = []
    if not title:
        issues.append(("high", "Missing <title>."))
    elif not 15 <= len(title) <= 65:
        issues.append(("medium", f"Title is {len(title)} characters (aim for ~15-65)."))
    desc = meta.get("description", "")
    if not desc:
        issues.append(("high", "Missing meta description."))
    elif not 50 <= len(desc) <= 165:
        issues.append(("low", f"Meta description is {len(desc)} characters (aim for ~50-160)."))
    if len(h1) != 1:
        issues.append(("medium", f"Found {len(h1)} <h1> elements (use exactly one)."))
    if not canonical:
        issues.append(("medium", "No canonical URL (<link rel=canonical>)."))
    if "viewport" not in meta:
        issues.append(("high", "No viewport meta tag (mobile rendering)."))
    if not html_lang:
        issues.append(("low", "<html> has no lang attribute."))
    if "noindex" in meta.get("robots", "").lower():
        issues.append(("high", "Page is marked noindex."))
    if no_alt:
        issues.append(("medium", f"{len(no_alt)} of {len(imgs)} images have no alt attribute."))
    if not any(k.startswith("og:") for k in meta):
        issues.append(("low", "No Open Graph tags for social sharing."))
    if not jsonld:
        issues.append(("low", "No structured data (JSON-LD)."))
    return {"title": title, "description": desc, "canonical": canonical, "h1_count": len(h1), "images": len(imgs),
            "images_missing_alt": len(no_alt), "structured_data": jsonld, "internal_links": len(internal),
            "lang": html_lang, "issues": issues}


@register("seo_audit", "Technical SEO audit of a public web page: title, meta description, headings, canonical, "
          "viewport, robots, image alt text, Open Graph, structured data and robots.txt/sitemap presence.",
          schema({"url": {"type": "string"}}, ["url"]), category="web")
async def seo_audit(ctx, url: str) -> str:
    try:
        resp = await safe_get(url)
    except httpx.HTTPError as exc:
        raise ToolError(f"Fetch failed: {type(exc).__name__}") from exc
    if resp.status_code >= 400:
        raise ToolError(f"HTTP {resp.status_code} from {url}")
    report = audit_html(resp.text, str(resp.url))
    root = f"{urlparse(str(resp.url)).scheme}://{urlparse(str(resp.url)).netloc}"
    extras = []
    for path in ("/robots.txt", "/sitemap.xml"):
        try:
            r = await safe_get(root + path)
            extras.append(f"{path}: {'found' if r.status_code < 400 else f'HTTP {r.status_code}'}")
        except (httpx.HTTPError, ToolError):
            extras.append(f"{path}: not reachable")
    lines = [f"SEO audit for {resp.url} (HTTP {resp.status_code})",
             f"Title: {report['title'] or '—'}", f"Description: {report['description'] or '—'}",
             f"Canonical: {report['canonical'] or '—'} · H1 count: {report['h1_count']} · lang: {report['lang'] or '—'}",
             f"Images: {report['images']} ({report['images_missing_alt']} without alt) · internal links: {report['internal_links']}",
             f"Structured data: {', '.join(report['structured_data']) or 'none'}", *extras, "", "Issues:"]
    lines += [f"- [{sev.upper()}] {msg}" for sev, msg in report["issues"]] or ["- none found"]
    return "\n".join(lines)
