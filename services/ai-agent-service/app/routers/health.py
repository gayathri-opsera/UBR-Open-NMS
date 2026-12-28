"""
Health check endpoints — WO-010.

/healthz — liveness probe: service is running
/readyz  — readiness probe: service is ready to serve traffic
"""
from fastapi import APIRouter

router = APIRouter(tags=["health"])


@router.get("/healthz", include_in_schema=False)
async def liveness() -> dict:
    return {"status": "ok"}


@router.get("/readyz", include_in_schema=False)
async def readiness() -> dict:
    # TODO (WO-010 follow-up): check downstream service connectivity
    return {"status": "ready"}
