"""Skills in the agentskills.io format used by OpenJarvis: a SKILL.md file with YAML front matter
(`name`, `description`) and markdown instructions. JARVIS adds a skill's instructions to its prompt when the request
matches it. Skills are instructions only — any scripts bundled with a skill are never downloaded or executed."""

import re
from urllib.parse import urlparse

import httpx

from ..tools.web import check_url

MAX_SKILL_BYTES = 60_000
BUILTIN = [
    {
        "name": "concise-briefer",
        "description": "Summaries, briefings, TL;DR, explain briefly, short answers",
        "body": "Lead with the answer in one sentence. Then at most 4 bullets. No preamble, no filler.",
    },
    {
        "name": "step-by-step-tutor",
        "description": "Teach, explain how, tutorial, learn, step by step, beginner",
        "body": "Explain in numbered steps. Define each new term once. End with a 1-line check-your-understanding question.",
    },
    {
        "name": "code-reviewer",
        "description": "Review code, find bugs, refactor, python, javascript, sql, security",
        "body": "List concrete issues ordered by severity with the exact line or construct, then show the corrected code.",
    },
    {
        "name": "hinglish-friendly",
        "description": "Hindi, Hinglish, hindi mein, samjhao, batao, kya hai",
        "body": "Reply in simple Hinglish (Hindi in Latin script mixed with English technical words).",
    },
]


class SkillError(ValueError):
    pass


def parse_skill(text: str) -> dict:
    """Parse SKILL.md: front matter between --- lines with name/description, body after it."""
    m = re.match(r"^﻿?---\s*\n(.*?)\n---\s*\n?(.*)$", text, re.S)
    if not m:
        raise SkillError("Not a SKILL.md file: it must start with front matter (--- name: … description: … ---).")
    meta: dict[str, str] = {}
    for line in m.group(1).splitlines():
        kv = re.match(r"^([A-Za-z_][\w-]*)\s*:\s*(.*)$", line)
        if kv:
            meta[kv.group(1).lower()] = kv.group(2).strip().strip("'\"")
    name = re.sub(r"[^a-z0-9-]+", "-", meta.get("name", "").lower()).strip("-")[:80]
    if not name or not meta.get("description"):
        raise SkillError("SKILL.md front matter needs both 'name' and 'description'.")
    body = m.group(2).strip()
    if not body:
        raise SkillError("SKILL.md has no instructions after the front matter.")
    return {"name": name, "description": meta["description"][:500], "body": body[:20000]}


def raw_url(url: str) -> str:
    """github.com/<o>/<r>/(blob|tree)/<ref>/<path> -> raw.githubusercontent.com URL of the SKILL.md."""
    u = urlparse(url.strip())
    if u.scheme != "https":
        raise SkillError("Use an https:// URL.")
    if u.hostname == "raw.githubusercontent.com":
        return url.strip()
    if u.hostname != "github.com":
        raise SkillError("Skills can be installed from github.com or raw.githubusercontent.com URLs.")
    parts = [p for p in u.path.split("/") if p]
    if len(parts) < 2:
        raise SkillError("Expected https://github.com/<owner>/<repo>/…")
    owner, repo, rest = parts[0], parts[1], parts[2:]
    if rest and rest[0] in ("blob", "tree") and len(rest) >= 2:
        ref, path = rest[1], "/".join(rest[2:])
    else:
        ref, path = "HEAD", "/".join(rest)
    if not path.lower().endswith("skill.md"):
        path = f"{path}/SKILL.md" if path else "SKILL.md"
    return f"https://raw.githubusercontent.com/{owner}/{repo}/{ref}/{path}"


def fetch_skill(url: str) -> dict:
    raw = raw_url(url)
    check_url(raw)
    try:
        r = httpx.get(raw, timeout=15, follow_redirects=False, headers={"User-Agent": "AAMIR-AI-Jarvis/1.0"})
    except httpx.HTTPError as exc:
        raise SkillError(f"Could not download {raw}: {exc}") from exc
    if r.status_code == 404:
        raise SkillError(f"No SKILL.md at {raw}. Point to the skill folder or its SKILL.md.")
    if r.status_code != 200:
        raise SkillError(f"GitHub answered HTTP {r.status_code} for {raw}.")
    if len(r.content) > MAX_SKILL_BYTES:
        raise SkillError("SKILL.md is larger than 60 KB.")
    return {**parse_skill(r.text), "source": raw}


_WORD = re.compile(r"[a-z0-9]{3,}")
_STOP = {"the", "and", "for", "with", "you", "your", "this", "that", "what", "how", "are", "use", "when", "from"}


def match(skills: list, query: str, limit: int = 2) -> list:
    """Pick enabled skills whose name/description share the most words with the query."""
    q = {w for w in _WORD.findall(query.lower()) if w not in _STOP}
    scored = []
    for s in skills:
        if not getattr(s, "enabled", True):
            continue
        words = {w for w in _WORD.findall(f"{s.name.replace('-', ' ')} {s.description}".lower()) if w not in _STOP}
        score = len(q & words)
        if score:
            scored.append((score, s))
    scored.sort(key=lambda x: -x[0])
    return [s for _, s in scored[:limit]]
