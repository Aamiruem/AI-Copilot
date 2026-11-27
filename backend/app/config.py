"""Application settings, loaded from environment variables and backend/.env."""
from functools import cached_property
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BACKEND_DIR / "data"

PLACEHOLDER_KEYS = {"", "change-me", "replace-with-a-long-random-secret"}



def _csv(value: str) -> list[str]:
    return [item.strip() for item in value.split(",") if item.strip()]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=BACKEND_DIR / ".env", extra="ignore")

    app_name: str = "Aamir AI Copilot"
    app_version: str = "1.0.0"
    environment: str = "development"  # development | production

    # --- Security -----------------------------------------------------------
    # Signing key for access tokens. Generate: python -c "import secrets; print(secrets.token_urlsafe(48))"
    jwt_secret: str = ""
    access_token_minutes: int = 15
    refresh_token_days: int = 14
    allow_registration: bool = True  # the first account created becomes admin
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173,http://localhost:8080,http://127.0.0.1:4173,app://copilot"
    rate_limit_per_minute: int = 30
    auth_rate_limit_per_minute: int = 10

    # --- Storage ------------------------------------------------------------
    database_url: str = f"sqlite:///{(DATA_DIR / 'copilot.db').as_posix()}"
    workspace_dir: str = str(DATA_DIR / "workspace")

    # --- Language model -----------------------------------------------------
    # demo      : no model; the orchestration pipeline runs with transparent placeholder output
    # openai    : any OpenAI-compatible endpoint (OpenAI, Ollama, LM Studio, vLLM, Groq, OpenRouter...)
    # anthropic : Anthropic Messages API
    llm_provider: str = "demo"
    llm_base_url: str = "http://localhost:11434/v1"
    llm_api_key: str = ""
    llm_model: str = "llama3.1"
    llm_temperature: float = 0.3
    llm_max_tokens: int = 2048
    llm_timeout_seconds: float = 120

    # --- Agent runtime ------------------------------------------------------
    max_plan_steps: int = 4
    max_tool_iterations: int = 6
    history_messages: int = 12
    # Comma-separated tool names that may run WITHOUT human approval even though
    # they are approval-gated by default (e.g. "run_python" inside a container).
    auto_approve_tools: str = ""
    python_exec_timeout_seconds: int = 20

    # --- Concurrent job execution ------------------------------------------
    job_max_concurrency: int = 3  # jobs running at the same time (per API process)
    job_max_attempts: int = 2
    job_timeout_seconds: int = 900

    # --- Web tools ----------------------------------------------------------
    web_allowed_domains: str = ""  # empty = any public host (private networks are always blocked)
    search_provider: str = "duckduckgo"  # duckduckgo | tavily | none
    tavily_api_key: str = ""

    # --- Email (send_email tool, always approval-gated) ---------------------
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from: str = ""
    smtp_use_tls: bool = True

    @cached_property
    def cors_origin_list(self) -> list[str]:
        return _csv(self.cors_origins)

    @cached_property
    def auto_approve_set(self) -> set[str]:
        return set(_csv(self.auto_approve_tools))

    @cached_property
    def web_allowed_domain_list(self) -> list[str]:
        return [d.lower() for d in _csv(self.web_allowed_domains)]

    @property
    def auth_configured(self) -> bool:
        return self.jwt_secret not in PLACEHOLDER_KEYS and len(self.jwt_secret) >= 32

    @property
    def workspace_path(self) -> Path:
        path = Path(self.workspace_dir).resolve()
        path.mkdir(parents=True, exist_ok=True)
        return path


settings = Settings()
