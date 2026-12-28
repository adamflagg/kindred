"""`load_session_lineages(repo)` builds the resolver from a metrics repository (session lineages PR1). Fictional rows
and sessions (ids 9100001+); a stand-in repository, since the two real ones have their own tests."""

from __future__ import annotations

import logging
from types import SimpleNamespace
from typing import Any

import pytest

from api.services.session_lineage_loader import load_lineages_if_picked, load_session_lineages
from api.utils.session_metrics import Picked


class FakeRepo:
    def __init__(self, rows: list[Any], sessions: list[Any]) -> None:
        self._rows = rows
        self._sessions = sessions
        self.calls: list[str] = []

    async def fetch_session_lineage_rows(self) -> list[Any]:
        self.calls.append("rows")
        return self._rows

    async def fetch_lineage_sessions(self) -> list[Any]:
        self.calls.append("sessions")
        return self._sessions


def session(year: int, cm_id: int, name: str, session_type: str = "main", **extra: Any) -> SimpleNamespace:
    return SimpleNamespace(
        year=year,
        cm_id=cm_id,
        name=name,
        session_type=session_type,
        start_date=f"{year}-06-20",
        end_date=f"{year}-07-17",
        retired_at="",
        **extra,
    )


def record(year: int, cm_id: int, key: str, **extra: Any) -> SimpleNamespace:
    values: dict[str, Any] = {"role": "member", "lineage_season": 0, "note": ""} | extra
    return SimpleNamespace(year=year, session_cm_id=cm_id, lineage_key=key, **values)


RENAME_SESSIONS = [
    session(2025, 9100001, "Session A"),
    session(2026, 9100002, "Session B"),
]


@pytest.mark.asyncio
async def test_a_renamed_session_pairs_with_last_years_through_the_rows() -> None:
    repo = FakeRepo(
        [record(2025, 9100001, "SUM:ALPHA"), record(2026, 9100002, "SUM:ALPHA")],
        RENAME_SESSIONS,
    )

    lineages = await load_session_lineages(repo)

    assert [(s.year, s.cm_id) for s in lineages.prior(2026, 9100002)] == [(2025, 9100001)]


@pytest.mark.asyncio
async def test_it_reads_both_collections_once_each() -> None:
    repo = FakeRepo([record(2025, 9100001, "SUM:ALPHA")], RENAME_SESSIONS)

    await load_session_lineages(repo)

    assert sorted(repo.calls) == ["rows", "sessions"]


@pytest.mark.asyncio
async def test_blank_season_in_the_records_read_as_none() -> None:
    repo = FakeRepo(
        [record(2025, 9100001, "SUM:ALPHA", lineage_season=None), record(2026, 9100002, "SUM:ALPHA")],
        RENAME_SESSIONS,
    )

    lineages = await load_session_lineages(repo)

    lineage = lineages.lineage_of(2025, 9100001)
    assert lineage is not None
    assert lineage.position == 2025


@pytest.mark.asyncio
async def test_retired_sessions_the_repository_returns_are_invisible_to_the_resolver() -> None:
    retired = session(2026, 9100002, "Session B")
    retired.retired_at = "2026-09-01 04:00:00.000Z"
    repo = FakeRepo([record(2026, 9100002, "SUM:ALPHA")], [session(2025, 9100001, "Session A"), retired])

    lineages = await load_session_lineages(repo)

    assert lineages.lineage_of(2026, 9100002) is None


@pytest.mark.asyncio
async def test_an_empty_table_falls_back_to_id_continuity_and_warns_once(caplog: pytest.LogCaptureFixture) -> None:
    repo = FakeRepo([], [session(2025, 9100001, "Session A"), session(2026, 9100001, "Session A")])

    with caplog.at_level(logging.WARNING, logger="api.services.session_lineage_loader"):
        lineages = await load_session_lineages(repo)

    assert [(s.year, s.cm_id) for s in lineages.prior(2026, 9100001)] == [(2025, 9100001)]
    warnings = [r for r in caplog.records if r.levelno == logging.WARNING]
    assert len(warnings) == 1
    assert "session_lineages is empty" in warnings[0].getMessage()


@pytest.mark.asyncio
async def test_a_table_with_rows_does_not_warn(caplog: pytest.LogCaptureFixture) -> None:
    repo = FakeRepo([record(2025, 9100001, "SUM:ALPHA")], RENAME_SESSIONS)

    with caplog.at_level(logging.WARNING, logger="api.services.session_lineage_loader"):
        await load_session_lineages(repo)

    assert [r for r in caplog.records if r.levelno >= logging.WARNING] == []


@pytest.mark.asyncio
async def test_the_empty_warning_names_no_session_or_person(caplog: pytest.LogCaptureFixture) -> None:
    repo = FakeRepo([], [session(2025, 9100001, "Session A")])

    with caplog.at_level(logging.WARNING, logger="api.services.session_lineage_loader"):
        await load_session_lineages(repo)

    message = " ".join(r.getMessage() for r in caplog.records)
    assert "Session A" not in message
    assert "9100001" not in message


@pytest.mark.asyncio
async def test_a_picked_session_is_read_with_its_season_and_the_table_once() -> None:
    repo = FakeRepo(
        [record(2025, 9100001, "SUM:ALPHA"), record(2026, 9100002, "SUM:ALPHA")],
        RENAME_SESSIONS,
    )
    picked = Picked(9100002).made_in(2026)

    pick = picked.session(await load_lineages_if_picked(repo, picked))

    assert pick is not None
    assert (pick.year, pick.cm_id) == (2026, 9100002)
    assert [(s.year, s.cm_id) for s in pick.lineages.same_session_in(2026, 9100002, 2025)] == [(2025, 9100001)]
    assert repo.calls == ["rows", "sessions"]


@pytest.mark.asyncio
@pytest.mark.parametrize("picked", [Picked(), Picked(duration="3-week")])
async def test_no_picked_session_reads_nothing(picked: Picked) -> None:
    repo = FakeRepo([], RENAME_SESSIONS)

    assert await load_lineages_if_picked(repo, picked) is None
    assert repo.calls == []
