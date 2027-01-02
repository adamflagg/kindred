"""A session whose match in the other season was cancelled is not compared (``left_out``), and everything that reads two
seasons side by side asks that one function. Made-up sessions."""

from __future__ import annotations

import ast
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from api.services.season_pairing import apart_sessions, left_out, pair_season, scope_across_seasons
from api.utils.session_metrics import Picked
from bunking.session_lineage import LineageRow, SessionLineages

REPO = Path(__file__).resolve().parents[4]
CANCELLED = "2024-12-20 20:00:00.000Z"
# Session 2 has an all-gender cabin, and a short session inside its dates; 2024's is another one each year
S1, S2, AG, TASTE, SHORT, QUEST, SCIT, SCIT_B, TLI = 11, 12, 13, 14, 15, 16, 17, 18, 19
WINTER, FAMILY, ADULT_REG, HEBREW_A, HEBREW_B = 31, 32, 33, 34, 35


def _session(
    year: int, cm_id: int, kind: str = "main", days: tuple[str, str] = ("06-15", "06-28"), parent: int = 0
) -> Any:
    return SimpleNamespace(
        year=year,
        cm_id=cm_id,
        name=f"Session {cm_id}",
        session_type=kind,
        start_date=f"{year}-{days[0]}",
        end_date=f"{year}-{days[1]}",
        parent_id=parent or None,
        retired_at="",
        cancelled_at="",
    )


def _summer(year: int) -> list[Any]:
    return [
        _session(year, S1),
        _session(year, S2, days=("07-01", "07-21")),
        _session(year, AG, "ag", ("07-01", "07-21"), S2),
        _session(year, TASTE, "embedded", ("06-15", "06-20")),
        _session(year, QUEST, "quest", ("07-01", "07-10")),
        _session(year, SCIT, "scit", ("06-15", "07-10")),
        _session(year, SCIT_B, "scit", ("07-15", "08-01")),
    ]


class Camp:
    """Seasons of sessions, some cancelled: what a page reads (``running``) and what the lineages see (all of them)."""

    def __init__(self, *sessions: Any, cancelled: set[tuple[int, int]], rows: tuple[LineageRow, ...] = ()) -> None:
        for session in sessions:
            if (session.year, session.cm_id) in cancelled:
                session.cancelled_at = CANCELLED
        self.sessions = sessions
        self.lineages = SessionLineages(rows, sessions)

    def running(self, year: int) -> dict[int, Any]:
        return {s.cm_id: s for s in self.sessions if s.year == year and not s.cancelled_at}

    def left_out(self, year: int, beside: int) -> set[int]:
        return set(left_out(self.running(year), year, beside, self.lineages))


def _camp(*cancelled: tuple[int, int], rows: tuple[LineageRow, ...] = ()) -> Camp:
    return Camp(*_summer(2024), *_summer(2025), cancelled=set(cancelled), rows=rows)


def test_nothing_is_left_out_while_nothing_was_cancelled() -> None:
    camp = _camp()
    assert camp.left_out(2025, 2024) == camp.left_out(2024, 2025) == set()


def test_a_session_whose_match_was_cancelled_is_left_out_in_both_directions() -> None:
    assert _camp((2024, TASTE)).left_out(2025, 2024) == {TASTE}
    assert _camp((2025, TASTE)).left_out(2024, 2025) == {TASTE}


def test_it_takes_its_all_gender_cabins_along() -> None:
    assert _camp((2024, S2), (2024, AG)).left_out(2025, 2024) == {S2, AG}


def test_a_session_that_is_new_or_not_offered_any_more_is_compared_as_ever() -> None:
    camp = Camp(*_summer(2024), _session(2024, 90), *_summer(2025), _session(2025, 91), cancelled={(2024, S1)})
    assert camp.left_out(2025, 2024) == {S1}
    assert camp.left_out(2024, 2025) == set()


def test_a_season_that_is_not_next_to_it_is_matched_by_its_own_match() -> None:
    camp = Camp(*_summer(2023), *_summer(2024), *_summer(2025), cancelled={(2024, TASTE)})
    assert camp.left_out(2025, 2023) == camp.left_out(2023, 2025) == set()
    assert camp.left_out(2023, 2024) == {TASTE}


def test_a_session_in_parts_is_left_out_only_when_every_part_was_cancelled() -> None:
    parts = (_session(2024, 21), _session(2024, 22))
    rows = tuple(LineageRow(2024, part.cm_id, f"ID:{S1}", "part") for part in parts)
    year = [_session(2025, S1)]
    assert Camp(*parts, *year, cancelled={(2024, 21)}, rows=rows).left_out(2025, 2024) == set()
    assert Camp(*parts, *year, cancelled={(2024, 21), (2024, 22)}, rows=rows).left_out(2025, 2024) == {S1}


def test_a_teen_program_matches_by_program() -> None:
    one = _camp((2024, SCIT))
    assert one.left_out(2025, 2024) == set()
    assert _camp((2024, SCIT), (2024, SCIT_B)).left_out(2025, 2024) == {SCIT, SCIT_B}
    # A new id for the same program: no lineage reaches it
    renamed = Camp(
        _session(2024, S1),
        _session(2024, 98, "tli", ("06-15", "07-10")),
        _session(2025, S1),
        _session(2025, TLI, "tli", ("06-15", "07-10")),
        cancelled={(2024, 98)},
    )
    assert renamed.left_out(2025, 2024) == {TLI}


def test_a_winter_filed_a_year_late_is_matched_by_the_season_it_belongs_to() -> None:
    camp = Camp(
        _session(2025, WINTER, "teen", ("01-10", "01-12")),
        _session(2025, 99, "teen", ("12-28", "12-30")),
        rows=(LineageRow(2025, 99, f"ID:{WINTER}", "member", 2026),),
        cancelled={(2025, WINTER)},
    )
    assert camp.left_out(2025, 2024) == {99}
    assert camp.left_out(2025, 2026) == set()


def test_a_weekend_takes_its_adult_registration_along_and_hebrew_is_one_program() -> None:
    def weekends(year: int, classes: tuple[int, ...]) -> list[Any]:
        return [
            _session(year, FAMILY, "family", ("09-05", "09-07")),
            _session(year, ADULT_REG, "family_adult", ("09-05", "09-07"), FAMILY),
            *(_session(year, sid, "hebrew", ("09-10", "12-10")) for sid in classes),
        ]

    season = [*weekends(2024, (HEBREW_A, HEBREW_B)), *weekends(2025, (36,))]
    cancelled = {(2024, FAMILY), (2024, ADULT_REG), (2024, HEBREW_A)}
    assert Camp(*season, cancelled=cancelled).left_out(2025, 2024) == {FAMILY, ADULT_REG}
    assert Camp(*season, cancelled={*cancelled, (2024, HEBREW_B)}).left_out(2025, 2024) == {FAMILY, ADULT_REG, 36}


def _with_short(*cancelled: tuple[int, int]) -> Camp:
    """Last year only, a short session inside Session 2's dates, which today adds to Session 2's figure."""
    short = _session(2024, SHORT, "embedded", ("07-05", "07-09"))
    return Camp(*_summer(2024), short, *_summer(2025), cancelled=set(cancelled))


def test_a_session_added_in_to_one_left_out_goes_with_it() -> None:
    camp = _with_short((2025, S2), (2025, AG))
    assert camp.left_out(2024, 2025) == {S2, AG, SHORT}


def test_a_session_whose_own_match_was_cancelled_is_never_added_in_to_another() -> None:
    camp = Camp(*_summer(2024), *_summer(2025), cancelled={(2025, TASTE)})
    now, before = camp.running(2025), camp.running(2024)
    assert pair_season(now, set(now), before, camp.lineages, 2025, 2024).folds == {}
    picked = scope_across_seasons(
        {2024: before, 2025: now}, 2024, None, Picked(S1, picked_in=2025), camp.lineages, beside=2025
    )[0]
    assert picked == {S1}


def test_the_pairing_says_what_is_gone_from_last_year_and_what_stands_alone_this_year() -> None:
    camp = _with_short((2025, S2), (2025, AG), (2024, QUEST))
    now, before = camp.running(2025), camp.running(2024)
    pairing = pair_season(now, set(now), before, camp.lineages, 2025, 2024)
    assert (pairing.off, pairing.alone) == ({S2: S2, AG: S2, SHORT: S2}, {QUEST: QUEST})
    # As a page says it: Session 2 with its cabin's campers and the short session's
    [off] = apart_sessions(pairing.off, before, lambda sid: {S2: 40, AG: 5, SHORT: 9}[sid])
    assert (off.cm_id, off.name, off.campers) == (S2, "Session 12", 54)
    [alone] = apart_sessions(pairing.alone, now)
    assert (alone.cm_id, alone.campers) == (QUEST, None)
    assert pairing.folds == {}
    assert set(pairing.matched) == {S1, TASTE}


@pytest.mark.parametrize(
    ("picked", "year", "beside", "counted"),
    [
        pytest.param(Picked(), 2025, 2024, {S1, S2, AG, SCIT, SCIT_B}, id="nothing picked, this year"),
        pytest.param(Picked(), 2024, 2025, {S1, AG, S2, SCIT, SCIT_B}, id="nothing picked, last year"),
        pytest.param(Picked((S1, QUEST)), 2025, 2024, {S1}, id="two picked, one of them not compared"),
        pytest.param(Picked((S1, TASTE), picked_in=2025), 2024, 2025, {S1}, id="the same, picked in another season"),
        pytest.param(Picked(QUEST), 2025, 2024, set(), id="one picked"),
        pytest.param(Picked((S1,), kinds=("quest",)), 2025, 2024, {S1}, id="a kind picked whole beside one"),
        pytest.param(Picked((S1,), kinds=("quest",)), 2025, None, {S1, QUEST}, id="with no season beside it"),
        pytest.param(Picked(lengths=("2-week", "1-week")), 2024, 2025, {S1}, id="two lengths"),
    ],
)
def test_a_page_counts_no_session_that_is_not_compared(
    picked: Picked, year: int, beside: int | None, counted: set[int]
) -> None:
    camp = Camp(*_summer(2024), *_summer(2025), cancelled={(2024, QUEST), (2025, TASTE)})
    seasons = {2024: camp.running(2024), 2025: camp.running(2025)}
    scope, _ = scope_across_seasons(seasons, year, None, picked, camp.lineages, beside=beside)
    assert scope == counted


def test_nobody_else_decides_what_is_not_compared() -> None:
    """One rule, one place. A file under api/ that asks whether a session is cancelled AND reads the lineages is
    deciding it a second time; what may ask, and about what, is named here."""
    asks_about_one_season = {
        "api/services/session_lineage_explorer.py",  # Manage > Session Lineage hides them
        "api/services/lodging_roster_service.py",  # a cancelled weekend's own guests, on its own list
        "api/services/person_housing_rules.py",  # the last weekend somebody slept at camp
        "api/services/bunking_reads.py",  # the cabins campers had last season, for the board
        "api/services/data_fetcher.py",  # the same, for the solver
        "api/services/financial_aid_past_seasons_service.py",  # a family's own past season shows no stay at a cancelled one
    }
    found = set()
    for path in sorted((REPO / "api").rglob("*.py")):
        names = {
            getattr(n, "id", None) or getattr(n, "attr", None) or getattr(n, "name", None)
            for n in ast.walk(ast.parse(path.read_text()))
        }
        if names & {"is_cancelled", "cancelled_at"} and names & {"SessionLineages", "load_session_lineages"}:
            found.add(str(path.relative_to(REPO)))
    assert found - asks_about_one_season == {"api/services/season_pairing.py"}
