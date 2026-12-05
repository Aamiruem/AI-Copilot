"""CYBERFORGE pass: complete command library (9 fields each), MAC vendor lookup from real registries only, and the
13-course academy with server-graded quizzes and verifiable certificates."""

import pytest

from app.cyber import oui
from app.cyber.courses import COURSES, NEW_LESSONS
from app.cyber.knowledge import LESSON_BY_ID
from app.cyber.library import LEVELS, LIBRARY
from conftest import make_user

FIELDS = {"name", "syntax", "description", "params", "example", "expected", "errors", "security", "level"}


def test_every_library_command_has_all_nine_fields():
    assert len(LIBRARY) >= 90
    names = [c["name"] for c in LIBRARY]
    assert len(names) == len(set(names))
    for c in LIBRARY:
        missing = {f for f in FIELDS if not c.get(f)}
        assert not missing, (c["name"], missing)
        assert c["level"] in LEVELS
    assert {"grep", "ssh", "tar", "crontab", "ip", "gobuster", "nmap (TCP connect)"} <= set(names)


def test_library_filters_by_level(client):
    h = make_user(client)["headers"]
    r = client.get("/api/cyber/library?level=advanced", headers=h).json()
    assert r["levels"] == LEVELS
    assert r["items"] and all(c["level"] == "advanced" for c in r["items"])


def test_oui_helpers():
    assert oui.prefix("3c:22:fb:1a:2b:3c") == "3C22FB"
    assert oui.prefix("3C-22-FB-1A-2B-3C") == "3C22FB"
    assert oui.prefix("3c22fb1a2b3c") == "3C22FB"
    assert oui.prefix("not a mac") is None
    assert oui.randomized("da:a1:19:00:00:01")  # locally administered bit set
    assert not oui.randomized("3c:22:fb:1a:2b:3c")
    ieee = "Registry,Assignment,Organization Name,Organization Address\nMA-L,3C22FB,Apple Inc.,Cupertino\nMA-L,zz,bad,x\n"
    assert oui.parse_ieee(ieee) == {"3C22FB": "Apple Inc."}
    with pytest.raises(oui.OuiError):
        oui.parse_ieee("hello,world\n")
    assert oui.parse_nmap("# comment\n3C22FB Apple\n") == {"3C22FB": "Apple"}
    assert oui.parse_manuf("3C:22:FB\tApple\tApple, Inc.\n00:00:0C\tCisco\n") == {"3C22FB": "Apple, Inc.", "00000C": "Cisco"}


def test_oui_lookup_and_endpoints(client, monkeypatch):
    monkeypatch.setattr(oui, "_table", {"3C22FB": "Apple, Inc."})
    monkeypatch.setattr(oui, "_source", "test")
    assert oui.lookup("3c:22:fb:1a:2b:3c") == {"vendor": "Apple, Inc.", "randomized": False}
    assert oui.lookup("da:a1:19:00:00:01") == {"vendor": None, "randomized": True}
    assert oui.lookup("00:11:22:33:44:55") == {"vendor": None, "randomized": False}
    assert oui.lookup("") == {"vendor": None, "randomized": False}

    u = make_user(client)
    st = client.get("/api/cyber/oui/status", headers=u["headers"]).json()
    assert st["entries"] == 1 and st["source"] == "test"
    assert client.post("/api/cyber/oui/update", headers=u["headers"]).status_code == 403  # admins only

    d = client.post("/api/cyber/devices/self", headers=u["headers"]).json()
    assert "vendor" in d and "randomized" in d


def test_courses_are_complete():
    assert [c["n"] for c in COURSES] == list(range(1, 14))
    for lesson in NEW_LESSONS:
        assert lesson["body"] and lesson["commands"] and lesson["exercise"] and lesson["scenario"]
    for c in COURSES:
        assert c["lessons"] and c["project"] and len(c["quiz"]) >= 5
        assert all(lid in LESSON_BY_ID for lid in c["lessons"])
        assert all(0 <= q["answer"] < len(q["options"]) and q["why"] for q in c["quiz"])


def test_course_quiz_and_certificate(client):
    u = make_user(client)
    h = u["headers"]
    data = client.get("/api/cyber/academy", headers=h).json()
    assert len(data["courses"]) == 13 and data["pass_mark"] == 80
    course = next(c for c in data["courses"] if c["id"] == "python-security")
    assert all(set(q) == {"q", "options"} for q in course["quiz"])  # answers never reach the browser
    assert course["lessons_done"] == 0 and not course["complete"]

    key = next(c for c in COURSES if c["id"] == "python-security")
    right = [q["answer"] for q in key["quiz"]]
    wrong = [(a + 1) % len(q["options"]) for a, q in zip(right, key["quiz"], strict=True)]

    assert client.post("/api/cyber/academy/courses/python-security/quiz", headers=h, json={"answers": [0]}).status_code == 422
    assert client.post("/api/cyber/academy/courses/nope/quiz", headers=h, json={"answers": right}).status_code == 404
    bad = client.post("/api/cyber/academy/courses/python-security/quiz", headers=h, json={"answers": wrong}).json()
    assert bad["score"] == 0 and not bad["passed"] and all(r["why"] for r in bad["results"])

    # certificate needs every lesson and the passed quiz
    assert client.post("/api/cyber/academy/courses/python-security/certificate", headers=h).status_code == 409
    good = client.post("/api/cyber/academy/courses/python-security/quiz", headers=h, json={"answers": right}).json()
    assert good["score"] == 100 and good["passed"]
    assert client.post("/api/cyber/academy/courses/python-security/certificate", headers=h).status_code == 409
    for lid in key["lessons"]:
        client.post(f"/api/cyber/academy/lessons/{lid}/complete", headers=h)

    cert = client.post("/api/cyber/academy/courses/python-security/certificate", headers=h).json()
    assert cert["course"] == "Python for cybersecurity" and cert["holder"] == "Test" and len(cert["verification_id"]) == 20
    again = client.post("/api/cyber/academy/courses/python-security/certificate", headers=h).json()
    assert again["verification_id"] == cert["verification_id"]  # issued once, stable

    checked = client.get(f"/api/cyber/academy/verify/{cert['verification_id'].lower()}").json()  # public, no login
    assert checked["course"] == cert["course"] and checked["issued"] == cert["issued"]
    assert client.get("/api/cyber/academy/verify/0123456789ABCDEF0123").status_code == 404
    assert client.get("/api/cyber/academy/verify/x").status_code == 404

    after = client.get("/api/cyber/academy", headers=h).json()
    done = next(c for c in after["courses"] if c["id"] == "python-security")
    assert done["complete"] and done["certified"] and done["quiz_passed"]
    assert after["points"] == 10 * len(key["lessons"]) + 50
