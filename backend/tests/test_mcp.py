"""MCP integration tests against a real MCP server (official SDK) over stdio and Streamable HTTP."""
import asyncio
import socket
import subprocess
import sys
import time
import uuid
from pathlib import Path

import pytest
from conftest import make_user

from app.models import McpCallLog, McpServer, User
from app.security.policy import needs_approval
from app.tools import REGISTRY, ToolContext, invoke

SERVER_SCRIPT = str(Path(__file__).with_name("mcp_test_server.py"))


def admin(client, db):
    u = make_user(client)
    db.get(User, u["user"]["id"]).role = "admin"
    db.commit()
    return u


def stdio_server(client, headers, **overrides) -> dict:
    body = {"name": f"test-{uuid.uuid4().hex[:8]}", "transport": "stdio", "command": sys.executable,
            "args": [SERVER_SCRIPT], "timeout_seconds": 30} | overrides
    r = client.post("/api/mcp/servers", json=body, headers=headers)
    assert r.status_code == 201, r.text
    return r.json()


def refreshed(client, headers, **overrides) -> dict:
    server = stdio_server(client, headers, **overrides)
    r = client.post(f"/api/mcp/servers/{server['id']}/refresh", json={}, headers=headers)
    assert r.status_code == 200, r.text
    return r.json()["server"]


def tool_id(server: dict, name: str) -> str:
    return next(t["id"] for t in server["tools"] if t["name"] == name)


def test_discovery_and_tool_call_over_stdio(client, db):
    a = admin(client, db)
    server = refreshed(client, a["headers"])
    assert server["status"] == "online"
    assert server["server_name"] == "aamir-test-server"
    assert {t["name"] for t in server["tools"]} == {"add", "fail", "slow", "read_env"}
    assert all(t["requires_approval"] and t["enabled"] for t in server["tools"])  # safe defaults
    assert server["resources"][0]["uri"] == "config://greeting"
    assert server["prompts"][0]["name"] == "review"

    r = client.post(f"/api/mcp/servers/{server['id']}/tools/add/call", json={"arguments": {"a": 2, "b": 3}},
                    headers=a["headers"])
    assert r.status_code == 200, r.text
    assert r.json()["is_error"] is False and r.json()["text"] == "5"

    logs = client.get(f"/api/mcp/logs?server_id={server['id']}", headers=a["headers"]).json()
    assert [entry["operation"] for entry in logs][:2] == ["tool", "discover"]
    assert logs[0]["status"] == "ok" and logs[0]["target"] == "add"


def test_schema_validation_tool_errors_and_permissions(client, db):
    a = admin(client, db)
    server = refreshed(client, a["headers"])
    base = f"/api/mcp/servers/{server['id']}/tools"

    r = client.post(f"{base}/add/call", json={"arguments": {"a": "two", "b": 3}}, headers=a["headers"])
    assert r.status_code == 422 and "Invalid arguments" in r.json()["detail"]

    r = client.post(f"{base}/fail/call", json={"arguments": {"message": "boom"}}, headers=a["headers"])
    assert r.status_code == 200 and r.json()["is_error"] is True and "boom" in r.json()["text"]

    r = client.post(f"{base}/missing/call", json={"arguments": {}}, headers=a["headers"])
    assert r.status_code == 404

    r = client.patch(f"/api/mcp/tools/{tool_id(server, 'add')}", json={"enabled": False}, headers=a["headers"])
    assert r.status_code == 200 and r.json()["enabled"] is False
    r = client.post(f"{base}/add/call", json={"arguments": {"a": 1, "b": 1}}, headers=a["headers"])
    assert r.status_code == 403

    statuses = {e.status for e in db.query(McpCallLog).filter(McpCallLog.server_id == server["id"])}
    assert {"denied", "error", "ok"} <= statuses


def test_non_admin_access_rules(client, db):
    a = admin(client, db)
    u = make_user(client)
    public = refreshed(client, a["headers"])
    private = stdio_server(client, a["headers"], visibility="admin")

    assert client.post("/api/mcp/servers", json={"name": "nope", "transport": "http", "url": "https://x.example/mcp"},
                       headers=u["headers"]).status_code == 403
    names = {s["name"] for s in client.get("/api/mcp/servers", headers=u["headers"]).json()}
    assert public["name"] in names and private["name"] not in names
    listed = next(s for s in client.get("/api/mcp/servers", headers=u["headers"]).json() if s["id"] == public["id"])
    assert "command" not in listed and "env_keys" not in listed  # launch details are admin-only
    assert client.get(f"/api/mcp/servers/{private['id']}", headers=u["headers"]).status_code == 404
    assert client.patch(f"/api/mcp/tools/{tool_id(public, 'add')}", json={"enabled": False},
                        headers=u["headers"]).status_code == 403

    r = client.post(f"/api/mcp/servers/{public['id']}/tools/add/call", json={"arguments": {"a": 4, "b": 4}},
                    headers=u["headers"])
    assert r.status_code == 200 and r.json()["text"] == "8"
    own = client.get("/api/mcp/logs", headers=u["headers"]).json()
    assert own and all(e["user_id"] == u["user"]["id"] for e in own)


def test_secrets_are_encrypted_delivered_and_kept_on_update(client, db):
    a = admin(client, db)
    server = refreshed(client, a["headers"], env={"API_TOKEN": "s3cret-value"})
    row = db.get(McpServer, server["id"])
    assert row.env_enc and "s3cret-value" not in row.env_enc
    assert server["env_keys"] == ["API_TOKEN"] and "s3cret-value" not in str(server)

    def read_token():
        r = client.post(f"/api/mcp/servers/{server['id']}/tools/read_env/call",
                        json={"arguments": {"name": "API_TOKEN"}}, headers=a["headers"])
        assert r.status_code == 200, r.text
        return r.json()["text"]

    assert read_token() == "s3cret-value"
    r = client.patch(f"/api/mcp/servers/{server['id']}", json={"env": {"API_TOKEN": "", "OTHER": "x"}},
                     headers=a["headers"])
    assert r.status_code == 200 and r.json()["env_keys"] == ["API_TOKEN", "OTHER"]
    assert read_token() == "s3cret-value"  # empty value = keep the stored secret
    r = client.patch(f"/api/mcp/servers/{server['id']}", json={"env": {}}, headers=a["headers"])
    assert r.json()["env_keys"] == [] and read_token() == "<unset>"


def test_launcher_allow_list_and_url_validation(client, db):
    a = admin(client, db)
    for command in ("bash", "cmd.exe", "powershell", "/bin/sh"):
        r = client.post("/api/mcp/servers", json={"name": f"bad-{uuid.uuid4().hex[:6]}", "transport": "stdio",
                                                  "command": command}, headers=a["headers"])
        assert r.status_code == 422 and "not allowed" in r.json()["detail"], command
    r = client.post("/api/mcp/servers", json={"name": "bad-url", "transport": "http", "url": "ftp://x/mcp"},
                    headers=a["headers"])
    assert r.status_code == 422
    dup = stdio_server(client, a["headers"])
    r = client.post("/api/mcp/servers", json={"name": dup["name"], "transport": "http", "url": "https://x.example/m"},
                    headers=a["headers"])
    assert r.status_code == 409


def test_timeout_unreachable_and_rate_limit(client, db):
    a = admin(client, db)
    # Discover tools with the normal timeout: starting the test server process alone can take over 3 s on a busy
    # machine, which made this test fail at random during setup. Then lower it for the call that must time out.
    server = refreshed(client, a["headers"])
    r = client.patch(f"/api/mcp/servers/{server['id']}", json={"timeout_seconds": 3}, headers=a["headers"])
    assert r.status_code == 200, r.text
    r = client.post(f"/api/mcp/servers/{server['id']}/tools/slow/call", json={"arguments": {"seconds": 10}},
                    headers=a["headers"])
    assert r.status_code == 504 and "Timed out" in r.json()["detail"]
    assert db.query(McpCallLog).filter(McpCallLog.server_id == server["id"], McpCallLog.status == "timeout").count()

    broken = stdio_server(client, a["headers"], args=[str(Path(SERVER_SCRIPT).with_name("does_not_exist.py"))],
                          max_retries=1, timeout_seconds=10)
    r = client.post(f"/api/mcp/servers/{broken['id']}/refresh", json={}, headers=a["headers"])
    assert r.status_code == 502
    r = client.post(f"/api/mcp/servers/{broken['id']}/ping", json={}, headers=a["headers"])
    assert r.json()["status"] == "offline"

    limited = refreshed(client, a["headers"], rate_limit_per_minute=1)
    url = f"/api/mcp/servers/{limited['id']}/tools/add/call"
    assert client.post(url, json={"arguments": {"a": 1, "b": 2}}, headers=a["headers"]).status_code == 200
    r = client.post(url, json={"arguments": {"a": 1, "b": 2}}, headers=a["headers"])
    assert r.status_code == 429


def test_resources_prompts_and_disable_server(client, db):
    a = admin(client, db)
    server = refreshed(client, a["headers"])
    r = client.post(f"/api/mcp/servers/{server['id']}/resources/read", json={"uri": "config://greeting"},
                    headers=a["headers"])
    assert r.status_code == 200 and r.json()["contents"][0]["text"] == "hello from the resource"
    r = client.post(f"/api/mcp/servers/{server['id']}/prompts/get",
                    json={"name": "review", "arguments": {"topic": "the plan"}}, headers=a["headers"])
    assert r.status_code == 200 and "Please review the plan" in r.json()["messages"][0]["content"]["text"]

    client.patch(f"/api/mcp/servers/{server['id']}", json={"enabled": False}, headers=a["headers"])
    r = client.post(f"/api/mcp/servers/{server['id']}/tools/add/call", json={"arguments": {"a": 1, "b": 1}},
                    headers=a["headers"])
    assert r.status_code == 409
    assert client.delete(f"/api/mcp/servers/{server['id']}", headers=a["headers"]).status_code == 204
    assert db.get(McpServer, server["id"]) is None


def test_agent_tools_respect_per_tool_approval(client, db):
    a = admin(client, db)
    server = refreshed(client, a["headers"])
    args = {"server": server["name"], "tool": "add", "arguments": {"a": 20, "b": 22}}
    mcp_call = REGISTRY["mcp_call"]
    assert needs_approval(mcp_call, args) is True  # default: every MCP tool needs a human decision
    assert needs_approval(mcp_call, {"server": "unknown", "tool": "x"}) is True
    client.patch(f"/api/mcp/tools/{tool_id(server, 'add')}", json={"requires_approval": False}, headers=a["headers"])
    assert needs_approval(mcp_call, args) is False

    ctx = ToolContext(db=db, user_id=a["user"]["id"], agent="automation")
    assert asyncio.run(invoke(mcp_call, args, ctx)) == "42"
    listing = asyncio.run(invoke(REGISTRY["mcp_list_tools"], {"server": server["name"]}, ctx))
    assert "tool=add" in listing and "tool=slow [needs approval]" in listing
    entry = db.query(McpCallLog).filter(McpCallLog.server_id == server["id"], McpCallLog.target == "add").first()
    assert entry.actor == "automation"


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.fixture()
def http_server():
    port = _free_port()
    proc = subprocess.Popen([sys.executable, SERVER_SCRIPT, "http", str(port)], stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL)
    deadline = time.time() + 20
    while time.time() < deadline:
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.5):
                break
        except OSError:
            time.sleep(0.2)
    yield f"http://127.0.0.1:{port}/mcp"
    proc.terminate()
    proc.wait(timeout=10)


def test_streamable_http_transport_with_headers(client, db, http_server):
    a = admin(client, db)
    r = client.post("/api/mcp/servers", json={"name": f"http-{uuid.uuid4().hex[:8]}", "transport": "http",
                                              "url": http_server, "headers": {"X-Api-Key": "k-123"}},
                    headers=a["headers"])
    assert r.status_code == 201, r.text
    server = r.json()
    assert server["header_keys"] == ["X-Api-Key"]
    r = client.post(f"/api/mcp/servers/{server['id']}/refresh", json={}, headers=a["headers"])
    assert r.status_code == 200, r.text
    assert r.json()["summary"]["tools"] == 4
    r = client.post(f"/api/mcp/servers/{server['id']}/tools/add/call", json={"arguments": {"a": 7, "b": 8}},
                    headers=a["headers"])
    assert r.status_code == 200 and r.json()["text"] == "15"
    ping = client.post(f"/api/mcp/servers/{server['id']}/ping", json={}, headers=a["headers"]).json()
    assert ping["status"] == "online" and ping["latency_ms"] >= 0
