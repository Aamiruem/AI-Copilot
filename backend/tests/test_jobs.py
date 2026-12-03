"""Concurrent job execution: parallelism limit, dependencies, cancel/pause/resume/retry, notifications."""
import asyncio

from conftest import wait_for

from app.llm import LLMResult
from app.services import chat_service


class SlowProvider:
    """Fake model that takes `delay` seconds per call and tracks peak concurrency."""

    name = "slow"
    model = "fake"
    available = True

    def __init__(self, delay: float = 0.4, fail_times: int = 0):
        self.delay = delay
        self.active = 0
        self.peak = 0
        self.prompts: list[str] = []
        self.fail_times = fail_times

    async def complete(self, messages, tools=None):
        self.active += 1
        self.peak = max(self.peak, self.active)
        try:
            self.prompts.append(messages[-1]["content"])
            await asyncio.sleep(self.delay)
            if self.fail_times > 0:
                self.fail_times -= 1
                raise RuntimeError("model exploded")
            return LLMResult(content=f"answer #{len(self.prompts)}")
        finally:
            self.active -= 1


def _status(client, h, job_id):
    return client.get(f"/api/jobs/{job_id}", headers=h).json()["status"]


def test_jobs_run_concurrently_up_to_the_limit(client, user, monkeypatch):
    provider = SlowProvider(delay=0.4)
    monkeypatch.setattr(chat_service, "get_provider", lambda *_: provider)
    h = user["headers"]
    jobs = client.post("/api/jobs/batch", headers=h, json={"jobs": [
        {"title": f"Task {i}", "prompt": f"do thing {i}", "agent": "general"} for i in range(4)]}).json()
    assert len(jobs) == 4
    wait_for(lambda: all(_status(client, h, j["id"]) == "completed" for j in jobs))
    assert provider.peak == 2  # JOB_MAX_CONCURRENCY=2 in tests: parallel, but bounded
    done = client.get(f"/api/jobs/{jobs[0]['id']}", headers=h).json()
    assert done["result"].startswith("answer") and done["conversation_id"]
    kinds = [n["kind"] for n in client.get("/api/notifications", headers=h).json()]
    assert kinds.count("job.completed") == 4


def test_dependencies_run_in_order_and_receive_results(client, user, monkeypatch):
    provider = SlowProvider(delay=0.05)
    monkeypatch.setattr(chat_service, "get_provider", lambda *_: provider)
    h = user["headers"]
    jobs = client.post("/api/jobs/batch", headers=h, json={"jobs": [
        {"title": "Backend", "prompt": "build the API", "agent": "coding"},
        {"title": "Frontend", "prompt": "build the UI", "agent": "coding"},
        {"title": "Docs", "prompt": "write the docs", "agent": "general", "depends_on": ["$0", "$1"]},
    ]}).json()
    wait_for(lambda: _status(client, h, jobs[2]["id"]) == "completed")
    docs_prompt = next(p for p in provider.prompts if "write the docs" in p)
    assert "Results from prerequisite tasks" in docs_prompt and "[Backend]" in docs_prompt
    first = client.get(f"/api/jobs/{jobs[0]['id']}", headers=h).json()
    last = client.get(f"/api/jobs/{jobs[2]['id']}", headers=h).json()
    assert last["started_at"] > first["finished_at"]


def test_bad_batch_reference_rejected(client, user):
    r = client.post("/api/jobs/batch", headers=user["headers"], json={"jobs": [
        {"title": "A", "prompt": "x", "depends_on": ["$0"]}]})
    assert r.status_code == 400


def test_cancel_running_job(client, user, monkeypatch):
    monkeypatch.setattr(chat_service, "get_provider", lambda *_: SlowProvider(delay=5))
    h = user["headers"]
    job = client.post("/api/jobs", headers=h, json={"title": "Long", "prompt": "slow", "agent": "general"}).json()
    wait_for(lambda: _status(client, h, job["id"]) == "running")
    r = client.post(f"/api/jobs/{job['id']}/action", headers=h, json={"action": "cancel"})
    assert r.status_code == 200
    wait_for(lambda: _status(client, h, job["id"]) == "cancelled")


def test_pause_resume_and_priority(client, user, monkeypatch):
    provider = SlowProvider(delay=0.6)  # long enough that "pause" lands before the blocker finishes
    monkeypatch.setattr(chat_service, "get_provider", lambda *_: provider)
    h = user["headers"]
    blocker = client.post("/api/jobs", headers=h, json={"title": "B", "prompt": "x", "agent": "general"}).json()
    job = client.post("/api/jobs", headers=h, json={"title": "P", "prompt": "y", "agent": "general",
                                                    "depends_on": [blocker["id"]]}).json()
    paused = client.post(f"/api/jobs/{job['id']}/action", headers=h, json={"action": "pause"})
    assert paused.status_code == 200 and paused.json()["status"] == "paused"
    assert client.patch(f"/api/jobs/{job['id']}", headers=h, json={"priority": 1}).json()["priority"] == 1
    wait_for(lambda: _status(client, h, blocker["id"]) == "completed")
    assert _status(client, h, job["id"]) == "paused"  # paused jobs never start
    client.post(f"/api/jobs/{job['id']}/action", headers=h, json={"action": "resume"})
    wait_for(lambda: _status(client, h, job["id"]) == "completed")
    assert client.post(f"/api/jobs/{job['id']}/action", headers=h, json={"action": "pause"}).status_code == 409


def test_failures_retry_then_fail_and_dependents_fail(client, user, monkeypatch):
    provider = SlowProvider(delay=0.01, fail_times=10)
    monkeypatch.setattr(chat_service, "get_provider", lambda *_: provider)
    h = user["headers"]
    jobs = client.post("/api/jobs/batch", headers=h, json={"jobs": [
        {"title": "Flaky", "prompt": "x", "agent": "general"},
        {"title": "After", "prompt": "y", "agent": "general", "depends_on": ["$0"]}]}).json()
    wait_for(lambda: _status(client, h, jobs[1]["id"]) == "failed")
    flaky = client.get(f"/api/jobs/{jobs[0]['id']}", headers=h).json()
    assert flaky["status"] == "failed" and flaky["attempts"] == 2 and "exploded" in flaky["error"]
    after = client.get(f"/api/jobs/{jobs[1]['id']}", headers=h).json()
    assert "Prerequisite" in after["error"] and after["attempts"] == 0
    # retry succeeds once the model recovers
    provider.fail_times = 0
    client.post(f"/api/jobs/{jobs[0]['id']}/action", headers=h, json={"action": "retry"})
    wait_for(lambda: _status(client, h, jobs[0]["id"]) == "completed")
    assert any(n["kind"] == "job.failed" for n in client.get("/api/notifications", headers=h).json())


def test_jobs_are_private(client, user):
    from conftest import make_user

    job = client.post("/api/jobs", headers=user["headers"], json={"title": "Mine", "prompt": "x"}).json()
    other = make_user(client)["headers"]
    assert client.get(f"/api/jobs/{job['id']}", headers=other).status_code == 404
    assert client.post(f"/api/jobs/{job['id']}/action", headers=other, json={"action": "cancel"}).status_code == 404
    r = client.post("/api/jobs", headers=other, json={"title": "Sneaky", "prompt": "x", "depends_on": [job["id"]]})
    assert r.status_code == 400


def test_recovery_requeues_interrupted_jobs(db):
    from app.models import Job
    from app.services.jobs import JobManager

    job = Job(title="Interrupted", prompt="x", status="running")
    db.add(job)
    db.commit()
    assert JobManager().recover() >= 1
    db.refresh(job)
    assert job.status == "queued"
    db.delete(job)
    db.commit()


def test_events_socket_pushes_job_updates(client, user, monkeypatch):
    monkeypatch.setattr(chat_service, "get_provider", lambda *_: SlowProvider(delay=0.05))
    with client.websocket_connect("/ws/events") as ws:
        ws.send_json({"type": "auth", "token": user["token"]})
        assert ws.receive_json()["type"] == "ready"
        client.post("/api/jobs", headers=user["headers"], json={"title": "Live", "prompt": "x", "agent": "general"})
        statuses = []
        for _ in range(500):  # bounded: a lost event fails the test instead of hanging it
            if "completed" in statuses:
                break
            msg = ws.receive_json()
            if msg["type"] == "job":
                statuses.append(msg["data"]["status"])
        assert statuses[0] == "queued" and "running" in statuses
