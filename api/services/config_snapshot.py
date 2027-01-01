"""The settings a solver run is given, as they are stored with the run.

Summer > Debug shows them, and compares those of two runs to say whether the runs can be compared. They come from
the copy the run solves with: the settings in the database can change while it runs.
"""

from typing import Any

from bunking.config import ConfigLoader, snapshot_config


def _as_stored(value: Any) -> str:
    """The text of a value: a whole number without ``.0``, as in the database and in every run stored so far."""
    return str(int(value)) if isinstance(value, float) and value.is_integer() else str(value)


def record_settings(config: ConfigLoader) -> dict[str, str]:
    """Every setting in ``config``, by its dotted key."""
    return {key: _as_stored(value) for key, value in snapshot_config(config).items()}
