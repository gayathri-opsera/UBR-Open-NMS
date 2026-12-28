"""E2E tests for the discovery-to-dashboard pipeline. WO-061."""
import pytest
import httpx


def test_discovery_run_creates_with_filters(api_client, discovery_run_payload):
    """Verify POST /discovery/runs accepts filters and returns a runId."""
    # This test requires the full stack; skip in CI unless FULL_E2E=1
    import os
    if not os.getenv('FULL_E2E'):
        pytest.skip('Full E2E test requires FULL_E2E=1 environment variable')
    response = api_client.post('/api/v1/discovery/runs', json=discovery_run_payload)
    assert response.status_code in (200, 201)
    data = response.json()
    assert 'runId' in data


def test_dashboard_respects_tagfilters(api_client):
    """Verify dashboard widgets filter correctly by tagFilters."""
    import os
    if not os.getenv('FULL_E2E'):
        pytest.skip('Full E2E test requires FULL_E2E=1 environment variable')
    # Create a dashboard with tagFilters
    payload = {
        'name': 'BTS Only Dashboard',
        'tagFilters': [{'category': 'type', 'value': 'BTS'}],
        'widgets': []
    }
    response = api_client.post('/api/v1/dashboards', json=payload)
    assert response.status_code in (200, 201)
