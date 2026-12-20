"""run.py: an Autopilot that is already running is reported (and opened) in about a second, never started twice."""
import pytest

import run


def _quiet(monkeypatch):
    opened = []
    monkeypatch.setattr(run.webbrowser, "open", lambda url: opened.append(url))
    return opened


def test_already_running_under_the_always_on_service_opens_the_app(monkeypatch, capsys):
    opened = _quiet(monkeypatch)
    monkeypatch.setattr(run, "host_status", lambda: {"host": "autopilot"})
    monkeypatch.setattr(run.sys.stdout, "isatty", lambda: True, raising=False)
    monkeypatch.setattr(run.sys, "argv", ["run.py"])
    with pytest.raises(SystemExit) as done:
        run.already_running("127.0.0.1", 8000, {"service": "Autopilot"})
    out = capsys.readouterr().out
    assert done.value.code == 0
    assert "already running and ready" in out and run.HOST_APP in out and run.ONLINE_APP in out
    assert "--restart" in out and opened == [run.HOST_APP]


def test_already_running_in_another_window_points_to_its_docs_and_respects_no_browser(monkeypatch, capsys):
    opened = _quiet(monkeypatch)
    monkeypatch.setattr(run, "host_status", lambda: None)
    monkeypatch.setattr(run.sys, "argv", ["run.py", "--no-browser"])
    with pytest.raises(SystemExit):
        run.already_running("127.0.0.1", 8001, {"service": "Autopilot"})
    out = capsys.readouterr().out
    assert "another window" in out and "http://127.0.0.1:8001/docs" in out and opened == []


def test_main_answers_before_the_slow_setup_when_a_server_already_answers(monkeypatch):
    calls = []
    monkeypatch.setattr(run.sys, "argv", ["run.py", "--no-browser"])
    monkeypatch.setattr(run, "port_in_use", lambda host, port: True)
    monkeypatch.setattr(run, "existing_server", lambda host, port: {"service": "Autopilot"})
    monkeypatch.setattr(run, "host_status", lambda: None)
    monkeypatch.setattr(run, "ensure_venv", lambda: calls.append("venv"))
    monkeypatch.setattr(run, "ensure_dependencies", lambda: calls.append("deps"))
    with pytest.raises(SystemExit) as done:
        run.main()
    assert done.value.code == 0 and calls == []  # no venv or dependency check: the answer comes at once


def test_host_status_only_trusts_the_autopilot_service(monkeypatch):
    class Res:
        def __init__(self, body):
            self.body = body

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def read(self):
            return self.body

    monkeypatch.setattr(run.urllib.request, "urlopen", lambda url, timeout: Res(b'{"host": "autopilot", "ok": true}'))
    assert run.host_status()["ok"] is True
    monkeypatch.setattr(run.urllib.request, "urlopen", lambda url, timeout: Res(b'{"host": "something-else"}'))
    assert run.host_status() is None

    def refuse(url, timeout):
        raise OSError("refused")

    monkeypatch.setattr(run.urllib.request, "urlopen", refuse)
    assert run.host_status() is None
