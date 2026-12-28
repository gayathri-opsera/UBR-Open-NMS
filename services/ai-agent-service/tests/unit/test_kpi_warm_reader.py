"""Unit tests for KpiWarmReader — WO-057."""
import pytest
from datetime import datetime
from unittest.mock import AsyncMock, MagicMock

import sys, os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '../../'))

from src.data.kpi_warm_reader import KpiWarmReader, KpiDataPoint
from tests.fixtures.kpi_warm_fixtures import make_kpi_rows


@pytest.mark.asyncio
async def test_read_returns_empty_when_no_session():
    """KpiWarmReader returns empty list when session is None."""
    reader = KpiWarmReader(session=None)
    result = await reader.read_device_metrics(
        device_id="dev-001",
        metrics=["cpu_usage"],
        from_dt=datetime(2026, 1, 1),
        to_dt=datetime(2026, 1, 31),
    )
    assert result == []


@pytest.mark.asyncio
async def test_read_maps_rows_to_datapoints():
    """KpiWarmReader maps ScyllaDB rows to KpiDataPoint objects correctly."""
    mock_rows = make_kpi_rows(device_id="dev-002", metric="mem_usage", count=3, base_value=70.0)

    mock_session = MagicMock()
    mock_session.execute_async = AsyncMock(return_value=mock_rows)

    reader = KpiWarmReader(session=mock_session)
    result = await reader.read_device_metrics(
        device_id="dev-002",
        metrics=["mem_usage"],
        from_dt=datetime(2026, 1, 1),
        to_dt=datetime(2026, 1, 31),
    )

    assert len(result) == 3
    assert all(isinstance(dp, KpiDataPoint) for dp in result)
    assert result[0].device_id == "dev-002"
    assert result[0].metric == "mem_usage"
    assert result[0].avg == pytest.approx(70.0)
    assert result[1].avg == pytest.approx(71.0)


@pytest.mark.asyncio
async def test_read_handles_query_error_gracefully():
    """KpiWarmReader returns empty list (not exception) on query error."""
    mock_session = MagicMock()
    mock_session.execute_async = AsyncMock(side_effect=RuntimeError("ScyllaDB connection failed"))

    reader = KpiWarmReader(session=mock_session)
    result = await reader.read_device_metrics(
        device_id="dev-003",
        metrics=["tx_bytes"],
        from_dt=datetime(2026, 1, 1),
        to_dt=datetime(2026, 1, 31),
    )

    assert result == []
