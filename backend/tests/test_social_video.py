"""Social video: rendering and editing real MP4 files, publishing video through mocked platform APIs, the daily run."""
import json
import subprocess
from datetime import UTC, datetime, timedelta

import httpx
import pytest

from app.creator import media as ff
from app.creator import studio
from app.models import SocialMedia, SocialPost, SocialSettings
from app.social import rules, service, video, video_connectors
from conftest import ScriptedProvider, make_user, text, wait_for
from test_social import act, add_account, connect_sandbox, mock_api, set_mode  # noqa: F401 - mock_api is a fixture

SCENES = [{"headline": "Set a timeout", "say": "Every network call needs a timeout. Without one a page can hang."},
          {"headline": "Follow for more", "say": "Try it in your next project."}]


def make_file(path, *args):
    subprocess.run([ff.ffmpeg_exe(), "-y", "-loglevel", "error", *args, str(path)], check=True)
    return path.read_bytes()


@pytest.fixture()
def voice(monkeypatch, tmp_path):
    audio = make_file(tmp_path / "v.mp3", "-f", "lavfi", "-i", "sine=frequency=220:duration=1.2")
    said = []

    async def tts(words, name, rate, pitch):
        said.append((name, words))
        return audio, [(0.0, 1.2, words)]

    monkeypatch.setattr(studio, "_tts", tts)
    return said


@pytest.fixture()
def clip(tmp_path):
    return make_file(tmp_path / "c.mp4", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=25:duration=4", "-f", "lavfi",
                     "-i", "sine=duration=4", "-shortest", "-pix_fmt", "yuv420p")


def finished(client, user, vid, timeout=90):
    def check():
        v = client.get(f"/api/social/videos/{vid}", headers=user["headers"]).json()
        return v if v["state"] in {"ready", "failed"} else None

    return wait_for(check, timeout, 0.2)


def ready_video(db, user, seconds=20.0, size=(1080, 1920), scenes=None, data=b"0" * 5000):
    """A finished video without rendering one, for the publishing tests."""
    m = video.new_row(db, user["user"]["id"], "Timeouts", {"origin": "ai", "state": "ready", "seconds": seconds,
                                                            "scenes": scenes or []})
    folder = service.media_dir(m.user_id)
    (folder / f"{m.public_token}.mp4").write_bytes(data)
    from PIL import Image

    Image.new("RGB", (90, 160)).save(folder / f"{m.public_token}.png")
    m.files = json.dumps([f"{m.public_token}.png", f"{m.public_token}.mp4"])
    m.width, m.height, m.bytes = *size, len(data)
    db.commit()
    return m


def video_post(client, user, platform, media_id, caption="Every network call needs a timeout.", **extra):
    r = client.post("/api/social/posts", headers=user["headers"], json={
        "title": "Timeouts", "submit": True, "media_id": media_id,
        "variants": [{"platform": platform, "caption": caption, **extra}]})
    assert r.status_code == 201, r.text
    return r.json()[0]


# ------------------------------------------------------------------ making videos
def test_ai_video_is_rendered_served_and_published_to_the_sandbox(client, user, db, voice):
    h = user["headers"]
    connect_sandbox(client, user)
    r = client.post("/api/social/videos", headers=h, json={"title": "Timeouts", "scenes": SCENES, "voice": "male"})
    assert r.status_code == 202, r.text
    v = finished(client, user, r.json()["id"])
    assert v["state"] == "ready", v["error"]
    assert (v["width"], v["height"]) == (1080, 1920) and abs(v["seconds"] - 3.1) < 0.6
    assert {n for n, _ in voice} == {"en-IN-PrabhatNeural"}
    path = service.video_file(db.get(SocialMedia, v["id"]))
    info = ff.probe(ff.ffmpeg_exe(), path)
    assert info["video"] == "h264" and info["audio"] == "aac"

    part = client.get(v["video"], headers={"Range": "bytes=0-99"})  # players and Instagram ask for ranges
    assert part.status_code == 206 and len(part.content) == 100 and part.headers["content-type"] == "video/mp4"
    assert client.get(v["slides"][0]).content[:4] == b"\x89PNG"
    assert "attachment" in client.get(v["video"].split("?")[0] + "?download=1").headers["content-disposition"]
    assert v["id"] not in [m["id"] for m in client.get("/api/social/media", headers=h).json()]
    assert client.get(f"/api/social/videos/{v['id']}", headers=make_user(client)["headers"]).status_code == 404

    p = video_post(client, user, "sandbox", v["id"])
    act(client, user, p["id"], "approve")
    out = act(client, user, p["id"], "publish")
    assert out["status"] == "success" and out["media"]["video"]
    # what was approved is what stays: the video can no longer be changed or deleted
    assert client.put(f"/api/social/videos/{v['id']}", headers=h, json={"scenes": SCENES}).status_code == 422
    assert client.delete(f"/api/social/media/{v['id']}", headers=h).status_code == 422


def test_upload_is_converted_and_edited_from_the_original(client, user, db, clip):
    h = user["headers"]
    bad = client.post("/api/social/videos/upload", headers=h, files={"file": ("a.mp4", b"not a video", "video/mp4")})
    assert bad.status_code == 422 and "not a readable video" in bad.json()["detail"]
    assert client.post("/api/social/videos/upload", headers=h, files={"file": ("a.exe", b"x")}).status_code == 415
    r = client.post("/api/social/videos/upload", headers=h, files={"file": ("My clip.mp4", clip, "video/mp4")})
    assert r.status_code == 202, r.text
    v = finished(client, user, r.json()["id"])
    assert v["state"] == "ready" and v["title"] == "My clip" and (v["width"], v["height"]) == (640, 360), v["error"]
    url = f"/api/social/videos/{v['id']}/edit"
    assert client.post(url, headers=h, json={"start": 2, "end": 2.4}).status_code == 422
    for body, seconds, audio in (({"start": 1, "end": 3, "format": "vertical", "text": "Watch this", "logo": True}, 2, True),
                                 ({"start": 0, "end": 4, "format": "square", "fit": "crop", "speed": 2, "mute": True}, 2, False)):
        assert client.post(url, headers=h, json=body).status_code == 202
        e = finished(client, user, v["id"])
        assert e["state"] == "ready", e["error"]
        w, hh, *_ = video.FORMATS[body["format"]]
        assert (e["width"], e["height"]) == (w, hh) and abs(e["seconds"] - seconds) < 0.4 and e["has_audio"] is audio
        assert e["video"] != v["video"]  # new address, so no stale copy is played
    folder = service.media_dir(user["user"]["id"])
    assert client.delete(f"/api/social/media/{v['id']}", headers=h).status_code == 204
    assert not list(folder.iterdir())  # original, cover and result are all gone


def test_script_needs_a_model_and_bad_input_is_refused(client, user, monkeypatch):
    h = user["headers"]
    r = client.post("/api/social/videos/script", headers=h, json={"topic": "Timeouts"})
    assert r.status_code == 422 and "language model" in r.json()["detail"]
    provider = ScriptedProvider([text(json.dumps({"title": "Timeouts", "scenes": SCENES}))])
    monkeypatch.setattr(service, "_llm", lambda: provider)
    out = client.post("/api/social/videos/script", headers=h, json={"topic": "Timeouts", "language": "hinglish"}).json()
    assert len(out["scenes"]) == 2 and "Hinglish" in provider.calls[0]["messages"][0]["content"]
    for body in ({"scenes": []}, {"scenes": SCENES, "format": "cinema"}, {"scenes": SCENES, "voice": "robot"}):
        assert client.post("/api/social/videos", headers=h, json=body).status_code == 422


def test_captions_follow_the_voice_without_lonely_words():
    chunks = video.caption_chunks([(1.0, 3.0, "one two three four five six")])
    assert [c[2] for c in chunks] == ["one two three four five six"]
    chunks = video.caption_chunks([(0.0, 4.0, "a1 a2 a3 a4 a5 b1 b2 b3")])
    assert len(chunks) == 2 and chunks[0][0] == 0 and abs(sum(c[1] for c in chunks) - 4.0) < 1e-6


# ------------------------------------------------------------------ rules
def test_video_limits_and_what_the_video_says_are_checked(client, user, db):
    long = rules.validate("x", "Hi", [], "", "", 1, video={"seconds": 200, "bytes": 10})
    assert not long["ok"] and "140 seconds" in long["errors"][0]
    big = rules.validate("telegram", "Hi", [], "", "", 1, video={"seconds": 5, "bytes": 60 * 1024 * 1024})
    assert "50 MB" in big["errors"][0]
    connect_sandbox(client, user)
    set_mode(client, user, "autopilot")
    risky = ready_video(db, user, scenes=[{"headline": "Only $99", "say": "We guarantee results."}])
    p = video_post(client, user, "sandbox", risky.id)
    assert p["status"] == "pending_approval" and {"pricing", "commitment"} <= {f["code"] for f in p["risk_flags"]}


# ------------------------------------------------------------------ platforms
def test_youtube_upload_refreshes_the_token_and_reports_a_forced_private_video(client, user, db, mock_api):  # noqa: F811
    state = {"privacy": "private", "body": b"", "meta": {}}

    def handler(req):
        path = req.url.path
        if path == "/token":
            return httpx.Response(200, json={"access_token": "minted"})
        if path == "/youtube/v3/channels":
            return httpx.Response(200, json={"items": [{"id": "UC1", "snippet": {"title": "Aamir", "customUrl": "@a"}}]})
        if path == "/upload/youtube/v3/videos":
            state["meta"] = json.loads(req.content)
            return httpx.Response(200, headers={"location": "https://www.googleapis.com/session/1"})
        if path == "/session/1":
            state["body"] = req.content
            return httpx.Response(200, json={"id": "vid123"})
        return httpx.Response(200, json={"items": [{
            "snippet": {"description": state["meta"]["snippet"]["description"]},
            "status": {"privacyStatus": state["privacy"], "uploadStatus": "processed"},
            "statistics": {"viewCount": "7", "likeCount": "2"}}]})

    calls = mock_api(handler)
    r = client.post("/api/social/accounts", headers=user["headers"], json={
        "platform": "youtube", "credentials": {"client_id": "id", "client_secret": "s", "refresh_token": "r"}})
    assert r.status_code == 201 and r.json()["handle"] == "@a", r.text
    m = ready_video(db, user)
    set_mode(client, user, "autopilot")
    p = video_post(client, user, "youtube", m.id, extra={"video_title": "Timeouts", "tags": ["python"]})
    assert p["status"] == "approved" and p["can_publish"]
    out = act(client, user, p["id"], "publish")
    assert state["body"] == b"0" * 5000 and state["meta"]["status"]["privacyStatus"] == "public"
    assert out["status"] == "verification_required" and "private" in out["verification"]["detail"]
    assert out["platform_post_id"] == "vid123"
    state["privacy"] = "public"
    n = sum(1 for c in calls if c.url.path == "/session/1")
    again = act(client, user, p["id"], "verify")
    assert again["status"] == "success" and again["metrics"] == {"views": 7, "likes": 2}
    assert sum(1 for c in calls if c.url.path == "/session/1") == n == 1  # verified, never uploaded twice


def test_instagram_reel_waits_for_processing(client, user, db, mock_api, monkeypatch):  # noqa: F811
    monkeypatch.setattr(service.settings, "public_api_url", "https://api.example.com")
    monkeypatch.setattr(video_connectors, "POLL_SECONDS", 0)
    sent, polls = {}, iter(["IN_PROGRESS", "FINISHED"])

    def handler(req):
        path = req.url.path
        if path.endswith("/media") and req.method == "POST":
            sent.update(httpx.QueryParams(req.content.decode()))
            return httpx.Response(200, json={"id": "cont"})
        if path.endswith("/cont"):
            return httpx.Response(200, json={"status_code": next(polls)})
        if path.endswith("/media_publish"):
            return httpx.Response(200, json={"id": "reel1"})
        if path.endswith("/insights"):
            return httpx.Response(200, json={"data": []})
        return httpx.Response(200, json={"id": "reel1", "caption": sent["caption"], "permalink": "https://ig/reel1"})

    mock_api(handler)
    add_account(db, user, "instagram", {"access_token": "t"})
    set_mode(client, user, "autopilot")
    m = ready_video(db, user)
    out = act(client, user, video_post(client, user, "instagram", m.id)["id"], "publish")
    assert out["status"] == "success", out["error"]
    assert sent["media_type"] == "REELS"
    assert sent["video_url"] == f"https://api.example.com/api/social/public-media/{m.public_token}/video.mp4"


@pytest.mark.parametrize("platform", ["x", "linkedin", "facebook", "threads", "telegram", "bluesky", "pinterest"])
def test_every_other_platform_gets_the_whole_file(client, user, db, mock_api, monkeypatch, platform):  # noqa: F811
    monkeypatch.setattr(service.settings, "public_api_url", "https://api.example.com")
    monkeypatch.setattr(video_connectors, "POLL_SECONDS", 0)
    monkeypatch.setattr(video_connectors, "X_CHUNK", 3000)
    data = b"MP4DATA!" * 625  # 5000 bytes
    caption = "Every network call needs a timeout."
    got = []

    def handler(req):
        path, method = req.url.path, req.method
        got.append((method, path, req.content))
        if "initializeUpload" in str(req.url):
            half = [{"uploadUrl": "https://up.li/1", "firstByte": 0, "lastByte": 2499},
                    {"uploadUrl": "https://up.li/2", "firstByte": 2500, "lastByte": 4999}]
            return httpx.Response(200, json={"value": {"video": "urn:li:video:1", "uploadInstructions": half}})
        if req.url.host == "up.li":
            return httpx.Response(200, headers={"etag": f'"{path[1:]}"'})
        if "finalizeUpload" in str(req.url):
            assert json.loads(req.content)["finalizeUploadRequest"]["uploadedPartIds"] == ["1", "2"]
            return httpx.Response(200)
        if path.startswith("/rest/videos/"):
            return httpx.Response(200, json={"status": "AVAILABLE"})
        if path == "/rest/posts":
            return httpx.Response(201, headers={"x-restli-id": "urn:li:share:9"})
        if path.endswith(("/upload/initialize", "/finalize")):
            return httpx.Response(200, json={"data": {"id": "m1"}})
        if path.endswith("/append"):
            return httpx.Response(200, json={})
        if path == "/2/tweets":
            return httpx.Response(201, json={"data": {"id": "1"}})
        if path.endswith("/sendVideo"):
            return httpx.Response(200, json={"ok": True, "result": {"message_id": 5, "caption": caption,
                                                                    "video": {"file_id": "v1"},
                                                                    "chat": {"id": -1001, "username": "chan"}}})
        if path.endswith("createSession"):
            return httpx.Response(200, json={"accessJwt": "j", "did": "did:1", "handle": "me.bsky.social"})
        if path.endswith("uploadBlob"):
            return httpx.Response(200, json={"blob": {"$type": "blob"}})
        if path.endswith("createRecord"):
            assert json.loads(req.content)["record"]["embed"]["$type"] == "app.bsky.embed.video"
            return httpx.Response(200, json={"uri": "at://did:1/app.bsky.feed.post/k1"})
        if path.endswith("getPosts"):
            return httpx.Response(200, json={"posts": [{"record": {"text": caption}, "author": {"handle": "me"},
                                                        "embed": {"$type": "app.bsky.embed.video#view"}}]})
        if path == "/v5/media" and method == "POST":
            return httpx.Response(201, json={"media_id": "55", "upload_url": "https://s3.pin/up",
                                             "upload_parameters": {"key": "k"}})
        if path == "/v5/media/55":
            return httpx.Response(200, json={"status": "succeeded"})
        if path == "/v5/pins" and method == "POST":
            assert json.loads(req.content)["media_source"]["source_type"] == "video_id"
            return httpx.Response(201, json={"id": "p1"})
        if path.endswith("/insights"):
            return httpx.Response(200, json={"data": [{"name": "views", "values": [{"value": 7}]}]})
        # everything else reads the post back (each platform names the text differently)
        return httpx.Response(200, json={"id": "9", "status": "FINISHED", "description": caption, "commentary": caption,
                                         "text": caption, "content": {}, "permalink_url": "/page/videos/9/",
                                         "data": {"id": "1", "text": caption, "attachments": {"media_keys": ["a"]}}})

    mock_api(handler)
    add_account(db, user, platform, {"access_token": "t", "bot_token": "123456789:" + "A" * 35, "identifier": "me",
                                     "app_password": "p"}, external_id="42")
    set_mode(client, user, "autopilot")
    m = ready_video(db, user, data=data)
    p = video_post(client, user, platform, m.id, caption, extra={"pin_title": "Timeouts"})
    assert p["status"] == "approved", p["checks"]
    out = act(client, user, p["id"], "publish")
    assert out["status"] == "success", (out["error"], out["verification"])
    if platform == "threads":
        assert any(b"media_type=VIDEO" in body and b"video.mp4" in body for _, _, body in got)
    else:
        sent = b"".join(body for _, _, body in got)
        assert sent.count(b"MP4DATA!") >= 623  # chunks may cut a marker in half; nothing is missing or sent twice
        assert sent.count(b"MP4DATA!") <= 625


def test_a_failed_processing_is_reported_and_an_interrupted_upload_needs_a_person(client, user, db, mock_api, monkeypatch):  # noqa: F811
    monkeypatch.setattr(service.settings, "public_api_url", "https://api.example.com")
    mock_api(lambda req: httpx.Response(200, json={"id": "c", "status_code": "ERROR", "status": "Bad codec"}))
    add_account(db, user, "instagram", {"access_token": "t"})
    set_mode(client, user, "autopilot")
    p = video_post(client, user, "instagram", ready_video(db, user).id)
    out = act(client, user, p["id"], "publish")
    assert out["status"] == "failed" and "Bad codec" in out["error"] and not out["next_retry_at"]

    row = db.get(SocialPost, p["id"])
    db.refresh(row)
    row.status, row.updated_at = "publishing", datetime.now(UTC) - timedelta(hours=1)
    db.commit()
    client.portal.call(service.run_due_once)
    db.refresh(row)
    assert row.status == "verification_required"


# ------------------------------------------------------------------ the daily video
def test_daily_video_runs_once_a_day_from_the_topic_queue_and_waits_for_approval(client, user, db, voice, monkeypatch):
    h = user["headers"]
    connect_sandbox(client, user)
    plan = {"enabled": True, "time": "00:00", "platforms": ["sandbox"], "format": "square", "topics": ["Timeouts", "Retries"]}
    r = client.put("/api/social/settings", headers=h, json={"video_plan": plan})
    assert r.status_code == 200 and r.json()["video_plan"]["language"] == "en", r.text
    assert client.put("/api/social/settings", headers=h, json={"video_plan": {"time": "8am"}}).status_code == 422
    provider = ScriptedProvider([
        text(json.dumps({"title": "Timeouts matter", "scenes": SCENES})),
        text(json.dumps({"title": "x", "posts": {"sandbox": {"caption": "Set a timeout on every call."}}}))])
    monkeypatch.setattr(service, "_llm", lambda: provider)
    assert client.portal.call(service.run_due_once)["videos"] >= 1
    vid = client.get("/api/social/videos", headers=h).json()["items"][0]["id"]
    v = finished(client, user, vid)
    assert v["state"] == "ready" and v["title"] == "Timeouts matter" and v["width"] == v["height"] == 1080, v["error"]
    assert "Timeouts" in provider.calls[0]["messages"][0]["content"]
    p = client.get("/api/social/posts", headers=h).json()["items"][0]
    assert p["status"] == "pending_approval" and p["media_id"] == vid and p["origin"] == "autopilot"
    s = client.get("/api/social/settings", headers=h).json()
    assert s["video_plan"]["topics"] == ["Retries"]
    client.portal.call(service.run_due_once)
    assert len(client.get("/api/social/videos", headers=h).json()["items"]) == 1  # not again today
    o = client.get("/api/social/overview", headers=h).json()
    assert o["video_plan"]["enabled"] and o["waiting"][0]["id"] == p["id"]
    row = db.get(SocialSettings, user["user"]["id"])
    row.video_plan = "{}"
    db.commit()


def test_interrupted_render_is_reported(client, user, db):
    m = video.new_row(db, user["user"]["id"], "Half", {"state": "rendering"})
    v = client.get(f"/api/social/videos/{m.id}", headers=user["headers"]).json()
    assert v["state"] == "failed" and "restarted" in v["error"]
