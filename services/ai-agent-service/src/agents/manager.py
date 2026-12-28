"""Agent instance manager with scheduling and scoping — WO-043 / REQ-09.

Scope types:
  'global'      — runs once; sees all devices.
  'per_device'  — one agent instance per device_id.
  'per_site'    — one instance per site tag value.
  'per_tag'     — one instance per tag-group (AND of category:value pairs).
                  REQ-09: enables fleet / correlated-failure analysis across
                  devices that share a tag combination such as
                  city:Mumbai + type:CPE.
"""
import asyncio
from dataclasses import dataclass, field as dc_field
from typing import Callable, Awaitable, Optional, List, Dict, Tuple
from datetime import datetime

import structlog

logger = structlog.get_logger()


# A tag filter used to scope a tag-level agent (REQ-09).
# Represented as a list of (category, value) pairs ANDed together.
TagFilterPair = Tuple[str, str]  # (category, value)


@dataclass
class AgentTask:
    name: str
    scope: str  # 'global' | 'per_device' | 'per_site' | 'per_tag'
    cadence_minutes: int
    handler: Callable[[], Awaitable[None]]
    last_run: Optional[datetime] = None
    enabled: bool = True
    # REQ-09: for scope='per_tag', the AND-chained tag filter that defines the
    # fleet this agent instance analyses.  Empty list means all devices.
    tag_filters: List[TagFilterPair] = dc_field(default_factory=list)
    # Identifier for the device or tag group this instance is scoped to.
    scope_id: Optional[str] = None


class AgentManager:
    def __init__(self):
        self._tasks: dict[str, AgentTask] = {}
        self._running = False

    def register(self, task: AgentTask) -> None:
        self._tasks[task.name] = task
        logger.info(
            "agent.registered",
            name=task.name,
            scope=task.scope,
            tag_filters=task.tag_filters,
        )

    # REQ-09: convenience factory for per-tag fleet agents.
    def register_tag_agent(
        self,
        name: str,
        tag_filters: List[TagFilterPair],
        cadence_minutes: int,
        handler: Callable[[], Awaitable[None]],
    ) -> AgentTask:
        """Create and register a tag-level fleet agent.

        The agent analyses aggregated KPI and alarm data for all devices that
        carry every tag in ``tag_filters`` (AND semantics).  Correlated failure
        patterns (e.g. a whole sector degrading together) are only detectable at
        this scope — a per-device agent cannot cross-correlate.

        Example::

            manager.register_tag_agent(
                name="fleet-mumbai-cpe",
                tag_filters=[("city", "Mumbai"), ("type", "CPE")],
                cadence_minutes=360,
                handler=analyse_mumbai_cpes,
            )
        """
        scope_id = "+".join(f"{c}:{v}" for c, v in tag_filters) or "all"
        task = AgentTask(
            name=name,
            scope="per_tag",
            cadence_minutes=cadence_minutes,
            handler=handler,
            tag_filters=tag_filters,
            scope_id=scope_id,
        )
        self.register(task)
        return task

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
                    log_ctx = {"name": name, "scope": task.scope}
                    if task.tag_filters:
                        log_ctx["tag_filters"] = task.tag_filters
                    logger.info("agent.running", **log_ctx)
                    try:
                        await task.handler()
                    except Exception as e:
                        logger.error("agent.error", name=name, error=str(e))
                    task.last_run = now
            await asyncio.sleep(60)  # check every minute

    def stop(self) -> None:
        self._running = False
