"""The session names a person saves, and a new season starts with."""

from __future__ import annotations

from typing import Any

import pytest
from pocketbase.models.record import Record

from api.services.season_facts_repository import Editor
from api.services.session_names_service import SessionNamesRepository, SessionNamesService
from bunking.session_names import Names, SessionNamesError

pytestmark = pytest.mark.asyncio


def row(year: int, cm_id: int, name: str, session_type: str = "main", **more: Any) -> dict[str, Any]:
    blank = {"parent_id": 0, "short_name": "", "tiny_name": "", "names_given_for": "", "retired_at": ""}
    dates = {"start_date": f"{year}-06-20 00:00:00.000Z", "end_date": f"{year}-07-04 00:00:00.000Z"}
    return {"id": f"s{year}{cm_id}", "year": year, "cm_id": cm_id, "name": name, "session_type": session_type} | (
        blank | dates | more
    )


class FakePB:
    """camp_sessions and session_lineages in memory; every write is recorded."""

    def __init__(self, sessions: list[dict[str, Any]], lineages: list[dict[str, Any]]) -> None:
        self.tables = {"camp_sessions": sessions, "session_lineages": lineages}
        self.sent: list[tuple[str, Any]] = []
        self.updated: list[tuple[str, dict[str, Any]]] = []

    def collection(self, name: str) -> Any:
        outer = self

        class Table:
            def get_full_list(self, *_: Any, **kwargs: Any) -> list[Record]:
                assert name in outer.tables
                return [Record(dict(r)) for r in outer.tables[name]]

            def update(self, record_id: str, body: dict[str, Any]) -> None:
                outer.updated.append((record_id, body))
                next(r for r in outer.tables[name] if r["id"] == record_id).update(body)

        return Table()

    def send(self, path: str, request: dict[str, Any]) -> None:
        self.sent.append((path, request))


def lineage(year: int, cm_id: int, key: str, role: str = "member") -> dict[str, Any]:
    return {"id": f"l{year}{cm_id}", "year": year, "session_cm_id": cm_id, "lineage_key": key, "role": role}


@pytest.fixture
def pb() -> FakePB:
    return FakePB(
        [
            row(2027, 9100002, "Session 2", short_name="Session Two", tiny_name="Two", names_given_for="Session 2"),
            row(2028, 9100002, "Session 2"),
            row(2028, 9100003, "Session 3"),
            row(2028, 9100009, "Holder"),
        ],
        [lineage(2028, 9100009, "MAIN:holder", "placeholder")],
    )


def service(pb: FakePB) -> SessionNamesService:
    return SessionNamesService(SessionNamesRepository(pb))


async def test_a_save_goes_to_pocketbase_under_the_persons_name(pb: FakePB) -> None:
    editor = Editor(email="emma.johnson@example.com", ip="203.0.113.7")
    await service(pb).save(2028, {9100003: Names(" Session  Three", "S3")}, editor)
    assert pb.sent == [
        (
            "/api/custom/season-facts/session-names",
            {
                "method": "POST",
                "body": {
                    "year": 2028,
                    "by": "emma.johnson@example.com",
                    "names": [{"cm_id": 9100003, "short_name": "Session Three", "tiny_name": "S3"}],
                },
                "headers": {"X-Real-IP": "203.0.113.7"},
            },
        )
    ]


async def test_the_boxes_of_a_season_leave_its_holders_out(pb: FakePB) -> None:
    boxes = await service(pb).boxes(2028)
    assert [(b.session.cm_id, b.names) for b in boxes] == [(9100002, Names("", "")), (9100003, Names("", ""))]
    assert [b.names for b in await service(pb).boxes(2027)] == [Names("Session Two", "Two")]
    assert pb.updated == []


async def test_a_refused_save_writes_nothing(pb: FakePB) -> None:
    editor = Editor(email="emma.johnson@example.com", ip="")
    for cm_id in (9100009, 1):  # a holder, and a session the season has not
        with pytest.raises(SessionNamesError):
            await service(pb).save(2028, {cm_id: Names("Anything", "")}, editor)
    assert pb.sent == []


async def test_a_new_season_takes_last_seasons_names_once(pb: FakePB) -> None:
    assert await service(pb).carry(2028) == 1
    assert pb.updated == [
        ("s20289100002", {"short_name": "Session Two", "tiny_name": "Two", "names_given_for": "Session 2"})
    ]
    assert await service(pb).carry(2028) == 0
    assert len(pb.updated) == 1


async def test_a_session_campminder_adds_to_2027_takes_last_seasons_names(pb: FakePB) -> None:
    """One nobody named, and one staff cleared: that one stays cleared."""
    pb.tables["camp_sessions"] = [
        *(row(2026, c, f"Session {c}", short_name=f"Short {c}", names_given_for=f"Session {c}") for c in (2, 3)),
        row(2027, 2, "Session 2"),
        row(2027, 3, "Session 3", names_given_for="Session 3"),
    ]
    assert await service(pb).carry(2027) == 1
    assert pb.updated == [("s20272", {"short_name": "Short 2", "tiny_name": "", "names_given_for": "Session 2"})]


async def test_a_season_before_2027_takes_nothing(pb: FakePB) -> None:
    """A past season synced again keeps the names staff left it with."""
    pb.tables["camp_sessions"] = [
        row(2025, 2, "Session 2", short_name="Two", names_given_for="Session 2"),
        row(2026, 2, "Session 2"),
    ]
    assert await service(pb).carry(2026) == 0
    assert pb.updated == []


async def test_staff_type_change_and_clear_the_names_of_2022(pb: FakePB) -> None:
    pb.tables["camp_sessions"] = [
        row(2022, 2, "Session 2", short_name="Session 2", tiny_name="S2", names_given_for="Session 2"),
        row(2022, 3, "Women's Weekend (3 nights)", "adult"),
    ]
    editor = Editor(email="emma.johnson@example.com", ip="")
    for cm_id, names in ((3, Names("Women's Weekend", "WW")), (2, Names("Second", "Two")), (2, Names("", ""))):
        await service(pb).save(2022, {cm_id: names}, editor)
    assert [(r["body"]["year"], r["body"]["names"]) for _, r in pb.sent] == [
        (2022, [{"cm_id": 3, "short_name": "Women's Weekend", "tiny_name": "WW"}]),
        (2022, [{"cm_id": 2, "short_name": "Second", "tiny_name": "Two"}]),
        (2022, [{"cm_id": 2, "short_name": "", "tiny_name": ""}]),
    ]


async def test_a_cancelled_session_needs_no_name_and_keeps_the_one_it_has(pb: FakePB) -> None:
    """It has no boxes, so nothing asks for its name; taking the mark off brings the name back with it."""
    marked = {"cancelled_at": "2028-03-05 18:30:00.000Z"}
    pb.tables["camp_sessions"] = [
        row(2028, 9100002, "Session 2", short_name="Session Two", names_given_for="Session 2", **marked),
        row(2028, 9100003, "Session 3"),
    ]
    assert [b.session.cm_id for b in await service(pb).boxes(2028)] == [9100003]
    with pytest.raises(SessionNamesError, match='a cancelled session is already "Session Two"'):
        await service(pb).save(2028, {9100003: Names("Session Two", "")}, Editor(email="e@example.com", ip=""))
    pb.tables["camp_sessions"][0]["cancelled_at"] = ""
    assert [b.names.short for b in await service(pb).boxes(2028)] == ["Session Two", ""]


@pytest.mark.parametrize(
    ("names", "said"),
    [
        (Names("", "S3"), 'shows "Session 3", and that is a cancelled session\'s\\.'),
        (Names("Third", ""), 'shows "Third", and that is a cancelled session\'s tiny name'),
    ],
)
async def test_a_box_left_blank_says_when_the_name_it_shows_is_a_cancelled_sessions(
    pb: FakePB, names: Names, said: str
) -> None:
    marked = {"cancelled_at": "2028-03-05 18:30:00.000Z"}
    pb.tables["camp_sessions"] = [
        row(2028, 9100002, "Session 2", short_name="Session 3", tiny_name="Third", **marked),
        row(2028, 9100003, "Session 3", short_name="Three", tiny_name="S3"),
    ]
    with pytest.raises(SessionNamesError, match=said):
        await service(pb).save(2028, {9100003: names}, Editor(email="e@example.com", ip=""))
