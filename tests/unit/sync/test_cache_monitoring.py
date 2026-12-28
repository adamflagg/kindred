#!/usr/bin/env python3
"""
Test cache monitoring and statistics functionality
"""

from unittest.mock import patch

import pytest

from bunking.sync.bunk_request_processor.data.cache import CacheManager


class TestCacheMonitoring:
    """Test cache monitoring functionality"""

    @pytest.fixture
    def cache_manager(self):
        """Create a cache manager with test configuration"""
        config = {
            "parse_cache_size": 100,
            "resolution_cache_size": 200,
            "disambiguation_cache_size": 50,
            "ttls": {
                "parse": 60,  # 1 minute for testing
                "resolution": 30,  # 30 seconds for testing
            },
        }
        return CacheManager(config)

    def test_cache_operations_tracked(self, cache_manager):
        """Test that cache operations are tracked in statistics"""
        # Initial state
        stats = cache_manager.get_stats()
        assert stats["total_hits"] == 0
        assert stats["total_misses"] == 0

        # Add some data
        cache_manager.set("test1", "value1", "parse")
        cache_manager.set("test2", "value2", "resolution")

        # Cache hits
        assert cache_manager.get("test1", "parse") == "value1"
        assert cache_manager.get("test2", "resolution") == "value2"

        # Cache miss
        assert cache_manager.get("test3", "parse") is None

        # Check updated stats
        stats = cache_manager.get_stats()
        assert stats["total_hits"] == 2
        assert stats["total_misses"] == 1
        assert stats["overall_hit_rate"] == 2 / 3

        # Check individual cache stats
        assert stats["caches"]["parse"]["hits"] == 1
        assert stats["caches"]["parse"]["misses"] == 1
        assert stats["caches"]["resolution"]["hits"] == 1
        assert stats["caches"]["resolution"]["misses"] == 0

    def test_cache_ttl_expiration(self, cache_manager):
        """Test that expired entries are tracked"""
        with patch("bunking.sync.bunk_request_processor.data.cache.cache_manager.time") as mock_time:
            # Initial time when entry is created
            mock_time.time.return_value = 1000.0

            # Set entry with 60 second TTL
            cache_manager.set("expire_me", "value", "parse", ttl=60)

            # Entry should still be valid
            result = cache_manager.get("expire_me", "parse")
            assert result == "value"

            # Advance time past TTL (61 seconds later)
            mock_time.time.return_value = 1061.0

            # Try to get - should be expired
            result = cache_manager.get("expire_me", "parse")
            assert result is None

            # Check expiration was tracked
            stats = cache_manager.get_stats()
            assert stats["caches"]["parse"]["expirations"] == 1

    def test_cache_eviction_tracking(self, cache_manager):
        """Test that evictions are tracked when cache is full"""
        # Use disambiguation cache which has small size (50)
        for i in range(60):
            cache_manager.set(f"key{i}", f"value{i}", "disambiguation")

        # Check evictions occurred
        stats = cache_manager.get_stats()
        assert stats["caches"]["disambiguation"]["evictions"] == 10  # 60 - 50
        assert stats["caches"]["disambiguation"]["size"] == 50

    def test_convenience_methods(self, cache_manager):
        """Test cache convenience methods"""
        # Test resolution caching
        cache_manager.cache_resolution("John Doe", 12345, 1234567, 2025, "resolved_person")

        result = cache_manager.get_cached_resolution("John Doe", 12345, 1234567, 2025)
        assert result == "resolved_person"


if __name__ == "__main__":
    pytest.main([__file__, "-v", "-s"])
