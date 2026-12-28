"""Comprehensive deviation tests — one per pattern type — WO-068."""
import pytest
from datetime import datetime, timedelta

import sys, os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '../../'))

from src.agents.deviation_detector import DeviationDetector, DeviationPattern
from tests.fixtures.synthetic_kpi_factory import (
    make_steady_series, make_spike_series, make_trending_series
)


def _ts(n: int) -> list[datetime]:
    base = datetime(2026, 1, 1)
    return [base + timedelta(hours=i) for i in range(n)]


def _vals(pts) -> list[float]:
    return [p.avg for p in pts]


# --- 1. SPIKE ---
def test_spike_pattern_detected_from_spike_series():
    pts = make_spike_series("d1", "cpu", base=50.0, spike_at=20, spike_value=200.0, hours=24)
    values = _vals(pts)
    mean = 50.0
    std = 5.0
    detector = DeviationDetector(spike_threshold_std=2.0, sustained_window=3)
    events = detector.detect("d1", "cpu", values, mean, std, _ts(len(values)))
    assert any(e.pattern == DeviationPattern.SPIKE for e in events)


# --- 2. DROP ---
def test_drop_pattern_detected():
    pts = make_spike_series("d1", "cpu", base=50.0, spike_at=10, spike_value=0.0, hours=24)
    values = _vals(pts)
    mean = 50.0
    std = 5.0
    detector = DeviationDetector(spike_threshold_std=2.0)
    events = detector.detect("d1", "cpu", values, mean, std, _ts(len(values)))
    assert any(e.pattern == DeviationPattern.DROP for e in events)


# --- 3. SUSTAINED HIGH ---
def test_sustained_high_pattern_detected():
    # Last 3 values well above mean + std
    values = [50.0] * 10 + [60.0, 61.0, 62.0]
    detector = DeviationDetector(spike_threshold_std=2.0, sustained_window=3)
    events = detector.detect("d1", "cpu", values, 50.0, 5.0, _ts(len(values)))
    assert any(e.pattern == DeviationPattern.SUSTAINED_HIGH for e in events)


# --- 4. SUSTAINED LOW ---
def test_sustained_low_pattern_detected():
    values = [50.0] * 10 + [38.0, 37.0, 36.0]
    detector = DeviationDetector(spike_threshold_std=2.0, sustained_window=3)
    events = detector.detect("d1", "cpu", values, 50.0, 5.0, _ts(len(values)))
    assert any(e.pattern == DeviationPattern.SUSTAINED_LOW for e in events)


# --- 5. TRENDING UP ---
def test_trending_up_pattern_detected():
    pts = make_trending_series("d1", "cpu", 50.0, 70.0, hours=10)
    values = _vals(pts)
    detector = DeviationDetector(spike_threshold_std=2.0, sustained_window=3)
    events = detector.detect("d1", "cpu", values, 60.0, 5.0, _ts(len(values)))
    assert any(e.pattern == DeviationPattern.TRENDING_UP for e in events)


# --- 6. TRENDING DOWN ---
def test_trending_down_pattern_detected():
    pts = make_trending_series("d1", "cpu", 70.0, 50.0, hours=10)
    values = _vals(pts)
    detector = DeviationDetector(spike_threshold_std=2.0, sustained_window=3)
    events = detector.detect("d1", "cpu", values, 60.0, 5.0, _ts(len(values)))
    assert any(e.pattern == DeviationPattern.TRENDING_DOWN for e in events)


# --- 7. OSCILLATING ---
def test_oscillating_pattern_detected():
    # Clear alternating pattern
    values = [45.0, 55.0, 45.0, 55.0, 45.0, 55.0]
    detector = DeviationDetector(spike_threshold_std=2.0, sustained_window=3)
    events = detector.detect("d1", "cpu", values, 50.0, 5.0, _ts(len(values)))
    assert any(e.pattern == DeviationPattern.OSCILLATING for e in events)
