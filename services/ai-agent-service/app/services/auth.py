"""
JWT authentication for ai-agent-service — WO-010.

Verifies Bearer tokens issued by the UBR auth-service.
Public key is loaded from the path configured via JWT_PUBLIC_KEY_PATH.

Security requirements:
- Token must not be expired.
- Algorithm must be RS256 (HS256 is NOT accepted — symmetric secrets must stay in auth-service).
- Role claim is extracted and exposed for downstream action permission checks.
"""
from __future__ import annotations

import os
from dataclasses import dataclass
from functools import lru_cache

import structlog
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jose import JWTError, jwt

from app.config import get_settings

logger = structlog.get_logger(__name__)
_bearer = HTTPBearer(auto_error=True)


@dataclass(frozen=True)
class CallerContext:
    user_id: str
    role:    str
    jti:     str | None


@lru_cache(maxsize=1)
def _load_public_key() -> str:
    """Load the RSA public key once; crash fast if the secret is not mounted."""
    path = get_settings().jwt_public_key_path
    if not os.path.exists(path):
        raise RuntimeError(
            f"JWT public key not found at {path!r}. "
            "Mount the auth-service public key as a Kubernetes Secret."
        )
    with open(path) as fh:
        return fh.read()


async def verify_jwt(
    creds: HTTPAuthorizationCredentials = Depends(_bearer),
) -> CallerContext:
    """FastAPI dependency — decode and verify the Bearer JWT."""
    token = creds.credentials
    try:
        public_key = _load_public_key()
        payload = jwt.decode(token, public_key, algorithms=["RS256"])
    except JWTError as exc:
        logger.warning("JWT verification failed", error=str(exc))
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "INVALID_TOKEN", "message": "Invalid or expired access token."},
        ) from exc

    user_id = payload.get("sub")
    if not user_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "MISSING_SUB", "message": "Token missing 'sub' claim."},
        )

    return CallerContext(
        user_id=user_id,
        role=payload.get("role", ""),
        jti=payload.get("jti"),
    )
