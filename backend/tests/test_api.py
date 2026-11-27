from conftest import HEADERS


def test_health_is_public(client):
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json()["status"] == "ok"
    assert r.headers["x-content-type-options"] == "nosniff"


def test_protected_routes_require_key(client):
    assert client.get("/api/agents").status_code == 401
    assert client.get("/api/agents", headers={"X-API-Key": "wrong"}).status_code == 401


def test_agents_and_tools_catalog(client):
    agents = client.get("/api/agents", headers=HEADERS).json()
    ids = {a["id"] for a in agents}
    assert {"general", "coding", "research", "data", "security", "email", "scheduling"} <= ids
    tools = {t["name"]: t for t in client.get("/api/tools", headers=HEADERS).json()}
    assert tools["send_email"]["requires_approval"] is True
    assert tools["delete_file"]["requires_approval"] is True
    assert tools["read_file"]["requires_approval"] is False


def test_chat_demo_mode_routes_and_persists(client):
    r = client.post("/api/chat", headers=HEADERS, json={"message": "Help me debug this Python function"})
    assert r.status_code == 200
    body = r.json()
    assert body["agent"] == "coding"
    assert "demo mode" in body["response"]
    types = [e["type"] for e in body["events"]]
    assert types[0] == "run_started" and types[-1] == "final" and "plan" in types

    detail = client.get(f"/api/conversations/{body['conversation_id']}", headers=HEADERS).json()
    assert [m["role"] for m in detail["messages"]] == ["user", "assistant"]
    run = client.get(f"/api/runs/{body['run_id']}", headers=HEADERS).json()
    assert run["status"] == "completed"


def test_chat_explicit_agent_and_validation(client):
    r = client.post("/api/chat", headers=HEADERS, json={"message": "hello", "agent": "security"})
    assert r.json()["agent"] == "security"
    assert client.post("/api/chat", headers=HEADERS, json={"message": "hi", "agent": "nope"}).status_code == 400
    assert client.post("/api/chat", headers=HEADERS, json={"message": ""}).status_code == 422


def test_tasks_crud(client):
    created = client.post("/api/tasks", headers=HEADERS, json={"title": "Ship v1", "priority": "high"}).json()
    done = client.patch(f"/api/tasks/{created['id']}", headers=HEADERS, json={"status": "done"}).json()
    assert done["status"] == "done"
    assert client.delete(f"/api/tasks/{created['id']}", headers=HEADERS).status_code == 200


def test_knowledge_rag_search(client):
    client.post("/api/knowledge", headers=HEADERS, json={
        "title": "Refund policy", "content": "Customers can request a refund within 30 days of delivery."})
    client.post("/api/knowledge", headers=HEADERS, json={
        "title": "Shipping", "content": "Orders ship within two business days worldwide."})
    hits = client.get("/api/knowledge/search", headers=HEADERS, params={"q": "refund days"}).json()
    assert hits and hits[0]["title"] == "Refund policy"


def test_metrics_and_audit(client):
    client.post("/api/chat", headers=HEADERS, json={"message": "what is the plan"})
    m = client.get("/api/metrics", headers=HEADERS).json()
    assert m["runs_24h"] >= 1 and len(m["runs_series"]) == 12
    audit = client.get("/api/audit", headers=HEADERS).json()
    assert any(e["event"] == "run.finished" for e in audit)


def test_websocket_streams_events(client):
    with client.websocket_connect("/ws/chat") as ws:
        ws.send_json({"type": "auth", "api_key": HEADERS["X-API-Key"]})
        assert ws.receive_json()["type"] == "ready"
        ws.send_json({"type": "chat", "message": "research the latest news on solar power"})
        seen = []
        while True:
            event = ws.receive_json()
            seen.append(event["type"])
            if event["type"] == "final":
                break
        assert "plan" in seen and "step_started" in seen
        assert event["data"]["agent"] == "research"


def test_websocket_rejects_bad_key(client):
    with client.websocket_connect("/ws/chat") as ws:
        ws.send_json({"type": "auth", "api_key": "bad"})
        assert ws.receive_json()["type"] == "error"
