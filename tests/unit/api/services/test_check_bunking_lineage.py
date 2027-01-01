"""Check Bunking's level-regression check finds "the same session last year" through the session lineage.

The check compares a camper's bunk this year with last year's only when both are "the same session". That used to
mean the bare CampMinder session id was equal, which breaks both ways: a renamed session gets a new id (so its
returning campers were never compared), and CampMinder reuses an id for a different program (so campers were compared
against another program's cabins). `lineage_prior_sessions` asks the resolver instead, the same answer the solver's
prior-year read (`fetch_historical_bunking`) uses; a session that is not a lineage keeps the bare-id comparison, and so
does every session when the lineage cannot be read.

Fictional sessions (ids 9100001+), campers (5001+) and rows, built in-test.
"""

from __future__ import annotations

from dataclasses import dataclass
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from api.routers.validation import validate_bunking
from api.schemas import ValidateBunkingRequest
from api.services.bunking_reads import lineage_prior_sessions
from bunking.bunking_validator import BunkingValidator, HistoricalBunkingRecord
from bunking.session_lineage import LineageRow, SessionLineages

YEAR = 2026


def session(year: int, cm_id: int, session_type: str = "main") -> SimpleNamespace:
    return SimpleNamespace(
        year=year,
        cm_id=cm_id,
        name=f"Session {cm_id}",
        session_type=session_type,
        start_date=f"{year}-06-20",
        end_date=f"{year}-07-17",
        retired_at="",
    )


@dataclass
class Camper:
    campminder_id: str
    name: str
    grade: int | None = 6
    age: float | None = None
    gender: str | None = None


@dataclass
class Cabin:
    campminder_id: str
    name: str
    max_size: int = 12
    is_locked: bool = False
    gender: str = "M"


@dataclass
class Placement:
    person_cm_id: str
    bunk_cm_id: str
    session_cm_id: str | None = None


def check(
    current_session: int,
    last_year_session: int,
    prior_sessions: dict[int, frozenset[tuple[int, int]]] | None,
    last_year: int = YEAR - 1,
) -> Any:
    """One camper, in B-3 now, in B-5 last year: a regression whenever the two count as the same session."""
    validator: Any = BunkingValidator()  # duck-typed stand-ins, as tests/unit/test_bunking_validator.py uses
    return validator.validate_bunking(
        session=SimpleNamespace(campminder_id=str(current_session), name="Session A"),
        bunks=[Cabin("20005", "B-5"), Cabin("20003", "B-3")],
        assignments=[Placement("5001", "20003", str(current_session))],
        persons=[Camper("5001", "Emma Johnson")],
        requests=[],
        historical_bunking=[
            HistoricalBunkingRecord(person_cm_id=5001, bunk_name="B-5", year=last_year, session_cm_id=last_year_session)
        ],
        prior_sessions=prior_sessions,
    )


def compared(result: Any) -> int:
    return int(result.statistics.level_progression["returning_campers"])


def regressions(result: Any) -> int:
    return len([i for i in result.issues if i.type == "level_regression"])


# -- the four cases, resolver to validator ------------------------------------------------------------------------


def test_a_renamed_session_compares_with_last_years_bunk_under_the_old_id() -> None:
    resolver = SessionLineages(
        [LineageRow(2025, 9100001, "SUM:ALPHA"), LineageRow(2026, 9100002, "SUM:ALPHA")],
        [session(2025, 9100001), session(2026, 9100002)],
    )

    result = check(9100002, 9100001, lineage_prior_sessions(resolver, YEAR, [9100002]))

    assert compared(result) == 1
    assert regressions(result) == 1


def test_an_id_reused_by_a_different_program_no_longer_compares() -> None:
    # Last year the id was a quest; this year CampMinder gave it to a main session. Same bare id, different program.
    resolver = SessionLineages([], [session(2025, 9100001, "quest"), session(2026, 9100001, "main")])

    result = check(9100001, 9100001, lineage_prior_sessions(resolver, YEAR, [9100001]))

    assert compared(result) == 0
    assert regressions(result) == 0


def test_an_id_a_row_moves_to_another_lineage_no_longer_compares() -> None:
    resolver = SessionLineages(
        [LineageRow(2025, 9100001, "SUM:ALPHA"), LineageRow(2026, 9100001, "SUM:BETA")],
        [session(2025, 9100001), session(2026, 9100001)],
    )

    result = check(9100001, 9100001, lineage_prior_sessions(resolver, YEAR, [9100001]))

    assert compared(result) == 0


def test_a_session_with_no_lineage_row_keeps_the_bare_id_comparison() -> None:
    resolver = SessionLineages([], [session(2025, 9100001), session(2026, 9100001), session(2025, 9100002)])
    prior = lineage_prior_sessions(resolver, YEAR, [9100001])

    assert compared(check(9100001, 9100001, prior)) == 1
    assert regressions(check(9100001, 9100001, prior)) == 1
    assert compared(check(9100001, 9100002, prior)) == 0


def test_without_a_lineage_map_the_check_compares_bare_ids() -> None:
    assert compared(check(9100001, 9100001, None)) == 1
    assert regressions(check(9100001, 9100001, None)) == 1
    assert compared(check(9100002, 9100001, None)) == 0


def test_a_session_missing_from_the_map_compares_bare_ids() -> None:
    prior = {9100005: frozenset({(9100004, YEAR - 1)})}

    assert compared(check(9100001, 9100001, prior)) == 1
    assert compared(check(9100001, 9100004, prior)) == 0


def two_rows_last_year(prior_sessions: dict[int, frozenset[tuple[int, int]]] | None) -> Any:
    """One camper, in B-3 now; last year in B-5 of the session's prior and then in B-1 of another session (9100009)."""
    validator: Any = BunkingValidator()
    return validator.validate_bunking(
        session=SimpleNamespace(campminder_id="9100002", name="Session A"),
        bunks=[Cabin("20005", "B-5"), Cabin("20003", "B-3"), Cabin("20001", "B-1")],
        assignments=[Placement("5001", "20003", "9100002")],
        persons=[Camper("5001", "Emma Johnson")],
        requests=[],
        historical_bunking=[
            HistoricalBunkingRecord(person_cm_id=5001, bunk_name="B-5", year=YEAR - 1, session_cm_id=9100001),
            HistoricalBunkingRecord(person_cm_id=5001, bunk_name="B-1", year=YEAR - 1, session_cm_id=9100009),
        ],
        prior_sessions=prior_sessions,
    )


def test_a_camper_in_two_sessions_last_year_is_compared_with_the_same_sessions_row() -> None:
    # The other session's row comes last; it is not "the same session", so it must not hide the one that is.
    result = two_rows_last_year({9100002: frozenset({(9100001, YEAR - 1)})})

    assert compared(result) == 1
    assert regressions(result) == 1
    issue = next(i for i in result.issues if i.type == "level_regression")
    assert issue.details["prior_bunk"] == "B-5"


def test_a_prior_session_filed_in_another_year_compares() -> None:
    prior = {9100021: frozenset({(9100020, YEAR - 2)})}

    assert compared(check(9100021, 9100020, prior, last_year=YEAR - 2)) == 1
    assert compared(check(9100021, 9100020, prior, last_year=YEAR - 1)) == 0


# -- lineage_prior_sessions -----------------------------------------------------------------------------------------


def test_a_fold_type_session_is_left_to_the_bare_id_comparison() -> None:
    resolver = SessionLineages([], [session(2025, 9100003, "ag"), session(2026, 9100003, "ag")])

    assert lineage_prior_sessions(resolver, YEAR, [9100003]) == {}


def test_a_session_the_resolver_does_not_know_is_left_to_the_bare_id_comparison() -> None:
    assert lineage_prior_sessions(SessionLineages([], []), YEAR, [9100004]) == {}


def test_a_placeholder_compares_with_nothing() -> None:
    resolver = SessionLineages(
        [LineageRow(2025, 9100001, "SUM:ALPHA"), LineageRow(2026, 9100002, "SUM:ALPHA", role="placeholder")],
        [session(2025, 9100001), session(2026, 9100002)],
    )

    assert lineage_prior_sessions(resolver, YEAR, [9100002]) == {9100002: frozenset()}


def test_every_part_of_last_years_program_is_the_same_session() -> None:
    resolver = SessionLineages(
        [
            LineageRow(2025, 9100010, "TLI:leaders", role="part"),
            LineageRow(2025, 9100011, "TLI:leaders", role="part"),
            LineageRow(2026, 9100012, "TLI:leaders"),
        ],
        [session(2025, 9100010, "tli"), session(2025, 9100011, "tli"), session(2026, 9100012, "tli")],
    )

    assert lineage_prior_sessions(resolver, YEAR, [9100012]) == {9100012: frozenset({(9100010, 2025), (9100011, 2025)})}


def test_a_retreat_filed_a_season_late_pairs_with_its_own_year() -> None:
    resolver = SessionLineages(
        [LineageRow(2024, 9100020, "TWR:retreat"), LineageRow(2026, 9100021, "TWR:retreat", lineage_season=2025)],
        [session(2024, 9100020, "teen"), session(2026, 9100021, "teen")],
    )

    assert lineage_prior_sessions(resolver, YEAR, [9100021]) == {9100021: frozenset({(9100020, 2024)})}


# -- the route ------------------------------------------------------------------------------------------------------

SESSION = 9100002


class FakePB:
    """Every read answers [], except this year's production assignments (two campers in SESSION)."""

    def collection(self, name: str) -> Any:
        rows = (
            [
                SimpleNamespace(
                    id=f"a{cm}",
                    year=YEAR,
                    is_manual=False,
                    expand={
                        "person": SimpleNamespace(cm_id=cm),
                        "session": SimpleNamespace(cm_id=SESSION),
                        "bunk": SimpleNamespace(cm_id=501, name="G-4"),
                    },
                )
                for cm in (5001, 5002)
            ]
            if name == "bunk_assignments"
            else []
        )
        return SimpleNamespace(get_full_list=lambda batch=None, query_params=None: list(rows))


def _ctx() -> SimpleNamespace:
    return SimpleNamespace(
        session_pb_id="sess00000000001",
        session_cm_id=SESSION,
        session_name="Session A",
        session_type="main",
        year=YEAR,
        related_session_ids=[SESSION],
        session_pb_id_filter='session = "sess00000000001"',
        session_relation_filter='session = "sess00000000001"',
        session_id_filter=f"session_id = {SESSION}",
    )


async def _run(lineages: AsyncMock, history: AsyncMock) -> MagicMock:
    with (
        patch("api.routers.validation.pb", FakePB()),
        patch("api.routers.validation.build_session_context", AsyncMock(return_value=_ctx())),
        patch("api.routers.validation.fetch_session_data_v2", AsyncMock(side_effect=RuntimeError("not under test"))),
        patch("api.routers.validation.load_session_lineages", lineages),
        patch("api.routers.validation.fetch_prior_year_bunking", history),
        patch("api.routers.validation.BunkingValidator") as validator,
    ):
        validator.return_value.validate_bunking.return_value = MagicMock(model_dump=lambda: {})
        await validate_bunking(ValidateBunkingRequest(session_cm_id=SESSION, year=YEAR), user=MagicMock())
    validate: MagicMock = validator.return_value.validate_bunking
    return validate


@pytest.mark.asyncio
async def test_check_bunking_hands_the_validator_the_lineages_prior_sessions() -> None:
    resolver = SessionLineages(
        [LineageRow(2025, 9100001, "SUM:ALPHA"), LineageRow(2026, SESSION, "SUM:ALPHA")],
        [session(2025, 9100001), session(2026, SESSION)],
    )
    history = AsyncMock(return_value=[])

    validate = await _run(AsyncMock(return_value=resolver), history)

    assert validate.call_args.kwargs["prior_sessions"] == {SESSION: frozenset({(9100001, 2025)})}
    history.assert_awaited_once()


@pytest.mark.asyncio
async def test_a_failed_lineage_read_falls_back_to_the_bare_id_comparison(caplog: pytest.LogCaptureFixture) -> None:
    last_year = [HistoricalBunkingRecord(person_cm_id=5001, bunk_name="G-5", year=YEAR - 1, session_cm_id=SESSION)]
    history = AsyncMock(return_value=last_year)

    validate = await _run(AsyncMock(side_effect=RuntimeError("lineage table unreadable")), history)

    assert validate.call_args.kwargs["prior_sessions"] is None
    assert validate.call_args.kwargs["historical_bunking"] == last_year
    assert history.await_args is not None
    assert history.await_args.args[2] == YEAR - 1


@pytest.mark.asyncio
async def test_a_prior_session_filed_in_another_year_is_read_from_that_year_and_only_its_rows_kept() -> None:
    resolver = SessionLineages(
        [LineageRow(2024, 9100020, "TWR:retreat"), LineageRow(2026, SESSION, "TWR:retreat", lineage_season=2025)],
        [session(2024, 9100020, "teen"), session(2026, SESSION, "teen")],
    )
    last_year = [HistoricalBunkingRecord(person_cm_id=5001, bunk_name="G-2", year=2025, session_cm_id=9100030)]
    filed_earlier = [
        HistoricalBunkingRecord(person_cm_id=5001, bunk_name="G-5", year=2024, session_cm_id=9100020),
        HistoricalBunkingRecord(person_cm_id=5002, bunk_name="G-6", year=2024, session_cm_id=9100031),
    ]

    async def by_year(_client: Any, _campers: Any, year: int) -> list[HistoricalBunkingRecord]:
        return {2025: last_year, 2024: filed_earlier}.get(year, [])

    history = AsyncMock(side_effect=by_year)

    validate = await _run(AsyncMock(return_value=resolver), history)

    assert sorted(call.args[2] for call in history.await_args_list) == [2024, 2025]
    # Last year's rows first, as before; the other year's rows of the prior session after them, so a camper's last
    # row (the one the check keeps) is the lineage's prior session.
    assert validate.call_args.kwargs["historical_bunking"] == [*last_year, filed_earlier[0]]


@pytest.mark.asyncio
async def test_a_failed_read_of_another_year_leaves_no_half_read_history() -> None:
    # The result says that nobody was checked for moving down a cabin level, so no row may reach that check.
    resolver = SessionLineages(
        [LineageRow(2024, 9100020, "TWR:retreat"), LineageRow(2026, SESSION, "TWR:retreat", lineage_season=2025)],
        [session(2024, 9100020, "teen"), session(2026, SESSION, "teen")],
    )
    last_year = [HistoricalBunkingRecord(person_cm_id=5001, bunk_name="G-5", year=2025, session_cm_id=SESSION)]

    async def by_year(_client: Any, _campers: Any, year: int) -> list[HistoricalBunkingRecord]:
        if year == 2024:
            raise RuntimeError("read timed out")
        return last_year

    validate = await _run(AsyncMock(return_value=resolver), AsyncMock(side_effect=by_year))

    assert not validate.call_args.kwargs["historical_bunking"]
    assert validate.return_value.last_year_unread is True


@pytest.mark.asyncio
async def test_last_years_parts_reach_the_validator_in_the_resolvers_order() -> None:
    # A camper in both parts of last year's program is compared with the later part, as the solver's read does
    # (`fetch_historical_bunking`), whatever order PocketBase returns the rows in.
    resolver = SessionLineages(
        [
            LineageRow(2025, 9100010, "TLI:leaders", role="part"),
            LineageRow(2025, 9100011, "TLI:leaders", role="part"),
            LineageRow(2026, SESSION, "TLI:leaders"),
        ],
        [
            SimpleNamespace(**{**vars(session(2025, 9100010, "tli")), "start_date": "2025-06-20"}),
            SimpleNamespace(**{**vars(session(2025, 9100011, "tli")), "start_date": "2025-07-20"}),
            session(2026, SESSION, "tli"),
        ],
    )
    later_part = HistoricalBunkingRecord(person_cm_id=5001, bunk_name="G-3", year=2025, session_cm_id=9100011)
    earlier_part = HistoricalBunkingRecord(person_cm_id=5001, bunk_name="G-5", year=2025, session_cm_id=9100010)
    history = AsyncMock(return_value=[later_part, earlier_part])

    validate = await _run(AsyncMock(return_value=resolver), history)

    assert validate.call_args.kwargs["historical_bunking"] == [earlier_part, later_part]


@pytest.mark.asyncio
async def test_a_row_from_another_year_reaches_only_campers_whose_session_it_is_the_prior_of() -> None:
    # SESSION is not a lineage (no row, kept by bare id). Another year's rows are read for a lineage prior only, so a
    # camper in SESSION never gets one, even when CampMinder reused SESSION's id for that older prior session.
    resolver = SessionLineages(
        [LineageRow(2024, SESSION, "TWR:retreat"), LineageRow(2026, 9100021, "TWR:retreat", lineage_season=2025)],
        [session(2024, SESSION, "teen"), session(2026, 9100021, "teen"), session(2026, SESSION, "ag")],
    )
    filed_earlier = [HistoricalBunkingRecord(person_cm_id=5001, bunk_name="G-5", year=2024, session_cm_id=SESSION)]

    async def by_year(_client: Any, _campers: Any, year: int) -> list[HistoricalBunkingRecord]:
        return {2024: filed_earlier}.get(year, [])

    with patch("api.routers.validation.lineage_prior_sessions", return_value={9100021: frozenset({(SESSION, 2024)})}):
        validate = await _run(AsyncMock(return_value=resolver), AsyncMock(side_effect=by_year))

    assert validate.call_args.kwargs["historical_bunking"] in (None, [])


async def _check(history: AsyncMock, solver_read: AsyncMock) -> dict[str, Any]:
    """Check Bunking's own answer, with the real validator."""
    with (
        patch("api.routers.validation.pb", FakePB()),
        patch("api.routers.validation.build_session_context", AsyncMock(return_value=_ctx())),
        patch("api.routers.validation.fetch_session_data_v2", solver_read),
        patch("api.routers.validation.prepare_direct_solver_input", MagicMock()),
        patch("api.routers.validation.ConfigLoader", MagicMock()),
        patch(
            "api.routers.validation.validate_impossibility",
            MagicMock(return_value=SimpleNamespace(flat=[], mp_campers_entirely_impossible=[])),
        ),
        patch("api.routers.validation.load_session_lineages", AsyncMock(return_value=SessionLineages([], []))),
        patch("api.routers.validation.fetch_prior_year_bunking", history),
    ):
        return await validate_bunking(ValidateBunkingRequest(session_cm_id=SESSION, year=YEAR), user=MagicMock())


READS = AsyncMock(return_value=[])
SOLVER_READS = AsyncMock(return_value=([], [], [], [], []))
FAILS = AsyncMock(side_effect=RuntimeError("read timed out"))


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("history", "solver_read", "unread"),
    [
        (READS, SOLVER_READS, (False, False)),
        (FAILS, SOLVER_READS, (True, False)),
        (READS, FAILS, (False, True)),
    ],
    ids=["both read", "last year's cabins failed", "the impossible requests failed"],
)
async def test_check_bunking_says_which_read_failed_and_still_answers(
    history: AsyncMock, solver_read: AsyncMock, unread: tuple[bool, bool]
) -> None:
    result = await _check(history, solver_read)

    assert (result["last_year_unread"], result["impossible_unread"]) == unread
    assert result["statistics"]["total_campers"] is not None
    # Not an issue of the plan: the counts and the worst-first order are made from those.
    assert not [issue for issue in result["issues"] if "unread" in issue["type"]]
