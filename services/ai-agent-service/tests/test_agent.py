"""
Scaffold verification tests — WO-010 AC2 (agent service skeleton).

Verifies the src.app FastAPI application responds correctly on health endpoints.
Full agent chat/session tests are in the app/ subpackage tests once phase-2 LLM
integration is complete.
"""
import pytest
from httpx import AsyncClient, ASGITransport

from src.app import app


@pytest.mark.asyncio
async def test_healthz_returns_ok() -> None:
    """GET /healthz — liveness probe must return {status: ok} with HTTP 200."""
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        resp = await client.get("/healthz")
    assert resp.status_code == 200
    assert resp.json() == {"status": "ok"}


@pytest.mark.asyncio
async def test_readyz_returns_ready() -> None:
    """GET /readyz — readiness probe must return {status: ready} with HTTP 200."""
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        resp = await client.get("/readyz")
    assert resp.status_code == 200
    assert resp.json() == {"status": "ready"}


@pytest.mark.asyncio
async def test_app_title_matches_spec() -> None:
    """The FastAPI app title must be 'ai-agent-service' as per WO-010 AC1."""
    assert app.title == "ai-agent-service"


@pytest.mark.asyncio
async def test_app_version_matches_spec() -> None:
    """The FastAPI app version must be '0.1.0' as per WO-010 AC1."""
    assert app.version == "0.1.0"
