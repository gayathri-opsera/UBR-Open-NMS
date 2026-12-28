from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Any


@dataclass
class LlmResponse:
    content: str
    model: str
    provider: str
    tokens_used: int
    latency_ms: float


class BaseLlmProvider(ABC):
    @abstractmethod
    async def complete(self, prompt: str, max_tokens: int = 1000, temperature: float = 0.3) -> LlmResponse: ...

    @abstractmethod
    def provider_name(self) -> str: ...
