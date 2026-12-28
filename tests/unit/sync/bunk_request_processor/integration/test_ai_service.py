"""Test-Driven Development for AI Service Wrapper

Tests the AI service abstraction for request parsing."""

import asyncio
import sys
from pathlib import Path
from unittest.mock import Mock

import pytest

# Add the parent directory to the path
test_dir = Path(__file__).resolve().parent
project_root = test_dir.parent.parent.parent.parent
sys.path.insert(0, str(project_root))

from bunking.sync.bunk_request_processor.integration.ai_service import (
    AIProvider,
    AIRequestContext,
    AIServiceConfig,
    ParsedResponse,
    TokenUsage,
)


class TestAIServiceConfig:
    """Test the AI service configuration"""

    def test_config_validation(self):
        """Test configuration validation"""
        # Invalid config should raise error
        with pytest.raises(ValueError):
            AIServiceConfig(
                provider="invalid",
                model="test",
                max_retries=-1,  # Invalid
                timeout=30,
            )

        # Valid config should work
        config = AIServiceConfig(provider="openai", model="gpt-4", max_retries=3, timeout=60)
        assert config.provider == "openai"


class TestAIProvider:
    """Test the abstract AI provider interface"""

    def test_provider_interface(self):
        """Test that provider interface is properly defined"""

        # Create a minimal concrete implementation
        class TestProvider(AIProvider):
            @property
            def name(self) -> str:
                return "test"

            async def parse_request(self, request_text: str, context: AIRequestContext) -> ParsedResponse:
                raise NotImplementedError

            async def disambiguate(self, parsed_request, context):
                raise NotImplementedError

            async def batch_parse_requests(self, requests: list[tuple[str, AIRequestContext]]) -> list[ParsedResponse]:
                raise NotImplementedError

            def get_token_usage(self) -> TokenUsage:
                raise NotImplementedError

            async def health_check(self) -> bool:
                raise NotImplementedError

        provider = TestProvider()

        # Should have required methods
        assert hasattr(provider, "parse_request")
        assert hasattr(provider, "batch_parse_requests")
        assert hasattr(provider, "get_token_usage")
        assert hasattr(provider, "health_check")
        assert hasattr(provider, "name")

        # Abstract methods should raise NotImplementedError
        with pytest.raises(NotImplementedError):
            asyncio.run(provider.parse_request("test", Mock()))


if __name__ == "__main__":
    pytest.main([__file__, "-v"])
