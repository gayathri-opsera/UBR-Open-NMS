"""
Agent service unit tests — WO-010 AC2 (chat session lifecycle).

These tests bypass JWT auth by patching the verify_jwt dependency.
"""
import pytest
from httpx import AsyncClient, ASGITransport
from unittest.mock import patch

from main import app
from app.services.auth import CallerContext


STUB_CALLER = CallerContext(user_id="user-test-001", role="admin", jti="jti-001")


async def _override_jwt() -> CallerContext:
    return STUB_CALLER


@pytest.mark.asyncio
async def test_chat_new_session() -> None:
    """POST /api/v1/agent/chat without session_id creates a new session."""
    app.dependency_overrides = {}
    from app.services.auth import verify_jwt
    app.dependency_overrides[verify_jwt] = _override_jwt

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        resp = await client.post(
            "/api/v1/agent/chat",
            json={"messages": [{"role": "user", "content": "What is the CPU for site MH01?"}]},
        )

    assert resp.status_code == 200
    body = resp.json()
    assert "session_id" in body
    assert isinstance(body["session_id"], str) and len(body["session_id"]) > 0
    assert body["turn_count"] == 2  # user + assistant
    assert "STUB" in body["reply"]  # stub reply marker

    app.dependency_overrides = {}


@pytest.mark.asyncio
async def test_chat_continues_session() -> None:
    """Sending session_id returns the same session with incremented turn_count."""
    from app.services.auth import verify_jwt
    app.dependency_overrides[verify_jwt] = _override_jwt

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        # Create session
        r1 = await client.post(
            "/api/v1/agent/chat",
            json={"messages": [{"role": "user", "content": "Hello"}]},
        )
        session_id = r1.json()["session_id"]

        # Continue session
        r2 = await client.post(
            "/api/v1/agent/chat",
            json={"session_id": session_id, "messages": [{"role": "user", "content": "Tell me more"}]},
        )

    assert r2.json()["session_id"] == session_id
    assert r2.json()["turn_count"] > r1.json()["turn_count"]

    app.dependency_overrides = {}


@pytest.mark.asyncio
async def test_list_sessions() -> None:
    """GET /api/v1/agent/sessions returns sessions for the caller."""
    from app.services.auth import verify_jwt
    app.dependency_overrides[verify_jwt] = _override_jwt

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        # Ensure at least one session exists
        await client.post(
            "/api/v1/agent/chat",
            json={"messages": [{"role": "user", "content": "Setup turn"}]},
        )
        resp = await client.get("/api/v1/agent/sessions")

    assert resp.status_code == 200
    sessions = resp.json()
    assert isinstance(sessions, list)
    assert len(sessions) >= 1
    assert "session_id" in sessions[0]

    app.dependency_overrides = {}


@pytest.mark.asyncio
async def test_delete_session() -> None:
    """DELETE /api/v1/agent/sessions/{id} removes the session."""
    from app.services.auth import verify_jwt
    app.dependency_overrides[verify_jwt] = _override_jwt

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        r = await client.post(
            "/api/v1/agent/chat",
            json={"messages": [{"role": "user", "content": "Create then delete"}]},
        )
        session_id = r.json()["session_id"]

        del_resp = await client.delete(f"/api/v1/agent/sessions/{session_id}")
        assert del_resp.status_code == 204

        # Confirm gone — 404
        del_resp2 = await client.delete(f"/api/v1/agent/sessions/{session_id}")
        assert del_resp2.status_code == 404

    app.dependency_overrides = {}
