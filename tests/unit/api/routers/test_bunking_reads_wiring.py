"""The routes hand the narrowed reads the right year and campers (kindred#3198, code review on #3465).

`validate_bunking` swallows a failed prior-year read into a warning, so a
mis-wired call (the current year, another camper set) would silently switch the
level-regression check off with every other test green. These pin the wiring.
"""

from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from api.routers.scenarios import evaluate_score
from api.routers.validation import validate_bunking
from api.schemas import ValidateBunkingRequest

YEAR = 2026
SESSION = 1000010


def _assignment(person_cm_id: int, bunk_cm_id: int) -> SimpleNamespace:
    return SimpleNamespace(
        id=f"a{person_cm_id}",
        year=YEAR,
        is_manual=False,
        expand={
            "person": SimpleNamespace(cm_id=person_cm_id),
            "session": SimpleNamespace(cm_id=SESSION),
            "bunk": SimpleNamespace(cm_id=bunk_cm_id, name="G-4"),
        },
    )


class FakePB:
    """Every read answers [], except production assignments."""

    def collection(self, name: str) -> Any:
        rows = [_assignment(1000001, 501), _assignment(1000002, 502)] if name == "bunk_assignments" else []
        return SimpleNamespace(get_full_list=lambda batch=None, query_params=None: list(rows))


def _ctx() -> SimpleNamespace:
    return SimpleNamespace(
        session_pb_id="sess00000000001",
        session_cm_id=SESSION,
        session_name="Session 2",
        session_type="main",
        year=YEAR,
        related_session_ids=[SESSION],
        session_pb_id_filter='session = "sess00000000001"',
        session_relation_filter='session = "sess00000000001"',
        session_id_filter=f"session_id = {SESSION}",
    )


@pytest.mark.asyncio
async def test_check_bunking_reads_last_years_bunks_of_its_assigned_campers() -> None:
    pb = FakePB()
    history = AsyncMock(return_value=[])

    with (
        patch("api.routers.validation.pb", pb),
        patch("api.routers.validation.build_session_context", AsyncMock(return_value=_ctx())),
        patch("api.routers.validation.fetch_session_data_v2", AsyncMock(side_effect=RuntimeError("not under test"))),
        patch("api.routers.validation.fetch_prior_year_bunking", history),
        patch("api.routers.validation.BunkingValidator") as validator,
    ):
        validator.return_value.validate_bunking.return_value = MagicMock(model_dump=lambda: {})
        await validate_bunking(ValidateBunkingRequest(session_cm_id=SESSION, year=YEAR), user=MagicMock())

    history.assert_awaited_once()
    assert history.await_args is not None
    client, person_cm_ids, prior_year = history.await_args.args
    assert client is pb
    assert set(person_cm_ids) == {1000001, 1000002}
    assert prior_year == YEAR - 1


@pytest.mark.asyncio
@pytest.mark.parametrize("scenario_id", [None, "scen00000000001"])
async def test_the_score_is_worked_out_on_what_the_solver_is_given(scenario_id: str | None) -> None:
    """The solver's own input, last year's cabins included: a read of its own let the score drift from the solver."""
    pb = FakePB()
    solver_input = SimpleNamespace(last_year_unread=False)
    snapshot = AsyncMock(return_value=solver_input)
    evaluate = MagicMock()

    with (
        patch("api.routers.scenarios.pb", pb),
        patch("api.routers.scenarios.snapshot_session_input", snapshot),
        patch("api.routers.scenarios.current_settings", return_value="settings"),
        patch("api.routers.scenarios.evaluate_solver_input", evaluate),
    ):
        await evaluate_score(session_id=SESSION, year=YEAR, scenario_id=scenario_id, user=MagicMock())

    # All of it but the friend groups, which the score has no term for.
    snapshot.assert_awaited_once_with(pb, SESSION, YEAR, scenario_id, friend_groups=False)
    evaluate.assert_called_once_with(solver_input, "settings")
