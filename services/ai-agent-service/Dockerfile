# ── ai-agent-service — WO-010 ────────────────────────────────────────────────
# Multi-stage Python/FastAPI container.
# Base: python:3.12-slim-bookworm (Debian Bookworm, minimal attack surface).
# Non-root execution for all production stages.
# Requirements installed in a separate layer for Docker layer-cache efficiency.
# ──────────────────────────────────────────────────────────────────────────────

# Stage 1: dependency installer
FROM python:3.12-slim-bookworm AS deps
WORKDIR /build

# System packages needed only at build time
RUN apt-get update -qq && apt-get install -y --no-install-recommends \
      gcc libffi-dev && \
    rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir --upgrade pip \
 && pip install --no-cache-dir -r requirements.txt

# Stage 2: production runtime
FROM python:3.12-slim-bookworm AS runtime
LABEL org.opencontainers.image.title="ubrnms/ai-agent-service"
LABEL org.opencontainers.image.description="UBR NMS AI Agent Service — REQ-10"

WORKDIR /app

# Non-root user
RUN groupadd -r appgroup && useradd -r -g appgroup -d /app appuser

# Copy installed packages from deps stage
COPY --from=deps /usr/local/lib/python3.12/site-packages /usr/local/lib/python3.12/site-packages
COPY --from=deps /usr/local/bin /usr/local/bin

# Copy application source
COPY app ./app
COPY main.py .

RUN chown -R appuser:appgroup /app
USER appuser

EXPOSE 8095

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8095/healthz')" || exit 1

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8095", "--workers", "2"]
