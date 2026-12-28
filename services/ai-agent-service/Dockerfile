# ── ai-agent-service — WO-010 ────────────────────────────────────────────────
# Multi-stage Python/FastAPI container.
# Base: python:3.13-slim (matches WO-010 constraint: Python 3.13+).
# Follows the config-push-worker Dockerfile pattern for non-root user.
# Requirements installed via pyproject.toml in a separate layer for cache efficiency.
# ──────────────────────────────────────────────────────────────────────────────

# Stage 1: dependency installer
FROM python:3.13-slim AS deps
WORKDIR /build

# System packages needed at build time only
RUN apt-get update -qq && apt-get install -y --no-install-recommends \
      gcc libffi-dev && \
    rm -rf /var/lib/apt/lists/*

COPY pyproject.toml .
# Install production dependencies only (no dev extras)
RUN pip install --no-cache-dir --upgrade pip \
 && pip install --no-cache-dir .

# Stage 2: production runtime
FROM python:3.13-slim AS runtime
LABEL org.opencontainers.image.title="ubrnms/ai-agent-service"
LABEL org.opencontainers.image.description="UBR NMS AI Agent Service — REQ-08 (WO-010)"

WORKDIR /app

# Non-root user — matches config-push-worker Dockerfile pattern
RUN groupadd -r appgroup && useradd -r -g appgroup -d /app appuser

# Copy installed packages from deps stage
COPY --from=deps /usr/local/lib/python3.13/site-packages /usr/local/lib/python3.13/site-packages
COPY --from=deps /usr/local/bin /usr/local/bin

# Copy application source (src/ package only — no test code in production image)
COPY src ./src
COPY pyproject.toml .

RUN chown -R appuser:appgroup /app
USER appuser

EXPOSE 8095

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8095/healthz')" || exit 1

# Entry point: src.app:app (matches WO-010 AC2 pattern from report-service)
CMD ["uvicorn", "src.app:app", "--host", "0.0.0.0", "--port", "8095", "--workers", "2"]
