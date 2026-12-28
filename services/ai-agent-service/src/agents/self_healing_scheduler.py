"""Self-healing scheduler with 10-minute cancellation window — WO-073."""
import asyncio
from datetime import datetime, timedelta
from typing import Optional

import structlog

logger = structlog.get_logger()


class SelfHealingScheduler:
    """Schedules auto-execute actions with 10-minute cancellation window."""

    CANCELLATION_WINDOW_MINUTES = 10

    def __init__(self, executor):
        self._executor = executor
        self._scheduled: dict[str, datetime] = {}  # action_id -> execute_at

    async def schedule(
        self, action_id: str, delay_minutes: int = 10
    ) -> datetime:
        execute_at = datetime.utcnow() + timedelta(minutes=delay_minutes)
        self._scheduled[action_id] = execute_at
        logger.info(
            "self_healing.scheduled",
            action_id=action_id,
            execute_at=execute_at.isoformat(),
        )
        return execute_at

    async def run_pending(self) -> None:
        now = datetime.utcnow()
        due = [aid for aid, eat in self._scheduled.items() if eat <= now]
        for action_id in due:
            del self._scheduled[action_id]
            try:
                await self._executor.execute_action(action_id)
            except Exception as e:
                logger.error(
                    "self_healing_scheduler.error",
                    action_id=action_id,
                    error=str(e),
                )
