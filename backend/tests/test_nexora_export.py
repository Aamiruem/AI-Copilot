"""NEXORA export and automatic tools, with real FFmpeg renders at draft size."""
import io
import subprocess

import numpy as np
import pytest
from PIL import Image

from app import nexora_render as engine
from app.api import nexora
from app.creator import media as ff
from app.creator import studio
from app.models import SocialMedia
from app.social import service
from conftest import make_user, wait_for


def make_file(path, *args):
    subprocess.run([ff.ffmpeg_exe(), "-y", "-loglevel", "error", *args, str(path)], check=True)
    return path


@pytest.fixture(scope="module")
def files(tmp_path_factory):
    d = tmp_path_factory.mktemp("nx")
    # 1.5 s of tone, 2 s of silence, 1.5 s of tone
    make_file(d / "talk.mp4", "-f", "lavfi", "-i", "testsrc=size=320x180:rate=25:duration=5", "-f", "lavfi", "-i",
              "aevalsrc='0.4*sin(2*PI*300*t)*(lt(t,1.5)+gt(t,3.5))':d=5", "-shortest", "-pix_fmt", "yuv420p")
    make_file(d / "tune.mp3", "-f", "lavfi", "-i", "sine=frequency=500:duration=6")
    img = io.BytesIO()
    Image.new("RGB", (300, 500), "#cc2222").save(img, "PNG")
    (d / "red.png").write_bytes(img.getvalue())
    return d


@pytest.fixture()
def project(client, files):
    user = make_user(client)
    p = client.post("/api/nexora/projects", headers=user["headers"], json={"title": "Cut", "aspect_ratio": "9:16"}).json()
    ids = {}
    for name in ("talk.mp4", "tune.mp3", "red.png"):
        r = client.post(f"/api/nexora/projects/{p['id']}/assets", headers=user["headers"],
                        files={"file": (name, (files / name).read_bytes())})
        assert r.status_code == 201, r.text
        ids[name] = r.json()
    return {"user": user, "h": user["headers"], "url": f"/api/nexora/projects/{p['id']}", "p": p, "assets": ids}


def clip(cid, asset, start, a, b, **more):
    return {"id": cid, "asset_id": asset["id"], "start": start, "source_start": a, "source_end": b, **more}


def save(client, project, main, over=(), audio=(), **more):
    r = client.put(project["url"] + "/timeline", headers=project["h"], json={"version": 1, "fps": 30, "tracks": [
        {"id": "v1", "kind": "video", "name": "Video 1", "clips": main},
        {"id": "v2", "kind": "video", "name": "Video 2", "clips": list(over)},
        {"id": "a1", "kind": "audio", "name": "Audio 1", "clips": list(audio)}], **more})
    assert r.status_code == 200, r.text


def export(client, project, quality="draft"):
    r = client.post(project["url"] + "/export", headers=project["h"], json={"quality": quality})
    assert r.status_code == 202, r.text
    return wait_for(lambda: (v := client.get(f"/api/social/videos/{r.json()['id']}", headers=project["h"]).json())["state"]
                    in {"ready", "failed"} and v, 90, 0.2)


def test_export_uses_every_tool_and_reuses_finished_clips(client, db, project, monkeypatch):
    a = project["assets"]
    assert a["red.png"]["kind"] == "image" and a["red.png"]["thumb"].startswith("data:image/jpeg")
    main = [clip("c1", a["talk.mp4"], 0, 0, 2, speed=2, look="mono", flip=True, text="Hello", fade_in=0.2),
            clip("c2", a["red.png"], 1, 0, 1.5, fit="crop", fade_out=0.3),
            clip("c3", a["talk.mp4"], 2.5, 3.5, 4.5, rotate=90, volume=0.5, fit="black")]
    over = [clip("o1", a["talk.mp4"], 1.2, 0, 1, box="corner")]
    audio = [clip("m1", a["tune.mp3"], 0.5, 0, 6, volume=0.3, speed=0.4)]
    save(client, project, main, over, audio, logo=True, captions=[{"start": 0.2, "end": 1.4, "text": "Costs only $99"}])
    v = export(client, project)
    assert v["state"] == "ready", v["error"]
    assert (v["width"], v["height"]) == (540, 960) and abs(v["seconds"] - 3.5) < 0.15 and v["origin"] == "nexora"
    path = service.video_file(db.get(SocialMedia, v["id"]))
    info = ff.probe(ff.ffmpeg_exe(), path)
    assert info["video"] == "h264" and info["audio"] == "aac"
    # the picture clip fills the frame with red (looked at away from the overlay, the logo and the captions)
    raw = subprocess.run([ff.ffmpeg_exe(), "-loglevel", "error", "-ss", "2.35", "-i", str(path), "-frames:v", "1", "-f",
                          "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True, check=True).stdout
    r, g, b = np.frombuffer(raw, np.uint8).reshape(960, 540, 3)[500, 100]
    assert r > 100 and g < 90 and b < 90

    # what the video says is reviewed like a caption, and an exported edit cannot be overwritten by the AI script editor
    client.post("/api/social/accounts", headers=project["h"], json={"platform": "sandbox", "credentials": {"name": "T"}})
    post = client.post("/api/social/posts", headers=project["h"], json={"title": "T", "submit": True, "media_id": v["id"],
                       "variants": [{"platform": "sandbox", "caption": "Fine."}]}).json()[0]
    assert post["status"] == "pending_approval" and "pricing" in {f["code"] for f in post["risk_flags"]}
    assert client.put(f"/api/social/videos/{v['id']}", headers=project["h"],
                      json={"scenes": [{"headline": "x"}]}).status_code == 422

    made = []
    real = engine._render_clip
    monkeypatch.setattr(engine, "_render_clip", lambda c, *rest: (made.append(c["id"]), real(c, *rest)))
    main[2]["volume"] = 1
    save(client, project, main)
    assert export(client, project)["state"] == "ready" and made == ["c3"]


def test_export_explains_what_is_missing(client, project):
    empty = client.post(project["url"] + "/export", headers=project["h"], json={})
    assert empty.status_code == 422 and "first video track" in empty.json()["detail"]
    a = project["assets"]["red.png"]
    save(client, project, [clip("c", a, 0, 0, 3)])
    other = make_user(client)
    assert client.post(project["url"] + "/export", headers=other["headers"], json={}).status_code == 404
    bad = client.put(project["url"] + "/timeline", headers=project["h"], json={"fps": 30, "tracks": [
        {"id": "a", "kind": "audio", "name": "A", "clips": [clip("c", a, 0, 0, 3)]}]})
    assert bad.status_code == 422  # a picture has no sound


def auto(client, project, tool, clips, **more):
    return client.post(project["url"] + "/auto", headers=project["h"], json={"tool": tool, "clips": [
        {k: c[k] for k in ("id", "asset_id", "source_start", "source_end")} for c in clips], **more})


def test_automatic_cuts_follow_the_sound(client, project):
    talk, red = project["assets"]["talk.mp4"], project["assets"]["red.png"]
    clips = [clip("c1", talk, 0, 0, 5), clip("c2", red, 5, 0, 2)]
    out = auto(client, project, "silence", clips).json()
    first, second, picture = out["ranges"]
    assert first["source_start"] == 0 and abs(first["source_end"] - 1.65) < 0.2
    assert abs(second["source_start"] - 3.35) < 0.2 and second["source_end"] == 5
    assert picture["clip_id"] == "c2" and 1.4 < out["removed_seconds"] < 2
    best = auto(client, project, "highlight", clips, seconds=5).json()["ranges"]
    assert best and sum(r["source_end"] - r["source_start"] for r in best) <= 5.01
    assert auto(client, project, "highlight", [clips[1]]).status_code == 422
    refused = auto(client, project, "captions", clips[:1])
    assert refused.status_code == 422 and "STT_API_URL" in refused.json()["detail"]


def test_even_sound_and_silence_are_left_alone():
    assert engine.loud_ranges(np.full(50, -20.0), 0, 5) == [(0, 5)]
    assert engine.loud_ranges(np.full(50, -90.0), 0, 5) == []


def test_captions_come_from_the_speech_service_in_source_time(client, project, monkeypatch):
    import httpx

    sent = {}

    async def post(self, url, **kw):
        sent.update(url=url, **kw)
        return httpx.Response(200, json={"segments": [{"start": 0.5, "end": 1.5, "text": " Hello  there "}]})

    monkeypatch.setattr(engine.settings, "stt_api_url", "https://stt.example.com/v1")
    monkeypatch.setattr(engine.settings, "stt_api_key", "k")
    monkeypatch.setattr(httpx.AsyncClient, "post", post)
    out = auto(client, project, "captions", [clip("c1", project["assets"]["talk.mp4"], 0, 1, 4)])
    assert out.json()["captions"]["c1"] == [{"start": 1.5, "end": 2.5, "text": "Hello there"}]
    assert sent["url"] == "https://stt.example.com/v1/audio/transcriptions"


def test_ai_voice_becomes_an_audio_file_with_captions(client, project, files, monkeypatch):
    async def tts(words, name, rate, pitch):
        assert name == "hi-IN-MadhurNeural"
        return (files / "tune.mp3").read_bytes(), [(0.0, 2.0, words)]

    monkeypatch.setattr(studio, "_tts", tts)
    out = client.post(project["url"] + "/voice", headers=project["h"],
                      json={"text": "Namaste doston", "language": "hi", "voice": "male"})
    assert out.status_code == 201, out.text
    assert out.json()["asset"]["kind"] == "audio" and out.json()["captions"][0]["text"] == "Namaste doston"
    assert len(client.get(project["url"], headers=project["h"]).json()["assets"]) == 4


def test_footage_the_browser_cannot_play_gets_a_light_copy(client, project, files, tmp_path):
    assert not engine.needs_proxy({"video": "h264", "width": 1920, "height": 1080}, ".mp4")
    assert engine.needs_proxy({"video": "h264", "width": 3840, "height": 2160}, ".mp4")
    make_file(tmp_path / "x.avi", "-i", str(files / "talk.mp4"), "-c:v", "mpeg4")
    asset = client.post(project["url"] + "/assets", headers=project["h"],
                        files={"file": ("x.avi", (tmp_path / "x.avi").read_bytes())}).json()
    light = nexora._project_dir(project["user"]["user"]["id"], project["p"]["id"]) / f"{asset['id']}.proxy.mp4"
    wait_for(light.is_file, 40, 0.2)
    url = client.get(f"{project['url']}/assets/{asset['id']}/stream-url", headers=project["h"]).json()["url"]
    assert client.get(url).headers["content-type"] == "video/mp4"
    assert client.delete(f"{project['url']}/assets/{asset['id']}", headers=project["h"]).status_code == 204
    assert not light.exists()
