"""Social media studio: rules, approval routing, publishing + verification (mocked platform APIs), scheduling,
analytics, leads and tenant isolation."""
import asyncio
import json
from datetime import UTC, datetime, timedelta

import httpx
import pytest

from app.models import SocialAccount, SocialPost, SocialSandboxPost
from app.social import connectors, rules, service
from conftest import ScriptedProvider, make_user, text


# ------------------------------------------------------------------ helpers
def connect_sandbox(client, user, name="Test bench"):
    r = client.post("/api/social/accounts", headers=user["headers"],
                    json={"platform": "sandbox", "credentials": {"name": name}})
    assert r.status_code == 201, r.text
    return r.json()


def set_mode(client, user, mode, **extra):
    r = client.put("/api/social/settings", headers=user["headers"], json={"mode": mode, **extra})
    assert r.status_code == 200, r.text


def make_post(client, user, platform="sandbox", caption="Three things I check before shipping a FastAPI service: "
              "timeouts, migrations and health checks.", submit=True, **variant):
    r = client.post("/api/social/posts", headers=user["headers"], json={
        "title": variant.pop("title", "Shipping checklist"), "category": variant.pop("category", "educational"),
        "submit": submit, "media_id": variant.pop("media_id", None),
        "variants": [{"platform": platform, "caption": caption, "hashtags": ["FastAPI"], **variant}]})
    assert r.status_code == 201, r.text
    return r.json()[0]


def act(client, user, post_id, action, body=None, status=200):
    r = client.post(f"/api/social/posts/{post_id}/{action}", headers=user["headers"], json=body or {})
    assert r.status_code == status, r.text
    return r.json()


def add_account(db, user, platform, creds, handle="@me", external_id="ext-1"):
    a = SocialAccount(user_id=user["user"]["id"], platform=platform, label=platform, handle=handle,
                      external_id=external_id, status="connected")
    service._save_creds(a, creds)
    db.add(a)
    db.commit()
    return a


@pytest.fixture()
def mock_api(monkeypatch):
    """Route connector HTTP calls to a handler: handler(request) -> httpx.Response."""
    calls = []

    def install(handler):
        def wrapped(request: httpx.Request):
            calls.append(request)
            return handler(request)
        monkeypatch.setattr(connectors, "transport", httpx.MockTransport(wrapped))
        return calls

    yield install


# ------------------------------------------------------------------ rules
def test_x_counts_links_as_23_and_blocks_long_posts():
    long_url = "https://example.com/" + "a" * 200
    ok = rules.validate("x", "Short post " + long_url, [], "", "", 0)
    assert ok["ok"] and ok["length"] == len("Short post ") + 23
    bad = rules.validate("x", "x" * 281, [], "", "", 0)
    assert not bad["ok"] and "280" in bad["errors"][0]


def test_platform_rules_hashtags_media_and_quality():
    assert not rules.validate("instagram", "A caption", [], "", "", 0)["ok"]  # needs an image
    threads = rules.validate("threads", "Hello", ["a", "b"], "", "", 0)
    assert any("hashtags" in e for e in threads["errors"])
    q = rules.validate("linkedin", "Unlock the power of AI  today the the end", [], "", "", 0)
    joined = " ".join(q["warnings"])
    assert "Repeated word" in joined and "Double spaces" in joined and "Generic phrase" in joined
    assert rules.compose("Hi #AI", ["AI", "ML"], "https://x.dev") == "Hi #AI\n\nhttps://x.dev\n\n#ML"


def test_risk_flags_cover_pricing_claims_politics_and_avoid_list():
    codes = {f["code"] for f in rules.risk_flags("Only ₹999! Trusted by 50 clients. Vote for change in the election",
                                                 avoid=["crypto"])}
    assert {"pricing", "claim", "political"} <= codes
    assert rules.risk_flags("Learn crypto basics", avoid=["crypto"])[0]["code"] == "avoid"
    assert rules.risk_flags("A practical guide to Python decorators") == []
    # technical words are not business claims
    assert rules.risk_flags("Our API hung because one HTTP client had no timeout.") == []
    assert rules.risk_flags("Proud to serve 40+ clients")[0]["code"] == "claim"


def test_linkedin_escaping_utm_and_text_matching():
    out = connectors.linkedin_text("Use (RAG) with #AI_ML [now]")
    assert "\\(RAG\\)" in out and "{hashtag|\\#|AI_ML}" in out and "\\[now\\]" in out
    url = rules.with_utm("https://site.dev/page?a=1", "linkedin", "abc")
    assert "utm_source=linkedin" in url and "utm_medium=social" in url and "a=1" in url
    assert rules.text_matches("Hello world https://a.b #AI", "Hello world https://t.co/x #AI")
    assert not rules.text_matches("Completely different words here", "Nothing alike")


def test_bluesky_facets_use_utf8_byte_offsets():
    t = "नमस्ते #AI https://x.dev"
    facets = connectors.bluesky_facets(t)
    raw = t.encode()
    spans = {raw[f["index"]["byteStart"]:f["index"]["byteEnd"]].decode() for f in facets}
    assert spans == {"#AI", "https://x.dev"}


# ------------------------------------------------------------------ brand, settings, graphics
def test_brand_and_settings_roundtrip(client, user):
    h = user["headers"]
    r = client.put("/api/social/brand", headers=h, json={"company": "Acme", "hashtags": ["#AI", "ai", "Python"],
                                                          "colors": {"primary": "#112233", "secondary": "bad"}})
    assert r.status_code == 200
    brand = r.json()
    assert brand["company"] == "Acme" and brand["hashtags"] == ["AI", "Python"]
    assert brand["colors"]["primary"] == "#112233" and brand["colors"]["secondary"].startswith("#")
    s = client.put("/api/social/settings", headers=h, json={"mode": "semi", "posting_times": {"x": ["25:00", "09:15"]}})
    assert s.json()["mode"] == "semi" and s.json()["posting_times"]["x"] == ["09:15"]
    assert client.put("/api/social/settings", headers=h, json={"mode": "yolo"}).status_code == 422


def test_graphics_carousel_pdf_public_urls_and_upload(client, user):
    h = user["headers"]
    r = client.post("/api/social/media", headers=h, json={"size": "carousel", "template": "tips", "headline": "4 tips",
                                                           "points": ["One: first", "Two: second"]})
    assert r.status_code == 201, r.text
    m = r.json()
    assert len(m["slides"]) == 4 and m["pdf"] and m["alt_text"]
    png = client.get(m["slides"][0])
    assert png.status_code == 200 and png.headers["content-type"] == "image/png" and png.content[:4] == b"\x89PNG"
    jpg = client.get(m["slides"][1].replace(".png", ".jpg"))
    assert jpg.status_code == 200 and jpg.content[:2] == b"\xff\xd8"
    assert client.get(m["pdf"]).content[:4] == b"%PDF"
    assert client.get("/api/social/public-media/not-a-token/0.png").status_code == 404
    bad = client.post("/api/social/media/upload", headers=h, files={"file": ("x.png", b"not an image", "image/png")})
    assert bad.status_code == 422
    assert client.post("/api/social/media", headers=h, json={"size": "huge", "headline": "x"}).status_code == 422


# ------------------------------------------------------------------ lifecycle on the sandbox platform
def test_sandbox_full_lifecycle_with_verification_and_idempotency(client, user, db):
    h = user["headers"]
    acc = connect_sandbox(client, user)
    set_mode(client, user, "approval")
    post = make_post(client, user)
    assert post["status"] == "pending_approval" and post["account_id"] == acc["id"]
    act(client, user, post["id"], "publish", status=422)  # not approved yet
    approved = act(client, user, post["id"], "approve")
    assert approved["status"] == "approved" and approved["approved_by"]
    done = act(client, user, post["id"], "publish")
    assert done["status"] == "success" and done["status_label"] == "SUCCESS"
    assert done["verification"]["method"] == "api read-back" and done["platform_post_id"].startswith("sandbox-")
    again = act(client, user, post["id"], "publish")  # idempotent: verifies instead of posting twice
    assert again["status"] == "success"
    assert db.query(SocialSandboxPost).filter(SocialSandboxPost.account_id == acc["id"]).count() == 1
    detail = client.get(f"/api/social/posts/{post['id']}", headers=h).json()
    events = [a["event"] for a in detail["activity"]]
    assert {"publish.started", "publish.accepted", "verify.success", "post.approved"} <= set(events)
    assert client.delete(f"/api/social/posts/{post['id']}", headers=h).status_code == 422  # history is kept
    assert client.put(f"/api/social/posts/{post['id']}", headers=h, json={"caption": "x"}).status_code == 422


def test_semi_mode_auto_approves_safe_posts_but_never_risky_ones(client, user):
    connect_sandbox(client, user)
    set_mode(client, user, "semi", auto_categories=["educational"])
    safe = make_post(client, user)
    assert safe["status"] == "approved" and safe["approved_by"].startswith("auto")
    risky = make_post(client, user, caption="Our AI audit costs only ₹4,999 and results are guaranteed.")
    assert risky["status"] == "pending_approval"
    assert {f["code"] for f in risky["risk_flags"]} >= {"pricing", "commitment"}
    business = make_post(client, user, caption="How I structure discovery calls for automation projects.",
                         category="business")
    assert business["status"] == "pending_approval"  # category not pre-approved
    set_mode(client, user, "autopilot")
    flagged = make_post(client, user, caption="Vote for better tech policy in the election.")
    assert flagged["status"] == "pending_approval"


def test_duplicate_posts_are_blocked_on_the_same_account(client, user):
    connect_sandbox(client, user)
    set_mode(client, user, "approval")
    first = make_post(client, user)
    act(client, user, first["id"], "approve")
    act(client, user, first["id"], "publish")
    dup = make_post(client, user, submit=False)
    assert not dup["checks"]["ok"] and "Near-duplicate" in " ".join(dup["checks"]["errors"])


def test_scheduling_slots_conflicts_and_worker_publishing(client, user, db):
    connect_sandbox(client, user)
    set_mode(client, user, "autopilot", min_gap_minutes=120, posting_times={"sandbox": ["10:00"]})
    a = make_post(client, user)
    b = make_post(client, user, caption="Why I write migration tests before deploying a schema change.")
    sa = act(client, user, a["id"], "schedule")  # next free slot
    sb = act(client, user, b["id"], "schedule")
    ta, tb = (datetime.fromisoformat(x["scheduled_at"]) for x in (sa, sb))
    assert sa["status"] == "scheduled" and abs(ta - tb) >= timedelta(hours=2)
    clash = client.post(f"/api/social/posts/{b['id']}/schedule", headers=user["headers"],
                        json={"at": (ta + timedelta(minutes=30)).isoformat()})
    assert clash.status_code == 422 and "Too close" in clash.json()["detail"]
    past = client.post(f"/api/social/posts/{b['id']}/schedule", headers=user["headers"],
                       json={"at": (datetime.now(UTC) - timedelta(hours=1)).isoformat()})
    assert past.status_code == 422
    row = db.get(SocialPost, a["id"])
    row.scheduled_at = datetime.now(UTC) - timedelta(minutes=1)
    db.commit()
    stats = asyncio.run(service.run_due_once())
    assert stats["published"] >= 1
    db.expire_all()
    assert db.get(SocialPost, a["id"]).status == "success"
    assert db.get(SocialPost, b["id"]).status == "scheduled"
    cal = client.get("/api/social/calendar", headers=user["headers"]).json()
    assert {p["id"] for p in cal} >= {a["id"], b["id"]}


def test_edit_after_approval_requires_reapproval_in_approval_mode(client, user):
    connect_sandbox(client, user)
    set_mode(client, user, "approval")
    p = make_post(client, user)
    act(client, user, p["id"], "approve")
    r = client.put(f"/api/social/posts/{p['id']}", headers=user["headers"],
                   json={"caption": "A new caption about structured logging in Python services."})
    assert r.status_code == 200 and r.json()["status"] == "pending_approval" and not r.json()["approved_by"]


# ------------------------------------------------------------------ real platform connectors (mocked HTTP)
def x_handler(state):
    def handle(req: httpx.Request):
        if req.url.path == "/2/tweets" and req.method == "POST":
            state["sent"] = json.loads(req.content)["text"]
            return httpx.Response(201, json={"data": {"id": "1900", "text": state["sent"]}})
        if req.url.path == "/2/tweets/1900":
            return httpx.Response(200, json={"data": {"id": "1900", "text": state["sent"], "public_metrics": {
                "like_count": 7, "retweet_count": 2, "reply_count": 1, "quote_count": 0, "impression_count": 400}}})
        return httpx.Response(404, json={"title": "Not Found"})
    return handle


def test_x_publish_verify_and_metrics(client, user, db, mock_api):
    state = {}
    calls = mock_api(x_handler(state))
    acc = add_account(db, user, "x", {"access_token": "tok"}, handle="@aamir")
    set_mode(client, user, "autopilot")
    p = make_post(client, user, platform="x", caption="Timeouts belong on every outbound HTTP call.",
                  account_id=acc.id, link="https://example.dev/post")
    done = act(client, user, p["id"], "publish")
    assert done["status"] == "success" and done["post_url"] == "https://x.com/aamir/status/1900"
    assert "utm_source=x" in state["sent"]  # links carry UTM tracking
    assert done["metrics"]["likes"] == 7 and done["metrics"]["impressions"] == 400
    assert all(c.headers["authorization"] == "Bearer tok" for c in calls)
    a = client.get("/api/social/analytics", headers=user["headers"]).json()
    assert a["published"] == 1 and a["engagement"] == 10 and a["engagement_rate"] == 2.5
    csv_text = client.get("/api/social/report.csv", headers=user["headers"]).text
    assert "1900" in csv_text and "SUCCESS" in csv_text


def test_timeout_on_create_is_never_retried_automatically(client, user, db, mock_api):
    def handle(req):
        raise httpx.ReadTimeout("slow", request=req)
    mock_api(handle)
    acc = add_account(db, user, "x", {"access_token": "tok"})
    set_mode(client, user, "autopilot")
    p = make_post(client, user, platform="x", caption="On idempotency keys.", account_id=acc.id)
    out = act(client, user, p["id"], "publish")
    assert out["status"] == "verification_required" and out["next_retry_at"] is None
    assert "may have published" in out["verification"]["limitation"]
    act(client, user, p["id"], "publish", status=422)  # blocked unless the person forces it
    confirmed = act(client, user, p["id"], "confirm", {"url": "https://x.com/me/status/55"})
    assert confirmed["status"] == "success" and confirmed["verification"]["method"] == "manual confirmation"


def test_rate_limit_schedules_a_bounded_retry(client, user, db, mock_api):
    mock_api(lambda req: httpx.Response(429, headers={"retry-after": "120"}, json={"title": "Too Many Requests"}))
    acc = add_account(db, user, "x", {"access_token": "tok"})
    set_mode(client, user, "autopilot")
    p = make_post(client, user, platform="x", caption="Backoff with jitter, explained.", account_id=acc.id)
    out = act(client, user, p["id"], "publish")
    assert out["status"] == "failed" and out["next_retry_at"] and out["attempts"] == 1
    row = db.get(SocialPost, p["id"])
    row.attempts = 99  # retries exhausted: the worker must leave it alone
    row.next_retry_at = datetime.now(UTC) - timedelta(seconds=1)
    db.commit()
    asyncio.run(service.run_due_once())
    db.expire_all()
    assert db.get(SocialPost, p["id"]).attempts == 99


def test_expired_token_marks_account_and_notifies(client, user, db, mock_api):
    mock_api(lambda req: httpx.Response(401, json={"title": "Unauthorized"}))
    acc = add_account(db, user, "x", {"access_token": "old"})
    set_mode(client, user, "autopilot")
    p = make_post(client, user, platform="x", caption="Token rotation in practice.", account_id=acc.id)
    out = act(client, user, p["id"], "publish")
    assert out["status"] == "failed" and out["next_retry_at"] is None
    db.expire_all()
    assert db.get(SocialAccount, acc.id).status == "expired"
    notes = client.get("/api/notifications", headers=user["headers"]).json()
    items = notes["items"] if isinstance(notes, dict) else notes
    assert any("Reconnect" in n["title"] for n in items)


def test_linkedin_needs_confirmation_when_read_back_is_not_permitted(client, user, db, mock_api):
    def handle(req):
        if req.url.path == "/rest/posts" and req.method == "POST":
            assert req.headers["linkedin-version"].isdigit()
            return httpx.Response(201, headers={"x-restli-id": "urn:li:share:77"})
        return httpx.Response(403, json={"message": "Not enough permissions"})
    mock_api(handle)
    acc = add_account(db, user, "linkedin", {"access_token": "tok"}, external_id="urn:li:person:abc")
    set_mode(client, user, "autopilot")
    p = make_post(client, user, platform="linkedin", caption="What I learned shipping a RAG feature (part 1).",
                  account_id=acc.id)
    out = act(client, user, p["id"], "publish")
    assert out["status"] == "verification_required" and out["platform_post_id"] == "urn:li:share:77"
    assert "partner" in out["verification"]["limitation"]
    assert out["post_url"] == "https://www.linkedin.com/feed/update/urn:li:share:77/"
    ok = act(client, user, p["id"], "confirm")
    assert ok["status"] == "success"


def test_youtube_manual_publish_is_verified_by_oembed(client, user, mock_api):
    mock_api(lambda req: httpx.Response(200, json={"title": "RAG in 10 minutes"})
             if req.url.host == "www.youtube.com" else httpx.Response(404))
    set_mode(client, user, "autopilot")
    p = make_post(client, user, platform="youtube", caption="Chapters: 00:00 intro", extra={"video_title": "RAG"})
    assert p["status"] == "approved"
    act(client, user, p["id"], "publish", status=422)  # no upload API here
    act(client, user, p["id"], "mark-published", {"url": "not a url"}, status=422)
    out = act(client, user, p["id"], "mark-published", {"url": "https://youtu.be/abc123XYZ"})
    assert out["status"] == "success" and "RAG in 10 minutes" in out["verification"]["detail"]


def test_connect_rejects_bad_tokens_and_never_returns_secrets(client, user, mock_api):
    mock_api(lambda req: httpx.Response(401, json={"title": "Unauthorized"}))
    r = client.post("/api/social/accounts", headers=user["headers"],
                    json={"platform": "x", "credentials": {"access_token": "bad"}})
    assert r.status_code == 422 and "did not accept" in r.json()["detail"]
    missing = client.post("/api/social/accounts", headers=user["headers"], json={"platform": "facebook",
                                                                                 "credentials": {}})
    assert missing.status_code == 422
    acc = connect_sandbox(client, user)
    listing = client.get("/api/social/accounts", headers=user["headers"]).text
    assert "credentials" not in listing and acc["status"] == "connected"


# ------------------------------------------------------------------ AI generation, autopilot, leads
def test_generate_with_model_and_template_fallback(client, user, monkeypatch):
    reply = {"title": "Timeouts", "graphic": {"template": "tips", "headline": "Set timeouts", "points": ["a", "b"]},
             "alt_text": "A tips card", "posts": {"x": {"caption": "Every HTTP call needs a timeout.",
                                                         "hashtags": ["Python", "#APIs", "x", "y"]},
                                                   "linkedin": {"caption": "A longer LinkedIn take on timeouts.",
                                                                "hashtags": ["Python"], "use_link": True}}}
    provider = ScriptedProvider([text("Here you go:\n```json\n" + json.dumps(reply) + "\n```")])
    monkeypatch.setattr(service, "_llm", lambda: provider)
    r = client.post("/api/social/generate", headers=user["headers"],
                    json={"topic": "HTTP timeouts", "platforms": ["x", "linkedin"], "link": "https://a.dev"})
    assert r.status_code == 200, r.text
    out = r.json()
    x = next(v for v in out["variants"] if v["platform"] == "x")
    assert out["generated_by"] == "ai" and x["hashtags"] == ["Python", "APIs"]  # trimmed to X's limit
    assert next(v for v in out["variants"] if v["platform"] == "linkedin")["link"] == "https://a.dev"
    assert "Never invent" in provider.calls[0]["messages"][0]["content"]
    monkeypatch.setattr(service, "_llm", lambda: type("D", (), {"available": False})())
    t = client.post("/api/social/generate", headers=user["headers"],
                    json={"topic": "Docker basics", "platforms": ["instagram"]}).json()
    assert t["generated_by"] == "template" and "[" in t["variants"][0]["caption"]


def test_autopilot_needs_a_model_and_an_account(client, user, monkeypatch):
    r = client.post("/api/social/autopilot/run", headers=user["headers"], json={})
    assert r.status_code == 422 and "language model" in r.json()["detail"]
    gen = {"title": "Decorators", "graphic": {"template": "headline", "headline": "Python decorators"},
           "alt_text": "Card", "posts": {"sandbox": {"caption": "A decorator wraps a function to add behaviour."}}}
    provider = ScriptedProvider([text(json.dumps({"ideas": [{"topic": "Python decorators", "category":
                                                             "educational"}]})), text(json.dumps(gen))])
    monkeypatch.setattr(service, "_llm", lambda: provider)
    r = client.post("/api/social/autopilot/run", headers=user["headers"], json={})
    assert r.status_code == 422 and "Connect" in r.json()["detail"]
    connect_sandbox(client, user)
    set_mode(client, user, "autopilot")
    out = client.post("/api/social/autopilot/run", headers=user["headers"], json={"topic": "Python"}).json()
    assert out["posts"] == 1 and out["scheduled"] == 1
    r = client.post("/api/social/autopilot/run", headers=user["headers"],
                    json={"topic": "Python", "platforms": ["instagram"]})
    assert r.status_code == 422 and "Connect Instagram" in r.json()["detail"]


def test_leads_flag_sensitive_messages_and_draft_safe_replies(client, user):
    h = user["headers"]
    r = client.post("/api/social/leads", headers=h, json={"name": "Priya", "platform": "linkedin",
                                                          "message": "What is your price for a chatbot?"})
    lead = r.json()
    assert r.status_code == 201 and lead["sensitive"]
    d = client.post(f"/api/social/leads/{lead['id']}/draft-reply", headers=h).json()
    assert d["reply_draft"].startswith("Hi Priya") and "₹" not in d["reply_draft"]
    u = client.put(f"/api/social/leads/{lead['id']}", headers=h, json={"status": "qualified"}).json()
    assert u["status"] == "qualified"
    assert client.put(f"/api/social/leads/{lead['id']}", headers=h, json={"status": "bogus"}).status_code == 422


def test_workspaces_are_isolated(client, user):
    connect_sandbox(client, user)
    p = make_post(client, user)
    other = make_user(client)
    assert client.get(f"/api/social/posts/{p['id']}", headers=other["headers"]).status_code == 404
    assert client.post(f"/api/social/posts/{p['id']}/approve", headers=other["headers"]).status_code == 404
    assert client.get("/api/social/posts", headers=other["headers"]).json()["total"] == 0
    r = client.post("/api/social/posts", headers=other["headers"], json={
        "title": "x", "variants": [{"platform": "sandbox", "caption": "hi", "account_id": p["account_id"]}]})
    assert r.status_code == 422


def test_overview_and_reference_data(client, user):
    ref = client.get("/api/social/platforms", headers=user["headers"]).json()
    assert {p["id"] for p in ref["platforms"]} >= {"linkedin", "x", "instagram", "facebook", "youtube", "bluesky"}
    o = client.get("/api/social/overview", headers=user["headers"]).json()
    assert "by_status" in o and "week_progress" in o and o["mode"] == "approval"


# ------------------------------------------------------------------ Telegram + the ALTRON social room
TG_TOKEN = "123456789:" + "A" * 35


def telegram_handler(state, member_status="administrator"):
    def handle(req: httpx.Request):
        path = req.url.path
        assert path.startswith(f"/bot{TG_TOKEN}/")
        if path.endswith("/getMe"):
            return httpx.Response(200, json={"ok": True, "result": {"id": 42, "username": "altron_bot"}})
        if path.endswith("/getChat"):
            return httpx.Response(200, json={"ok": True, "result": {
                "id": -100777, "type": "channel", "title": "My Channel", "username": "mychan"}})
        if path.endswith("/getChatMember"):
            return httpx.Response(200, json={"ok": True, "result": {"status": member_status,
                                                                     "can_post_messages": True}})
        if path.endswith("/sendMessage"):
            body = json.loads(req.content)
            state["sent"] = body["text"]
            return httpx.Response(200, json={"ok": True, "result": {
                "message_id": 5, "chat": {"id": -100777, "username": "mychan"}, "text": body["text"]}})
        return httpx.Response(400, json={"ok": False, "description": "Bad Request: unknown method"})
    return handle


def test_telegram_connect_needs_an_admin_bot_and_publish_is_verified_from_the_reply(client, user, mock_api):
    state = {}
    mock_api(telegram_handler(state, member_status="member"))
    r = client.post("/api/social/accounts", headers=user["headers"], json={
        "platform": "telegram", "credentials": {"bot_token": TG_TOKEN, "chat_id": "@mychan"}})
    assert r.status_code >= 400 and "administrator" in r.text
    r = client.post("/api/social/accounts", headers=user["headers"], json={
        "platform": "telegram", "credentials": {"bot_token": "not-a-token", "chat_id": "@mychan"}})
    assert r.status_code >= 400 and "bot token" in r.text
    mock_api(telegram_handler(state))
    r = client.post("/api/social/accounts", headers=user["headers"], json={
        "platform": "telegram", "credentials": {"bot_token": TG_TOKEN, "chat_id": "https://t.me/mychan"}})
    assert r.status_code == 201, r.text
    acc = r.json()
    assert acc["handle"] == "@mychan" and TG_TOKEN not in r.text
    set_mode(client, user, "autopilot")
    p = make_post(client, user, platform="telegram", account_id=acc["id"],
                  caption="Three checks before every release: timeouts, migrations and health checks.")
    done = act(client, user, p["id"], "publish")
    assert done["status"] == "success" and done["post_url"] == "https://t.me/mychan/5"
    assert done["verification"]["method"] == "platform response"
    assert "timeouts" in state["sent"]
    assert act(client, user, p["id"], "metrics")["status"] == "success"  # no metrics API: left as it is


def test_hub_shows_every_channel_what_waits_for_approval_and_the_switches(client, user):
    connect_sandbox(client, user)
    p = make_post(client, user)  # approval mode: waits for the owner
    hub = client.get("/api/social/hub", headers=user["headers"]).json()
    ids = [c["id"] for c in hub["channels"]]
    assert {"instagram", "facebook", "youtube", "telegram", "linkedin", "x", "whatsapp", "sandbox"} <= set(ids)
    by_id = {c["id"]: c for c in hub["channels"]}
    assert by_id["youtube"]["state"] == "manual" and by_id["sandbox"]["state"] == "connected"
    assert by_id["whatsapp"]["kind"] == "messages" and not by_id["whatsapp"]["can_publish"]
    assert [w["id"] for w in hub["waiting"]] == [p["id"]]
    assert hub["settings"]["autopilot_enabled"] is False and hub["settings"]["publishing_paused"] is False
    assert hub["results"]["published"] == 0


def test_autopilot_learns_only_from_measured_posts(db, user):
    from app.social import content

    uid = user["user"]["id"]
    assert content.what_worked(db, uid) == ""
    db.add(SocialPost(user_id=uid, platform="x", title="Timeouts on every call", caption="c", status="success",
                      published_at=datetime.now(UTC) - timedelta(days=1), metrics=json.dumps({"likes": 9})))
    db.commit()
    note = content.what_worked(db, uid)
    assert "Timeouts on every call" in note and "9 engagements" in note and "do not copy" in note


# ------------------------------------------------------------------ connecting made easier, and repairing an account
def _meta_handler(pages, page_token=False):
    """Meta Graph API stand-in: a person's token lists Pages, a Page token is the Page itself."""
    def handle(req: httpx.Request):
        path, q = req.url.path, req.url.params
        if path.endswith("/me/accounts"):
            return httpx.Response(200, json={"data": pages})
        if path.endswith("/me"):
            if page_token:
                return httpx.Response(200, json={**pages[0], "category": "Software"})
            return httpx.Response(400, json={"error": {"code": 100, "message": "nonexisting field (category)"}})
        found = next((p for p in pages if path.endswith("/" + p["id"])), None)
        if found:
            assert q["access_token"] in {found.get("access_token"), "page-own"}
            return httpx.Response(200, json={"id": found["id"], "name": found["name"]})
        ig = next(p["instagram_business_account"] for p in pages if p.get("instagram_business_account"))
        return httpx.Response(200, json=ig)
    return handle


PAGES = [{"id": "11", "name": "Shop", "access_token": "page-11",
          "instagram_business_account": {"id": "1784", "username": "shop"}},
         {"id": "22", "name": "Blog", "access_token": "page-22"}]


def _connect(client, user, platform, **creds):
    return client.post("/api/social/accounts", headers=user["headers"], json={"platform": platform, "credentials": creds})


def test_facebook_takes_a_personal_token_and_stores_the_pages_own_token(client, user, db, mock_api):
    mock_api(_meta_handler(PAGES[:1]))
    r = _connect(client, user, "facebook", access_token='"Bearer personal\ntoken"')
    assert r.status_code == 201, r.text
    acc = db.get(SocialAccount, r.json()["id"])
    assert acc.external_id == "11" and service._creds(acc) == {"page_id": "11", "access_token": "page-11"}
    mock_api(_meta_handler(PAGES))
    several = _connect(client, user, "facebook", access_token="personal")
    assert several.status_code == 422 and "Shop (11), Blog (22)" in several.json()["detail"]
    assert _connect(client, user, "facebook", access_token="personal", page_id="22").json()["external_id"] == "22"
    assert "cannot use Page 33" in _connect(client, user, "facebook", access_token="p", page_id="33").json()["detail"]
    mock_api(_meta_handler([{"id": "44", "name": "Own"}], page_token=True))
    assert _connect(client, user, "facebook", access_token="page-own").json()["external_id"] == "44"
    mock_api(_meta_handler([]))
    assert "pages_show_list" in _connect(client, user, "facebook", access_token="p").json()["detail"]


def test_instagram_and_pinterest_ids_are_found(client, user, mock_api):
    mock_api(_meta_handler(PAGES))
    r = _connect(client, user, "instagram", access_token="personal")
    assert r.status_code == 201 and r.json()["external_id"] == "1784" and r.json()["handle"] == "@shop"
    mock_api(_meta_handler(PAGES[1:]))
    assert "No Instagram professional account" in _connect(client, user, "instagram", access_token="p").json()["detail"]
    mock_api(lambda req: httpx.Response(200, json={"items": [{"id": "b1", "name": "Ideas"}]}
                                        if req.url.path.endswith("/boards") else {"username": "me"}))
    assert _connect(client, user, "pinterest", access_token="t").json()["external_id"] == "b1"


def _x_handler(req: httpx.Request):
    who = {"Bearer good": "1", "Bearer newer": "1", "Bearer other": "2"}.get(req.headers["authorization"])
    return (httpx.Response(200, json={"data": {"id": who, "username": f"u{who}", "name": "U"}}) if who
            else httpx.Response(401, json={"title": "Unauthorized"}))


def test_connecting_again_repairs_the_same_account(client, user, db, mock_api):
    mock_api(_x_handler)
    first = _connect(client, user, "x", access_token="good").json()
    acc = db.get(SocialAccount, first["id"])
    acc.status, acc.last_error, acc.token_expires_at = "expired", "rejected", datetime.now(UTC)
    db.commit()
    again = _connect(client, user, "x", access_token="newer").json()
    assert again["id"] == first["id"] and again["status"] == "connected"
    assert again["last_error"] == "" and again["token_expires_at"] is None
    client.delete(f"/api/social/accounts/{first['id']}", headers=user["headers"])
    assert _connect(client, user, "x", access_token="good").json()["id"] == first["id"]
    assert _connect(client, user, "x", access_token="other").json()["id"] != first["id"]


def test_a_wrong_new_token_never_replaces_a_working_one(client, user, db, mock_api):
    mock_api(_x_handler)
    acc_id = _connect(client, user, "x", access_token="good").json()["id"]
    url = f"/api/social/accounts/{acc_id}/credentials"
    for bad, why in (("wrong", "did not accept"), ("other", "belong to @u2")):
        r = client.put(url, headers=user["headers"], json={"credentials": {"access_token": bad}})
        assert r.status_code == 422 and why in r.json()["detail"]
    db.expire_all()
    acc = db.get(SocialAccount, acc_id)
    assert acc.status == "connected" and service._creds(acc)["access_token"] == "good"
    ok = client.put(url, headers=user["headers"], json={"credentials": {"access_token": "newer"}})
    assert ok.status_code == 200 and ok.json()["status"] == "connected"
