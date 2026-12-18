"""The summer session pick, resolved through the session lineage table (session lineages PR2).

A session picked on a summer metrics page is `(the season it was picked in, its cm_id)`. "The same session" in
another season is `SessionLineages.same_session_in`, restricted to the summer types a pick can match (AG rides with
its parent), with each match's AG cabins folded in. The alias list and the exact-name fallback are gone: a renamed
session pairs only through a lineage row.

Lineage rows are built here, never read from the private file or the synthetic database. Session ids 9100001-9100099.
"""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from api.utils.session_metrics import SessionPick, match_lineage_in_year, resolve_scope_ids
from bunking.session_lineage import LineageRow, SessionLineages


def _session(
    year: int,
    cm_id: int,
    name: str,
    session_type: str = "main",
    start: str = "06-15",
    end: str = "07-05",
    parent_id: int | None = None,
) -> SimpleNamespace:
    return SimpleNamespace(
        year=year,
        cm_id=cm_id,
        name=name,
        session_type=session_type,
        start_date=f"{year}-{start}",
        end_date=f"{year}-{end}",
        parent_id=parent_id,
        retired_at="",
    )


def _by_year(sessions: list[SimpleNamespace]) -> dict[int, dict[int, SimpleNamespace]]:
    years: dict[int, dict[int, SimpleNamespace]] = {}
    for s in sessions:
        years.setdefault(s.year, {})[s.cm_id] = s
    return years


def _ids(pick: SessionPick, year: int, sessions: list[SimpleNamespace]) -> set[int]:
    return match_lineage_in_year(_by_year(sessions).get(year, {}), pick, year)


def _pick(rows: list[LineageRow], sessions: list[SimpleNamespace], year: int, cm_id: int) -> SessionPick:
    # The resolver reads only scope types; AG cabins are passed too, exactly as the repository's read would skip them.
    return SessionPick(year=year, cm_id=cm_id, lineages=SessionLineages(rows, sessions))


# -- pairing across seasons ---------------------------------------------------------------------------------------


def test_a_renamed_session_pairs_through_a_row() -> None:
    sessions = [
        _session(2025, 9100001, "Session A"),
        _session(2026, 9100002, "Session A Renamed"),
    ]
    rows = [LineageRow(2025, 9100001, "MAIN:session-a"), LineageRow(2026, 9100002, "MAIN:session-a")]

    assert _ids(_pick(rows, sessions, 2026, 9100002), 2025, sessions) == {9100001}
    assert _ids(_pick(rows, sessions, 2025, 9100001), 2026, sessions) == {9100002}


def test_a_kept_id_pairs_by_inheritance_with_no_row() -> None:
    sessions = [_session(2025, 9100003, "Session C"), _session(2026, 9100003, "Session C")]

    assert _ids(_pick([], sessions, 2026, 9100003), 2025, sessions) == {9100003}


def test_a_rename_with_no_row_does_not_pair_even_by_exact_name() -> None:
    """The intended change: the alias group and the exact-name fallback are gone. An unreviewed new id is new."""
    sessions = [_session(2025, 9100030, "Session B"), _session(2026, 9100031, "Session B")]

    assert _ids(_pick([], sessions, 2026, 9100031), 2025, sessions) == set()


def test_an_id_reused_by_another_session_type_does_not_pair() -> None:
    sessions = [
        _session(2025, 9100020, "Quest North", session_type="quest"),
        _session(2026, 9100020, "Session D"),
    ]

    assert _ids(_pick([], sessions, 2026, 9100020), 2025, sessions) == set()


def test_a_placeholder_pick_scopes_to_nothing() -> None:
    sessions = [_session(2026, 9100004, "Session E")]
    rows = [LineageRow(2026, 9100004, "MAIN:session-e", role="placeholder")]
    pick = _pick(rows, sessions, 2026, 9100004)

    assert _ids(pick, 2026, sessions) == set()
    assert resolve_scope_ids(_by_year(sessions)[2026], None, pick, year=2026) == set()


def test_a_session_the_picked_season_does_not_have_scopes_to_nothing() -> None:
    """A bare id is not enough: (picked season, cm_id) must name a live session."""
    sessions = [_session(2025, 9100005, "Session F")]

    assert _ids(_pick([], sessions, 2026, 9100005), 2025, sessions) == set()


def test_a_match_filed_in_another_season_is_not_counted_in_this_one() -> None:
    """Summer metrics are per CampMinder season: a match whose position is the target season but which is filed in a
    neighbouring one (`lineage_season`) is dropped, even when the target season holds a session with its id."""
    sessions = [
        _session(2024, 9100051, "Session G"),
        _session(2025, 9100050, "Session H"),
        _session(2026, 9100050, "Session H"),
    ]
    rows = [
        LineageRow(2024, 9100051, "MAIN:session-g"),
        LineageRow(2026, 9100050, "MAIN:session-g", lineage_season=2025),
    ]

    assert _ids(_pick(rows, sessions, 2024, 9100051), 2025, sessions) == set()


# -- TLI is one program --------------------------------------------------------------------------------------------


def _tli_seasons() -> tuple[list[LineageRow], list[SimpleNamespace]]:
    sessions = [
        _session(2025, 9100060, "Session 1", start="06-15", end="08-10"),
        _session(2025, 9100010, "Teen Leaders", session_type="tli", start="06-20", end="07-20"),
        _session(2025, 9100011, "Teen Leaders North", session_type="tli", start="06-20", end="07-20"),
        _session(2025, 9100012, "Teen Leaders South", session_type="tli", start="06-20", end="07-20"),
        _session(2026, 9100061, "Session 1", start="06-15", end="08-10"),
        _session(2026, 9100013, "Teen Leaders", session_type="tli", start="06-20", end="07-20"),
    ]
    rows = [
        LineageRow(2025, 9100010, "TLI:teen-leaders"),
        LineageRow(2025, 9100011, "TLI:teen-leaders", role="part"),
        LineageRow(2025, 9100012, "TLI:teen-leaders", role="part"),
        LineageRow(2026, 9100013, "TLI:teen-leaders"),
    ]
    return rows, sessions


def test_a_pick_of_one_part_scopes_to_every_part_of_its_season() -> None:
    rows, sessions = _tli_seasons()
    pick = _pick(rows, sessions, 2025, 9100011)

    assert _ids(pick, 2025, sessions) == {9100010, 9100011, 9100012}
    assert resolve_scope_ids(_by_year(sessions)[2025], ["tli"], pick, year=2025) == {9100010, 9100011, 9100012}


def test_a_pick_in_a_season_without_parts_pairs_with_the_parts_of_another() -> None:
    rows, sessions = _tli_seasons()
    pick = _pick(rows, sessions, 2026, 9100013)

    assert resolve_scope_ids(_by_year(sessions)[2025], ["tli"], pick, year=2025) == {9100010, 9100011, 9100012}
    assert resolve_scope_ids(_by_year(sessions)[2026], ["tli"], pick, year=2026) == {9100013}


# -- resolve_scope_ids keeps its other rules -------------------------------------------------------------------------


def test_each_match_keeps_its_all_gender_cabins() -> None:
    sessions = [
        _session(2025, 9100001, "Session A"),
        _session(2025, 9100040, "AG 7-9", session_type="ag", parent_id=9100001),
        _session(2025, 9100041, "AG other", session_type="ag", parent_id=9100099),
        _session(2026, 9100002, "Session A Renamed"),
    ]
    rows = [LineageRow(2025, 9100001, "MAIN:session-a"), LineageRow(2026, 9100002, "MAIN:session-a")]
    pick = _pick(rows, sessions, 2026, 9100002)

    assert resolve_scope_ids(_by_year(sessions)[2025], None, pick, year=2025) == {9100001, 9100040}


def test_a_pick_with_no_match_is_an_empty_scope_never_the_whole_year() -> None:
    sessions = [_session(2025, 9100030, "Session B"), _session(2025, 9100032, "Session J")]
    pick = _pick([], sessions + [_session(2026, 9100031, "Session B")], 2026, 9100031)

    assert resolve_scope_ids(_by_year(sessions)[2025], None, pick, year=2025) == set()


def test_a_pick_outside_the_requested_types_is_an_empty_scope() -> None:
    sessions = [_session(2025, 9100003, "Session C"), _session(2026, 9100003, "Session C")]
    pick = _pick([], sessions, 2026, 9100003)

    assert resolve_scope_ids(_by_year(sessions)[2025], ["quest"], pick, year=2025) == set()


def test_no_pick_reads_the_whole_summer_scope() -> None:
    sessions = _by_year([_session(2025, 9100003, "Session C"), _session(2025, 9100070, "Weekend 1", "family")])

    assert resolve_scope_ids(sessions[2025], None) == {9100003}


def test_a_pick_needs_the_season_it_is_read_in() -> None:
    sessions = [_session(2025, 9100003, "Session C")]
    pick = _pick([], sessions, 2025, 9100003)

    with pytest.raises(ValueError, match="year"):
        resolve_scope_ids(_by_year(sessions)[2025], None, pick)
