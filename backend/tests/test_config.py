"""Settings: relative storage paths are anchored to backend/, not to the process working directory."""
import os

from app.config import BACKEND_DIR, Settings


def test_relative_workspace_is_anchored_to_backend(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)  # start "from some other folder"
    s = Settings(workspace_dir="./data/workspace", _env_file=None)
    assert s.workspace_dir == str((BACKEND_DIR / "data" / "workspace").resolve())


def test_relative_sqlite_file_is_anchored_to_backend(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    s = Settings(database_url="sqlite:///./data/copilot.db", _env_file=None)
    assert s.database_url == "sqlite:///" + (BACKEND_DIR / "data" / "copilot.db").resolve().as_posix()


def test_absolute_and_non_file_urls_are_untouched(tmp_path):
    absolute = Settings(workspace_dir=str(tmp_path), _env_file=None)
    assert absolute.workspace_dir == str(tmp_path.resolve())
    assert Settings(database_url="sqlite:///:memory:", _env_file=None).database_url == "sqlite:///:memory:"
    pg = "postgresql://user:pw@db:5432/copilot"
    assert Settings(database_url=pg, _env_file=None).database_url == pg


def test_workspace_path_creates_the_sandbox(tmp_path):
    target = tmp_path / "nested" / "workspace"
    s = Settings(workspace_dir=str(target), _env_file=None)
    assert s.workspace_path == target.resolve()
    assert os.path.isdir(target)
