"""LLM provider factory — WO-022, updated for circuit breaker in WO-044."""
from .base import BaseLlmProvider
from .circuit_breaker import LlmCircuitBreaker

# Lazy imports to avoid importing unused provider SDKs at startup
_circuit_breakers: dict[str, LlmCircuitBreaker] = {}


def get_provider(name: str = "openai") -> BaseLlmProvider:
    """Return a BaseLlmProvider instance for *name*, wrapped with a circuit breaker.

    Supported names: 'openai', 'anthropic'.
    Defaults to OpenAI if the name is unrecognised.
    """
    from .openai_provider import OpenAiProvider
    from .anthropic_provider import AnthropicProvider

    provider: BaseLlmProvider
    if name == "anthropic":
        provider = AnthropicProvider()
    else:
        provider = OpenAiProvider()

    # Return a circuit-breaker-wrapped provider
    cb = _circuit_breakers.setdefault(name, LlmCircuitBreaker())
    return _CircuitBreakerWrappedProvider(provider, cb)


class _CircuitBreakerWrappedProvider(BaseLlmProvider):
    """Wraps a BaseLlmProvider with circuit-breaker failure tracking."""

    def __init__(self, inner: BaseLlmProvider, cb: LlmCircuitBreaker):
        self._inner = inner
        self._cb = cb

    def provider_name(self) -> str:
        return self._inner.provider_name()

    def is_open(self) -> bool:
        return self._cb.is_open()

    async def complete(self, prompt: str, max_tokens: int = 1000, temperature: float = 0.3):
        from .base import LlmResponse

        if self._cb.is_open():
            raise RuntimeError(
                f"Circuit breaker OPEN for provider '{self.provider_name()}' — refusing call"
            )
        try:
            result = await self._inner.complete(prompt, max_tokens=max_tokens, temperature=temperature)
            self._cb.record_success()
            return result
        except Exception:
            self._cb.record_failure()
            raise
