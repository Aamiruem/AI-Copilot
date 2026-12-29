"""A post can be planned for a time when it is written; it is scheduled for that time once approved."""
from datetime import UTC, datetime, timedelta

from conftest import make_user


def test_planned_posts_are_scheduled_on_approval(client):
    h = make_user(client)["headers"]
    client.post("/api/social/accounts", headers=h, json={"platform": "sandbox", "credentials": {"name": "T"}})
    at = datetime.now(UTC).replace(microsecond=0) + timedelta(days=2)

    def create(when, caption="Fine words."):
        return client.post("/api/social/posts", headers=h, json={"title": "Plan", "submit": True, "planned_at": when.isoformat(),
                           "variants": [{"platform": "sandbox", "caption": caption}]})

    assert create(datetime.now(UTC) - timedelta(hours=1)).status_code == 422
    # "$99" needs a person, whatever the automation mode is
    post = create(at, "Now $99").json()[0]
    assert post["status"] == "pending_approval" and post["scheduled_at"]
    shown = client.get("/api/social/calendar", headers=h).json()
    assert [p["id"] for p in shown] == [post["id"]]
    done = client.post(f"/api/social/posts/{post['id']}/approve", headers=h, json={})
    assert done.status_code == 200, done.text
    done = done.json()
    assert done["status"] == "scheduled" and datetime.fromisoformat(done["scheduled_at"].replace("Z", "+00:00")) == at

    # the same minute on the same account breaks the minimum gap: approved, without a time, and it says why
    second = create(at, "Our winter course starts soon, only $49 for students who join this month").json()[0]
    kept = client.post(f"/api/social/posts/{second['id']}/approve", headers=h, json={}).json()
    assert kept["status"] == "approved" and not kept["scheduled_at"] and "Too close" in kept["error"]
