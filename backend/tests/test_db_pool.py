"""The connection pool must cope with a burst of requests: one busy page used to freeze the server for 30 seconds."""
import inspect

from app import db
from app.security.auth import current_user


def test_pool_holds_a_connection_for_every_worker_thread():
    if not db.POOL_OPTIONS:  # in-memory database: one shared connection
        return
    assert db.POOL_OPTIONS["pool_size"] + db.POOL_OPTIONS["max_overflow"] >= 40


def test_sign_in_check_runs_in_a_worker_thread():
    # an async version would query the database on the main loop and stall every other request while it waits
    assert not inspect.iscoroutinefunction(current_user)


def test_sign_in_check_hands_its_connection_back(monkeypatch):
    calls = []

    class FakeSession:
        def commit(self):
            calls.append("commit")

    class Creds:
        credentials = "token"

    monkeypatch.setattr("app.security.auth._require_secret", lambda: None)
    monkeypatch.setattr("app.security.auth.user_from_token", lambda _db, token: f"user:{token}")
    assert current_user(Creds(), FakeSession()) == "user:token"
    assert calls == ["commit"]
