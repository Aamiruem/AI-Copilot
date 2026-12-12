"""Central application settings, loaded from environment variables / .env."""
from functools import lru_cache

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_name: str = "Nova AI"
    environment: str = "development"
    debug: bool = False
    api_prefix: str = "/api"
    cors_origins: list[str] = ["http://localhost:3000"]

    # Security
    secret_key: str = Field("change-me-in-production-please-32+chars", min_length=16)
    access_token_minutes: int = 30
    refresh_token_days: int = 14
    rate_limit_per_minute: int = 60

    # Email (if smtp_host is empty, links are written to the log — dev mode)
    frontend_url: str = "http://localhost:3000"
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    mail_from: str = "Nova AI <no-reply@example.com>"

    # Storage
    database_url: str = "postgresql+asyncpg://nova:nova@localhost:5432/nova"
    redis_url: str | None = "redis://localhost:6379/0"
    upload_dir: str = "./uploads"
    max_upload_mb: int = 25

    # LLM (any OpenAI-compatible endpoint: OpenAI, Ollama, vLLM, Together, Groq, LM Studio...)
    llm_base_url: str = "https://api.openai.com/v1"
    llm_api_key: str = ""
    llm_model: str = "gpt-4o-mini"
    llm_fallback_models: list[str] = []
    llm_temperature: float = 0.3
    llm_max_tokens: int = 1500
    system_prompt: str = (
        "You are Nova, a precise, friendly AI assistant. Use Markdown. "
        "When context from documents is provided, answer only from it and cite sources as [1], [2]. "
        "If the answer is not in the context, say it is not in the knowledge base."
    )

    # Embeddings: "local" (sentence-transformers) or "openai" (OpenAI-compatible /embeddings)
    embedding_provider: str = "local"
    embedding_model: str = "sentence-transformers/all-MiniLM-L6-v2"
    embedding_base_url: str | None = None
    embedding_api_key: str | None = None

    # Optional cross-encoder reranker (empty = disabled, uses hybrid scores)
    reranker_model: str = ""

    # Vector store: "qdrant" or "memory"
    vector_store: str = "qdrant"
    qdrant_url: str = "http://localhost:6333"
    qdrant_api_key: str | None = None
    qdrant_collection: str = "nova_chunks"

    # RAG tuning
    chunk_size: int = 900
    chunk_overlap: int = 150
    retrieval_top_k: int = 6
    min_relevance: float = 0.15


@lru_cache
def get_settings() -> Settings:
    return Settings()
