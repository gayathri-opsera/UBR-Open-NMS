"""Unit tests for LinearRegressionEngine — WO-066."""
import pytest
from datetime import datetime, timedelta

import sys, os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '../'))

from src.agents.predictive_engine import LinearRegressionEngine, PredictionResult
from tests.fixtures.synthetic_kpi_factory import (
    make_trending_series, make_steady_series, SyntheticKpiPoint
)


def test_predict_returns_none_when_insufficient_data():
    """predict() returns None when fewer than 3 data points are provided."""
    engine = LinearRegressionEngine()
    pts = make_steady_series("d1", "cpu", 50.0, hours=2)
    result = engine.predict("d1", "cpu", pts, threshold=80.0)
    assert result is None


def test_predict_calculates_correct_slope():
    """Slope should closely match the actual trend rate of the data."""
    engine = LinearRegressionEngine()
    # 24 points trending from 0 to 23 — slope should be ~1.0 unit/hour
    pts = make_trending_series("d1", "cpu", 0.0, 23.0, hours=24)
    result = engine.predict("d1", "cpu", pts, threshold=100.0)
    assert result is not None
    assert result.slope == pytest.approx(1.0, abs=0.05)


def test_predict_sets_breach_time_when_trending_up():
    """When trending toward threshold within horizon, breach time is set."""
    engine = LinearRegressionEngine()
    pts = make_trending_series("d1", "cpu", 50.0, 70.0, hours=24)
    result = engine.predict("d1", "cpu", pts, threshold=90.0, horizon_hours=48)
    assert result is not None
    assert result.predicted_breach_at is not None


def test_predict_returns_none_when_flat_or_declining():
    """predict() should not set breach_at when slope is flat or negative."""
    engine = LinearRegressionEngine()
    # Declining series
    pts = make_trending_series("d1", "cpu", 80.0, 50.0, hours=24)
    result = engine.predict("d1", "cpu", pts, threshold=100.0)
    assert result is not None
    assert result.predicted_breach_at is None


def test_predict_returns_none_when_breach_beyond_horizon():
    """Breach time beyond horizon_hours should not be set."""
    engine = LinearRegressionEngine()
    # Slow upward trend — breach very far away
    pts = make_trending_series("d1", "cpu", 50.0, 51.0, hours=24)
    result = engine.predict("d1", "cpu", pts, threshold=1000.0, horizon_hours=24)
    assert result is not None
    assert result.predicted_breach_at is None


def test_r_squared_is_high_for_perfect_linear_data():
    """R² should be close to 1.0 for perfectly linear data."""
    engine = LinearRegressionEngine()
    pts = make_trending_series("d1", "cpu", 10.0, 58.0, hours=24)
    result = engine.predict("d1", "cpu", pts, threshold=100.0, horizon_hours=100)
    assert result is not None
    assert result.r_squared == pytest.approx(1.0, abs=0.01)
