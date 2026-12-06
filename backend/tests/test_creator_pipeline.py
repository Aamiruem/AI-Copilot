"""Creator orchestrator: the state machine, QA send-back, pause/resume/cancel/retry, versioned approvals,
real FFmpeg video rendering with verification, and the dashboard overview."""
import asyncio
import json
import subprocess

import pytest
from conftest import make_user, wait_for

import app.llm
from app.creator import media, pipeline, quality, studio
from app.llm import LLMResult
from app.models import SocialPost

PKG = {
    "titles": ["Learn Python on your phone", "Python without a laptop", "Python mobile setup"],
    "hook": "You can learn Python on your phone today. " * 3,
    "sections": [{"heading": "Pick an app", "text": "Install a Python app that runs code offline. " * 6},
                 {"heading": "First script", "text": "Type print hello world and press run. " * 6},
                 {"heading": "Practice plan", "text": "Do one small exercise every day for a week. " * 6}],
    "cta": "Subscribe for the next lesson.",
    "description": "Set up Python on a phone and write your first script.",
    "tags": ["python", "python on mobile", "learn python", "coding", "pydroid"],
    "hashtags": ["python", "coding", "learnpython"],
    "thumbnail": {"headline": "Python on mobile", "subline": "No laptop needed", "label": "Beginner"},
    "short": {"title": "Python on mobile", "script": "Learn Python on your phone. Install an app. Run one line."},
    "reel": {"script": "Three steps.", "caption": "Python on your phone in 3 steps", "hashtags": ["python"]},
    "pinned_comment": "Which phone do you use?",
    "publishing_notes": "Post the Short first.",
}
HINDI = {**PKG, "hook": "आज हम सीखेंगे कि फ़ोन पर Python कैसे चलाएँ। " * 3,
         "sections": [{"heading": "ऐप चुनें", "text": "एक Python ऐप इंस्टॉल करें जो बिना इंटरनेट के चलता है। " * 6},
                      {"heading": "पहली स्क्रिप्ट", "text": "print लिखें और रन दबाएँ। यह पूरा प्रोग्राम है। " * 6},
                      {"heading": "अभ्यास", "text": "हर दिन एक छोटा अभ्यास करें, एक हफ़्ते तक। " * 6}],
         "cta": "अगले पाठ के लिए सब्सक्राइब करें।"}
REVIEW = {"claims": [{"claim": "Python runs on phones", "support": "common knowledge", "note": ""}],
          "language_issues": []}


class Model:
    """Fake model: replies in order; an optional delay lets tests pause or cancel a running step."""

    name, model, available = "fake", "fake-1", True

    def __init__(self, *replies, delay: float = 0.0):
        self.replies, self.delay, self.prompts = list(replies), delay, []

    async def complete(self, messages, tools=None):
        self.prompts.append(messages[0]["content"])
        if self.delay:
            await asyncio.sleep(self.delay)
        r = self.replies.pop(0) if self.replies else REVIEW
        return LLMResult(content=r if isinstance(r, str) else json.dumps(r, ensure_ascii=False), model="fake-1")


def use(monkeypatch, model: Model) -> Model:
    monkeypatch.setattr(app.llm, "get_provider", lambda *a, **k: model)
    return model


def wait_stage(client, h, pid, stages, timeout=60.0) -> dict:
    def check():
        d = client.get(f"/api/creator/packages/{pid}", headers=h).json()
        return d if d["stage"] in stages and not d.get("running") else None
    return wait_for(check, timeout=timeout, interval=0.1)


def start(client, h, **body) -> dict:
    r = client.post("/api/creator/packages", json={"topic": "python on mobile", **body}, headers=h)
    assert r.status_code == 202, r.text
    return r.json()


# ------------------------------------------------------------------ the state machine
def test_pipeline_runs_every_stage_then_versioned_approval(client, db, monkeypatch):
    u = make_user(client)
    h = u["headers"]
    model = use(monkeypatch, Model(PKG, REVIEW))
    pid = start(client, h)["id"]
    d = wait_stage(client, h, pid, {"waiting_for_approval", "needs_revision", "failed"})
    assert d["stage"] == "waiting_for_approval", d["stage_log"]
    seen = [e["stage"] for e in d["stage_log"]]
    for s in ["understanding", "researching", "planning", "generating", "editing", "producing", "validating",
              "waiting_for_approval"]:
        assert s in seen
    assert seen.index("researching") < seen.index("generating") < seen.index("waiting_for_approval")
    assert len(model.prompts) == 2 and "LANGUAGE: Write everything in clear, simple English." in model.prompts[0]
    q = d["quality"]
    assert q["status"] in {"pass", "warn"} and q["ai_reviewed"]
    areas = {i["area"]: i for i in q["items"]}
    assert areas["Language"]["level"] == "ok" and areas["Fact review"]["how"] == "model"
    assert areas["Copyright"]["level"] == "ok"

    # approve -> drafts only, tied to version 1
    a = client.post(f"/api/creator/packages/{pid}/approve", json={"platforms": ["youtube"]}, headers=h)
    assert a.status_code == 200, a.text
    assert [x["platform"] for x in a.json()["drafts"]] == ["youtube"] and a.json()["stage"] == "approved"
    hist = client.get(f"/api/creator/packages/{pid}/approvals", headers=h).json()["approvals"]
    assert hist[0]["decision"] == "approved" and hist[0]["version"] == 1 and hist[0]["matches_current"]
    post_id = hist[0]["post_ids"][0]
    assert db.get(SocialPost, post_id).status == "draft"

    # changed content needs a new approval: editing withdraws it and removes the unpublished draft
    assert client.patch(f"/api/creator/packages/{pid}", json={"cta": "Follow for more."}, headers=h).status_code == 409
    e = client.patch(f"/api/creator/packages/{pid}?withdraw_approval=true", json={"cta": "Follow for more."},
                     headers=h).json()
    assert e["stage"] == "waiting_for_approval" and e["version"] == 2 and e["post_ids"] == []
    db.expire_all()
    assert db.get(SocialPost, post_id) is None
    hist = client.get(f"/api/creator/packages/{pid}/approvals", headers=h).json()["approvals"]
    assert hist[0]["decision"] == "superseded" and not hist[0]["matches_current"]
    a2 = client.post(f"/api/creator/packages/{pid}/approve", json={}, headers=h).json()
    assert sorted(x["platform"] for x in a2["drafts"]) == ["instagram", "youtube"]
    hist = client.get(f"/api/creator/packages/{pid}/approvals", headers=h).json()["approvals"]
    assert hist[0]["version"] == 2 and hist[0]["matches_current"]

    ov = client.get("/api/creator/overview", headers=h).json()
    assert ov["packages"] == 1 and ov["approved"] == 1 and ov["approvals"] == 2
    assert sum(x["packages"] for x in ov["per_day"]) == 1 and ov["avg_quality"] is not None


def test_qa_sends_critical_problems_back_to_the_script_agent_once(client, monkeypatch):
    u = make_user(client)
    h = u["headers"]
    model = use(monkeypatch, Model(PKG, HINDI, REVIEW))  # asked for Hindi, first draft comes back in English
    pid = start(client, h, language="hi")["id"]
    d = wait_stage(client, h, pid, {"waiting_for_approval", "needs_revision", "failed"})
    assert d["stage"] == "waiting_for_approval", d["stage_log"]
    assert any("sent back to the script agent" in e["detail"] for e in d["stage_log"])
    assert "Devanagari" in model.prompts[0] and "FIX THESE PROBLEMS" in model.prompts[1]
    assert "Hindi was requested" in model.prompts[1] and len(model.prompts) == 3  # 2 drafts + 1 review
    # still wrong after the correction round -> needs revision, and it cannot be approved
    use(monkeypatch, Model(PKG, PKG, REVIEW))
    pid2 = start(client, h, language="hi")["id"]
    d2 = wait_stage(client, h, pid2, {"waiting_for_approval", "needs_revision", "failed"})
    assert d2["stage"] == "needs_revision" and d2["quality"]["status"] == "fail"
    assert client.post(f"/api/creator/packages/{pid2}/approve", json={}, headers=h).status_code == 409
    # regenerate with notes -> a new version that passes
    use(monkeypatch, Model(HINDI, REVIEW))
    r = client.post(f"/api/creator/packages/{pid2}/regenerate", json={"instructions": "Use Hindi throughout"},
                    headers=h)
    assert r.status_code == 200
    d3 = wait_stage(client, h, pid2, {"waiting_for_approval", "needs_revision", "failed"})
    assert d3["stage"] == "waiting_for_approval" and d3["version"] == 2 and d3["instructions"] == "Use Hindi throughout"


def test_failure_is_reported_and_retry_resumes_at_that_step(client, monkeypatch):
    u = make_user(client)
    h = u["headers"]
    use(monkeypatch, Model("I cannot help with that."))
    pid = start(client, h)["id"]
    d = wait_stage(client, h, pid, {"failed", "waiting_for_approval"})
    assert d["stage"] == "failed" and "did not return a content package" in d["error"]
    assert d["resume_from"] == "generating"
    use(monkeypatch, Model(PKG, REVIEW))
    assert client.post(f"/api/creator/packages/{pid}/retry", headers=h).status_code == 200
    d = wait_stage(client, h, pid, {"failed", "waiting_for_approval"})
    assert d["stage"] == "waiting_for_approval" and d["error"] == ""
    assert client.post(f"/api/creator/packages/{pid}/retry", headers=h).status_code == 409


def test_pause_resume_and_cancel(client, monkeypatch):
    u = make_user(client)
    h = u["headers"]
    use(monkeypatch, Model(PKG, REVIEW, delay=0.6))
    pid = start(client, h)["id"]
    wait_for(lambda: client.get(f"/api/creator/packages/{pid}", headers=h).json()["stage"] == "generating")
    assert client.post(f"/api/creator/packages/{pid}/pause", headers=h).json()["message"].startswith("Pausing")
    d = wait_stage(client, h, pid, {"paused"})
    assert d["resume_from"] == "editing" and d["content"]["title"]  # the running step finished first
    assert client.post(f"/api/creator/packages/{pid}/resume", headers=h).status_code == 200
    assert wait_stage(client, h, pid, {"waiting_for_approval"})["stage"] == "waiting_for_approval"

    use(monkeypatch, Model(PKG, REVIEW, delay=5))
    pid2 = start(client, h)["id"]
    wait_for(lambda: client.get(f"/api/creator/packages/{pid2}", headers=h).json()["stage"] == "generating")
    assert client.post(f"/api/creator/packages/{pid2}/cancel", headers=h).status_code == 200
    d2 = wait_stage(client, h, pid2, {"cancelled"}, timeout=10)
    assert d2["stage_log"][-1]["detail"] == "Cancelled by you."
    assert client.delete(f"/api/creator/packages/{pid2}", headers=h).json() == {"ok": True}


def test_reject_is_recorded(client, monkeypatch):
    u = make_user(client)
    h = u["headers"]
    use(monkeypatch, Model(PKG, REVIEW))
    pid = start(client, h)["id"]
    wait_stage(client, h, pid, {"waiting_for_approval"})
    r = client.post(f"/api/creator/packages/{pid}/reject", json={"reason": "Too basic"}, headers=h).json()
    assert r["stage"] == "rejected"
    hist = client.get(f"/api/creator/packages/{pid}/approvals", headers=h).json()["approvals"]
    assert hist[0]["decision"] == "rejected" and hist[0]["reason"] == "Too basic"
    assert client.post(f"/api/creator/packages/{pid}/approve", json={}, headers=h).status_code == 409


# ------------------------------------------------------------------ real media production
@pytest.fixture()
def tone(tmp_path):
    exe = media.ffmpeg_exe()
    if not exe:
        pytest.skip("FFmpeg not available")
    out = tmp_path / "tone.mp3"
    subprocess.run([exe, "-y", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=330:duration=6",
                    "-c:a", "libmp3lame", "-b:a", "48k", str(out)], check=True, timeout=60)
    return out.read_bytes()


def test_full_production_renders_and_verifies_both_videos(client, monkeypatch, tone):
    u = make_user(client)
    h = u["headers"]
    use(monkeypatch, Model(PKG, REVIEW))

    async def fake_tts(text, voice, rate, pitch):
        return tone, [(0.0, 2.9, "Learn Python on your phone."), (3.0, 1.4, "Install an app."),
                      (4.5, 1.5, "Run one line.")]

    monkeypatch.setattr(studio, "_tts", fake_tts)
    pid = start(client, h, full=True)["id"]
    d = wait_stage(client, h, pid, {"waiting_for_approval", "needs_revision", "failed"}, timeout=240)
    assert d["stage"] == "waiting_for_approval", d["stage_log"]
    assert d["has_voice"] and d["has_thumbnail"] and d["videos"] == ["long", "short"]
    long, short = d["video_meta"]["long"], d["video_meta"]["short"]
    assert (long["width"], long["height"]) == (1920, 1080) and abs(long["seconds"] - 6.0) <= 1.5
    assert (short["width"], short["height"]) == (1080, 1920) and short["audio"] == "aac"
    assert long["scenes"] == 5 and short["scenes"] >= 2
    assert d["has_short_voice"] and d["short_subtitles"].startswith("1\n00:00:00,000")
    mp4 = client.get(f"/api/creator/packages/{pid}/video/long.mp4", headers=h)
    assert mp4.status_code == 200 and mp4.content[4:8] == b"ftyp"
    videos = [i for i in d["quality"]["items"] if i["area"] == "Video"]
    assert len(videos) == 2 and all(i["level"] == "ok" for i in videos)
    # changing the script makes the long video stale: it is removed, not silently kept
    e = client.patch(f"/api/creator/packages/{pid}", json={"hook": "A brand new opening line for this video."},
                     headers=h).json()
    assert e["videos"] == ["short"] and not e["has_voice"]
    assert client.get(f"/api/creator/packages/{pid}/video/long.mp4", headers=h).status_code == 404


# ------------------------------------------------------------------ units
def test_scene_timing_and_helpers():
    parts = media.shares(["a" * 10, "b" * 30, "c" * 60], 20.0)
    assert round(sum(parts), 3) == 20.0 and parts[0] >= 2.0 and parts[2] > parts[1]
    scenes = media.short_scenes([(0.0, 1.0, "One."), (1.2, 1.0, "Two."), (2.5, 1.0, "Three is longer here.")], 4.0,
                                "T")
    assert [round(s, 2) for _, s in scenes] == [2.5, 1.5] and scenes[0][0]["headline"] == "One. Two."
    c, fixes = studio.autofix({"title": "word " * 30, "description": "<b>", "tags": ["t" * 60] * 10,
                               "hashtags": [f"h{i}" for i in range(20)], "reel": {}})
    assert len(c["title"]) <= 100 and c["description"] == "(b)" and len(c["hashtags"]) == 3 and len(fixes) == 4
    assert quality.language_ok("hi", "यह हिंदी है")[0] and not quality.language_ok("hi", "this is english")[0]
    assert not quality.language_ok("hinglish", "यह हिंदी है")[0] and quality.language_ok("hinglish", "Aaj hum")[0]
    assert quality.source_tier("https://docs.python.org/3/") == "official"
    assert quality.source_tier("https://en.wikipedia.org/wiki/X") == "reference"
    assert quality.source_tier("https://randomblog.example/x") == "unverified"
    hits = quality.copy_overlap("so the quick brown fox jumps over the lazy dog every day",
                                [{"url": "u", "snippet": "the quick brown fox jumps over the lazy dog"}])
    assert hits and hits[0]["url"] == "u"
    assert pipeline.LABELS["waiting_for_approval"] == "Waiting for approval"


@pytest.mark.parametrize("phrase,expect", [
    ("show my content approval queue", {"type": "navigate", "view": "creator", "tab": "approvals"}),
    ("Prepare a complete YouTube tutorial on LangChain agents in Hindi",
     {"type": "creator_start", "topic": "langchain agents", "language": "hi", "full": True}),
    ("create an instagram reel about chatgpt tips",
     {"type": "creator_start", "topic": "chatgpt tips", "language": "", "full": True}),
    ("prepare next week's content calendar", {"type": "navigate", "view": "social-calendar"}),
    ("analyze my latest videos", {"type": "navigate", "view": "social-analytics"}),
    ("find today's trending AI topics", {"type": "navigate", "view": "creator"}),
])
def test_creator_voice_commands(phrase, expect):
    from app.jarvis import actions

    r = asyncio.run(actions.quick(phrase))
    assert r["actions"] == [expect]
    if expect["type"] == "creator_start":
        assert "nothing is published" in r["reply"]


def test_briefing_greets_with_true_creator_status(client, db, monkeypatch):
    from app.jarvis import actions, agents
    from app.models import CreatorReport, JarvisSettings, dumps

    async def no_news(topic=""):
        raise RuntimeError("offline")

    monkeypatch.setattr(actions, "news", no_news)
    u = make_user(client)
    uid = u["user"]["id"]
    s = JarvisSettings(user_id=uid, tz_offset_min=0)
    d = asyncio.run(agents.digest(db, uid, s))
    assert "Creator Intelligence" not in d["spoken"]  # no creator profile: nothing claimed
    client.put("/api/creator/profile", headers=u["headers"], json={"niche": "ai tools", "address_as": "Sir"})
    d = asyncio.run(agents.digest(db, uid, s))
    assert "Your Creator Intelligence System is ready." in d["spoken"] and "found new AI" not in d["spoken"]
    db.add(CreatorReport(user_id=uid, niche="ai tools", text="x", opportunities=dumps(
        [{"topic": "ai agents explained", "score": 71, "confidence_label": "medium", "format": "Long video"}])))
    db.commit()
    d = asyncio.run(agents.digest(db, uid, s))
    assert d["spoken"].startswith(d["greeting"] + ", Sir. JARVIS is online.")
    assert "Would you like me to prepare today's content?" in d["spoken"]
    assert "top: ai agents explained (71/100)" in d["spoken"]
