"""AI Chat sidebar and settings: pin, archive, rename, search, clear history, TXT export, edit the last question,
answer style / length / language / extra modes, and model choice limited to what the server offers."""
from conftest import make_user

from app.models import Conversation, Message
from app.schemas import ChatRequest
from app.services import chat_context, chat_models


def chat(client, h, message, **extra):
    r = client.post("/api/chat", headers=h, json={"message": message, **extra})
    assert r.status_code == 200, r.text
    return r.json()


def test_pin_archive_rename_and_search(client, db):
    u = make_user(client)
    other = make_user(client)
    h = u["headers"]
    a = chat(client, h, "Plan a trip to Goa in December")["conversation_id"]
    b = chat(client, h, "Explain photosynthesis simply")["conversation_id"]
    theirs = chat(client, other["headers"], "Goa secret plans")["conversation_id"]

    r = client.patch(f"/api/conversations/{a}", headers=h, json={"pinned": True, "title": "Goa trip"})
    assert r.status_code == 200 and r.json()["pinned"] is True and r.json()["title"] == "Goa trip"
    rows = client.get("/api/conversations", headers=h).json()
    assert [c["id"] for c in rows][0] == a and {c["id"] for c in rows} == {a, b}  # pinned first, only mine

    # search finds titles and message text, never another user's chats; LIKE wildcards are literal
    assert [c["id"] for c in client.get("/api/conversations?q=goa", headers=h).json()] == [a]
    assert [c["id"] for c in client.get("/api/conversations?q=PHOTOSYNTHESIS", headers=h).json()] == [b]
    assert client.get("/api/conversations?q=%25", headers=h).json() == []
    assert client.get("/api/conversations?q=secret", headers=h).json() == []

    # archive hides it from the list (and unpins), restore brings it back, writing in it restores it too
    assert client.patch(f"/api/conversations/{a}", headers=h, json={"archived": True}).json()["pinned"] is False
    assert [c["id"] for c in client.get("/api/conversations", headers=h).json()] == [b]
    assert [c["id"] for c in client.get("/api/conversations?archived=true", headers=h).json()] == [a]
    chat(client, h, "Add a beach day", conversation_id=a)
    assert db.get(Conversation, a).archived is False

    assert client.patch(f"/api/conversations/{theirs}", headers=h, json={"pinned": True}).status_code == 404
    assert client.patch(f"/api/conversations/{a}", headers=h, json={"title": ""}).status_code == 422


def test_txt_export_and_clear_history(client):
    u = make_user(client)
    other = make_user(client)
    h = u["headers"]
    cid = chat(client, h, "What is RAG?")["conversation_id"]
    keep = chat(client, other["headers"], "Mine stays")["conversation_id"]
    r = client.get(f"/api/conversations/{cid}/export?format=txt", headers=h)
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/plain")
    assert "--- You ·" in r.text and "What is RAG?" in r.text
    assert client.delete("/api/conversations", headers=h).status_code == 400  # needs the confirm word
    assert client.delete("/api/conversations?confirm=delete-all", headers=h).json() == {"deleted": 1}
    assert client.get("/api/conversations", headers=h).json() == []
    assert client.get(f"/api/conversations/{keep}", headers=other["headers"]).status_code == 200


def test_edit_replaces_the_last_question(client, db):
    u = make_user(client)
    h = u["headers"]
    cid = chat(client, h, "Capital of Australia?")["conversation_id"]
    chat(client, h, "Capital of Canada?", conversation_id=cid, edit=True)
    users = [m.content for m in db.query(Message).filter(Message.conversation_id == cid, Message.role == "user")]
    assert users == ["Capital of Canada?"]
    assert db.query(Message).filter(Message.conversation_id == cid).count() == 2


def test_style_length_modes_and_languages(client, db):
    u = make_user(client)
    req = ChatRequest(message="Analyse sales", mode="data", style="simple", length="short", language="es")
    task = chat_context.compose(db, u["user"]["id"], req)[0]
    assert "DATA ANALYSIS" in task and "beginner" in task and "keep the answer short" in task
    for mode in ("math", "creative", "business", "troubleshoot", "document", "personal", "agentic"):
        assert chat_context.MODES[mode] and ChatRequest(message="x", mode=mode).mode == mode
    bad = client.post("/api/chat", headers=u["headers"], json={"message": "x", "style": "rude"})
    assert bad.status_code == 422


async def test_model_choice_is_limited_to_offered_models(client, monkeypatch):
    u = make_user(client)
    r = client.get("/api/chat/models", headers=u["headers"])
    assert r.status_code == 200 and r.json()["provider"] == "demo" and r.json()["models"] == []
    assert client.get("/api/chat/models").status_code == 401
    assert await chat_models.allowed() == set()
    # an unknown model name is ignored (the server default answers) rather than reaching the provider
    chat(client, u["headers"], "hello", model="http://evil.example/model")
