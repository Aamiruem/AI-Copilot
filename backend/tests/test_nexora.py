"""NEXORA project ownership, verified imports, timeline validation, and signed preview URLs."""

from app.api import nexora
from conftest import make_user


def _project(client, headers):
    response = client.post("/api/nexora/projects", headers=headers, json={"title": "First edit"})
    assert response.status_code == 201, response.text
    return response.json()


def _fake_probe(monkeypatch):
    monkeypatch.setattr(nexora.media, "ffmpeg_exe", lambda: "ffmpeg")
    monkeypatch.setattr(
        nexora.media,
        "probe",
        lambda _exe, _path: {
            "seconds": 12.5,
            "width": 1280,
            "height": 720,
            "video": "h264",
            "audio": "aac",
        },
    )


def test_projects_are_private_and_default_to_editable_tracks(client):
    owner = make_user(client)
    other = make_user(client)
    blank = client.post("/api/nexora/projects", headers=owner["headers"], json={"title": "   "})
    assert blank.status_code == 422
    project = _project(client, owner["headers"])

    assert project["title"] == "First edit"
    assert [track["kind"] for track in project["timeline"]["tracks"]] == ["video", "audio"]
    assert client.get(f"/api/nexora/projects/{project['id']}", headers=other["headers"]).status_code == 404
    assert client.get("/api/nexora/projects", headers=other["headers"]).json()["projects"] == []


def test_upload_probe_timeline_save_and_signed_preview(client, monkeypatch):
    _fake_probe(monkeypatch)
    user = make_user(client)
    project = _project(client, user["headers"])
    upload = client.post(
        f"/api/nexora/projects/{project['id']}/assets",
        headers=user["headers"],
        files={"file": ("sample.mp4", b"test video bytes", "video/mp4")},
    )
    assert upload.status_code == 201, upload.text
    asset = upload.json()
    assert asset["duration_seconds"] == 12.5 and asset["width"] == 1280

    timeline = project["timeline"]
    timeline["tracks"][0]["clips"] = [
        {
            "id": "clip-1",
            "asset_id": asset["id"],
            "start": 0,
            "source_start": 1.0,
            "source_end": 8.0,
        }
    ]
    saved = client.put(
        f"/api/nexora/projects/{project['id']}/timeline",
        headers=user["headers"],
        json=timeline,
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["timeline"]["tracks"][0]["clips"][0]["source_end"] == 8.0

    other = make_user(client)
    cross_project_timeline = {
        **timeline,
        "tracks": [
            {
                **timeline["tracks"][0],
                "clips": [
                    {
                        "id": "clip-2",
                        "asset_id": asset["id"],
                        "start": 0,
                        "source_start": 0,
                        "source_end": 2,
                    }
                ],
            }
        ],
    }
    other_project = _project(client, other["headers"])
    denied = client.put(
        f"/api/nexora/projects/{other_project['id']}/timeline",
        headers=other["headers"],
        json=cross_project_timeline,
    )
    assert denied.status_code == 422

    token = client.get(
        f"/api/nexora/projects/{project['id']}/assets/{asset['id']}/stream-url",
        headers=user["headers"],
    ).json()
    streamed = client.get(token["url"])
    assert streamed.status_code == 200
    assert streamed.content == b"test video bytes"
    assert streamed.headers["content-type"].startswith("video/")
    ranged = client.get(token["url"], headers={"Range": "bytes=0-4"})
    assert ranged.status_code == 206
    assert ranged.content == b"test "


def test_upload_rejects_unsupported_and_invalid_timeline_assets(client, monkeypatch):
    _fake_probe(monkeypatch)
    user = make_user(client)
    project = _project(client, user["headers"])

    unsupported = client.post(
        f"/api/nexora/projects/{project['id']}/assets",
        headers=user["headers"],
        files={"file": ("payload.exe", b"not media", "application/octet-stream")},
    )
    assert unsupported.status_code == 415

    invalid = {
        "version": 1,
        "fps": 30,
        "tracks": [
            {
                "id": "video-1",
                "kind": "video",
                "name": "Video 1",
                "clips": [
                    {
                        "id": "clip-1",
                        "asset_id": "not-owned",
                        "start": 0,
                        "source_start": 0,
                        "source_end": 2,
                    }
                ],
            }
        ],
    }
    response = client.put(
        f"/api/nexora/projects/{project['id']}/timeline",
        headers=user["headers"],
        json=invalid,
    )
    assert response.status_code == 422

    assert client.get(f"/api/nexora/projects/{project['id']}", headers=user["headers"]).json()["assets"] == []


def test_timeline_rejects_out_of_range_trim(client, monkeypatch):
    _fake_probe(monkeypatch)
    user = make_user(client)
    project = _project(client, user["headers"])
    upload = client.post(
        f"/api/nexora/projects/{project['id']}/assets",
        headers=user["headers"],
        files={"file": ("sample.mp4", b"test video bytes", "video/mp4")},
    )
    asset = upload.json()
    timeline = project["timeline"]
    timeline["tracks"][0]["clips"] = [
        {
            "id": "clip-1",
            "asset_id": asset["id"],
            "start": 0,
            "source_start": 1.0,
            "source_end": 13.0,
        }
    ]
    response = client.put(
        f"/api/nexora/projects/{project['id']}/timeline",
        headers=user["headers"],
        json=timeline,
    )
    assert response.status_code == 422


def test_upload_streaming_enforces_the_configured_limit(client, monkeypatch):
    user = make_user(client)
    project = _project(client, user["headers"])
    monkeypatch.setattr(nexora, "MAX_UPLOAD_BYTES", 4)
    response = client.post(
        f"/api/nexora/projects/{project['id']}/assets",
        headers=user["headers"],
        files={"file": ("sample.mp4", b"12345", "video/mp4")},
    )
    assert response.status_code == 413
    assert client.get(f"/api/nexora/projects/{project['id']}", headers=user["headers"]).json()["assets"] == []
