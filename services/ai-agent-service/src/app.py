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
import asyncio
import logging
from contextlib import asynccontextmanager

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


# ── Lifespan ──────────────────────────────────────────────────────────────────

@asynccontextmanager
async def lifespan(app: FastAPI):
    """Startup / shutdown lifecycle via modern lifespan context manager."""
    logger.info("ai-agent-service starting", port=8095, metrics_enabled=_metrics_enabled)

    # WO-023: Create ai_insights MongoDB collection with TTL + compound indexes
    try:
        from src.db.collections import setup_ai_insights_collection
        import os
        from motor.motor_asyncio import AsyncIOMotorClient

        mongo_url = os.getenv("MONGODB_URL", "mongodb://localhost:27017")
        mongo_db_name = os.getenv("MONGODB_DB", "ubrnms")
        _mongo_client = AsyncIOMotorClient(mongo_url)
        _db = _mongo_client[mongo_db_name]
        await setup_ai_insights_collection(_db)
        app.state.db = _db
        logger.info("ai_insights_collection.ready")
    except Exception as exc:
        logger.warning("ai_insights_collection.setup_failed", error=str(exc))
        app.state.db = None

    # WO-043 / WO-044: Start the agent manager in the background
    try:
        from src.agents.manager import AgentManager
        manager = AgentManager()
        app.state.agent_manager = manager
        manager_task = asyncio.create_task(manager.run_forever())
        logger.info("agent_manager.background_task_started")
    except Exception as exc:
        logger.warning("agent_manager.start_failed", error=str(exc))
        manager_task = None

    yield  # application is running

    # Shutdown
    logger.info("ai-agent-service shutting down")
    if manager_task:
        try:
            app.state.agent_manager.stop()
            manager_task.cancel()
        except Exception:
            pass


# ── Application ───────────────────────────────────────────────────────────────
app = FastAPI(
    title="ai-agent-service",
    version="0.1.0",
    description=(
        "UBR NMS AI Agent Service — conversational AI and device intelligence foundation. "
        "Phase 1: scaffold only. LLM client, agent scheduling, and business logic "
        "are added in downstream work orders."
    ),
    lifespan=lifespan,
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

# ── Routers ───────────────────────────────────────────────────────────────────

# WO-073: Self-healing audit routes
from src.api.self_healing_routes import router as self_healing_router  # noqa: E402
app.include_router(self_healing_router)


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
