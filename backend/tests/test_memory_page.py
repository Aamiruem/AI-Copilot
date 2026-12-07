"""Memory page: edit a memory and preview exactly what agents receive."""
from app.agents.orchestrator import memory_block
from conftest import make_user


def test_context_preview_matches_what_agents_get_and_edit_works(client, user):
    h = user["headers"]
    assert client.get("/api/memories/context", headers=h).json()["text"] == ""
    a = client.post("/api/memories", headers=h, json={"content": "Use British English", "kind": "preference"}).json()
    client.post("/api/memories", headers=h, json={"content": "Always cite sources", "kind": "instruction"})
    ctx = client.get("/api/memories/context", headers=h).json()
    assert ctx["text"] == memory_block(["Use British English", "Always cite sources"])
    assert ctx["count"] == 2 and ctx["limit"] == 50 and ctx["approx_tokens"] > 0

    r = client.patch(f"/api/memories/{a['id']}", headers=h, json={"content": "Use British English spelling",
                                                                   "kind": "instruction"})
    assert r.status_code == 200 and r.json()["kind"] == "instruction"
    assert "British English spelling" in client.get("/api/memories/context", headers=h).json()["text"]
    assert client.patch(f"/api/memories/{a['id']}", headers=h, json={"kind": "secret"}).status_code == 422
    assert client.patch(f"/api/memories/{a['id']}", headers=h, json={"content": ""}).status_code == 422

    other = make_user(client)["headers"]
    assert client.patch(f"/api/memories/{a['id']}", headers=other, json={"content": "x"}).status_code == 404
    assert client.get("/api/memories/context", headers=other).json()["count"] == 0
