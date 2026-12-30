"""JARVIS PC Intelligence: access rules, question matching, measured answers, analysis and history.

Collectors that talk to the operating system are replaced with fixed data, so these tests run the same on Windows
and on the Linux CI runner."""

from datetime import UTC, datetime, timedelta

import pytest

from app.config import settings
from app.jarvis import pcinfo
from app.models import PcSample
from conftest import make_user

SPECS = {
    "manufacturer": "Dell Inc.", "model": "Inspiron 3501", "hostname": "desk",
    "os": {"name": "Microsoft Windows 11 Home", "version": "10.0.26300", "build": "26300", "arch": "64-bit", "installed": ""},
    "cpu": {"name": "Intel(R) Core(TM) i3-1005G1", "cores": 2, "threads": 4, "max_mhz": 1190},
    "gpus": [{"name": "Intel(R) UHD Graphics", "vram_gb": 1.0, "shared": True, "driver": "31", "resolution": "1920 × 1080",
              "refresh_hz": 60, "status": "OK"}],
    "ram": {"total_gb": 11.8, "modules": []},
    "drives": [{"name": "NVMe KIOXIA 256GB", "type": "SSD", "bus": "RAID", "size_gb": 238.0, "health": "Healthy"}],
    "board": {}, "bios": {}, "audio": [{"name": "Realtek Audio", "status": "OK"}],
    "cameras": [{"name": "Integrated Webcam", "status": "OK"}], "battery_health": [], "volumes": [], "source": "cim",
}
LIVE = {
    "at": "2026-12-06T07:00:00+00:00", "cpu": {"percent": 22.0, "per_core": [20, 24], "mhz": 1190},
    "mem": {"percent": 88, "used_gb": 10.4, "available_gb": 1.4, "total_gb": 11.8, "swap_percent": 10, "swap_used_gb": 0.5},
    "system_disk": {"mount": "C:\\", "percent": 97, "free_gb": 7.2, "total_gb": 220.3},
    "volumes": [{"mount": "C:\\", "fs": "NTFS", "total_gb": 220.3, "free_gb": 7.2, "percent": 97}],
    "net": {"rx_kbps": 120.0, "tx_kbps": 20.0}, "gpu": {"util": 3.0}, "battery": {"percent": 96, "plugged": True,
                                                                               "minutes_left": None},
    "uptime_h": 30.0, "processes": 300,
}
PROCS = {
    "count": 300, "programs": 90,
    "by_cpu": [{"name": "python.exe", "cpu": 11.5, "mem_mb": 55, "count": 2, "pids": [1], "mem_pct": 0.5}],
    "by_mem": [{"name": "chrome.exe", "cpu": 2.0, "mem_mb": 1956, "count": 24, "pids": [2], "mem_pct": 16.0},
               {"name": "Code.exe", "cpu": 1.0, "mem_mb": 1800, "count": 1, "pids": [3], "mem_pct": 15.0}],
}
STARTUP = {"supported": True, "count": 5, "apps": [
    {"name": n, "where": "Registry (you)", "program": "x.exe", "command": c} for n, c in (
        ("Teams", "ms-teams.exe"), ("Microsoft Edge", "msedge.exe"), ("Microsoft Edge", "msedge.exe"),
        ("Grammarly", "Grammarly.exe"), ("Ollama", "Ollama.lnk"))]}
APPS = {"supported": True, "count": 2, "apps": [
    {"name": "Dell Digital Delivery Services", "version": "5.5", "publisher": "Dell", "installed": "", "size_mb": 1,
     "scope": "all users"},
    {"name": "Git", "version": "2.56.0", "publisher": "The Git Development Community", "installed": "", "size_mb": 300,
     "scope": "all users"}]}


@pytest.fixture()
def fake_pc(monkeypatch):
    monkeypatch.setattr(pcinfo, "specs", lambda refresh=False: SPECS)
    monkeypatch.setattr(pcinfo, "live", lambda: LIVE)
    monkeypatch.setattr(pcinfo, "volumes", lambda: LIVE["volumes"])
    monkeypatch.setattr(pcinfo, "processes", lambda limit=15: PROCS)
    monkeypatch.setattr(pcinfo, "startup_apps", lambda: STARTUP)
    monkeypatch.setattr(pcinfo, "installed_apps", lambda: APPS)
    monkeypatch.setattr(pcinfo, "_gpu_cached", lambda: {"util": 3.0})
    monkeypatch.setattr(pcinfo.shutil, "which", lambda name: None)
    return pcinfo


@pytest.fixture()
def local(monkeypatch):
    """Requests from the test client count as "this same machine"."""
    monkeypatch.setattr(pcinfo, "LOOPBACK", pcinfo.LOOPBACK | {"testclient"})
    for k in pcinfo.HOSTED_ENV:
        monkeypatch.delenv(k, raising=False)


# ---------------------------------------------------------------- access
def test_access_needs_this_machine_and_no_hosted_server(monkeypatch):
    for k in pcinfo.HOSTED_ENV:
        monkeypatch.delenv(k, raising=False)
    assert pcinfo.access("127.0.0.1")["enabled"] is True
    other = pcinfo.access("192.168.1.40")
    assert other["enabled"] is False and "same computer" in other["reason"]
    monkeypatch.setenv("RENDER", "true")
    hosted = pcinfo.access("127.0.0.1")
    assert hosted["enabled"] is False and "hosted server" in hosted["reason"] and pcinfo.local_ok() is False
    monkeypatch.delenv("RENDER")
    monkeypatch.setattr(settings, "jarvis_pc_insight", False)
    assert "switched off" in pcinfo.access("127.0.0.1")["reason"]


def test_api_refuses_other_devices(client):
    u = make_user(client)
    status = client.get("/api/jarvis/pc/status", headers=u["headers"]).json()
    assert status["enabled"] is False and status["reason"]
    for path in ("overview", "specs", "apps", "startup", "errors", "history", "analyze", "windows"):
        assert client.get(f"/api/jarvis/pc/{path}", headers=u["headers"]).status_code == 403, path


def test_api_serves_this_machine(client, local, fake_pc):
    u = make_user(client)
    h = u["headers"]
    assert client.get("/api/jarvis/pc/status", headers=h).json()["enabled"] is True
    ov = client.get("/api/jarvis/pc/overview", headers=h).json()
    assert ov["live"]["mem"]["percent"] == 88 and ov["processes"]["by_mem"][0]["name"] == "chrome.exe"
    assert client.get("/api/jarvis/pc/specs", headers=h).json()["model"] == "Inspiron 3501"
    assert client.get("/api/jarvis/pc/apps", headers=h).json()["count"] == 2


# ---------------------------------------------------------------- matching & answers
@pytest.mark.parametrize(("text", "key"), [
    ("JARVIS, understand my PC", "specs"),
    ("What are my PC specifications?", "specs"),
    ("Which applications are running?", "running"),
    ("How much RAM is available?", "ram"),
    ("Which application is consuming the most resources?", "top"),
    ("How much storage is remaining?", "storage"),
    ("Is my GPU being utilized?", "gpu"),
    ("What is slowing down my computer?", "slow"),
    ("What applications start automatically?", "startup"),
    ("What errors have occurred recently?", "errors"),
    ("check my system performance", "status"),
    ("is git installed", "installed"),
    ("what is my python version", "devtools"),
    ("am I connected to wifi", "network"),
    ("which cameras do I have", "devices"),
    ("open chrome", None),
    ("tell me a joke", None),
])
def test_match(text, key):
    assert pcinfo.match(text) == key


def test_answers_use_measured_data(fake_pc):
    assert "Inspiron 3501" in pcinfo.answer("what are my pc specs")["reply"]
    assert "2 cores / 4 threads" in pcinfo.answer("what are my pc specs")["reply"]
    assert "1.4 GB of 11.8 GB" in pcinfo.answer("how much ram is available")["reply"]
    assert "7.2 GB free" in pcinfo.answer("how much storage is remaining")["reply"]
    top = pcinfo.answer("which app is using the most resources")["reply"]
    assert top.startswith("python.exe uses the most processor") and "chrome.exe the most memory" in top
    start = pcinfo.answer("what apps start automatically")["reply"]
    assert start.startswith("4 programs start automatically") and start.count("Microsoft Edge") == 1
    specs = pcinfo.answer("understand my pc")
    assert specs["intent"] == "pc_specs" and specs["actions"] == [{"type": "navigate", "view": "jarvis", "tab": "pc"}]


def test_installed_matches_whole_words(fake_pc):
    assert pcinfo.answer("is git installed")["reply"] == "Yes: Git 2.56.0."  # not "Dell Digital Delivery"
    assert "don't see photoshop" in pcinfo.answer("is photoshop installed")["reply"]


def test_ask_answers_pc_questions_only_on_this_machine(client, fake_pc, monkeypatch):
    u = make_user(client)

    def ask(text, **extra):
        return client.post("/api/jarvis/ask", headers=u["headers"], json={"text": text, **extra}).json()

    for k in pcinfo.HOSTED_ENV:
        monkeypatch.delenv(k, raising=False)
    # another device on the user's own network: details stay private, the plain status answer stays as it was
    r = ask("what are my pc specifications")
    assert r["intent"] == "pc_unavailable" and "same computer" in r["reply"]
    assert ask("system status")["intent"] == "system"
    # a hosted server is not the user's PC: say so, even for status
    monkeypatch.setenv("RENDER", "true")
    assert ask("system status")["intent"] == "pc_unavailable" and "hosted server" in ask("system status")["reply"]
    monkeypatch.delenv("RENDER")
    # ALTRON troubleshoots with the model, never with a canned PC answer
    assert not ask("my laptop wifi keeps dropping", mode="advisor")["intent"].startswith("pc_")
    monkeypatch.setattr(pcinfo, "LOOPBACK", pcinfo.LOOPBACK | {"testclient"})
    r = ask("what are my pc specifications")
    assert r["intent"] == "pc_specs" and "Inspiron 3501" in r["reply"] and r["trace"]["engine"] == "builtin"
    assert ask("tell me a joke")["intent"] == "joke"  # other instant skills are untouched


# ---------------------------------------------------------------- analysis & helpers
def test_analyze_ranks_measured_problems_first(fake_pc):
    start = datetime(2026, 12, 6, 6, 0, tzinfo=UTC)
    hour = [{"at": (start + timedelta(minutes=2 * i)).isoformat(), "cpu": 70, "mem": 85} for i in range(31)]
    few = hour[:3]  # six minutes of samples are not "all hour"
    assert "Busy all hour" not in [f["title"] for f in pcinfo.analyze(few)["findings"]]
    a = pcinfo.analyze(hour)
    titles = [f["title"] for f in a["findings"]]
    assert titles[0] in ("Memory is nearly full", "System drive almost full")
    assert {"Memory is nearly full", "System drive almost full", "Many startup apps", "Busy all hour",
            "High memory all hour"} <= set(titles)
    kinds = {f["title"]: f["kind"] for f in a["findings"]}
    assert kinds["System drive almost full"] == "fact" and kinds["Many startup apps"] == "suggestion"


def test_startup_names_and_drive_types():
    assert pcinfo._startup_name("MicrosoftEdgeAutoLaunch_D778F8F0650F4685563DB00085E12143") == "Microsoft Edge"
    assert pcinfo._startup_name("GoogleChromeAutoLaunch_C6E42A7DBB8D98817587AE7BADD35C38") == "Google Chrome"
    assert pcinfo._startup_name("RtkAudUService") == "RtkAudUService"
    nvme_behind_rst = pcinfo._drive({"FriendlyName": "NVMe KBG40ZNS256G", "MediaType": 0, "BusType": 8,
                                     "Size": 256 * 2**30, "HealthStatus": 0})
    assert nvme_behind_rst["type"] == "SSD" and nvme_behind_rst["health"] == "Healthy"
    assert pcinfo._drive({"FriendlyName": "WDC WD10", "MediaType": 3, "BusType": 11})["type"] == "HDD"


def test_history_records_summarises_and_prunes(db, monkeypatch):
    monkeypatch.setattr(pcinfo, "sample", lambda: {"cpu": 40.0, "mem": 80.0, "disk": 97.0, "rx_kbps": 10.0,
                                                   "tx_kbps": 1.0, "gpu": None, "battery": 90.0, "top_app": "chrome.exe"})
    db.query(PcSample).delete()
    db.add(PcSample(at=datetime.now(UTC) - timedelta(days=8), cpu=1, mem=1))  # older than the 7-day window
    db.commit()
    pcinfo.record_sample(db)
    pcinfo.record_sample(db)
    h = pcinfo.history(db, 24)
    assert h["count"] == 2 and db.query(PcSample).count() == 2
    assert h["summary"]["cpu"] == {"avg": 40.0, "max": 40.0} and h["summary"]["gpu"] is None
    assert h["busiest_apps"] == [{"name": "chrome.exe", "samples": 2}]


def test_battery_time_is_left_out_when_windows_does_not_know_it(monkeypatch):
    from types import SimpleNamespace

    read = lambda secs: monkeypatch.setattr(pcinfo.psutil, "sensors_battery", lambda: SimpleNamespace(  # noqa: E731
        percent=66, power_plugged=False, secsleft=secs), raising=False)
    read(71582788 * 60)
    assert pcinfo._battery()["minutes_left"] is None
    read(5400)
    assert pcinfo._battery()["minutes_left"] == 90


def test_live_status_does_not_wait_for_the_gpu(monkeypatch):
    import threading

    gate, done = threading.Event(), threading.Event()

    def slow():
        gate.wait(5)
        done.set()
        return {"util": 7.0}

    monkeypatch.setattr(pcinfo, "_gpu_last", {})
    monkeypatch.setattr(pcinfo, "gpu_load", slow)
    assert pcinfo._gpu_now() is None and not done.is_set()
    gate.set()
    assert done.wait(5)
    for _ in range(100):
        if pcinfo._gpu_now():
            break
        threading.Event().wait(0.02)
    assert pcinfo._gpu_now() == {"util": 7.0}
