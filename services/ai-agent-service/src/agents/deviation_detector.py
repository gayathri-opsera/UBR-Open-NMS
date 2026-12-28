"""Deviation detection for 7 pattern types — WO-064."""
from dataclasses import dataclass
from enum import Enum
from typing import Optional
from datetime import datetime

import structlog

logger = structlog.get_logger()


class DeviationPattern(Enum):
    SPIKE = "spike"
    DROP = "drop"
    SUSTAINED_HIGH = "sustained_high"
    SUSTAINED_LOW = "sustained_low"
    OSCILLATING = "oscillating"
    TRENDING_UP = "trending_up"
    TRENDING_DOWN = "trending_down"


@dataclass
class DeviationEvent:
    device_id: str
    metric: str
    pattern: DeviationPattern
    severity: str       # 'minor', 'major', 'critical'
    value: float
    baseline_mean: float
    std_devs: float     # how many std devs from mean
    detected_at: datetime


class DeviationDetector:
    """Detects 7 deviation patterns in KPI time series."""

    def __init__(
        self, spike_threshold_std: float = 2.0, sustained_window: int = 3
    ):
        self.spike_threshold = spike_threshold_std
        self.sustained_window = sustained_window

    def detect(
        self,
        device_id: str,
        metric: str,
        values: list[float],
        mean: float,
        std_dev: float,
        timestamps: list[datetime],
    ) -> list[DeviationEvent]:
        """Detect all deviation patterns in the value series."""
        events: list[DeviationEvent] = []
        if std_dev == 0 or len(values) < 3:
            return events

        for i, val in enumerate(values):
            z_score = (val - mean) / std_dev

            # Spike: single value > N std devs above mean
            if z_score > self.spike_threshold:
                events.append(
                    DeviationEvent(
                        device_id,
                        metric,
                        DeviationPattern.SPIKE,
                        self._severity(abs(z_score)),
                        val,
                        mean,
                        z_score,
                        timestamps[i],
                    )
                )

            # Drop: single value > N std devs below mean
            elif z_score < -self.spike_threshold:
                events.append(
                    DeviationEvent(
                        device_id,
                        metric,
                        DeviationPattern.DROP,
                        self._severity(abs(z_score)),
                        val,
                        mean,
                        z_score,
                        timestamps[i],
                    )
                )

        # Sustained high: last N values all > mean + 1 std
        if len(values) >= self.sustained_window:
            last = values[-self.sustained_window :]
            if all(v > mean + std_dev for v in last):
                events.append(
                    DeviationEvent(
                        device_id,
                        metric,
                        DeviationPattern.SUSTAINED_HIGH,
                        "major",
                        last[-1],
                        mean,
                        (last[-1] - mean) / std_dev,
                        timestamps[-1],
                    )
                )

            # Sustained low
            elif all(v < mean - std_dev for v in last):
                events.append(
                    DeviationEvent(
                        device_id,
                        metric,
                        DeviationPattern.SUSTAINED_LOW,
                        "major",
                        last[-1],
                        mean,
                        (last[-1] - mean) / std_dev,
                        timestamps[-1],
                    )
                )

        # Trending up: monotonically increasing last N values
        if len(values) >= self.sustained_window:
            last = values[-self.sustained_window :]
            if all(last[i] < last[i + 1] for i in range(len(last) - 1)):
                events.append(
                    DeviationEvent(
                        device_id,
                        metric,
                        DeviationPattern.TRENDING_UP,
                        "minor",
                        last[-1],
                        mean,
                        (last[-1] - mean) / std_dev if std_dev else 0,
                        timestamps[-1],
                    )
                )

            elif all(last[i] > last[i + 1] for i in range(len(last) - 1)):
                events.append(
                    DeviationEvent(
                        device_id,
                        metric,
                        DeviationPattern.TRENDING_DOWN,
                        "minor",
                        last[-1],
                        mean,
                        (last[-1] - mean) / std_dev if std_dev else 0,
                        timestamps[-1],
                    )
                )

        # Oscillating: alternating up/down in last N values (requires window >= 4)
        if len(values) >= max(self.sustained_window, 4):
            last = values[-max(self.sustained_window, 4) :]
            diffs = [last[i + 1] - last[i] for i in range(len(last) - 1)]
            alternating = all(
                diffs[i] * diffs[i + 1] < 0 for i in range(len(diffs) - 1)
            )
            if alternating and len(diffs) >= 3:
                events.append(
                    DeviationEvent(
                        device_id,
                        metric,
                        DeviationPattern.OSCILLATING,
                        "minor",
                        last[-1],
                        mean,
                        (last[-1] - mean) / std_dev if std_dev else 0,
                        timestamps[-1],
                    )
                )

        return events

    def _severity(self, z_score: float) -> str:
        if z_score >= 3.0:
            return "critical"
        if z_score >= 2.5:
            return "major"
        return "minor"
