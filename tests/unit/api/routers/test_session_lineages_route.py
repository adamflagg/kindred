"""GET /api/metrics/session-lineages: the resolved lineage of every scope session, for the frontend's pairing.

The frontend pairs sessions across seasons through this map instead of a name list of its own (session lineages
PR3). Each entry is `(year, cm_id) -> key, role, position`, resolved by `bunking.session_lineage`; the key is opaque
to the frontend, which pairs two sessions when their keys are equal and their positions are the seasons asked. The
lineage file's free text (`note`, `reviewed_name`) never leaves the server. Fictional sessions (ids 9100001+), rows
built in-test.
"""

from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import patch

import pytest
from fastapi.routing import APIRoute

from api.dependencies import metrics_cache
from api.services.session_lineage_map import lineage_entries
from bunking.auth_middleware import AuthUser, get_current_user
from bunking.session_lineage import TARGET_ROLES, SessionLineages, rows_from_records

CASES_PATH = Path(__file__).resolve().parents[3] / "fixtures" / "session_lineage_cases.json"
CASES: list[dict[str, Any]] = json.loads(CASES_PATH.read_text())["cases"]


def _user() -> AuthUser:
    return AuthUser(username="staff", email="staff@example.com", display_name="Staff", groups=[], is_admin=False)


def session(year: int, cm_id: int, name: str, session_type: str = "main", start: str = "06-20") -> SimpleNamespace:
    return SimpleNamespace(
        year=year,
        cm_id=cm_id,
        name=name,
        session_type=session_type,
        start_date=f"{year}-{start}",
        end_date=f"{year}-07-17",
        retired_at="",
    )


def record(year: int, cm_id: int, key: str, **extra: Any) -> SimpleNamespace:
    values: dict[str, Any] = {
        "role": "member",
        "lineage_season": 0,
        "note": "a private note",
        "reviewed_name": "A Private Name",
    } | extra
    return SimpleNamespace(year=year, session_cm_id=cm_id, lineage_key=key, **values)


class FakeRepo:
    def __init__(self, rows: list[Any], sessions: list[Any]) -> None:
        self._rows = rows
        self._sessions = sessions
        self.loads = 0

    async def fetch_session_lineage_rows(self) -> list[Any]:
        self.loads += 1
        return self._rows

    async def fetch_lineage_sessions(self) -> list[Any]:
        return self._sessions


SESSIONS = [
    session(2025, 9100001, "Session A"),
    session(2026, 9100002, "Session B"),  # renamed, new id: a row joins it to Session A
    session(2027, 9100002, "Session B"),  # kept id, no row: inherits
    session(2026, 9100003, "Retreat shell", "teen"),  # an empty shell
    session(2025, 9100010, "Quest North", "quest"),
    session(2026, 9100010, "Weekend 1", "family"),  # the id reused by another program
    session(2026, 9100020, "AG Session B", "ag"),  # folds into its parent: never a lineage
]
ROWS = [
    record(2025, 9100001, "SUM:ALPHA"),
    record(2026, 9100002, "SUM:ALPHA"),
    record(2026, 9100003, "TEEN:RETREAT", role="placeholder"),
]


async def _get(repo: FakeRepo) -> Any:
    from api.routers import metrics

    with patch("api.routers.metrics._create_repository", return_value=repo):
        return await metrics.get_session_lineages(user=_user())


def _by_ref(response: Any) -> dict[tuple[int, int], Any]:
    return {(e.year, e.cm_id): e for e in response.entries}


def test_it_requires_a_signed_in_user_like_the_metrics_pages() -> None:
    from api.routers.metrics import router

    route = next(r for r in router.routes if isinstance(r, APIRoute) and r.path == "/api/metrics/session-lineages")
    assert route.methods == {"GET"}
    assert any(dep.call is get_current_user for dep in route.dependant.dependencies)


@pytest.mark.asyncio
async def test_every_scope_session_has_an_entry_and_a_fold_type_has_none() -> None:
    metrics_cache.invalidate_all()
    response = await _get(FakeRepo(ROWS, SESSIONS))

    assert set(_by_ref(response)) == {
        (2025, 9100001),
        (2026, 9100002),
        (2027, 9100002),
        (2026, 9100003),
        (2025, 9100010),
        (2026, 9100010),
    }


@pytest.mark.asyncio
async def test_an_entry_carries_its_key_role_and_position() -> None:
    metrics_cache.invalidate_all()
    entries = _by_ref(await _get(FakeRepo(ROWS, SESSIONS)))

    renamed = entries[(2026, 9100002)]
    assert (renamed.key, renamed.role, renamed.position) == (entries[(2025, 9100001)].key, "member", 2026)
    assert entries[(2025, 9100001)].position == 2025


@pytest.mark.asyncio
async def test_a_kept_id_with_no_row_inherits_the_key() -> None:
    metrics_cache.invalidate_all()
    entries = _by_ref(await _get(FakeRepo(ROWS, SESSIONS)))

    inherited = entries[(2027, 9100002)]
    assert (inherited.key, inherited.role, inherited.position) == (entries[(2026, 9100002)].key, "member", 2027)


@pytest.mark.asyncio
async def test_a_placeholder_keeps_its_role() -> None:
    metrics_cache.invalidate_all()
    entries = _by_ref(await _get(FakeRepo(ROWS, SESSIONS)))

    assert entries[(2026, 9100003)].role == "placeholder"


@pytest.mark.asyncio
async def test_an_id_reused_by_another_program_gets_a_different_key() -> None:
    """An `ID:` key pairs only within one session type, so the key the frontend compares carries the type."""
    metrics_cache.invalidate_all()
    entries = _by_ref(await _get(FakeRepo(ROWS, SESSIONS)))

    assert entries[(2025, 9100010)].key != entries[(2026, 9100010)].key


@pytest.mark.asyncio
async def test_the_lineage_files_free_text_never_leaves_the_server() -> None:
    metrics_cache.invalidate_all()
    body = (await _get(FakeRepo(ROWS, SESSIONS))).model_dump_json()

    assert "a private note" not in body
    assert "A Private Name" not in body
    assert "note" not in body
    assert "reviewed_name" not in body
    assert set(json.loads(body)["entries"][0]) == {"year", "cm_id", "key", "role", "position"}


@pytest.mark.asyncio
async def test_an_empty_table_still_maps_every_session_by_id() -> None:
    metrics_cache.invalidate_all()
    entries = _by_ref(await _get(FakeRepo([], SESSIONS)))

    assert entries[(2025, 9100001)].key != entries[(2026, 9100002)].key
    assert entries[(2026, 9100002)].key == entries[(2027, 9100002)].key


@pytest.mark.asyncio
async def test_the_map_is_cached_until_the_metrics_cache_clears() -> None:
    metrics_cache.invalidate_all()
    repo = FakeRepo(ROWS, SESSIONS)
    await _get(repo)
    await _get(repo)
    assert repo.loads == 1

    metrics_cache.invalidate_all()
    await _get(repo)
    assert repo.loads == 2


def _pair(entries: list[Any], year: int, cm_id: int, season: int) -> list[list[int]]:
    """The frontend's rule (`sameSessionIn`, frontend/src/utils/sessionLineage.ts), over the served entries."""
    source = next((e for e in entries if (e.year, e.cm_id) == (year, cm_id)), None)
    if source is None or source.role not in TARGET_ROLES:
        return []
    return [
        [e.year, e.cm_id] for e in entries if e.key == source.key and e.position == season and e.role in TARGET_ROLES
    ]


@pytest.mark.parametrize("case", CASES, ids=[c["name"] for c in CASES])
def test_pairing_over_the_entries_gives_the_resolvers_answers(case: dict[str, Any]) -> None:
    """Equal key + asked position, over the served entries in their served order, is `same_session_in` and
    `prior`, case for case: the map carries everything the frontend needs and nothing has to be mirrored."""
    lineages = SessionLineages(rows_from_records(case["rows"]), [SimpleNamespace(**s) for s in case["sessions"]])
    entries = lineage_entries(lineages)

    for q in case.get("same_session_in", []):
        assert _pair(entries, q["year"], q["cm_id"], q["season"]) == q["expect"], (
            f"same_session_in({q['year']}, {q['cm_id']}, {q['season']})"
        )
    for q in case.get("prior", []):
        lineage = lineages.lineage_of(q["year"], q["cm_id"])
        season = lineage.position - 1 if lineage is not None else q["year"] - 1
        assert _pair(entries, q["year"], q["cm_id"], season) == q["expect"], f"prior({q['year']}, {q['cm_id']})"
