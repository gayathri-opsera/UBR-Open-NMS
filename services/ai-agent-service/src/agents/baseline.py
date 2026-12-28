"""Rolling baseline computation per hour-of-week — WO-062."""
from collections import defaultdict
from dataclasses import dataclass
from typing import Optional
from datetime import datetime
import statistics

import structlog

logger = structlog.get_logger()


@dataclass
class BaselineSlot:
    hour_of_week: int  # 0-167 (7 days × 24 hours)
    metric: str
    mean: float
    std_dev: float
    sample_count: int


class RollingBaselineComputer:
    """Computes rolling per-hour-of-week baselines from KPI time series."""

    def __init__(self, min_samples: int = 3):
        self.min_samples = min_samples

    def compute(self, data_points: list, metric: str) -> list[BaselineSlot]:
        """Group data by hour-of-week and compute mean/std for each slot."""
        buckets: dict[int, list[float]] = defaultdict(list)
        for dp in data_points:
            ts: datetime = (
                dp.bucket_start if hasattr(dp, "bucket_start") else dp["bucket_start"]
            )
            how = ts.weekday() * 24 + ts.hour  # 0-167
            val = dp.avg if hasattr(dp, "avg") else dp["avg"]
            buckets[how].append(float(val))

        slots = []
        for how, values in buckets.items():
            if len(values) < self.min_samples:
                continue
            slots.append(
                BaselineSlot(
                    hour_of_week=how,
                    metric=metric,
                    mean=statistics.mean(values),
                    std_dev=statistics.stdev(values) if len(values) > 1 else 0.0,
                    sample_count=len(values),
                )
            )
        return slots
