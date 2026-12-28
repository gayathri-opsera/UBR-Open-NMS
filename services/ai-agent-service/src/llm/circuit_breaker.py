"""Circuit breaker for LLM client calls — WO-044."""
from enum import Enum
from datetime import datetime, timedelta

import structlog

logger = structlog.get_logger()


class CircuitState(Enum):
    CLOSED = "closed"       # normal operation
    OPEN = "open"           # failing — reject fast
    HALF_OPEN = "half_open" # testing recovery


class LlmCircuitBreaker:
    def __init__(self, failure_threshold: int = 5, recovery_timeout_secs: int = 60):
        self.state = CircuitState.CLOSED
        self.failure_count = 0
        self.failure_threshold = failure_threshold
        self.recovery_timeout = timedelta(seconds=recovery_timeout_secs)
        self.last_failure_time: datetime | None = None

    def record_success(self) -> None:
        self.failure_count = 0
        self.state = CircuitState.CLOSED

    def record_failure(self) -> None:
        self.failure_count += 1
        self.last_failure_time = datetime.utcnow()
        if self.failure_count >= self.failure_threshold:
            self.state = CircuitState.OPEN
            logger.warning("circuit_breaker.opened", failures=self.failure_count)

    def is_open(self) -> bool:
        if self.state == CircuitState.OPEN:
            if (
                self.last_failure_time
                and datetime.utcnow() - self.last_failure_time > self.recovery_timeout
            ):
                self.state = CircuitState.HALF_OPEN
                return False
            return True
        return False
