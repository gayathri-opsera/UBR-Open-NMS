"""
Application configuration — WO-010.

All values come from environment variables (12-factor).
Secrets (API keys, JWT keys) must NEVER be hard-coded here;
use Kubernetes Secrets or a vault sidecar to inject them.
"""
from __future__ import annotations

from functools import lru_cache
from typing import List

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """UBR NMS AI Agent Service settings."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
    )

    service_port: int = 8095
    log_level: str = "info"
    debug: bool = False

    # CORS — comma-separated origins; default allows the NMS frontend dev server
    cors_origins_raw: str = "http://localhost:3000,http://localhost:5173"

    @property
    def cors_origins(self) -> List[str]:
        return [o.strip() for o in self.cors_origins_raw.split(",") if o.strip()]

    # JWT — RSA public key for verifying tokens issued by auth-service
    # Injected via Kubernetes Secret → volume mount
    jwt_public_key_path: str = "/run/secrets/jwt_public_key.pem"

    # Downstream services
    inventory_service_url: str = "http://inventory-service:8080"
    kpi_query_service_url: str = "http://kpi-query-service:8089"

    # Agent configuration
    # Maximum number of conversation turns retained in context window
    agent_max_context_turns: int = 20
    # Maximum tokens per LLM call (guard-rail; model may apply a lower limit)
    agent_max_tokens: int = 2048


@lru_cache
def get_settings() -> Settings:
    """Return a cached Settings singleton.  Call this everywhere — avoids reading
    env on every request."""
    return Settings()
