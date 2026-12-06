"""My public profile: parse a portfolio site, classify social links, diff daily snapshots, feed JARVIS memory."""
import asyncio
from datetime import UTC, datetime, timedelta

from conftest import make_user

from app.models import Memory, OwnerProfile
from app.services import profile_sync as ps

SITE = """<!doctype html><html><head><title>Asha Rao | ML Engineer</title>
<meta name="description" content="ML engineer portfolio">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[
 {"@type":"Person","name":"Asha Rao","jobTitle":"ML Engineer","description":"Builds ML systems.",
  "email":"asha@example.com","telephone":"+91-90000-00000",
  "address":{"addressLocality":"Pune","addressRegion":"MH","addressCountry":"IN"},
  "worksFor":{"@type":"Organization","name":"Acme AI","address":{"addressLocality":"Pune"}},
  "alumniOf":{"@type":"CollegeOrUniversity","name":"IIT Example"},
  "knowsLanguage":["English","Hindi"],"knowsAbout":["Python","RAG"],
  "image":{"@type":"ImageObject","url":"https://asha.example/me.webp"},
  "sameAs":["https://github.com/asharao","https://www.linkedin.com/in/asha-rao-1","https://leetcode.com/u/asha_r/"]},
 {"@type":"VideoObject","name":"Intro to RAG","uploadDate":"2026-10-01T09:00:00+05:30",
  "contentUrl":"https://asha.example/v/rag.mp4"}]}</script></head><body>
<a href="https://github.com/asharao/crop-model/tree/main">repo</a>
<a href="https://www.instagram.com/asha.codes/">ig</a>
<a href="https://twitter.com/intent/tweet?text=hi">share</a>
<a href="https://www.facebook.com/sharer/sharer.php?u=x">share</a>
<a href="https://wa.me/919000000000?text=Hello">whatsapp</a>
</body></html>"""


def test_site_parse_reads_person_videos_and_real_profiles_only():
    d = ps.parse_site(SITE, "https://asha.example/")
    assert d["name"] == "Asha Rao" and d["headline"] == "ML Engineer" and d["works_for"] == "Acme AI"
    assert d["location"] == "Pune, MH, IN" and d["education"] == "IIT Example" and d["skills"] == ["Python", "RAG"]
    assert d["videos"][0]["title"] == "Intro to RAG" and d["videos"][0]["date"] == "2026-10-01"
    nets = {s["network"]: s["handle"] for s in d["socials"]}
    # share buttons are not the person's profiles; a repo link is not the GitHub profile
    assert nets == {"github": "asharao", "linkedin": "asha-rao-1", "leetcode": "asha_r", "instagram": "asha.codes",
                    "whatsapp": "919000000000"}
    assert d["repos_linked"] == ["https://github.com/asharao/crop-model"]


def test_diff_reports_what_changed_and_nothing_on_identical_snapshots():
    old = {"site": {"headline": "ML Engineer", "site_updated": "2026-10-01", "videos": [], "skills": ["Python"],
                    "socials": []},
           "github": {"repos": [{"name": "a", "pushed_at": "1"}], "followers": 1, "stars": 2},
           "leetcode": {"solved": 10}}
    assert ps.diff(old, old) == []
    new = {"site": {"headline": "Senior ML Engineer", "site_updated": "2026-10-05",
                    "videos": [{"title": "New talk", "url": "u1"}], "skills": ["Python", "RAG"],
                    "socials": [{"network": "github"}]},
           "github": {"repos": [{"name": "a", "pushed_at": "2"}, {"name": "b", "pushed_at": "3"}], "followers": 3,
                      "stars": 2},
           "leetcode": {"solved": 13}}
    found = ps.diff(old, new)
    assert "Headline changed: ML Engineer → Senior ML Engineer" in found
    assert "Your portfolio site was updated (2026-10-05)" in found
    assert "New video on your site: New talk" in found and "New skills listed: RAG" in found
    assert "New GitHub repository: b" in found and "Code pushed to 1 repo: a" in found
    assert "GitHub followers: 1 → 3" in found and "LeetCode: +3 solved (total 13)" in found
    assert "New profile linked: GitHub" in found


def _fake_sources(monkeypatch, followers=1):
    async def site(url):
        return ps.parse_site(SITE, url)

    async def github(user):
        assert user == "asharao"  # detected from the site's links
        return {"user": user, "public_repos": 3, "followers": followers, "stars": 4, "url": "https://github.com/asharao",
                "repos": [{"name": "crop-model", "pushed_at": "2026-10-01"}], "recent": [], "languages": []}

    async def leetcode(user):
        raise ps.SourceError("LeetCode user not found")

    monkeypatch.setattr(ps, "fetch_site", site)
    monkeypatch.setattr(ps, "fetch_github", github)
    monkeypatch.setattr(ps, "fetch_leetcode", leetcode)
    monkeypatch.setattr(ps, "validate_url", lambda u: u)


def test_setup_refresh_memory_and_privacy(client, user, db, monkeypatch):
    _fake_sources(monkeypatch)
    h = user["headers"]
    assert client.get("/api/me/profile", headers=h).json()["configured"] is False
    assert client.put("/api/me/profile", json={"site_url": ""}, headers=h).status_code == 400
    r = client.put("/api/me/profile", json={"site_url": "https://asha.example/"}, headers=h)
    assert r.status_code == 200, r.text
    p = r.json()
    assert p["data"]["site"]["name"] == "Asha Rao" and p["data"]["github"]["followers"] == 1
    assert p["status"] == {"site": "ok", "github": "ok", "leetcode": "LeetCode user not found"}
    socials = {s["network"]: s for s in p["data"]["socials"]}
    assert socials["github"]["live"] and "3 repos" in socials["github"]["stats"]
    assert socials["linkedin"]["live"] is False and "sign-in" in socials["linkedin"]["stats"]
    assert p["changes"] == [] and p["next_refresh"]  # first refresh: a baseline, nothing to compare yet
    mem = db.query(Memory).filter(Memory.user_id == user["user"]["id"], Memory.kind == "profile").all()
    assert len(mem) == 1 and "Asha Rao" in mem[0].content and "Acme AI" in mem[0].content

    # the next refresh finds a change, records it once, and keeps exactly one memory row
    _fake_sources(monkeypatch, followers=5)
    r = client.post("/api/me/profile/refresh", headers=h).json()
    assert r["result"]["changes"] == ["GitHub followers: 1 → 5"]
    assert r["changes"][0]["items"] == ["GitHub followers: 1 → 5"]
    db.expire_all()
    assert db.query(Memory).filter(Memory.user_id == user["user"]["id"], Memory.kind == "profile").count() == 1

    # another user sees nothing of it
    other = make_user(client)["headers"]
    assert client.get("/api/me/profile", headers=other).json()["configured"] is False
    assert client.post("/api/me/profile/refresh", headers=other).status_code == 404

    # turning JARVIS sharing off removes the memory; removing the profile deletes everything
    client.put("/api/me/profile", json={"site_url": "https://asha.example/", "share_with_jarvis": False}, headers=h)
    db.expire_all()
    assert db.query(Memory).filter(Memory.user_id == user["user"]["id"], Memory.kind == "profile").count() == 0
    assert client.delete("/api/me/profile", headers=h).json() == {"ok": True}
    assert client.get("/api/me/profile", headers=h).json()["configured"] is False


def test_daily_refresh_runs_only_when_due(client, db, monkeypatch):
    _fake_sources(monkeypatch)
    u = make_user(client)["user"]["id"]
    p = OwnerProfile(user_id=u, site_url="https://asha.example/", daily=True)
    db.add(p)
    db.commit()
    assert ps.due(p)
    assert asyncio.run(ps.run_due_once(db)) >= 1
    db.refresh(p)
    assert p.last_synced and not ps.due(p)
    p.last_synced = datetime.now(UTC) - timedelta(hours=25)
    db.commit()
    assert ps.due(p)
    p.daily = False
    assert not ps.due(p)


def test_urls_and_usernames_are_validated(client, user):
    h = user["headers"]
    bad = client.put("/api/me/profile", json={"site_url": "http://127.0.0.1:8000/"}, headers=h)
    assert bad.status_code == 400 and "private" in bad.json()["detail"]
    assert client.put("/api/me/profile", json={"github_user": "bad/name"}, headers=h).status_code == 422
