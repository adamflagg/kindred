"""What a season's sessions are called: checked when staff type, and carried into a new season."""

from __future__ import annotations

from dataclasses import replace
from typing import Any

import pytest

from bunking.session_lineage import LineageRow, SessionLineages
from bunking.session_names import (
    NamedSession,
    Names,
    SessionBox,
    SessionNamesError,
    carried_names,
    checked_names,
    session_boxes,
)


def session(cm_id: int, name: str, session_type: str = "main", year: int = 2028, **more: Any) -> NamedSession:
    return NamedSession(year=year, cm_id=cm_id, name=name, session_type=session_type, **more)


# -- a save --------------------------------------------------------------------------------------------------------------

SEASON = [
    session(1, "Session 2", short_name="Session 2", tiny_name="S2"),
    session(2, "Session 3"),
    session(3, "Family Camp 5: Grandparents Weekend", "family"),
    session(4, "Adult Reg: Family Camp 5 (Grandparents Weekend)", "family_adult", parent_id=3),
    session(5, "Session 9", retired=True, short_name="Session 9"),
    session(6, "Session 2 copy"),
]
HOLDERS = {6}


def saved(**names: tuple[str, str]) -> dict[int, Names]:
    asked = {int(k.removeprefix("s")): Names(*v) for k, v in names.items()}
    return checked_names(SEASON, asked, HOLDERS)


def refusal(**names: tuple[str, str]) -> str:
    with pytest.raises(SessionNamesError) as refused:
        saved(**names)
    return str(refused.value)


def test_a_save_trims_and_keeps_both_names() -> None:
    assert saved(s3=("  Family  Camp 5 ", " FC5 ")) == {3: Names("Family Camp 5", "FC5")}


def test_a_blank_name_is_saved_blank() -> None:
    assert saved(s1=("", "")) == {1: Names("", "")}


def test_a_name_that_is_too_long_is_refused() -> None:
    assert refusal(s3=("Family Camp for Grandparents!", "")) == (
        "Family Camp 5: Grandparents Weekend: the short name has 29 characters. 28 fit."
    )
    assert refusal(s3=("Family Camp 5", "Grandparents!")) == (
        "Family Camp 5: Grandparents Weekend: the tiny name has 13 characters. 12 fit."
    )
    assert saved(s3=("Family Camp for Grandparents", "Grandparents"))


def test_a_name_another_session_has_is_refused() -> None:
    assert refusal(s2=("session 2", "")) == 'Session 3: another session is already "session 2".'
    assert refusal(s2=("Session 3", "s2")) == 'Session 3: another session\'s tiny name is already "s2".'
    # A session with no short name of its own shows CampMinder's, so that is taken too
    assert refusal(s1=("Session 3", "S2")) == 'Session 2: another session is already "Session 3".'
    # A cell with no room shows the short name of a session with no tiny one
    assert refusal(s2=("Three", ""), s3=("Family Camp 5", "Three")) == (
        'Family Camp 5: Grandparents Weekend: another session\'s tiny name is already "Three".'
    )


def test_a_box_left_blank_is_refused_when_what_shows_instead_is_taken() -> None:
    """A name staff gave never moves to a longer one, so two alike would stay alike on every page."""
    named = [
        session(1, "Session 2", short_name="Second", tiny_name="S2"),
        session(2, "Session 3", short_name="Session 2", tiny_name="Taste"),
        session(3, "Session 4"),
    ]
    with pytest.raises(SessionNamesError) as refused:
        checked_names(named, {3: Names("Taste", "")}, set())
    assert str(refused.value) == (
        'Session 4: with no tiny name it shows "Taste", and that is another session\'s tiny name.'
    )
    with pytest.raises(SessionNamesError) as refused:
        checked_names(named, {1: Names("", "")}, set())
    assert str(refused.value) == 'Session 2: with no short name it shows "Session 2", and that is another session\'s.'
    # The other session can be renamed in the same save
    assert checked_names(named, {1: Names("", ""), 2: Names("Third", "S3")}, set())


def test_a_name_only_a_hidden_session_has_is_free() -> None:
    """A holder and a session CampMinder no longer returns are on no list staff could change it in."""
    assert saved(s2=("Session 9", ""))
    assert saved(s2=("Session 2 copy", ""))


def test_two_sessions_may_swap_names_in_one_save() -> None:
    assert saved(s1=("Session 3", ""), s2=("Session 2", "S2"))


@pytest.mark.parametrize("cm_id", [4, 5, 6, 99])
def test_a_session_with_no_box_takes_no_name(cm_id: int) -> None:
    with pytest.raises(SessionNamesError):
        checked_names(SEASON, {cm_id: Names("Anything", "")}, HOLDERS)


@pytest.mark.parametrize("year", [2022, 2027])
def test_staff_name_a_past_seasons_sessions_as_any_other(year: int) -> None:
    season = [replace(s, year=year) for s in SEASON]
    # A weekend nobody named shows CampMinder's whole name, so nothing shorter is taken
    assert checked_names(season, {2: Names("Family Camp 5", "FC5")}, HOLDERS) == {2: Names("Family Camp 5", "FC5")}
    with pytest.raises(SessionNamesError, match='already "Session 2"'):
        checked_names(season, {2: Names("Session 2", "")}, HOLDERS)


# -- a new season --------------------------------------------------------------------------------------------------------


def named(cm_id: int, name: str, short: str, tiny: str, session_type: str = "main", year: int = 2027) -> NamedSession:
    return session(cm_id, name, session_type, year, short_name=short, tiny_name=tiny, names_given_for=name)


def carried(sessions: list[NamedSession], rows: list[LineageRow] = [], holders: set[int] = set()) -> dict[int, Any]:  # noqa: B006
    got = carried_names(2028, sessions, SessionLineages(rows, sessions), holders)
    return {cm_id: (c.short, c.tiny, c.given_for) for cm_id, c in got.items()}


def test_a_session_takes_the_names_of_the_one_it_continues() -> None:
    last = named(10, "Session 2", "Session Two", "Two")
    row = [LineageRow(2027, 10, "MAIN:two"), LineageRow(2028, 11, "MAIN:two")]
    # by the link staff made, and by a kept CampMinder number
    assert carried([last, session(11, "Session B")], row) == {11: ("Session Two", "Two", "Session 2")}
    assert carried([last, session(10, "Session 2")]) == {10: ("Session Two", "Two", "Session 2")}


@pytest.mark.parametrize("session_type", ["ag", "hebrew", "school", "other"])
def test_a_program_with_no_lineage_carries_by_its_number(session_type: str) -> None:
    last = named(20, "Hebrew 1", "Hebrew 1", "Heb 1", session_type)
    assert carried([last, session(20, "Hebrew 1", session_type)]) == {20: ("Hebrew 1", "Heb 1", "Hebrew 1")}
    # CampMinder gives a number to another program: not the same session
    assert carried([last, session(20, "Gold Rush", "quest")]) == {}


def test_a_season_the_session_skipped_is_looked_through() -> None:
    for kind in ("family", "hebrew"):
        assert carried([named(20, "Weekend", "Weekend", "", kind, 2025), session(20, "Weekend", kind)]) == {
            20: ("Weekend", "", "Weekend")
        }


def test_nothing_is_carried_over_names_staff_set() -> None:
    last = named(10, "Session 2", "Session Two", "Two")
    typed = session(10, "Session 2", short_name="Second", names_given_for="Session 2")
    cleared = session(10, "Session 2", names_given_for="Session 2")
    assert carried([last, typed]) == {}
    assert carried([last, cleared]) == {}


def test_a_name_that_would_stand_twice_is_left_to_staff() -> None:
    last = named(10, "Session 2", "Session Two", "Two")
    rows = [LineageRow(2027, 10, "MAIN:two"), *(LineageRow(2028, c, "MAIN:two", "part") for c in (11, 12))]
    assert carried([last, session(11, "Session 2 A"), session(12, "Session 2 B")], rows) == {}
    taken = session(13, "Other", short_name="Session Two", names_given_for="Other")
    assert carried([last, session(10, "Session 2"), taken]) == {}
    # Only the tiny one is taken: the short one still comes over
    tiny_taken = session(13, "Other", short_name="Other", tiny_name="Two", names_given_for="Other")
    assert carried([last, session(10, "Session 2"), tiny_taken]) == {10: ("Session Two", "", "Session 2")}


@pytest.mark.parametrize("first_half", [Names("North", "N"), Names("", "")])
def test_a_split_stays_with_staff_once_they_named_or_cleared_one_half(first_half: Names) -> None:
    last = named(10, "Session 2", "Session Two", "Two")
    rows = [LineageRow(2027, 10, "MAIN:two"), *(LineageRow(2028, c, "MAIN:two", "part") for c in (11, 12))]
    north = named(11, "Session 2 A", first_half.short, first_half.tiny, year=2028)
    assert carried([last, north, session(12, "Session 2 B")], rows) == {}


def test_two_sessions_joined_into_one_are_left_to_staff() -> None:
    rows = [
        *(LineageRow(2027, c, "MAIN:two", "part") for c in (10, 11)),
        LineageRow(2028, 12, "MAIN:two"),
    ]
    both = [named(10, "Session 2 A", "Two A", ""), named(11, "Session 2 B", "Two B", "")]
    assert carried([*both, session(12, "Session 2")], rows) == {}


def test_no_name_is_carried_to_a_session_with_no_box() -> None:
    last = named(10, "Session 2", "Session Two", "Two")
    assert carried([last, session(10, "Session 2")], holders={10}) == {}
    assert carried([last, session(10, "Session 2", retired=True)]) == {}
    adults = named(20, "Adult Reg: Weekend", "Weekend Adults", "", "family_adult")
    assert carried([adults, session(20, "Adult Reg: Weekend", "family_adult")]) == {}


# -- the boxes on Manage > Registration ----------------------------------------------------------------------------------


def boxes_of(*season: NamedSession, holders: set[int] | None = None) -> dict[int, tuple[Names, str]]:
    return {b.session.cm_id: (b.names, b.named_as) for b in session_boxes(season, holders or set())}


def test_a_box_holds_what_staff_typed_and_a_session_without_a_name_is_blank() -> None:
    assert boxes_of(*SEASON, holders=HOLDERS) == {
        1: (Names("Session 2", "S2"), ""),
        2: (Names("", ""), ""),
        3: (Names("", ""), ""),
    }


def test_a_box_says_what_campminder_called_the_session_when_it_was_named() -> None:
    named = session(1, "Taste of Camp", short_name="Taste 1", names_given_for="Taste of Camp 1")
    same = session(2, "Session 3", short_name="Session 3", names_given_for="Session 3")
    cleared = session(3, "Session 4", names_given_for="Session Four")
    assert boxes_of(named, same, cleared) == {
        1: (Names("Taste 1", ""), "Taste of Camp 1"),
        2: (Names("Session 3", ""), ""),
        3: (Names("", ""), ""),
    }


@pytest.mark.parametrize("year", [2022, 2027])
def test_a_past_seasons_box_holds_what_is_stored_and_a_cleared_name_stays_cleared(year: int) -> None:
    weekend = "Family Camp 5: Grandparents Weekend"
    assert boxes_of(
        session(1, weekend, "family", year),
        session(2, "Session 2", year=year, short_name="Two", names_given_for="Session 2"),
        session(3, "Session 3", year=year, names_given_for="Session 3"),
        session(4, weekend, "family", year, tiny_name="Five", names_given_for=weekend),
    ) == {
        1: (Names("", ""), ""),
        2: (Names("Two", ""), ""),
        3: (Names("", ""), ""),
        4: (Names("", "Five"), ""),
    }


def test_the_boxes_stand_in_date_order() -> None:
    late = session(1, "Session 4", start_date="2028-07-20")
    early = session(2, "Session 2", start_date="2028-06-20")
    assert [b.session.cm_id for b in session_boxes([late, early], set())] == [2, 1]
    assert isinstance(session_boxes([late], set())[0], SessionBox)


def test_a_season_with_no_sessions_has_no_boxes() -> None:
    assert session_boxes([], set()) == []
