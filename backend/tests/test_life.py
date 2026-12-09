"""My Life (Life OS): validated personal records, the day planner (ranking, time blocks, breaks, conflicts,
carry-over), briefings and reviews, voice/text commands in English and Hinglish, money tracking (budgets, bills that
are never paid for you), health routines, the career tracker, the JARVIS brain hook and the data export."""
import json
from datetime import UTC, datetime, timedelta

from conftest import make_user

from app.db import SessionLocal
from app.life import core, day as myday, finance, health
from app.life.worker import run_due_once
from app.models import LifeBill, LifeRoutine, LifeTxn, Notification, Task


def _post(client, h, what, **body):
    r = client.post(f"/api/life/{what}", json=body, headers=h)
    assert r.status_code == 201, r.text
    return r.json()


def _cmd(client, h, text):
    r = client.post("/api/life/command", json={"text": text}, headers=h)
    assert r.status_code == 200, r.text
    return r.json()


def _today(uid):
    with SessionLocal() as db:
        return core.today(db, uid)


def test_records_are_validated_and_private(client):
    a, b = make_user(client), make_user(client)
    h = a["headers"]
    t = _post(client, h, "tasks", title="Renew passport", priority="high", due="2030-01-05", category="errand")
    assert t["due_day"] == "2030-01-05" and t["status"] == "open"
    assert client.post("/api/life/tasks", json={"title": "x", "priority": "asap"}, headers=h).status_code == 422
    assert client.post("/api/life/tasks", json={"title": "x", "due": "next week"}, headers=h).status_code == 422
    assert client.post("/api/life/tasks", json={"title": " "}, headers=h).status_code == 422
    assert client.post("/api/life/txns", json={"amount": -5}, headers=h).status_code == 422
    assert client.post("/api/life/goals", json={"title": "x", "progress": 140}, headers=h).status_code == 422
    assert client.post("/api/life/jobs", json={"company": "x", "link": "javascript:alert(1)"},
                       headers=h).status_code == 422
    # someone else's record is invisible
    assert client.patch(f"/api/life/tasks/{t['id']}", json={"status": "done"}, headers=b["headers"]).status_code == 404
    assert client.get("/api/life/tasks", headers=b["headers"]).json() == []
    done = client.patch(f"/api/life/tasks/{t['id']}", json={"status": "done"}, headers=h).json()
    assert done["done_at"]
    # one budget per category: setting it again updates it
    _post(client, h, "budgets", category="food", monthly_limit=5000)
    _post(client, h, "budgets", category="food", monthly_limit=6000)
    budgets = client.get("/api/life/budgets", headers=h).json()
    assert len(budgets) == 1 and budgets[0]["monthly_limit"] == 6000
    assert client.delete(f"/api/life/tasks/{t['id']}", headers=h).status_code == 204


def test_planner_ranks_blocks_breaks_conflicts_and_carry_over(client):
    u = make_user(client)
    h, uid = u["headers"], u["user"]["id"]
    today = _today(uid)
    tomorrow = core.shift_day(today, 1)
    _post(client, h, "tasks", title="Low thing", priority="low", due=tomorrow, estimate_min=30)
    _post(client, h, "tasks", title="Urgent report", priority="urgent", due=tomorrow, estimate_min=60)
    _post(client, h, "tasks", title="Big build", priority="high", due=tomorrow, estimate_min=90)
    _post(client, h, "tasks", title="Dentist", due=f"{tomorrow}T11:00", estimate_min=60)
    _post(client, h, "tasks", title="Call with Ravi", due=f"{tomorrow}T11:30", estimate_min=30)
    _post(client, h, "learning", topic="Python", level=1, target_level=4, weekly_hours=7)
    with SessionLocal() as db:
        ranked = [t.title for t, _, _ in myday.ranked(db, uid, tomorrow)]
        assert ranked.index("Urgent report") < ranked.index("Big build") < ranked.index("Low thing")
        p = myday.plan(db, uid, tomorrow)
    titles = [b["title"] for b in p["blocks"]]
    assert titles[0] == "Urgent report" and p["blocks"][0]["start"] == "09:00"
    assert "Study: Python" in titles and "Short break" in titles
    dentist = next(b for b in p["blocks"] if b["title"] == "Dentist")
    assert dentist["start"] == "11:00" and dentist["end"] == "12:00"
    assert p["conflicts"] and "Dentist" in p["conflicts"][0]
    for blk in p["blocks"]:  # nothing planned on top of the dentist
        if blk["kind"] in ("task", "study") and blk.get("why") is not None:
            assert blk["end"] <= "11:00" or blk["start"] >= "12:00", blk
    # leftovers move to tomorrow
    _post(client, h, "tasks", title="Overdue bill", due=core.shift_day(today, -2))
    assert client.post("/api/life/tasks/carry-over", headers=h).json()["moved"] == 1
    moved = [t for t in client.get("/api/life/tasks", headers=h).json() if t["title"] == "Overdue bill"][0]
    assert moved["due_day"] == tomorrow
    nxt = client.get("/api/life/next", headers=h).json()
    assert nxt["task"] and "recommend" in nxt["reply"]


def test_voice_commands_in_english_and_hinglish(client):
    u = make_user(client)
    h, uid = u["headers"], u["user"]["id"]
    today = _today(uid)
    tomorrow = core.shift_day(today, 1)
    r = _cmd(client, h, "Hey JARVIS, add task call the bank tomorrow at 5 pm urgent")
    assert r["intent"] == "life_add_task" and "17:00" in r["reply"]
    task = client.get("/api/life/tasks", headers=h).json()[0]
    assert task["title"] == "Call the bank" and task["due"] == f"{tomorrow}T17:00" and task["priority"] == "urgent"
    r = _cmd(client, h, "I spent 250 on lunch at the cafe")
    assert r["intent"] == "life_expense" and "₹250" in r["reply"] and "food" in r["reply"]
    _cmd(client, h, "500 ka kharcha petrol")
    txns = client.get("/api/life/txns", headers=h).json()
    assert {(t["category"], t["amount"]) for t in txns} == {("food", 250), ("fuel", 500)}
    assert "₹750" in _cmd(client, h, "how much did I spend this month")["reply"]
    assert "₹250" in _cmd(client, h, "how much did I spend on food today")["reply"]
    r = _cmd(client, h, "I drank two glasses of water")
    assert "2 of 8" in r["reply"]
    assert "3 of 8" in _cmd(client, h, "paani piya")["reply"]
    assert _cmd(client, h, "I slept 420 minutes")["reply"] == "Logged 7 hours of sleep."
    assert "45 minutes of walk" in _cmd(client, h, "went for a walk for 45 min")["reply"]
    _cmd(client, h, "add milk, eggs and bread to my shopping list")
    assert "milk, eggs and bread" in _cmd(client, h, "what's on my shopping list")["reply"]
    r = _cmd(client, h, "mark call the bank as done")
    assert r["intent"] == "life_done_task"
    assert _cmd(client, h, "mark launch the rocket as done")["intent"] == "life_not_found"
    r = _cmd(client, h, "JARVIS, kal mujhe Python aur AI/ML ki study karni hai. Schedule bana do.")
    assert r["intent"] == "life_study_plan" and "Python" in r["reply"] and "AI/ML" in r["reply"]
    study = [t for t in client.get("/api/life/tasks", headers=h).json() if t["category"] == "learning"]
    assert {t["title"] for t in study} == {"Study Python", "Study AI/ML"}
    assert all(t["due_day"] == tomorrow for t in study)
    r = _cmd(client, h, "I applied to Infosys for the data analyst role")
    assert r["intent"] == "life_add_job"
    job = client.get("/api/life/jobs", headers=h).json()[0]
    assert job["company"] == "Infosys" and job["role"] == "data analyst" and job["applied_on"] == today
    assert _cmd(client, h, "open my finance")["actions"] == [{"type": "navigate", "view": "life-finance"}]
    assert _cmd(client, h, "add goal get a data analyst job by June")["intent"] == "life_add_goal"
    assert client.get("/api/life/goals", headers=h).json()[0]["area"] == "career"
    assert _cmd(client, h, "what is the capital of France")["intent"] == "life_unknown"


def test_briefings_reviews_and_intro_use_real_records(client):
    u = make_user(client)
    h, uid = u["headers"], u["user"]["id"]
    _post(client, h, "tasks", title="Finish slides", priority="high", due=_today(uid))
    hab = _post(client, h, "habits", title="Read 10 pages")
    m = client.post("/api/life/briefing/morning", headers=h).json()
    assert m["text"].startswith(("Good morning, Sir", "Good afternoon, Sir", "Good evening, Sir"))
    assert "Finish slides" in m["text"] and "Read 10 pages" in m["text"]
    assert client.post(f"/api/life/habits/{hab['id']}/check", headers=h).json()["habits"][0]["done"] is True
    n = client.post("/api/life/briefing/night", headers=h).json()
    assert "Habits: 1 of 1 done" in n["text"] and n["pending"] == 1
    w = client.post("/api/life/briefing/weekly", headers=h).json()
    assert w["kind"] == "weekly" and "weekly review" in w["text"]
    intro = client.post("/api/life/briefing/intro", headers=h).json()
    assert "No calendar is connected" in intro["text"] and intro["connected"]["calendar"] is False
    kinds = {r["kind"] for r in client.get("/api/life/reviews", headers=h).json()}
    assert {"morning", "night", "tomorrow", "weekly"} <= kinds
    today_view = client.get("/api/life/today", headers=h).json()
    assert today_view["greeting"].endswith("Sir") and today_view["counts"]["due_today"] == 1


def test_money_tracking_never_pays(client):
    u = make_user(client)
    h, uid = u["headers"], u["user"]["id"]
    today = _today(uid)
    _post(client, h, "budgets", category="food", monthly_limit=1000)
    _post(client, h, "txns", kind="expense", amount=900, category="food")
    _post(client, h, "txns", kind="income", amount=50000, category="salary")
    bill = _post(client, h, "bills", name="Netflix", kind="subscription", amount=649, category="subscriptions",
                 cycle="monthly", next_due=core.shift_day(today, 1))
    s = client.get("/api/life/finance", headers=h).json()
    assert s["expense"] == 900 and s["income"] == 50000 and s["budgets"][0]["state"] == "warning"
    assert s["subscriptions_monthly"] == 649 and s["bills"][0]["state"] == "soon"
    assert "never" in s["note"]
    # the reminder is sent once per due date
    assert run_due_once()["bills"] >= 1
    assert run_due_once()["bills"] == 0
    with SessionLocal() as db:
        assert db.query(Notification).filter_by(user_id=uid, kind="life.bill").count() == 1
    paid = client.post(f"/api/life/bills/{bill['id']}/paid", headers=h).json()
    assert paid["txn"]["amount"] == 649 and paid["txn"]["source"] == "bill"
    assert paid["bill"]["next_due"] > bill["next_due"] and paid["bill"]["last_paid"] == today
    assert finance.roll("2027-01-31", "monthly") == "2027-02-28"
    assert finance.roll("2028-02-29", "yearly") == "2029-02-28"
    assert finance.roll("2027-01-01", "weekly") == "2027-01-08"
    sav = _post(client, h, "savings", name="Laptop", target=60000)
    assert client.post(f"/api/life/savings/{sav['id']}/deposit", json={"amount": 15000},
                       headers=h).json()["saved"] == 15000
    with SessionLocal() as db:
        assert db.query(LifeTxn).filter_by(user_id=uid).count() == 3


def test_health_routines_fire_inside_their_window_only(client):
    u = make_user(client)
    h, uid = u["headers"], u["user"]["id"]
    assert client.post("/api/life/routines/defaults", headers=h).json()["added"] == 4
    assert client.post("/api/life/routines/defaults", headers=h).json()["added"] == 0
    with SessionLocal() as db:
        for r in db.query(LifeRoutine).filter_by(user_id=uid).all():
            r.enabled = r.kind == "water"
        db.commit()
        tz = core.tz_min(db, uid)
    local_noon = datetime(2030, 3, 4, 12, 0, tzinfo=UTC) - timedelta(minutes=tz)
    with SessionLocal() as db:
        assert health.due_routines(db, local_noon) >= 1
        assert health.due_routines(db, local_noon + timedelta(minutes=30)) == 0  # every 90 min
        assert health.due_routines(db, local_noon + timedelta(minutes=95)) >= 1
        assert health.due_routines(db, local_noon + timedelta(hours=11)) == 0  # 23:00 is outside 09:00-21:00
    s = client.get("/api/life/health", headers=h).json()
    assert {r["kind"] for r in s["today"]} >= {"water", "sleep"} and "not medical advice" in s["disclaimer"]


def test_career_follow_ups_and_skill_gaps(client):
    u = make_user(client)
    h, uid = u["headers"], u["user"]["id"]
    old = core.shift_day(_today(uid), -12)
    _post(client, h, "jobs", company="Acme", role="ML engineer", applied_on=old, skills="Python, SQL, Docker")
    _post(client, h, "jobs", company="Beta", role="Data analyst", status="interview",
          next_step="Technical round", next_date=_today(uid), skills="SQL, Power BI")
    _post(client, h, "learning", topic="Python", level=2, target_level=4, weekly_hours=5)
    s = client.get("/api/life/career", headers=h).json()
    assert s["pipeline"]["applied"] == 1 and s["pipeline"]["interview"] == 1
    titles = " | ".join(f["title"] for f in s["follow_ups"])
    assert "No reply from Acme for 12 days" in titles and "Technical round" in titles
    missing = [m["skill"] for m in s["missing_skills"]]
    assert missing[0] == "sql" and "python" not in missing
    assert s["gaps"][0]["topic"] == "Python" and s["gaps"][0]["wanted_by"] == 1
    _cmd(client, h, "I studied python for 1 hour")
    assert client.get("/api/life/career", headers=h).json()["study_plan"][0]["week_done_min"] == 60


def test_jarvis_brain_answers_my_life_commands(client):
    u = make_user(client)
    h = u["headers"]
    r = client.post("/api/jarvis/ask", json={"text": "JARVIS, start my day"}, headers=h).json()
    assert r["intent"] == "life_morning" and r["actions"] == [{"type": "navigate", "view": "life"}]
    r = client.post("/api/jarvis/ask", json={"text": "I spent 120 on an uber"}, headers=h).json()
    assert r["intent"] == "life_expense" and "transport" in r["reply"]
    r = client.post("/api/jarvis/ask", json={"text": "prepare my tomorrow"}, headers=h).json()
    assert r["intent"] == "life_tomorrow"


def test_export_contains_only_your_data(client):
    a, b = make_user(client), make_user(client)
    _post(client, a["headers"], "tasks", title="Mine")
    _post(client, b["headers"], "tasks", title="Theirs")
    r = client.get("/api/life/export", headers=a["headers"])
    assert r.status_code == 200 and "attachment" in r.headers["content-disposition"]
    data = json.loads(r.text)
    assert [t["title"] for t in data["tasks"]] == ["Mine"] and "user_id" not in data["tasks"][0]
    with SessionLocal() as db:
        assert db.query(Task).filter_by(title="Theirs").count() == 1
        assert db.query(LifeBill).count() >= 0


def test_lists_filter_by_record_kind(client):
    h = make_user(client)["headers"]
    _post(client, h, "items", kind="shopping", title="Milk")
    _post(client, h, "items", kind="note", title="Wi-Fi password is on the router", body="")
    _post(client, h, "txns", kind="income", amount=50000, category="salary")
    _post(client, h, "txns", kind="expense", amount=120, category="food")
    shop = client.get("/api/life/items?item_kind=shopping", headers=h)
    assert shop.status_code == 200 and [i["title"] for i in shop.json()] == ["Milk"]
    inc = client.get("/api/life/txns?item_kind=income", headers=h).json()
    assert [t["amount"] for t in inc] == [50000]
    assert len(client.get("/api/life/items", headers=h).json()) == 2
    assert client.post("/api/life/command", json={"text": "open my money"}, headers=h).json()["reply"].endswith("Sir.")
