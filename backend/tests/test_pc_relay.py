"""PC relay: drive a linked PC's desktop agents from any device, through the PC's own outgoing connection."""
import asyncio
import json
import sys

import httpx
import pytest
from fastapi.testclient import TestClient

from app import desktop_agents as agents
from app import pc_relay_client, pcbridge
from app.config import settings
from app.jarvis import computer, pcinfo
from app.main import app
from app.models import User
from app.pc_relay import Hub, RelayError, allowed, hub
from conftest import make_user


def test_only_desk_commands_on_the_list_travel():
    for method, path in [("GET", "/status"), ("GET", "/apps"), ("POST", "/freefall/run"), ("GET", "/freefall/run?since=12"),
                         ("POST", "/freefall/answer"), ("POST", "/jiwa/command"), ("POST", "/jiwa/close"), ("POST", "/jiwa/bar"),
                         ("GET", "/jiwa/flows"), ("POST", "/jiwa/flows/abc-123/run"),
                         ("POST", "/jiwa/flow-runs/abc-123/answer")]:
        assert allowed(method, path), path
    for method, path in [("POST", "/relay/link"), ("POST", "/relay/unlink"), ("GET", "/computer/files"),
                         ("POST", "/computer/organize/x/apply"), ("GET", "/freefall/run?since=1&x=2"),
                         ("POST", "/freefall/run?since=1"), ("GET", "/../pc/status"), ("DELETE", "/status"),
                         ("POST", "/jiwa/flows/../../x")]:
        assert not allowed(method, path), path


def test_hub_hands_a_command_to_the_pc_and_the_answer_back():
    async def scenario():
        h = Hub()
        with pytest.raises(RelayError) as off:
            await h.call("pc1", {}, "GET", "/status", None, 1)
        assert off.value.status == 409  # never polled: offline
        assert await h.next("pc1", 0.05) is None  # the PC polls: now online
        assert h.online("pc1")

        async def pc():
            job = await h.next("pc1", 2)
            assert job["path"] == "/status" and job["user"] == {"email": "a@b.c"}
            assert h.resolve("pc1", job["id"], 200, {"ok": True})
            assert not h.resolve("pc1", job["id"], 200, {})  # answered once only

        out, _ = await asyncio.gather(h.call("pc1", {"email": "a@b.c"}, "GET", "/status", None, 2), pc())
        assert out == {"status": 200, "body": {"ok": True}}

        with pytest.raises(RelayError) as slow:
            await h.call("pc1", {}, "GET", "/status", None, 0.1)
        assert slow.value.status == 504
        assert await h.next("pc1", 0.05) is None  # the expired command is skipped, not run late

        waiting = asyncio.create_task(h.call("pc1", {}, "GET", "/status", None, 5))
        await asyncio.sleep(0.01)
        polling = asyncio.create_task(h.next("pc2", 20))  # another PC mid long-poll
        await asyncio.sleep(0.01)
        h.drop("pc1")
        with pytest.raises(RelayError):
            await waiting
        h.drop("pc2")
        assert await asyncio.wait_for(polling, 1) is None  # woken at once, not after 20 s

    asyncio.run(scenario())


def _member(client, db, role="developer"):  # developer holds desktop.agents
    u = make_user(client)
    row = db.get(User, u["user"]["id"])
    row.role = role
    db.commit()
    return u


def test_link_call_and_unlink_through_the_api(client, db):
    plain = _member(client, db, role="user")
    assert client.get("/api/pc-relay/links", headers=plain["headers"]).status_code == 403
    u = _member(client, db)
    assert client.post("/api/pc-relay/call", headers=u["headers"],
                       json={"path": "/status"}).json()["detail"] == "Link your PC first."
    made = client.post("/api/pc-relay/links", headers=u["headers"], json={"name": "Desk PC"}).json()
    token = made["token"]
    assert token.startswith("pcl_") and made["online"] is False
    listed = client.get("/api/pc-relay/links", headers=u["headers"]).json()["links"]
    assert [x["name"] for x in listed] == ["Desk PC"] and "token" not in listed[0]

    pc = {"Authorization": f"Bearer {token}"}
    assert client.get("/api/pc-relay/pc/hello", headers=pc).json() == {"link_id": made["id"], "name": "Desk PC",
                                                                       "email": u["email"]}
    assert client.get("/api/pc-relay/pc/next?wait=0", headers={"Authorization": "Bearer pcl_wrong"}).status_code == 401
    assert client.get("/api/pc-relay/pc/next?wait=0", headers=pc).status_code == 204  # online now
    assert client.post("/api/pc-relay/call", headers=u["headers"],
                       json={"method": "POST", "path": "/relay/link"}).status_code == 403

    # someone else's account cannot use this PC
    other = _member(client, db)
    assert client.post("/api/pc-relay/call", headers=other["headers"], json={"path": "/status"}).status_code == 409

    async def roundtrip():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
            async def the_pc():
                r = await c.get("/api/pc-relay/pc/next?wait=5", headers=pc)
                job = r.json()
                assert job["user"]["email"] == u["email"] and "desktop.agents" in job["user"]["permissions"]
                a = await c.post("/api/pc-relay/pc/answer", headers=pc,
                                 json={"job_id": job["id"], "status": 200, "body": {"freefall": {"installed": True}}})
                assert a.json() == {"delivered": True}

            async def the_phone():
                await asyncio.sleep(0.05)
                r = await c.post("/api/pc-relay/call", headers=u["headers"], json={"path": "/status", "timeout": 5})
                return r.json()

            out, _ = await asyncio.gather(the_phone(), the_pc())
            return out

    assert asyncio.run(roundtrip()) == {"status": 200, "body": {"freefall": {"installed": True}}}

    assert client.post(f"/api/pc-relay/links/{made['id']}/delete", headers=other["headers"]).status_code == 404
    assert client.post(f"/api/pc-relay/links/{made['id']}/delete", headers=u["headers"]).json() == {"ok": True}
    assert client.get("/api/pc-relay/pc/next?wait=0", headers=pc).status_code == 401  # the PC stops
    assert not hub.online(made["id"])


@pytest.fixture()
def bridge(monkeypatch):
    monkeypatch.setattr(pcinfo, "LOOPBACK", pcinfo.LOOPBACK | {"testclient"})
    monkeypatch.setattr(computer, "LOOPBACK", computer.LOOPBACK | {"testclient"})
    monkeypatch.setattr(settings, "jarvis_allow_computer_control", True)
    monkeypatch.setattr(agents, "jiwa_status", lambda: {"installed": True, "running": False})
    monkeypatch.setattr(agents, "freefall_status", lambda: {"installed": False})
    monkeypatch.setattr(pc_relay_client.relay, "cfg", {"api": "https://api.test", "email": "owner@example.com"})
    with TestClient(pcbridge.app, base_url="http://127.0.0.1:8765") as c:
        pc_relay_client.relay.cfg = {"api": "https://api.test", "email": "owner@example.com"}
        yield c


def _relayed(email="owner@example.com", perms=("desktop.agents",), key=None):
    return {"x-relay-key": key or pc_relay_client.relay.key,
            "x-relay-user": json.dumps({"email": email, "permissions": list(perms)})}


def test_bridge_runs_relayed_commands_only_for_the_owner(bridge, monkeypatch):
    ok = bridge.get("/bridge/desk/status", headers=_relayed())
    assert ok.status_code == 200 and ok.json()["jiwa"]["installed"] is True
    assert bridge.get("/bridge/desk/status", headers=_relayed(email="someone@else.com")).status_code == 403
    assert bridge.get("/bridge/desk/status", headers=_relayed(perms=())).status_code == 403
    assert bridge.get("/bridge/desk/status", headers=_relayed(key="guess" * 8)).status_code == 401  # no relay key
    # linking is done on the PC itself, never through the relay
    assert bridge.post("/bridge/desk/relay/unlink", headers=_relayed()).status_code == 403
    monkeypatch.setattr(settings, "jarvis_allow_computer_control", False)
    assert bridge.post("/bridge/desk/jiwa/open", headers=_relayed()).status_code == 403  # PC rules still apply


def test_relay_client_runs_a_job_against_the_bridge_and_posts_the_answer(bridge):
    posted = []

    class Cloud:
        async def post(self, url, headers=None, json=None):
            posted.append((url, json))

    async def scenario():
        transport = httpx.ASGITransport(app=pcbridge.app, client=("127.0.0.1", 0))
        async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1:8765") as local:
            user = {"email": "owner@example.com", "permissions": ["desktop.agents"]}
            await pc_relay_client.relay._run(Cloud(), local, "https://api.test", {},
                                             {"id": "job12345", "method": "GET", "path": "/status", "user": user})
            await pc_relay_client.relay._run(Cloud(), local, "https://api.test", {},
                                             {"id": "job67890", "method": "POST", "path": "/relay/unlink",
                                              "user": user})

    asyncio.run(scenario())
    (url, first), (_, second) = posted
    assert url == "https://api.test/api/pc-relay/pc/answer"
    assert first["job_id"] == "job12345" and first["status"] == 200 and first["body"]["jiwa"]["installed"]
    assert second["status"] == 403  # not on the list: refused on the PC too


def test_link_file_keeps_the_token_sealed(tmp_path, monkeypatch):
    monkeypatch.setenv("PC_LINK_FILE", str(tmp_path / "link.json"))
    pc_relay_client.save("https://api.test", "pcl_secret-token-value", "id1", "Desk", "a@b.c")
    raw = (tmp_path / "link.json").read_text()
    if sys.platform == "win32":
        assert "pcl_secret" not in raw and "token_dpapi" in raw
    cfg = pc_relay_client.load()
    assert cfg["token"] == "pcl_secret-token-value" and cfg["email"] == "a@b.c"
    pc_relay_client.forget()
    assert pc_relay_client.load() is None
