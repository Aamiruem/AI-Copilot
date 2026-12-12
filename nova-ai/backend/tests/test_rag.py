import json

import pytest

from app.agents.supervisor import route
from app.rag.chunking import chunk_text
from tests.conftest import register


DOC = ("Project Aurora Handbook\n\nThe Aurora warehouse is located in Pune and opened in 2021.\n\n"
       "Refund policy: customers can request a refund within 30 days of delivery.\n\n"
       + "Filler paragraph about unrelated logistics topics. " * 40)


def parse_sse(text: str) -> list[tuple[str, dict]]:
    events = []
    for block in text.strip().split("\n\n"):
        lines = dict(line.split(": ", 1) for line in block.split("\n") if ": " in line)
        events.append((lines["event"], json.loads(lines["data"])))
    return events


def test_chunking_overlap_and_size():
    chunks = chunk_text(DOC, size=300, overlap=50)
    assert len(chunks) > 3
    assert all(len(c) <= 360 for c in chunks)
    assert "Refund policy" in " ".join(chunks)


def test_supervisor_routing():
    assert route("write a python function to sort", False).name == "coding"
    assert route("SELECT users with a JOIN", False).name == "sql"
    assert route("hi there", False).name == "general"
    assert route("anything", True).name == "rag"


async def upload(client, headers, name="handbook.txt", content=DOC):
    r = await client.post("/api/documents", headers=headers, files=[("files", (name, content.encode(), "text/plain"))])
    assert r.status_code == 201, r.text
    return r.json()[0]


async def test_upload_index_chat_with_citations(client, fake_llm):
    headers, _ = await register(client)
    doc = await upload(client, headers)
    docs = (await client.get("/api/documents", headers=headers)).json()
    assert docs[0]["status"] == "ready" and docs[0]["num_chunks"] > 0

    r = await client.post("/api/chat/stream", headers=headers,
                          json={"message": "What is the refund policy window in days?"})
    events = parse_sse(r.text)
    kinds = [e for e, _ in events]
    assert kinds[0] == "meta" and "citations" in kinds and kinds[-1] == "done"
    cites = next(d for e, d in events if e == "citations")
    assert cites[0]["filename"] == "handbook.txt"
    assert any("Refund" in c["snippet"] for c in cites)
    answer = "".join(d["t"] for e, d in events if e == "token")
    assert "[1]" in answer

    # delete removes embeddings: next question gets no citations
    assert (await client.delete(f"/api/documents/{doc['id']}", headers=headers)).status_code == 204
    r = await client.post("/api/chat/stream", headers=headers, json={"message": "refund policy?"})
    assert "citations" not in [e for e, _ in parse_sse(r.text)]


async def test_tenant_isolation(client, fake_llm):
    a, _ = await register(client, "a@example.com")
    b, _ = await register(client, "b@example.com")
    doc = await upload(client, a)
    assert (await client.get(f"/api/documents/{doc['id']}", headers=b)).status_code == 404
    r = await client.post("/api/chat/stream", headers=b, json={"message": "What is the refund policy?"})
    assert "citations" not in [e for e, _ in parse_sse(r.text)]


async def test_rejects_unsupported_upload(client):
    headers, _ = await register(client)
    r = await client.post("/api/documents", headers=headers, files=[("files", ("x.exe", b"MZ", "application/octet-stream"))])
    assert r.status_code == 415


async def test_conversation_lifecycle(client, fake_llm):
    headers, _ = await register(client)
    r = await client.post("/api/chat/stream", headers=headers, json={"message": "Hello there friend"})
    meta = parse_sse(r.text)[0][1]
    cid = meta["conversation_id"]
    detail = (await client.get(f"/api/conversations/{cid}", headers=headers)).json()
    assert [m["role"] for m in detail["messages"]] == ["user", "assistant"]

    # regenerate: replace from the assistant message
    asst_id = detail["messages"][1]["id"]
    user_id = detail["messages"][0]["id"]
    await client.post("/api/chat/stream", headers=headers,
                      json={"message": "Hello again", "conversation_id": cid, "replace_from_message_id": user_id})
    detail = (await client.get(f"/api/conversations/{cid}", headers=headers)).json()
    assert len(detail["messages"]) == 2 and detail["messages"][0]["content"] == "Hello again"
    assert asst_id not in [m["id"] for m in detail["messages"]]

    assert (await client.patch(f"/api/conversations/{cid}", headers=headers, json={"title": "Renamed"})).status_code == 200
    found = (await client.get("/api/conversations?q=again", headers=headers)).json()
    assert found[0]["title"] == "Renamed"
    for fmt in ("md", "txt", "pdf"):
        r = await client.get(f"/api/conversations/{cid}/export?format={fmt}", headers=headers)
        assert r.status_code == 200 and len(r.content) > 20
    stats = (await client.get("/api/analytics/me", headers=headers)).json()
    assert stats["conversations"] == 1 and stats["prompt_tokens"] > 0
    assert (await client.delete(f"/api/conversations/{cid}", headers=headers)).status_code == 204
