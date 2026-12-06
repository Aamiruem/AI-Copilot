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
from app.models import CreatorProfile, Notification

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

    async def wiki_article(term, *, lang="en", match=None):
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
    assert st["llm"]["available"] is False and st["video_render"] is bool(st["video_render"])
    assert {s["id"]: s["connected"] for s in st["sources"]}["youtube_api"] is False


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
    async def busy(term, *, lang="en", match=None):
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


def test_scan_skips_other_language_audiences_and_matches_acronyms():
    from app.creator.studio import _title_matches, for_language

    cands = [{"topic": t} for t in ("python machine learning in tamil", "ai tools bangla tutorial",
                                    "ai tools in hindi", "ai tools for students")]
    keep, dropped = for_language(cands, "hinglish", "AI tools")
    assert [c["topic"] for c in keep] == ["ai tools in hindi", "ai tools for students"] and dropped == 2
    assert len(for_language(cands, "en", "tamil python")[0]) == 3  # the niche itself asks for Tamil
    assert _title_matches("Artificial intelligence", "AI tools")
    assert _title_matches("Large language model", "LLMs explained")
    assert not _title_matches("F Sharp (programming language)", "python programming")
