"""AI Chat page: previews, projects, read-only share links, saved responses, capabilities, model groups, new modes."""
from conftest import make_user

from app.schemas import ChatRequest
from app.services import chat_context, chat_models


def chat(client, h, message, **extra):
    r = client.post("/api/chat", headers=h, json={"message": message, **extra})
    assert r.status_code == 200, r.text
    return r.json()


def test_list_has_previews_and_projects(client):
    u = make_user(client)
    h = u["headers"]
    a = chat(client, h, "Plan a **trip** to Goa")["conversation_id"]
    b = chat(client, h, "Explain photosynthesis")["conversation_id"]
    rows = {c["id"]: c for c in client.get("/api/conversations", headers=h).json()}
    assert rows[a]["preview"] and "*" not in rows[a]["preview"] and len(rows[a]["preview"]) <= 140
    assert rows[a]["project"] == "" and rows[a]["shared"] is False

    r = client.patch(f"/api/conversations/{a}", headers=h, json={"project": "  Holidays   2027 "})
    assert r.status_code == 200 and r.json()["project"] == "Holidays 2027"
    assert [c["id"] for c in client.get("/api/conversations?project=Holidays 2027", headers=h).json()] == [a]
    assert client.get("/api/chat/projects", headers=h).json() == [{"name": "Holidays 2027", "count": 1}]
    # another user's project list is their own
    assert client.get("/api/chat/projects", headers=make_user(client)["headers"]).json() == []
    # "" removes it from the project
    assert client.patch(f"/api/conversations/{a}", headers=h, json={"project": ""}).json()["project"] == ""
    assert client.get("/api/chat/projects", headers=h).json() == []
    assert b in {c["id"] for c in client.get("/api/conversations", headers=h).json()}


def test_share_link_is_read_only_and_revocable(client):
    u = make_user(client)
    other = make_user(client)
    h = u["headers"]
    cid = chat(client, h, "What is RAG?")["conversation_id"]
    assert client.post(f"/api/conversations/{cid}/share", headers=other["headers"]).status_code == 404

    token = client.post(f"/api/conversations/{cid}/share", headers=h).json()["token"]
    assert len(token) >= 24
    assert client.post(f"/api/conversations/{cid}/share", headers=h).json()["token"] == token  # stable
    assert client.get(f"/api/conversations/{cid}", headers=h).json()["shared"] is True

    pub = client.get(f"/api/shared/{token}")  # no auth header
    assert pub.status_code == 200
    body = pub.json()
    assert [m["role"] for m in body["messages"]][:1] == ["user"] and "What is RAG?" in body["messages"][0]["content"]
    assert "id" not in body and "user_id" not in body and all("id" not in m for m in body["messages"])

    assert client.delete(f"/api/conversations/{cid}/share", headers=h).json() == {"shared": False}
    assert client.get(f"/api/shared/{token}").status_code == 404
    assert client.get("/api/shared/not-a-real-token-at-all").status_code == 404
    assert client.get("/api/shared/bad!").status_code == 404


def test_saved_responses(client):
    u = make_user(client)
    other = make_user(client)
    h = u["headers"]
    out = chat(client, h, "Give me three tips for focus")
    mid = out["message_id"]
    r = client.post("/api/chat/saved", headers=h, json={"message_id": mid})
    assert r.status_code == 201 and r.json()["content"] and r.json()["title"]
    again = client.post("/api/chat/saved", headers=h, json={"message_id": mid}).json()
    assert again["id"] == r.json()["id"]  # no duplicates
    assert client.post("/api/chat/saved", headers=other["headers"], json={"message_id": mid}).status_code == 404
    assert [s["id"] for s in client.get("/api/chat/saved", headers=h).json()] == [again["id"]]
    assert client.get("/api/chat/saved", headers=other["headers"]).json() == []

    # the copy survives deleting the conversation
    client.delete(f"/api/conversations/{out['conversation_id']}", headers=h)
    assert len(client.get("/api/chat/saved", headers=h).json()) == 1
    assert client.delete(f"/api/chat/saved/{again['id']}", headers=other["headers"]).status_code == 404
    assert client.delete(f"/api/chat/saved/{again['id']}", headers=h).status_code == 200
    assert client.get("/api/chat/saved", headers=h).json() == []

    # delete-all needs the confirm word and only touches the caller's own
    mine = chat(client, h, "Another answer")["message_id"]
    theirs = chat(client, other["headers"], "Their answer")["message_id"]
    client.post("/api/chat/saved", headers=h, json={"message_id": mine})
    client.post("/api/chat/saved", headers=other["headers"], json={"message_id": theirs})
    assert client.delete("/api/chat/saved", headers=h).status_code == 400
    assert client.delete("/api/chat/saved?confirm=delete-all", headers=h).json() == {"deleted": 1}
    assert len(client.get("/api/chat/saved", headers=other["headers"]).json()) == 1


def test_capabilities_are_honest(client):
    h = make_user(client)["headers"]
    caps = client.get("/api/chat/capabilities", headers=h).json()
    assert caps["model"]["available"] is False  # demo provider in tests
    tools = caps["tools"]
    assert tools["web_search"]["available"] is False and tools["web_search"]["setup"]  # SEARCH_PROVIDER=none
    assert tools["image_generation"]["available"] is False
    assert tools["file_analysis"]["available"] is True and tools["file_analysis"]["setup"] == ""
    assert tools["code_execution"]["available"] is True
    assert client.get("/api/chat/capabilities").status_code == 401


def test_model_kinds():
    assert chat_models.kind_of("llava:7b", "local") == "vision"
    assert chat_models.kind_of("deepseek-r1:8b", "local") == "reasoning"
    assert chat_models.kind_of("qwen2.5:1.5b", "local") == "fast"
    assert chat_models.kind_of("gpt-4.1-mini", "configured") == "fast"
    assert chat_models.kind_of("llama3.1:8b", "local") == "local"
    assert chat_models.kind_of("my-model", "configured") == "custom"
    assert chat_models.kind_of("big-model", "default") == "advanced"


def test_new_modes_reach_the_task(client, db):
    u = make_user(client)
    for mode in ("vision", "deepresearch", "translate", "diagram", "run_code", "writer"):
        req = ChatRequest(message="hello", mode=mode)
        task, _stored, _ = chat_context.compose(db, u["user"]["id"], req)
        assert chat_context.MODES[mode] in task
    r = client.post("/api/chat", headers=u["headers"], json={"message": "x", "mode": "nonsense"})
    assert r.status_code == 422



def test_chat_answers_get_the_formatting_guide_but_the_router_does_not(client, db):
    from app.agents import orchestrator as orch
    from app.llm.providers import DemoProvider

    u = make_user(client)
    task = chat_context.compose(db, u["user"]["id"], ChatRequest(message="Debug this python script for me"))[0]
    assert task == "Debug this python script for me"  # routing keywords come from the user's words only
    chat = orch.Orchestrator(DemoProvider(), db, lambda *a, **k: None, run_id="r", conversation_id="c1")
    other = orch.Orchestrator(DemoProvider(), db, lambda *a, **k: None, run_id="r", conversation_id=None)
    assert orch.ANSWER_FORMAT in chat.guidance() and "```chart" in orch.ANSWER_FORMAT
    assert orch.ANSWER_FORMAT not in other.guidance()
