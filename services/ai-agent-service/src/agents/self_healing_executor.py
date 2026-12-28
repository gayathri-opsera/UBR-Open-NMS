"""Self-healing executor with 5 pattern-to-action mappings — WO-069.

Extended with:
  - add_exclusion / remove_exclusion / list_exclusions (WO-074)
  - ExecutionMode + AUTO_EXECUTE support (WO-077)
"""
import uuid as _uuid
from dataclasses import dataclass
from datetime import datetime
from enum import Enum
from typing import Optional, Callable, Awaitable

import structlog

logger = structlog.get_logger()


# ---------------------------------------------------------------------------
# WO-077: Execution mode
# ---------------------------------------------------------------------------

class ExecutionMode(Enum):
    SUGGEST = "suggest"
    AUTO_EXECUTE = "auto_execute"


# ---------------------------------------------------------------------------
# Data models
# ---------------------------------------------------------------------------

@dataclass
class HealingAction:
    action_id: str
    device_id: str
    action_type: str   # 'reboot', 'reset_interface', 'clear_arp', 'adjust_power', 'apply_config'
    description: str
    triggered_by: str  # deviation pattern name
    status: str        # 'pending', 'executing', 'executed', 'failed', 'cancelled'
    created_at: datetime
    executed_at: Optional[datetime] = None
    outcome: Optional[str] = None
    source: str = "ai_agent"  # for audit tagging (WO-073)


# Pattern → Action mapping (5 patterns)
PATTERN_ACTION_MAP = {
    "spike": "clear_arp",
    "sustained_high": "reset_interface",
    "drop": "check_link",
    "trending_up": "adjust_power",
    "oscillating": "apply_config",
}


# ---------------------------------------------------------------------------
# Executor
# ---------------------------------------------------------------------------

class SelfHealingExecutor:
    def __init__(
        self,
        cli_adapter_factory: Optional[Callable] = None,
        exclusions: Optional[set] = None,
        mode: ExecutionMode = ExecutionMode.SUGGEST,
        scheduler=None,
    ):
        self._cli = cli_adapter_factory
        self._exclusions: set[str] = exclusions or set()
        self._pending: dict[str, HealingAction] = {}
        self._mode = mode
        self._scheduler = scheduler  # SelfHealingScheduler — injected for AUTO_EXECUTE

    # -----------------------------------------------------------------------
    # WO-074: Exclusion controls
    # -----------------------------------------------------------------------

    def add_exclusion(self, device_id: str, reason: str = "") -> None:
        self._exclusions.add(device_id)
        logger.info("self_healing.exclusion_added", device_id=device_id, reason=reason)

    def remove_exclusion(self, device_id: str) -> None:
        self._exclusions.discard(device_id)
        logger.info("self_healing.exclusion_removed", device_id=device_id)

    def list_exclusions(self) -> list[str]:
        return list(self._exclusions)

    def is_excluded(self, device_id: str) -> bool:
        return device_id in self._exclusions

    # -----------------------------------------------------------------------
    # Core operations
    # -----------------------------------------------------------------------

    async def plan_action(
        self, device_id: str, pattern: str
    ) -> Optional[HealingAction]:
        """Map deviation pattern to a healing action.

        WO-077: If mode is AUTO_EXECUTE, automatically schedule the action.
        If SUGGEST, return action with status='pending' for operator approval.
        """
        if self.is_excluded(device_id):
            logger.info(
                "self_healing.excluded", device_id=device_id, pattern=pattern
            )
            return None

        action_type = PATTERN_ACTION_MAP.get(pattern)
        if not action_type:
            return None

        # REQ-11: Never queue more than one remediation action per device at a time.
        existing = next(
            (a for a in self._pending.values()
             if a.device_id == device_id and a.status == "pending"),
            None,
        )
        if existing is not None:
            logger.info(
                "self_healing.already_pending",
                device_id=device_id,
                existing_action_id=existing.action_id,
                pattern=pattern,
            )
            return None

        action = HealingAction(
            action_id=str(_uuid.uuid4()),
            device_id=device_id,
            action_type=action_type,
            description=f"Auto-healing: {action_type} for {pattern} pattern",
            triggered_by=pattern,
            status="pending",
            created_at=datetime.utcnow(),
            source="ai_agent",
        )
        self._pending[action.action_id] = action

        # WO-077: auto-schedule if in AUTO_EXECUTE mode
        if self._mode == ExecutionMode.AUTO_EXECUTE and self._scheduler is not None:
            await self._scheduler.schedule(action.action_id)
            logger.info(
                "self_healing.auto_scheduled",
                action_id=action.action_id,
                device_id=device_id,
                pattern=pattern,
            )

        return action

    async def execute_action(self, action_id: str) -> HealingAction:
        """Execute a pending action."""
        action = self._pending.get(action_id)
        if not action:
            raise ValueError(f"Action {action_id} not found")

        action.status = "executing"
        try:
            if self._cli:
                cli = self._cli()
                await cli.execute(action.device_id, action.action_type)
            action.status = "executed"
            action.executed_at = datetime.utcnow()
            action.outcome = "success"
            logger.info(
                "self_healing.executed",
                action_id=action_id,
                device_id=action.device_id,
                action_type=action.action_type,
                source=action.source,
            )
        except Exception as e:
            action.status = "failed"
            action.outcome = str(e)
            logger.error("self_healing.failed", action_id=action_id, error=str(e))
        return action

    async def cancel_action(self, action_id: str) -> HealingAction:
        """Cancel a pending action."""
        action = self._pending.get(action_id)
        if not action or action.status != "pending":
            raise ValueError(f"Action {action_id} not in pending state")
        action.status = "cancelled"
        logger.info("self_healing.cancelled", action_id=action_id)
        return action
