"""Analytics Today (#3207 PR 8): Session fill and Recent sign-ups.

Owner rulings this pins (2026-10-14 and 2026-10-15 ~22:00 PT):
- Session fill lists this year's sessions only (#14: a session not offered this year is not drawn), each
  compared with its own match last year (#15: matched by its session lineage, teens by program), so
  the fill total compares only matched sessions. The prior-year figure per matched session lives in one
  function, ``prior_figure_for_session``.
- PR 8b, the embedded add (#15, #50, #51): a prior-year embedded session with no match this year folds, by
  dates, into the prior-year figure of the main session that contains it (shared start or end included).
  Forecast reads the same rule (``season_pairing.py``, test_forecast_comparison.py). A single-session headline counts the folded campers once (#51).
- Every comparison is "vs same point last year" while the season is live (decision 7): registered by that
  day and not cancelled by it.
- Recent sign-ups (decision 40, decision 37): the last 7 days by Enrolled on (``enrollment_date`` as a
  camp-time day), one line per camper per day, newest first, at most 6 lines.
"""

from collections.abc import Sequence
from datetime import date
from typing import Any, ClassVar
from unittest.mock import AsyncMock, MagicMock

import pytest

from api.schemas.session_availability import (
    AGSessionAvailability,
    GenderAvailability,
    SessionAvailability,
    SessionAvailabilityResponse,
    TeenSessionAvailability,
)
from api.services.season_pairing import (
    REPEATS_NAME,
    count_campers_once,
    count_prior_by_session,
    fold_embedded_sessions,
    match_prior_sessions,
    prior_breakdown,
    prior_figure_for_program,
    prior_figure_for_session,
)
from api.services.today_service import (
    TodayService,
    build_recent_lines,
    build_session_fill_rows,
    count_waitlist_joins,
)
from api.utils.session_metrics import Picked, SessionLength
from bunking.session_lineage import LineageRow, SessionLineages
from tests.unit.api.conftest import (
    create_mock_attendee,
    create_mock_session,
    create_mock_status_history,
    wire_session_lineages,
)

# ---------------------------------------------------------------------------
# Factories
# ---------------------------------------------------------------------------


def _prior_2026() -> dict[int, Any]:
    """2026: Starter Camp 1 and 2, Session 2 with an AG cabin, Session 2b, a quest and SCIT/TLI."""
    return {
        1000101: create_mock_session(
            1000101,
            "Starter Camp 1",
            year=2026,
            session_type="embedded",
            start_date="2026-06-14",
            end_date="2026-06-20",
        ),
        1000102: create_mock_session(
            1000102,
            "Starter Camp 2",
            year=2026,
            session_type="embedded",
            start_date="2026-06-21",
            end_date="2026-06-27",
        ),
        1000200: create_mock_session(1000200, "Session 2", year=2026, start_date="2026-06-21", end_date="2026-07-11"),
        1000201: create_mock_session(
            1000201,
            "Session 2 AG",
            year=2026,
            session_type="ag",
            parent_id=1000200,
            start_date="2026-06-21",
            end_date="2026-07-11",
        ),
        1000202: create_mock_session(
            1000202, "Session 2b", year=2026, session_type="embedded", start_date="2026-07-05", end_date="2026-07-11"
        ),
        1000401: create_mock_session(
            1000401, "Quest 1", year=2026, session_type="quest", start_date="2026-06-14", end_date="2026-06-27"
        ),
        1000501: create_mock_session(
            1000501, "CIT", year=2026, session_type="scit", start_date="2026-06-14", end_date="2026-07-25"
        ),
        1000502: create_mock_session(
            1000502, "SIT", year=2026, session_type="scit", start_date="2026-06-14", end_date="2026-07-25"
        ),
    }


def _current_2027() -> dict[int, Any]:
    """2027: Starter Camp (new id, no number), Session 2 (same id) with its AG cabin, Quest 1, SCIT."""
    return {
        1000901: create_mock_session(
            1000901, "Starter Camp", year=2027, session_type="embedded", start_date="2027-06-13", end_date="2027-06-19"
        ),
        1000200: create_mock_session(1000200, "Session 2", year=2027, start_date="2027-06-20", end_date="2027-07-10"),
        1000211: create_mock_session(
            1000211,
            "Session 2 AG",
            year=2027,
            session_type="ag",
            parent_id=1000200,
            start_date="2027-06-20",
            end_date="2027-07-10",
        ),
        1000401: create_mock_session(
            1000401, "Quest 1", year=2027, session_type="quest", start_date="2027-06-13", end_date="2027-06-26"
        ),
        1000501: create_mock_session(
            1000501, "CIT", year=2027, session_type="scit", start_date="2027-06-13", end_date="2027-07-24"
        ),
    }


def _gender(enrolled: int, waitlisted: int = 0) -> GenderAvailability:
    return GenderAvailability(enrolled=enrolled, waitlisted=waitlisted)


def _availability_2027() -> SessionAvailabilityResponse:
    return SessionAvailabilityResponse(
        sessions=[
            SessionAvailability(
                session_cm_id=1000200,
                session_name="Session 2",
                session_type="main",
                max=288,
                girls=_gender(134, 10),
                boys=_gender(131, 16),
            ),
            SessionAvailability(
                session_cm_id=1000901,
                session_name="Starter Camp",
                session_type="embedded",
                max=108,
                girls=_gender(51, 2),
                boys=_gender(47, 4),
            ),
            SessionAvailability(
                session_cm_id=1000401,
                session_name="Quest 1",
                session_type="quest",
                max=24,
                girls=_gender(11),
                boys=_gender(11, 3),
            ),
        ],
        ag_sessions=[
            AGSessionAvailability(
                session_cm_id=1000211,
                session_name="Session 2 AG",
                parent_session_name="Session 2",
                enrolled=12,
                waitlisted=2,
                max=12,
            )
        ],
        teen_sessions=[
            TeenSessionAvailability(session_name="SCIT", session_type="scit", enrolled=38, waitlisted=4, max=40)
        ],
        limited_threshold=95,
    )


# Prior counts keyed (session cm_id, gender): F, M, or "" for anyone else.
PRIOR_COUNTS: dict[tuple[int, str], int] = {
    (1000101, "F"): 50,
    (1000101, "M"): 54,
    (1000102, "F"): 30,
    (1000102, "M"): 28,
    (1000200, "F"): 130,
    (1000200, "M"): 126,
    (1000201, "F"): 5,
    (1000201, "M"): 7,
    (1000202, "F"): 33,
    (1000202, "M"): 33,
    (1000401, "F"): 10,
    (1000401, "M"): 11,
    (1000501, "F"): 20,
    (1000502, "M"): 16,
}


# ---------------------------------------------------------------------------
# Matching and the prior-year figure (rulings #14, #15)
# ---------------------------------------------------------------------------


# 2026 Starter Camp 1 and 2027 Starter Camp are one session under two ids: the lineage rows say so (in-test,
# fictional), a row at the start of each id's run.
STARTER_ROWS = (LineageRow(2026, 1000101, "SUM:starter-1"), LineageRow(2027, 1000901, "SUM:starter-1"))


def _lineages(
    rows: tuple[LineageRow, ...] = STARTER_ROWS,
    prior: dict[int, Any] | None = None,
    current: dict[int, Any] | None = None,
) -> SessionLineages:
    sessions = [*(prior or _prior_2026()).values(), *(current or _current_2027()).values()]
    return SessionLineages(rows, sessions)


def _matched() -> dict[int, tuple[int, ...]]:
    return match_prior_sessions(_current_2027(), _prior_2026(), _lineages(), 2027)


class TestMatchPriorSessions:
    def test_matches_by_kept_id_and_by_lineage_row(self) -> None:
        matched = _matched()
        assert matched[1000200] == (1000200,)  # same id
        assert matched[1000901] == (1000101,)  # Starter Camp ↔ Starter Camp 1 (lineage row)
        assert matched[1000401] == (1000401,)

    def test_ag_and_teen_sessions_are_not_matched_one_by_one(self) -> None:
        """AG cabins ride with their parent; teens match by program, not by session."""
        matched = _matched()
        assert 1000211 not in matched
        assert 1000501 not in matched

    def test_a_rename_without_a_row_no_longer_pairs(self) -> None:
        """No row ties 2027 Starter Camp to anything: it reads as new, whatever its name. The kept id still pairs."""
        prior = {1000101: create_mock_session(1000101, "Starter Camp 1", year=2026, session_type="embedded")}
        current = {
            1000101: create_mock_session(1000101, "Starter Camp 1", year=2027, session_type="embedded"),
            1000901: create_mock_session(1000901, "Starter Camp", year=2027, session_type="embedded"),
        }
        matched = match_prior_sessions(current, prior, _lineages((), prior, current), 2027)
        assert matched == {1000101: (1000101,)}

    def test_a_session_last_year_in_parts_pairs_with_every_part(self) -> None:
        """Last year's program ran as two parts; this year's one session's figure is both of them."""
        prior = {
            9100001: create_mock_session(9100001, "Quest North A", year=2026, session_type="quest"),
            9100002: create_mock_session(9100002, "Quest North B", year=2026, session_type="quest"),
        }
        current = {9100003: create_mock_session(9100003, "Quest North", year=2027, session_type="quest")}
        rows = (
            LineageRow(2026, 9100001, "QST:north", role="part"),
            LineageRow(2026, 9100002, "QST:north", role="part"),
            LineageRow(2027, 9100003, "QST:north"),
        )
        assert match_prior_sessions(current, prior, _lineages(rows, prior, current), 2027) == {
            9100003: (9100001, 9100002)
        }

    def test_parts_this_year_share_last_years_session_on_one_row(self) -> None:
        prior = {9100003: create_mock_session(9100003, "Quest North", year=2026, session_type="quest")}
        current = {
            9100001: create_mock_session(9100001, "Quest North A", year=2027, session_type="quest"),
            9100002: create_mock_session(9100002, "Quest North B", year=2027, session_type="quest"),
        }
        rows = (
            LineageRow(2026, 9100003, "QST:north"),
            LineageRow(2027, 9100001, "QST:north", role="part"),
            LineageRow(2027, 9100002, "QST:north", role="part"),
        )
        # One row only (owner ruling): the lowest id, so last year's session is never counted twice.
        assert match_prior_sessions(current, prior, _lineages(rows, prior, current), 2027) == {9100001: (9100003,)}

    def test_a_shared_last_year_session_lands_on_the_row_that_kept_its_id(self) -> None:
        """Two rows this year match one session last year: it counts on the row with its own id, not both."""
        prior = {9100001: create_mock_session(9100001, "Quest North", year=2026, session_type="quest")}
        current = {
            9100001: create_mock_session(9100001, "Quest North A", year=2027, session_type="quest"),
            9100002: create_mock_session(9100002, "Quest North B", year=2027, session_type="quest"),
        }
        rows = (
            LineageRow(2026, 9100001, "QST:north"),
            LineageRow(2027, 9100001, "QST:north", role="part"),
            LineageRow(2027, 9100002, "QST:north", role="part"),
        )
        assert match_prior_sessions(current, prior, _lineages(rows, prior, current), 2027) == {9100001: (9100001,)}

    def test_a_kept_id_beats_a_lower_id(self) -> None:
        prior = {9100002: create_mock_session(9100002, "Quest North", year=2026, session_type="quest")}
        current = {
            9100001: create_mock_session(9100001, "Quest North A", year=2027, session_type="quest"),
            9100002: create_mock_session(9100002, "Quest North B", year=2027, session_type="quest"),
        }
        rows = (
            LineageRow(2026, 9100002, "QST:north"),
            LineageRow(2027, 9100001, "QST:north", role="part"),
            LineageRow(2027, 9100002, "QST:north", role="part"),
        )
        assert match_prior_sessions(current, prior, _lineages(rows, prior, current), 2027) == {9100002: (9100002,)}

    def test_a_shared_last_year_session_with_no_kept_id_goes_to_the_lowest_id(self) -> None:
        prior = {9100003: create_mock_session(9100003, "Quest North", year=2026, session_type="quest")}
        current = {
            9100002: create_mock_session(9100002, "Quest North B", year=2027, session_type="quest"),
            9100001: create_mock_session(9100001, "Quest North A", year=2027, session_type="quest"),
        }
        rows = (
            LineageRow(2026, 9100003, "QST:north"),
            LineageRow(2027, 9100001, "QST:north", role="part"),
            LineageRow(2027, 9100002, "QST:north", role="part"),
        )
        matched = match_prior_sessions(current, prior, _lineages(rows, prior, current), 2027)
        assert matched == {9100001: (9100003,)}
        assert sum(len(ids) for ids in matched.values()) == 1  # counts once in the fill total

    def test_a_placeholder_has_no_match(self) -> None:
        """An empty shell asks for nothing, even with a kept id."""
        prior = {9100004: create_mock_session(9100004, "Session A", year=2026)}
        current = {9100004: create_mock_session(9100004, "Session A", year=2027)}
        rows = (LineageRow(2027, 9100004, "MAIN:session-a", role="placeholder"),)
        assert match_prior_sessions(current, prior, _lineages(rows, prior, current), 2027) == {}


class TestPriorFigureForSession:
    def test_no_match_reads_none(self) -> None:
        assert prior_figure_for_session((), _prior_2026(), PRIOR_COUNTS) is None

    def test_a_session_counts_itself_and_its_ag_cabins(self) -> None:
        """Session 2 in 2026: 256 in the session itself plus 12 in its AG cabin."""
        assert prior_figure_for_session((1000200,), _prior_2026(), PRIOR_COUNTS) == 268

    def test_nothing_is_added_unless_sessions_are_folded_in(self) -> None:
        """Starter Camp 2 and Session 2b sit inside 2026's Session 2; they count only when passed as folded."""
        assert prior_figure_for_session((1000200,), _prior_2026(), PRIOR_COUNTS) == 256 + 12

    def test_a_part_reads_one_cabin_group(self) -> None:
        assert prior_figure_for_session((1000200,), _prior_2026(), PRIOR_COUNTS, part="F") == 130
        assert prior_figure_for_session((1000200,), _prior_2026(), PRIOR_COUNTS, part="M") == 126
        assert prior_figure_for_session((1000200,), _prior_2026(), PRIOR_COUNTS, part="AG") == 12

    def test_a_matched_session_with_nobody_reads_zero(self) -> None:
        assert prior_figure_for_session((1000401,), _prior_2026(), {}) == 0


class TestPriorFigureForProgram:
    def test_teens_match_by_program(self) -> None:
        """SCIT last year is CIT plus SIT, whatever their ids."""
        assert prior_figure_for_program("scit", _prior_2026(), PRIOR_COUNTS) == 36

    def test_a_program_last_year_did_not_run_reads_none(self) -> None:
        assert prior_figure_for_program("tli", _prior_2026(), PRIOR_COUNTS) is None


# ---------------------------------------------------------------------------
# The embedded add (PR 8b: rulings #15, #50, #51), shared with Forecast
# ---------------------------------------------------------------------------


def _embedded(cm_id: int, name: str, start: str, end: str, session_type: str = "embedded") -> Any:
    return create_mock_session(cm_id, name, year=2026, session_type=session_type, start_date=start, end_date=end)


def _matched_prior_ids() -> set[int]:
    return {prior_sid for prior_ids in _matched().values() for prior_sid in prior_ids}


class TestFoldEmbeddedSessions:
    def test_unmatched_embedded_sessions_fold_into_the_main_session_containing_them(self) -> None:
        """Starter Camp 2 shares Session 2's start, 2b shares its end: both fold in, in date order."""
        folds = fold_embedded_sessions(_prior_2026(), _matched_prior_ids())
        assert folds == {1000200: [1000102, 1000202]}

    def test_an_embedded_session_matched_this_year_does_not_fold(self) -> None:
        """2026 Starter Camp 1 matches 2027 Starter Camp, so it never folds, even inside a main."""
        prior = _prior_2026()
        prior[1000300] = create_mock_session(
            1000300, "Session 1", year=2026, start_date="2026-06-14", end_date="2026-06-20"
        )
        folds = fold_embedded_sessions(prior, _matched_prior_ids() | {1000300})
        assert 1000101 not in folds.get(1000300, [])

    def test_a_session_outside_by_a_day_does_not_fold(self) -> None:
        prior = _prior_2026()
        prior[1000203] = _embedded(1000203, "Session 2c", "2026-06-20", "2026-06-26")  # starts the day before
        prior[1000204] = _embedded(1000204, "Session 2d", "2026-07-06", "2026-07-12")  # ends the day after
        folds = fold_embedded_sessions(prior, _matched_prior_ids())
        assert folds == {1000200: [1000102, 1000202]}

    def test_an_unmatched_session_that_is_not_embedded_does_not_fold(self) -> None:
        """Only embedded sessions fold: an unmatched quest inside Session 2's dates stays out."""
        prior = _prior_2026()
        prior[1000402] = _embedded(1000402, "Quest 2", "2026-06-28", "2026-07-04", session_type="quest")
        folds = fold_embedded_sessions(prior, _matched_prior_ids())
        assert folds == {1000200: [1000102, 1000202]}

    def test_an_embedded_session_with_no_dates_does_not_fold(self) -> None:
        prior = _prior_2026()
        prior[1000205] = _embedded(1000205, "Session 2e", "", "")
        assert fold_embedded_sessions(prior, _matched_prior_ids()) == {1000200: [1000102, 1000202]}

    def test_the_tightest_containing_main_session_takes_it(self) -> None:
        """Two main sessions containing it (a long session around a short one): the shorter one is its host."""
        prior = _prior_2026()
        prior[1000600] = create_mock_session(
            1000600, "Session 6", year=2026, start_date="2026-06-14", end_date="2026-07-25"
        )
        folds = fold_embedded_sessions(prior, _matched_prior_ids())
        assert folds[1000200] == [1000102, 1000202]
        assert 1000600 not in folds


class TestFoldedPriorFigure:
    FOLDED = (1000102, 1000202)

    def test_a_folded_figure_adds_the_embedded_sessions(self) -> None:
        """2026 Session 2 268 · Starter Camp 2 58 · 2b 66 (the signed-off tooltip's example)."""
        assert prior_figure_for_session((1000200,), _prior_2026(), PRIOR_COUNTS, folded=self.FOLDED) == 392

    def test_each_cabin_group_adds_the_same_group(self) -> None:
        prior = _prior_2026()
        assert prior_figure_for_session((1000200,), prior, PRIOR_COUNTS, part="F", folded=self.FOLDED) == 193
        assert prior_figure_for_session((1000200,), prior, PRIOR_COUNTS, part="M", folded=self.FOLDED) == 187
        assert prior_figure_for_session((1000200,), prior, PRIOR_COUNTS, part="AG", folded=self.FOLDED) == 12

    def test_an_embedded_sessions_ag_cabins_fold_with_it(self) -> None:
        prior = _prior_2026()
        prior[1000206] = create_mock_session(1000206, "Session 2b AG", year=2026, session_type="ag", parent_id=1000202)
        counts = {**PRIOR_COUNTS, (1000206, "F"): 4}
        assert prior_figure_for_session((1000200,), prior, counts, part="AG", folded=self.FOLDED) == 16
        assert prior_figure_for_session((1000200,), prior, counts, folded=self.FOLDED) == 396


class TestPriorBreakdown:
    FOLDED = (1000102, 1000202)

    def test_the_main_session_first_then_what_folded_in(self) -> None:
        parts = prior_breakdown((1000200,), self.FOLDED, _prior_2026(), PRIOR_COUNTS)
        assert parts is not None
        assert [(p.name, p.prior) for p in parts] == [("Session 2", 268), ("Starter Camp 2", 58), ("Session 2b", 66)]

    def test_a_cabin_group_breaks_down_its_own_figures(self) -> None:
        parts = prior_breakdown((1000200,), self.FOLDED, _prior_2026(), PRIOR_COUNTS, part="F")
        assert parts is not None
        assert [(p.name, p.prior) for p in parts] == [("Session 2", 130), ("Starter Camp 2", 30), ("Session 2b", 33)]

    def test_a_session_in_parts_breaks_down_by_part(self) -> None:
        """Last year's match in two parts: the figure is both, and the tooltip names each."""
        parts = prior_breakdown((1000200, 1000401), (), _prior_2026(), PRIOR_COUNTS)
        assert parts is not None
        assert [(p.name, p.prior) for p in parts] == [("Session 2", 268), ("Quest 1", 21)]
        assert prior_figure_for_session((1000200, 1000401), _prior_2026(), PRIOR_COUNTS) == 289

    def test_each_part_says_whether_it_folded_in_or_was_matched(self) -> None:
        """A matched part is last year's session itself; only an embedded add is marked folded."""
        parts = prior_breakdown((1000200, 1000401), self.FOLDED, _prior_2026(), PRIOR_COUNTS)
        assert parts is not None
        assert [p.folded for p in parts] == [False, False, True, True]

    def test_nothing_folded_has_no_breakdown(self) -> None:
        assert prior_breakdown((1000200,), (), _prior_2026(), PRIOR_COUNTS) is None

    def test_a_group_the_folded_sessions_add_nothing_to_has_no_breakdown(self) -> None:
        """No embedded AG cabins: the AG figure is unchanged, so it is a plain figure."""
        assert prior_breakdown((1000200,), self.FOLDED, _prior_2026(), PRIOR_COUNTS, part="AG") is None


class TestFoldedFillRows:
    def _rows(self) -> dict[str, Any]:
        rows = build_session_fill_rows(
            availability=_availability_2027(),
            current_sessions=_current_2027(),
            goals={},
            prior_sessions=_prior_2026(),
            prior_counts=PRIOR_COUNTS,
            matched=_matched(),
        )
        return {r.session_name: r for r in rows}

    def test_the_host_row_carries_its_breakdown(self) -> None:
        s2 = self._rows()["Session 2"]
        assert s2.prior_parts is not None
        assert [(p.name, p.prior) for p in s2.prior_parts] == [
            ("Session 2", 268),
            ("Starter Camp 2", 58),
            ("Session 2b", 66),
        ]
        assert [p.prior_parts is not None for p in s2.parts] == [True, True, False]

    def test_rows_with_nothing_folded_carry_no_breakdown(self) -> None:
        rows = self._rows()
        assert rows["Starter Camp"].prior_parts is None
        assert rows["Quest 1"].prior_parts is None
        assert rows["SCIT"].prior_parts is None


class TestCountCampersOnce:
    def test_the_union_counts_each_camper_once(self) -> None:
        """#51: Session 2 ∪ Starter Camp 2 ∪ 2b, a camper in two of them counted once."""

        def att(pid: int, sid: int) -> Any:
            a = create_mock_attendee(pid, sid, year=2026)
            a.expand["session"] = _prior_2026()[sid]
            return a

        attendees = [
            att(1000001, 1000200),
            att(1000002, 1000200),
            att(1000002, 1000102),  # in Session 2 and Starter Camp 2: once
            att(1000003, 1000202),
            att(1000004, 1000201),  # Session 2's AG cabin counts with it
            att(1000005, 1000101),  # Starter Camp 1 is not folded in
        ]
        assert count_campers_once(attendees, {1000200, 1000201, 1000102, 1000202}) == 4


class TestCountPriorBySession:
    def test_counts_camper_sessions_by_session_and_gender(self) -> None:
        def att(pid: int, sid: int, gender: str) -> Any:
            a = create_mock_attendee(pid, sid, year=2026, gender=gender)
            a.expand["session"] = create_mock_session(sid, "x", year=2026)
            return a

        counts = count_prior_by_session(
            [
                att(1000001, 1000200, "F"),
                att(1000002, 1000200, "M"),
                att(1000003, 1000200, "F"),
                att(1000004, 1000401, "X"),
            ]
        )
        assert counts[(1000200, "F")] == 2
        assert counts[(1000200, "M")] == 1
        assert counts[(1000401, "")] == 1


# ---------------------------------------------------------------------------
# Session fill rows
# ---------------------------------------------------------------------------


class TestBuildSessionFillRows:
    def _rows(self, goals: dict[Any, dict[str, Any]] | None = None) -> list[Any]:
        return build_session_fill_rows(
            availability=_availability_2027(),
            current_sessions=_current_2027(),
            goals=goals if goals is not None else {},
            prior_sessions=_prior_2026(),
            prior_counts=PRIOR_COUNTS,
            matched=_matched(),
        )

    def test_rows_follow_session_order(self) -> None:
        """Ruling 1 (B): summer by start date, then quests, then TLI, then SCIT."""
        assert [r.session_name for r in self._rows()] == ["Starter Camp", "Session 2", "Quest 1", "SCIT"]

    def test_unoffered_prior_sessions_are_not_rows(self) -> None:
        """Ruling #14: Starter Camp 2 and Session 2b ran in 2026 only, so they are not drawn."""
        names = {r.session_name for r in self._rows()}
        assert "Starter Camp 2" not in names
        assert "Session 2b" not in names

    def test_ag_cabins_fold_into_their_session(self) -> None:
        s2 = next(r for r in self._rows() if r.session_name == "Session 2")
        assert s2.enrolled == 134 + 131 + 12
        assert s2.waitlisted == 10 + 16 + 2
        assert [(p.label, p.enrolled) for p in s2.parts] == [("Girls", 134), ("Boys", 131), ("AG", 12)]

    def test_a_session_has_one_max_and_its_cabin_groups_have_none(self) -> None:
        """Availability's own figure (the session's with its all-gender cabins'), never split between girls and boys."""
        rows = {r.session_name: r for r in self._rows()}
        assert (rows["Session 2"].max, rows["Session 2"].max_missing) == (288, None)
        assert (rows["Quest 1"].max, rows["SCIT"].max) == (24, 40)
        assert not any(hasattr(part, "max") for row in rows.values() for part in row.parts)

    def test_each_row_compares_with_its_own_match(self) -> None:
        rows = {r.session_name: r for r in self._rows()}
        assert rows["Starter Camp"].prior == 104  # 2026's Starter Camp 1
        # 2026's Session 2 (268) plus the embedded sessions it contains, Starter Camp 2 (58) and 2b (66) (#15)
        assert rows["Session 2"].prior == 268 + 58 + 66
        assert rows["Quest 1"].prior == 21
        assert rows["SCIT"].prior == 36

    def test_parts_carry_their_own_prior(self) -> None:
        """Each cabin group adds the same group of the folded sessions; nothing folds into AG here."""
        s2 = next(r for r in self._rows() if r.session_name == "Session 2")
        assert [p.prior for p in s2.parts] == [130 + 30 + 33, 126 + 28 + 33, 12]

    def test_quests_and_teens_are_one_part(self) -> None:
        rows = {r.session_name: r for r in self._rows()}
        assert [(p.label, p.enrolled) for p in rows["Quest 1"].parts] == [("", 22)]
        assert rows["SCIT"].session_cm_id == 0
        assert [(p.label, p.enrolled) for p in rows["SCIT"].parts] == [("", 38)]

    def test_a_session_new_this_year_has_no_prior(self) -> None:
        avail = _availability_2027()
        avail.sessions.append(
            SessionAvailability(
                session_cm_id=1000950,
                session_name="Session 5",
                session_type="main",
                girls=_gender(10),
                boys=_gender(10),
            )
        )
        current = _current_2027()
        current[1000950] = create_mock_session(
            1000950, "Session 5", year=2027, start_date="2027-08-01", end_date="2027-08-14"
        )
        rows = build_session_fill_rows(
            availability=avail,
            current_sessions=current,
            goals={},
            prior_sessions=_prior_2026(),
            prior_counts=PRIOR_COUNTS,
            matched=_matched(),
        )
        assert next(r for r in rows if r.session_name == "Session 5").prior is None

    def test_no_max_says_which_part_has_none(self) -> None:
        avail = _availability_2027()
        avail.sessions[0] = SessionAvailability(
            session_cm_id=1000200,
            session_name="Session 2",
            session_type="main",
            max_missing=["Session 2 AG"],
            girls=_gender(134),
            boys=_gender(131),
        )
        rows = build_session_fill_rows(
            availability=avail,
            current_sessions=_current_2027(),
            goals={},
            prior_sessions=_prior_2026(),
            prior_counts=PRIOR_COUNTS,
            matched=_matched(),
        )
        row = next(r for r in rows if r.session_name == "Session 2")
        assert (row.max, row.max_missing) == (None, ["Session 2 AG"])

    def test_goals_come_from_the_budget_config(self) -> None:
        """Teens read their goal from the program's type key, as Forecast does."""
        rows = {
            r.session_name: r
            for r in self._rows(
                {
                    1000200: {"participant_goal": 285},
                    1000211: {"participant_goal": 12},
                    "type:scit": {"participant_goal": 38},
                }
            )
        }
        assert rows["Session 2"].goal == 285 + 12  # its all-gender cabins' goal too (owner, 2026-12-22)
        assert rows["SCIT"].goal == 38
        assert rows["Starter Camp"].goal is None


# ---------------------------------------------------------------------------
# Same point last year (decision 7) in the async read
# ---------------------------------------------------------------------------


def _repo_for_fill(
    prior_dated: list[Any], reg_dates: dict[int, dict[str, str]], charges: dict[tuple[int, int], str] | None = None
) -> MagicMock:
    repo = MagicMock()
    current = _current_2027()
    prior = _prior_2026()

    async def fetch_sessions(year: int, session_types: Any = None) -> dict[int, Any]:
        source = current if year == 2027 else prior
        if session_types is None:
            return dict(source)
        return {k: v for k, v in source.items() if v.session_type in session_types}

    async def fetch_registration_dates(year: int, *, strict: bool = False) -> dict[str, str]:
        return reg_dates.get(year, {})

    repo.fetch_sessions = AsyncMock(side_effect=fetch_sessions)
    repo.fetch_registration_dates = AsyncMock(side_effect=fetch_registration_dates)
    repo.fetch_attendees_with_dates = AsyncMock(return_value=prior_dated)
    repo.fetch_first_charges = AsyncMock(return_value=charges or {})
    repo.fetch_attendees = AsyncMock(return_value=[])
    repo.fetch_budget_config = AsyncMock(return_value={})
    repo.fetch_attendees_with_persons = AsyncMock(return_value=[])
    repo.fetch_availability_config = AsyncMock(return_value=[])
    wire_session_lineages(repo, {2026: prior, 2027: current}, STARTER_ROWS)
    return repo


def _prior_attendee(pid: int, sid: int, registered: str, status: str = "enrolled", left: str | None = None) -> Any:
    status_id = {"enrolled": 2, "cancelled": 32}[status]
    a = create_mock_attendee(
        pid,
        sid,
        year=2026,
        status=status,
        status_id=status_id,
        gender="F",
        effective_date=registered,
        enrollment_date=left or f"{registered} 18:00:00.000Z",
    )
    a.expand["session"] = _prior_2026()[sid]
    return a


class TestSessionFillSamePoint:
    @pytest.mark.asyncio
    async def test_prior_is_read_at_the_same_registration_day(self) -> None:
        """2027 day 10 reads 2026 at its day 10 (2025-11-22): the basis and the cutoff day.

        What counts at that cutoff (registered by then, not cancelled by then) is pinned by
        test_counts_only_what_stood_at_the_cutoff, on the same four attendees.
        """
        prior_dated = [
            _prior_attendee(1000001, 1000200, "2025-11-12"),  # registered day 1: counts
            _prior_attendee(1000002, 1000200, "2026-01-05"),  # registered later: not yet
            # registered day 1, cancelled day 30: still enrolled at day 10
            _prior_attendee(1000003, 1000200, "2025-11-12", status="cancelled", left="2025-12-12 18:00:00.000Z"),
            # registered day 1, cancelled day 3: gone by day 10
            _prior_attendee(1000004, 1000200, "2025-11-12", status="cancelled", left="2025-11-14 18:00:00.000Z"),
        ]
        reg_dates = {2027: {"priority_reg_date": "2026-11-11"}, 2026: {"priority_reg_date": "2025-11-12"}}
        service = TodayService(_repo_for_fill(prior_dated, reg_dates))
        result = await service.session_fill(2027, ["main", "embedded", "ag", "quest"], today=date(2026, 11, 21))
        assert result.prior_basis == "same_point"
        assert result.day_offset == 10
        assert result.as_of_date == "2025-11-22"
        assert result.prior_year == 2026

    @pytest.mark.asyncio
    async def test_counts_only_what_stood_at_the_cutoff(self) -> None:
        prior_dated = [
            _prior_attendee(1000001, 1000200, "2025-11-12"),
            _prior_attendee(1000002, 1000200, "2026-01-05"),
            _prior_attendee(1000003, 1000200, "2025-11-12", status="cancelled", left="2025-12-12 18:00:00.000Z"),
            _prior_attendee(1000004, 1000200, "2025-11-12", status="cancelled", left="2025-11-14 18:00:00.000Z"),
        ]
        reg_dates = {2027: {"priority_reg_date": "2026-11-11"}, 2026: {"priority_reg_date": "2025-11-12"}}
        service = TodayService(_repo_for_fill(prior_dated, reg_dates))
        avail = _availability_2027()
        service._availability = AsyncMock(return_value=avail)  # type: ignore[method-assign]
        result = await service.session_fill(2027, ["main", "embedded", "ag", "quest"], today=date(2026, 11, 21))
        s2 = next(r for r in result.rows if r.session_name == "Session 2")
        assert s2.prior == 2

    @pytest.mark.asyncio
    @pytest.mark.parametrize("duration", [None, "3-week"])
    async def test_last_year_counts_who_had_a_spot_by_the_day_not_who_had_applied(
        self, duration: SessionLength | None
    ) -> None:
        """Day 10 of 2026 is Nov 22, 2025. The row, and the one comparison a picked length has, both read it."""

        def camper(pid: int, posted: str, status: str = "enrolled") -> Any:
            record = _prior_attendee(pid, 1000200, "2025-11-12", status=status)
            record.enrollment_date = posted
            return record

        prior_dated = [
            camper(1000001, "2025-11-14 18:00:00.000Z"),
            camper(1000002, "2025-11-25 18:00:00.000Z"),  # applied by the day, approved after it
            camper(1000003, "2026-02-01 18:00:00.000Z", status="cancelled"),  # let in after the day, left later
        ]
        reg_dates = {2027: {"priority_reg_date": "2026-11-11"}, 2026: {"priority_reg_date": "2025-11-12"}}
        charges = {(1000003, 1000200): "2025-11-30 18:00:00.000Z"}
        service = TodayService(_repo_for_fill(prior_dated, reg_dates, charges))
        service._availability = AsyncMock(return_value=_availability_2027())  # type: ignore[method-assign]
        result = await service.session_fill(
            2027, ["main", "embedded", "ag"], picked=Picked(lengths=duration), today=date(2026, 11, 21)
        )
        if duration is None:
            assert next(r for r in result.rows if r.session_name == "Session 2").prior == 1
        else:
            assert result.length is not None
            assert result.length.prior == 1

    @pytest.mark.asyncio
    async def test_after_the_season_still_reads_the_same_day(self) -> None:
        """PM-8 A: Today never switches to last year's final, even after the last session started."""
        prior_dated = [
            _prior_attendee(1000001, 1000200, "2025-11-12"),
            # cancelled after the same day of 2026's registration year: still enrolled then
            _prior_attendee(1000002, 1000200, "2025-11-12", status="cancelled", left="2026-10-01 18:00:00.000Z"),
            # registered after that day: not yet
            _prior_attendee(1000003, 1000200, "2026-09-25"),
        ]
        reg_dates = {2027: {"priority_reg_date": "2026-11-11"}, 2026: {"priority_reg_date": "2025-11-12"}}
        service = TodayService(_repo_for_fill(prior_dated, reg_dates))
        service._availability = AsyncMock(return_value=_availability_2027())  # type: ignore[method-assign]
        result = await service.session_fill(2027, ["main", "embedded", "ag", "quest"], today=date(2027, 9, 20))
        assert result.prior_basis == "same_point"
        assert result.day_offset == (date(2027, 9, 20) - date(2026, 11, 11)).days
        assert result.as_of_date == "2026-09-21"
        assert next(r for r in result.rows if r.session_name == "Session 2").prior == 2

    @pytest.mark.asyncio
    async def test_no_anchor_has_no_comparison_and_says_why(self) -> None:
        """PM-4 A / PM-8 A: with no anchor there is no same day, and Today never substitutes the final."""
        prior_enrolled = [_prior_attendee(1000001, 1000200, "2026-01-05")]
        repo = _repo_for_fill([], {})
        repo.fetch_attendees = AsyncMock(return_value=prior_enrolled)
        service = TodayService(repo)
        service._availability = AsyncMock(return_value=_availability_2027())  # type: ignore[method-assign]
        result = await service.session_fill(2027, ["main", "embedded", "ag", "quest"], today=date(2026, 11, 21))
        assert result.prior_basis is None
        assert result.prior_unavailable_reason == "no_registration_anchor"
        assert result.as_of_date is None
        assert all(r.prior is None for r in result.rows)
        assert result.headline_prior is None

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("broken", "reason"), [(2027, "season_dates_unreadable"), (2026, "registration_dates_unreadable")]
    )
    async def test_dates_that_could_not_be_read_are_not_called_unset(self, broken: int, reason: str) -> None:
        dates = {2027: {"priority_reg_date": "2026-11-11"}, 2026: {"priority_reg_date": "2025-11-12"}}
        repo = _repo_for_fill([_prior_attendee(1000001, 1000200, "2025-11-12")], dates)

        async def fails(year: int, *, strict: bool = False) -> dict[str, str]:
            if year == broken:
                raise RuntimeError("config unavailable")
            return dates[year]

        repo.fetch_registration_dates = AsyncMock(side_effect=fails)
        service = TodayService(repo)
        service._availability = AsyncMock(return_value=_availability_2027())  # type: ignore[method-assign]
        result = await service.session_fill(2027, ["main", "embedded", "ag", "quest"], today=date(2026, 11, 21))

        assert result.prior_unavailable_reason == reason
        assert result.rows
        assert all(r.prior is None for r in result.rows)

    @pytest.mark.asyncio
    async def test_last_years_missing_anchor_has_no_comparison_either(self) -> None:
        repo = _repo_for_fill(
            [_prior_attendee(1000001, 1000200, "2025-11-12")], {2027: {"priority_reg_date": "2026-11-11"}}
        )
        service = TodayService(repo)
        service._availability = AsyncMock(return_value=_availability_2027())  # type: ignore[method-assign]
        result = await service.session_fill(2027, ["main", "embedded", "ag", "quest"], today=date(2026, 11, 21))
        assert result.prior_basis is None
        assert result.prior_unavailable_reason == "no_registration_anchor"
        assert all(r.prior is None for r in result.rows)

    @pytest.mark.asyncio
    async def test_a_same_day_read_leaves_no_unavailable_reason(self) -> None:
        reg_dates = {2027: {"priority_reg_date": "2026-11-11"}, 2026: {"priority_reg_date": "2025-11-12"}}
        service = TodayService(_repo_for_fill([], reg_dates))
        service._availability = AsyncMock(return_value=_availability_2027())  # type: ignore[method-assign]
        result = await service.session_fill(2027, ["main", "embedded", "ag", "quest"], today=date(2026, 11, 21))
        assert result.prior_unavailable_reason is None


class TestSeasonHasGoals:
    """Today opens on the budget goal unless the season has none entered (owner, 2026-12-23). The season's own goals
    decide it, never the pick's, so narrowing the page does not flip the toggle."""

    REG: ClassVar = {2027: {"priority_reg_date": "2026-11-11"}, 2026: {"priority_reg_date": "2025-11-12"}}

    async def _fill(
        self, goals: dict[int | str, dict[str, Any]], reg_dates: dict[int, dict[str, str]], **pick: Any
    ) -> Any:
        repo = _repo_for_fill([], reg_dates)
        repo.fetch_budget_config = AsyncMock(return_value=goals)
        service = TodayService(repo)
        service._availability = AsyncMock(return_value=_availability_2027())  # type: ignore[method-assign]
        return await service.session_fill(2027, ["main", "embedded", "ag"], today=date(2026, 11, 21), **pick)

    @pytest.mark.asyncio
    @pytest.mark.parametrize("goals", [{}, {1000200: {"participant_goal": None}}, {1000200: {"participant_goal": 0}}])
    async def test_no_goal_entered(self, goals: dict[int | str, dict[str, Any]]) -> None:
        assert (await self._fill(goals, self.REG)).season_has_goals is False

    @pytest.mark.asyncio
    @pytest.mark.parametrize("key", [1000200, "type:scit"])
    async def test_one_goal_anywhere_in_the_season(self, key: int | str) -> None:
        """A teen program's goal counts too, though these camp rows show none."""
        assert (await self._fill({key: {"participant_goal": 40}}, self.REG)).season_has_goals is True

    @pytest.mark.asyncio
    async def test_a_pick_that_shows_no_goal_does_not_hide_the_season_s(self) -> None:
        result = await self._fill({1000200: {"participant_goal": 40}}, self.REG, picked=Picked(1000901))
        assert result.season_has_goals is True

    @pytest.mark.asyncio
    async def test_said_with_no_same_day_too(self) -> None:
        result = await self._fill({1000200: {"participant_goal": 40}}, {})
        assert result.prior_basis is None
        assert result.season_has_goals is True


# ---------------------------------------------------------------------------
# Recent sign-ups (decisions 37, 40)
# ---------------------------------------------------------------------------


def _enrolled(
    pid: int, sid: int, enrolled_at: str, *, first: str = "Emma", last: str = "Johnson", years: int = 2
) -> Any:
    a = create_mock_attendee(
        pid,
        sid,
        year=2027,
        gender="F",
        first_name=first,
        last_name=last,
        years_at_camp=years,
        enrollment_date=enrolled_at,
    )
    a.expand["session"] = _current_2027()[sid]
    return a


TODAY = date(2027, 2, 9)


class TestBuildRecentLines:
    def test_one_line_per_camper_per_day_newest_first(self) -> None:
        attendees = [
            _enrolled(1000002, 1000901, "2027-02-09T18:42:00Z", first="Liam", last="Garcia", years=1),
            _enrolled(1000002, 1000200, "2027-02-09T18:43:00Z", first="Liam", last="Garcia", years=1),
            _enrolled(1000003, 1000200, "2027-02-08T23:20:00Z", first="Olivia", last="Chen"),
        ]
        lines, enrollments = build_recent_lines(attendees, _current_2027(), TODAY)
        assert [(ln.first_name, ln.day, ln.sessions) for ln in lines] == [
            ("Liam", "2027-02-09", ["Starter Camp", "Session 2"]),
            ("Olivia", "2027-02-08", ["Session 2"]),
        ]
        assert enrollments == 3

    def test_the_day_is_enrolled_on_in_camp_time(self) -> None:
        """03:30 UTC on Feb 9 is still Feb 8 in camp time (Pacific)."""
        attendees = [_enrolled(1000003, 1000200, "2027-02-09T03:30:00Z")]
        lines, _ = build_recent_lines(attendees, _current_2027(), TODAY)
        assert lines[0].day == "2027-02-08"

    def test_the_window_is_the_last_seven_days(self) -> None:
        attendees = [
            _enrolled(1000001, 1000200, "2027-02-03T20:00:00Z"),  # Feb 3: in (today − 6)
            _enrolled(1000003, 1000200, "2027-02-02T20:00:00Z", first="Olivia", last="Chen"),  # Feb 2: out
        ]
        lines, enrollments = build_recent_lines(attendees, _current_2027(), TODAY)
        assert [ln.first_name for ln in lines] == ["Emma"]
        assert enrollments == 1

    def test_at_most_six_lines(self) -> None:
        attendees = [_enrolled(1000001 + i, 1000200, f"2027-02-0{3 + (i % 6)}T20:0{i}:00Z") for i in range(9)]
        lines, enrollments = build_recent_lines(attendees, _current_2027(), TODAY)
        assert len(lines) == 6
        assert enrollments == 9

    def test_new_marks_a_first_summer_camper(self) -> None:
        attendees = [
            _enrolled(1000002, 1000200, "2027-02-09T18:00:00Z", first="Liam", last="Garcia", years=1),
            _enrolled(1000003, 1000200, "2027-02-08T18:00:00Z", first="Olivia", last="Chen", years=3),
        ]
        lines, _ = build_recent_lines(attendees, _current_2027(), TODAY)
        assert [ln.is_new for ln in lines] == [True, False]

    def test_second_marks_a_camper_who_already_held_a_session_from_an_earlier_day(self) -> None:
        attendees = [
            _enrolled(1000001, 1000200, "2027-02-09T18:00:00Z"),
            _enrolled(1000001, 1000401, "2026-12-01T18:00:00Z"),  # outside the window, an earlier day
            _enrolled(1000003, 1000200, "2027-02-08T18:00:00Z", first="Olivia", last="Chen"),
        ]
        lines, _ = build_recent_lines(attendees, _current_2027(), TODAY)
        assert [(ln.first_name, ln.is_second) for ln in lines] == [("Emma", True), ("Olivia", False)]

    def test_ties_break_by_name(self) -> None:
        attendees = [
            _enrolled(1000003, 1000200, "2027-02-09T18:00:00Z", first="Olivia", last="Chen"),
            _enrolled(1000002, 1000200, "2027-02-09T18:00:00Z", first="Liam", last="Garcia"),
        ]
        lines, _ = build_recent_lines(attendees, _current_2027(), TODAY)
        assert [ln.first_name for ln in lines] == ["Olivia", "Liam"]  # Chen before Garcia

    def test_a_record_with_no_enrolled_on_date_is_skipped(self) -> None:
        a = _enrolled(1000001, 1000200, "")
        lines, enrollments = build_recent_lines([a], _current_2027(), TODAY)
        assert lines == []
        assert enrollments == 0


class TestRecentSignupsScope:
    @pytest.mark.asyncio
    async def test_only_enrollments_in_scope_are_listed(self) -> None:
        repo = MagicMock()
        current = _current_2027()

        async def fetch_sessions(year: int, session_types: Any = None) -> dict[int, Any]:
            return dict(current)

        repo.fetch_sessions = AsyncMock(side_effect=fetch_sessions)
        repo.fetch_status_history = AsyncMock(return_value=[])
        repo.fetch_attendees_with_persons = AsyncMock(
            return_value=[
                _enrolled(1000001, 1000200, "2027-02-09T18:00:00Z"),
                _enrolled(1000003, 1000401, "2027-02-09T19:00:00Z", first="Olivia", last="Chen"),
            ]
        )
        service = TodayService(repo)
        result = await service.recent_signups(2027, ["main", "embedded", "ag"], today=TODAY)
        assert [ln.first_name for ln in result.lines] == ["Emma"]
        assert result.enrollments == 1
        assert result.since == "2027-02-03"
        assert result.today == "2027-02-09"

    @pytest.mark.asyncio
    async def test_the_type_of_every_session_listed_is_given(self) -> None:
        """A line lists its sessions by name alone; the type tells a session from any other line."""
        repo = MagicMock()
        repo.fetch_sessions = AsyncMock(return_value=_current_2027())
        repo.fetch_status_history = AsyncMock(return_value=[])
        repo.fetch_attendees_with_persons = AsyncMock(
            return_value=[
                _enrolled(1000001, 1000211, "2027-02-09T18:00:00Z"),
                _enrolled(1000003, 1000200, "2027-02-09T19:00:00Z", first="Olivia", last="Chen"),
            ]
        )
        result = await TodayService(repo).recent_signups(2027, ["main", "embedded", "ag"], today=TODAY)
        assert result.session_types["Session 2 AG"] == "ag"
        assert {name for line in result.lines for name in line.sessions} <= set(result.session_types)

    @pytest.mark.asyncio
    async def test_a_pick_of_one_tli_part_lists_every_part_of_its_season(self) -> None:
        """TLI is one program (2026-10-14 ruling): the pick is (year, cm_id), its lineage reaches every part."""
        sessions = {
            9100060: create_mock_session(
                9100060, "Session 1", year=2027, start_date="2027-06-15", end_date="2027-08-10"
            ),
            9100010: create_mock_session(
                9100010, "Teen Leaders", year=2027, session_type="tli", start_date="2027-06-20", end_date="2027-07-20"
            ),
            9100011: create_mock_session(
                9100011,
                "Teen Leaders North",
                year=2027,
                session_type="tli",
                start_date="2027-06-20",
                end_date="2027-07-20",
            ),
            9100012: create_mock_session(
                9100012,
                "Teen Leaders South",
                year=2027,
                session_type="tli",
                start_date="2027-06-20",
                end_date="2027-07-20",
            ),
        }

        def enrolled(pid: int, sid: int, first: str, last: str) -> Any:
            a = create_mock_attendee(
                pid,
                sid,
                year=2027,
                gender="F",
                first_name=first,
                last_name=last,
                enrollment_date="2027-02-09T18:00:00Z",
            )
            a.expand["session"] = sessions[sid]
            return a

        repo = MagicMock()
        repo.fetch_sessions = AsyncMock(return_value=dict(sessions))
        repo.fetch_status_history = AsyncMock(return_value=[])
        repo.fetch_attendees_with_persons = AsyncMock(
            side_effect=lambda year, status_filter=None: (
                [enrolled(1000001, 9100011, "Emma", "Johnson"), enrolled(1000002, 9100012, "Liam", "Garcia")]
                if status_filter == "enrolled"
                else []
            )
        )
        wire_session_lineages(
            repo,
            {2027: sessions},
            (
                LineageRow(2027, 9100010, "TLI:teen-leaders"),
                LineageRow(2027, 9100011, "TLI:teen-leaders", role="part"),
                LineageRow(2027, 9100012, "TLI:teen-leaders", role="part"),
            ),
        )

        result = await TodayService(repo).recent_signups(2027, ["tli"], picked=Picked(9100011), today=TODAY)

        assert sorted(ln.first_name for ln in result.lines) == ["Emma", "Liam"]


def _became_waitlisted(pid: int, sid: int, at: str, *, old: str = "applied", new: str = "waitlisted") -> Any:
    """An attendee_status_history row: the camper's status changed to ``new`` at ``at`` (detected_at)."""
    return create_mock_status_history(pid, _current_2027()[sid], None, old, new, detected_at=at, year=2027)


def _first_seen(
    pid: int, sid: int, *, status: str, enrollment_date: str | None = None, effective_date: str | None = None
) -> Any:
    """An attendee row for a camper the sync first saw waitlisted (no history row into waitlisted)."""
    a = create_mock_attendee(
        pid, sid, year=2027, status=status, enrollment_date=enrollment_date, effective_date=effective_date
    )
    a.expand["session"] = _current_2027()[sid]
    a.retired_at = ""
    return a


class TestCountWaitlistJoins:
    """Recent sign-ups' last line: campers who BECAME waitlisted in the same 7-day window, read from status history.

    Where they are now does not matter (promoted, cancelled and withdrawn still count), as in the waitlist
    service, which reads the same history for what happened after waitlisting.
    """

    def test_counts_distinct_campers_not_rows(self) -> None:
        history = [
            _became_waitlisted(1000001, 1000200, "2027-02-09 18:00:00.000Z"),
            _became_waitlisted(1000001, 1000401, "2027-02-08 18:00:00.000Z"),  # same camper, second session
            _became_waitlisted(1000003, 1000200, "2027-02-07 18:00:00.000Z"),
        ]
        assert count_waitlist_joins(history, TODAY) == 2

    def test_a_camper_promoted_the_next_day_still_counts(self) -> None:
        history = [
            _became_waitlisted(1000001, 1000200, "2027-02-08 18:00:00.000Z"),  # joined Monday
            _became_waitlisted(1000001, 1000200, "2027-02-09 18:00:00.000Z", old="waitlisted", new="enrolled"),
        ]
        assert count_waitlist_joins(history, TODAY) == 1

    def test_only_changes_to_waitlisted_count(self) -> None:
        history = [_became_waitlisted(1000001, 1000200, "2027-02-09 18:00:00.000Z", old="applied", new="enrolled")]
        assert count_waitlist_joins(history, TODAY) == 0

    def test_a_camper_waitlisted_before_the_window_does_not_count(self) -> None:
        history = [
            _became_waitlisted(1000001, 1000200, "2027-02-03 20:00:00.000Z"),  # Feb 3: in (today - 6)
            _became_waitlisted(1000003, 1000200, "2027-02-02 20:00:00.000Z"),  # Feb 2: out
            _became_waitlisted(1000004, 1000200, "2027-02-10 20:00:00.000Z"),  # after today: out
        ]
        assert count_waitlist_joins(history, TODAY) == 1

    def test_the_day_is_camp_time(self) -> None:
        """03:30 UTC on Feb 3 is still Feb 2 in camp time (Pacific): outside the window."""
        assert count_waitlist_joins([_became_waitlisted(1000001, 1000200, "2027-02-03 03:30:00.000Z")], TODAY) == 0

    def test_out_of_scope_sessions_and_undated_rows_do_not_count(self) -> None:
        history = [
            _became_waitlisted(1000001, 1000401, "2027-02-09 18:00:00.000Z"),
            _became_waitlisted(1000003, 1000200, ""),
        ]
        assert count_waitlist_joins(history, TODAY, in_scope={1000200}) == 0

    # --- campers the sync first saw as waitlisted (no history row into waitlisted) ---

    def test_registered_and_waitlisted_between_two_syncs_counts_on_the_waitlist_day(self) -> None:
        now_waitlisted = _first_seen(1000001, 1000200, status="waitlisted", enrollment_date="2027-02-09T18:00:00Z")
        assert count_waitlist_joins([], TODAY, attendees=[now_waitlisted]) == 1

    def test_first_seen_waitlisted_then_promoted_counts_on_the_registration_day(self) -> None:
        promoted = _first_seen(1000001, 1000200, status="enrolled", effective_date="2027-02-08T18:00:00Z")
        history = [_became_waitlisted(1000001, 1000200, "2027-02-09 18:00:00.000Z", old="waitlisted", new="enrolled")]
        assert count_waitlist_joins(history, TODAY, attendees=[promoted]) == 1

    def test_first_seen_waitlisted_then_cancelled_counts_on_the_registration_day(self) -> None:
        gone = _first_seen(1000001, 1000200, status="cancelled", effective_date="2027-02-05T18:00:00Z")
        history = [_became_waitlisted(1000001, 1000200, "2027-02-09 18:00:00.000Z", old="waitlisted", new="cancelled")]
        assert count_waitlist_joins(history, TODAY, attendees=[gone]) == 1

    def test_a_camper_with_both_kinds_of_evidence_counts_once(self) -> None:
        # Session A: a history row into waitlisted. Session B: first seen waitlisted.
        history = [_became_waitlisted(1000001, 1000200, "2027-02-08 18:00:00.000Z")]
        other = _first_seen(1000001, 1000401, status="waitlisted", enrollment_date="2027-02-09T18:00:00Z")
        assert count_waitlist_joins(history, TODAY, attendees=[other]) == 1

    def test_a_session_with_a_row_into_waitlisted_is_not_first_seen_waitlisted(self) -> None:
        """The row decides the date: a waitlist day before the window is not rescued by the status date."""
        history = [_became_waitlisted(1000001, 1000200, "2027-01-20 18:00:00.000Z")]
        att = _first_seen(1000001, 1000200, status="waitlisted", enrollment_date="2027-02-09T18:00:00Z")
        assert count_waitlist_joins(history, TODAY, attendees=[att]) == 0

    def test_first_seen_waitlisted_outside_the_window_does_not_count(self) -> None:
        old = _first_seen(1000001, 1000200, status="waitlisted", enrollment_date="2027-02-02T18:00:00Z")
        promoted_old = _first_seen(1000003, 1000200, status="enrolled", effective_date="2027-01-15T18:00:00Z")
        history = [_became_waitlisted(1000003, 1000200, "2027-02-09 18:00:00.000Z", old="waitlisted", new="enrolled")]
        assert count_waitlist_joins(history, TODAY, attendees=[old, promoted_old]) == 0

    def test_the_registration_day_is_a_calendar_date_not_an_instant(self) -> None:
        """effective_date is stored as midnight UTC of a calendar day: it must not slip back a day in camp time."""
        first_day = _first_seen(1000001, 1000200, status="enrolled", effective_date="2027-02-03 00:00:00Z")
        tomorrow = _first_seen(1000003, 1000200, status="enrolled", effective_date="2027-02-10 00:00:00Z")
        history = [
            _became_waitlisted(1000001, 1000200, "2027-02-09 18:00:00.000Z", old="waitlisted", new="enrolled"),
            _became_waitlisted(1000003, 1000200, "2027-02-09 18:00:00.000Z", old="waitlisted", new="enrolled"),
        ]
        assert count_waitlist_joins(history[:1], TODAY, attendees=[first_day]) == 1
        assert count_waitlist_joins(history[1:], TODAY, attendees=[tomorrow]) == 0

    def test_first_seen_waitlisted_out_of_scope_does_not_count(self) -> None:
        att = _first_seen(1000001, 1000401, status="waitlisted", enrollment_date="2027-02-09T18:00:00Z")
        assert count_waitlist_joins([], TODAY, attendees=[att], in_scope={1000200}) == 0

    def test_a_retired_attendee_does_not_count(self) -> None:
        att = _first_seen(1000001, 1000200, status="waitlisted", enrollment_date="2027-02-09T18:00:00Z")
        att.retired_at = "2027-02-09 20:00:00.000Z"
        assert count_waitlist_joins([], TODAY, attendees=[att]) == 0

    def test_an_enrolled_camper_never_waitlisted_does_not_count(self) -> None:
        att = _first_seen(1000001, 1000200, status="enrolled", effective_date="2027-02-09T18:00:00Z")
        history = [_became_waitlisted(1000001, 1000200, "2027-02-09 18:00:00.000Z", old="applied", new="enrolled")]
        assert count_waitlist_joins(history, TODAY, attendees=[att]) == 0

    @pytest.mark.asyncio
    async def test_the_service_reports_it_within_scope(self) -> None:
        repo = MagicMock()
        repo.fetch_sessions = AsyncMock(return_value=dict(_current_2027()))
        repo.fetch_attendees_with_persons = AsyncMock(return_value=[])
        repo.fetch_status_history = AsyncMock(
            return_value=[
                _became_waitlisted(1000001, 1000200, "2027-02-09 18:00:00.000Z"),
                _became_waitlisted(1000003, 1000401, "2027-02-09 19:00:00.000Z"),
            ]
        )
        result = await TodayService(repo).recent_signups(2027, ["main", "embedded", "ag"], today=TODAY)
        assert result.waitlist_joins == 1
        repo.fetch_status_history.assert_awaited_once_with(2027)

    @pytest.mark.asyncio
    async def test_every_status_a_waitlisted_camper_can_move_to_is_read(self) -> None:
        """A camper first seen waitlisted who has since left early, or become incomplete or an inquiry, still counts."""
        for status in ["left_early", "incomplete", "inquiry", "unknown", "none"]:
            att = _first_seen(1000001, 1000200, status=status, effective_date="2027-02-09T18:00:00Z")
            history = [
                _became_waitlisted(1000001, 1000200, "2027-02-09 19:00:00.000Z", old="waitlisted", new="enrolled")
            ]

            async def fetch(year: int, status_filter: Any = None, att: Any = att) -> list[Any]:
                wanted = [status_filter] if isinstance(status_filter, str) else status_filter
                return [att] if att.status in wanted and status_filter != "enrolled" else []

            repo = MagicMock()
            repo.fetch_sessions = AsyncMock(return_value=dict(_current_2027()))
            repo.fetch_attendees_with_persons = AsyncMock(side_effect=fetch)
            repo.fetch_status_history = AsyncMock(return_value=history)
            result = await TodayService(repo).recent_signups(2027, ["main", "embedded", "ag"], today=TODAY)
            assert result.waitlist_joins == 1, status


# ---------------------------------------------------------------------------
# The embedded add in the async read: the headline (#51)
# ---------------------------------------------------------------------------


REG_DATES = {2027: {"priority_reg_date": "2026-11-11"}, 2026: {"priority_reg_date": "2025-11-12"}}


def _folding_attendees() -> list[Any]:
    """2026 at day 10 (cutoff 2025-11-22): Session 2, Starter Camp 2, 2b, Starter Camp 1 and an unoffered quest."""
    prior = _prior_2026()
    prior[1000402] = _embedded(1000402, "Quest 2", "2026-06-28", "2026-07-04", session_type="quest")

    def att(pid: int, sid: int, registered: str = "2025-11-12") -> Any:
        a = _prior_attendee(pid, 1000200, registered)
        a.expand["session"] = prior[sid]
        a.session_cm_id = sid
        return a

    return [
        att(1000001, 1000200),
        att(1000002, 1000200),
        att(1000002, 1000102),  # one camper in Session 2 and Starter Camp 2
        att(1000003, 1000202),
        att(1000006, 1000202, "2026-01-05"),  # registered after the cutoff: not yet
        att(1000004, 1000101),  # Starter Camp 1: its own row
        att(1000005, 1000402),  # Quest 2: not offered in 2027, never compared
    ]


def _folding_service() -> TodayService:
    repo = _repo_for_fill(_folding_attendees(), REG_DATES)
    prior = _prior_2026()
    prior[1000402] = _embedded(1000402, "Quest 2", "2026-06-28", "2026-07-04", session_type="quest")
    current = _current_2027()

    async def fetch_sessions(year: int, session_types: Any = None) -> dict[int, Any]:
        return dict(current if year == 2027 else prior)

    repo.fetch_sessions = AsyncMock(side_effect=fetch_sessions)
    wire_session_lineages(repo, {2026: prior, 2027: current}, STARTER_ROWS)
    service = TodayService(repo)
    service._availability = AsyncMock(return_value=_availability_2027())  # type: ignore[method-assign]
    return service


class TestFoldedSessionFill:
    @pytest.mark.asyncio
    async def test_one_session_headline_counts_the_folded_campers_once(self) -> None:
        """#51: 2026 Session 2 ∪ Starter Camp 2 ∪ 2b at the same point is 3 campers, not 4 camper-sessions."""
        service = _folding_service()
        avail = _availability_2027()
        avail.sessions = [s for s in avail.sessions if s.session_cm_id == 1000200]
        avail.teen_sessions = []
        service._availability = AsyncMock(return_value=avail)  # type: ignore[method-assign]
        result = await service.session_fill(2027, None, picked=Picked(1000200), today=date(2026, 11, 21))
        assert result.headline_prior == 3
        assert result.rows[0].prior == 4

    @pytest.mark.asyncio
    async def test_whole_scope_views_have_no_headline_override(self) -> None:
        result = await _folding_service().session_fill(
            2027, ["main", "embedded", "ag", "quest"], today=date(2026, 11, 21)
        )
        assert result.headline_prior is None

    @pytest.mark.asyncio
    async def test_a_session_with_nothing_folded_has_no_headline_override(self) -> None:
        service = _folding_service()
        avail = _availability_2027()
        avail.sessions = [s for s in avail.sessions if s.session_cm_id == 1000901]
        avail.ag_sessions = []
        avail.teen_sessions = []
        service._availability = AsyncMock(return_value=avail)  # type: ignore[method-assign]
        result = await service.session_fill(2027, None, picked=Picked(1000901), today=date(2026, 11, 21))
        assert result.headline_prior is None

    @pytest.mark.asyncio
    async def test_every_name_last_years_lists_hold_has_a_type(self) -> None:
        """Last year's lists carry names alone; the type tells a session from any other line."""
        result = await _folding_service().session_fill(
            2027, ["main", "embedded", "ag", "quest"], today=date(2026, 11, 21)
        )
        listed = {p.name for row in result.rows for p in row.prior_parts or []} - {REPEATS_NAME}
        assert listed
        assert listed <= set(result.session_types)
        assert result.session_types["Quest 2"] == "quest"  # last year's alone


def _summer(year: int, *sessions: tuple[int, str, str, str]) -> dict[int, Any]:
    """Main sessions of one season: (cm_id, name, first day, last day)."""
    return {
        cm: create_mock_session(cm, name, year=year, start_date=f"{year}-{start}", end_date=f"{year}-{end}")
        for cm, name, start, end in sessions
    }


def _held(year: int, sessions: dict[int, Any], *held: tuple[int, int], gender: str = "F") -> list[Any]:
    """One enrolled record per (camper, session), registered on the season's priority date."""
    out = []
    for pid, sid in held:
        a = create_mock_attendee(
            pid,
            sid,
            year=year,
            gender=gender,
            effective_date=REG_DATES[year]["priority_reg_date"],
            enrollment_date=f"{REG_DATES[year]['priority_reg_date']} 18:00:00.000Z",
        )
        a.expand["session"] = sessions[sid]
        out.append(a)
    return out


# 2026 Session 3 runs as two sessions in 2027. Session 2 is a plain link (kept id); Session 5 is new in 2027.
SPLIT_2026 = _summer(2026, (9200002, "Session 2", "06-21", "07-11"), (9200003, "Session 3", "07-12", "08-01"))
SPLIT_2027 = _summer(
    2027,
    (9200002, "Session 2", "06-20", "07-10"),
    (9200031, "Session 3 North", "07-11", "07-17"),
    (9200032, "Session 3 South", "07-18", "07-31"),
    (9200005, "Session 5", "08-01", "08-14"),
)
SPLIT_ROWS = (
    LineageRow(2026, 9200003, "SUM:three"),
    LineageRow(2027, 9200031, "SUM:three", role="part"),
    LineageRow(2027, 9200032, "SUM:three", role="part"),
)
# 2026: two campers in Session 2, three in Session 3. 2027: camper 1000012 holds both parts.
SPLIT_HELD_2026 = ((1000001, 9200002), (1000002, 9200002), (1000011, 9200003), (1000012, 9200003), (1000013, 9200003))
SPLIT_HELD_2027 = (
    (1000001, 9200002),
    (1000011, 9200031),
    (1000012, 9200031),
    (1000012, 9200032),
    (1000014, 9200032),
    (1000015, 9200032),
    (1000021, 9200005),
)


# The same split in two types, which the type filter can part: North is embedded, South is main
SPLIT_TWO_TYPES = {
    **SPLIT_2027,
    9200031: create_mock_session(
        9200031,
        "Session 3 North",
        year=2027,
        session_type="embedded",
        start_date="2027-07-11",
        end_date="2027-07-17",
    ),
}


async def _fill(
    *,
    prior: dict[int, Any] | None = None,
    current: dict[int, Any] | None = None,
    rows: tuple[LineageRow, ...] = SPLIT_ROWS,
    held_prior: tuple[tuple[int, int], ...] = SPLIT_HELD_2026,
    held_current: tuple[tuple[int, int], ...] = SPLIT_HELD_2027,
    older: dict[int, dict[int, Any]] | None = None,
    pick: int | None = None,
    duration: SessionLength | None = None,
    reg_dates: dict[int, dict[str, str]] = REG_DATES,
    also_prior: Sequence[Any] = (),
    types: Sequence[str] = ("main", "embedded", "ag", "quest"),
) -> Any:
    """Session fill at day 10 through the real Availability read, on one season pair."""
    prior = SPLIT_2026 if prior is None else prior
    current = SPLIT_2027 if current is None else current
    enrolled = _held(2027, current, *held_current)
    repo = _repo_for_fill([*_held(2026, prior, *held_prior), *also_prior], reg_dates)

    async def fetch_sessions(year: int, session_types: Any = None) -> dict[int, Any]:
        source = current if year == 2027 else prior
        return {k: v for k, v in source.items() if session_types is None or v.session_type in session_types}

    repo.fetch_sessions = AsyncMock(side_effect=fetch_sessions)
    repo.fetch_attendees_with_persons = AsyncMock(return_value=enrolled)
    wire_session_lineages(repo, {**(older or {}), 2026: prior, 2027: current}, rows)
    return await TodayService(repo).session_fill(
        2027, list(types), picked=Picked(pick, lengths=duration), today=date(2026, 11, 21)
    )


def _by_name(result: Any) -> dict[str, Any]:
    return {r.session_name: r for r in result.rows}


def _compared(row: Any) -> int:
    return int(row.enrolled if row.compared_enrolled is None else row.compared_enrolled)


class TestSplitSession:
    @pytest.mark.asyncio
    async def test_the_parts_compare_together_with_the_session_they_continue(self) -> None:
        """2026 Session 3 had 3 campers; its two 2027 parts have 4 (one holds both): up 1, on one row."""
        rows = _by_name(await _fill())
        north, south = rows["Session 3 North"], rows["Session 3 South"]
        assert (north.enrolled, south.enrolled) == (2, 3)  # each row still counts its own beds' campers
        assert north.prior == 3
        assert north.compared_enrolled == 4
        assert north.split_with == ["Session 3 South"]
        # The other part is not new: it is counted on North's row, and never a second time
        assert south.prior is None
        assert south.compared_enrolled is None
        assert south.split_with == ["Session 3 North"]

    @pytest.mark.asyncio
    async def test_the_total_counts_every_session_with_a_link_or_without(self) -> None:
        """Session 5 is new and has no link: its camper is in this year's side all the same."""
        result = await _fill()
        assert {r.session_name for r in result.rows if r.prior is None and r.split_with is None} == {"Session 5"}
        assert sum(r.enrolled for r in result.rows) == 1 + 2 + 3 + 1
        assert (result.total.prior, result.total.compared_enrolled) == (2 + 3, 1 + 2 + 3 + 1)

    @pytest.mark.asyncio
    async def test_a_part_of_a_split_has_no_comparison_by_cabin_group(self) -> None:
        """The comparison is the parts' together; one part's girls against all of last year's would mislead."""
        for row in _by_name(await _fill()).values():
            if row.split_with is not None:
                assert [p.prior for p in row.parts] == [None] * len(row.parts)

    @pytest.mark.asyncio
    async def test_the_part_that_kept_the_id_carries_the_comparison(self) -> None:
        prior = _summer(2026, (9200032, "Session 3", "07-12", "08-01"))
        rows = (
            LineageRow(2026, 9200032, "SUM:three"),
            LineageRow(2027, 9200031, "SUM:three", role="part"),
            LineageRow(2027, 9200032, "SUM:three", role="part"),
        )
        by_name = _by_name(await _fill(prior=prior, rows=rows, held_prior=((1000011, 9200032),)))
        assert by_name["Session 3 South"].prior == 1
        assert by_name["Session 3 South"].compared_enrolled == 4
        assert by_name["Session 3 North"].prior is None
        assert by_name["Session 3 North"].split_with == ["Session 3 South"]

    @pytest.mark.asyncio
    async def test_an_all_gender_cabin_counts_with_its_part(self) -> None:
        current = {
            **SPLIT_2027,
            9200033: create_mock_session(
                9200033, "Session 3 South AG", year=2027, session_type="ag", parent_id=9200032
            ),
        }
        held = (*SPLIT_HELD_2027, (1000016, 9200033))
        assert _by_name(await _fill(current=current, held_current=held))["Session 3 North"].compared_enrolled == 5

    @pytest.mark.asyncio
    async def test_picking_either_part_shows_both(self) -> None:
        """The headline of a pick counts every part (its scope is the lineage), so the table lists them too."""
        for pick in (9200031, 9200032):
            result = await _fill(pick=pick)
            assert [r.session_name for r in result.rows] == ["Session 3 North", "Session 3 South"]
            assert [(r.prior, r.compared_enrolled) for r in result.rows] == [(3, 4), (None, None)]
            assert result.picked_parts == ["Session 3 North", "Session 3 South"]  # the headline's title

    @pytest.mark.asyncio
    async def test_only_a_pick_in_parts_names_parts(self) -> None:
        assert (await _fill()).picked_parts is None
        assert (await _fill(pick=9200002)).picked_parts is None

    @pytest.mark.asyncio
    async def test_picking_either_part_folds_the_same_headline(self) -> None:
        """#51 reads the split's own last-year session whichever part is picked."""
        prior = {
            **SPLIT_2026,
            9200034: _embedded(9200034, "Session 3b", "2026-07-20", "2026-07-26"),
        }
        held = (*SPLIT_HELD_2026, (1000013, 9200034), (1000017, 9200034))
        for pick in (9200031, 9200032):
            assert (await _fill(prior=prior, held_prior=held, pick=pick)).headline_prior == 4

    @pytest.mark.asyncio
    async def test_a_part_alone_in_view_still_compares_with_the_others(self) -> None:
        """A type filter that hides North: half a session is never set against the whole of last year's."""
        result = await _fill(current=SPLIT_TWO_TYPES, types=["main"])
        by_name = _by_name(result)
        assert "Session 3 North" not in by_name
        south = by_name["Session 3 South"]
        assert (south.enrolled, south.prior, south.compared_enrolled) == (3, 3, 4)
        assert south.split_with == ["Session 3 North"]

    @pytest.mark.asyncio
    async def test_a_move_within_last_years_session_reads_the_same_everywhere(self) -> None:
        """Left Session 3 on day 3, joined its all-gender cabin on day 60: enrolled all along: a move
        within a program. The row and the picked headline agree at the same day."""
        ag = create_mock_session(9200039, "Session 3 AG", year=2026, session_type="ag", parent_id=9200003)
        prior = {**SPLIT_2026, 9200039: ag}

        def record(sid: int, registered: str, changed: str, status: str, status_id: int) -> Any:
            a = create_mock_attendee(1000018, sid, year=2026, status=status, status_id=status_id, gender="F")
            a.effective_date = registered
            a.enrollment_date = f"{changed} 18:00:00.000Z"
            a.expand["session"] = prior[sid]
            return a

        moved = (
            record(9200003, "2025-11-12", "2025-11-15", "cancelled", 32),
            record(9200039, "2026-01-10", "2026-01-10", "enrolled", 2),
        )
        result = await _fill(prior=prior, also_prior=moved, pick=9200031)
        assert _by_name(result)["Session 3 North"].prior == 4
        assert result.headline_prior == 4

    @pytest.mark.asyncio
    async def test_last_years_campers_count_once_too(self) -> None:
        """Two sessions last year run as three this year: a camper who held both last year is one camper."""
        prior = _summer(
            2026, (9200041, "Session 4 East", "07-12", "07-18"), (9200042, "Session 4 West", "07-19", "08-01")
        )
        current = _summer(
            2027,
            (9200043, "Session 4 A", "07-11", "07-17"),
            (9200044, "Session 4 B", "07-18", "07-24"),
            (9200045, "Session 4 C", "07-25", "07-31"),
        )
        rows = tuple(
            LineageRow(year, cm, "SUM:four", role="part")
            for year, cm in ((2026, 9200041), (2026, 9200042), (2027, 9200043), (2027, 9200044), (2027, 9200045))
        )
        result = await _fill(
            prior=prior,
            current=current,
            rows=rows,
            held_prior=((1000001, 9200041), (1000001, 9200042), (1000002, 9200042)),
            held_current=((1000001, 9200043), (1000001, 9200044), (1000001, 9200045)),
        )
        lead = _by_name(result)["Session 4 A"]
        assert (lead.prior, lead.compared_enrolled) == (2, 1)
        assert lead.split_with == ["Session 4 B", "Session 4 C"]
        assert _by_name(result)["Session 4 C"].split_with == ["Session 4 A"]
        # The breakdown adds up to the figure
        assert sum(p.prior for p in lead.prior_parts) == 2

    @pytest.mark.asyncio
    async def test_no_same_day_compares_nothing(self) -> None:
        result = await _fill(reg_dates={})
        assert all(r.prior is None and r.compared_enrolled is None and r.split_with is None for r in result.rows)


# 2026 Session 6 East and West run as one Session 6 in 2027 (a merge). Session 2 is a plain link.
MERGE_2026 = _summer(
    2026,
    (9200002, "Session 2", "06-21", "07-11"),
    (9200051, "Session 6 East", "07-12", "07-18"),
    (9200052, "Session 6 West", "07-19", "08-01"),
)
MERGE_2027 = _summer(2027, (9200002, "Session 2", "06-20", "07-10"), (9200053, "Session 6", "07-11", "07-31"))
MERGE_ROWS = (
    LineageRow(2026, 9200051, "SUM:six", role="part"),
    LineageRow(2026, 9200052, "SUM:six", role="part"),
    LineageRow(2027, 9200053, "SUM:six"),
)
# The same three campers were in both halves, and all three return
MERGE_BOTH = tuple((pid, sid) for pid in (1000001, 1000002, 1000003) for sid in (9200051, 9200052))
MERGE_BACK = tuple((pid, 9200053) for pid in (1000001, 1000002, 1000003))


async def _merge(**kwargs: Any) -> Any:
    return await _fill(
        **{
            "prior": MERGE_2026,
            "current": MERGE_2027,
            "rows": MERGE_ROWS,
            "held_prior": MERGE_BOTH,
            "held_current": MERGE_BACK,
            **kwargs,
        }
    )


class TestMergedSession:
    """Two of last year's sessions run as one this year: last year's side counts each camper once."""

    @pytest.mark.asyncio
    async def test_a_camper_in_both_halves_counts_once(self) -> None:
        row = _by_name(await _merge())["Session 6"]
        assert (row.enrolled, row.prior) == (3, 3)
        assert row.merged is True
        assert (row.compared_enrolled, row.split_with) == (None, None)  # one session this year: its own Enrolled

    @pytest.mark.asyncio
    async def test_a_picked_merge_reads_one_figure_everywhere(self) -> None:
        """The row, its cabin groups (which the table adds up) and the summer card's last year."""
        held = (*MERGE_BOTH, (1000004, 9200052))
        result = await _merge(pick=9200053, held_prior=held)
        (row,) = result.rows
        assert row.prior == 4
        assert sum(p.prior for p in row.parts) == 4
        assert result.headline_prior == 4

    @pytest.mark.asyncio
    async def test_a_move_between_the_halves_reads_one_way_everywhere(self) -> None:
        """Left East before the day, joined West after it: one stretch in the program, so enrolled on the day."""
        moved = _held(2026, MERGE_2026, (1000009, 9200051), (1000009, 9200052))
        moved[0].status, moved[0].status_id, moved[0].enrollment_date = "cancelled", 32, "2025-11-15 18:00:00.000Z"
        moved[1].effective_date, moved[1].enrollment_date = "2026-02-01", "2026-02-01 18:00:00.000Z"
        result = await _merge(pick=9200053, held_prior=(), also_prior=moved)
        assert (result.rows[0].prior, result.headline_prior) == (1, 1)
        assert [(p.name, p.prior) for p in result.rows[0].prior_parts] == [
            ("Session 6 East", 0),
            ("Session 6 West", 1),
        ]

    @pytest.mark.asyncio
    async def test_the_breakdown_puts_a_later_move_where_the_camper_was_that_day(self) -> None:
        """In West on the day, moved to East since: West's own count holds the camper, East's does not."""
        moved = _held(2026, MERGE_2026, (1000009, 9200052), (1000009, 9200051))
        moved[0].status, moved[0].status_id, moved[0].enrollment_date = "cancelled", 32, "2026-03-01 18:00:00.000Z"
        moved[1].effective_date, moved[1].enrollment_date = "2026-03-01", "2026-03-01 18:00:00.000Z"
        (row,) = (await _merge(pick=9200053, held_prior=(), also_prior=moved)).rows
        assert row.prior == 1
        assert [(p.name, p.prior) for p in row.prior_parts] == [("Session 6 East", 0), ("Session 6 West", 1)]

    @pytest.mark.asyncio
    async def test_a_later_move_to_another_cabin_group_counts_where_the_camper_was_that_day(self) -> None:
        """A girl in West on the day, in East's AG cabin since: Girls holds her on the day, AG does not."""
        prior, current = (
            {
                **sessions,
                cm_id: create_mock_session(
                    cm_id, "AG", session_type="ag", year=year, parent_id=parent, start_date=start, end_date=end
                ),
            }
            for sessions, cm_id, year, parent, start, end in (
                (MERGE_2026, 9200056, 2026, 9200051, "2026-07-12", "2026-07-18"),
                (MERGE_2027, 9200057, 2027, 9200053, "2027-07-11", "2027-07-31"),
            )
        )
        moved = _held(2026, prior, (1000009, 9200052), (1000009, 9200056))
        moved[0].status, moved[0].status_id, moved[0].enrollment_date = "cancelled", 32, "2026-03-01 18:00:00.000Z"
        moved[1].effective_date, moved[1].enrollment_date = "2026-03-01", "2026-03-01 18:00:00.000Z"
        back = ((1000001, 9200053), (1000002, 9200057))  # someone in this year's AG cabin, so its row shows
        result = await _merge(
            prior=prior, current=current, pick=9200053, held_prior=(), held_current=back, also_prior=moved
        )
        (row,) = result.rows
        assert {p.label: p.prior for p in row.parts} == {"Girls": 1, "Boys": 0, "AG": 0}
        assert (row.prior, result.headline_prior) == (1, 1)
        for figure in (row, *row.parts):
            assert sum(p.prior for p in figure.prior_parts) == figure.prior
            assert "in more than one" not in [p.name for p in figure.prior_parts]

    @pytest.mark.asyncio
    async def test_the_breakdown_says_who_was_in_both(self) -> None:
        """Each half keeps its own count, and the line that takes the repeats off makes them add up."""
        held = (*MERGE_BOTH, (1000004, 9200052))
        row = _by_name(await _merge(held_prior=held))["Session 6"]
        assert [(p.name, p.prior, p.folded) for p in row.prior_parts] == [
            ("Session 6 East", 3, False),
            ("Session 6 West", 4, False),
            ("in more than one", -3, False),
        ]
        assert sum(p.prior for p in row.prior_parts) == row.prior
        girls = next(p for p in row.parts if p.label == "Girls")
        assert sum(p.prior for p in girls.prior_parts) == girls.prior == 4

    @pytest.mark.asyncio
    async def test_with_nobody_in_both_the_breakdown_is_the_halves_alone(self) -> None:
        row = _by_name(await _merge(held_prior=((1000001, 9200051), (1000002, 9200052))))["Session 6"]
        assert [(p.name, p.prior) for p in row.prior_parts] == [("Session 6 East", 1), ("Session 6 West", 1)]

    @pytest.mark.asyncio
    async def test_all_sessions_still_counts_camper_sessions_across_rows(self) -> None:
        """Only the linked sessions count a camper once: one also in Session 2 counts on each of the two rows."""
        result = await _merge(held_prior=(*MERGE_BOTH, (1000001, 9200002)))
        assert {name: r.prior for name, r in _by_name(result).items()} == {"Session 2": 1, "Session 6": 3}
        assert result.headline_prior is None
        assert _by_name(result)["Session 2"].merged is False

    @pytest.mark.asyncio
    async def test_an_embedded_session_folded_into_a_half_counts_its_campers_once_too(self) -> None:
        prior = {**MERGE_2026, 9200054: _embedded(9200054, "Session 6b", "2026-07-20", "2026-07-26")}
        held = (*MERGE_BOTH, (1000001, 9200054), (1000008, 9200054))
        result = await _merge(prior=prior, held_prior=held, pick=9200053)
        assert (result.rows[0].prior, result.headline_prior) == (4, 4)
        assert sum(p.prior for p in result.rows[0].prior_parts) == 4

    @pytest.mark.asyncio
    async def test_a_split_whose_campers_held_two_of_last_years_sessions_adds_up_too(self) -> None:
        """Two sessions into two: the split's own row carries both, with the same line in its breakdown."""
        prior = _summer(2026, (9200003, "Session 3", "07-12", "07-18"), (9200004, "Session 3 Late", "07-19", "08-01"))
        rows = (
            LineageRow(2026, 9200003, "SUM:three", role="part"),
            LineageRow(2026, 9200004, "SUM:three", role="part"),
            *SPLIT_ROWS[1:],
        )
        held = ((1000011, 9200003), (1000011, 9200004), (1000012, 9200004))
        row = _by_name(await _fill(prior=prior, rows=rows, held_prior=held))["Session 3 North"]
        assert row.prior == 2
        assert [(p.name, p.prior) for p in row.prior_parts] == [
            ("Session 3", 1),
            ("Session 3 Late", 2),
            ("in more than one", -1),
        ]


class TestOtherLinksKeepTheirFigures:
    """A split's rule, and a merge's, touch no other link."""

    @staticmethod
    def _plain(row: Any) -> bool:
        return row.compared_enrolled is None and row.split_with is None

    @pytest.mark.asyncio
    async def test_a_plain_link_and_a_session_with_no_link(self) -> None:
        rows = _by_name(await _fill())
        assert (rows["Session 2"].enrolled, rows["Session 2"].prior) == (1, 2)
        assert (rows["Session 5"].enrolled, rows["Session 5"].prior) == (1, None)
        assert self._plain(rows["Session 2"])
        assert self._plain(rows["Session 5"])
        assert not any(r.merged for r in rows.values())

    @pytest.mark.asyncio
    async def test_a_merge_adds_both_of_last_years_sessions(self) -> None:
        prior = _summer(
            2026, (9200051, "Session 6 East", "07-12", "07-18"), (9200052, "Session 6 West", "07-19", "08-01")
        )
        current = _summer(2027, (9200053, "Session 6", "07-11", "07-31"))
        rows = (
            LineageRow(2026, 9200051, "SUM:six", role="part"),
            LineageRow(2026, 9200052, "SUM:six", role="part"),
            LineageRow(2027, 9200053, "SUM:six"),
        )
        result = await _fill(
            prior=prior,
            current=current,
            rows=rows,
            held_prior=((1000001, 9200051), (1000002, 9200051), (1000003, 9200052)),
            held_current=((1000001, 9200053), (1000002, 9200053)),
        )
        (row,) = result.rows
        assert (row.enrolled, row.prior) == (2, 3)
        assert self._plain(row)

    @pytest.mark.asyncio
    async def test_a_session_that_skipped_last_season_is_new(self) -> None:
        """Linked to 2025, not run in 2026: nothing last year to compare with, split or not."""
        older = {2025: _summer(2025, (9200003, "Session 3", "07-13", "08-02"))}
        rows = (LineageRow(2025, 9200003, "SUM:three"), *SPLIT_ROWS[1:])
        prior = _summer(2026, (9200002, "Session 2", "06-21", "07-11"))
        by_name = _by_name(await _fill(prior=prior, rows=rows, older=older, held_prior=((1000001, 9200002),)))
        for name in ("Session 3 North", "Session 3 South"):
            assert by_name[name].prior is None
            assert self._plain(by_name[name])

    @pytest.mark.asyncio
    async def test_parts_that_each_have_their_own_match_compare_one_by_one(self) -> None:
        """The season after a split: both parts kept their ids, so neither reads as new and each has its own figure."""
        prior = _summer(
            2026, (9200031, "Session 3 North", "07-12", "07-18"), (9200032, "Session 3 South", "07-19", "08-01")
        )
        rows = tuple(LineageRow(2026, cm, "SUM:three", role="part") for cm in (9200031, 9200032))
        by_name = _by_name(
            await _fill(prior=prior, rows=rows, held_prior=((1000001, 9200031), (1000001, 9200032), (1000002, 9200032)))
        )
        assert (by_name["Session 3 North"].enrolled, by_name["Session 3 North"].prior) == (2, 1)
        assert (by_name["Session 3 South"].enrolled, by_name["Session 3 South"].prior) == (3, 2)
        assert self._plain(by_name["Session 3 North"])
        assert self._plain(by_name["Session 3 South"])

    @pytest.mark.asyncio
    async def test_a_pick_of_one_such_part_still_lists_both(self) -> None:
        """Recent sign-ups and the headline count the whole pick, so the table's total does too."""
        prior = _summer(
            2026, (9200031, "Session 3 North", "07-12", "07-18"), (9200032, "Session 3 South", "07-19", "08-01")
        )
        rows = tuple(LineageRow(2026, cm, "SUM:three", role="part") for cm in (9200031, 9200032))
        result = await _fill(prior=prior, rows=rows, held_prior=((1000001, 9200031), (1000002, 9200032)), pick=9200032)
        assert [(r.session_name, r.prior) for r in result.rows] == [("Session 3 North", 1), ("Session 3 South", 1)]
        assert result.picked_parts == ["Session 3 North", "Session 3 South"]

    @pytest.mark.asyncio
    async def test_either_such_pick_reads_one_headline_with_what_folded_into_any_part(self) -> None:
        """#51 over every part: an embedded session folded into South is last year's figure for a pick of North too."""
        prior = {
            **_summer(
                2026, (9200031, "Session 3 North", "07-12", "07-18"), (9200032, "Session 3 South", "07-19", "08-01")
            ),
            9200034: _embedded(9200034, "Session 3b", "2026-07-20", "2026-07-26"),
        }
        rows = tuple(LineageRow(2026, cm, "SUM:three", role="part") for cm in (9200031, 9200032))
        held = ((1000001, 9200031), (1000002, 9200031), (1000003, 9200032), (1000004, 9200034))
        for pick in (9200031, 9200032):
            assert (await _fill(prior=prior, rows=rows, held_prior=held, pick=pick)).headline_prior == 4


# ---------------------------------------------------------------------------
# A length picked: the page compares every session that long, and no row has a last-year figure (2026-12-22)
# ---------------------------------------------------------------------------


def _dated(
    year: int, cm_id: int, name: str, start: str, end: str, kind: str = "main", parent: int | None = None
) -> Any:
    return create_mock_session(
        cm_id,
        name,
        year=year,
        session_type=kind,
        start_date=f"{year}-{start}",
        end_date=f"{year}-{end}",
        parent_id=parent,
    )


# Every session kept its id, so with no length picked each compares with itself. Session 2 went from 3 weeks to 2 and
# Session 4 from 2 weeks to 2.5; 2a and 3a are not run in 2027; CIT went from 4 weeks to 3. An embedded session names
# the main one it runs inside as its parent, as the CampMinder sync writes it.
LENGTH_2026 = {
    s.cm_id: s
    for s in (
        _dated(2026, 9300001, "Starter Camp", "06-07", "06-12"),
        _dated(2026, 9300002, "Session 2", "06-14", "07-03"),
        _dated(2026, 9300021, "Session 2a", "06-14", "06-26", "embedded", 9300002),
        _dated(2026, 9300003, "Session 3", "07-05", "07-24"),
        _dated(2026, 9300031, "Session 3 AG", "07-05", "07-24", "ag", 9300003),
        _dated(2026, 9300032, "Session 3a", "07-05", "07-17", "embedded", 9300003),
        _dated(2026, 9300004, "Session 4", "07-26", "08-07"),
        _dated(2026, 9300041, "Session 4 AG", "07-26", "08-07", "ag", 9300004),
        _dated(2026, 9300005, "CIT", "06-07", "07-03", "scit"),
        _dated(2026, 9300006, "Quest 1", "06-14", "06-26", "quest"),
    )
}
LENGTH_2027 = {
    s.cm_id: s
    for s in (
        _dated(2027, 9300001, "Starter Camp", "06-13", "06-18"),
        _dated(2027, 9300002, "Session 2", "06-20", "07-02"),
        _dated(2027, 9300022, "Session 2 AG", "06-20", "07-02", "ag", 9300002),
        _dated(2027, 9300003, "Session 3", "07-04", "07-23"),
        _dated(2027, 9300004, "Session 4", "07-25", "08-10"),
        _dated(2027, 9300005, "CIT", "06-13", "07-02", "scit"),
    )
}
# (first camper, session, how many)
LENGTH_HELD_2026 = (
    (1000101, 9300001, 2),
    (1000111, 9300002, 4),
    (1000121, 9300021, 2),
    (1000131, 9300003, 5),
    (1000141, 9300031, 1),
    (1000151, 9300032, 1),
    (1000161, 9300004, 5),
    (1000171, 9300041, 1),
    (1000181, 9300005, 7),
    (1000191, 9300006, 3),
)
LENGTH_HELD_2027 = (
    (1000201, 9300001, 3),
    (1000211, 9300002, 5),
    (1000221, 9300022, 1),
    (1000231, 9300003, 6),
    (1000241, 9300004, 4),
    (1000251, 9300005, 2),
)
AT_CAMP = ("main", "embedded", "ag")


def _each(held: Sequence[tuple[int, int, int]]) -> tuple[tuple[int, int], ...]:
    return tuple((first + i, sid) for first, sid, n in held for i in range(n))


async def _fill_length(duration: SessionLength | None, **over: Any) -> Any:
    given: dict[str, Any] = {
        "prior": LENGTH_2026,
        "current": LENGTH_2027,
        "rows": (),
        "held_prior": _each(LENGTH_HELD_2026),
        "held_current": _each(LENGTH_HELD_2027),
        "types": AT_CAMP,
        **over,
    }
    return await _fill(duration=duration, **given)


def _counted(result: Any) -> list[tuple[str, int]]:
    return [(p.name, p.prior) for p in result.length.counted]


class TestLengthPicked:
    @pytest.mark.asyncio
    async def test_two_week_compares_with_every_two_week_session_last_year(self) -> None:
        """Not with 2026's Session 2, which ran three weeks. An embedded session is its own length."""
        result = await _fill_length("2-week")
        assert [(r.session_name, r.enrolled) for r in result.rows] == [("Session 2", 6)]
        assert result.length.prior == 9
        assert _counted(result) == [("Session 4", 6), ("Session 2a", 2), ("Session 3a", 1)]
        assert result.length.missing_year is None

    @pytest.mark.asyncio
    @pytest.mark.parametrize("dates", [REG_DATES, {2027: REG_DATES[2027]}], ids=["compared", "no comparison"])
    async def test_every_row_is_the_row_with_nothing_picked(self, dates: dict[int, dict[str, str]]) -> None:
        """A length pick is a plain filter (owner, 2026-12-23): sessions, their cabin groups and the length's own row."""
        whole = await _fill_length(None, reg_dates=dates)
        length_of = {sid: r.length for r in whole.lengths.rows for sid in r.session_cm_ids}
        seen = 0
        for length in ("1-week", "2-week", "2.5-week", "3-week"):
            result = await _fill_length(length, reg_dates=dates)
            assert result.rows == [r for r in whole.rows if length_of[r.session_cm_id] == length]
            assert result.lengths.rows == [r for r in whole.lengths.rows if r.length == length]
            assert result.durations == [length]
            seen += len(result.rows)
        assert seen == len(whole.rows)
        assert whole.durations == []

    @pytest.mark.asyncio
    async def test_a_session_keeps_its_own_match_beside_the_lengths_figure(self) -> None:
        """2026's Session 2 ran three weeks with 2a inside it: the row still compares with both."""
        result = await _fill_length("2-week")
        assert [(r.session_name, r.enrolled, r.prior) for r in result.rows] == [("Session 2", 6, 4 + 2)]
        assert _lengths(result) == [("2-week", [9300002], 9, [("Session 2a", 2), ("Session 3a", 1), ("Session 4", 6)])]

    @pytest.mark.asyncio
    async def test_the_total_reads_every_session_of_the_length(self) -> None:
        figures: dict[SessionLength, int] = {"1-week": 2, "2-week": 9, "3-week": 10}
        for length, figure in figures.items():
            result = await _fill_length(length)
            assert result.length.prior == figure

    @pytest.mark.asyncio
    async def test_all_gender_cabins_count_in_their_session(self) -> None:
        """Session 4 ran 5 campers and 1 in its AG cabin: one line, 6. The cabin is never a line of its own."""
        assert ("Session 4", 6) in _counted(await _fill_length("2-week"))
        result = await _fill_length("3-week")
        assert _counted(result) == [("Session 3", 6), ("Session 2", 4)]

    @pytest.mark.asyncio
    async def test_an_embedded_session_as_long_as_its_parent_counts_too(self) -> None:
        """Both are the picked length, and each is a line of its own; only an AG cabin is counted in its parent."""
        inside = _dated(2026, 9300042, "Session 4a", "07-26", "08-05", "embedded", 9300004)
        held = (*_each(LENGTH_HELD_2026), (1000501, 9300042), (1000502, 9300042))
        result = await _fill_length("2-week", prior={**LENGTH_2026, 9300042: inside}, held_prior=held)
        assert _counted(result) == [("Session 4", 6), ("Session 2a", 2), ("Session 4a", 2), ("Session 3a", 1)]
        assert result.length.prior == 11

    @pytest.mark.asyncio
    async def test_a_length_last_year_did_not_run_has_no_comparison(self) -> None:
        result = await _fill_length("2.5-week")
        assert [(r.session_name, r.enrolled) for r in result.rows] == [("Session 4", 4)]
        assert (result.length.prior, result.length.counted, result.length.missing_year) == (None, [], 2026)

    @pytest.mark.asyncio
    async def test_a_length_this_year_does_not_run_has_none_either(self) -> None:
        """A link opened in another season: last year's campers did not leave, the length is not offered."""
        current = {k: v for k, v in LENGTH_2027.items() if k != 9300003}
        result = await _fill_length("3-week", current=current, held_current=())
        assert (result.length.prior, result.length.missing_year) == (None, 2027)
        assert result.rows == []
        assert _lengths(result) == [("3-week", [], 10, [("Session 2", 4), ("Session 3", 6)])]

    @pytest.mark.asyncio
    async def test_this_year_ran_a_length_when_campers_are_in_it(self) -> None:
        """The same rule as last year's: a session CampMinder no longer returns still ran if campers are in it, and
        its row shows them."""
        gone = _dated(2027, 9300003, "Session 3", "07-04", "07-23")
        gone.retired_at = "2026-11-05 00:00:00.000Z"
        result = await _fill_length("3-week", current={**LENGTH_2027, 9300003: gone})
        assert [(r.session_name, r.enrolled) for r in result.rows] == [("Session 3", 6)]
        assert (result.length.prior, result.length.missing_year) == (10, None)
        nobody = tuple(h for h in LENGTH_HELD_2027 if h[1] != 9300003)
        empty = await _fill_length("3-week", current={**LENGTH_2027, 9300003: gone}, held_current=_each(nobody))
        assert empty.length.missing_year == 2027

    @pytest.mark.asyncio
    async def test_a_length_only_a_teen_program_ran_says_so(self) -> None:
        """CIT ran 27 days in 2026: no camp session of 4+ weeks, but a teen program of that length. The page says so
        instead of a flat no program. Teens are still never counted in the length."""
        long = _dated(2027, 9300007, "Session 7", "07-01", "08-05")  # 36 days
        held = (*_each(LENGTH_HELD_2027), (1000601, 9300007))
        result = await _fill_length("4-week+", current={**LENGTH_2027, 9300007: long}, held_current=held)
        assert (result.length.prior, result.length.missing_year, result.length.teens_only) == (None, 2026, True)

    @pytest.mark.asyncio
    async def test_a_length_nothing_ran_is_not_teens_only(self) -> None:
        """No camp session and no teen program of the length: the plain no program."""
        result = await _fill_length("2.5-week")
        assert (result.length.missing_year, result.length.teens_only) == (2026, False)
        # CIT ran 20 days in 2027, so 4+ weeks was run by no teen program there
        none = await _fill_length("4-week+")
        assert (none.length.missing_year, none.length.teens_only) == (2027, False)

    @pytest.mark.asyncio
    async def test_a_length_not_run_is_known_with_no_registration_dates_too(self) -> None:
        """Nothing compares then, so ``length`` is null, and the empty table still has to say why it is empty."""
        current = {k: v for k, v in LENGTH_2027.items() if k != 9300003}
        for dates in (REG_DATES, {2027: REG_DATES[2027]}):
            result = await _fill_length("3-week", current=current, held_current=(), reg_dates=dates)
            assert (result.rows, result.length_teens_only) == ([], True)  # CIT ran 20 days
            ran = await _fill_length("2-week", reg_dates=dates)
            assert ran.length_teens_only is False

    @pytest.mark.asyncio
    async def test_a_length_no_season_ran_has_no_table(self) -> None:
        result = await _fill_length("4-week+")
        assert (result.rows, result.lengths, result.length_teens_only) == ([], None, False)

    @pytest.mark.asyncio
    async def test_a_length_both_ran_is_never_teens_only(self) -> None:
        assert (await _fill_length("3-week")).length.teens_only is False

    @pytest.mark.asyncio
    async def test_the_answer_names_its_own_length(self) -> None:
        """The page holds one pick's answer on screen while the next loads, so the words come from the answer."""
        for length in ("2-week", "2.5-week"):
            assert (await _fill_length(length)).length.durations == [length]

    @pytest.mark.asyncio
    async def test_a_session_campminder_no_longer_returns_did_not_run(self) -> None:
        gone = _dated(2026, 9300009, "Session 9", "08-08", "08-24")
        gone.retired_at = "2026-01-05 00:00:00.000Z"
        result = await _fill_length("2.5-week", prior={**LENGTH_2026, 9300009: gone})
        assert result.length.missing_year == 2026
        # With campers in it, it ran: they are in the headline too, so the total counts them
        ran = await _fill_length(
            "2.5-week",
            prior={**LENGTH_2026, 9300009: gone},
            held_prior=(*_each(LENGTH_HELD_2026), (1000401, 9300009)),
        )
        assert ran.length.prior == 1

    @pytest.mark.asyncio
    async def test_last_year_is_read_at_the_same_day(self) -> None:
        """Registered after the day, or gone by it: not counted, on the total and the line alike."""
        late, gone = (_held(2026, LENGTH_2026, (pid, 9300004))[0] for pid in (1000301, 1000302))
        late.effective_date = "2026-02-01"
        late.enrollment_date = "2026-02-01 18:00:00.000Z"
        gone.status, gone.status_id, gone.enrollment_date = "cancelled", 32, "2025-11-14 18:00:00.000Z"
        result = await _fill_length("2-week", also_prior=(late, gone))
        assert result.length.prior == 9

    @pytest.mark.asyncio
    async def test_a_split_into_two_lengths_keeps_its_rows_and_the_length_reads_each_part_alone(self) -> None:
        """Two 2027 parts of last year's Session 3, one of 1 week and one of 2. The row with the comparison is the one
        it is on with nothing picked; the length counts each part under its own, and a camper in both in each."""
        held = (*SPLIT_HELD_2027, (1000012, 9200005))
        result = await _fill(duration="2-week", held_current=held)
        assert [(r.session_name, r.enrolled) for r in result.rows] == [("Session 3 South", 3), ("Session 5", 2)]
        assert result.rows == [
            r for r in (await _fill(held_current=held)).rows if r.session_cm_id in (9200032, 9200005)
        ]
        assert result.rows[0].split_with == ["Session 3 North"]
        assert result.rows[0].split_length == "1-week"  # North's, which is out of view
        assert result.length.missing_year == 2026  # both of 2026's sessions ran three weeks

    @pytest.mark.asyncio
    async def test_a_split_led_by_a_session_with_no_dates_still_answers(self) -> None:
        """Its length is not known, so the other part names it and says no length."""
        undated = _dated(2027, 9200031, "Session 3 North", "07-11", "07-17")
        undated.end_date = ""
        result = await _fill(current={**SPLIT_2027, 9200031: undated})
        parts = [(r.session_name, r.split_length) for r in result.rows if r.split_with]
        assert sorted(parts) == [("Session 3 North", None), ("Session 3 South", None)]

    @pytest.mark.asyncio
    async def test_with_no_registration_dates_there_is_no_comparison(self) -> None:
        result = await _fill_length("2-week", reg_dates={2027: REG_DATES[2027]})
        assert result.prior_unavailable_reason == "no_registration_anchor"
        assert result.length is None

    @pytest.mark.asyncio
    async def test_with_no_length_picked_each_session_still_compares_with_itself(self) -> None:
        """By session lineage, with an unmatched embedded session on the session that holds it, exactly as before."""
        result = await _fill_length(None)
        assert result.length is None
        assert {r.session_name: (r.enrolled, r.prior) for r in result.rows} == {
            "Starter Camp": (3, 2),
            "Session 2": (6, 4 + 2),
            "Session 3": (6, 6 + 1),
            "Session 4": (4, 6),
        }

    @pytest.mark.asyncio
    async def test_one_picked_session_is_unchanged(self) -> None:
        result = await _fill_length(None, pick=9300004)
        assert result.length is None
        assert [(r.session_name, r.prior) for r in result.rows] == [("Session 4", 6)]


# ---------------------------------------------------------------------------
# By program length, under Session fill (owner, 2026-12-22)
# ---------------------------------------------------------------------------


def _lengths(result: Any) -> list[tuple[str, list[int], int | None, list[tuple[str, int]]]]:
    return [
        (r.length, r.session_cm_ids, r.prior, [(p.name, p.prior) for p in r.prior_sessions])
        for r in result.lengths.rows
    ]


class TestByProgramLength:
    @pytest.mark.asyncio
    async def test_each_length_compares_with_every_session_of_that_length_last_year(self) -> None:
        """Shortest first; a session's cabins count in it, an embedded session under its own length."""
        assert _lengths(await _fill_length(None)) == [
            ("1-week", [9300001], 2, [("Starter Camp", 2)]),
            ("2-week", [9300002], 9, [("Session 2a", 2), ("Session 3a", 1), ("Session 4", 6)]),
            ("2.5-week", [9300004], None, []),
            ("3-week", [9300003], 10, [("Session 2", 4), ("Session 3", 6)]),
        ]

    @pytest.mark.asyncio
    async def test_a_length_reads_what_the_picked_length_does(self) -> None:
        """The table's row and the page with that length picked are one figure."""
        table = (await _fill_length(None)).lengths
        for row in table.rows:
            assert (await _fill_length(row.length)).length.prior == row.prior

    @pytest.mark.asyncio
    async def test_a_length_this_year_does_not_run_is_still_a_row(self) -> None:
        current = {k: v for k, v in LENGTH_2027.items() if k != 9300003}
        held = tuple(h for h in LENGTH_HELD_2027 if h[1] != 9300003)
        result = await _fill_length(None, current=current, held_current=_each(held))
        assert _lengths(result)[-1] == ("3-week", [], 10, [("Session 2", 4), ("Session 3", 6)])
        # Session fill's total counts Session 3, and the 3a that ran inside it, on one grey row
        (gone,) = result.total.outside_rows["camp"]
        assert [(p.name, p.prior) for p in gone.prior_parts] == [("Session 3", 6), ("Session 3a", 1)]
        assert (gone.kind, gone.prior_year_count) == ("not_offered", 7)

    @pytest.mark.asyncio
    async def test_every_session_that_ran_and_is_matched_or_added_needs_no_grey_row(self) -> None:
        result = await _fill_length(None)
        assert result.total.outside_rows == {}
        assert result.total.prior == sum(r.prior for r in result.rows) == sum(r.prior or 0 for r in result.lengths.rows)

    @pytest.mark.asyncio
    async def test_it_counts_camp_sessions_only(self) -> None:
        """Quests and teen programs have no length, whatever else the page shows."""
        camp = await _fill_length(None)
        summer = await _fill_length(None, types=("main", "embedded", "ag", "quest", "scit", "tli"))
        assert summer.lengths == camp.lengths
        assert any(r.session_type == "scit" for r in summer.rows)

    @pytest.mark.asyncio
    @pytest.mark.parametrize("types", [("quest",), ("scit", "tli")])
    async def test_quests_and_teens_have_no_table(self, types: tuple[str, ...]) -> None:
        assert (await _fill_length(None, types=types)).lengths is None

    @pytest.mark.asyncio
    async def test_a_picked_session_has_no_table(self) -> None:
        assert (await _fill_length(None, pick=9300004)).lengths is None

    @pytest.mark.asyncio
    async def test_a_camper_in_both_parts_of_a_split_counts_in_each(self) -> None:
        """2026's Session 3 ran three weeks; its two 2027 parts run one and two, so neither is set against it."""
        result = await _fill()
        assert _lengths(result) == [
            ("1-week", [9200031], None, []),
            ("2-week", [9200032, 9200005], None, []),
            ("3-week", [9200002], 5, [("Session 2", 2), ("Session 3", 3)]),
        ]
        (twice,) = result.total.outside_rows["camp"]
        assert (twice.kind, twice.enrolled, twice.prior_year_count) == ("repeats", 1, None)

    @pytest.mark.asyncio
    async def test_with_no_registration_dates_the_lengths_have_no_comparison(self) -> None:
        result = await _fill_length(None, reg_dates={2027: REG_DATES[2027]})
        assert _lengths(result) == [
            ("1-week", [9300001], None, []),
            ("2-week", [9300002], None, []),
            ("2.5-week", [9300004], None, []),
            ("3-week", [9300003], None, []),
        ]
        assert result.total is None

    @pytest.mark.asyncio
    async def test_a_session_campminder_no_longer_returns_did_not_run(self) -> None:
        gone = _dated(2026, 9300009, "Session 9", "08-08", "08-24")
        gone.retired_at = "2026-01-05 00:00:00.000Z"
        result = await _fill_length(None, prior={**LENGTH_2026, 9300009: gone})
        assert _lengths(result)[2] == ("2.5-week", [9300004], None, [])
        assert result.total.outside_rows == {}

    @pytest.mark.asyncio
    async def test_a_session_this_year_campminder_no_longer_returns_did_not_run(self) -> None:
        """As Forecast's table and the page with that length picked read it: not run, never a fall to nobody."""
        gone = _dated(2027, 9300003, "Session 3", "07-04", "07-23")
        gone.retired_at = "2026-11-05 00:00:00.000Z"
        current = {**LENGTH_2027, 9300003: gone}
        nobody = _each(tuple(h for h in LENGTH_HELD_2027 if h[1] != 9300003))
        result = await _fill_length(None, current=current, held_current=nobody)
        assert _lengths(result)[-1] == ("3-week", [], 10, [("Session 2", 4), ("Session 3", 6)])
        # With campers in it, it ran
        held = await _fill_length(None, current=current)
        assert _lengths(held)[-1][:2] == ("3-week", [9300003])
