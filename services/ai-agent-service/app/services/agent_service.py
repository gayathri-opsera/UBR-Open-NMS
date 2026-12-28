"""
AgentService — WO-010 (REQ-10)

Manages conversation sessions and routes messages to the underlying LLM.
In Phase-1 this is a stub implementation: responses are deterministic echoes
suitable for integration testing.  The LLM integration (OpenAI / Azure OpenAI /
local model) is wired up in a follow-on work order.

Session storage: in-memory dictionary.  Phase-2 will migrate to Redis for
multi-replica support.  The in-process store is intentionally simple and
documents the interface contract (session_id → session object).
"""
from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

import structlog

from app.config import get_settings

logger = structlog.get_logger(__name__)


class _Session:
    """In-memory conversation session."""

    def __init__(self, session_id: str, user_id: str) -> None:
        self.session_id  = session_id
        self.user_id     = user_id
        self.turns:  List[Dict[str, str]] = []
        self.created_at  = datetime.now(timezone.utc).isoformat()
        self.last_active = self.created_at

    def add_turn(self, role: str, content: str) -> None:
        self.turns.append({"role": role, "content": content})
        self.last_active = datetime.now(timezone.utc).isoformat()

    @property
    def turn_count(self) -> int:
        return len(self.turns)

    def prune(self, max_turns: int) -> None:
        """Keep only the last max_turns turns (oldest dropped first)."""
        if len(self.turns) > max_turns * 2:
            self.turns = self.turns[-(max_turns * 2):]


class AgentService:
    """Manages sessions and dispatches to the LLM backend."""

    def __init__(self) -> None:
        # {user_id: {session_id: _Session}}
        self._sessions: Dict[str, Dict[str, _Session]] = {}
        self._settings = get_settings()

    # ── Public API ──────────────────────────────────────────────────────────

    async def chat(
        self,
        user_id:    str,
        session_id: Optional[str],
        messages:   List[Dict[str, str]],
    ) -> Tuple[str, str, int]:
        """
        Process a chat turn.

        Returns: (reply_text, session_id, turn_count)
        """
        session = self._get_or_create_session(user_id, session_id)

        for msg in messages:
            session.add_turn(msg["role"], msg["content"])

        session.prune(self._settings.agent_max_context_turns)

        reply = await self._generate_reply(session)
        session.add_turn("assistant", reply)

        logger.info("chat.turn", session_id=session.session_id, turn=session.turn_count)
        return reply, session.session_id, session.turn_count

    async def list_sessions(self, user_id: str) -> List[Dict[str, Any]]:
        user_sessions = self._sessions.get(user_id, {})
        return [
            {
                "session_id":  s.session_id,
                "turn_count":  s.turn_count,
                "created_at":  s.created_at,
                "last_active": s.last_active,
            }
            for s in user_sessions.values()
        ]

    async def delete_session(self, user_id: str, session_id: str) -> bool:
        user_sessions = self._sessions.get(user_id, {})
        if session_id not in user_sessions:
            return False
        del user_sessions[session_id]
        return True

    # ── Internal helpers ────────────────────────────────────────────────────

    def _get_or_create_session(self, user_id: str, session_id: Optional[str]) -> _Session:
        if user_id not in self._sessions:
            self._sessions[user_id] = {}

        if session_id and session_id in self._sessions[user_id]:
            return self._sessions[user_id][session_id]

        # Create a new session
        new_id = session_id or str(uuid.uuid4())
        session = _Session(session_id=new_id, user_id=user_id)
        self._sessions[user_id][new_id] = session
        logger.info("session.created", session_id=new_id, user_id=user_id)
        return session

    async def _generate_reply(self, session: _Session) -> str:
        """
        Phase-1 stub: echo the last user turn with a prefix.

        Replace this method body with the LLM call in the follow-on WO.
        The interface is intentionally simple: takes the full session and
        returns a plain-text string.
        """
        last_user_turn = next(
            (t["content"] for t in reversed(session.turns) if t["role"] == "user"),
            "",
        )
        # Stub reply — deterministic for integration tests
        return (
            f"[AI-AGENT STUB] You said: {last_user_turn!r}. "
            "LLM integration is pending (see follow-on work order)."
        )


# ── FastAPI dependency ────────────────────────────────────────────────────────

_service_instance: Optional[AgentService] = None


def get_agent_service() -> AgentService:
    global _service_instance
    if _service_instance is None:
        _service_instance = AgentService()
    return _service_instance
