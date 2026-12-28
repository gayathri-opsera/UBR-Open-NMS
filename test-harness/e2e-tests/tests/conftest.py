"""Pytest configuration and fixtures for UBR NMS E2E tests.
WO-061: Discovery-to-dashboard pipeline integration test setup."""
import pytest
import httpx
import os
from typing import Generator

API_GATEWAY_URL = os.getenv('API_GATEWAY_URL', 'http://localhost:3000')
TEST_API_KEY = os.getenv('TEST_API_KEY', 'test-admin-key')

@pytest.fixture(scope='session')
def api_client() -> Generator[httpx.Client, None, None]:
    """HTTP client configured for the API gateway."""
    with httpx.Client(
        base_url=API_GATEWAY_URL,
        headers={'Authorization': f'Bearer {TEST_API_KEY}'},
        timeout=30.0,
    ) as client:
        yield client

@pytest.fixture(scope='session')
def admin_headers() -> dict:
    return {'Authorization': f'Bearer {TEST_API_KEY}', 'X-Role': 'admin'}

@pytest.fixture
def discovery_run_payload() -> dict:
    return {
        'scope': [{'cidr': '10.0.0.0/28'}],
        'protocol': 'SNMP_V2C',
        'community': 'public',
        'timeoutSeconds': 5,
        'filters': [
            {'field': 'sys_descr', 'operator': 'contains', 'value': 'cisco'}
        ]
    }
