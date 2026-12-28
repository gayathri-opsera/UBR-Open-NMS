"""Unit tests for RollingBaselineComputer — WO-062."""
import pytest
from datetime import datetime, timedelta
import statistics

import sys, os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '../../'))

from src.agents.baseline import RollingBaselineComputer, BaselineSlot
from tests.fixtures.synthetic_kpi_factory import make_steady_series, SyntheticKpiPoint


def make_points_for_hours(hours_values: list[tuple[int, float]], device="d1", metric="m1"):
    """Create data points for specific weekday*24+hour values."""
    base = datetime(2026, 1, 5, 0, 0, 0)  # Monday
    pts = []
    for how, val in hours_values:
        day = how // 24
        hour = how % 24
        ts = base + timedelta(days=day, hours=hour)
        pts.append(SyntheticKpiPoint(device, metric, ts, val, val * 0.9, val * 1.1))
    return pts


def test_compute_groups_by_hour_of_week():
    """compute() should group data points by their hour-of-week (0–167)."""
    computer = RollingBaselineComputer(min_samples=3)
    # 4 points all in Monday hour 0, 3 in Monday hour 1
    pts = make_points_for_hours([(0, 10.0)] * 4 + [(1, 20.0)] * 3)
    slots = computer.compute(pts, "cpu")

    hows = {s.hour_of_week for s in slots}
    assert 0 in hows
    assert 1 in hows


def test_compute_skips_slots_below_min_samples():
    """Slots with fewer than min_samples points should be excluded."""
    computer = RollingBaselineComputer(min_samples=3)
    # Only 2 points for hour 5
    pts = make_points_for_hours([(5, 42.0)] * 2)
    slots = computer.compute(pts, "cpu")
    assert slots == []


def test_compute_returns_correct_mean_and_std():
    """compute() returns correct mean and std_dev for a slot."""
    computer = RollingBaselineComputer(min_samples=3)
    values = [10.0, 20.0, 30.0]
    pts = make_points_for_hours([(0, v) for v in values])
    slots = computer.compute(pts, "cpu")

    assert len(slots) == 1
    slot = slots[0]
    assert slot.mean == pytest.approx(statistics.mean(values))
    assert slot.std_dev == pytest.approx(statistics.stdev(values))
    assert slot.sample_count == 3
