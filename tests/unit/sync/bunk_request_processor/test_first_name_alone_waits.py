"""A first name alone is not enough for a child more than one grade away, or for a boy and a girl.

The child stays on the request as a suggestion, and the request waits for staff, whichever step found the child. The
runs are the real ones over an in-memory PocketBase. Only the AI and what last year's cabins say are made up.
"""

from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest

from bunking.sync.bunk_request_processor.core.models import ParsedRequest, Person
from bunking.sync.bunk_request_processor.data.repositories import AttendeeRepository
from bunking.sync.bunk_request_processor.disposition.first_name_alone import why_first_name_is_not_enough
from bunking.sync.bunk_request_processor.integration.ai_types import ParsedResponse
from bunking.sync.bunk_request_processor.integration.batch_processor import BatchProcessor
from bunking.sync.bunk_request_processor.social.social_graph import SocialGraph

from .test_changed_answers import PILAR_BIRDSONG, _no_ai  # noqa: F401 — autouse here too
from .test_friend_in_second_session import (
    FIRST,
    FORM,
    SECOND,
    _Camp,
    _run,
    _the_ai_reads_one_name_per_line,  # noqa: F401 — autouse here too
)

QUIANA, NAMESAKE = 1003, 1004
GRADES_APART, BOY_AND_GIRL = "first_name_grades_apart", "first_name_boy_and_girl"


class _Summer(_Camp):
    """Pilar, a girl in 5th grade, writes to camp. She goes to FIRST only."""

    def __init__(self) -> None:
        super().__init__()
        self.pilar.gender = "F"
        self.tables["attendees"] = {}
        self.enroll(self.pilar, FIRST)

    def child(
        self, cm_id: int, name: str, *sessions: int, grade: int | None = 5, gender: str = "F", **more: Any
    ) -> Any:
        first, last = name.split()
        person = SimpleNamespace(
            id=f"p{cm_id}", cm_id=cm_id, first_name=first, last_name=last, grade=grade, gender=gender, year=2026, **more
        )
        self.enroll(person, *(sessions or (FIRST,)))
        return person

    def all_gender(self, cm_id: int) -> None:
        self.sessions[cm_id].session_type = "ag"
        self.tables["camp_sessions"][f"s{cm_id}"]["session_type"] = "ag"

    def says(self, text: str, who: Any = None, field: str = FORM) -> None:
        """An answer on the request form (or in a staff note), Pilar's or another child's."""
        who = who or self.pilar
        self.answer(field, text)
        row = self.tables["original_bunk_requests"].pop(field)
        row.update(id=f"{field} {who.id}", requester=who.id, expand={"requester": who})
        self.tables["original_bunk_requests"][row["id"]] = row

    def pilars(self) -> list[tuple[int, str, str]]:
        """(child, status, reason) of every request of hers that staff see."""
        return [
            (r["requestee_id"], r["status"], r["disposition_reason"])
            for r in self.shown()
            if r["requester_id"] == PILAR_BIRDSONG
        ]


def _two_children_of_that_name(camp: _Summer, **quiana: Any) -> None:
    """One in Pilar's session, one in another: the name steps are sure it is the first."""
    camp.child(QUIANA, "Quiana Voss", **quiana)
    camp.child(NAMESAKE, "Quiana Huckaby", SECOND)


@pytest.mark.asyncio
@pytest.mark.parametrize("grade", [3, 7])
async def test_two_grades_apart_waits_with_the_child_suggested(grade: int) -> None:
    camp = _Summer()
    _two_children_of_that_name(camp, grade=grade)
    camp.says("Quiana")

    await _run(camp)

    assert camp.pilars() == [(QUIANA, "pending", GRADES_APART)]


@pytest.mark.asyncio
async def test_a_boy_and_a_girl_wait() -> None:
    camp = _Summer()
    _two_children_of_that_name(camp, gender="M")
    camp.says("Quiana")

    await _run(camp)

    assert camp.pilars() == [(QUIANA, "pending", BOY_AND_GIRL)]


@pytest.mark.asyncio
@pytest.mark.parametrize("grade", [4, 5, 6])
async def test_one_grade_apart_still_resolves(grade: int) -> None:
    camp = _Summer()
    _two_children_of_that_name(camp, grade=grade)
    camp.says("Quiana")

    await _run(camp)

    assert camp.pilars() == [(QUIANA, "resolved", "high_confidence_match")]


@pytest.mark.asyncio
@pytest.mark.parametrize("missing", [{"grade": None}, {"grade": 0}, {"gender": ""}])
async def test_a_missing_grade_or_gender_stops_nothing(missing: dict[str, Any]) -> None:
    """0 is stored for "no grade" as well as for kindergarten."""
    camp = _Summer()
    _two_children_of_that_name(camp, **missing)
    camp.says("Quiana")

    await _run(camp)

    assert camp.pilars() == [(QUIANA, "resolved", "high_confidence_match")]


@pytest.mark.asyncio
async def test_a_full_name_is_untouched_by_grade() -> None:
    """Of a boy and a girl it is declined: test_boy_and_girl_declined.py."""
    camp = _Summer()
    _two_children_of_that_name(camp, grade=8)
    camp.says("Quiana Voss")

    await _run(camp)

    assert camp.pilars() == [(QUIANA, "resolved", "exact_match")]


@pytest.mark.asyncio
async def test_all_gender_sessions_are_left_out() -> None:
    camp = _Summer()
    camp.all_gender(FIRST)
    _two_children_of_that_name(camp, grade=8, gender="M")
    camp.says("Quiana")

    await _run(camp)

    assert camp.pilars() == [(QUIANA, "resolved", "high_confidence_match")]


@pytest.mark.asyncio
async def test_a_wish_to_be_apart_waits_too() -> None:
    camp = _Summer()
    _two_children_of_that_name(camp, grade=8)
    camp.says("not Quiana")

    await _run(camp)

    assert camp.pilars() == [(QUIANA, "pending", GRADES_APART)]


@pytest.mark.asyncio
async def test_the_friend_asking_back_does_not_settle_it() -> None:
    camp = _Summer()
    quiana = camp.child(QUIANA, "Quiana Voss", grade=8)
    camp.says("Quiana")
    camp.says("Pilar Birdsong", quiana)

    await _run(camp)

    assert camp.pilars() == [(QUIANA, "pending", GRADES_APART)]


@pytest.mark.asyncio
async def test_last_years_cabin_does_not_settle_it() -> None:
    camp = _Summer()
    camp.child(QUIANA, "Quiana Voss", grade=8)
    camp.says("Quiana")
    with (
        patch.object(AttendeeRepository, "find_prior_year_bunkmates", return_value={"cm_ids": [QUIANA]}),
        patch(
            "bunking.sync.bunk_request_processor.services.phase2_resolution_service.LAST_YEAR_CONTEXT_PATTERNS",
            ("quiana",),
        ),
    ):
        await _run(camp)

    assert camp.pilars() == [(QUIANA, "pending", GRADES_APART)]
    (row,) = camp.requests().values()
    assert row["resolution_method"] == "prior_bunkmate_first_name"


@pytest.mark.asyncio
async def test_friend_links_do_not_settle_it() -> None:
    camp = _Summer()
    camp.child(QUIANA, "Quiana Voss", grade=8)
    camp.child(NAMESAKE, "Quiana Huckaby", grade=5)
    camp.says("Quiana")
    with (
        patch.object(SocialGraph, "enhance_resolution", AsyncMock(side_effect=lambda resolution, **_: resolution)),
        patch.object(SocialGraph, "smart_resolve_candidates", return_value=((QUIANA, 0.95, "friend_links"), [])),
    ):
        await _run(camp)

    assert camp.pilars() == [(QUIANA, "pending", GRADES_APART)]


@pytest.mark.asyncio
async def test_the_ais_pick_says_why_it_waits() -> None:
    camp = _Summer()
    camp.child(QUIANA, "Quiana Voss", grade=8)
    camp.child(NAMESAKE, "Quiana Huckaby", grade=5)
    camp.says("Quiana")

    async def picks(
        *_: Any, disambiguation_requests: list[tuple[ParsedRequest, Any]], **__: Any
    ) -> list[ParsedResponse]:
        for parsed, _context in disambiguation_requests:
            parsed.metadata["ranked_selections"] = [{"person_id": QUIANA, "confidence": 0.95, "reasoning": ""}]
        return [ParsedResponse(requests=[p], confidence=0.95, metadata={}) for p, _context in disambiguation_requests]

    with patch.object(BatchProcessor, "batch_disambiguate", picks):
        await _run(camp)

    assert camp.pilars() == [(QUIANA, "pending", GRADES_APART)]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("one", "other", "reason"),
    [
        ("Quiana", "Quiana Voss", "exact_match"),
        ("Quiana Voss", "Quiana", "exact_match"),
        ("not Quiana", "not Quiana Voss", "auto_resolved"),
        ("not Quiana Voss", "not Quiana", "auto_resolved"),
    ],
)
async def test_the_other_staff_note_with_her_full_name_settles_it(one: str, other: str, reason: str) -> None:
    """The two notes become one request, and one of them says which Quiana."""
    camp = _Summer()
    _two_children_of_that_name(camp, grade=8)
    camp.says(one, field="internal_notes")
    camp.says(other, field="bunking_notes")

    await _run(camp)

    assert camp.pilars() == [(QUIANA, "resolved", reason)]
    (row,) = camp.shown()
    assert "first_name_not_enough" not in row["metadata"]


@pytest.mark.asyncio
@pytest.mark.parametrize(("form", "note"), [("Quiana", "Quiana Voss"), ("Quiana Voss", "Quiana")])
async def test_her_full_name_from_staff_does_not_settle_the_familys_nor_the_other_way_round(
    form: str, note: str
) -> None:
    """Each speaker keeps its own request, so the one that says only "Quiana" waits."""
    camp = _Summer()
    _two_children_of_that_name(camp, grade=8)
    camp.says(form)
    camp.says(note, field="bunking_notes")

    await _run(camp)

    assert sorted(camp.pilars()) == [(QUIANA, "pending", GRADES_APART), (QUIANA, "resolved", "exact_match")]
    (waits,) = (row for row in camp.shown() if row["status"] == "pending")
    assert waits["source_field"] == (FORM if form == "Quiana" else "bunking_notes")


@pytest.mark.asyncio
async def test_her_first_name_twice_still_waits() -> None:
    camp = _Summer()
    _two_children_of_that_name(camp, grade=8)
    camp.says("Quiana", field="internal_notes")
    camp.says("Quiana", field="bunking_notes")

    await _run(camp)

    assert camp.pilars() == [(QUIANA, "pending", GRADES_APART)]


@pytest.mark.asyncio
async def test_a_friend_who_is_not_coming_is_still_declined() -> None:
    camp = _Summer()
    quiana = camp.child(QUIANA, "Quiana Voss", grade=8)
    camp.tables["attendees"] = {}
    camp.enroll(camp.pilar, FIRST)
    camp.enroll(quiana, FIRST, status_id=16)
    camp.says("Quiana")

    await _run(camp)

    ((_, status, _),) = camp.pilars()
    assert status == "declined"


def _person(grade: int | None, gender: str | None) -> Person:
    return Person(cm_id=1, first_name="Quiana", last_name="Voss", grade=grade, gender=gender)


@pytest.mark.parametrize(
    ("written", "reason"),
    [
        ("Quiana", GRADES_APART),
        (" quiana. ", GRADES_APART),
        ("1. Quiana", GRADES_APART),
        ("Quiana V", None),
        ("Quiana V.", None),
        ("Quiana Voss", None),
        ("", None),
    ],
)
def test_what_counts_as_a_first_name_alone(written: str, reason: str | None) -> None:
    assert why_first_name_is_not_enough(written, _person(4, "F"), _person(6, "F")) == reason


def test_a_child_the_season_does_not_hold_stops_nothing() -> None:
    assert why_first_name_is_not_enough("Quiana", None, _person(6, "F")) is None
    assert why_first_name_is_not_enough("Quiana", _person(6, "F"), None) is None


def test_boy_and_girl_is_said_first() -> None:
    assert why_first_name_is_not_enough("Quiana", _person(4, "M"), _person(9, "F")) == BOY_AND_GIRL
