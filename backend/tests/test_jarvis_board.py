"""The JARVIS briefing board: one answer for the whole page, work that takes several days, and the alarm that rings once
when a task is due."""
from datetime import UTC, date, datetime, timedelta

from conftest import make_user

from app.db import SessionLocal
from app.jarvis import actions, agents, brain
from app.life import board, core
from app.models import JarvisSettings, Notification, Task


def _user(client):
    u = make_user(client)
    return u["user"]["id"], u["headers"]


def _task(client, h, **body):
    r = client.post("/api/life/tasks", json=body, headers=h)
    assert r.status_code == 201, r.text
    return r.json()


def _board(client, h, month=""):
    r = client.get("/api/life/board", params={"month": month} if month else {}, headers=h)
    assert r.status_code == 200, r.text
    return r.json()


def _ring(b, key):
    return next(x for x in b["rings"] + b["bars"] if x["key"] == key)


def test_an_empty_board_makes_up_no_numbers(client):
    _, h = _user(client)
    b = _board(client, h)
    assert [r["pct"] for r in b["rings"]] == [None] * 4 and [r["pct"] for r in b["bars"]] == [None] * 3
    assert b["todo"] == b["alarms"] == b["spans"] == b["goals"] == [] and b["unread"] == 0
    assert b["now"][:10] == b["today"] and len(b["week"]) == 7


def test_the_board_counts_the_users_own_tasks_goals_and_habits(client):
    uid, h = _user(client)
    today = _board(client, h)["today"]
    one = _task(client, h, title="Send invoice", due=today, priority="high")
    _task(client, h, title="Call Ravi", due=today)
    _task(client, h, title="Some day")
    client.patch(f"/api/life/tasks/{one['id']}", json={"status": "done"}, headers=h)
    client.post("/api/life/goals", json={"title": "Run 5 km", "progress": 40}, headers=h)
    client.post("/api/life/goals", json={"title": "Read", "progress": 60}, headers=h)
    habit = client.post("/api/life/habits", json={"title": "Water"}, headers=h).json()
    client.post(f"/api/life/habits/{habit['id']}/check", headers=h)
    b = _board(client, h)
    assert (_ring(b, "today")["done"], _ring(b, "today")["total"], _ring(b, "today")["pct"]) == (1, 2, 50)
    assert _ring(b, "month")["pct"] == 33 and _ring(b, "goals")["pct"] == 50 and _ring(b, "habits")["pct"] == 100
    assert _ring(b, "high")["pct"] == 100 and _ring(b, "normal")["pct"] == 0 and _ring(b, "low")["pct"] is None
    assert [t["title"] for t in b["todo"]] == ["Call Ravi", "Some day"] and b["finished"][0]["title"] == "Send invoice"
    assert b["week"][-1] == {"day": today, "done": 1}
    _, other = _user(client)
    assert _board(client, other)["todo"] == []


def test_work_over_several_days_is_a_bar_in_every_month_it_touches(client):
    _, h = _user(client)
    t = _task(client, h, title="Build the site", start_day="2027-01-29", due="2027-02-02")
    for month in ("2027-01", "2027-02"):
        b = _board(client, h, month)
        assert [(s["id"], s["from"], s["day"]) for s in b["spans"]] == [(t["id"], "2027-01-29", "2027-02-02")]
        assert all(e["id"] != t["id"] for day in b["days"].values() for e in day)
    assert _board(client, h, "2027-03")["spans"] == []
    # one day again: an ordinary entry on its day
    client.patch(f"/api/life/tasks/{t['id']}", json={"start_day": ""}, headers=h)
    b = _board(client, h, "2027-02")
    assert b["spans"] == [] and b["days"]["2027-02-02"][0]["title"] == "Build the site"
    assert client.post("/api/life/tasks", json={"title": "x", "start_day": "2027-02-31"}, headers=h).status_code == 422
    assert client.get("/api/life/board?month=2027-13", headers=h).status_code == 422


def test_the_alarm_rings_once_at_its_time_in_every_format(client):
    uid, h = _user(client)
    now = datetime.now(UTC).replace(second=0, microsecond=0)
    with SessionLocal() as db:
        local = core.local_now(db, uid, now)
    due = {"local": local.isoformat(timespec="minutes"), "utc": now.isoformat(),
           "zone": f"{(now + timedelta(hours=9)).replace(tzinfo=None).isoformat(timespec='minutes')}+09:00"}
    ids = {k: _task(client, h, title=k, due=v)["id"] for k, v in due.items()}
    _task(client, h, title="later", due=(local + timedelta(minutes=5)).isoformat(timespec="minutes"))
    _task(client, h, title="long ago", due=(local - timedelta(hours=3)).isoformat(timespec="minutes"))
    _task(client, h, title="no time", due=local.date().isoformat())

    def rung():
        with SessionLocal() as db:
            return sorted(n.title for n in db.query(Notification).filter_by(user_id=uid, kind="jarvis.reminder"))

    with SessionLocal() as db:
        board.ring_due(db, now - timedelta(minutes=1))
        assert rung() == []
        board.ring_due(db, now + timedelta(seconds=30))
        board.ring_due(db, now + timedelta(seconds=90))
    assert rung() == ["local", "utc", "zone"]
    # a new time (snooze) rings again; a finished task never does
    again = (local + timedelta(minutes=10)).isoformat(timespec="minutes")
    client.patch(f"/api/life/tasks/{ids['local']}", json={"due": again}, headers=h)
    client.patch(f"/api/life/tasks/{ids['utc']}", json={"due": again, "status": "done"}, headers=h)
    with SessionLocal() as db:
        board.ring_due(db, now + timedelta(minutes=10, seconds=5))
    assert rung() == ["later", "local", "local", "utc", "zone"]


async def test_the_worker_rings_even_when_a_web_page_fails(client, monkeypatch):
    uid, h = _user(client)
    with SessionLocal() as db:
        due = core.local_now(db, uid).isoformat(timespec="minutes")
    _task(client, h, title="Stand up", due=due)
    monkeypatch.setattr(board, "RING_FOR", timedelta(minutes=5))
    await agents.run_due_once()
    with SessionLocal() as db:
        n = db.query(Notification).filter_by(user_id=uid, kind="jarvis.reminder").one()
        assert n.title == "Stand up" and due[11:] in n.body
        assert db.query(Task).filter_by(user_id=uid).one().reminded_for == due


async def test_the_briefing_survives_when_the_news_is_down(client, monkeypatch):
    uid, _ = _user(client)

    async def down(topic):
        raise RuntimeError("offline")

    monkeypatch.setattr(actions, "news", down)
    with SessionLocal() as db:
        s = brain.get_settings(db, uid)
        assert isinstance(s, JarvisSettings)
        db.add(Task(user_id=uid, title="Pay rent", due=date.today().isoformat()))
        db.commit()
        d = await agents.digest(db, uid, s)
    text = {x["title"]: x["text"] for x in d["sections"]}
    assert text["Headlines"] == "Unavailable (RuntimeError)." and "Pay rent" in text["Reminders (1 open)"]
