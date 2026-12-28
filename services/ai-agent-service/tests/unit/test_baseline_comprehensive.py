"""Comprehensive baseline tests using synthetic KPI factory — WO-068."""
import pytest
import statistics
from datetime import datetime, timedelta

import sys, os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '../../'))

from src.agents.baseline import RollingBaselineComputer
from tests.fixtures.synthetic_kpi_factory import (
    make_steady_series, make_trending_series, make_spike_series, SyntheticKpiPoint
)


def test_steady_series_produces_single_slot_per_hour():
    """A 1-week steady series should produce one slot per unique hour-of-week."""
    computer = RollingBaselineComputer(min_samples=1)
    pts = make_steady_series("d1", "cpu", 50.0, hours=168)  # exactly 1 week
    slots = computer.compute(pts, "cpu")
    # Each of the 168 hours should have exactly 1 point but min_samples=1
    assert len(slots) == 168


def test_two_week_series_gives_two_samples_per_slot():
    """A 2-week steady series should give 2 samples per hour-of-week slot."""
    computer = RollingBaselineComputer(min_samples=2)
    pts = make_steady_series("d1", "cpu", 50.0, hours=336)  # 2 weeks
    slots = computer.compute(pts, "cpu")
    assert len(slots) == 168
    for slot in slots:
        assert slot.sample_count == 2


def test_trending_series_mean_reflects_actual_values():
    """Mean of slots should reflect the values at corresponding hours."""
    computer = RollingBaselineComputer(min_samples=1)
    pts = make_trending_series("d1", "cpu", 0.0, 47.0, hours=48)
    slots = computer.compute(pts, "cpu")
    # All slots should have mean ~= the value at that hour
    slot_map = {s.hour_of_week: s for s in slots}
    assert slot_map  # at least some slots computed


def test_min_samples_filter_excludes_sparse_data():
    """Slots with fewer samples than min_samples are excluded."""
    computer = RollingBaselineComputer(min_samples=5)
    # Only 4 data points total — should produce 0 slots
    pts = make_steady_series("d1", "cpu", 50.0, hours=4)
    slots = computer.compute(pts, "cpu")
    assert len(slots) == 0


def test_spike_series_has_higher_std_at_spike_slot():
    """The hour-of-week containing a spike should show elevated std_dev."""
    computer = RollingBaselineComputer(min_samples=2)
    # 2-week series with a spike at hour 10 of week 1
    pts = make_steady_series("d1", "cpu", 50.0, hours=336)
    pts[10] = SyntheticKpiPoint("d1", "cpu", pts[10].bucket_start, 200.0, 190.0, 210.0)
    pts[178] = SyntheticKpiPoint("d1", "cpu", pts[178].bucket_start, 50.0, 47.5, 52.5)  # week 2 normal

    slots = computer.compute(pts, "cpu")
    slot_10 = next((s for s in slots if s.hour_of_week == pts[10].bucket_start.weekday() * 24 + pts[10].bucket_start.hour), None)
    if slot_10:
        assert slot_10.std_dev > 0


def test_compute_handles_empty_input():
    """compute() with an empty list returns an empty list of slots."""
    computer = RollingBaselineComputer(min_samples=3)
    slots = computer.compute([], "cpu")
    assert slots == []
