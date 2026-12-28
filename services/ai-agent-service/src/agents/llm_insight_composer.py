"""LLM prompt composition with statistical summaries — WO-067."""
from pathlib import Path
from typing import Optional
from datetime import datetime

from jinja2 import Environment, FileSystemLoader
import structlog

logger = structlog.get_logger()


class LlmInsightComposer:
    """Composes LLM prompts from statistical analysis results."""

    def __init__(self, templates_dir: Optional[str] = None):
        tdir = templates_dir or str(Path(__file__).parent / "templates")
        self._env = Environment(loader=FileSystemLoader(tdir), autoescape=True)

    def compose_behaviour_prompt(
        self,
        device_summary: dict,
        deviations: list,
        predictions: list,
        baseline_slots: int,
    ) -> str:
        """Compose a prompt for behaviour analysis insight generation."""
        try:
            template = self._env.get_template("behaviour_analysis_prompt.j2")
            return template.render(
                device=device_summary,
                deviations=deviations,
                predictions=predictions,
                baseline_slots=baseline_slots,
                generated_at=datetime.utcnow().isoformat(),
            )
        except Exception as e:
            logger.error("prompt_composer.error", error=str(e))
            return self._fallback_prompt(device_summary, deviations, predictions)

    def _fallback_prompt(
        self, device_summary: dict, deviations: list, predictions: list
    ) -> str:
        return (
            f"Analyse the following network device behaviour:\n"
            f"Device: {device_summary.get('deviceId', 'unknown')}\n"
            f"Deviations detected: {len(deviations)}\n"
            f"Predicted breaches: {len(predictions)}\n"
            f"Provide a concise technical insight in 2-3 sentences."
        )
