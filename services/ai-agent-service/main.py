"""
ai-agent-service — entry point (WO-010, REQ-10)

Responsible for:
  - Hosting the FastAPI application lifecycle
  - Registering all API routers
  - Exposing /healthz and /readyz probes

Environment variables (see app/config.py):
  SERVICE_PORT         (default: 8095)
  LOG_LEVEL            (default: info)
  JWT_PUBLIC_KEY_PATH  (path to RSA public key for JWT verification)
  INVENTORY_SERVICE_URL
  KPI_QUERY_SERVICE_URL
"""
import logging

import structlog
import uvicorn
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from prometheus_client import make_asgi_app

from app.config import get_settings
from app.routers import agent, health

# ── Structured logging ────────────────────────────────────────────────────────
structlog.configure(
    wrapper_class=structlog.make_filtering_bound_logger(logging.INFO),
)
logger = structlog.get_logger(__name__)

settings = get_settings()

# ── FastAPI application ────────────────────────────────────────────────────────
app = FastAPI(
    title="UBR NMS AI Agent Service",
    description=(
        "Provides conversational AI capabilities over the NMS graph — "
        "RAN health Q&A, anomaly explanation, and guided troubleshooting. "
        "Part of UBR NMS Phase 1 (REQ-10)."
    ),
    version="1.0.0",
    # Disable Swagger/ReDoc in production via env
    docs_url="/docs" if settings.debug else None,
    redoc_url="/redoc" if settings.debug else None,
)

# ── CORS ───────────────────────────────────────────────────────────────────────
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Correlation-ID"],
)

# ── Prometheus metrics endpoint ────────────────────────────────────────────────
metrics_app = make_asgi_app()
app.mount("/metrics", metrics_app)

# ── Routers ────────────────────────────────────────────────────────────────────
app.include_router(health.router)                           # /healthz, /readyz
app.include_router(agent.router, prefix="/api/v1/agent")   # /api/v1/agent/**


@app.on_event("startup")
async def _startup() -> None:
    logger.info("ai-agent-service starting", port=settings.service_port, debug=settings.debug)


@app.on_event("shutdown")
async def _shutdown() -> None:
    logger.info("ai-agent-service shutting down")


if __name__ == "__main__":
    uvicorn.run(
        "main:app",
        host="0.0.0.0",
        port=settings.service_port,
        reload=settings.debug,
    )
