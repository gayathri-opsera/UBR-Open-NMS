"""Unit tests for DeviationDetector — WO-064."""
import pytest
from datetime import datetime, timedelta

import sys, os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '../../'))

from src.agents.deviation_detector import (
    DeviationDetector, DeviationPattern, DeviationEvent
)


def make_timestamps(n: int) -> list[datetime]:
    base = datetime(2026, 1, 1)
    return [base + timedelta(hours=i) for i in range(n)]


def test_spike_detection():
    detector = DeviationDetector(spike_threshold_std=2.0, sustained_window=3)
    values = [10.0, 10.0, 10.0, 10.0, 50.0]  # spike at index 4
    mean, std = 10.0, 2.0
    ts = make_timestamps(len(values))
    events = detector.detect("d1", "cpu", values, mean, std, ts)
    spikes = [e for e in events if e.pattern == DeviationPattern.SPIKE]
    assert len(spikes) >= 1
    assert spikes[0].value == 50.0


def test_drop_detection():
    detector = DeviationDetector(spike_threshold_std=2.0, sustained_window=3)
    values = [50.0, 50.0, 50.0, 50.0, 10.0]  # drop at index 4
    mean, std = 50.0, 5.0
    ts = make_timestamps(len(values))
    events = detector.detect("d1", "cpu", values, mean, std, ts)
    drops = [e for e in events if e.pattern == DeviationPattern.DROP]
    assert len(drops) >= 1


def test_sustained_high_detection():
    detector = DeviationDetector(spike_threshold_std=2.0, sustained_window=3)
    mean, std = 50.0, 5.0
    # Last 3 values all well above mean + std
    values = [50.0, 60.0, 61.0, 62.0]
    ts = make_timestamps(len(values))
    events = detector.detect("d1", "cpu", values, mean, std, ts)
    sh = [e for e in events if e.pattern == DeviationPattern.SUSTAINED_HIGH]
    assert len(sh) >= 1


def test_sustained_low_detection():
    detector = DeviationDetector(spike_threshold_std=2.0, sustained_window=3)
    mean, std = 50.0, 5.0
    values = [50.0, 40.0, 39.0, 38.0]  # last 3 below mean - std
    ts = make_timestamps(len(values))
    events = detector.detect("d1", "cpu", values, mean, std, ts)
    sl = [e for e in events if e.pattern == DeviationPattern.SUSTAINED_LOW]
    assert len(sl) >= 1


def test_trending_up_detection():
    detector = DeviationDetector(spike_threshold_std=2.0, sustained_window=3)
    mean, std = 50.0, 5.0
    values = [45.0, 50.0, 55.0, 60.0]  # last 3 monotonically increasing
    ts = make_timestamps(len(values))
    events = detector.detect("d1", "cpu", values, mean, std, ts)
    tu = [e for e in events if e.pattern == DeviationPattern.TRENDING_UP]
    assert len(tu) >= 1


def test_trending_down_detection():
    detector = DeviationDetector(spike_threshold_std=2.0, sustained_window=3)
    mean, std = 50.0, 5.0
    values = [60.0, 55.0, 50.0, 45.0]  # last 3 monotonically decreasing
    ts = make_timestamps(len(values))
    events = detector.detect("d1", "cpu", values, mean, std, ts)
    td = [e for e in events if e.pattern == DeviationPattern.TRENDING_DOWN]
    assert len(td) >= 1


def test_oscillating_detection():
    detector = DeviationDetector(spike_threshold_std=2.0, sustained_window=3)
    mean, std = 50.0, 5.0
    # Alternating up/down over at least 4 values
    values = [45.0, 55.0, 45.0, 55.0, 45.0]
    ts = make_timestamps(len(values))
    events = detector.detect("d1", "cpu", values, mean, std, ts)
    osc = [e for e in events if e.pattern == DeviationPattern.OSCILLATING]
    assert len(osc) >= 1


def test_no_events_when_std_zero():
    detector = DeviationDetector()
    values = [10.0, 10.0, 10.0]
    ts = make_timestamps(len(values))
    events = detector.detect("d1", "cpu", values, 10.0, 0.0, ts)
    assert events == []
