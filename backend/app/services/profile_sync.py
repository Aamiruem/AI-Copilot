"""My public profile: read the user's own portfolio site, GitHub and LeetCode, keep a snapshot, and record what
changed since the last refresh. Runs on demand and once a day from the JARVIS worker.

What is read, and what is not:
- Portfolio site: schema.org Person / VideoObject JSON-LD, meta description, outbound links, sitemap lastmod.
- GitHub: the public REST API (profile, repositories, recent public events). No token needed for one refresh a day.
- LeetCode: the public GraphQL endpoint the profile page uses (solved counts, ranking, recent accepted).
- LinkedIn, Instagram, X, Facebook, YouTube...: shown as links only. They cannot be read without signing in, and
  this service never asks for those passwords.
Each source is independent: if one fails, its previous data is kept and the failure is reported.
"""
from __future__ import annotations

import asyncio
import html
import json
import logging
import re
from datetime import UTC, datetime, timedelta
from urllib.parse import urljoin, urlparse

import httpx
from sqlalchemy.orm import Session

from ..models import Memory, OwnerProfile, dumps, iso, loads
from ..tools.web import USER_AGENT, check_url, safe_get

log = logging.getLogger(__name__)

REFRESH_EVERY = timedelta(hours=24)
MAX_CHANGES = 60
PROFILE_MEMORY_KIND = "profile"  # the one Memory row this feature owns (replaced on every refresh)

# network -> (label, host suffixes, how a handle is taken from the URL path)
NETWORKS = {
    "github": ("GitHub", ("github.com",)),
    "linkedin": ("LinkedIn", ("linkedin.com",)),
    "instagram": ("Instagram", ("instagram.com",)),
    "leetcode": ("LeetCode", ("leetcode.com",)),
    "x": ("X (Twitter)", ("x.com", "twitter.com")),
    "facebook": ("Facebook", ("facebook.com", "fb.com")),
    "youtube": ("YouTube", ("youtube.com", "youtu.be")),
    "whatsapp": ("WhatsApp", ("wa.me", "whatsapp.com")),
    "telegram": ("Telegram", ("t.me", "telegram.me")),
    "medium": ("Medium", ("medium.com",)),
    "devto": ("DEV", ("dev.to",)),
    "kaggle": ("Kaggle", ("kaggle.com",)),
    "hackerrank": ("HackerRank", ("hackerrank.com",)),
    "codechef": ("CodeChef", ("codechef.com",)),
    "stackoverflow": ("Stack Overflow", ("stackoverflow.com",)),
}
LIVE = {"github", "leetcode"}  # networks whose public data is read; the rest are links only


class SourceError(Exception):
    pass


# ------------------------------------------------------------------ portfolio site
def _ld_blocks(raw: str) -> list[dict]:
    out: list[dict] = []
    for m in re.finditer(r'<script[^>]+type=["\']application/ld\+json["\'][^>]*>(.*?)</script>', raw, re.I | re.S):
        try:
            doc = json.loads(m.group(1))
        except ValueError:
            continue
        items = doc if isinstance(doc, list) else doc.get("@graph", [doc]) if isinstance(doc, dict) else []
        out.extend(x for x in items if isinstance(x, dict))
    return out


def _txt(v) -> str:
    if isinstance(v, dict):
        return str(v.get("name") or v.get("url") or "")
    if isinstance(v, list):
        return ", ".join(_txt(x) for x in v if x)
    return str(v or "")


def _place(v) -> str:
    if not isinstance(v, dict):
        return _txt(v)
    return ", ".join(x for x in (v.get("addressLocality"), v.get("addressRegion"), v.get("addressCountry")) if x)


def _meta(raw: str, name: str) -> str:
    m = re.search(rf'<meta[^>]+(?:name|property)=["\']{re.escape(name)}["\'][^>]+content=["\']([^"\']*)', raw, re.I)
    return html.unescape(m.group(1)).strip() if m else ""


# paths that are share buttons or app pages, not somebody's profile ("twitter.com/intent/tweet", "facebook.com/sharer")
NOT_PROFILES = {"intent", "share", "sharer", "sharer.php", "sharing", "shareArticle", "dialog", "home", "login",
                "signup", "search", "explore", "hashtag", "watch", "p", "reel", "status", "settings", "features"}


def classify(url: str) -> tuple[str, str] | None:
    """('github', 'Aamiruem') for a profile URL on a known network, else None (share links included)."""
    try:
        p = urlparse(url)
    except ValueError:
        return None
    host = (p.hostname or "").lower().removeprefix("www.").removeprefix("m.")
    parts = [x for x in p.path.split("/") if x]
    if parts and parts[0] in NOT_PROFILES:
        return None
    for key, (_label, hosts) in NETWORKS.items():
        if any(host == h or host.endswith("." + h) for h in hosts):
            if key == "whatsapp":
                return key, (parts[0] if parts else "")
            if key in ("linkedin",) and len(parts) >= 2 and parts[0] in ("in", "company"):
                return key, parts[1]
            if key == "leetcode" and parts[:1] == ["u"] and len(parts) >= 2:
                return key, parts[1]
            if key == "youtube" and parts and parts[0].startswith("@"):
                return key, parts[0]
            return key, (parts[0] if parts else "")
    return None


def parse_site(raw: str, url: str) -> dict:
    blocks = _ld_blocks(raw)
    person = next((b for b in blocks if b.get("@type") == "Person"), {})
    videos = sorted(
        (
            {"title": b.get("name", ""), "date": str(b.get("uploadDate", ""))[:10], "url": b.get("contentUrl", ""),
             "thumb": b.get("thumbnailUrl", ""), "about": b.get("description", "")}
            for b in blocks if b.get("@type") == "VideoObject"
        ),
        key=lambda v: v["date"], reverse=True,
    )
    links = {urljoin(url, html.unescape(h)) for h in re.findall(r'href=["\']([^"\'#]+)["\']', raw, re.I)}
    links |= {x for x in person.get("sameAs", []) if isinstance(x, str)}
    socials: dict[str, dict] = {}
    for link in sorted(links):
        hit = classify(link)
        if not hit:
            continue
        key, handle = hit
        if key == "github" and handle and "/" in urlparse(link).path.strip("/"):
            continue  # a repository link, not the profile
        if key not in socials or (handle and len(link) < len(socials[key]["url"])):
            socials[key] = {"network": key, "label": NETWORKS[key][0], "handle": handle, "url": link.split("?")[0]
                            if key != "whatsapp" else f"https://wa.me/{handle}"}
    repos = sorted({lk.rstrip("/").split("/tree/")[0] for lk in links
                    if re.match(r"https://github\.com/[^/]+/[^/?#]+", lk)})
    image = person.get("image")
    org = person.get("worksFor") or {}
    title = re.search(r"<title[^>]*>(.*?)</title>", raw, re.I | re.S)
    return {
        "url": url,
        "title": html.unescape(title.group(1)).strip() if title else "",
        "name": person.get("name") or _meta(raw, "author"),
        "headline": person.get("jobTitle", ""),
        "about": person.get("description") or _meta(raw, "description"),
        "summary": person.get("disambiguatingDescription", ""),
        "image": image.get("url") if isinstance(image, dict) else (image or _meta(raw, "og:image")),
        "email": person.get("email", ""),
        "phone": person.get("telephone", ""),
        "location": _place(person.get("address")),
        "works_for": _txt(org),
        "work_location": _place(org.get("address")) if isinstance(org, dict) else "",
        "education": _txt(person.get("alumniOf")),
        "languages": [_txt(x) for x in person.get("knowsLanguage", [])] if isinstance(
            person.get("knowsLanguage"), list) else [],
        "skills": [_txt(x) for x in person.get("knowsAbout", [])] if isinstance(person.get("knowsAbout"), list) else [],
        "also_known_as": person.get("alternateName", []) if isinstance(person.get("alternateName"), list) else [],
        "socials": list(socials.values()),
        "repos_linked": repos[:60],
        "videos": videos[:30],
    }


async def fetch_site(url: str) -> dict:
    try:
        r = await safe_get(url)
    except httpx.HTTPError as exc:
        raise SourceError(f"could not reach the site ({type(exc).__name__})") from exc
    except Exception as exc:  # ToolError: blocked or invalid address
        raise SourceError(str(exc)) from exc
    if r.status_code >= 400:
        raise SourceError(f"the site answered HTTP {r.status_code}")
    data = parse_site(r.text, str(r.url))
    try:  # the sitemap tells when the site itself was last updated
        sm = await safe_get(urljoin(url, "/sitemap.xml"))
        dates = re.findall(r"<lastmod>([^<]+)</lastmod>", sm.text) if sm.status_code < 400 else []
        data["site_updated"] = max(d[:10] for d in dates) if dates else ""
        data["pages"] = re.findall(r"<loc>([^<]+)</loc>", sm.text)[:30] if sm.status_code < 400 else []
    except Exception:  # noqa: BLE001 - optional
        data.setdefault("site_updated", "")
        data.setdefault("pages", [])
    return data


# ------------------------------------------------------------------ GitHub
async def _gh(client: httpx.AsyncClient, path: str):
    r = await client.get(f"https://api.github.com{path}")
    if r.status_code == 404:
        raise SourceError("GitHub user not found")
    if r.status_code in (403, 429):
        raise SourceError("GitHub rate limit reached, will retry on the next refresh")
    if r.status_code >= 400:
        raise SourceError(f"GitHub answered HTTP {r.status_code}")
    return r.json()


def _event_detail(kind: str, p: dict) -> str:
    if kind == "Push":  # GitHub's public feed often omits the commit count now
        n = p.get("size") or len(p.get("commits") or [])
        branch = str(p.get("ref") or "").removeprefix("refs/heads/")
        return (f"pushed {n} commit{'s' if n != 1 else ''}" if n else "pushed code") + (f" to {branch}" if branch else "")
    if kind == "Create":
        return f"created {p.get('ref_type', '')} {p.get('ref') or ''}".strip()
    if kind in ("PullRequest", "Issues"):
        return f"{p.get('action', '')} {'pull request' if kind == 'PullRequest' else 'issue'}"
    if kind == "Release":
        return f"released {(p.get('release') or {}).get('tag_name') or ''}"
    return {"Watch": "starred", "Fork": "forked"}.get(kind, kind.lower())


async def fetch_github(user: str) -> dict:
    if not re.fullmatch(r"[A-Za-z0-9-]{1,39}", user or ""):
        raise SourceError("no valid GitHub username")
    headers = {"Accept": "application/vnd.github+json", "User-Agent": USER_AGENT}
    async with httpx.AsyncClient(timeout=20, headers=headers) as c:
        prof, repos, events = await asyncio.gather(
            _gh(c, f"/users/{user}"),
            _gh(c, f"/users/{user}/repos?per_page=100&sort=pushed"),
            _gh(c, f"/users/{user}/events/public?per_page=60"),
        )
    own = [r for r in repos if not r.get("fork")]
    week = datetime.now(UTC) - timedelta(days=7)
    recent = []
    for e in events:
        when = e.get("created_at", "")
        repo = (e.get("repo") or {}).get("name", "")
        kind = e.get("type", "").removesuffix("Event")
        detail = _event_detail(kind, e.get("payload") or {})
        recent.append({"type": kind, "repo": repo, "detail": detail, "at": when})
    langs: dict[str, int] = {}
    for r in own:
        if r.get("language"):
            langs[r["language"]] = langs.get(r["language"], 0) + 1
    return {
        "user": prof.get("login", user),
        "name": prof.get("name") or "",
        "bio": prof.get("bio") or "",
        "avatar": prof.get("avatar_url", ""),
        "url": prof.get("html_url", f"https://github.com/{user}"),
        "blog": prof.get("blog") or "",
        "company": prof.get("company") or "",
        "location": prof.get("location") or "",
        "followers": prof.get("followers", 0),
        "following": prof.get("following", 0),
        "public_repos": prof.get("public_repos", 0),
        "stars": sum(r.get("stargazers_count", 0) for r in own),
        "languages": sorted(langs.items(), key=lambda kv: -kv[1])[:8],
        "repos": [
            {"name": r["name"], "url": r["html_url"], "description": r.get("description") or "",
             "language": r.get("language") or "", "stars": r.get("stargazers_count", 0), "forks": r.get("forks_count", 0),
             "homepage": r.get("homepage") or "", "pushed_at": r.get("pushed_at", ""), "created_at": r.get("created_at", "")}
            for r in own
        ][:100],
        "events_7d": sum(1 for x in recent if x["at"] and datetime.fromisoformat(x["at"].replace("Z", "+00:00")) >= week),
        "recent": recent[:20],
    }


# ------------------------------------------------------------------ LeetCode
LEETCODE_QUERY = """query p($u: String!, $n: Int!) {
  matchedUser(username: $u) {
    username
    profile { realName ranking reputation }
    submitStatsGlobal { acSubmissionNum { difficulty count } }
  }
  allQuestionsCount { difficulty count }
  recentAcSubmissionList(username: $u, limit: $n) { title titleSlug timestamp }
}"""


async def fetch_leetcode(user: str) -> dict:
    if not re.fullmatch(r"[A-Za-z0-9_.-]{1,40}", user or ""):
        raise SourceError("no valid LeetCode username")
    headers = {"User-Agent": USER_AGENT, "Referer": f"https://leetcode.com/u/{user}/", "Content-Type": "application/json"}
    try:
        async with httpx.AsyncClient(timeout=20, headers=headers) as c:
            r = await c.post("https://leetcode.com/graphql", json={"query": LEETCODE_QUERY,
                                                                    "variables": {"u": user, "n": 10}})
    except httpx.HTTPError as exc:
        raise SourceError(f"could not reach LeetCode ({type(exc).__name__})") from exc
    if r.status_code >= 400:
        raise SourceError(f"LeetCode answered HTTP {r.status_code}")
    d = (r.json() or {}).get("data") or {}
    mu = d.get("matchedUser")
    if not mu:
        raise SourceError("LeetCode user not found")
    solved = {x["difficulty"]: x["count"] for x in mu["submitStatsGlobal"]["acSubmissionNum"]}
    total = {x["difficulty"]: x["count"] for x in d.get("allQuestionsCount") or []}
    return {
        "user": mu["username"],
        "url": f"https://leetcode.com/u/{mu['username']}/",
        "ranking": (mu.get("profile") or {}).get("ranking"),
        "solved": solved.get("All", 0),
        "easy": solved.get("Easy", 0),
        "medium": solved.get("Medium", 0),
        "hard": solved.get("Hard", 0),
        "totals": total,
        "recent": [
            {"title": x["title"], "url": f"https://leetcode.com/problems/{x['titleSlug']}/",
             "at": datetime.fromtimestamp(int(x["timestamp"]), UTC).isoformat()}
            for x in d.get("recentAcSubmissionList") or []
        ],
    }


# ------------------------------------------------------------------ diff + memory
def diff(old: dict, new: dict) -> list[str]:
    """Human-readable changes between two snapshots. Empty on the first refresh (nothing to compare)."""
    out: list[str] = []
    os_, ns = old.get("site") or {}, new.get("site") or {}
    if os_ and ns:
        for key, label in (("headline", "Headline"), ("works_for", "Employer"), ("location", "Location"),
                           ("email", "Email"), ("phone", "Phone")):
            if os_.get(key) and ns.get(key) and os_[key] != ns[key]:
                out.append(f"{label} changed: {os_[key]} → {ns[key]}")
        if ns.get("site_updated") and os_.get("site_updated") and ns["site_updated"] > os_["site_updated"]:
            out.append(f"Your portfolio site was updated ({ns['site_updated']})")
        seen = {v["url"] for v in os_.get("videos", [])}
        out += [f"New video on your site: {v['title']}" for v in ns.get("videos", []) if v["url"] not in seen]
        added = set(ns.get("skills", [])) - set(os_.get("skills", []))
        if added:
            out.append("New skills listed: " + ", ".join(sorted(added)))
        nets = {s["network"] for s in ns.get("socials", [])} - {s["network"] for s in os_.get("socials", [])}
        out += [f"New profile linked: {NETWORKS[n][0]}" for n in sorted(nets)]
    og, ng = old.get("github") or {}, new.get("github") or {}
    if og and ng:
        names = {r["name"] for r in og.get("repos", [])}
        out += [f"New GitHub repository: {r['name']}" for r in ng.get("repos", []) if r["name"] not in names]
        pushed = {r["name"]: r.get("pushed_at") for r in og.get("repos", [])}
        upd = [r["name"] for r in ng.get("repos", []) if r["name"] in pushed and r.get("pushed_at") != pushed[r["name"]]]
        if upd:
            out.append(f"Code pushed to {len(upd)} repo{'s' if len(upd) != 1 else ''}: {', '.join(upd[:5])}")
        for key, label in (("followers", "GitHub followers"), ("stars", "GitHub stars")):
            if ng.get(key, 0) != og.get(key, 0):
                out.append(f"{label}: {og.get(key, 0)} → {ng.get(key, 0)}")
    ol, nl = old.get("leetcode") or {}, new.get("leetcode") or {}
    if ol and nl and nl.get("solved", 0) != ol.get("solved", 0):
        delta = nl["solved"] - ol.get("solved", 0)
        out.append(f"LeetCode: {'+' if delta > 0 else ''}{delta} solved (total {nl['solved']})")
    return out


def summary_text(data: dict) -> str:
    """One compact paragraph for JARVIS and the agents: who the user is, from their own public profile."""
    s, g, lc = data.get("site") or {}, data.get("github") or {}, data.get("leetcode") or {}
    bits = []
    if s.get("name"):
        bits.append(f"The user is {s['name']}" + (f", {s['headline']}" if s.get("headline") else "") + ".")
    if s.get("works_for"):
        bits.append(f"Works at {s['works_for']}" + (f" ({s['work_location']})" if s.get("work_location") else "") + ".")
    if s.get("education"):
        bits.append(f"Studied at {s['education']}.")
    if s.get("summary") or s.get("about"):
        bits.append(s.get("summary") or s.get("about"))
    if s.get("skills"):
        bits.append("Skills: " + ", ".join(s["skills"][:14]) + ".")
    if s.get("languages"):
        bits.append("Speaks " + ", ".join(s["languages"]) + ".")
    if s.get("url"):
        bits.append(f"Portfolio: {s['url']}.")
    nets = [f"{x['label']} {x['url']}" for x in data.get("socials", []) if x["network"] != "whatsapp"]
    if nets:
        bits.append("Profiles: " + "; ".join(nets) + ".")
    if g:
        top = ", ".join(r["name"] for r in sorted(g.get("repos", []), key=lambda r: r.get("pushed_at", ""),
                                                  reverse=True)[:6])
        bits.append(f"GitHub {g['user']}: {g.get('public_repos', 0)} public repos, {g.get('followers', 0)} followers"
                    + (f"; recently active in {top}" if top else "") + ".")
    if lc:
        bits.append(f"LeetCode {lc['user']}: {lc['solved']} problems solved (easy {lc['easy']}, medium {lc['medium']},"
                    f" hard {lc['hard']}).")
    return " ".join(bits)[:1800]


def _sync_memory(db: Session, p: OwnerProfile, data: dict) -> None:
    rows = db.query(Memory).filter(Memory.user_id == p.user_id, Memory.kind == PROFILE_MEMORY_KIND).all()
    text = summary_text(data) if p.share_with_jarvis else ""
    if not text:
        for r in rows:
            db.delete(r)
        return
    if rows:
        rows[0].content = text
        for r in rows[1:]:
            db.delete(r)
    else:
        db.add(Memory(user_id=p.user_id, kind=PROFILE_MEMORY_KIND, content=text))


# ------------------------------------------------------------------ refresh
def socials_of(site: dict, p: OwnerProfile, gh: dict | None, lc: dict | None) -> list[dict]:
    items = {s["network"]: dict(s) for s in site.get("socials", [])}
    if p.github_user and "github" not in items:
        items["github"] = {"network": "github", "label": "GitHub", "handle": p.github_user,
                           "url": f"https://github.com/{p.github_user}"}
    if p.leetcode_user and "leetcode" not in items:
        items["leetcode"] = {"network": "leetcode", "label": "LeetCode", "handle": p.leetcode_user,
                             "url": f"https://leetcode.com/u/{p.leetcode_user}/"}
    for key, it in items.items():
        it["live"] = key in LIVE
        if key == "github" and gh:
            it["stats"] = f"{gh['public_repos']} repos · {gh['followers']} followers · {gh['stars']} stars"
        elif key == "leetcode" and lc:
            it["stats"] = f"{lc['solved']} solved" + (f" · rank {lc['ranking']:,}" if lc.get("ranking") else "")
        elif key == "whatsapp":
            it["stats"] = "Chat link"
        elif not it["live"]:
            it["stats"] = "Link only: needs sign-in to read"
    order = list(NETWORKS)
    return sorted(items.values(), key=lambda x: order.index(x["network"]) if x["network"] in order else 99)


async def refresh(db: Session, p: OwnerProfile) -> dict:
    """Read every source, keep the last good data for any that fail, diff, store, update JARVIS memory."""
    from ..services.notifications import notify

    old = loads(p.data, {}) or {}
    status: dict[str, str] = {}
    site = old.get("site") or {}
    if p.site_url:
        try:
            site = await fetch_site(p.site_url)
            status["site"] = "ok"
        except SourceError as exc:
            status["site"] = str(exc)
    detected = {s["network"]: s["handle"] for s in site.get("socials", [])}
    gh_user = p.github_user or detected.get("github", "")
    lc_user = p.leetcode_user or detected.get("leetcode", "")

    async def run(name: str, fn, arg):
        if not arg:
            return name, None, "not set"
        try:
            return name, await fn(arg), "ok"
        except SourceError as exc:
            return name, None, str(exc)
        except Exception as exc:  # noqa: BLE001 - one source never breaks the others
            log.warning("profile %s refresh failed: %s", name, exc)
            return name, None, f"failed ({type(exc).__name__})"

    results = await asyncio.gather(run("github", fetch_github, gh_user), run("leetcode", fetch_leetcode, lc_user))
    new = {"site": site}
    for name, value, st in results:
        status[name] = st
        new[name] = value if value is not None else (old.get(name) or {})
    new["socials"] = socials_of(site, p, new.get("github") or None, new.get("leetcode") or None)
    new["detected"] = {"github": detected.get("github", ""), "leetcode": detected.get("leetcode", "")}

    now = datetime.now(UTC)
    found = diff(old, new) if old else []
    if found:
        changes = loads(p.changes, []) or []
        changes = [{"at": now.isoformat(), "items": found}, *changes][:MAX_CHANGES]
        p.changes = dumps(changes)
    p.data = dumps(new)
    p.status = dumps(status)[:500]
    p.last_synced = now
    p.updated_at = now
    _sync_memory(db, p, new)
    db.commit()
    if found:
        notify(db, p.user_id, "profile.changed", "Your profile changed",
               " · ".join(found)[:1000], "/app/my-profile")
    return {"changes": found, "status": status}


def due(p: OwnerProfile, now: datetime | None = None) -> bool:
    if not p.daily or not (p.site_url or p.github_user or p.leetcode_user):
        return False
    if not p.last_synced:
        return True
    last = p.last_synced if p.last_synced.tzinfo else p.last_synced.replace(tzinfo=UTC)
    return (now or datetime.now(UTC)) - last >= REFRESH_EVERY


async def run_due_once(db: Session) -> int:
    n = 0
    for p in db.query(OwnerProfile).filter(OwnerProfile.daily.is_(True)).all():
        if due(p):
            try:
                await refresh(db, p)
                n += 1
            except Exception:  # noqa: BLE001
                db.rollback()
                log.exception("daily profile refresh failed")
    return n


def to_dict(p: OwnerProfile) -> dict:
    nxt = None
    if p.daily and p.last_synced:
        last = p.last_synced if p.last_synced.tzinfo else p.last_synced.replace(tzinfo=UTC)
        nxt = (last + REFRESH_EVERY).isoformat()
    return {
        "site_url": p.site_url,
        "github_user": p.github_user,
        "leetcode_user": p.leetcode_user,
        "daily": p.daily,
        "share_with_jarvis": p.share_with_jarvis,
        "data": loads(p.data, {}) or {},
        "changes": loads(p.changes, []) or [],
        "status": loads(p.status, {}) or {},
        "last_synced": iso(p.last_synced),
        "next_refresh": nxt,
        "memory": summary_text(loads(p.data, {}) or {}) if p.share_with_jarvis else "",
    }


def validate_url(url: str) -> str:
    url = (url or "").strip()
    if not url:
        return ""
    if not re.match(r"^https?://", url, re.I):
        url = "https://" + url
    check_url(url)  # raises ToolError for non-http(s), private or unresolvable hosts
    return url
