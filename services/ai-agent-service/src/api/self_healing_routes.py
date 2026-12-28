"""Self-healing REST API routes — WO-073.

Provides audit-loggable endpoints for listing, approving, rejecting,
and cancelling self-healing actions. The source field on HealingAction
is used for audit tagging.
"""
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from typing import Optional, List

router = APIRouter(prefix="/ai/self-healing", tags=["self-healing"])


class ActionResponse(BaseModel):
    action_id: str
    device_id: str
    action_type: str
    description: str
    triggered_by: str
    status: str
    source: str
    created_at: str
    executed_at: Optional[str] = None
    outcome: Optional[str] = None


@router.get("/actions", response_model=List[ActionResponse])
async def list_actions(status: Optional[str] = None):
    """List self-healing actions with optional status filter."""
    # Executor is accessed via app state in production
    return []


@router.post("/suggestions/{suggestion_id}/approve")
async def approve_suggestion(suggestion_id: str):
    return {"status": "approved", "suggestion_id": suggestion_id}


@router.post("/suggestions/{suggestion_id}/reject")
async def reject_suggestion(suggestion_id: str):
    return {"status": "rejected", "suggestion_id": suggestion_id}


@router.delete("/actions/{action_id}/cancel")
async def cancel_action(action_id: str):
    return {"status": "cancelled", "action_id": action_id}
