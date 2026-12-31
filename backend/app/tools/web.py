"""Web research tools with SSRF protection (private / loopback / metadata addresses are blocked)."""
import html
import ipaddress
import re
import socket
import ssl
from functools import lru_cache
from urllib.parse import parse_qs, quote_plus, urljoin, urlparse

import httpx

from ..config import settings
from .base import ToolError, register, schema

USER_AGENT = "Mozilla/5.0 (compatible; CopilotResearchAgent/1.0)"
MAX_BYTES = 2_000_000
MAX_REDIRECTS = 3


@lru_cache(maxsize=1)
def _tls() -> ssl.SSLContext:
    """One TLS setup for all requests: building it takes about half a second and stops everything meanwhile."""
    return httpx.create_ssl_context()


def check_url(url: str) -> str:
    parsed = urlparse(url)
    if parsed.scheme not in {"http", "https"}:
        raise ToolError("Only http(s) URLs are allowed.")
    host = (parsed.hostname or "").lower()
    if not host:
        raise ToolError("URL has no host.")
    allowed = settings.web_allowed_domain_list
    if allowed and not any(host == d or host.endswith("." + d) for d in allowed):
        raise ToolError(f"Domain '{host}' is not on the allow-list.")
    try:
        infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80))
    except socket.gaierror as exc:
        raise ToolError(f"Could not resolve host '{host}'.") from exc
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if (ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved
                or ip.is_multicast or ip.is_unspecified):
            raise ToolError("Access to private or internal network addresses is blocked.")
    return url


def html_to_text(raw: str) -> tuple[str, str]:
    title_match = re.search(r"<title[^>]*>(.*?)</title>", raw, re.I | re.S)
    title = html.unescape(title_match.group(1)).strip() if title_match else ""
    text = re.sub(r"<(script|style|noscript|svg|head)[^>]*>.*?</\1>", " ", raw, flags=re.I | re.S)
    text = re.sub(r"<br\s*/?>|</p>|</div>|</h\d>|</li>", "\n", text, flags=re.I)
    text = re.sub(r"<[^>]+>", " ", text)
    text = html.unescape(text)
    text = re.sub(r"[ \t\r\f\v]+", " ", text)
    text = re.sub(r"\n\s*\n+", "\n\n", text)
    return title, text.strip()


async def safe_get(url: str, *, params: dict | None = None) -> httpx.Response:
    current = check_url(url)
    async with httpx.AsyncClient(timeout=15, follow_redirects=False, headers={"User-Agent": USER_AGENT},
                                 verify=_tls()) as client:
        for _ in range(MAX_REDIRECTS + 1):
            resp = await client.get(current, params=params)
            params = None
            if resp.is_redirect and "location" in resp.headers:
                current = check_url(urljoin(current, resp.headers["location"]))
                continue
            if len(resp.content) > MAX_BYTES:
                raise ToolError("Response too large.")
            return resp
    raise ToolError("Too many redirects.")


@register("web_fetch", "Fetch a public web page and return its readable text.",
          schema({"url": {"type": "string"}}, ["url"]), category="web")
async def web_fetch(ctx, url: str) -> str:
    try:
        resp = await safe_get(url)
    except httpx.HTTPError as exc:
        raise ToolError(f"Fetch failed: {type(exc).__name__}") from exc
    if resp.status_code >= 400:
        raise ToolError(f"HTTP {resp.status_code} from {url}")
    ctype = resp.headers.get("content-type", "")
    if "html" in ctype:
        title, text = html_to_text(resp.text)
    elif ctype.startswith("text/") or "json" in ctype:
        title, text = "", resp.text
    else:
        raise ToolError(f"Unsupported content type: {ctype or 'unknown'}")
    return f"URL: {resp.url}\nTitle: {title}\n\n{text[:6000]}"


def _ddg_results(page: str, limit: int) -> list[dict]:
    results = []
    links = re.findall(r'<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>(.*?)</a>', page, re.S)
    snippets = re.findall(r'class="result__snippet"[^>]*>(.*?)</a>', page, re.S)
    for i, (href, title) in enumerate(links[:limit]):
        href = html.unescape(href)
        if "uddg=" in href:
            href = parse_qs(urlparse(href).query).get("uddg", [href])[0]
        clean = lambda s: html.unescape(re.sub(r"<[^>]+>", "", s)).strip()  # noqa: E731
        results.append({"title": clean(title), "url": href, "snippet": clean(snippets[i]) if i < len(snippets) else ""})
    return results


@register("web_search", "Search the web and return the top results (title, URL, snippet).",
          schema({"query": {"type": "string"}, "max_results": {"type": "integer", "description": "1-8, default 5"}},
                 ["query"]), category="web")
async def web_search(ctx, query: str, max_results: int = 5) -> str:
    items = await search_web(query, max_results)
    if not items:
        return "No results found (the search provider may be rate-limiting; try again or configure Tavily)."
    return "\n\n".join(f"{i + 1}. {r['title']}\n   {r['url']}\n   {r['snippet']}" for i, r in enumerate(items))


async def search_web(query: str, max_results: int = 5) -> list[dict]:
    """Structured web results [{title, url, snippet}] from the configured provider. Raises ToolError."""
    limit = max(1, min(int(max_results), 8))
    provider = settings.search_provider.lower()
    try:
        if provider == "tavily" and settings.tavily_api_key:
            async with httpx.AsyncClient(timeout=20) as client:
                resp = await client.post("https://api.tavily.com/search", json={
                    "api_key": settings.tavily_api_key, "query": query, "max_results": limit})
                resp.raise_for_status()
                items = [{"title": r.get("title", ""), "url": r.get("url", ""), "snippet": r.get("content", "")[:300]}
                         for r in resp.json().get("results", [])]
        elif provider == "duckduckgo":
            resp = await safe_get(f"https://html.duckduckgo.com/html/?q={quote_plus(query)}")
            items = _ddg_results(resp.text, limit)
        else:
            raise ToolError("Web search is disabled (SEARCH_PROVIDER=none).")
    except httpx.HTTPError as exc:
        raise ToolError(f"Search failed: {type(exc).__name__}") from exc
    return items
