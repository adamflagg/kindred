"""
ConnectionManager - Centralized PocketBase connection management.

Provides a singleton pattern for shared connections and factory method
for isolated connections when needed (e.g., concurrent operations).
"""

from __future__ import annotations

import os
import time
from dataclasses import dataclass
from typing import TYPE_CHECKING

from bunking.logging_config import get_logger
from bunking.sync.bunk_request_processor.data.pocketbase_wrapper import PocketBaseWrapper
from pocketbase import PocketBase

if TYPE_CHECKING:
    pass

logger = get_logger(__name__)


@dataclass
class ConnectionConfig:
    """Configuration for PocketBase connections."""

    url: str = "http://127.0.0.1:8090"
    admin_email: str | None = None
    admin_password: str | None = None
    use_wrapper: bool = True

    @classmethod
    def from_env(cls) -> ConnectionConfig:
        """Load configuration from environment variables."""
        return cls(
            url=os.environ.get("POCKETBASE_URL", "http://127.0.0.1:8090"),
            admin_email=os.environ.get("POCKETBASE_ADMIN_EMAIL"),
            admin_password=os.environ.get("POCKETBASE_ADMIN_PASSWORD"),
            use_wrapper=os.environ.get("POCKETBASE_USE_WRAPPER", "true").lower() in ("true", "1", "yes"),
        )


class ConnectionManager:
    """
    Manages PocketBase connections with singleton pattern.

    Usage:
        # Get shared connection (singleton)
        manager = ConnectionManager.get_instance()
        client = manager.get_client()

        # Create isolated connection (for concurrent ops)
        isolated = manager.create_isolated_client()

        # Reset singleton (for testing)
        ConnectionManager.reset()
    """

    _instance: ConnectionManager | None = None
    _lock_initialized: bool = False
    # Superuser tokens live 24h, but die early whenever the superuser's
    # tokenKey changes (its password was re-set, e.g. by a container that
    # re-sets it on start). Either way PocketBase refuses the dead token (401,
    # pocketbase/rbac/dead_token.go), so re-auth proactively (issue #1765). The
    # check runs when get_client() hands the shared client out, i.e. at the
    # start of each run: a rotation is picked up by the next run once the
    # auth is a minute old, but a run already holding the client is not
    # re-checked mid-run.
    _REAUTH_INTERVAL_SECONDS: float = 60

    def __init__(self, config: ConnectionConfig | None = None):
        """
        Initialize connection manager with config.

        Args:
            config: Connection configuration. Defaults to loading from environment.
        """
        self._config = config or ConnectionConfig.from_env()
        self._client: PocketBase | PocketBaseWrapper | None = None
        self._authed_at: float | None = None

    @classmethod
    def get_instance(cls, config: ConnectionConfig | None = None) -> ConnectionManager:
        """
        Get the singleton instance.

        Args:
            config: Optional config for first initialization only.

        Returns:
            The singleton ConnectionManager instance.
        """
        if cls._instance is None:
            cls._instance = cls(config)
        return cls._instance

    @classmethod
    def reset(cls) -> None:
        """Reset the singleton instance. Used for testing."""
        cls._instance = None

    def get_client(self) -> PocketBase | PocketBaseWrapper:
        """
        Get the shared PocketBase client, creating if needed.

        Refreshes the cached client's superuser token in place when it has
        gone stale, so long-lived processes don't silently lose auth.

        Returns:
            PocketBase client, optionally wrapped with PocketBaseWrapper.
        """
        if self._client is None:
            self._client = self._create_client()
            self._authed_at = time.monotonic()
        else:
            self._maybe_reauth()
        return self._client

    def _maybe_reauth(self) -> None:
        """
        Proactively refresh the cached client's token before it expires.

        Superuser tokens expire after 24h, and PocketBase answers an expired
        token with 200-and-empty-items (not 401) on rule-protected collections
        — indistinguishable from "row missing". The refresh must therefore be
        proactive; it cannot be triggered by detecting an auth error.
        """
        admin_email = self._config.admin_email
        admin_password = self._config.admin_password
        if not admin_email or not admin_password:
            return
        if self._authed_at is not None and time.monotonic() - self._authed_at < self._REAUTH_INTERVAL_SECONDS:
            return
        if self._client is None:
            return
        try:
            self._client.collection("_superusers").auth_with_password(admin_email, admin_password)
            self._authed_at = time.monotonic()
            logger.debug("Re-authenticated cached PocketBase client")
        except Exception as e:
            logger.warning(f"Re-authentication failed, keeping existing client: {e}")

    def create_isolated_client(self) -> PocketBase | PocketBaseWrapper:
        """
        Create a new isolated client (not cached).

        Use for operations that need independent connections,
        such as concurrent operations.

        Returns:
            New PocketBase client instance.
        """
        return self._create_client()

    def _create_client(self) -> PocketBase | PocketBaseWrapper:
        """
        Create and authenticate a PocketBase client.

        Returns:
            Authenticated PocketBase client.
        """
        pb = PocketBase(self._config.url)

        # Authenticate if credentials provided
        if self._config.admin_email and self._config.admin_password:
            self._authenticate(pb)

        # Wrap if configured
        if self._config.use_wrapper:
            return PocketBaseWrapper(pb)

        return pb

    def _authenticate(self, pb: PocketBase) -> None:
        """
        Authenticate with PocketBase using admin credentials.

        Uses PocketBase 0.23+ _superusers collection auth.

        Args:
            pb: PocketBase client to authenticate.
        """
        admin_email = self._config.admin_email
        admin_password = self._config.admin_password

        if not admin_email or not admin_password:
            logger.warning("Admin credentials not provided, skipping authentication")
            return

        try:
            pb.collection("_superusers").auth_with_password(admin_email, admin_password)
            logger.debug("Authenticated via _superusers collection")
        except Exception as e:
            logger.error(f"Authentication failed: {e}")
            raise
