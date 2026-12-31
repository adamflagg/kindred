"""The session names a person saves, a new season starts with, and the one-time fill stores."""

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
    """camp_sessions, session_lineages and attendees in memory; every write is recorded."""

    def __init__(self, sessions: list[dict[str, Any]], lineages: list[dict[str, Any]], attendees: list[Any]) -> None:
        self.tables = {"camp_sessions": sessions, "session_lineages": lineages, "attendees": attendees}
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
        [],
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


async def test_a_season_the_rule_still_names_takes_nothing(pb: FakePB) -> None:
    pb.tables["camp_sessions"] = [
        row(2026, 9100002, "Session 2", short_name="Two", names_given_for="Session 2"),
        row(2027, 9100002, "Session 2"),
    ]
    assert await service(pb).carry(2027) == 0
    assert pb.updated == []


async def test_the_fill_lists_every_season_and_writes_only_when_told(pb: FakePB) -> None:
    pb.tables["camp_sessions"] = [
        row(2026, 9100002, "Session 2"),
        row(2027, 9100002, "Session 2", short_name="Typed", names_given_for="Session 2"),
        row(2027, 9100004, "Family Camp 1: Memorial Day Weekend", "family"),
        row(2027, 9100005, "Overseas Program: Leaders of Tomorrow", "other"),
        row(2028, 9100002, "Session 2"),
    ]
    pb.tables["attendees"] = [{"id": "a1", "session": "s20269100002", "year": 2026}]
    names = service(pb)

    listed = await names.fill()
    assert [(f.session.year, f.session.cm_id, f.names) for f in listed] == [
        (2026, 9100002, Names("Session 2", "S2")),
        (2027, 9100004, Names("Family Camp 1", "FC1")),
        (2027, 9100005, Names("", "")),
    ]
    assert pb.updated == []

    await names.fill(write=True)
    family = {
        "short_name": "Family Camp 1",
        "tiny_name": "FC1",
        "names_given_for": "Family Camp 1: Memorial Day Weekend",
    }
    assert pb.updated == [
        ("s20269100002", {"short_name": "Session 2", "tiny_name": "S2", "names_given_for": "Session 2"}),
        ("s20279100004", family),
    ]
    await names.fill(write=True)
    assert len(pb.updated) == 2


async def test_the_fill_leaves_an_unused_copy_of_a_weekend_out(pb: FakePB) -> None:
    pb.tables["camp_sessions"] = [
        row(2021, 1, "Family Camp 2: Grandparents Weekend", "family"),
        row(2021, 2, "2021 Family Camp 2", "family"),
    ]
    pb.tables["attendees"] = [{"id": "a1", "session": "s20212", "year": 2021}]
    assert [f.names for f in await service(pb).fill()] == [Names("", ""), Names("Family Camp 2", "FC2")]
