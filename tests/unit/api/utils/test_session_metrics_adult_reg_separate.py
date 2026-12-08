"""OD-52 pin: Adult Reg (`family_adult`) shares the Family Camp LODGING board but
stays out of metrics.

This is a regression guard, not a red-first test: it passes on arrival and exists
so a later change cannot quietly fold Adult Reg into a metrics session-type set
or give it a weekend board of its own.
"""

from __future__ import annotations

from api.services import lodging_repository
from api.utils import session_metrics

_JOURNEY = "CAMPER_JOURNEY_SESSION_TYPES"


def _metrics_type_sets() -> dict[str, tuple[str, ...] | frozenset[str]]:
    return {
        name: value
        for name, value in vars(session_metrics).items()
        if name.endswith("_TYPES") and isinstance(value, tuple | frozenset) and name != _JOURNEY
    }


def test_the_discovery_finds_the_metrics_sets() -> None:
    assert "DISPLAY_SESSION_TYPES" in _metrics_type_sets()
    assert "SUMMER_PROGRAM_SESSION_TYPES" in _metrics_type_sets()


def test_no_metrics_session_type_set_includes_adult_reg() -> None:
    offenders = [name for name, types in _metrics_type_sets().items() if "family_adult" in types]
    assert offenders == []


def test_adult_reg_gets_no_weekend_board() -> None:
    assert lodging_repository.WEEKEND_SESSION_TYPES == ("family", "adult")
