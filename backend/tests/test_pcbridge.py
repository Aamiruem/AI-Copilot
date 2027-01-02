"""The PC bridge: loopback-only, host- and origin-checked, read-only PC Intelligence for the hosted web app."""
from fastapi.testclient import TestClient

from app import pcbridge
from app.jarvis import pcinfo

APP = "https://ai-copilot-7jkj.vercel.app"


def client(monkeypatch, loopback=True):
    if loopback:  # TestClient reports its peer as "testclient"
        monkeypatch.setattr(pcinfo, "LOOPBACK", pcinfo.LOOPBACK | {"testclient"})
    return TestClient(pcbridge.app, base_url="http://127.0.0.1:8765")


def test_answers_the_app_with_cors_and_private_network_opt_in(monkeypatch):
    with client(monkeypatch) as c:
        pre = c.options("/bridge/pc/status", headers={"Origin": APP, "Access-Control-Request-Method": "GET",
                                                      "Access-Control-Request-Private-Network": "true"})
        assert pre.status_code == 200
        assert pre.headers["access-control-allow-origin"] == APP
        assert pre.headers["access-control-allow-private-network"] == "true"
        r = c.get("/bridge/pc/status", headers={"Origin": APP})
        assert r.status_code == 200 and r.headers["access-control-allow-origin"] == APP
        st = r.json()
        assert st["bridge"] is True and st["enabled"] is True and st["hosted"] is False
        live = c.get("/bridge/pc/overview", headers={"Origin": APP}).json()
        assert 0 <= live["live"]["cpu"]["percent"] <= 100 and "processes" in live
        assert c.get("/bridge/pc/history?hours=1", headers={"Origin": APP}).json()["hours"] == 1


def test_refuses_other_sites_hosts_and_machines(monkeypatch):
    with client(monkeypatch) as c:
        assert c.get("/bridge/pc/status", headers={"Origin": "https://evil.example"}).status_code == 403
        # DNS rebinding: a page on evil.example resolved to 127.0.0.1 still sends its own Host header
        assert c.get("/bridge/pc/status", headers={"Host": "evil.example:8765"}).status_code == 403
        assert c.post("/bridge/pc/status", headers={"Origin": APP}).status_code == 405  # read-only
    monkeypatch.undo()
    with TestClient(pcbridge.app, base_url="http://127.0.0.1:8765") as c:  # not loopback
        assert c.get("/bridge/health").status_code == 403


def test_extra_origins_from_the_environment(monkeypatch):
    monkeypatch.setenv("PC_BRIDGE_ORIGINS", "https://my-copy.example/, ")
    assert "https://my-copy.example" in pcbridge.allowed_origins()


def test_backend_and_bridge_do_not_double_sample(monkeypatch):
    from app.db import SessionLocal, init_db
    from app.models import PcSample

    init_db()
    monkeypatch.setattr(pcinfo, "sample", lambda: {"cpu": 1.0, "mem": 2.0, "disk": 3.0, "rx_kbps": 0.0,
                                                   "tx_kbps": 0.0, "gpu": None, "battery": None, "top_app": "x"})
    monkeypatch.setattr(pcinfo.settings, "jarvis_pc_sample_seconds", 60)
    with SessionLocal() as db:
        db.query(PcSample).delete()  # a reading another test took moments ago would count as the first one
        db.commit()
        before = 0
        pcinfo.record_sample(db)
        pcinfo.record_sample(db)  # the second process, a moment later
        assert db.query(PcSample).count() == before + 1


def test_answers_pc_questions_from_this_pc(monkeypatch):
    with client(monkeypatch) as c:
        r = c.get("/bridge/pc/answer", params={"q": "how much RAM is available?"}, headers={"Origin": APP}).json()
        assert r["reply"] and "GB" in r["reply"]
        assert c.get("/bridge/pc/answer", params={"q": "write me a poem"}, headers={"Origin": APP}).json() == {
            "reply": None}


# ------------------------------------------------------------------ desktop agents through the bridge
class _FakeClient:
    """Stands in for the Autopilot server's /api/auth/me."""
    calls = []
    permissions = ["desktop.agents"]

    def __init__(self, *a, **kw):
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def get(self, url, headers=None):
        import httpx

        _FakeClient.calls.append((url, headers))
        if headers.get("Authorization") != "Bearer good-token-0123456789":
            return httpx.Response(401, json={"detail": "expired"})
        return httpx.Response(200, json={"email": "me@example.com", "permissions": _FakeClient.permissions})


def test_desktop_agents_need_computer_control_and_a_checked_sign_in(monkeypatch):
    from app import desktop_agents as agents
    from app.config import settings
    from app.jarvis import computer

    monkeypatch.setattr(pcbridge.httpx, "AsyncClient", _FakeClient)
    monkeypatch.setattr(pcbridge, "_sessions", {})
    monkeypatch.setattr(computer, "LOOPBACK", computer.LOOPBACK | {"testclient"})
    monkeypatch.setattr(agents, "jiwa_open", lambda: {"ok": True, "message": "Jiwa is opening."})
    monkeypatch.setattr(agents, "jiwa_status", lambda: {"installed": True, "running": False})
    monkeypatch.setattr(agents, "freefall_status", lambda: {"installed": True, "running": False})
    good = {"Origin": APP, "Authorization": "Bearer good-token-0123456789",
            "X-Autopilot-Api": "https://autopilot-api-one.vercel.app"}
    with client(monkeypatch) as c:
        monkeypatch.setattr(settings, "jarvis_allow_computer_control", False)
        r = c.post("/bridge/desk/jiwa/open", headers=good)
        assert r.status_code == 403 and "JARVIS_ALLOW_COMPUTER_CONTROL" in r.json()["detail"]
        monkeypatch.setattr(settings, "jarvis_allow_computer_control", True)
        assert c.post("/bridge/desk/jiwa/open", headers={"Origin": APP}).status_code == 401
        assert c.post("/bridge/desk/jiwa/open", headers={**good, "X-Autopilot-Api": "https://evil.example"}
                      ).status_code == 403
        assert c.post("/bridge/desk/jiwa/open", headers={**good, "Authorization": "Bearer stale-token-0123456789"}
                      ).status_code == 401
        pre = c.options("/bridge/desk/jiwa/open", headers={"Origin": APP, "Access-Control-Request-Method": "POST",
                                                            "Access-Control-Request-Headers": "authorization"})
        assert pre.status_code == 200 and "POST" in pre.headers["access-control-allow-methods"]
        r = c.post("/bridge/desk/jiwa/open", headers=good)
        assert r.status_code == 200 and r.json()["message"] == "Jiwa is opening."
        st = c.get("/bridge/desk/status", headers=good).json()
        assert st["access"]["enabled"] is True and st["access"]["bridge"] is True and st["jiwa"]["installed"]
        assert c.post("/bridge/desk/jiwa/format-disk", headers=good).status_code == 404
        # the online SkyDive page: instant desktop work through the bridge, anything else back to the AI
        plans = {"wifi settings kholo": ["Open wifi settings"]}
        monkeypatch.setattr(agents, "_jiwa_talk", lambda op, text="": {"ok": True, "instant": text in plans,
                                                                       "steps": plans.get(text, [])})
        monkeypatch.setattr(agents, "jiwa_command", lambda text, wait=1.5: {
            "ok": True, "task": {"state": "done", "text": "Done · 1 step · 90 ms", "ms": 90}})
        r = c.post("/bridge/desk/jiwa/instant", headers=good, json={"text": "wifi settings kholo"}).json()
        assert r["instant"] and r["status"] == "ok" and r["reply"].startswith("Done on your PC in 90 ms.")
        assert c.post("/bridge/desk/jiwa/instant", headers=good, json={"text": "explain recursion"}).json() == {
            "instant": False}
        n = len(_FakeClient.calls)
        c.post("/bridge/desk/jiwa/open", headers=good)
        assert len(_FakeClient.calls) == n  # the checked sign-in is reused for two minutes
        assert c.post("/bridge/desk/jiwa/open", headers={**good, "Origin": "https://evil.example"}).status_code == 403
        monkeypatch.setattr(pcbridge, "_sessions", {})
        monkeypatch.setattr(_FakeClient, "permissions", ["users.view"])
        r = c.post("/bridge/desk/jiwa/open", headers=good)
        assert r.status_code == 403 and "role" in r.json()["detail"]


def test_computer_control_for_the_online_site_needs_a_checked_sign_in(monkeypatch):
    from app.config import settings
    from app.jarvis import computer

    monkeypatch.setattr(pcbridge.httpx, "AsyncClient", _FakeClient)
    monkeypatch.setattr(pcbridge, "_sessions", {})
    monkeypatch.setattr(_FakeClient, "permissions", ["desktop.agents"])
    monkeypatch.setattr(computer, "LOOPBACK", computer.LOOPBACK | {"testclient"})
    monkeypatch.setattr(settings, "jarvis_allow_computer_control", True)
    opened = []
    monkeypatch.setattr(computer, "launch", lambda app_id: opened.append(app_id) or app_id)
    monkeypatch.setattr(computer, "list_folder", lambda key: {"folder": key, "total": 0, "items": []})
    monkeypatch.setattr(computer, "diagnose", lambda: {"top_cpu": [], "disks": []})
    good = {"Origin": APP, "Authorization": "Bearer good-token-0123456789",
            "X-Autopilot-Api": "https://autopilot-api-one.vercel.app"}
    with client(monkeypatch) as c:
        assert c.post("/bridge/desk/computer/launch", headers={"Origin": APP}, json={"app": "notepad"}
                      ).status_code == 401
        assert c.post("/bridge/desk/computer/launch", headers={**good, "Origin": "https://evil.example"},
                      json={"app": "notepad"}).status_code == 403
        st = c.get("/bridge/desk/computer/status", headers=good).json()
        assert st["enabled"] is True and st["bridge"] is True and "notepad" in st["apps"]
        assert c.post("/bridge/desk/computer/launch", headers=good, json={"app": "notepad"}).json()["ok"]
        assert opened == ["notepad"]
        assert c.post("/bridge/desk/computer/launch", headers=good, json={"app": "rm -rf"}).status_code == 422
        assert c.get("/bridge/desk/computer/files?folder=downloads", headers=good).json()["folder"] == "downloads"
        assert c.get("/bridge/desk/computer/files?folder=windows", headers=good).status_code == 422
        assert c.get("/bridge/desk/computer/diagnose", headers=good).status_code == 200
        monkeypatch.setattr(computer, "close_program", lambda name: {"name": name, "closed": True, "text": "ok"})
        assert c.post("/bridge/desk/computer/close", headers={"Origin": APP}, json={"name": "chrome.exe"}
                      ).status_code == 401
        assert c.post("/bridge/desk/computer/close", headers=good, json={"name": "chrome.exe"}).json()["closed"]
        assert c.post("/bridge/desk/computer/close", headers=good, json={"name": "a; del"}).status_code == 422
        assert c.post("/bridge/desk/computer/watch", headers={"Origin": APP}, json={"rule": "cpu", "on": False}
                      ).status_code == 401
        rules = c.post("/bridge/desk/computer/watch", headers=good, json={"rule": "cpu", "on": False}).json()["rules"]
        assert {x["id"]: x["on"] for x in rules}["cpu"] is False
        assert c.post("/bridge/desk/computer/watch", headers=good, json={"rule": "cpu", "on": True}).status_code == 200
        monkeypatch.setattr(settings, "jarvis_allow_computer_control", False)
        r = c.post("/bridge/desk/computer/launch", headers=good, json={"app": "notepad"})
        assert r.status_code == 403 and "JARVIS_ALLOW_COMPUTER_CONTROL" in r.json()["detail"]
