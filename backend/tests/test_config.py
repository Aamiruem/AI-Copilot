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


def test_a_google_key_alone_selects_gemini(monkeypatch):
    for k in ("LLM_PROVIDER", "LLM_BASE_URL", "LLM_MODEL", "LLM_MODEL_CHOICES", "LLM_FALLBACK_PROVIDER",
              "LLM_FALLBACK_MODEL", "LLM_API_KEY"):
        monkeypatch.delenv(k, raising=False)
    s = Settings(llm_api_key="AIza-test-only", _env_file=None)  # what a host with only the secret looks like
    assert s.llm_provider == "openai" and s.llm_model == "gemini-2.5-flash"
    assert s.llm_base_url == "https://generativelanguage.googleapis.com/v1beta/openai/"
    assert (s.llm_fallback_provider, s.llm_fallback_model) == ("openai", "gemini-flash-lite-latest")
    # an explicit choice always wins, including "demo" (the test suite relies on that)
    assert Settings(llm_provider="demo", llm_api_key="AIza-test-only", _env_file=None).llm_provider == "demo"
    assert Settings(llm_api_key="AIza-x", llm_model="gemini-2.0-flash", _env_file=None).llm_model == "gemini-2.0-flash"
    # no key, or a key that isn't Google's: nothing is guessed
    assert Settings(_env_file=None).llm_provider == "demo"
    assert Settings(llm_api_key="sk-other", _env_file=None).llm_provider == "demo"


def test_setup_message_names_the_one_missing_setting(monkeypatch):
    from app.llm import providers

    monkeypatch.delenv("LLM_PROVIDER", raising=False)
    monkeypatch.setattr(providers, "settings", Settings(_env_file=None))
    assert providers.setup_problem().startswith("This server has no AI key. Add LLM_API_KEY")
    monkeypatch.setattr(providers, "settings", Settings(llm_provider="demo", _env_file=None))
    assert "LLM_PROVIDER is set to 'demo'" in providers.setup_problem()
