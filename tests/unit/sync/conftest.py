"""Shared fixtures for the sync unit tests."""

from collections.abc import Iterator
from unittest.mock import Mock

import pytest

from bunking.config import ConfigLoader


@pytest.fixture(autouse=True)
def config_without_pocketbase() -> Iterator[None]:
    """The orchestrator and the AI provider factory read AI settings through the shared ConfigLoader. Those come from
    the environment, but the loader signs in to PocketBase when it is first built. Give it a client that is down: the
    AI settings still work, and a test that reads a database setting gets an error, not a made-up value."""
    down = Mock()
    down.collection.side_effect = ConnectionError("unit tests have no PocketBase")
    with ConfigLoader.use(ConfigLoader(pb_client=down)):
        yield
