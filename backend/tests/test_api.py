from conftest import make_user


def test_health_is_public(client):
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json()["status"] == "ok" and r.json()["auth_configured"] is True
    assert r.headers["x-content-type-options"] == "nosniff"


def test_protected_routes_require_login(client):
    assert client.get("/api/agents").status_code == 401
    assert client.get("/api/agents", headers={"Authorization": "Bearer not-a-jwt"}).status_code == 401


def test_agents_and_tools_catalog(client, user):
    agents = client.get("/api/agents", headers=user["headers"]).json()
    assert {"general", "coding", "research", "data", "security", "email", "scheduling"} <= {a["id"] for a in agents}
    tools = {t["name"]: t for t in client.get("/api/tools", headers=user["headers"]).json()}
    assert tools["send_email"]["requires_approval"] is True
    assert tools["delete_file"]["requires_approval"] is True
    assert tools["read_file"]["requires_approval"] is False


def test_chat_demo_mode_routes_and_persists(client, user):
    h = user["headers"]
    r = client.post("/api/chat", headers=h, json={"message": "Help me debug this Python function"})
    assert r.status_code == 200
    body = r.json()
    assert body["agent"] == "coding" and "demo mode" in body["response"]
    types = [e["type"] for e in body["events"]]
    assert types[0] == "run_started" and types[-1] == "final" and "plan" in types
    detail = client.get(f"/api/conversations/{body['conversation_id']}", headers=h).json()
    assert [m["role"] for m in detail["messages"]] == ["user", "assistant"]
    assert client.get(f"/api/runs/{body['run_id']}", headers=h).json()["status"] == "completed"


def test_chat_explicit_agent_and_validation(client, user):
    h = user["headers"]
    assert client.post("/api/chat", headers=h, json={"message": "hello", "agent": "security"}).json()["agent"] == "security"
    assert client.post("/api/chat", headers=h, json={"message": "hi", "agent": "nope"}).status_code == 400
    assert client.post("/api/chat", headers=h, json={"message": ""}).status_code == 422


def test_tasks_crud(client, user):
    h = user["headers"]
    created = client.post("/api/tasks", headers=h, json={"title": "Ship v1", "priority": "high"}).json()
    assert client.patch(f"/api/tasks/{created['id']}", headers=h, json={"status": "done"}).json()["status"] == "done"
    assert client.delete(f"/api/tasks/{created['id']}", headers=h).status_code == 200


def test_knowledge_rag_search(client, user):
    h = user["headers"]
    client.post("/api/knowledge", headers=h, json={
        "title": "Refund policy", "content": "Customers can request a refund within 30 days of delivery."})
    client.post("/api/knowledge", headers=h, json={
        "title": "Shipping", "content": "Orders ship within two business days worldwide."})
    hits = client.get("/api/knowledge/search", headers=h, params={"q": "refund days"}).json()
    assert hits and hits[0]["title"] == "Refund policy"


def test_metrics_and_audit(client, user):
    h = user["headers"]
    client.post("/api/chat", headers=h, json={"message": "what is the plan"})
    m = client.get("/api/metrics", headers=h).json()
    assert m["runs_24h"] == 1 and len(m["runs_series"]) == 12
    audit = client.get("/api/auth/me/audit", headers=h).json()
    assert any(e["event"] == "run.finished" for e in audit)


def test_websocket_streams_events(client, user):
    with client.websocket_connect("/ws/chat") as ws:
        ws.send_json({"type": "auth", "token": user["token"]})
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


def test_websocket_rejects_bad_token(client):
    with client.websocket_connect("/ws/chat") as ws:
        ws.send_json({"type": "auth", "token": "bad"})
        assert ws.receive_json()["type"] == "error"


def test_second_user_cannot_continue_foreign_conversation(client, user):
    first = client.post("/api/chat", headers=user["headers"], json={"message": "hello"}).json()
    other = make_user(client)
    r = client.post("/api/chat", headers=other["headers"],
                    json={"message": "hi", "conversation_id": first["conversation_id"]})
    assert r.status_code == 404
