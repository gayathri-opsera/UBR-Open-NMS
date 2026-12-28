"""
Agent API router — WO-010 (REQ-10)

POST /api/v1/agent/chat        — start or continue a conversation
GET  /api/v1/agent/sessions    — list active sessions for the caller
DELETE /api/v1/agent/sessions/{session_id}  — end a session

Authentication: Bearer JWT (verified against auth-service public key).
All endpoints are authenticated; no unauthenticated access is permitted.
"""
from __future__ import annotations

import uuid
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from app.services.agent_service import AgentService, get_agent_service
from app.services.auth import verify_jwt, CallerContext

router = APIRouter(tags=["agent"])


# ── Request / Response models ─────────────────────────────────────────────────

class ChatMessage(BaseModel):
    """A single turn in the conversation."""
    role:    str  = Field(..., pattern="^(user|assistant)$")
    content: str  = Field(..., min_length=1, max_length=8192)


class ChatRequest(BaseModel):
    """
    POST /api/v1/agent/chat

    Pass session_id to continue an existing session; omit to start a new one.
    messages is the incremental turn — typically [{role: "user", content: "..."}].
    """
    session_id: Optional[str] = Field(None, description="Existing session ID; omit to create new")
    messages:   List[ChatMessage] = Field(..., min_length=1)


class ChatResponse(BaseModel):
    session_id: str
    reply:      str
    turn_count: int


class SessionSummary(BaseModel):
    session_id:  str
    turn_count:  int
    created_at:  str
    last_active: str


# ── Routes ────────────────────────────────────────────────────────────────────

@router.post("/chat", response_model=ChatResponse, status_code=status.HTTP_200_OK)
async def chat(
    body:    ChatRequest,
    caller:  CallerContext = Depends(verify_jwt),
    svc:     AgentService  = Depends(get_agent_service),
) -> ChatResponse:
    """
    Send a message to the AI agent.

    If session_id is provided the existing conversation context is loaded.
    Otherwise a new session is created.  Sessions are scoped to the caller's
    userId — a user cannot read another user's session.
    """
    reply, session_id, turn_count = await svc.chat(
        user_id=caller.user_id,
        session_id=body.session_id,
        messages=[m.model_dump() for m in body.messages],
    )
    return ChatResponse(session_id=session_id, reply=reply, turn_count=turn_count)


@router.get("/sessions", response_model=List[SessionSummary])
async def list_sessions(
    caller: CallerContext = Depends(verify_jwt),
    svc:    AgentService  = Depends(get_agent_service),
) -> List[SessionSummary]:
    """Return all active sessions owned by the caller."""
    return await svc.list_sessions(user_id=caller.user_id)


@router.delete("/sessions/{session_id}", status_code=status.HTTP_204_NO_CONTENT)
async def end_session(
    session_id: str,
    caller:     CallerContext = Depends(verify_jwt),
    svc:        AgentService  = Depends(get_agent_service),
) -> None:
    """End a session and remove its context.  Returns 404 if the session does not exist."""
    deleted = await svc.delete_session(user_id=caller.user_id, session_id=session_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Session not found")
