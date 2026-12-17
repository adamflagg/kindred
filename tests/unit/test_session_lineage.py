"""The one resolver for "the same session in another season" (docs spec §3), pure and fictional.

`tests/fixtures/session_lineage_cases.json` holds the case-by-case answers (rename both ways, inheritance across a kept
id and not across a gap, a row over inheritance, parts, placeholders, `lineage_season`, themes, length tolerance, a
type change, a retired session); this file runs it and adds the direct tests that pin the pieces the file can't say in
JSON (blank conversions, date formats, ordering, a long id chain). Session ids 9100001-9100099, themes "Theme Red".
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import date, timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from bunking.session_lineage import (
    FOLD_TYPES,
    SCOPE_TYPES,
    Lineage,
    LineageRow,
    SessionLineages,
    rows_from_records,
)

CASES_PATH = Path(__file__).resolve().parents[1] / "fixtures" / "session_lineage_cases.json"
CASES: list[dict[str, Any]] = json.loads(CASES_PATH.read_text())["cases"]


def _sessions(case: dict[str, Any]) -> list[SimpleNamespace]:
    return [SimpleNamespace(**s) for s in case["sessions"]]


def _ref(session: Any) -> list[int]:
    return [session.year, session.cm_id]


def _lineage_dict(lineage: Lineage | None) -> dict[str, Any] | None:
    if lineage is None:
        return None
    return {"key": lineage.key, "role": lineage.role, "position": lineage.position, "theme": lineage.theme}


@pytest.mark.parametrize("case", CASES, ids=[c["name"] for c in CASES])
def test_cases_from_fixture(case: dict[str, Any]) -> None:
    sessions = _sessions(case)
    by_ref = {(s.year, s.cm_id): s for s in sessions}
    lineages = SessionLineages(rows_from_records(case["rows"]), sessions)

    for q in case.get("lineage_of", []):
        assert _lineage_dict(lineages.lineage_of(q["year"], q["cm_id"])) == q["expect"], (
            f"lineage_of({q['year']}, {q['cm_id']})"
        )
    for q in case.get("same_session_in", []):
        found = [_ref(s) for s in lineages.same_session_in(q["year"], q["cm_id"], q["season"])]
        assert found == q["expect"], f"same_session_in({q['year']}, {q['cm_id']}, {q['season']})"
    for q in case.get("prior", []):
        found = [_ref(s) for s in lineages.prior(q["year"], q["cm_id"])]
        assert found == q["expect"], f"prior({q['year']}, {q['cm_id']})"
    for q in case.get("sessions_with_theme", []):
        found = [_ref(s) for s in lineages.sessions_with_theme(q["theme"], q["season"])]
        assert found == q["expect"], f"sessions_with_theme({q['theme']!r}, {q['season']})"
    if "themes" in case:
        assert lineages.themes() == case["themes"]
    for q in case.get("length_change", []):
        a = [by_ref[tuple(r)] for r in q["a"]]
        b = [by_ref[tuple(r)] for r in q["b"]]
        expected = tuple(q["expect"]) if q["expect"] is not None else None
        assert lineages.length_change(a, b) == expected, f"length_change({q['a']}, {q['b']})"


def test_the_case_file_exercises_every_query_kind() -> None:
    """A guard on the fixture itself: a renamed key would silently turn a whole query kind into a no-op."""
    kinds = {k for case in CASES for k in case if k not in {"name", "about", "sessions", "rows"}}
    assert kinds == {"lineage_of", "same_session_in", "prior", "sessions_with_theme", "themes", "length_change"}


# --------------------------------------------------------------------------------------------------------------------
# Direct tests
# --------------------------------------------------------------------------------------------------------------------


def session(
    year: int,
    cm_id: int,
    session_type: str = "main",
    start: str = "2025-06-20",
    end: str = "2025-07-17",
    name: str = "Session A",
    **extra: Any,
) -> SimpleNamespace:
    return SimpleNamespace(
        year=year, cm_id=cm_id, name=name, session_type=session_type, start_date=start, end_date=end, **extra
    )


def row(year: int, cm_id: int, key: str, role: str = "member", **extra: Any) -> LineageRow:
    return LineageRow(year=year, session_cm_id=cm_id, lineage_key=key, role=role, **extra)


def test_the_scope_and_fold_types_are_the_ruled_sets() -> None:
    assert {"main", "embedded", "quest", "scit", "tli", "teen", "bmitzvah", "family", "adult"} == SCOPE_TYPES
    assert {"ag", "family_adult"} == FOLD_TYPES
    assert not SCOPE_TYPES & FOLD_TYPES


def test_a_session_with_no_row_and_no_earlier_season_is_its_own_id_lineage() -> None:
    lineages = SessionLineages([], [session(2026, 9100001)])
    assert lineages.lineage_of(2026, 9100001) == Lineage(key="ID:9100001", role="member", position=2026, theme=None)


def test_a_row_is_read_back_with_its_key_role_theme_and_position() -> None:
    lineages = SessionLineages(
        [row(2026, 9100001, "FC:2", "part", lineage_season=2025, theme="Theme Red")],
        [session(2026, 9100001, "family")],
    )
    assert lineages.lineage_of(2026, 9100001) == Lineage(key="FC:2", role="part", position=2025, theme="Theme Red")


def test_an_unknown_session_has_no_lineage_and_no_neighbours() -> None:
    lineages = SessionLineages([row(2026, 9100001, "SUM:ALPHA")], [session(2026, 9100002)])
    assert lineages.lineage_of(2026, 9100001) is None  # a row with no session
    assert lineages.lineage_of(2027, 9100002) is None
    assert lineages.same_session_in(2026, 9100001, 2025) == []
    assert lineages.prior(2026, 9100001) == []


def test_every_scope_type_has_a_lineage_and_every_other_type_has_none() -> None:
    for kind in sorted(SCOPE_TYPES):
        assert SessionLineages([], [session(2026, 9100001, kind)]).lineage_of(2026, 9100001) is not None, kind
    for kind in ("ag", "family_adult", "hebrew", "school", "other", ""):
        assert SessionLineages([], [session(2026, 9100001, kind)]).lineage_of(2026, 9100001) is None, kind


def test_results_are_the_session_objects_passed_in_so_a_consumer_can_read_their_own_year() -> None:
    older = session(2025, 9100001)
    lineages = SessionLineages([], [older, session(2026, 9100001)])
    (found,) = lineages.prior(2026, 9100001)
    assert found is older


def test_results_sort_by_start_date_then_cm_id_whatever_the_date_format() -> None:
    sessions = [
        session(2025, 9100005, "tli", "2025-07-12 00:00:00.000Z", "2025-07-20 00:00:00.000Z"),
        session(2025, 9100004, "tli", "2025-07-12", "2025-07-20"),
        session(2025, 9100003, "tli", "2025-07-09T00:00:00Z", "2025-07-20T00:00:00Z"),
        session(2026, 9100006, "tli"),
    ]
    rows = [row(y, i, "TLI:MAIN", "part" if y == 2025 else "member") for y, i in [(2025, 9100003), (2025, 9100004)]]
    rows += [row(2025, 9100005, "TLI:MAIN", "part"), row(2026, 9100006, "TLI:MAIN")]
    found = SessionLineages(rows, sessions).prior(2026, 9100006)
    assert [s.cm_id for s in found] == [9100003, 9100004, 9100005]


def test_a_missing_retired_at_attribute_reads_as_live_and_a_blank_one_too() -> None:
    lineages = SessionLineages(
        [],
        [session(2025, 9100001), session(2026, 9100001, retired_at=""), session(2027, 9100001, retired_at=None)],
    )
    assert [s.year for s in lineages.prior(2027, 9100001)] == [2026]
    assert [s.year for s in lineages.prior(2026, 9100001)] == [2025]


def test_the_candidate_window_is_the_asked_season_and_one_either_side() -> None:
    """A row pointing a session at a season more than one year from its filing year is outside what a reader looks
    at; the Go loader rejects it, and the resolver does not go looking."""
    far = session(2030, 9100002)
    lineages = SessionLineages(
        [row(2026, 9100001, "SUM:ALPHA"), row(2030, 9100002, "SUM:ALPHA", lineage_season=2025)],
        [session(2026, 9100001), far],
    )
    assert lineages.same_session_in(2026, 9100001, 2025) == []


def test_a_long_run_of_a_kept_id_resolves_without_recursion() -> None:
    sessions = [session(year, 9100001) for year in range(1000, 3000)]
    lineages = SessionLineages([row(1000, 9100001, "SUM:ALPHA", theme="Theme Red")], sessions)
    assert lineages.lineage_of(2999, 9100001) == Lineage(
        key="SUM:ALPHA", role="member", position=2999, theme="Theme Red"
    )
    assert [s.year for s in lineages.prior(2999, 9100001)] == [2998]


def test_asking_in_any_order_gives_the_same_answers() -> None:
    sessions = [session(year, 9100001) for year in range(2020, 2028)]
    rows = [row(2020, 9100001, "SUM:ALPHA")]
    forward = SessionLineages(rows, sessions)
    backward = SessionLineages(rows, sessions)
    expected = [forward.lineage_of(y, 9100001) for y in range(2020, 2028)]
    assert [backward.lineage_of(y, 9100001) for y in range(2027, 2019, -1)][::-1] == expected


def test_the_resolver_does_not_change_the_rows_or_sessions_it_was_given() -> None:
    rows = [row(2025, 9100001, "SUM:ALPHA")]
    sessions = [session(2025, 9100001), session(2026, 9100001)]
    before = [vars(s).copy() for s in sessions]
    lineages = SessionLineages(rows, sessions)
    lineages.lineage_of(2026, 9100001)
    lineages.prior(2026, 9100001)
    assert [vars(s) for s in sessions] == before
    assert rows == [row(2025, 9100001, "SUM:ALPHA")]


def test_themes_are_the_distinct_labels_sorted() -> None:
    lineages = SessionLineages(
        [
            row(2026, 9100001, "FC:2", theme="Theme Red"),
            row(2026, 9100002, "FC:3", theme="Theme Blue"),
            row(2026, 9100003, "FC:4", theme="Theme Red"),
            row(2026, 9100004, "FC:5"),
        ],
        [session(2026, i, "family") for i in range(9100001, 9100005)],
    )
    assert lineages.themes() == ["Theme Blue", "Theme Red"]


def test_a_theme_only_a_placeholder_carries_is_not_offered() -> None:
    lineages = SessionLineages(
        [row(2026, 9100001, "FC:2", "placeholder", theme="Theme Red")], [session(2026, 9100001, "family")]
    )
    assert lineages.themes() == []
    assert lineages.sessions_with_theme("Theme Red", 2026) == []


# -- nights and length_change ----------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("start", "end", "nights"),
    [
        ("2025-06-20", "2025-07-02", 12),
        ("2025-06-20T00:00:00Z", "2025-07-02T00:00:00Z", 12),
        ("2025-06-20 00:00:00.000Z", "2025-07-02 00:00:00.000Z", 12),
        ("2025-06-20 23:59:59.000Z", "2025-07-02 00:00:00.000Z", 12),  # the date part only, never the clock
        ("2025-12-30", "2026-01-02", 3),
        ("2025-06-20", "2025-06-20", 0),
    ],
)
def test_nights_are_the_difference_in_date_parts(start: str, end: str, nights: int) -> None:
    assert SessionLineages.nights(session(2025, 9100001, start=start, end=end)) == nights


@pytest.mark.parametrize("start", ["", None, "soon"])
def test_nights_of_a_session_with_no_usable_date_is_an_error_not_a_zero(start: str | None) -> None:
    with pytest.raises(ValueError, match="start_date"):
        SessionLineages.nights(session(2025, 9100001, start=start))  # type: ignore[arg-type]


def _with_nights(nights: int) -> SimpleNamespace:
    start = date(2025, 1, 1)
    return session(2025, 9100001, start=start.isoformat(), end=(start + timedelta(days=nights)).isoformat())


@pytest.mark.parametrize(
    ("a", "b", "expected"),
    [
        (12, 16, (12, 16)),  # short sessions: exact
        (12, 13, (12, 13)),
        (12, 12, None),
        (100, 102, (100, 102)),  # 100 is not over 100
        (101, 103, None),  # both over 100: within two
        (101, 104, (101, 104)),
        (271, 273, None),
        (273, 271, None),
        (271, 274, (271, 274)),
        (16, 12, (16, 12)),
    ],
)
def test_length_change_tolerance(a: int, b: int, expected: tuple[int, int] | None) -> None:
    assert SessionLineages.length_change([_with_nights(a)], [_with_nights(b)]) == expected


def test_length_change_compares_the_longest_part_each_side() -> None:
    assert SessionLineages.length_change([_with_nights(7), _with_nights(14)], [_with_nights(14)]) is None
    assert SessionLineages.length_change([_with_nights(7), _with_nights(14)], [_with_nights(10)]) == (14, 10)


def test_length_change_says_nothing_when_a_side_has_no_measurable_session() -> None:
    undated = session(2025, 9100001, start="", end="")
    assert SessionLineages.length_change([], [_with_nights(12)]) is None
    assert SessionLineages.length_change([_with_nights(12)], []) is None
    assert SessionLineages.length_change([undated], [_with_nights(12)]) is None
    assert SessionLineages.length_change([undated, _with_nights(12)], [_with_nights(12)]) is None


# -- rows_from_records ------------------------------------------------------------------------------------------------


def test_rows_from_records_reads_blank_season_and_theme_as_none_however_the_store_blanks_them() -> None:
    records: list[Any] = [
        {"year": 2026, "session_cm_id": 9100001, "lineage_key": "SUM:ALPHA", "role": "member"},
        {
            "year": 2026,
            "session_cm_id": 9100002,
            "lineage_key": "SUM:ALPHA",
            "role": "member",
            "lineage_season": 0,
            "theme": "",
            "note": "",
        },
        SimpleNamespace(
            year=2026, session_cm_id=9100003, lineage_key="SUM:ALPHA", role="member", lineage_season=None, theme=None
        ),
        {"year": 2026, "session_cm_id": 9100004, "lineage_key": "SUM:ALPHA", "role": "member", "lineage_season": "0"},
    ]
    for r in rows_from_records(records):
        assert r.lineage_season is None, r
        assert r.theme is None, r
        assert r.note == "", r


def test_rows_from_records_keeps_real_values_and_reads_records_and_dicts_alike() -> None:
    values = {
        "year": 2026,
        "session_cm_id": 9100001,
        "lineage_key": "FC:2",
        "role": "part",
        "lineage_season": 2025,
        "theme": "Theme Red",
        "note": "why",
        "reviewed_name": "Weekend 2",  # a column the resolver does not need
    }
    expected = LineageRow(
        year=2026,
        session_cm_id=9100001,
        lineage_key="FC:2",
        role="part",
        lineage_season=2025,
        theme="Theme Red",
        note="why",
    )
    assert rows_from_records([values]) == [expected]
    assert rows_from_records([SimpleNamespace(**values)]) == [expected]


def test_rows_from_records_reads_numbers_that_arrive_as_floats_or_strings_as_ints() -> None:
    (r,) = rows_from_records(
        [
            {
                "year": 2026.0,
                "session_cm_id": "9100001",
                "lineage_key": "FC:2",
                "role": "member",
                "lineage_season": 2025.0,
            }
        ]
    )
    assert (r.year, r.session_cm_id, r.lineage_season) == (2026, 9100001, 2025)
    assert all(isinstance(n, int) for n in (r.year, r.session_cm_id, r.lineage_season))


def test_rows_from_records_defaults_a_blank_role_to_member() -> None:
    (r,) = rows_from_records([{"year": 2026, "session_cm_id": 9100001, "lineage_key": "FC:2", "role": ""}])
    assert r.role == "member"


def test_rows_from_records_of_nothing_is_nothing() -> None:
    assert rows_from_records([]) == []


@dataclass
class _PbRecord:
    """The attribute-style record the PocketBase SDK returns."""

    year: int
    session_cm_id: int
    lineage_key: str
    role: str
    lineage_season: int = 0
    theme: str = ""
    note: str = ""


def test_a_resolver_built_from_pocketbase_style_records_answers_like_one_built_from_rows() -> None:
    records = [_PbRecord(2025, 9100001, "SUM:ALPHA", "member"), _PbRecord(2026, 9100002, "SUM:ALPHA", "member")]
    sessions = [session(2025, 9100001), session(2026, 9100002)]
    lineages = SessionLineages(rows_from_records(records), sessions)
    assert [s.cm_id for s in lineages.prior(2026, 9100002)] == [9100001]


# -- live_sessions ----------------------------------------------------------------------------------------------------


def test_live_sessions_are_the_scope_sessions_not_retired_in_year_then_id_order() -> None:
    lineages = SessionLineages(
        [],
        [
            session(2026, 9100002),
            session(2025, 9100003, "ag"),
            session(2025, 9100005, retired_at="2025-09-01 04:00:00.000Z"),
            session(2025, 9100004, "family"),
            session(2025, 9100001, "quest"),
        ],
    )
    assert [(s.year, s.cm_id) for s in lineages.live_sessions()] == [(2025, 9100001), (2025, 9100004), (2026, 9100002)]
