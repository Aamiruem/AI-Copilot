import os
from typing import Literal
try:
    from pydantic_settings import BaseSettings
except ImportError:
    from pydantic import BaseConfig as BaseSettings  # type: ignore

class Settings(BaseSettings):
    APP_NAME: str = "Enterprise RAG Engine"
    DEBUG: bool = True
    PORT: int = 8000
    HOST: str = "127.0.0.1"

    # LLM Settings
    LLM_PROVIDER: Literal["mock", "openai", "gemini"] = "mock"
    OPENAI_API_KEY: str = ""
    GEMINI_API_KEY: str = ""
    LLM_MODEL: str = "gemini-1.5-flash"

    # Embedding Settings
    EMBEDDING_PROVIDER: Literal["local_fast", "sentence_transformers", "openai", "gemini"] = "local_fast"
    EMBEDDING_MODEL: str = "all-MiniLM-L6-v2"
    EMBEDDING_DIM: int = 384

    # Storage Settings
    VECTOR_STORE_TYPE: Literal["in_memory", "qdrant"] = "in_memory"
    QDRANT_URL: str = "http://localhost:6333"
    QDRANT_COLLECTION: str = "enterprise_knowledge"
    STORAGE_DIR: str = os.path.join(os.path.dirname(os.path.dirname(__file__)), "storage_data")

    # Pipeline Tunables
    RRF_K: int = 60
    HYBRID_ALPHA: float = 0.5  # Weight between dense & sparse (0.0 = full BM25, 1.0 = full Dense)
    TOP_K_RETRIEVAL: int = 5
    RERANKING_ENABLED: bool = True
    HYDE_ENABLED: bool = False
    CHUNK_SIZE: int = 500
    CHUNK_OVERLAP: int = 100

    class Config:
        env_file = ".env"
        extra = "allow"

settings = Settings()
