"""KPI warm reader test fixtures — WO-057."""
from datetime import datetime, timedelta
from unittest.mock import MagicMock


def make_kpi_rows(
    device_id: str = "dev-001",
    metric: str = "cpu_usage",
    count: int = 5,
    base_value: float = 50.0,
) -> list:
    """Create a list of mock ScyllaDB row objects for use in unit tests."""
    start = datetime(2026, 1, 1, 0, 0, 0)
    rows = []
    for i in range(count):
        row = MagicMock()
        row.device_id = device_id
        row.metric = metric
        row.bucket_start = start + timedelta(hours=i)
        row.avg_val = base_value + i
        row.min_val = (base_value + i) * 0.9
        row.max_val = (base_value + i) * 1.1
        row.sample_count = 10
        rows.append(row)
    return rows
