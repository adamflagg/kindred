"""
ConfigLoader - Unified fast-fail configuration management.

Loads configuration from environment variables and PocketBase database.
Requires database access and properly populated config values.
No silent fallbacks - fails immediately on missing/invalid config.
"""

from __future__ import annotations

import os
import time
from collections.abc import Iterator
from contextlib import contextmanager
from typing import TYPE_CHECKING, Any, cast

from pocketbase.errors import ClientResponseError

from api.utils.pb_filters import pb_escape
from bunking.logging_config import get_logger
from pocketbase import PocketBase

from .errors import (
    DatabaseUnavailableError,
    MissingKeyError,
    UnknownKeyError,
    ValidationError,
)
from .schema import CONFIG_SCHEMA, get_all_required_keys
from .types import ConfigType

if TYPE_CHECKING:
    pass

logger = get_logger(__name__)


# OpenAI's named replacement for gpt-5-nano, which it shuts down on 2026-12-11. AI_MODEL overrides it.
DEFAULT_AI_MODEL = "gpt-6-luna"


class ConfigLoader:
    """
    Unified configuration loader with fast-fail behavior.

    Requires database access and properly populated config values.
    No silent fallbacks - fails immediately on missing/invalid config.

    Usage:
        # Initialize at application startup (validates all required keys)
        ConfigLoader.initialize(pocketbase_url="http://127.0.0.1:8090")

        # Get singleton instance
        loader = ConfigLoader.get_instance()

        # Typed accessors
        bonus = loader.get_int("constraint.age_spread.preferred_bonus")
        boost = loader.get_float("objective.mutual_request_boost")

        # Test substitution
        with ConfigLoader.use(mock_loader):
            # Tests run with mock
            pass
    """

    _instance: ConfigLoader | None = None
    _initialized: bool = False

    def __init__(
        self,
        pb_client: PocketBase | None = None,
        cache_ttl_seconds: int = 300,
        reauth_interval_seconds: int = 60,
    ):
        """
        Initialize the config loader.

        Args:
            pb_client: PocketBase client. If None, creates one from environment.
                Injected clients are never re-authenticated by the loader.
            cache_ttl_seconds: Cache TTL in seconds (default 5 minutes).
            reauth_interval_seconds: Re-authenticate the loader-owned client when
                its auth is older than this (default 1 minute: a token dies early
                whenever the superuser's tokenKey changes, and every read with a
                dead token is then refused, 401).
        """
        self._owns_client = pb_client is None
        self._reauth_interval = reauth_interval_seconds
        self._authed_at: float | None = None

        if pb_client is not None:
            self._pb = pb_client
        else:
            url = os.environ.get("POCKETBASE_URL", "http://127.0.0.1:8090")
            self._pb = PocketBase(url)
            self._authenticate()

        self._cache_ttl = cache_ttl_seconds
        self._cache: dict[str, tuple[Any, float]] = {}
        self._validated = False

    def _authenticate(self) -> None:
        """(Re-)authenticate the loader-owned client with env credentials."""
        email = os.environ.get("POCKETBASE_ADMIN_EMAIL", "admin@camp.local")
        password = os.environ.get("POCKETBASE_ADMIN_PASSWORD", "campbunking123")

        try:
            self._pb.collection("_superusers").auth_with_password(email, password)
            self._authed_at = time.monotonic()
        except Exception as e:
            # Log but don't fail yet - the previous token (if any) may still be
            # valid, and the next DB access retries authentication.
            logger.warning(f"Failed to authenticate with PocketBase: {e}")

    def _maybe_reauth(self) -> None:
        """
        Re-authenticate before DB access once the auth is older than the interval.

        Superuser tokens expire after 24h, and PocketBase answers an expired token
        with 200-and-empty-items (not 401) on rule-protected collections — which is
        indistinguishable from "row missing". The refresh must therefore be
        proactive; it cannot be triggered by detecting an auth error.
        """
        if not self._owns_client:
            return
        if self._authed_at is not None and time.monotonic() - self._authed_at < self._reauth_interval:
            return
        self._authenticate()

    @classmethod
    def initialize(
        cls,
        pocketbase_url: str | None = None,
        validate_on_init: bool = True,
        admin_email: str | None = None,
        admin_password: str | None = None,
    ) -> ConfigLoader:
        """
        Initialize the singleton ConfigLoader.

        Must be called once at application startup before any config access.
        Validates all required keys exist in database.

        Args:
            pocketbase_url: PocketBase server URL (defaults to env var)
            validate_on_init: If True, validates all required keys exist
            admin_email: Admin credentials (defaults to env var)
            admin_password: Admin credentials (defaults to env var)

        Returns:
            The initialized ConfigLoader instance

        Raises:
            ConfigError: If already initialized
            DatabaseUnavailableError: If database cannot be reached
            MissingKeyError: If required keys are missing
        """
        if cls._initialized:
            # Already initialized — skip full re-init but still run validation if requested.
            logger.debug("ConfigLoader already initialized, returning existing instance")
            if validate_on_init and cls._instance is not None:
                cls._instance._validate_all_required_keys()
            return cls._instance  # type: ignore

        # Set environment variables if provided
        if pocketbase_url:
            os.environ["POCKETBASE_URL"] = pocketbase_url
        if admin_email:
            os.environ["POCKETBASE_ADMIN_EMAIL"] = admin_email
        if admin_password:
            os.environ["POCKETBASE_ADMIN_PASSWORD"] = admin_password

        instance = cls()

        if validate_on_init:
            instance._validate_all_required_keys()

        cls._instance = instance
        cls._initialized = True
        logger.info("ConfigLoader initialized successfully")
        return instance

    @classmethod
    def get_instance(cls) -> ConfigLoader:
        """
        Get the singleton instance.

        Returns:
            The ConfigLoader instance

        Raises:
            ConfigError: If not initialized
        """
        if not cls._initialized or cls._instance is None:
            # Auto-initialize with defaults for backwards compatibility
            # This is expected behavior for CLI scripts that don't call initialize()
            logger.debug("ConfigLoader auto-initializing (no explicit initialize() call)")
            return cls.initialize(validate_on_init=False)
        return cls._instance

    @classmethod
    def forget_kept_values(cls) -> None:
        """Make the next read of every setting go to the database.

        Summer > Setup saves straight to PocketBase, which tells the API nothing: a value kept from before a
        save would otherwise be used for up to ``cache_ttl_seconds``. Call it before a run or a score.
        """
        if cls._instance is not None:
            cls._instance.clear_cache()

    @classmethod
    def reset(cls) -> None:
        """Reset singleton state. For testing only."""
        cls._instance = None
        cls._initialized = False

    @classmethod
    @contextmanager
    def use(cls, loader: ConfigLoader) -> Iterator[None]:
        """
        Temporarily replace the singleton with a custom loader.

        Useful for testing.

        Args:
            loader: The loader to use temporarily.
        """
        original = cls._instance
        original_initialized = cls._initialized
        cls._instance = loader
        cls._initialized = True
        try:
            yield
        finally:
            cls._instance = original
            cls._initialized = original_initialized

    def _validate_all_required_keys(self) -> None:
        """
        Validate all required config keys exist with valid values.

        Raises:
            DatabaseUnavailableError: If database cannot be reached
            ConfigError: If any required keys are missing or invalid
        """
        missing_keys: list[str] = []
        invalid_values: list[str] = []

        required_keys = get_all_required_keys()

        for key in required_keys:
            schema = CONFIG_SCHEMA[key]

            try:
                raw_value = self._query_database_raw(key)

                if raw_value is None:
                    missing_keys.append(key)
                    continue

                # Convert and validate
                try:
                    typed_value = self._convert_type(raw_value, schema.config_type)
                    error = schema.validate(typed_value)
                    if error:
                        invalid_values.append(f"{key}: {error}")
                except (ValueError, TypeError) as e:
                    invalid_values.append(f"{key}: type conversion failed - {e}")

            except DatabaseUnavailableError:
                raise
            except Exception as e:
                raise DatabaseUnavailableError(f"Database error while validating config key '{key}': {e}") from e

        if missing_keys or invalid_values:
            error_parts = []
            if missing_keys:
                error_parts.append(f"Missing required keys ({len(missing_keys)}): {missing_keys}")
            if invalid_values:
                error_parts.append(f"Invalid values ({len(invalid_values)}): {invalid_values}")

            if missing_keys:
                raise MissingKeyError("Configuration validation failed.\n" + "\n".join(error_parts))
            raise ValidationError("Configuration validation failed.\n" + "\n".join(error_parts))

        self._validated = True
        logger.info(f"Validated {len(required_keys)} required config keys")

    def _get_env_key(self, key: str) -> str:
        """Convert dot notation to environment variable name."""
        # objective.mutual_request_boost -> CONFIG_OBJECTIVE_MUTUAL_REQUEST_BOOST
        return "CONFIG_" + key.upper().replace(".", "_")

    def get(self, key: str) -> Any:
        """
        Get a configuration value.

        Args:
            key: Configuration key (e.g., "objective.mutual_request_boost")

        Returns:
            The typed configuration value

        Raises:
            UnknownKeyError: If key is not in schema
            MissingKeyError: If required key not in database
            ValidationError: If value fails validation
        """
        # Validate key is known
        if key not in CONFIG_SCHEMA:
            raise UnknownKeyError(f"Unknown config key: '{key}'")

        schema = CONFIG_SCHEMA[key]

        # Check environment first (highest priority override)
        env_key = self._get_env_key(key)
        env_value = os.environ.get(env_key)
        if env_value is not None:
            try:
                typed_value = self._convert_type(env_value, schema.config_type)
                return typed_value
            except (ValueError, TypeError) as e:
                raise ValidationError(f"Environment variable {env_key} has invalid type: {e}") from e

        # Check cache
        # One lookup, not two: another thread's run or score may empty the cache in between.
        if (kept := self._cache.get(key)) is not None:
            value, timestamp = kept
            if time.time() - timestamp < self._cache_ttl:
                return value

        # Query database
        try:
            raw_value = self._query_database_raw(key)
        except Exception as e:
            raise DatabaseUnavailableError(f"Database error fetching config key '{key}': {e}") from e

        # Handle missing values
        if raw_value is None:
            raise MissingKeyError(
                f"Required config key '{key}' not found in database. Run migrations or add key to config table."
            )

        # Convert and validate
        try:
            typed_value = self._convert_type(raw_value, schema.config_type)
        except (ValueError, TypeError) as e:
            raise ValidationError(f"Config key '{key}' has invalid type: {e}") from e

        error = schema.validate(typed_value)
        if error:
            raise ValidationError(f"Config key '{key}': {error}")

        # Cache and return
        self._cache[key] = (typed_value, time.time())
        return typed_value

    def get_int(self, key: str, default: int | None = None) -> int:
        """Get an integer config value."""
        try:
            return cast(int, self.get(key))
        except MissingKeyError, UnknownKeyError:
            if default is not None:
                return default
            raise

    def get_float(self, key: str, default: float | None = None) -> float:
        """Get a float config value."""
        try:
            return cast(float, self.get(key))
        except MissingKeyError, UnknownKeyError:
            if default is not None:
                return default
            raise

    def get_bool(self, key: str, default: bool | None = None) -> bool:
        """Get a boolean config value."""
        try:
            return cast(bool, self.get(key))
        except MissingKeyError, UnknownKeyError:
            if default is not None:
                return default
            raise

    def get_str(self, key: str, default: str | None = None) -> str:
        """Get a string config value."""
        try:
            return cast(str, self.get(key))
        except MissingKeyError, UnknownKeyError:
            if default is not None:
                return default
            raise

    def get_constraint(self, constraint_type: str, param: str, default: int | None = None) -> int:
        """
        Get a constraint parameter value.

        Args:
            constraint_type: Type of constraint (e.g., "age_spread").
            param: Parameter name (e.g., "penalty").
            default: Optional default value if key not found.

        Returns:
            Constraint value as integer.
        """
        key = f"constraint.{constraint_type}.{param}"
        return self.get_int(key, default=default)

    def get_soft_constraint_weight(self, constraint_name: str) -> int:
        """
        Get soft constraint weight value for the given constraint.

        All mapped keys are required in CONFIG_SCHEMA and seeded in the migration,
        so no default fallback is needed or allowed — missing keys fail loudly.

        Args:
            constraint_name: Name of the constraint (e.g., "age_spread").

        Returns:
            Constraint weight as integer.

        Raises:
            UnknownKeyError: If the resolved key is not in CONFIG_SCHEMA.
            MissingKeyError: If the required key is absent from the database.
        """
        # Every prior mapping has been collapsed to a constant (or deleted as an
        # orphan) across Phases 1-2. The mechanism is retained: any name falls
        # through to ``constraint.<name>.weight`` and fails loudly if absent.
        #   level_progression  - LEVEL_REGRESSION_PENALTY constant
        #   must_satisfy_one   - Stage 4 (#1379) hard MP constraint
        #   grade_spread       - hard MAX_UNIQUE_GRADES_PER_BUNK constant
        #   age_spread         - hard MAX_AGE_SPREAD_MONTHS constant
        #   age_grade_flow     - AGE_GRADE_FLOW_WEIGHT constant
        #   grade_cohesion     - orphan key, deleted (no consumer ever existed)
        weight_mappings: dict[str, str] = {}

        key = weight_mappings.get(constraint_name, f"constraint.{constraint_name}.weight")
        return self.get_int(key)

    def _query_database_raw(self, key: str) -> Any | None:
        """
        Query PocketBase for a config value.

        Args:
            key: The dot-notation config key

        Returns:
            The raw value from database, or None if not found
        """
        parts = key.split(".")

        if len(parts) == 1:
            category, subcategory, config_key = "general", None, parts[0]
        elif len(parts) == 2:
            category, subcategory, config_key = parts[0], None, parts[1]
        elif len(parts) == 3:
            category, subcategory, config_key = parts[0], parts[1], parts[2]
        else:
            category = parts[0]
            subcategory = "_".join(parts[1:-1])
            config_key = parts[-1]

        filter_str = f'category = "{pb_escape(category)}" && config_key = "{pb_escape(config_key)}"'
        if subcategory:
            filter_str += f' && subcategory = "{pb_escape(subcategory)}"'
        else:
            filter_str += ' && (subcategory = null || subcategory = "")'

        self._maybe_reauth()

        try:
            record = self._pb.collection("config").get_first_list_item(filter_str)
            return record.value
        except ClientResponseError as e:
            if e.status == 404:
                if self._owns_client and self._authed_at is None:
                    # We own this client but have NEVER authenticated (bad creds or
                    # PB down at startup). The rule-protected config collection
                    # answers an unauthenticated request with 200+empty, which
                    # get_first_list_item reports as 404 — indistinguishable from a
                    # genuine missing row. With no session we cannot trust that, so
                    # surface it as a DB failure rather than a masquerading
                    # MissingKeyError. (__init__ stays lazy; this only fires once a
                    # query is actually attempted.)
                    raise DatabaseUnavailableError(
                        f"PocketBase authentication never established; cannot "
                        f"distinguish a missing '{key}' from an unauthenticated "
                        f"empty result."
                    ) from e
                # Record genuinely not found
                return None
            # Auth/transport failures must NOT masquerade as a missing key —
            # callers wrap this into DatabaseUnavailableError.
            raise

    def _convert_type(self, value: Any, config_type: ConfigType) -> Any:
        """Convert a raw value to the specified type."""
        if config_type == ConfigType.INT:
            return int(value)
        elif config_type == ConfigType.FLOAT:
            return float(value)
        elif config_type == ConfigType.BOOL:
            if isinstance(value, bool):
                return value
            if isinstance(value, str):
                return value.lower() in ("true", "1", "yes", "on")
            return bool(value)
        elif config_type == ConfigType.STRING:
            return str(value)
        elif config_type == ConfigType.JSON:
            return value  # Already parsed from JSON
        else:
            return value

    def get_ai_config(self) -> dict[str, Any]:
        """
        Get AI provider/model/batching settings from environment.

        Returns the env-derived blob only. The PB-side AI config (97 rows under
        `category='ai'`) was retired in the AI Config (Unified) Phase 2
        cleanup — 78 rows were dead, 18 are hardcoded as module-level
        constants, and `ai.model` was an env-shadowed staff trap.

        Returns:
            Dict with `provider`, `api_key`, `model`, and `batch_processing` keys.
        """
        return {
            "provider": os.getenv("AI_PROVIDER") or "openai",
            "api_key": os.getenv("AI_API_KEY"),
            "model": os.getenv("AI_MODEL") or DEFAULT_AI_MODEL,
            "batch_processing": {"enabled": True, "batch_size": 10, "max_concurrent_batches": 3},
        }

    def invalidate_cache(self, key: str | None = None) -> None:
        """
        Invalidate cached values.

        Args:
            key: Specific key to invalidate, or None for all
        """
        if key is None:
            self._cache.clear()
        elif key in self._cache:
            del self._cache[key]

    def clear_cache(self) -> None:
        """Clear the configuration cache (alias for invalidate_cache)."""
        self._cache.clear()

    def reload(self) -> None:
        """Reload configuration from sources."""
        self.clear_cache()

    def update_config(self, key: str, value: str | int | float) -> None:
        """
        Update a configuration value in the database.

        Args:
            key: Dot-notation key (e.g., "objective.mutual_request_boost").
            value: New value to set.

        Raises:
            UnknownKeyError: If key is not in schema
            ValidationError: If value fails validation
        """
        # Validate key is known
        if key not in CONFIG_SCHEMA:
            raise UnknownKeyError(f"Unknown config key: '{key}'")

        schema = CONFIG_SCHEMA[key]

        # Validate value
        error = schema.validate(value)
        if error:
            raise ValidationError(f"Cannot update '{key}': {error}")

        parts = key.split(".")
        if len(parts) == 1:
            category, subcategory, config_key = "general", None, parts[0]
        elif len(parts) == 2:
            category, subcategory, config_key = parts[0], None, parts[1]
        elif len(parts) == 3:
            category, subcategory, config_key = parts[0], parts[1], parts[2]
        else:
            category = parts[0]
            subcategory = "_".join(parts[1:-1])
            config_key = parts[-1]

        filter_str = f'category = "{pb_escape(category)}" && config_key = "{pb_escape(config_key)}"'
        if subcategory:
            filter_str += f' && subcategory = "{pb_escape(subcategory)}"'
        else:
            filter_str += ' && (subcategory = null || subcategory = "")'

        self._maybe_reauth()

        record = self._pb.collection("config").get_first_list_item(filter_str)
        self._pb.collection("config").update(record.id, {"value": value})

        # Invalidate cache entry
        self.invalidate_cache(key)

        logger.info(f"Updated config '{key}' to '{value}'")

    def health_check(self) -> dict[str, Any]:
        """
        Perform a health check on configuration system.

        Returns:
            Dict with status, validation results, and any issues
        """
        result: dict[str, Any] = {
            "status": "healthy",
            "database_connected": False,
            "validated": self._validated,
            "cached_keys": len(self._cache),
            "issues": [],
        }

        # Check database connection. Refresh a stale token first: an expired token
        # makes get_list return 200+empty (no error), which would otherwise report
        # database_connected=True during the very token-expiry outage we guard against.
        try:
            self._maybe_reauth()
            self._pb.collection("config").get_list(page=1, per_page=1)
            result["database_connected"] = True
        except Exception as e:
            result["status"] = "unhealthy"
            result["issues"].append(f"Database connection failed: {e}")

        return result
