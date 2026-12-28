"""Anthropic LLM provider implementation — WO-022.

Security note: ANTHROPIC_API_KEY is read from environment and NEVER logged.
"""
import os
import time

import httpx
import structlog

from .base import BaseLlmProvider, LlmResponse

logger = structlog.get_logger()

_ANTHROPIC_MESSAGES_URL = "https://api.anthropic.com/v1/messages"
_DEFAULT_MODEL = "claude-3-haiku-20240307"
_ANTHROPIC_VERSION = "2023-06-01"


class AnthropicProvider(BaseLlmProvider):
    """Calls the Anthropic Messages API via httpx.AsyncClient."""

    def __init__(self, model: str = _DEFAULT_MODEL):
        self._model = model

    def provider_name(self) -> str:
        return "anthropic"

    async def complete(
        self,
        prompt: str,
        max_tokens: int = 1000,
        temperature: float = 0.3,
    ) -> LlmResponse:
        api_key = os.environ.get("ANTHROPIC_API_KEY", "")
        # NEVER log the api_key value
        if not api_key:
            raise RuntimeError("ANTHROPIC_API_KEY environment variable is not set")

        headers = {
            "x-api-key": api_key,
            "anthropic-version": _ANTHROPIC_VERSION,
            "Content-Type": "application/json",
        }
        payload = {
            "model": self._model,
            "max_tokens": max_tokens,
            "temperature": temperature,
            "messages": [{"role": "user", "content": prompt}],
        }

        t_start = time.monotonic()
        async with httpx.AsyncClient(timeout=60.0) as client:
            response = await client.post(_ANTHROPIC_MESSAGES_URL, headers=headers, json=payload)
            response.raise_for_status()

        latency_ms = (time.monotonic() - t_start) * 1000.0
        data = response.json()

        content = data["content"][0]["text"]
        input_tokens = data.get("usage", {}).get("input_tokens", 0)
        output_tokens = data.get("usage", {}).get("output_tokens", 0)
        tokens_used = input_tokens + output_tokens
        model_used = data.get("model", self._model)

        return LlmResponse(
            content=content,
            model=model_used,
            provider=self.provider_name(),
            tokens_used=tokens_used,
            latency_ms=latency_ms,
        )
