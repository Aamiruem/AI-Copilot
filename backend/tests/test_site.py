"""Public website API (blog, contact, facts) and the Open-Meteo weather tool."""
import httpx
import pytest
from conftest import make_user

from app.config import settings
from app.models import ContactMessage, Notification, User
from app.tools import weather
from app.tools.base import ToolError


def admin(client, db):
    u = make_user(client)
    db.get(User, u["user"]["id"]).role = "admin"
    db.commit()
    return u


def test_seed_post_and_public_listing(client):
    r = client.get("/api/site/posts")
    assert r.status_code == 200
    body = r.json()
    assert body["total"] >= 1 and any(p["slug"] == "introducing-aamir-ai" for p in body["items"])
    assert "body" not in body["items"][0]  # listing stays light
    post = client.get("/api/site/posts/introducing-aamir-ai").json()
    assert "ten visible steps" in post["body"] and post["reading_minutes"] >= 1
    assert client.get("/api/site/posts/does-not-exist").status_code == 404


def test_facts_are_real_counts(client):
    from app.agents import AGENTS
    from app.tools import REGISTRY

    f = client.get("/api/site/facts").json()
    assert f["agents"] == len(AGENTS) and f["tools"] == len(REGISTRY) and "Hindi" in f["languages"]


def test_admin_post_lifecycle_drafts_are_private(client, db):
    a = admin(client, db)
    h = a["headers"]
    draft = client.post("/api/admin/posts", headers=h, json={"title": "Draft: Roadmap 2027", "body": "short"}).json()
    assert draft["status"] == "draft" and draft["slug"] == "draft-roadmap-2027"
    assert client.get(f"/api/site/posts/{draft['slug']}").status_code == 404  # drafts are not public
    bad = client.put(f"/api/admin/posts/{draft['id']}", headers=h,
                     json={"title": "Draft: Roadmap 2027", "body": "too short", "status": "published"})
    assert bad.status_code == 422
    body = "A long enough article body that explains the roadmap in detail for our readers. " * 2
    pub = client.put(f"/api/admin/posts/{draft['id']}", headers=h, json={
        "title": "Roadmap 2027", "slug": "roadmap-2027", "body": body, "tags": ["Roadmap", "roadmap", "AI"],
        "status": "published"}).json()
    assert pub["status"] == "published" and pub["published_at"] and pub["tags"] == ["roadmap", "ai"]
    assert client.get("/api/site/posts?tag=roadmap").json()["total"] >= 1
    assert client.get("/api/site/posts?q=Roadmap 2027").json()["total"] >= 1
    clash = client.post("/api/admin/posts", headers=h, json={"title": "Roadmap 2027", "body": body})
    assert clash.status_code == 409
    plain = make_user(client)
    assert client.get("/api/admin/posts", headers=plain["headers"]).status_code == 403
    assert client.delete(f"/api/admin/posts/{draft['id']}", headers=h).status_code == 200


def test_pagination(client, db):
    a = admin(client, db)
    body = "Pagination test article body with enough characters to publish it properly. " * 2
    for i in range(3):
        client.post("/api/admin/posts", headers=a["headers"],
                    json={"title": f"Paging post {i}", "body": body, "status": "published", "tags": ["paging"]})
    page1 = client.get("/api/site/posts?tag=paging&page_size=2&page=1").json()
    page2 = client.get("/api/site/posts?tag=paging&page_size=2&page=2").json()
    assert page1["pages"] == 2 and len(page1["items"]) == 2 and len(page2["items"]) == 1
    assert {p["slug"] for p in page1["items"]}.isdisjoint({p["slug"] for p in page2["items"]})


def test_contact_form_saves_notifies_and_blocks_bots(client, db):
    a = admin(client, db)
    msg = {"name": "Ravi Kumar", "email": "Ravi@Example.com", "topic": "sales",
           "message": "We want AI voice support for our store."}
    r = client.post("/api/site/contact", json=msg)
    assert r.status_code == 201 and r.json()["id"]
    saved = db.get(ContactMessage, r.json()["id"])
    assert saved.email == "ravi@example.com" and saved.ip_hash and "testclient" not in saved.ip_hash
    assert db.query(Notification).filter(Notification.user_id == a["user"]["id"],
                                         Notification.kind == "site.contact").count() >= 1
    bot = client.post("/api/site/contact", json={**msg, "website": "http://spam.example"})
    assert bot.status_code == 201 and "id" not in bot.json()  # accepted silently, nothing stored
    assert client.post("/api/site/contact", json={**msg, "email": "not-an-email"}).status_code == 422
    inbox = client.get("/api/admin/contact?status=new", headers=a["headers"]).json()
    assert any(m["id"] == saved.id for m in inbox["items"]) and inbox["counts"]["new"] >= 1
    assert client.patch(f"/api/admin/contact/{saved.id}", headers=a["headers"],
                        json={"status": "replied"}).json()["status"] == "replied"


def test_portfolio_contact_keeps_subject_and_project_type(client, db):
    r = client.post("/api/site/contact", json={
        "name": "Neha Sharma", "email": "neha@example.com", "topic": "portfolio", "subject": "ML dashboard",
        "project_type": "Data analytics / dashboard", "message": "Could you build a sales forecast dashboard?"})
    assert r.status_code == 201
    saved = db.get(ContactMessage, r.json()["id"])
    assert saved.topic == "portfolio"
    assert saved.message.startswith("Subject: ML dashboard\nProject type: Data analytics / dashboard\n\n")
    assert saved.message.endswith("sales forecast dashboard?")


# ------------------------------------------------------------------------ weather tool
@pytest.fixture()
def open_meteo(monkeypatch):
    calls = []

    async def handler(request: httpx.Request):
        calls.append(str(request.url))
        if "geocoding" in request.url.host:
            name = request.url.params.get("name")
            if name == "Nowhereville":
                return httpx.Response(200, json={})
            return httpx.Response(200, json={"results": [{"name": "Pune", "admin1": "Maharashtra", "country": "India",
                                                          "latitude": 18.52, "longitude": 73.86}]})
        return httpx.Response(200, json={
            "current": {"time": "2026-11-29T14:00", "temperature_2m": 29.1, "apparent_temperature": 30.2,
                        "relative_humidity_2m": 41, "weather_code": 1, "wind_speed_10m": 9.4},
            "daily": {"time": ["2026-11-29", "2026-11-30", "2026-12-01"], "weather_code": [1, 3, 61],
                      "temperature_2m_max": [31, 30, 27], "temperature_2m_min": [17, 18, 19],
                      "precipitation_probability_max": [0, 10, 70]}})

    monkeypatch.setattr(weather, "TRANSPORT", httpx.MockTransport(handler))
    weather._CACHE.clear()
    return calls


async def test_weather_tool_formats_caches_and_credits(open_meteo):
    out = await weather.get_weather(None, "Pune")
    assert "Pune, Maharashtra, India" in out and "29.1°C" in out and "mainly clear" in out
    assert "2026-12-01: 19–27°C, light rain, rain chance 70%" in out and "Open-Meteo.com (CC BY 4.0)" in out
    await weather.get_weather(None, "pune")
    assert len(open_meteo) == 2, "the second request is served from the 15-minute cache"
    assert "No place called" in await weather.get_weather(None, "Nowhereville")


async def test_weather_can_be_disabled(monkeypatch):
    monkeypatch.setattr(settings, "weather_enabled", False)
    with pytest.raises(ToolError):
        await weather.get_weather(None, "Pune")


def test_built_in_guides_fill_the_blog_and_posts_can_replace_them(client, db):
    from app import site_guides
    slugs = {p["slug"] for p in client.get("/api/site/posts?page_size=50").json()["items"]}
    assert {g["slug"] for g in site_guides.GUIDES} <= slugs
    guide = client.get("/api/site/posts/connect-a-free-gemini-key").json()
    assert guide["guide"] and guide["cover"] and "AI Models" in guide["body"]
    assert client.get("/api/site/posts?tag=voice").json()["total"] >= 1
    assert client.get("/api/site/posts?q=Ollama").json()["total"] >= 1
    a = admin(client, db)
    h = a["headers"]
    text = "Our own version of the Gemini guide, written for this team. " * 3
    post = client.post("/api/admin/posts", headers=h, json={"title": "Gemini draft", "body": text}).json()
    pub = client.put(f"/api/admin/posts/{post['id']}", headers=h, json={
        "title": "Connect a free Gemini key", "slug": "connect-a-free-gemini-key", "body": text,
        "status": "published"})
    assert pub.status_code == 200
    mine = client.get("/api/site/posts/connect-a-free-gemini-key").json()
    assert "guide" not in mine and "Our own version" in mine["body"]
    listed = [p for p in client.get("/api/site/posts?page_size=50").json()["items"]
              if p["slug"] == "connect-a-free-gemini-key"]
    assert len(listed) == 1 and "guide" not in listed[0]
