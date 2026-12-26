"""VisionX: explainable verification rules, records scoped per user, review audit, stats, CSV and retention."""
from datetime import UTC, datetime, timedelta

from conftest import make_user

from app.db import SessionLocal
from app.models import AuditEvent, VisionRecord
from app.services import visionx as rules


def det(label, score=0.9):
    return {"label": label, "score": score}


def test_rules_verify_only_with_consistent_frames_and_explain_every_part():
    frames = [[det("bottle"), det("bottle")] for _ in range(10)]
    ok = rules.decide(frames, [{"label": "bottle", "min": 2, "max": 2}])
    assert ok["status"] == rules.VERIFIED and ok["confidence"] > 0.8
    assert ok["reasons"][0]["level"] == "pass" and "2 found" in ok["reasons"][0]["text"]

    missing = rules.decide([[det("cup")]] * 10, [{"label": "bottle", "min": 1}])
    assert missing["status"] == rules.NOT_VERIFIED and missing["reasons"][0]["text"].startswith("Missing")

    extra = rules.decide([[det("bottle")] * 3] * 6, [{"label": "bottle", "min": 1, "max": 2}])
    assert extra["status"] == rules.NOT_VERIFIED and "duplicate" in extra["reasons"][0]["text"]

    flicker = rules.decide([[det("bottle")]] * 5 + [[]] * 5, [{"label": "bottle", "min": 1}])
    assert flicker["status"] == rules.NEEDS_REVIEW

    # one still image: a weak detection is never VERIFIED on its own
    weak = rules.decide([[det("bottle", 0.7)]], [{"label": "bottle", "min": 1}])
    assert weak["status"] == rules.NEEDS_REVIEW
    assert rules.decide([[det("bottle", 0.93)]], [{"label": "bottle", "min": 1}])["status"] == rules.VERIFIED

    # unexpected objects fail only in strict mode; blur and a poor reference match are explained
    with_cat = [[det("bottle"), det("cat")]] * 10
    assert rules.decide(with_cat, [{"label": "bottle"}])["status"] == rules.VERIFIED
    assert rules.decide(with_cat, [{"label": "bottle"}], strict=True)["status"] == rules.NOT_VERIFIED
    blurry = rules.decide(frames, [{"label": "bottle", "min": 2}], quality={"sharpness": 0.05})
    assert blurry["status"] == rules.NEEDS_REVIEW and any("blurry" in r["text"] for r in blurry["reasons"])
    unlike = rules.decide(frames, [{"label": "bottle", "min": 2}], similarity=0.4)
    assert unlike["status"] == rules.NOT_VERIFIED and "reference" in unlike["reasons"][-1]["text"]
    # detections under the minimum score do not count
    low = rules.decide([[det("bottle", 0.3)]] * 10, [{"label": "bottle"}], min_score=0.5)
    assert low["status"] == rules.NOT_VERIFIED


def test_records_checks_reviews_stats_and_csv_are_per_user(client):
    a, b = make_user(client), make_user(client)
    body = {"source": "image", "name": "shelf.jpg", "model": "efficientdet_lite0", "avg_confidence": 0.81,
            "detect_ms": 42.5, "width": 640, "height": 480, "snapshot": "data:image/jpeg;base64,AAAA",
            "objects": [{"label": "bottle", "score": 0.9, "box": [0.1, 0.1, 0.2, 0.4]},
                        {"label": "bottle", "score": 0.72, "box": [0.5, 0.1, 0.2, 0.4]},
                        {"label": "cup", "score": 0.8, "box": [0.7, 0.5, 0.1, 0.2]}]}
    r = client.post("/api/visionx/records", json=body, headers=a["headers"])
    assert r.status_code == 201, r.text
    rec = r.json()
    assert rec["counts"] == {"bottle": 2, "cup": 1} and rec["total"] == 3
    assert rec["has_snapshot"] is False  # snapshots are off until the user turns them on

    assert client.get(f"/api/visionx/records/{rec['id']}", headers=b["headers"]).status_code == 404
    assert client.get("/api/visionx/records", headers=b["headers"]).json()["total"] == 0
    assert client.get("/api/visionx/records?label=cup", headers=a["headers"]).json()["total"] == 1
    assert client.get("/api/visionx/records?label=dog", headers=a["headers"]).json()["total"] == 0
    assert client.get("/api/visionx/records?label=c_p", headers=a["headers"]).json()["total"] == 0  # no LIKE wildcards

    bad = {"name": "x", "frames": [[]], "expected": []}
    assert client.post("/api/visionx/checks", json=bad, headers=a["headers"]).status_code == 422
    chk = client.post("/api/visionx/checks", headers=a["headers"], json={
        "name": "Two bottles", "expected": [{"label": "bottle", "min": 2, "max": 2}],
        "frames": [[{"label": "bottle", "score": 0.9}, {"label": "bottle", "score": 0.66}]]}).json()
    assert chk["status"] == "NEEDS_REVIEW" and chk["reasons"]
    pending = client.get("/api/visionx/checks?pending=true", headers=a["headers"]).json()
    assert [c["id"] for c in pending] == [chk["id"]]
    assert client.post(f"/api/visionx/checks/{chk['id']}/review", json={"decision": "approved"},
                       headers=b["headers"]).status_code == 404
    rv = client.post(f"/api/visionx/checks/{chk['id']}/review", json={"decision": "approved", "note": "Both there"},
                     headers=a["headers"]).json()
    assert rv["review"] == "approved" and rv["reviewed_by"] == a["email"]
    assert client.get("/api/visionx/checks?pending=true", headers=a["headers"]).json() == []
    with SessionLocal() as db:
        events = [e.event for e in db.query(AuditEvent).filter(AuditEvent.user_id == a["user"]["id"])]
    assert "vision.check" in events and "vision.review" in events

    st = client.get("/api/visionx/stats?days=7", headers=a["headers"]).json()
    assert st["results"] == 1 and st["objects"] == 3 and st["categories"]["bottle"] == 2
    assert st["checks"]["needs_review"] == 1 and st["checks"]["pending"] == 0 and len(st["per_day"]) == 1

    csv_text = client.get("/api/visionx/export.csv", headers=a["headers"]).text
    assert "shelf.jpg" in csv_text and "bottle=2" in csv_text
    assert "NEEDS_REVIEW" in client.get("/api/visionx/export.csv?kind=checks", headers=a["headers"]).text


def test_snapshots_and_retention_follow_the_users_settings(client):
    u = make_user(client)
    put = client.put("/api/visionx/settings", json={"retention_days": 7, "keep_snapshots": True}, headers=u["headers"])
    assert put.status_code == 200
    rec = client.post("/api/visionx/records", headers=u["headers"], json={
        "name": "=cmd()", "snapshot": "data:image/jpeg;base64,AAAA", "objects": [{"label": "person", "score": 0.9}]}).json()
    assert rec["has_snapshot"] is True
    assert client.get(f"/api/visionx/records/{rec['id']}", headers=u["headers"]).json()["snapshot"].startswith("data:image/")
    assert "'=cmd()" in client.get("/api/visionx/export.csv", headers=u["headers"]).text  # no formula injection

    with SessionLocal() as db:  # an old result past the retention period
        db.add(VisionRecord(user_id=u["user"]["id"], name="old", created_at=datetime.now(UTC) - timedelta(days=20)))
        db.commit()
    off = client.put("/api/visionx/settings", json={"retention_days": 7, "keep_snapshots": False}, headers=u["headers"])
    assert off.json()["removed"] == 1
    assert client.get(f"/api/visionx/records/{rec['id']}", headers=u["headers"]).json()["snapshot"] == ""
    assert client.delete("/api/visionx/data", headers=u["headers"]).json()["removed"] == 1
