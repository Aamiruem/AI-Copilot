"""Central configuration and path management for Skydive."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path


def _load_dotenv(env_path: Path) -> None:
    """Load simple KEY=VALUE pairs from .env without requiring external packages."""
    if not env_path.exists():
        return
    try:
        for raw_line in env_path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, _, val = line.partition("=")
            key = key.strip()
            val = val.strip().strip('"').strip("'")
            if key and key not in os.environ:
                os.environ[key] = val
    except OSError:
        pass


PROJECT_ROOT = Path(__file__).resolve().parent
_load_dotenv(PROJECT_ROOT / ".env")


@dataclass
class Settings:
    """Runtime settings for Skydive backend."""

    project_root: Path = PROJECT_ROOT
    data_dir: Path = field(
        default_factory=lambda: Path(
            os.getenv("SKYDIVE_DATA_DIR", str(PROJECT_ROOT / "data"))
        )
    )
    host: str = os.getenv("SKYDIVE_HOST", "127.0.0.1")
    port: int = int(os.getenv("SKYDIVE_PORT", "8010"))
    dev_port: int = int(os.getenv("SKYDIVE_DEV_PORT", "5190"))
    ai_mode: str = os.getenv("SKYDIVE_AI_MODE", "hybrid")
    llm_provider: str = os.getenv("SKYDIVE_LLM_PROVIDER", "none")
    gemini_api_key: str = os.getenv("GEMINI_API_KEY", "")
    gemini_model: str = os.getenv("GEMINI_MODEL", "gemini-2.5-flash")
    openai_api_key: str = os.getenv("OPENAI_API_KEY", "")
    openai_model: str = os.getenv("OPENAI_MODEL", "gpt-4o-mini")
    ollama_base_url: str = os.getenv("OLLAMA_BASE_URL", "http://127.0.0.1:11434")
    ollama_model: str = os.getenv("OLLAMA_MODEL", "llama3.2")

    @property
    def db_path(self) -> Path:
        return self.data_dir / "skydive.db"

    @property
    def models_dir(self) -> Path:
        return self.data_dir / "models"

    @property
    def workspace_dir(self) -> Path:
        return self.data_dir / "workspace"

    def ensure_dirs(self) -> None:
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.models_dir.mkdir(parents=True, exist_ok=True)
        self.workspace_dir.mkdir(parents=True, exist_ok=True)


settings = Settings()
settings.ensure_dirs()
