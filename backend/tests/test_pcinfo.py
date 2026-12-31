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
    assert pcinfo.gpu_now() is None and not done.is_set()
    gate.set()
    assert done.wait(5)
    for _ in range(100):
        if pcinfo.gpu_now():
            break
        threading.Event().wait(0.02)
    assert pcinfo.gpu_now() == {"util": 7.0}


def test_programs_are_grouped_and_cpu_is_measured_between_two_readings(monkeypatch):
    first = {(1, 9): ("chrome.exe", 10.0, 100 * 2**20), (2, 9): ("Chrome.exe", 5.0, 50 * 2**20), (0, 0): ("", 1.0, 0)}
    second = {(1, 9): ("chrome.exe", 11.0, 100 * 2**20), (2, 9): ("Chrome.exe", 5.0, 50 * 2**20),
              (3, 9): ("new.exe", 99.0, 2**20), (4, 9): ("Memory Compression", 1.0, 2**30)}
    readings = iter([first, second])
    clock = iter([1000.0, 1000.0, 1002.0])
    monkeypatch.setattr(pcinfo, "_procs_last", {})
    monkeypatch.setattr(pcinfo, "_all_processes", lambda: next(readings))
    monkeypatch.setattr(pcinfo, "_closable_pids", lambda: {2})
    monkeypatch.setattr(pcinfo.psutil, "cpu_count", lambda: 2)
    monkeypatch.setattr(pcinfo.time, "monotonic", lambda: next(clock))
    monkeypatch.setattr(pcinfo.time, "sleep", lambda s: None)
    r = pcinfo.processes()
    chrome = r["by_mem"][0]
    assert (chrome["cpu"], chrome["mem_mb"], chrome["count"], chrome["closable"]) == (25.0, 150, 2, True)  # 1 s of 2 s x 2 cores
    assert {x["name"]: x["cpu"] for x in r["by_cpu"]} == {"chrome.exe": 25.0, "new.exe": 0.0}


def test_real_program_list_agrees_with_psutil():
    import os

    import psutil

    mine = {pid: v for (pid, _), v in pcinfo._all_processes().items()}[os.getpid()]
    me = psutil.Process()
    assert mine[0].lower() == me.name().lower()
    assert abs(mine[2] - me.memory_info().rss) < 50 * 2**20


def test_long_history_is_thinned_but_keeps_the_real_average():
    start = datetime(2026, 12, 1, tzinfo=UTC)
    pts = [{"at": (start + timedelta(minutes=i)).isoformat(), "cpu": float(i % 2 * 100), "mem": 50.0, "disk": 90.0, "gpu": None,
            "rx_kbps": 1.0, "tx_kbps": 1.0, "battery": None, "top_app": "a.exe"} for i in range(1440)]
    out, step = pcinfo._thin(pts, 24)
    assert len(out) <= pcinfo.MAX_POINTS + 1 and step == 288
    assert out[5]["gpu"] is None and out[5]["top_app"] == "a.exe" and 30 < out[5]["cpu"] < 70


def _day(back: int, cpu: float, disk: float, app: str) -> list[dict]:
    noon = datetime.now().astimezone().replace(hour=12, minute=0) - timedelta(days=back)
    return [{"at": (noon + timedelta(minutes=i)).isoformat(), "cpu": cpu, "mem": 50, "disk": disk, "top_app": app}
            for i in range(70)]


def test_week_findings_name_the_busy_days_and_forecast_the_drive():
    f = pcinfo.week_findings(_day(2, 95, 80, "powershell.exe") + _day(1, 96, 84, "powershell.exe") + _day(0, 30, 88, "x.exe"))
    by = {x["id"]: x for x in f}
    assert "powershell.exe was the busiest program in 100%" in by["week"]["text"] and by["week"]["level"] == "low"
    assert "about 3 days" in by["filling"]["text"] and by["filling"]["kind"] == "estimate"
    # cleaned up yesterday: two days are not a trend, and calm days are no news
    assert pcinfo.week_findings(_day(2, 20, 98, "x") + _day(1, 20, 88, "x") + _day(0, 20, 89, "x")) == []


def test_findings_carry_fixes_and_a_score(fake_pc, monkeypatch):
    procs = {**PROCS, "by_mem": [{**PROCS["by_mem"][0], "closable": True}, PROCS["by_mem"][1]]}
    monkeypatch.setattr(pcinfo, "processes", lambda limit=15: procs)
    a = pcinfo.analyze()
    fixes = {f["title"]: f["fixes"] for f in a["findings"]}
    assert [x["name"] for x in fixes["Memory is nearly full"]] == ["chrome.exe"]  # Code.exe may not be closed
    assert {x["kind"] for x in fixes["System drive almost full"]} == {"open", "files"}
    from app.jarvis import computer

    assert all(x["app"] in computer.APPS["win32"] for f in fixes.values() for x in f if x["kind"] == "open")
    assert a["score"] == 100 - sum(pcinfo.COST[f["level"]] for f in a["findings"]) and a["verdict"] == "Needs attention"


def test_auto_watch_reports_a_lasting_problem_once(client, local, db, monkeypatch):
    from app.jarvis import pcwatch
    from app.models import SystemState

    u = make_user(client)
    sent = []
    monkeypatch.setattr("app.services.notifications.notify_admins", lambda db, kind, title, *a: sent.append((kind, title)))
    db.query(PcSample).delete()
    db.query(SystemState).filter(SystemState.key == pcwatch.KEY).delete()
    now = datetime.now(UTC)
    db.add(PcSample(at=now, cpu=99, mem=99, disk=50, top_app="a.exe"))
    db.commit()
    assert pcwatch.check(db) == []  # one busy moment is not an alert
    for m in range(1, 12):
        db.add(PcSample(at=now - timedelta(minutes=m), cpu=99, mem=70, disk=50, top_app="a.exe"))
    db.commit()
    assert [e["rule"] for e in pcwatch.check(db)] == ["cpu"] and "a.exe" in pcwatch.status(db)["events"][0]["text"]
    assert pcwatch.check(db) == [] and sent == [("pc.alert", "Processor is overloaded")]  # still going on: said once
    assert [e["rule"] for e in pcwatch.check(db, {"percent": 15, "plugged": False})] == ["battery"]
    r = client.post("/api/jarvis/pc/watch", headers=u["headers"], json={"rule": "cpu", "on": False}).json()
    assert {x["id"]: x["on"] for x in r["rules"]}["cpu"] is False
    assert client.get("/api/jarvis/pc/watch", headers=u["headers"]).json() == r
    assert client.post("/api/jarvis/pc/watch", headers=u["headers"], json={"rule": "x", "on": True}).status_code == 422
    db.query(PcSample).delete()
    db.commit()


def test_explain_gives_the_model_the_readings(client, monkeypatch):
    from app.jarvis import engines

    seen = {}

    async def fake(messages, policy="", **kw):
        seen.update(user=messages[1]["content"], **kw)
        return engines.Answer(text=seen.get("text", "Chrome."), engine=seen.get("engine", "cloud"), model="m")

    monkeypatch.setattr(engines, "answer", fake)
    h = make_user(client)["headers"]
    body = {"question": "Why is it slow?", "readings": "chrome.exe 6000 MB"}
    assert client.post("/api/jarvis/pc/explain", headers=h, json=body).json()["reply"] == "Chrome."
    assert "chrome.exe 6000 MB" in seen["user"] and seen["hide_secrets"] is True
    seen.update(engine="none", text="")
    assert client.post("/api/jarvis/pc/explain", headers=h, json=body).status_code == 503
    assert client.post("/api/jarvis/pc/explain", json=body).status_code == 401
