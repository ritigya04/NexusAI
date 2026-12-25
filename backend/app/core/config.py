"""Application settings, loaded from environment variables (and an optional .env file).

Every secret lives here and only on the server. Nothing in this module is ever sent to the browser.
"""

import json
from functools import lru_cache
from typing import Annotated, Literal

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    # --- App ---
    app_name: str = "NexusAI"
    environment: Literal["development", "test", "production"] = "development"
    log_level: str = "INFO"
    api_prefix: str = "/api/v1"
    frontend_origin: str = "http://localhost:3000"
    # NoDecode: pydantic-settings would otherwise require JSON for list fields, so the common
    # comma-separated form (CORS_ORIGINS=http://a,http://b) is parsed by split_origins below.
    cors_origins: Annotated[list[str], NoDecode] = Field(default_factory=lambda: ["http://localhost:3000"])

    # --- Security ---
    jwt_secret: str = "change-me-in-development-only-0123456789abcdef"  # noqa: S105 - dev default, rejected in production
    jwt_algorithm: str = "HS256"
    session_ttl_minutes: int = 60 * 24
    session_cookie_name: str = "nexus_session"
    cookie_secure: bool = False
    # Fernet key used to encrypt third-party credentials (GitHub tokens) at rest.
    encryption_key: str = ""

    # --- Database ---
    database_url: str = "postgresql+psycopg://nexus:nexus@localhost:5432/nexusai"

    # --- Qdrant ---
    qdrant_url: str = "http://localhost:6333"
    qdrant_api_key: str | None = None
    qdrant_collection: str = "nexus_chunks"

    # --- Storage ---
    storage_backend: Literal["local", "s3"] = "local"
    local_storage_dir: str = "./data/uploads"
    s3_endpoint_url: str | None = None
    s3_bucket: str | None = None
    s3_access_key_id: str | None = None
    s3_secret_access_key: str | None = None
    s3_region: str = "auto"
    max_upload_mb: int = 20

    # --- Embeddings / reranking ---
    embedding_provider: Literal["fastembed", "sentence-transformers", "hash"] = "fastembed"
    embedding_model: str = "BAAI/bge-small-en-v1.5"
    embedding_dim: int = 384
    reranker: Literal["none", "cross-encoder"] = "cross-encoder"
    reranker_model: str = "Xenova/ms-marco-MiniLM-L-6-v2"
    model_cache_dir: str | None = None

    # --- Chunking ---
    chunk_size_chars: int = 1200
    chunk_overlap_chars: int = 200

    # --- Retrieval ---
    retrieval_candidates: int = 20
    retrieval_top_k: int = 6
    rrf_k: int = 60
    # Passages scoring below this cross-encoder logit are dropped, but the best `min_kept_chunks` are always
    # kept: ms-marco logits for passages that are relevant but phrased differently are often well below
    # zero, and dropping them left answers with a single source (e.g. diagnosis without mitigation).
    min_rerank_score: float = -6.0
    min_kept_chunks: int = 3

    # --- LLM ---
    llm_provider: Literal["gemini", "none"] = "gemini"
    gemini_api_key: str | None = None
    gemini_model: str = "gemini-3.5-flash-lite"
    # minimal | low | medium | high, or empty for the model default. Ignored for gemini-2.x models.
    gemini_thinking_level: str = "low"
    llm_temperature: float = 0.2
    llm_timeout_seconds: float = 90.0
    # USD per 1M tokens, used only for *estimated* cost tracking. Check current pricing.
    llm_input_price_per_m: float = 0.30
    llm_output_price_per_m: float = 2.50

    # --- Observability ---
    langfuse_public_key: str | None = None
    langfuse_secret_key: str | None = None
    langfuse_host: str | None = None

    # --- GitHub ---
    github_api_url: str = "https://api.github.com"

    # --- Rate limits ---
    # Per minute unless the name says otherwise. "_org_" limits apply to a whole organization, so one tenant
    # cannot exhaust the LLM budget or the server; the others apply per user or per IP. 0 disables a limit.
    rate_limit_login_per_min: int = 10
    rate_limit_chat_per_min: int = 30
    rate_limit_chat_org_per_min: int = 120
    rate_limit_upload_per_min: int = 20
    rate_limit_upload_org_per_min: int = 60
    rate_limit_search_per_min: int = 60
    rate_limit_investigate_per_min: int = 6
    rate_limit_investigate_org_per_hour: int = 60
    rate_limit_eval_org_per_hour: int = 10
    rate_limit_github_per_min: int = 20
    rate_limit_reindex_org_per_hour: int = 3
    # Every /api request, per client IP: a ceiling against floods, far above normal use.
    rate_limit_global_per_min: int = 600

    # --- Request size limits ---
    # JSON bodies (incident logs are the largest, capped at 200k characters by validation).
    max_json_body_kb: int = 1024

    @field_validator("cors_origins", mode="before")
    @classmethod
    def split_origins(cls, value: object) -> object:
        if isinstance(value, str):
            text = value.strip()
            if text.startswith("["):  # JSON list form: ["http://a", "http://b"]
                return json.loads(text)
            return [v.strip() for v in text.split(",") if v.strip()]
        return value

    @property
    def is_production(self) -> bool:
        return self.environment == "production"

    def validate_for_production(self) -> None:
        if not self.is_production:
            return
        problems = []
        if self.jwt_secret.startswith("change-me") or len(self.jwt_secret) < 32:
            problems.append("JWT_SECRET must be a random string of at least 32 characters")
        if not self.encryption_key:
            problems.append("ENCRYPTION_KEY must be set (Fernet key)")
        if not self.cookie_secure:
            problems.append("COOKIE_SECURE must be true in production")
        if problems:
            raise RuntimeError("Invalid production configuration: " + "; ".join(problems))


@lru_cache
def get_settings() -> Settings:
    return Settings()
