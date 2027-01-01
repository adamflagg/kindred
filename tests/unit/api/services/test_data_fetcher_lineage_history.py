"""`fetch_historical_bunking` reads last season's bunks through the session lineage (session lineages PR4).

A renamed session has a new CampMinder id, so the bare `session.cm_id = X && year = Y-1` read found nothing and the
level-progression rule lost its input. The read now asks the lineage for the prior session(s), each with its own
`(cm_id, year)`, and ORs the pairs. Fictional sessions and rows (ids 9100001+); the fake PocketBase client evaluates
the `session.cm_id = N && year = Y` pairs in the filter, so the filter itself is under test.
"""

from __future__ import annotations

import re
from types import SimpleNamespace
from typing import Any, cast

import pytest
from pocketbase.client import ClientResponseError  # type: ignore[attr-defined]

from api.services.data_fetcher import fetch_historical_bunking
from bunking.models_v2 import HistoricalBunkingRecord
from bunking.session_lineage import LineageRow, SessionLineages

PAIR = re.compile(r"session\.cm_id = (\d+) && year = (\d+)")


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


def assignment(year: int, session_cm_id: int, person_cm_id: int, bunk: str) -> SimpleNamespace:
    return SimpleNamespace(
        year=year,
        session_cm_id=session_cm_id,
        expand={
            "person": SimpleNamespace(cm_id=person_cm_id),
            "bunk": SimpleNamespace(name=bunk),
            "session": SimpleNamespace(cm_id=session_cm_id),
        },
    )


class FakePB:
    def __init__(self, assignments: list[SimpleNamespace]) -> None:
        self.assignments = assignments
        self.filters: list[str] = []

    def collection(self, name: str) -> FakePB:
        assert name == "bunk_assignments"
        return self

    def get_full_list(self, batch: int = 100, query_params: dict[str, Any] | None = None) -> list[Any]:
        assert query_params is not None
        flt = query_params["filter"]
        self.filters.append(flt)
        wanted = {(int(c), int(y)) for c, y in PAIR.findall(flt)}
        return [a for a in self.assignments if (a.session_cm_id, a.year) in wanted]


def lineages(rows: list[LineageRow], sessions: list[SimpleNamespace]) -> SessionLineages:
    return SessionLineages(rows, sessions)


async def read_last_season(*args: Any, **kwargs: Any) -> list[HistoricalBunkingRecord]:
    records = await fetch_historical_bunking(*args, **kwargs)
    assert records is not None, "the read failed"
    return records


@pytest.mark.asyncio
async def test_a_renamed_session_finds_last_years_bunks_under_the_old_id() -> None:
    sessions = [session(2025, 9100001), session(2026, 9100002)]
    resolver = lineages(
        [LineageRow(2025, 9100001, "SUM:ALPHA"), LineageRow(2026, 9100002, "SUM:ALPHA")],
        sessions,
    )
    pb = FakePB([assignment(2025, 9100001, 5001, "G-3"), assignment(2025, 9100099, 5002, "G-9")])

    records = await read_last_season(9100002, 2026, cast(Any, pb), lineages=resolver)

    assert [(r.person_cm_id, r.bunk_name, r.year) for r in records] == [(5001, "G-3", 2025)]


@pytest.mark.asyncio
async def test_a_kept_id_inherits_and_reads_last_year() -> None:
    resolver = lineages([], [session(2025, 9100001), session(2026, 9100001)])
    pb = FakePB([assignment(2025, 9100001, 5001, "B-4")])

    records = await read_last_season(9100001, 2026, cast(Any, pb), lineages=resolver)

    assert [(r.person_cm_id, r.year) for r in records] == [(5001, 2025)]


@pytest.mark.asyncio
async def test_a_fold_type_keeps_the_bare_id_query_exactly() -> None:
    resolver = lineages([], [session(2025, 9100003, "ag"), session(2026, 9100003, "ag")])
    pb = FakePB([assignment(2025, 9100003, 5001, "AG-1")])

    records = await read_last_season(9100003, 2026, cast(Any, pb), lineages=resolver)

    assert pb.filters == ["session.cm_id = 9100003 && year = 2025"]
    assert [r.person_cm_id for r in records] == [5001]


@pytest.mark.asyncio
async def test_a_session_the_lineage_does_not_know_keeps_the_bare_id_query() -> None:
    resolver = lineages([], [])
    pb = FakePB([assignment(2025, 9100004, 5001, "G-1")])

    records = await read_last_season(9100004, 2026, cast(Any, pb), lineages=resolver)

    assert pb.filters == ["session.cm_id = 9100004 && year = 2025"]
    assert len(records) == 1


@pytest.mark.asyncio
async def test_a_placeholder_has_no_history_and_reads_nothing() -> None:
    sessions = [session(2025, 9100001), session(2026, 9100002)]
    resolver = lineages(
        [LineageRow(2025, 9100001, "SUM:ALPHA"), LineageRow(2026, 9100002, "SUM:ALPHA", role="placeholder")],
        sessions,
    )
    pb = FakePB([assignment(2025, 9100001, 5001, "G-3")])

    records = await read_last_season(9100002, 2026, cast(Any, pb), lineages=resolver)

    assert records == []
    assert pb.filters == []


@pytest.mark.asyncio
async def test_parts_of_one_program_last_year_are_summed() -> None:
    sessions = [session(2025, 9100010, "tli"), session(2025, 9100011, "tli"), session(2026, 9100012, "tli")]
    resolver = lineages(
        [
            LineageRow(2025, 9100010, "TLI:leaders", role="part"),
            LineageRow(2025, 9100011, "TLI:leaders", role="part"),
            LineageRow(2026, 9100012, "TLI:leaders"),
        ],
        sessions,
    )
    pb = FakePB([assignment(2025, 9100010, 5001, "T-1"), assignment(2025, 9100011, 5002, "T-2")])

    records = await read_last_season(9100012, 2026, cast(Any, pb), lineages=resolver)

    assert sorted(r.person_cm_id for r in records) == [5001, 5002]
    assert len(pb.filters) == 1
    assert pb.filters[0].count("||") == 1


@pytest.mark.asyncio
async def test_each_prior_session_is_read_in_its_own_year() -> None:
    """A retreat filed one season later: its prior session carries a year other than current_year - 1."""
    sessions = [session(2024, 9100020, "teen"), session(2026, 9100021, "teen")]
    resolver = lineages(
        [
            LineageRow(2024, 9100020, "TWR:retreat"),
            LineageRow(2026, 9100021, "TWR:retreat", lineage_season=2025),
        ],
        sessions,
    )
    pb = FakePB([assignment(2024, 9100020, 5001, "T-5"), assignment(2025, 9100020, 5002, "T-6")])

    records = await read_last_season(9100021, 2026, cast(Any, pb), lineages=resolver)

    assert [(r.person_cm_id, r.year) for r in records] == [(5001, 2024)]


@pytest.mark.asyncio
async def test_a_different_program_that_reused_the_id_last_year_gives_no_history() -> None:
    resolver = lineages([], [session(2025, 9100001, "quest"), session(2026, 9100001, "main")])
    pb = FakePB([assignment(2025, 9100001, 5001, "Q-1")])

    records = await read_last_season(9100001, 2026, cast(Any, pb), lineages=resolver)

    assert records == []


@pytest.mark.asyncio
async def test_the_resolver_is_loaded_from_the_pocketbase_client_when_none_is_passed() -> None:
    class LoadingPB(FakePB):
        def collection(self, name: str) -> LoadingPB:
            self.current = name
            return self

        def get_full_list(self, batch: int = 100, query_params: dict[str, Any] | None = None) -> list[Any]:
            if self.current == "session_lineages":
                return [
                    SimpleNamespace(
                        year=2025,
                        session_cm_id=9100001,
                        lineage_key="SUM:ALPHA",
                        role="member",
                        lineage_season=0,
                        note="",
                    ),
                    SimpleNamespace(
                        year=2026,
                        session_cm_id=9100002,
                        lineage_key="SUM:ALPHA",
                        role="member",
                        lineage_season=0,
                        note="",
                    ),
                ]
            if self.current == "camp_sessions":
                return [session(2025, 9100001), session(2026, 9100002)]
            return FakePB.get_full_list(self, query_params=query_params)

    pb = LoadingPB([assignment(2025, 9100001, 5001, "G-3")])

    records = await read_last_season(9100002, 2026, cast(Any, pb))

    assert [(r.person_cm_id, r.year) for r in records] == [(5001, 2025)]


@pytest.mark.asyncio
async def test_a_camper_in_two_parts_last_season_gets_one_record_from_the_later_part() -> None:
    """level_progression keeps the LAST record per camper, so several parts must not leave that to PocketBase's
    row order: the later part (the resolver's part order) is the camper's previous bunk."""
    early, late = session(2025, 9100010, "tli"), session(2025, 9100011, "tli")
    early.start_date, late.start_date = "2025-06-20", "2025-07-20"
    resolver = lineages(
        [
            LineageRow(2025, 9100010, "TLI:leaders", role="part"),
            LineageRow(2025, 9100011, "TLI:leaders", role="part"),
            LineageRow(2026, 9100012, "TLI:leaders"),
        ],
        [early, late, session(2026, 9100012, "tli")],
    )
    # PocketBase hands the later part's row back first.
    pb = FakePB([assignment(2025, 9100011, 5001, "B-4"), assignment(2025, 9100010, 5001, "B-1")])

    records = await read_last_season(9100012, 2026, cast(Any, pb), lineages=resolver)

    assert [(r.person_cm_id, r.bunk_name) for r in records] == [(5001, "B-4")]


class LineageReadFails(FakePB):
    """The bunk read works; the lineage read raises `error`."""

    def __init__(self, assignments: list[SimpleNamespace], error: Exception) -> None:
        super().__init__(assignments)
        self.error = error
        self.current = ""

    def collection(self, name: str) -> LineageReadFails:
        self.current = name
        return self

    def get_full_list(self, batch: int = 100, query_params: dict[str, Any] | None = None) -> list[Any]:
        if self.current in ("session_lineages", "camp_sessions"):
            raise self.error
        return FakePB.get_full_list(self, query_params=query_params)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "error",
    [ClientResponseError("Response error. Status code:500", status=500), TypeError("float() argument must be ...")],
    ids=["pocketbase-error", "malformed-row"],
)
async def test_a_lineage_read_failure_falls_back_to_the_bare_id_query(error: Exception) -> None:
    """History is best-effort: when the lineage cannot be read, the solver keeps today's bare-id history rather
    than losing it (or failing the run)."""
    pb = LineageReadFails([assignment(2025, 9100001, 5001, "B-4")], error)

    records = await read_last_season(9100001, 2026, cast(Any, pb))

    assert pb.filters == ["session.cm_id = 9100001 && year = 2025"]
    assert [(r.person_cm_id, r.year) for r in records] == [(5001, 2025)]


class BunkReadFails(FakePB):
    def get_full_list(self, batch: int = 100, query_params: dict[str, Any] | None = None) -> list[Any]:
        raise ClientResponseError("Response error. Status code:500", status=500)


@pytest.mark.asyncio
async def test_a_failed_bunk_read_is_not_an_empty_last_season() -> None:
    """None, where a session nobody was in last year is []: the run goes on either way, but has to say which it was."""
    resolver = lineages([LineageRow(2026, 9100001, "SUM:ALPHA")], [session(2026, 9100001)])
    bare = lineages([], [])

    assert await fetch_historical_bunking(9100001, 2026, cast(Any, FakePB([])), lineages=resolver) == []
    assert await fetch_historical_bunking(9100001, 2026, cast(Any, FakePB([])), lineages=bare) == []
    assert await fetch_historical_bunking(9100001, 2026, cast(Any, BunkReadFails([])), lineages=bare) is None
