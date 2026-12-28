"""OpenAI LLM provider implementation — WO-022.

Security note: OPENAI_API_KEY is read from environment and NEVER logged.
"""
import os
import time
import asyncio

import httpx
import structlog

from .base import BaseLlmProvider, LlmResponse

logger = structlog.get_logger()

_OPENAI_CHAT_URL = "https://api.openai.com/v1/chat/completions"
_DEFAULT_MODEL = "gpt-4o-mini"


class OpenAiProvider(BaseLlmProvider):
    """Calls the OpenAI Chat Completions API via httpx.AsyncClient."""

    def __init__(self, model: str = _DEFAULT_MODEL):
        self._model = model

    def provider_name(self) -> str:
        return "openai"

    async def complete(
        self,
        prompt: str,
        max_tokens: int = 1000,
        temperature: float = 0.3,
    ) -> LlmResponse:
        api_key = os.environ.get("OPENAI_API_KEY", "")
        # NEVER log the api_key value
        if not api_key:
            raise RuntimeError("OPENAI_API_KEY environment variable is not set")

        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        }
        payload = {
            "model": self._model,
            "messages": [{"role": "user", "content": prompt}],
            "max_tokens": max_tokens,
            "temperature": temperature,
        }

        t_start = time.monotonic()
        async with httpx.AsyncClient(timeout=60.0) as client:
            response = await self._post_with_retry(client, headers, payload)

        latency_ms = (time.monotonic() - t_start) * 1000.0
        data = response.json()

        content = data["choices"][0]["message"]["content"]
        tokens_used = data.get("usage", {}).get("total_tokens", 0)
        model_used = data.get("model", self._model)

        return LlmResponse(
            content=content,
            model=model_used,
            provider=self.provider_name(),
            tokens_used=tokens_used,
            latency_ms=latency_ms,
        )

    async def _post_with_retry(
        self,
        client: httpx.AsyncClient,
        headers: dict,
        payload: dict,
        max_retries: int = 3,
    ) -> httpx.Response:
        """POST with retry on 429 rate-limit, honouring Retry-After header."""
        for attempt in range(max_retries):
            response = await client.post(_OPENAI_CHAT_URL, headers=headers, json=payload)
            if response.status_code == 429:
                retry_after = float(response.headers.get("Retry-After", "5"))
                logger.warning(
                    "openai.rate_limited",
                    attempt=attempt + 1,
                    retry_after_secs=retry_after,
                )
                await asyncio.sleep(retry_after)
                continue
            response.raise_for_status()
            return response
        response.raise_for_status()
        return response  # unreachable but satisfies type checker
