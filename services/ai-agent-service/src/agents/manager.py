"""Agent instance manager with scheduling and scoping — WO-043."""
import asyncio
from dataclasses import dataclass, field
from typing import Callable, Awaitable, Optional
from datetime import datetime

import structlog

logger = structlog.get_logger()


@dataclass
class AgentTask:
    name: str
    scope: str  # 'global', 'per_device', 'per_site'
    cadence_minutes: int
    handler: Callable[[], Awaitable[None]]
    last_run: Optional[datetime] = None
    enabled: bool = True


class AgentManager:
    def __init__(self):
        self._tasks: dict[str, AgentTask] = {}
        self._running = False

    def register(self, task: AgentTask) -> None:
        self._tasks[task.name] = task
        logger.info("agent.registered", name=task.name, scope=task.scope)

    async def run_forever(self) -> None:
        self._running = True
        logger.info("agent_manager.started", task_count=len(self._tasks))
        while self._running:
            now = datetime.utcnow()
            for name, task in self._tasks.items():
                if not task.enabled:
                    continue
                if task.last_run is None or (
                    now - task.last_run
                ).total_seconds() >= task.cadence_minutes * 60:
                    logger.info("agent.running", name=name)
                    try:
                        await task.handler()
                    except Exception as e:
                        logger.error("agent.error", name=name, error=str(e))
                    task.last_run = now
            await asyncio.sleep(60)  # check every minute

    def stop(self) -> None:
        self._running = False
