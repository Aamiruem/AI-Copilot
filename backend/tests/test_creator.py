"""Creator Studio: opportunity scoring on (faked) real signals, the daily report, content packages, voiceover with
subtitles, thumbnail, and approval into Social drafts (never publishing)."""
import asyncio
import json
from datetime import UTC, datetime

import pytest
from conftest import ScriptedProvider, make_user, text

import app.llm
from app.creator import scoring, signals, studio
from app.jarvis import actions
from app.models import CreatorProfile, Notification, SocialPost

SUGGEST = {
    "python programming": ["python programming full course", "python programming language", "python programming"],
    "how to python programming": ["how to python programming in mobile"],
    "python programming for beginners": ["python programming for beginners in hindi"],
}


@pytest.fixture()
def fake_signals(monkeypatch):
    calls = {"suggest": 0}

    async def suggestions(term, *, lang="en", region="IN"):
        calls["suggest"] += 1
        if term in SUGGEST:
            return SUGGEST[term]
        return [term, f"{term} pdf", f"{term} notes"] if "course" in term else [term]

    async def wiki_article(term, *, lang="en"):
        return {"title": "Python (programming language)", "url": "https://en.wikipedia.org/wiki/Python"}

    async def pageviews(title, *, lang="en", days=60, today=None):
        return [1000] * 30 + [1500] * 30  # +50% in the last 30 days

    monkeypatch.setattr(signals, "suggestions", suggestions)
    monkeypatch.setattr(signals, "wiki_article", wiki_article)
    monkeypatch.setattr(signals, "pageviews", pageviews)
    monkeypatch.setattr(signals.settings, "youtube_api_key", "")
    return calls


PACKAGE = {
    "titles": ["Learn Python on your phone in 10 minutes", "Python without a laptop"],
    "hook": "You can learn Python on your phone today. " * 4,
    "sections": [{"heading": "Pick an app", "text": "Install a Python app that runs code offline. " * 8},
                 {"heading": "First script", "text": "Type print hello world and press run. " * 8},
                 {"heading": "Practice plan", "text": "Do one small exercise every day for a week. " * 8}],
    "cta": "Subscribe for the next lesson.",
    "description": "Set up Python on a phone and write your first script.",
    "tags": ["python", "python on mobile", "learn python"],
    "hashtags": ["#python", "coding", "learnpython"],
    "thumbnail": {"headline": "Python on your phone", "subline": "No laptop needed", "label": "Beginner"},
    "short": {"title": "Python on mobile", "script": "Here is the fastest way..."},
    "reel": {"script": "Three steps...", "caption": "Python on your phone in 3 steps", "hashtags": ["python", "coding"]},
    "pinned_comment": "Which phone do you use?",
    "publishing_notes": "Post the Short first.",
}


def _llm(monkeypatch, *replies):
    provider = ScriptedProvider([text(json.dumps(r)) if isinstance(r, dict) else text(r) for r in replies])
    monkeypatch.setattr(app.llm, "get_provider", lambda *a, **k: provider)
    return provider


# ------------------------------------------------------------------ scoring
def test_score_labels_every_criterion_and_renormalizes_unknowns():
    sig = {"seed": {"seed": "python", "rank": 1, "of": 10}, "depth": 5,
           "wiki": {"title": "Python", "url": "u"}, "interest": {"avg_daily": 5000, "growth": 0.5, "days": 60}}
    s = scoring.score("python for beginners", sig, {"niche": "python", "audience": "beginners", "pillars": []}, [])
    c = s["criteria"]
    assert set(c) == set(scoring.WEIGHTS)
    assert c["search_interest"]["basis"] == "measured" and "#1 of 10" in c["search_interest"]["note"]
    assert c["growth_potential"] == {"score": 100, "basis": "measured",
                                     "note": "Wikipedia interest rising: +50% vs the previous 30 days."}
    assert c["competition"]["basis"] == "unknown" and c["competition"]["score"] is None  # no YouTube API key
    assert c["originality"]["basis"] == "estimate" and c["production_difficulty"]["score"] == 80
    known = {k: v for k, v in c.items() if v["score"] is not None}
    expect = sum(scoring.WEIGHTS[k] * v["score"] for k, v in known.items()) / sum(scoring.WEIGHTS[k] for k in known)
    assert s["score"] == round(expect)
    assert s["confidence"] == round(0.18 + 0.16 + 0.14, 2) and s["confidence_label"] == "medium"

    yt = {"recent_uploads": 1000, "median_views": 12000,
          "top": [{"title": "Python for beginners full course", "views": 1}, {"title": "Java basics", "views": 2}]}
    s2 = scoring.score("python for beginners", {**sig, "yt": yt}, {"niche": "python"}, [])
    assert s2["criteria"]["competition"]["basis"] == "measured" and s2["criteria"]["competition"]["score"] == 50
    assert s2["criteria"]["originality"] == {"score": 90, "basis": "measured",
                                             "note": "1 of the top 2 recent videos use all of these keywords."}
    assert s2["confidence_label"] == "high"
    nothing = scoring.score("rust async", {}, {}, ["Rust async explained"])
    assert nothing["confidence"] == 0 and nothing["criteria"]["originality"]["score"] == 35  # already covered


def test_wikipedia_hits_must_match_the_topic():
    assert studio._title_matches("Python (programming language)", "python tutorial vscode")
    assert not studio._title_matches("F Sharp (programming language)", "python tutorial vscode")
    assert not studio._title_matches("Non-English-based programming languages", "python for beginners in tamil")
    assert signals.interest([10] * 10) is None
    assert signals.interest([100] * 30 + [150] * 30) == {"avg_daily": 150, "days": 60, "growth": 0.5}


# ------------------------------------------------------------------ discovery + report
def test_scan_ranks_five_opportunities_and_writes_the_report(client, fake_signals):
    u = make_user(client)
    h = u["headers"]
    assert client.post("/api/creator/scan", json={}, headers=h).status_code == 400  # no niche yet
    r = client.put("/api/creator/profile", headers=h, json={
        "niche": "python programming", "audience": "beginners learning python", "pillars": ["coding tutorials"],
        "address_as": "Sir", "region": "in"})
    assert r.status_code == 200 and r.json()["region"] == "IN" and r.json()["configured"]
    rep = client.post("/api/creator/scan", json={}, headers=h)
    assert rep.status_code == 200, rep.text
    body = rep.json()
    opps = body["opportunities"]
    assert 1 <= len(opps) <= 5
    assert body["text"].startswith(f"Sir, I found {studio.NUMBERS[len(opps)]} content opportunit")
    assert "not a promise of views" in body["text"] and "YouTube Data API key" in body["text"]
    assert [o["score"] for o in opps] == sorted((o["score"] for o in opps), reverse=True)
    top = opps[0]
    assert set(top["criteria"]) == set(scoring.WEIGHTS) and top["sources"][0]["url"].startswith(
        "https://www.youtube.com/results?search_query=")
    assert top["signals"]["views_per_day"] == 1500 and top["signals"]["growth"] == 0.5
    assert "python programming" not in [o["topic"] for o in opps]  # the niche itself is not an "opportunity"
    latest = client.get("/api/creator/reports/latest", headers=h).json()["report"]
    assert latest["id"] == body["id"]
    other = make_user(client)
    assert client.get("/api/creator/reports/latest", headers=other["headers"]).json()["report"] is None


def test_daily_report_runs_once_a_day_and_notifies(client, db, fake_signals):
    u = make_user(client)
    client.put("/api/creator/profile", headers=u["headers"], json={"niche": "python programming"})
    uid = u["user"]["id"]
    for p in db.query(CreatorProfile).filter(CreatorProfile.user_id != uid).all():
        p.daily = False  # other tests' users
    db.commit()
    assert asyncio.run(studio.run_due_once(db)) == 1
    assert asyncio.run(studio.run_due_once(db)) == 0  # already done today
    n = db.query(Notification).filter(Notification.user_id == uid, Notification.kind == "creator.daily").one()
    assert n.title == "Content opportunities for python programming" and n.link == "/app/creator"
    assert db.get(CreatorProfile, uid).last_report_day == datetime.now(UTC).strftime("%Y-%m-%d")


# ------------------------------------------------------------------ packages
def test_package_needs_a_model_and_says_so(client):
    u = make_user(client)
    r = client.post("/api/creator/packages", json={"topic": "python on mobile"}, headers=u["headers"])
    assert r.status_code == 409 and "language model" in r.json()["detail"]
    st = client.get("/api/creator/status", headers=u["headers"]).json()
    assert st["llm"]["available"] is False and st["video_render"] is False
    assert {s["id"]: s["connected"] for s in st["sources"]}["youtube_api"] is False


def test_package_voiceover_thumbnail_and_approval_make_drafts_only(client, db, monkeypatch):
    u = make_user(client)
    h = u["headers"]
    provider = _llm(monkeypatch, "Here you go:\n```json\n" + json.dumps(PACKAGE) + "\n```")
    r = client.post("/api/creator/packages", json={"topic": "python on mobile"}, headers=h)
    assert r.status_code == 200, r.text
    p = r.json()
    c = p["content"]
    assert "never invent statistics" in provider.calls[0]["messages"][0]["content"]
    assert c["title"] == PACKAGE["titles"][0] and c["hashtags"] == ["python", "coding", "learnpython"]
    assert [x["title"] for x in c["chapters"]] == ["Intro", "Pick an app", "First script", "Practice plan", "Wrap-up"]
    assert c["chapters"][0]["time"] == "0:00" and c["est_seconds"] > 60 and c["word_count"] > 150
    assert p["checks"]["ok"] and any("No web sources" in w for w in p["checks"]["warnings"])
    pid = p["id"]
    # someone else cannot see it
    assert client.get(f"/api/creator/packages/{pid}", headers=make_user(client)["headers"]).status_code == 404

    # a title over YouTube's limit blocks approval
    bad = client.patch(f"/api/creator/packages/{pid}", json={"title": "x" * 101}, headers=h).json()
    assert not bad["checks"]["ok"] and "100 characters" in bad["checks"]["errors"][0]
    assert client.post(f"/api/creator/packages/{pid}/approve", headers=h).status_code == 400
    client.patch(f"/api/creator/packages/{pid}", json={"title": "Learn Python on your phone"}, headers=h)

    async def fake_tts(text_, voice, rate, pitch):
        return b"ID3fake-mp3", [(0.1, 3.05, "You can learn Python on your phone today."), (3.1, 2.0, "Next one.")]

    monkeypatch.setattr(studio, "_tts", fake_tts)
    v = client.post(f"/api/creator/packages/{pid}/voiceover", json={}, headers=h).json()
    assert v["has_voice"] and v["voice_seconds"] == 5.1
    assert v["subtitles"].startswith("1\n00:00:00,100 --> 00:00:03,100\nYou can learn Python on your phone today.\n\n2\n")
    mp3 = client.get(f"/api/creator/packages/{pid}/voiceover.mp3", headers=h)
    assert mp3.status_code == 200 and mp3.content == b"ID3fake-mp3" and mp3.headers["content-type"] == "audio/mpeg"
    srt = client.get(f"/api/creator/packages/{pid}/subtitles.srt", headers=h)
    assert srt.status_code == 200 and "attachment" in srt.headers["content-disposition"]

    t = client.post(f"/api/creator/packages/{pid}/thumbnail", json={"headline": "Python on mobile"}, headers=h).json()
    assert t["thumbnail"]["width"] == 1280 and t["thumbnail"]["height"] == 720
    png = client.get(t["thumbnail"]["slides"][0])
    assert png.status_code == 200 and png.content[:8] == b"\x89PNG\r\n\x1a\n"

    # changing the script invalidates the voiceover (it would no longer match)
    e = client.patch(f"/api/creator/packages/{pid}", json={"hook": "A new opening line for the video."},
                     headers=h).json()
    assert not e["has_voice"] and e["subtitles"] == ""

    a = client.post(f"/api/creator/packages/{pid}/approve", headers=h)
    assert a.status_code == 200, a.text
    drafts = a.json()["drafts"]
    assert sorted(d["platform"] for d in drafts) == ["instagram", "youtube"]
    posts = db.query(SocialPost).filter(SocialPost.id.in_([d["id"] for d in drafts])).all()
    assert all(x.status == "draft" and x.published_at is None and x.origin == "ai" for x in posts)
    yt = next(x for x in posts if x.platform == "youtube")
    assert "Chapters\n0:00 Intro" in yt.caption and json.loads(yt.extra)["video_title"] == "Learn Python on your phone"
    assert yt.media_id == t["thumbnail"]["id"]
    assert client.post(f"/api/creator/packages/{pid}/approve", headers=h).status_code == 409
    assert client.patch(f"/api/creator/packages/{pid}", json={"cta": "x"}, headers=h).status_code == 409
    assert client.delete(f"/api/creator/packages/{pid}", headers=h).json() == {"ok": True}


def test_model_errors_are_reported_not_faked(client, monkeypatch):
    u = make_user(client)
    _llm(monkeypatch, "I cannot help with that.")
    r = client.post("/api/creator/packages", json={"topic": "python on mobile"}, headers=u["headers"])
    assert r.status_code == 502 and "did not return a content package" in r.json()["detail"]


def test_checks_catch_platform_limits():
    c = studio.clean_content({**PACKAGE, "tags": ["t" * 60] * 9, "hashtags": [f"h{i}" for i in range(10)]})
    c["hashtags"] = [f"h{i}" for i in range(16)]
    c["description"] = "a <b> tag"
    errs = " ".join(studio.check(c)["errors"])
    assert "500 characters" in errs and "more than 15" in errs and "< or >" in errs


def test_srt_splits_long_sentences_and_never_overlaps():
    long = "word " * 40
    out = studio.srt([(0.0, 10.0, long.strip()), (9.9, 1.0, "Short one.")])
    blocks = out.strip().split("\n\n")
    assert len(blocks) == 4  # 200 characters -> 3 cues, plus the next sentence
    times = [b.split("\n")[1] for b in blocks]
    assert times[0].startswith("00:00:00,000") and times[-1].startswith("00:00:09,900")
    assert times[-2].endswith("00:00:09,900")  # clamped to the next cue's start


@pytest.mark.parametrize("phrase", ["find five youtube topics for my channel", "show me content opportunities",
                                    "what should I post today"])
def test_jarvis_opens_creator_studio(phrase):
    r = asyncio.run(actions.quick(phrase))
    assert r and r["actions"] == [{"type": "navigate", "view": "creator"}]


def test_a_failed_source_is_reported_as_a_failure_not_as_no_match(monkeypatch):
    async def busy(term, *, lang="en"):
        raise signals.SignalError("en.wikipedia.org returned HTTP 429 (rate limited)")

    async def sugg(term, *, lang="en", region="IN"):
        return [term]

    monkeypatch.setattr(signals, "wiki_article", busy)
    monkeypatch.setattr(signals, "suggestions", sugg)
    notes: list[str] = []
    sig = asyncio.run(studio.topic_signals("python basics", notes=notes))
    c = scoring.criteria("python basics", sig, {}, [])
    assert c["audience_demand"]["basis"] == "unknown"
    assert c["audience_demand"]["note"].startswith("Wikipedia was unavailable (en.wikipedia.org returned HTTP 429")
    assert notes == ["en.wikipedia.org returned HTTP 429 (rate limited)"]


def test_wikipedia_searches_only_for_topics_that_name_something_new():
    assert not studio.needs_own_article("python programming for beginners in tamil", "python programming")
    assert not studio.needs_own_article("python programming full course 2026", "python programming")
    assert studio.needs_own_article("python programming vscode", "python programming")
    assert studio.needs_own_article("personal finance podcast india", "personal finance india")
