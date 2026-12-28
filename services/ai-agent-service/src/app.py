"""
ai-agent-service FastAPI application — WO-010 (REQ-08)

Follows the report-service pattern (services/report-service/src/app.py):
  - FastAPI application instantiation with title / version
  - GET /healthz — liveness probe
  - GET /readyz  — readiness probe
  - Prometheus instrumentation via try/except import of ubrnms_metrics
  - Non-root user in Docker (enforced by Dockerfile)

This module is the entry point for uvicorn:
    CMD uvicorn src.app:app --host 0.0.0.0 --port 8095
"""
import logging

import structlog
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

# Optional Prometheus instrumentation — matches report-service pattern.
# If the shared-libs/python/utils module is not mounted, metrics are disabled
# gracefully (the service still starts and all endpoints respond normally).
try:
    from shared_libs.python.utils import ubrnms_metrics  # noqa: F401
    _metrics_enabled = True
except ImportError:
    _metrics_enabled = False

# Structured logging
structlog.configure(wrapper_class=structlog.make_filtering_bound_logger(logging.INFO))
logger = structlog.get_logger(__name__)

# ── Application ───────────────────────────────────────────────────────────────
app = FastAPI(
    title="ai-agent-service",
    version="0.1.0",
    description=(
        "UBR NMS AI Agent Service — conversational AI and device intelligence foundation. "
        "Phase 1: scaffold only. LLM client, agent scheduling, and business logic "
        "are added in downstream work orders."
    ),
    # Disable interactive docs in production (can be re-enabled via DEBUG env)
    docs_url="/docs",
    redoc_url=None,
)

# CORS — allow the NMS frontend dev server and internal services
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://localhost:5173"],
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Correlation-ID"],
)


# ── Health probes ─────────────────────────────────────────────────────────────

@app.get("/healthz", tags=["health"], include_in_schema=False)
async def healthz() -> dict:
    """Kubernetes liveness probe — returns 200 when the process is alive."""
    return {"status": "ok"}


@app.get("/readyz", tags=["health"], include_in_schema=False)
async def readyz() -> dict:
    """Kubernetes readiness probe — returns 200 when the service is ready."""
    # TODO (WO-010 follow-up): check downstream service connectivity before marking ready
    return {"status": "ready"}


# ── Startup / shutdown ────────────────────────────────────────────────────────

@app.on_event("startup")
async def _startup() -> None:
    logger.info("ai-agent-service starting", port=8095, metrics_enabled=_metrics_enabled)


@app.on_event("shutdown")
async def _shutdown() -> None:
    logger.info("ai-agent-service shutting down")
