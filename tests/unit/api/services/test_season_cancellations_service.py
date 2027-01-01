"""The cancellation mode on Manage > Registration: the sessions it lists, and the marks a save writes."""

from __future__ import annotations

from typing import Any

import pytest
from pocketbase.models.record import Record

from api.services.season_cancellations_service import (
    CancellationError,
    SeasonCancellationsRepository,
    SeasonCancellationsService,
)
from api.services.season_facts_repository import Editor

pytestmark = pytest.mark.asyncio

YEAR = 2027
MARKED = "2027-03-05 18:30:00.000Z"
EDITOR = Editor(email="emma.johnson@example.com", ip="203.0.113.7")
MAIN, ALL_GENDER, INSIDE, WEEKEND, ADULT_REG, LONELY_ADULTS = 9100011, 9100012, 9100013, 9100014, 9100015, 9100016
HEBREW_A, HEBREW_B, HOLDER, GONE, GONE_MARKED = 9100017, 9100018, 9100019, 9100020, 9100021


def session(cm_id: int, name: str, session_type: str, day: str = "06-20", **more: Any) -> dict[str, Any]:
    blank = {"parent_id": 0, "retired_at": "", "cancelled_at": ""}
    dates = {"start_date": f"{YEAR}-{day} 00:00:00.000Z", "end_date": f"{YEAR}-07-04 00:00:00.000Z"}
    return {"id": f"s{cm_id}", "year": YEAR, "cm_id": cm_id, "name": name, "session_type": session_type} | (
        blank | dates | more
    )


SESSIONS = [
    session(MAIN, "Session 4", "main"),
    session(ALL_GENDER, "AG Session 4", "ag", parent_id=MAIN),
    session(INSIDE, "Session 4a", "embedded", parent_id=MAIN),
    session(WEEKEND, "Family Camp 3", "family", "05-20", cancelled_at=MARKED),
    session(ADULT_REG, "Adult Reg 3", "family_adult", "05-20", parent_id=WEEKEND, cancelled_at=MARKED),
    session(LONELY_ADULTS, "Adult Reg 9", "family_adult", "05-21", parent_id=9999999),
    session(HEBREW_A, "Hebrew 1", "hebrew", "09-01"),
    session(HEBREW_B, "Hebrew 2", "hebrew", "09-02"),
    session(HOLDER, "Holder", "other", "09-03"),
    session(GONE, "Session 9", "main", "08-01", retired_at=MARKED),
    session(GONE_MARKED, "Session 8", "main", "08-02", retired_at=MARKED, cancelled_at=MARKED),
]


def sign_up(person_id: int, cm_id: int) -> dict[str, Any]:
    return {"id": f"a{person_id}{cm_id}", "person_id": person_id, "session": f"s{cm_id}"}


class FakePB:
    """The tables in memory; `asked` is every filter read with, `sent` every save."""

    def __init__(self) -> None:
        holder = {"id": "l1", "year": YEAR, "session_cm_id": HOLDER, "lineage_key": "OTHER:h", "role": "placeholder"}
        self.tables: dict[str, list[dict[str, Any]]] = {
            "camp_sessions": SESSIONS,
            "session_lineages": [holder],
            "attendees": [
                *(sign_up(p, MAIN) for p in (1, 2, 3)),
                sign_up(4, ALL_GENDER),
                sign_up(3, ALL_GENDER),  # in both: one person
                sign_up(5, INSIDE),
                sign_up(6, WEEKEND),
                sign_up(7, ADULT_REG),
            ],
        }
        self.asked: dict[str, str] = {}
        self.sent: list[tuple[str, Any]] = []

    def collection(self, name: str) -> Any:
        outer = self

        class Table:
            def get_full_list(self, *_: Any, query_params: dict[str, Any], **__: Any) -> list[Record]:
                outer.asked[name] = query_params.get("filter", "")
                columns = [c for c in query_params["sort"].split(",") if c in outer.tables[name][0]]
                return [Record(dict(r)) for r in sorted(outer.tables[name], key=lambda r: tuple(r[c] for c in columns))]

        return Table()

    def send(self, path: str, request: dict[str, Any]) -> None:
        self.sent.append((path, request))


@pytest.fixture
def pb() -> FakePB:
    return FakePB()


def service(pb: FakePB) -> SeasonCancellationsService:
    return SeasonCancellationsService(SeasonCancellationsRepository(pb), invalidate=lambda: None)


async def test_every_session_has_a_line_but_the_ones_that_go_with_another(pb: FakePB) -> None:
    """Each Hebrew class by itself, marked ones too; a holder, and one CampMinder dropped, only when it is marked."""
    out = await service(pb).read(YEAR)
    assert [s.cm_id for s in out.sessions] == [
        WEEKEND,
        LONELY_ADULTS,
        MAIN,
        INSIDE,
        GONE_MARKED,
        HEBREW_A,
        HEBREW_B,
    ]
    assert {s.cm_id: s.cancelled_at for s in out.sessions if s.cancelled_at} == {WEEKEND: MARKED, GONE_MARKED: MARKED}


@pytest.mark.parametrize("unlisted", ["retired", "holder"])
async def test_a_session_on_the_card_can_always_be_marked(pb: FakePB, unlisted: str) -> None:
    """The card lists an Adult Registration whose weekend it does not: CampMinder dropped the weekend, or it is a
    holder. Its mark is the weekend's, so the weekend has a line then."""
    late, adults = 9100031, 9100032
    weekend = session(late, "Family Camp 8", "family", "08-20", retired_at=MARKED if unlisted == "retired" else "")
    reg = session(adults, "Adult Reg 8", "family_adult", "08-20", parent_id=late)
    pb.tables["camp_sessions"] = [*SESSIONS, weekend, reg]
    if unlisted == "holder":
        pb.tables["session_lineages"].append(
            {"id": "l2", "year": YEAR, "session_cm_id": late, "lineage_key": "FAMILY:h", "role": "duplicate"}
        )
    assert late in [s.cm_id for s in (await service(pb).read(YEAR)).sessions]
    await service(pb).save(YEAR, {late: True}, EDITOR)
    assert len(pb.sent) == 1


@pytest.mark.parametrize("gone", ["both retired", "an all-gender session of a holder"])
async def test_what_goes_with_an_unlisted_session_and_is_not_on_the_card_gives_it_no_line(
    pb: FakePB, gone: str
) -> None:
    main, along = 9100033, 9100034
    retired = MARKED if gone == "both retired" else ""
    pb.tables["camp_sessions"] = [
        *SESSIONS,
        session(main, "Session 7", "main", "08-03", retired_at=retired),
        session(along, "AG Session 7", "ag", "08-03", parent_id=main, retired_at=retired),
    ]
    if not retired:
        pb.tables["session_lineages"].append(
            {"id": "l2", "year": YEAR, "session_cm_id": main, "lineage_key": "MAIN:h", "role": "duplicate"}
        )
    assert main not in [s.cm_id for s in (await service(pb).read(YEAR)).sessions]


async def test_still_enrolled_counts_each_person_once_with_the_sessions_that_go_along(pb: FakePB) -> None:
    out = await service(pb).read(YEAR)
    enrolled = {s.cm_id: s.enrolled for s in out.sessions}
    assert (enrolled[MAIN], enrolled[INSIDE], enrolled[WEEKEND], enrolled[HEBREW_A]) == (4, 1, 2, 0)
    assert pb.asked["attendees"] == f"year = {YEAR} && status_id = 2 && retired_at = ''"


async def test_a_save_goes_to_pocketbase_under_the_persons_name(pb: FakePB) -> None:
    await service(pb).save(YEAR, {MAIN: True, WEEKEND: False}, EDITOR)
    assert pb.sent == [
        (
            "/api/custom/season-facts/cancelled-sessions",
            {
                "method": "POST",
                "body": {
                    "year": YEAR,
                    "by": "emma.johnson@example.com",
                    "sessions": [{"cm_id": MAIN, "cancelled": True}, {"cm_id": WEEKEND, "cancelled": False}],
                },
                "headers": {"X-Real-IP": "203.0.113.7"},
            },
        )
    ]


@pytest.mark.parametrize("cm_id", [ALL_GENDER, ADULT_REG, HOLDER, GONE, 1])
async def test_a_session_with_no_line_refuses_the_whole_save(pb: FakePB, cm_id: int) -> None:
    with pytest.raises(CancellationError):
        await service(pb).save(YEAR, {MAIN: True, cm_id: True}, EDITOR)
    assert pb.sent == []


async def test_a_save_clears_the_servers_answers_even_when_it_failed(pb: FakePB) -> None:
    """PocketBase may have saved it and answered too late."""
    cleared: list[bool] = []

    def refuse(path: str, request: dict[str, Any]) -> None:
        assert not cleared, "cleared before the save: a page could save the old answer again"
        raise RuntimeError("timed out")

    pb.send = refuse  # type: ignore[method-assign]
    marks = SeasonCancellationsService(SeasonCancellationsRepository(pb), invalidate=lambda: cleared.append(True))
    with pytest.raises(RuntimeError, match="timed out"):
        await marks.save(YEAR, {MAIN: True}, EDITOR)
    assert cleared == [True]
