"""One by-session row per program per season (`lineage_row_map`).

A by-session breakdown counts people per row, and a row's figures must never be the sum of rows that can hold the same
person. So the parts of one program (sessions of one lineage at one position, "TLI is one program", 2026-10-14) sit on
one row, and an AG cabin sits on its parent's row. The map lists only the ids that move, as `build_ag_parent_map` does.

Lineage rows are built here, never read from the private file or the synthetic database. Session ids 9100001-9100099.
"""

from __future__ import annotations

from types import SimpleNamespace

from api.utils.session_metrics import lineage_row_map
from bunking.session_lineage import LineageRow, SessionLineages


def _session(
    year: int, cm_id: int, name: str, session_type: str = "main", parent_id: int | None = None
) -> SimpleNamespace:
    return SimpleNamespace(
        year=year,
        cm_id=cm_id,
        name=name,
        session_type=session_type,
        start_date=f"{year}-07-01",
        end_date=f"{year}-07-20",
        parent_id=parent_id,
        retired_at="",
    )


def _year(sessions: list[SimpleNamespace], year: int) -> dict[int, SimpleNamespace]:
    return {s.cm_id: s for s in sessions if s.year == year}


def test_parts_of_one_program_sit_on_the_part_that_kept_its_id() -> None:
    """The part whose id the program carries into the next season holds the row, even when it is not the lowest."""
    sessions = [
        _session(2025, 9100031, "Quest North", "tli"),
        _session(2025, 9100032, "Quest South", "tli"),
        _session(2025, 9100033, "Quest", "tli"),
        _session(2026, 9100033, "Quest", "tli"),
    ]
    rows = [
        LineageRow(2025, 9100031, "TEEN:quest", role="part"),
        LineageRow(2025, 9100032, "TEEN:quest", role="part"),
        LineageRow(2025, 9100033, "TEEN:quest", role="part"),
        LineageRow(2026, 9100033, "TEEN:quest"),
    ]
    lineages = SessionLineages(rows, sessions)

    assert lineage_row_map(_year(sessions, 2025), lineages, 2025) == {9100031: 9100033, 9100032: 9100033}


def test_parts_with_no_kept_id_sit_on_the_lowest_id() -> None:
    sessions = [
        _session(2025, 9100042, "Quest South", "tli"),
        _session(2025, 9100041, "Quest North", "tli"),
        _session(2026, 9100043, "Quest", "tli"),
    ]
    rows = [
        LineageRow(2025, 9100041, "TEEN:quest", role="part"),
        LineageRow(2025, 9100042, "TEEN:quest", role="part"),
        LineageRow(2026, 9100043, "TEEN:quest"),
    ]
    lineages = SessionLineages(rows, sessions)

    assert lineage_row_map(_year(sessions, 2025), lineages, 2025) == {9100042: 9100041}


def test_an_ag_cabin_sits_on_its_parent_row_and_follows_a_merged_part() -> None:
    sessions = [
        _session(2026, 9100051, "Session 2"),
        _session(2026, 9100052, "AG Session 2", "ag", parent_id=9100051),
        _session(2026, 9100053, "Quest North", "quest"),
        _session(2026, 9100054, "Quest South", "quest"),
        _session(2026, 9100055, "AG Quest South", "ag", parent_id=9100054),
    ]
    rows = [
        LineageRow(2026, 9100053, "QUEST:trail", role="part"),
        LineageRow(2026, 9100054, "QUEST:trail", role="part"),
    ]
    lineages = SessionLineages(rows, sessions)

    assert lineage_row_map(_year(sessions, 2026), lineages, 2026) == {
        9100052: 9100051,
        9100054: 9100053,
        9100055: 9100053,
    }


def test_separate_sessions_keep_their_own_rows() -> None:
    """Two programs, a placeholder and an unrowed session: nothing moves."""
    sessions = [
        _session(2026, 9100061, "Session 1"),
        _session(2026, 9100062, "Session 2"),
        _session(2026, 9100063, "Session 3"),
        _session(2026, 9100064, "Session 4"),
    ]
    rows = [
        LineageRow(2026, 9100061, "MAIN:one"),
        LineageRow(2026, 9100062, "MAIN:two"),
        LineageRow(2026, 9100063, "MAIN:two", role="placeholder"),
    ]
    lineages = SessionLineages(rows, sessions)

    assert lineage_row_map(_year(sessions, 2026), lineages, 2026) == {}


def test_only_parts_in_scope_merge() -> None:
    """A part outside the scope (a duration or type filter) is not a row here, so it never holds one."""
    sessions = [
        _session(2025, 9100071, "Quest North", "tli"),
        _session(2025, 9100072, "Quest South", "tli"),
        _session(2025, 9100073, "Quest East", "tli"),
    ]
    rows = [LineageRow(2025, cm, "TEEN:quest", role="part") for cm in (9100071, 9100072, 9100073)]
    lineages = SessionLineages(rows, sessions)
    scope = {cm: s for cm, s in _year(sessions, 2025).items() if cm != 9100071}

    assert lineage_row_map(scope, lineages, 2025) == {9100073: 9100072}


def test_without_lineages_only_ag_cabins_move() -> None:
    sessions = [_session(2026, 9100081, "Session 1"), _session(2026, 9100082, "AG", "ag", parent_id=9100081)]

    assert lineage_row_map(_year(sessions, 2026), None, 2026) == {9100082: 9100081}
