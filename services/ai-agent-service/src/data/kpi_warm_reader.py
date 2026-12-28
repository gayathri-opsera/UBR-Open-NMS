"""ScyllaDB kpi_warm reader for 30-day KPI retrieval — WO-057."""
from dataclasses import dataclass
from typing import Optional
from datetime import datetime

import structlog

logger = structlog.get_logger()


@dataclass
class KpiDataPoint:
    device_id: str
    metric: str
    bucket_start: datetime
    avg: float
    min: float
    max: float
    sample_count: int


class KpiWarmReader:
    """Reads 30-day warm KPI data from ScyllaDB for AI analysis."""

    def __init__(self, session):
        self._session = session  # cassandra-driver session

    async def read_device_metrics(
        self,
        device_id: str,
        metrics: list[str],
        from_dt: datetime,
        to_dt: datetime,
        granularity: str = "1HOUR",
    ) -> list[KpiDataPoint]:
        """Read KPI time series for one device over a date range."""
        if not self._session:
            logger.warning("kpi_warm_reader.no_session")
            return []
        rows = []
        for metric in metrics:
            try:
                result = await self._session.execute_async(
                    "SELECT device_id, metric, bucket_start, avg_val, min_val, max_val, sample_count "
                    "FROM kpi_warm WHERE device_id=%s AND metric=%s AND bucket_start>=%s AND bucket_start<=%s",
                    (device_id, metric, from_dt, to_dt),
                )
                for row in result:
                    rows.append(
                        KpiDataPoint(
                            device_id=row.device_id,
                            metric=row.metric,
                            bucket_start=row.bucket_start,
                            avg=float(row.avg_val or 0),
                            min=float(row.min_val or 0),
                            max=float(row.max_val or 0),
                            sample_count=int(row.sample_count or 0),
                        )
                    )
            except Exception as e:
                logger.error(
                    "kpi_warm_reader.error",
                    device_id=device_id,
                    metric=metric,
                    error=str(e),
                )
        return rows
