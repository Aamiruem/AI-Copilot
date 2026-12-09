"""Content agency layer: guided setup, publishing policy (first approval is manual, sensitive topics always ask,
daily cap), the "Stop all publishing" switch, the calendar and the command-center map."""
import asyncio
from datetime import UTC, datetime, timedelta

import pytest
from conftest import make_user
from test_creator_pipeline import PKG, REVIEW, Model, start, use, wait_stage

from app.creator import policy
from app.models import SocialPost
from app.social import service

SETUP = {"brand_name": "Tech With Aamir", "platforms": ["youtube", "instagram", "linkedin"], "niche": "AI tools",
         "pillars": ["AI agents", "Python machine learning"], "audience": "Students in India learning AI",
         "language": "hinglish", "content_types": ["long", "shorts", "reels", "nonsense"], "visual_style": "both",
         "voice": "deep", "colors": {"primary": "#22D3EE", "secondary": "#2563EB", "accent": "not-a-color"},
         "cadence": 5, "budget": "free", "publish_mode": "policy"}


def setup(client, h, **over):
    r = client.post("/api/creator/setup", json={**SETUP, **over}, headers=h)
    assert r.status_code == 200, r.text
    return r.json()


def test_setup_writes_profile_brand_and_frequency_but_never_enables_a_policy(client):
    u = make_user(client)
    h = u["headers"]
    assert client.get("/api/creator/setup", headers=h).json()["setup"]["setup_done"] is False
    before = client.get("/api/social/brand", headers=h).json()["company"]  # the owner account is pre-seeded
    out = setup(client, h)
    assert out["profile"]["configured"] and out["profile"]["niche"] == "AI tools"
    assert out["profile"]["language"] == "hinglish" and out["profile"]["voice"] == "deep"
    assert out["setup"]["setup_done"] and out["setup"]["cadence"] == 5
    assert out["setup"]["content_types"] == ["long", "shorts", "reels"]  # unknown types dropped
    assert out["policy"]["mode"] == "policy" and out["policy"]["active"] is False  # not confirmed yet
    brand = client.get("/api/social/brand", headers=h).json()
    assert brand["company"] == (before or "Tech With Aamir")  # fills an empty name, never overwrites one
    assert brand["colors"]["primary"] == "#22D3EE"
    assert brand["colors"]["accent"] != "not-a-color"
    freq = client.get("/api/social/settings", headers=h).json()["frequency"]
    assert freq["youtube"] == freq["instagram"] == freq["linkedin"] == 5

    bad = client.post("/api/creator/setup", json={**SETUP, "platforms": ["myspace"]}, headers=h)
    assert bad.status_code == 400 and "platform" in bad.json()["detail"]


def test_policy_needs_explicit_confirmation(client):
    u = make_user(client)
    h = u["headers"]
    r = client.put("/api/creator/policy", json={"mode": "policy", "platforms": ["instagram"]}, headers=h)
    assert r.status_code == 400 and "Confirm" in r.json()["detail"]
    r = client.put("/api/creator/policy", json={"mode": "policy", "platforms": ["instagram", "tiktok"],
                                                "max_per_day": 2, "min_quality": 80, "confirm": True}, headers=h)
    assert r.status_code == 200, r.text
    pol = r.json()
    assert pol["active"] and pol["platforms"] == ["instagram"] and pol["max_per_day"] == 2
    got = client.get("/api/creator/policy", headers=h).json()
    assert got["policy"]["confirmed_by"] == u["user"]["email"]
    assert {s["code"] for s in got["sensitive"]} == {"political", "medical", "financial", "legal", "sponsored"}
    off = client.put("/api/creator/policy", json={"mode": "approve_each"}, headers=h).json()
    assert not off["active"] and off["confirmed_at"] == ""


@pytest.mark.parametrize("text,codes", [
    ("How to cure diabetes with one supplement", {"medical"}),
    ("Best crypto trading bots for passive income", {"financial"}),
    ("Who should you vote for in the election", {"political"}),
    ("Use my promo code for 20% off", {"sponsored"}),
    ("Build an AI agent with Python in 10 minutes", set()),
    ("Python syntax explained", set()),  # "tax" inside a word is not financial
])
def test_sensitive_topics(text, codes):
    assert {f["code"] for f in policy.sensitive(text)} == codes


def test_policy_never_acts_before_a_manual_approval_and_never_on_sensitive_content(client, db, monkeypatch):
    u = make_user(client)
    h = u["headers"]
    client.put("/api/creator/policy", json={"mode": "policy", "platforms": ["instagram"], "max_per_day": 1,
                                            "min_quality": 70, "confirm": True}, headers=h)
    use(monkeypatch, Model(PKG, REVIEW, PKG, REVIEW, PKG, REVIEW, PKG, REVIEW))

    first = wait_stage(client, h, start(client, h)["id"], {"waiting_for_approval", "needs_revision", "failed"})
    assert first["stage"] == "waiting_for_approval", first["stage_log"]  # the first one is always yours
    why = client.get(f"/api/creator/packages/{first['id']}/policy", headers=h).json()
    assert not why["auto"] and any("first publication" in r for r in why["reasons"])
    assert client.post(f"/api/creator/packages/{first['id']}/approve", json={}, headers=h).status_code == 200

    second = wait_stage(client, h, start(client, h)["id"], {"approved", "waiting_for_approval", "needs_revision",
                                                            "failed"})
    assert second["stage"] == "approved", second["stage_log"]
    assert "Approved under your publishing policy" in second["stage_log"][-1]["detail"]
    hist = client.get(f"/api/creator/packages/{second['id']}/approvals", headers=h).json()["approvals"]
    assert hist[0]["actor"] == policy.POLICY_ACTOR and hist[0]["platforms"] == ["instagram"]
    post = db.get(SocialPost, hist[0]["post_ids"][0])
    # a script-only package has no image (Instagram needs one) and its hook says "today" (a news risk flag):
    # the policy approved the package, but Social's own checks still route that post to a person
    assert post.status == "pending_approval"
    assert "Instagram (professional): waiting for you" in second["stage_log"][-1]["detail"]

    third = wait_stage(client, h, start(client, h)["id"], {"approved", "waiting_for_approval", "needs_revision",
                                                           "failed"})
    assert third["stage"] == "waiting_for_approval"  # daily limit of 1 reached
    why = client.get(f"/api/creator/packages/{third['id']}/policy", headers=h).json()
    assert any("daily limit" in r for r in why["reasons"])

    client.put("/api/creator/policy", json={"mode": "policy", "platforms": ["instagram"], "max_per_day": 5,
                                            "min_quality": 70, "confirm": True}, headers=h)
    medical = {**PKG, "description": "Which supplements cure diabetes, explained with Python."}
    use(monkeypatch, Model(medical, REVIEW))
    fourth = wait_stage(client, h, start(client, h, topic="python for diabetes data")["id"],
                        {"approved", "waiting_for_approval", "needs_revision", "failed"})
    assert fourth["stage"] == "waiting_for_approval"
    assert [s["code"] for s in fourth["sensitive"]] == ["medical"]
    assert "fresh approval" in fourth["stage_log"][-1]["detail"]


def test_stop_all_publishing_holds_scheduled_posts_and_blocks_publish_now(client, db):
    u = make_user(client)
    h = u["headers"]
    r = client.post("/api/social/accounts", headers=h, json={"platform": "sandbox", "credentials": {"name": "Bench"}})
    assert r.status_code == 201, r.text
    client.put("/api/social/settings", headers=h, json={"mode": "approval"})
    mk = client.post("/api/social/posts", headers=h, json={
        "title": "Shipping checklist", "category": "educational", "submit": True,
        "variants": [{"platform": "sandbox", "caption": "Three checks before shipping: timeouts, migrations, health.",
                      "hashtags": ["FastAPI"]}]})
    post = mk.json()[0]
    assert client.post(f"/api/social/posts/{post['id']}/approve", headers=h, json={}).status_code == 200

    stopped = client.post("/api/social/publishing", headers=h, json={"paused": True}).json()
    assert stopped["publishing_paused"] and stopped["paused_by"]
    blocked = client.post(f"/api/social/posts/{post['id']}/publish", headers=h, json={})
    assert blocked.status_code == 422 and "stopped" in blocked.json()["detail"]

    p = db.get(SocialPost, post["id"])
    p.status, p.scheduled_at = "scheduled", datetime.now(UTC) - timedelta(minutes=1)
    db.commit()
    stats = asyncio.run(service.run_due_once())
    db.expire_all()
    assert stats["published"] == 0 and db.get(SocialPost, post["id"]).status == "scheduled"  # held, not failed

    assert client.get("/api/creator/command", headers=h).json()["paused"] is True
    client.post("/api/social/publishing", headers=h, json={"paused": False})
    asyncio.run(service.run_due_once())
    db.expire_all()
    assert db.get(SocialPost, post["id"]).status == "success"


def test_calendar_and_command_center(client):
    u = make_user(client)
    h = u["headers"]
    setup(client, h, cadence=3, publish_mode="approve_each")
    cal = client.get("/api/creator/calendar?days=14", headers=h).json()
    assert cal["cadence"] == 3 and len(cal["days"]) == 14 and cal["slot_weekdays"] == [0, 2, 4]
    assert sum(d["planned"] for d in cal["days"]) == 6 and cal["week"]["planned"] == 3
    assert policy._slot_days(14).count(0) == 2 and len(policy._slot_days(14)) == 14

    cc = client.get("/api/creator/command", headers=h).json()
    assert len(cc["sections"]) == 20 and cc["setup_done"]
    by = {s["id"]: s for s in cc["sections"]}
    assert by["accounts"]["state"] == "setup"  # nothing connected: not claimed
    assert by["analytics"]["state"] == "setup" and "never estimated" in by["analytics"]["detail"]
    assert by["editor"]["state"] in {"partial", "unavailable"}
    assert by["automation"]["detail"] == "You approve every upload."


@pytest.mark.parametrize("phrase,expect", [
    ("stop all publishing", {"type": "publishing_stop"}),
    ("Pause posting!", {"type": "publishing_stop"}),
    ("resume publishing", {"type": "navigate", "view": "creator", "tab": "publishing"}),
    ("set up my channel", {"type": "navigate", "view": "creator", "tab": "setup"}),
    ("show me the final preview", {"type": "navigate", "view": "creator", "tab": "approvals"}),
])
def test_agency_voice_commands(phrase, expect):
    from app.jarvis import actions

    assert asyncio.run(actions.quick(phrase))["actions"] == [expect]


def test_progress_comes_only_from_finished_steps_and_real_media():
    from app.creator import pipeline
    from app.models import CreatorPackage, dumps

    p = CreatorPackage(id="abcdef12-0000", stage="generating", full=False, videos="{}", resume_from="generating")
    pr = pipeline.progress(p)
    states = {s["id"]: s["state"] for s in pr["steps"]}
    assert states == {"researching": "done", "planning": "done", "generating": "active", "editing": "pending",
                      "producing": "skipped", "validating": "pending"}
    assert pr["percent"] == round(100 * 20 / 70) and pr["current"] == "Script" and pr["task_id"] == "ABCDEF12"

    p.full, p.stage = True, "producing"
    p.voice_file, p.thumbnail_media_id, p.videos = "v.mp3", "m1", dumps({})
    pr = pipeline.progress(p)
    media = next(s for s in pr["steps"] if s["id"] == "producing")
    assert media["percent"] == 50 and pr["percent"] == round(55 + 15)  # 55 done + half of 30

    p.stage, p.resume_from = "failed", "producing"
    assert next(s for s in pipeline.progress(p)["steps"] if s["id"] == "producing")["state"] == "failed"
    p.stage = "waiting_for_approval"
    pr = pipeline.progress(p)
    assert pr["percent"] == 100 and pr["publishing"] == "Waiting for your approval"


def test_emergency_stop_and_spoken_status(client, db, monkeypatch):
    from app.jarvis import brain

    u = make_user(client)
    h = u["headers"]
    use(monkeypatch, Model(PKG, REVIEW))
    d = wait_stage(client, h, start(client, h)["id"], {"waiting_for_approval", "needs_revision", "failed"})
    assert d["progress"]["percent"] == 100
    client.put("/api/social/settings", headers=h, json={"autopilot_enabled": True})

    out = client.post("/api/creator/emergency-stop", headers=h).json()
    assert out["publishing_paused"] and out["autopilot_stopped"] and out["paused_packages"] == []
    assert "Publishing is stopped" in out["summary"]
    s = client.get("/api/social/settings", headers=h).json()
    assert s["publishing_paused"] and not s["autopilot_enabled"]

    report = client.get("/api/creator/status-report", headers=h).json()["text"]
    assert report.startswith("You have 1 content package.") and "1 waiting for your approval" in report
    assert "All publishing is currently stopped." in report
    from app.models import User

    user = db.get(User, u["user"]["id"])
    r = asyncio.run(brain.ask(db, user, "Hello AI, what is the status of my content?", []))
    assert r["intent"] == "creator_status" and r["reply"] == report


@pytest.mark.parametrize("phrase", ["stop all automations", "Stop all ongoing operations", "emergency stop"])
def test_emergency_voice_commands(phrase):
    from app.jarvis import actions

    assert asyncio.run(actions.quick(phrase))["actions"] == [{"type": "emergency_stop"}]
