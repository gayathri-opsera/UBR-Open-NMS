"""Linear regression predictive engine — WO-063.

Extended with:
  - publish_breach_alarm (WO-065)
  - PredictionTracker (WO-070)
  - assess_non_linear_trajectory (WO-072)
"""
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Optional
import uuid as _uuid

import structlog

logger = structlog.get_logger()


# ---------------------------------------------------------------------------
# Data models
# ---------------------------------------------------------------------------

@dataclass
class PredictionResult:
    device_id: str
    metric: str
    current_value: float
    predicted_breach_at: Optional[datetime]
    breach_threshold: float
    slope: float          # units per hour
    r_squared: float
    confidence: float     # 0.0–1.0
    generated_at: datetime


@dataclass
class PredictionRecord:
    prediction_id: str
    device_id: str
    metric: str
    predicted_breach_at: Optional[datetime]
    breach_threshold: float
    confidence: float
    created_at: datetime
    outcome: str = "pending"             # 'hit', 'miss', 'expired'
    resolved_at: Optional[datetime] = None


# ---------------------------------------------------------------------------
# Linear regression engine
# ---------------------------------------------------------------------------

class LinearRegressionEngine:
    """Predicts KPI threshold breaches using linear regression over recent data."""

    def predict(
        self,
        device_id: str,
        metric: str,
        data_points: list,
        threshold: float,
        horizon_hours: int = 24,
    ) -> Optional[PredictionResult]:
        """Fit linear regression; predict when value will breach threshold."""
        if len(data_points) < 3:
            return None

        # Build x (hours from first point) and y (avg values)
        t0 = (
            data_points[0].bucket_start
            if hasattr(data_points[0], "bucket_start")
            else data_points[0]["bucket_start"]
        )
        xs: list[float] = []
        ys: list[float] = []
        for dp in data_points:
            ts = dp.bucket_start if hasattr(dp, "bucket_start") else dp["bucket_start"]
            hours = (ts - t0).total_seconds() / 3600.0
            val = dp.avg if hasattr(dp, "avg") else dp["avg"]
            xs.append(hours)
            ys.append(float(val))

        n = len(xs)
        mean_x = sum(xs) / n
        mean_y = sum(ys) / n
        ss_xy = sum((xs[i] - mean_x) * (ys[i] - mean_y) for i in range(n))
        ss_xx = sum((xs[i] - mean_x) ** 2 for i in range(n))
        if ss_xx == 0:
            return None

        slope = ss_xy / ss_xx
        intercept = mean_y - slope * mean_x

        # R-squared
        y_pred = [slope * x + intercept for x in xs]
        ss_res = sum((ys[i] - y_pred[i]) ** 2 for i in range(n))
        ss_tot = sum((ys[i] - mean_y) ** 2 for i in range(n))
        r_squared = 1 - ss_res / ss_tot if ss_tot > 0 else 0.0

        # Predict breach time
        current_value = ys[-1]
        predicted_breach_at: Optional[datetime] = None
        if slope > 0 and current_value < threshold:
            hours_to_breach = (threshold - intercept) / slope
            current_x = xs[-1]
            if 0 < hours_to_breach - current_x <= horizon_hours:
                last_ts = (
                    data_points[-1].bucket_start
                    if hasattr(data_points[-1], "bucket_start")
                    else data_points[-1]["bucket_start"]
                )
                predicted_breach_at = last_ts + timedelta(
                    hours=hours_to_breach - current_x
                )

        return PredictionResult(
            device_id=device_id,
            metric=metric,
            current_value=current_value,
            predicted_breach_at=predicted_breach_at,
            breach_threshold=threshold,
            slope=slope,
            r_squared=r_squared,
            confidence=min(r_squared, 1.0),
            generated_at=datetime.utcnow(),
        )

    # -----------------------------------------------------------------------
    # WO-065: Kafka alarm publication
    # -----------------------------------------------------------------------

    async def publish_breach_alarm(
        self, prediction: PredictionResult, kafka_producer
    ) -> None:
        """Publish a MAJOR predictive alarm to the alarm-service Kafka topic."""
        if prediction.predicted_breach_at is None:
            return
        if prediction.confidence < 0.6:
            return  # only publish high-confidence predictions

        event = {
            "eventType": "PREDICTIVE_ALARM",
            "severity": "MAJOR",
            "deviceId": prediction.device_id,
            "metric": prediction.metric,
            "currentValue": prediction.current_value,
            "predictedBreachAt": prediction.predicted_breach_at.isoformat(),
            "threshold": prediction.breach_threshold,
            "confidence": prediction.confidence,
            "generatedAt": prediction.generated_at.isoformat(),
            "source": "ai_predictive_engine",
        }

        if kafka_producer:
            try:
                await kafka_producer.send("alarm-events", value=event)
            except Exception as e:
                logger.error("predictive_alarm.kafka_error", error=str(e))
        # Also persist to ai_insights collection (handled by caller with db access)

    # -----------------------------------------------------------------------
    # WO-072: LLM trajectory assessment for non-linear patterns
    # -----------------------------------------------------------------------

    async def assess_non_linear_trajectory(
        self,
        device_id: str,
        metric: str,
        data_points: list,
        llm_provider,
        baseline: list,
    ) -> Optional[str]:
        """Use LLM to assess complex non-linear KPI trajectories."""
        if len(data_points) < 5:
            return None

        values = [
            dp.avg if hasattr(dp, "avg") else dp["avg"]
            for dp in data_points[-12:]
        ]
        summary = (
            f"Last 12 hourly values for {metric} on device {device_id}: "
            f"{[round(v, 2) for v in values]}"
        )

        if not llm_provider:
            return None
        if hasattr(llm_provider, "is_open") and llm_provider.is_open():
            return None

        try:
            response = await llm_provider.complete(
                prompt=(
                    f"{summary}\nIdentify if there is a non-linear pattern "
                    "(exponential growth, cyclical, step change). Respond in one sentence."
                ),
                max_tokens=100,
                temperature=0.1,
            )
            return response.content
        except Exception as e:
            logger.error(
                "trajectory_assessment.error", device_id=device_id, error=str(e)
            )
            return None


# ---------------------------------------------------------------------------
# WO-070: Prediction accuracy tracker
# ---------------------------------------------------------------------------

class PredictionTracker:
    def __init__(self):
        self._records: dict[str, PredictionRecord] = {}

    def register(self, prediction: PredictionResult) -> str:
        pid = str(_uuid.uuid4())
        self._records[pid] = PredictionRecord(
            prediction_id=pid,
            device_id=prediction.device_id,
            metric=prediction.metric,
            predicted_breach_at=prediction.predicted_breach_at,
            breach_threshold=prediction.breach_threshold,
            confidence=prediction.confidence,
            created_at=prediction.generated_at,
        )
        return pid

    def resolve(self, prediction_id: str, outcome: str) -> None:
        if record := self._records.get(prediction_id):
            record.outcome = outcome
            record.resolved_at = datetime.utcnow()

    def accuracy_summary(self) -> dict:
        total = len(self._records)
        if total == 0:
            return {"hit_rate": 0.0, "miss_rate": 0.0, "expired_rate": 0.0, "total": 0}
        hits = sum(1 for r in self._records.values() if r.outcome == "hit")
        misses = sum(1 for r in self._records.values() if r.outcome == "miss")
        expired = sum(1 for r in self._records.values() if r.outcome == "expired")
        return {
            "hit_rate": round(hits / total, 3),
            "miss_rate": round(misses / total, 3),
            "expired_rate": round(expired / total, 3),
            "total": total,
        }
