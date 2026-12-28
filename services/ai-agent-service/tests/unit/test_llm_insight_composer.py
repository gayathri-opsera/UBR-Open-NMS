"""Unit tests for LlmInsightComposer — WO-067."""
import pytest
import os
import tempfile

import sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '../../'))

from src.agents.llm_insight_composer import LlmInsightComposer


def test_compose_uses_template_when_available():
    """compose_behaviour_prompt uses the Jinja2 template when it exists."""
    # Use the real templates directory which has the .j2 file
    templates_dir = os.path.join(
        os.path.dirname(__file__), '../../src/agents/templates'
    )
    composer = LlmInsightComposer(templates_dir=templates_dir)
    device = {"deviceId": "dev-001", "serialNumber": "SN123", "site": "Site-A"}
    result = composer.compose_behaviour_prompt(
        device_summary=device,
        deviations=[],
        predictions=[],
        baseline_slots=48,
    )
    assert "dev-001" in result
    assert "Site-A" in result
    assert "baseline" in result.lower() or "48" in result


def test_compose_falls_back_when_template_missing():
    """compose_behaviour_prompt uses fallback when templates dir is invalid."""
    composer = LlmInsightComposer(templates_dir="/nonexistent/path/templates")
    device = {"deviceId": "dev-fallback"}
    result = composer.compose_behaviour_prompt(
        device_summary=device,
        deviations=[],
        predictions=[],
        baseline_slots=0,
    )
    assert "dev-fallback" in result
    assert len(result) > 10


def test_compose_includes_device_id_in_output():
    """Device ID must appear in the composed prompt regardless of path."""
    templates_dir = os.path.join(
        os.path.dirname(__file__), '../../src/agents/templates'
    )
    composer = LlmInsightComposer(templates_dir=templates_dir)
    device_id = "unique-device-xyz-999"
    result = composer.compose_behaviour_prompt(
        device_summary={"deviceId": device_id},
        deviations=[],
        predictions=[],
        baseline_slots=10,
    )
    assert device_id in result
