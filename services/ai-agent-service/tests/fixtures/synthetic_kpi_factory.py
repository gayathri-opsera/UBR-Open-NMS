"""Synthetic KPI data factory for baseline and deviation tests — WO-068."""
from dataclasses import dataclass
from datetime import datetime, timedelta


@dataclass
class SyntheticKpiPoint:
    device_id: str
    metric: str
    bucket_start: datetime
    avg: float
    min: float
    max: float
    sample_count: int = 1


def make_steady_series(
    device_id: str,
    metric: str,
    value: float,
    hours: int = 48,
    start: datetime = None,
) -> list[SyntheticKpiPoint]:
    """Generate a steady (flat) KPI series."""
    start = start or datetime(2026, 1, 1, 0, 0, 0)
    return [
        SyntheticKpiPoint(
            device_id,
            metric,
            start + timedelta(hours=i),
            value,
            value * 0.95,
            value * 1.05,
        )
        for i in range(hours)
    ]


def make_spike_series(
    device_id: str,
    metric: str,
    base: float,
    spike_at: int,
    spike_value: float,
    hours: int = 48,
) -> list[SyntheticKpiPoint]:
    """Generate a series with a spike at index spike_at."""
    start = datetime(2026, 1, 1, 0, 0, 0)
    pts = [
        SyntheticKpiPoint(
            device_id,
            metric,
            start + timedelta(hours=i),
            base,
            base * 0.95,
            base * 1.05,
        )
        for i in range(hours)
    ]
    pts[spike_at] = SyntheticKpiPoint(
        device_id,
        metric,
        start + timedelta(hours=spike_at),
        spike_value,
        spike_value * 0.95,
        spike_value * 1.05,
    )
    return pts


def make_trending_series(
    device_id: str,
    metric: str,
    start_val: float,
    end_val: float,
    hours: int = 48,
) -> list[SyntheticKpiPoint]:
    """Generate a linearly trending series."""
    start = datetime(2026, 1, 1, 0, 0, 0)
    step = (end_val - start_val) / max(hours - 1, 1)
    return [
        SyntheticKpiPoint(
            device_id,
            metric,
            start + timedelta(hours=i),
            start_val + i * step,
            (start_val + i * step) * 0.95,
            (start_val + i * step) * 1.05,
        )
        for i in range(hours)
    ]
