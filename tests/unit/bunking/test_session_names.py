"""What a season's sessions are called: checked when staff type, carried into a new season, filled once up to 2027."""

from __future__ import annotations

import json
from dataclasses import replace
from pathlib import Path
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
    filled_names,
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
    # Up to 2027 two sessions may share the rule's tiny name: neither is stored, so a page that lists both tells them apart
    cabins = [
        session(4, "All-Gender Cabin-Session 2 (7th & 8th grades)", "ag", 2027, short_name="AG 2 (7-8)"),
        session(5, "All-Gender Cabin-Session 2 (5th & 6th grades)", "ag", 2027),
    ]
    assert checked_names(cabins, {5: Names("AG 2 (5-6)", "")}, set())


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


def test_up_to_2027_the_name_the_rule_shows_is_taken_too() -> None:
    season = [replace(s, year=2027) for s in SEASON]
    with pytest.raises(SessionNamesError, match='already "Family Camp 5"'):
        checked_names(season, {2: Names("Family Camp 5", "")}, HOLDERS)
    with pytest.raises(SessionNamesError, match='tiny name is already "FC5"'):
        checked_names(season, {2: Names("Session 3", "FC5")}, HOLDERS)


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


# -- the one-time fill ---------------------------------------------------------------------------------------------------

FILL = json.loads((Path(__file__).resolve().parents[3] / "tests/fixtures/session_name_fill.json").read_text())


def fill_season(year: str) -> tuple[list[NamedSession], set[int], set[int]]:
    rows = FILL["seasons"][year]
    sessions = [
        session(r["cm_id"], r["name"], r["session_type"], int(year), parent_id=r.get("parent_id", 0)) for r in rows
    ]
    return sessions, {r["cm_id"] for r in rows if r.get("signed_up", True)}, set()


@pytest.mark.parametrize("year", FILL["seasons"])
def test_the_fill_stores_the_names_the_pages_show(year: str) -> None:
    """The frontend runs the same made-up seasons and checks that every page reads as before."""
    sessions, signed_up, holders = fill_season(year)
    got = {r.session.cm_id: [r.names.short, r.names.tiny] for r in filled_names(sessions, signed_up, holders)}
    want = {r["cm_id"]: [r["short"], r["tiny"]] for r in FILL["seasons"][year] if "short" in r}
    assert got == want


def test_a_second_fill_changes_nothing_and_a_typed_name_is_never_written_over() -> None:
    sessions, signed_up, holders = fill_season("2027")
    first = {r.session.cm_id: r for r in filled_names(sessions, signed_up, holders)}
    after = [
        replace(s, short_name=r.names.short, tiny_name=r.names.tiny, names_given_for=s.name)
        if (r := first.get(s.cm_id)) and r.names != Names("", "")
        else s
        for s in sessions
    ]
    assert [r for r in filled_names(after, signed_up, holders) if r.names != Names("", "")] == []
    typed = [
        replace(s, short_name="AG 2 (7-8)", names_given_for=s.name) if s.name == "Session 3" else s for s in sessions
    ]
    again = {r.session.name: r for r in filled_names(typed, signed_up, holders)}
    assert "Session 3" not in again
    clash = again["All-Gender Cabin-Session 2 (7th & 8th grades)"]
    assert clash.names.short == ""
    assert 'another session is already "AG 2 (7-8)"' in clash.note


def test_a_name_two_sessions_print_is_left_to_the_rule() -> None:
    """A page that lists one of them alone prints the shared name today, and must go on doing so."""
    sessions = [
        session(1, "Women's Weekend (3 nights)", "adult", 2026),
        session(2, "Women's Weekend (2 nights)", "adult", 2026),
        session(3, "All-Gender Cabin-Session 2 (7th & 8th grades)", "ag", 2026),
        session(4, "All-Gender Cabin-Session 2 (5th & 6th grades)", "ag", 2026),
    ]
    got = {f.session.cm_id: (f.names, f.note) for f in filled_names(sessions, {1, 2, 3, 4}, set())}
    assert got[1] == (Names("", ""), 'no name: another session is already "Women\'s Weekend".')
    assert got[2][0] == Names("", "")
    assert got[3] == (Names("AG 2 (7-8)", ""), 'no tiny name: another session\'s tiny name is already "AG 2".')
    assert got[4][0] == Names("AG 2 (5-6)", "")


def test_a_holder_gets_no_name_and_does_not_block_one() -> None:
    sessions = [session(1, "Session 2", year=2026), session(2, "Session 2 ", year=2026)]
    got = filled_names(sessions, {1}, {2})
    assert [(r.session.cm_id, r.names) for r in got] == [(1, Names("Session 2", "S2"))]


def test_a_season_after_2027_is_never_filled() -> None:
    with pytest.raises(ValueError, match="2027"):
        filled_names([session(1, "Session 2")], {1}, set())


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


def test_up_to_2027_a_box_nobody_filled_holds_the_name_pages_show() -> None:
    long = "Overseas Program: Leaders of Tomorrow"
    assert boxes_of(
        session(1, "Family Camp 5: Grandparents Weekend", "family", 2027),
        session(2, "Session 2", year=2027, short_name="Two", names_given_for="Session 2"),
        session(3, long, "other", 2027),
        session(
            4, "Session 3", year=2027, names_given_for="Session 3"
        ),  # staff cleared it: the old rule names it again
    ) == {
        1: (Names("Family Camp 5", "FC5"), ""),
        2: (Names("Two", ""), ""),
        3: (Names("", ""), ""),
        4: (Names("Session 3", "S3"), ""),
    }


def test_up_to_2027_a_short_name_cleared_beside_a_tiny_one_is_the_old_rules_again() -> None:
    weekend = "Family Camp 5: Grandparents Weekend"
    cleared = session(1, weekend, "family", 2027, tiny_name="Five", names_given_for=weekend)
    assert boxes_of(cleared) == {1: (Names("Family Camp 5", "Five"), "")}
    assert boxes_of(replace(cleared, year=2028)) == {1: (Names("", "Five"), "")}


def test_two_sessions_that_print_one_short_name_up_to_2027_are_both_blank() -> None:
    assert boxes_of(
        session(1, "Family Camp 2: Grandparents Weekend", "family", 2021),
        session(2, "2021 Family Camp 2", "family", 2021),
    ) == {1: (Names("", ""), ""), 2: (Names("", ""), "")}


def test_the_boxes_stand_in_date_order() -> None:
    late = session(1, "Session 4", start_date="2028-07-20")
    early = session(2, "Session 2", start_date="2028-06-20")
    assert [b.session.cm_id for b in session_boxes([late, early], set())] == [2, 1]
    assert isinstance(session_boxes([late], set())[0], SessionBox)


def test_a_season_with_no_sessions_has_no_boxes() -> None:
    assert session_boxes([], set()) == []
