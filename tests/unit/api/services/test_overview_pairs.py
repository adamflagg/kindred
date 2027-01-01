"""Overview's Session Details, with no session picked, counts a split and a merge the way Today does.

The figures come from Today's own functions (``match_prior_sessions``, ``pair_split_sessions``, ``count_campers_once``),
so these tests compare them with Today's rows for the same data, and pin that a plain link and a session with no link
produce no pair, so the page keeps its own figures for them. Any season Overview is set against pairs the same way.
"""

from datetime import date
from typing import Any
from unittest.mock import AsyncMock

import pytest

from api.services.overview_pairs_service import overview_pairs
from bunking.config.errors import DatabaseUnavailableError
from bunking.session_lineage import LineageRow
from tests.unit.api.conftest import create_mock_attendee, create_mock_session, wire_session_lineages
from tests.unit.api.services.test_today_service import (
    MERGE_2026,
    MERGE_2027,
    MERGE_BACK,
    MERGE_BOTH,
    MERGE_ROWS,
    REG_DATES,
    SPLIT_2026,
    SPLIT_2027,
    SPLIT_HELD_2026,
    SPLIT_HELD_2027,
    SPLIT_ROWS,
    _by_name,
    _fill,
    _held,
    _merge,
    _repo_for_fill,
    _summer,
)

LIVE = date(2026, 11, 21)  # registration day 10 of 2027: the season is live
OVER = date(2027, 9, 1)  # past the last summer session's start: Overview reads last year at its final


async def _pairs(
    *,
    prior: dict[int, Any] = SPLIT_2026,
    current: dict[int, Any] = SPLIT_2027,
    rows: Any = SPLIT_ROWS,
    held_prior: Any = SPLIT_HELD_2026,
    held_current: Any = SPLIT_HELD_2027,
    compare_year: int = 2026,
    today: date = LIVE,
    reg_dates: dict[int, dict[str, str]] = REG_DATES,
    also_prior: Any = (),
) -> Any:
    repo = _repo_for_fill([*_held(2026, prior, *held_prior), *also_prior], reg_dates)
    enrolled = {2027: _held(2027, current, *held_current), 2026: _held(2026, prior, *held_prior)}

    async def fetch_sessions(year: int, session_types: Any = None) -> dict[int, Any]:
        source = current if year == 2027 else prior
        return {k: v for k, v in source.items() if session_types is None or v.session_type in session_types}

    async def fetch_attendees_with_persons(year: int, **_: Any) -> list[Any]:
        return enrolled[year]

    repo.fetch_sessions = AsyncMock(side_effect=fetch_sessions)
    repo.fetch_attendees_with_persons = AsyncMock(side_effect=fetch_attendees_with_persons)
    wire_session_lineages(repo, {2026: prior, 2027: current}, rows)
    return await overview_pairs(repo, 2027, compare_year, today=today)


def _by_id(result: Any) -> dict[int, Any]:
    return {p.session_cm_id: p for p in result.pairs}


class TestSplit:
    @pytest.mark.asyncio
    async def test_the_parts_carry_the_figures_today_gives_them(self) -> None:
        today = _by_name(await _fill())
        pairs = _by_id(await _pairs())
        for name in ("Session 3 North", "Session 3 South"):
            row = today[name]
            pair = pairs[row.session_cm_id]
            assert (pair.prior, pair.compared_enrolled, pair.split_with) == (
                row.prior,
                row.compared_enrolled,
                row.split_with,
            )
        assert (today["Session 3 North"].prior, today["Session 3 North"].compared_enrolled) == (3, 4)
        assert pairs[9200032].lead_session_cm_id == 9200031  # the other part names the one that carries it
        assert pairs[9200031].lead_session_cm_id is None

    @pytest.mark.asyncio
    async def test_the_figures_are_the_same_once_the_season_is_over(self) -> None:
        """Past the season Overview reads last year at its final, as its cards do; the pair follows."""
        result = await _pairs(today=OVER)
        assert result.prior_basis == "final"
        north = _by_id(result)[9200031]
        assert (north.prior, north.compared_enrolled, north.split_with) == (3, 4, ["Session 3 South"])

    @pytest.mark.asyncio
    async def test_the_basis_says_it_was_read_at_the_same_day_while_the_season_is_live(self) -> None:
        assert (await _pairs()).prior_basis == "same_point"

    @pytest.mark.asyncio
    async def test_parts_that_each_kept_their_id_compare_one_by_one(self) -> None:
        """Both ids ran last year too, so no part reads as new and nothing is split."""
        prior = _summer(
            2026,
            (9200002, "Session 2", "06-21", "07-11"),
            (9200031, "Session 3 North", "07-12", "07-18"),
            (9200032, "Session 3 South", "07-19", "08-01"),
            (9200005, "Session 5", "08-02", "08-15"),
        )
        held = ((1000001, 9200002), (1000011, 9200031), (1000012, 9200032))
        assert _by_id(await _pairs(prior=prior, rows=(), held_prior=held)) == {}


class TestMerge:
    @pytest.mark.asyncio
    async def test_a_camper_in_both_halves_counts_once_as_on_today(self) -> None:
        today = _by_name(await _merge())["Session 6"]
        pair = _by_id(
            await _pairs(
                prior=MERGE_2026, current=MERGE_2027, rows=MERGE_ROWS, held_prior=MERGE_BOTH, held_current=MERGE_BACK
            )
        )[9200053]
        assert pair.prior == today.prior
        assert pair.prior == 3  # three campers in both halves, not six
        assert (pair.compared_enrolled, pair.split_with) == (None, None)

    @pytest.mark.asyncio
    async def test_a_move_between_the_halves_reads_as_it_does_on_today(self) -> None:
        """Left East before the day, joined West after it: one stretch in the program, so enrolled on the day."""
        moved = _held(2026, MERGE_2026, (1000009, 9200051), (1000009, 9200052))
        moved[0].status, moved[0].status_id, moved[0].enrollment_date = "cancelled", 32, "2025-11-15 18:00:00.000Z"
        moved[1].effective_date, moved[1].enrollment_date = "2026-02-01", "2026-02-01 18:00:00.000Z"
        today = _by_name(await _merge(pick=9200053, held_prior=(), also_prior=moved))["Session 6"]
        pair = _by_id(
            await _pairs(
                prior=MERGE_2026,
                current=MERGE_2027,
                rows=MERGE_ROWS,
                held_prior=(),
                held_current=MERGE_BACK,
                also_prior=moved,
            )
        )[9200053]
        assert today.prior == 1
        assert pair.prior == today.prior


class TestTheDayEnrolled:
    @pytest.mark.asyncio
    async def test_a_pair_counts_who_had_a_spot_by_the_day_not_who_had_applied(self) -> None:
        """2026's day 10 is Nov 22, 2025: one of Session 3's three was approved only after it."""
        held = _held(2026, SPLIT_2026, *SPLIT_HELD_2026)
        late = next(a for a in held if a.expand["session"].cm_id == 9200003)
        late.enrollment_date = "2025-12-01 18:00:00.000Z"
        assert _by_id(await _pairs(held_prior=(), also_prior=held))[9200031].prior == 2


class TestLeftAlone:
    @pytest.mark.asyncio
    async def test_a_plain_link_and_a_session_with_no_link_give_no_pair(self) -> None:
        ids = set(_by_id(await _pairs()))
        assert 9200002 not in ids  # Session 2 kept its id: one to one
        assert 9200005 not in ids  # Session 5 has no link

    @pytest.mark.asyncio
    async def test_a_season_beside_itself_has_no_pairs(self) -> None:
        result = await _pairs(compare_year=2027)
        assert (result.pairs, result.prior_basis) == ([], None)

    @pytest.mark.asyncio
    async def test_no_registration_dates_means_no_pairing(self) -> None:
        result = await _pairs(reg_dates={})
        assert (result.pairs, result.prior_basis) == ([], None)

    @pytest.mark.asyncio
    async def test_unreadable_registration_dates_fail_the_read(self) -> None:
        """No pairs would be an answer to keep: the browser and the server would hold it as "nothing is linked"."""
        repo = _repo_for_fill([], REG_DATES)
        repo.fetch_registration_dates = AsyncMock(side_effect=RuntimeError("config unavailable"))
        with pytest.raises(DatabaseUnavailableError):
            await overview_pairs(repo, 2027, 2026, today=LIVE)


# 2026's Session 2 holds two embedded sessions within its dates (one inside, one sharing its end) and Session 3 one.
# Nothing in 2027 matches them, so Today adds each into the session whose dates contain it.
FOLD_2026 = {
    **SPLIT_2026,
    9200022: create_mock_session(
        9200022, "Session 2a", year=2026, session_type="embedded", start_date="2026-06-28", end_date="2026-07-11"
    ),
    9200033: create_mock_session(
        9200033, "Session 3a", year=2026, session_type="embedded", start_date="2026-07-19", end_date="2026-08-01"
    ),
}
# Camper 1000001 is in Session 2 and its embedded 2a; Today adds the figures, so that camper counts in both
FOLD_HELD_2026 = (*SPLIT_HELD_2026, (1000001, 9200022), (1000003, 9200022), (1000004, 9200033))


class TestFold:
    @pytest.mark.asyncio
    async def test_a_row_carries_last_years_embedded_sessions_as_today_does(self) -> None:
        today = _by_name(await _fill(prior=FOLD_2026, held_prior=FOLD_HELD_2026))
        pairs = _by_id(await _pairs(prior=FOLD_2026, held_prior=FOLD_HELD_2026))
        for name in ("Session 2", "Session 3 North"):
            row, pair = today[name], pairs[today[name].session_cm_id]
            assert (pair.prior, pair.prior_parts) == (row.prior, row.prior_parts)
        assert today["Session 2"].prior == 4  # two in Session 2, two in 2a (one of them the same camper)
        assert pairs[9200002].folded_session_cm_ids == [9200022]
        assert pairs[9200031].folded_session_cm_ids == [9200033]

    @pytest.mark.asyncio
    async def test_the_figures_are_the_same_once_the_season_is_over(self) -> None:
        result = await _pairs(prior=FOLD_2026, held_prior=FOLD_HELD_2026, today=OVER)
        row = _by_id(result)[9200002]
        assert (row.prior, [(p.name, p.prior, p.folded) for p in row.prior_parts or []]) == (
            4,
            [("Session 2", 2, False), ("Session 2a", 2, True)],
        )

    @pytest.mark.asyncio
    async def test_a_session_with_nothing_folded_is_not_listed(self) -> None:
        assert _by_id(await _pairs()).get(9200002) is None

    @pytest.mark.asyncio
    async def test_a_session_this_year_matches_is_not_folded(self) -> None:
        """2026's 2a is the lineage of a 2027 session, so it is that session's own match, not an add."""
        current = {
            **SPLIT_2027,
            9200022: create_mock_session(
                9200022,
                "Session 2a",
                year=2027,
                session_type="embedded",
                start_date="2027-06-27",
                end_date="2027-07-10",
            ),
        }
        pairs = _by_id(await _pairs(prior=FOLD_2026, current=current, held_prior=FOLD_HELD_2026))
        assert pairs[9200031].folded_session_cm_ids == [9200033]
        assert 9200002 not in pairs

    @pytest.mark.asyncio
    async def test_a_merge_says_who_was_in_both(self) -> None:
        today = _by_name(await _merge())["Session 6"]
        pair = _by_id(
            await _pairs(
                prior=MERGE_2026, current=MERGE_2027, rows=MERGE_ROWS, held_prior=MERGE_BOTH, held_current=MERGE_BACK
            )
        )[9200053]
        assert pair.prior_parts == today.prior_parts
        assert pair.prior_parts is not None
        assert sum(p.prior for p in pair.prior_parts) == pair.prior  # the repeats line takes the three off


# The same 2027 beside 2025, two seasons back: Session 2 held an embedded 2a, and Session 3 later split in two. 2026 ran
# a 2a of its own, which 2027 does not.
REG_DATES_3 = {**REG_DATES, 2025: {"priority_reg_date": "2024-11-13"}}
OLDER_2025 = {
    **_summer(2025, (9200002, "Session 2", "06-22", "07-12"), (9200003, "Session 3", "07-13", "08-02")),
    9200022: create_mock_session(
        9200022, "Session 2a", year=2025, session_type="embedded", start_date="2025-06-29", end_date="2025-07-12"
    ),
}
OLDER_ROWS = (LineageRow(2025, 9200003, "SUM:three"), *SPLIT_ROWS[1:])


def _enrolled_2025(pid: int, sid: int, day: str = "2024-11-13") -> Any:
    record = create_mock_attendee(
        pid, sid, year=2025, gender="F", effective_date=day, enrollment_date=f"{day} 18:00:00.000Z"
    )
    record.expand["session"] = OLDER_2025[sid]
    return record


async def _older_pairs(today: date = LIVE, reg_dates: dict[int, dict[str, str]] = REG_DATES_3) -> Any:
    held = [
        *(_enrolled_2025(pid, 9200002) for pid in (1000001, 1000002)),
        *(_enrolled_2025(pid, 9200022) for pid in (1000002, 1000003, 1000004)),
        *(_enrolled_2025(pid, 9200003) for pid in (1000011, 1000012, 1000013)),
        _enrolled_2025(1000014, 9200003, "2025-03-01"),  # after registration day 10
    ]
    seasons = {2025: OLDER_2025, 2026: FOLD_2026, 2027: SPLIT_2027}
    enrolled = {
        2025: held,
        2026: _held(2026, FOLD_2026, *FOLD_HELD_2026),
        2027: _held(2027, SPLIT_2027, *SPLIT_HELD_2027),
    }
    repo = _repo_for_fill([], reg_dates)

    async def fetch_sessions(year: int, session_types: Any = None) -> dict[int, Any]:
        return {k: v for k, v in seasons[year].items() if session_types is None or v.session_type in session_types}

    repo.fetch_sessions = AsyncMock(side_effect=fetch_sessions)
    repo.fetch_attendees_with_persons = AsyncMock(side_effect=lambda year, **_: enrolled[year])
    repo.fetch_attendees_with_dates = AsyncMock(side_effect=lambda year, *_, **__: enrolled[year])
    wire_session_lineages(repo, seasons, OLDER_ROWS)
    return await overview_pairs(repo, 2027, 2025, today=today)


class TestAnOlderSeason:
    """Overview's Compare can pick any season, and each pairs as last year does (owner, 2026-12-22)."""

    @pytest.mark.asyncio
    async def test_it_is_that_season_and_not_last_years(self) -> None:
        result = await _older_pairs()
        assert (result.year, result.prior_year, result.prior_basis) == (2027, 2025, "same_point")

    @pytest.mark.asyncio
    async def test_a_split_counts_its_parts_together(self) -> None:
        pairs = _by_id(await _older_pairs())
        north = pairs[9200031]
        assert (north.prior, north.compared_enrolled, north.split_with) == (3, 4, ["Session 3 South"])
        assert pairs[9200032].lead_session_cm_id == 9200031

    @pytest.mark.asyncio
    async def test_an_embedded_session_this_year_does_not_run_is_added(self) -> None:
        two = _by_id(await _older_pairs())[9200002]
        assert (two.prior, two.folded_session_cm_ids) == (5, [9200022])
        assert [(p.name, p.prior, p.folded) for p in two.prior_parts] == [
            ("Session 2", 2, False),
            ("Session 2a", 3, True),
        ]

    @pytest.mark.asyncio
    async def test_after_the_season_it_reads_the_final(self) -> None:
        result = await _older_pairs(today=OVER)
        assert (result.prior_basis, _by_id(result)[9200031].prior) == ("final", 4)

    @pytest.mark.asyncio
    async def test_that_seasons_missing_dates_mean_no_pairing(self) -> None:
        result = await _older_pairs(reg_dates=REG_DATES)
        assert (result.prior_year, result.pairs, result.prior_basis) == (2025, [], None)
