"""SkyDive PC tools: what may run at once, what waits for a Yes, what is refused, and who may use them."""
import subprocess
import sys

import psutil
import pytest

from app import skydive_tools as tools
from app.config import settings
from app.jarvis import computer
from app.models import AuditEvent, User
from app.services import control
from conftest import make_user


@pytest.mark.parametrize("cmd", [
    "Get-Date", "ipconfig", "Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 8 Name,Id,CPU",
    "Get-Service | Where-Object {$_.Status -eq 'Running'} | Select-Object -First 12 Name,Status",
    "systeminfo | Select-String 'OS Name|OS Version'",
])
def test_reading_runs_at_once(cmd):
    assert tools.classify(cmd)["level"] == "safe"


@pytest.mark.parametrize("cmd", [
    "Get-Date; Restart-Service Spooler", "Get-Date\nRestart-Service Spooler", "Get-Date & calc", "echo $(calc)",
    "Get-Date | Invoke-Expression", "echo hi > notes.txt", "Get-Process | Where-Object {calc}", "dirty.exe",
    "Get-Content \\\\server\\share\\a.txt", "ipconfig /release", "echo 'a | calc", "echo 'a' | calc 'b'",
    "whoami --% ' | calc '", "New-Item demo", "hostname other", "Get-Date |",
])
def test_everything_else_waits(cmd):
    assert tools.classify(cmd)["level"] == "confirm"


@pytest.mark.parametrize("cmd", [
    "format c:", "shutdown /s", "Restart-Computer", "Get-Date; Stop-Computer", "reg delete HKLM\\x",
    "Remove-Item -Recurse C:\\Windows", "rm -r C:\\", "del /s /q C:\\", "Clear-Disk 0",
])
def test_destructive_is_refused(cmd):
    assert tools.classify(cmd)["level"] == "refused"


@pytest.fixture
def pc(client, db, monkeypatch):
    control._halted.update({"on": False})
    monkeypatch.setattr(settings, "jarvis_allow_computer_control", True)
    monkeypatch.setattr(computer, "LOOPBACK", computer.LOOPBACK | {"testclient"})
    monkeypatch.setattr(tools, "available", lambda: True)
    ran = []
    monkeypatch.setattr(tools, "_execute", lambda c: ran.append(c) or {"status": "ok", "output": "done", "error": ""})
    u = make_user(client)
    db.get(User, u["user"]["id"]).role = "admin"
    db.commit()
    yield {"h": u["headers"], "ran": ran}
    control._halted.update({"on": False})


def test_only_an_admin_on_this_pc(client, pc, monkeypatch):
    member = make_user(client, email="member@example.com")["headers"]
    assert client.get("/api/skydive/pc/programs", headers=member).status_code == 403
    assert client.post("/api/skydive/pc/command", json={"command": "Get-Date"}, headers=member).status_code == 403
    assert client.get("/api/skydive/permissions", headers=pc["h"]).json()["pc_tools"] is True
    monkeypatch.setattr(settings, "jarvis_allow_computer_control", False)
    assert client.post("/api/skydive/pc/command", json={"command": "Get-Date"}, headers=pc["h"]).status_code == 403
    assert client.get("/api/skydive/permissions", headers=pc["h"]).json()["pc_tools"] is False
    assert pc["ran"] == []


def test_command_runs_only_after_its_yes_and_once(client, db, pc):
    def post(path, **json):
        return client.post(f"/api/skydive/pc/command{path}", json=json, headers=pc["h"])

    assert post("", command="Get-Date").json()["output"] == "done" and pc["ran"] == ["Get-Date"]
    assert post("", command="shutdown /s").json()["status"] == "refused"
    waiting = post("", command="New-Item demo").json()
    assert waiting["status"] == "waiting" and pc["ran"] == ["Get-Date"]
    assert post(f"/{waiting['id']}/confirm").json()["status"] == "ok" and pc["ran"][-1] == "New-Item demo"
    assert post(f"/{waiting['id']}/confirm").status_code == 410 and len(pc["ran"]) == 2
    with pytest.raises(computer.ControlError):
        tools.confirm("someone else", tools.submit("me", "New-Item x")["id"])
    assert db.query(AuditEvent).filter_by(event="skydive.command").count() == 4
    control._halted.update({"on": True})
    assert post("", command="Get-Date").status_code == 409


def test_end_a_program(client, pc):
    child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
    try:
        started = psutil.Process(child.pid).create_time()
        url = f"/api/skydive/pc/programs/{child.pid}/end"
        # a child of this process counts as Autopilot's own
        assert client.post(url, json={"started": started}, headers=pc["h"]).status_code == 403
        assert client.post(url, json={"started": started - 9}, headers=pc["h"]).status_code == 404
        tools_own, tools._own_pids = tools._own_pids, lambda: {0, 4}
        try:
            assert client.post(url, json={"started": started}, headers=pc["h"]).json()["pid"] == child.pid
        finally:
            tools._own_pids = tools_own
        assert child.wait(5) is not None
    finally:
        child.kill()


def test_program_list(client, pc):
    out = client.get("/api/skydive/pc/programs", params={"q": str(psutil.Process().pid)}, headers=pc["h"]).json()
    assert [(i["own"], i["can_end"]) for i in out["items"]] == [(True, False)] and out["total"] > 5
