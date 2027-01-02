"""Several answers of one speaker that became one request in the sync come apart again: when staff split it, and when one of the answers
changes or is emptied. On a real PocketBase, with the real hooks, the real split and the real saves of a run.
"""

from __future__ import annotations

import json
from typing import Any

import pytest

from bunking.sync.bunk_request_processor.core.models import BunkRequest
from bunking.sync.bunk_request_processor.data.repositories import RequestRepository
from tests.integration.pocketbase.conftest import ScratchPocketBase
from tests.integration.pocketbase.test_request_saves_are_atomic import SESSION, YEAR, Camper
from tests.unit.sync.bunk_request_processor.test_one_request import (
    DROPDOWN,
    FORM,
    INTERNAL,
    NOTES,
    STAFF_NOT,
    STAFFS,
    _first_name_alone,
    apart,
    night,
)

pytestmark = pytest.mark.asyncio


class JoinedCamper(Camper):
    """A camper whose answers the sync reads, one run after another."""

    def __init__(self, scratch: ScratchPocketBase, routes: Any) -> None:
        super().__init__(scratch, routes)
        self.answers = {
            field: self.create("original_bunk_requests", requester=self.person, year=YEAR, field=field, content="words")
            for field in (FORM, DROPDOWN, *STAFFS)
        }

    def night(self, *requests: BunkRequest) -> None:
        for request in requests:
            request.requester_cm_id, request.session_cm_id, request.year = self.cm_id, SESSION, YEAR
            request.metadata["original_request_id"] = self.answers[request.source_field]
        run = night(self.pb, *requests)  # type: ignore[arg-type]
        assert run._stats["requests_save_failed"] == 0

    def answer_goes(self, field: str) -> None:
        """What a run does with the requests of an answer that changed."""
        assert RequestRepository(self.pb).delete_from_answer(self.cm_id, field, YEAR) == 1

    def rows(self) -> dict[str, Any]:
        """Every request by its question."""
        found = self.pb.collection("bunk_requests").get_full_list(
            query_params={"filter": f"requester_id = {self.cm_id}"}
        )
        return {row.source_field: row for row in found}  # type: ignore[attr-defined]

    def shown(self) -> dict[str, tuple[str, str, float]]:
        return {
            field: (row.status, row.disposition_reason, row.confidence_score)
            for field, row in self.rows().items()
            if not row.merged_into
        }

    def links(self) -> set[tuple[str, str, bool]]:
        names = {row.id: field for field, row in self.rows().items()}
        found: list[Any] = self.pb.collection("bunk_request_sources").get_full_list()
        return {
            (names[link.bunk_request], link.source_field, link.is_primary)
            for link in found
            if link.bunk_request in names
        }


@pytest.fixture
def camper(scratch_pocketbase: ScratchPocketBase, monkeypatch: pytest.MonkeyPatch) -> JoinedCamper:
    import api.routers.requests as routes
    import bunking  # noqa: F401 -- before any api module, and not at the top: see weekend.py's docstring

    monkeypatch.setattr(routes, "pb", scratch_pocketbase.pb)
    return JoinedCamper(scratch_pocketbase, routes)


MATCHED = ("resolved", "exact_match")
WAITS = ("pending", "first_name_grades_apart")


async def test_the_sources_of_a_join_are_linked_as_a_staff_merge_links_them(camper: JoinedCamper) -> None:
    camper.night(apart(NOTES))
    camper.night(apart(STAFF_NOT))
    camper.night(apart(INTERNAL))
    assert camper.links() == {(STAFF_NOT, STAFF_NOT, True), (STAFF_NOT, NOTES, False), (STAFF_NOT, INTERNAL, False)}


@pytest.mark.parametrize("together", [True, False], ids=["read in one run", "read in two"])
async def test_staff_can_split_what_the_sync_joined(camper: JoinedCamper, together: bool) -> None:
    answers = [_first_name_alone(STAFF_NOT), apart(NOTES, confidence=0.95)]
    for run in [answers] if together else [[answer] for answer in answers]:
        camper.night(*run)
    assert camper.shown() == {STAFF_NOT: (*MATCHED, 0.95)}
    rows = camper.rows()

    out = await camper.split(rows[STAFF_NOT].id, rows[NOTES].id)

    assert out.updated_source_fields == [STAFF_NOT]
    # The note's full name said who the field's "Tariq" is. Alone, the field waits again.
    assert camper.shown() == {STAFF_NOT: (*WAITS, 0.9), NOTES: (*MATCHED, 0.95)}
    assert not camper.rows()[STAFF_NOT].staff_touched
    assert "merged_sources" not in camper.rows()[STAFF_NOT].metadata


async def test_what_staff_split_stays_split(camper: JoinedCamper) -> None:
    camper.night(apart(STAFF_NOT), apart(NOTES))
    rows = camper.rows()
    await camper.split(rows[STAFF_NOT].id, rows[NOTES].id)

    camper.night(apart(NOTES))
    assert set(camper.shown()) == {STAFF_NOT, NOTES}
    for reworded in (NOTES, STAFF_NOT):
        camper.answer_goes(reworded)
        camper.night(apart(reworded))
        assert set(camper.shown()) == {STAFF_NOT, NOTES}, f"{reworded} was reworded"


async def test_one_of_three_split_off_leaves_the_other_two_together(camper: JoinedCamper) -> None:
    camper.night(_first_name_alone(STAFF_NOT), apart(NOTES, confidence=0.95), apart(INTERNAL, confidence=0.92))
    rows = camper.rows()

    await camper.split(rows[STAFF_NOT].id, rows[NOTES].id)

    field = camper.rows()[STAFF_NOT]
    assert camper.shown() == {STAFF_NOT: (*MATCHED, 0.92), NOTES: (*MATCHED, 0.95)}
    assert field.source_fields == [STAFF_NOT, INTERNAL]
    assert [source["source_field"] for source in field.metadata["merged_sources"]] == [STAFF_NOT, INTERNAL]


async def test_two_that_staff_split_can_be_merged_and_are_then_staffs(camper: JoinedCamper) -> None:
    camper.night(apart(STAFF_NOT), apart(NOTES))
    rows = camper.rows()
    await camper.split(rows[STAFF_NOT].id, rows[NOTES].id)
    await camper.merge(rows[STAFF_NOT].id, rows[NOTES].id, final_type="not_bunk_with")

    camper.night(apart(INTERNAL))

    assert set(camper.shown()) == {STAFF_NOT}
    assert camper.rows()[STAFF_NOT].source_fields == [STAFF_NOT, NOTES, INTERNAL]


@pytest.mark.parametrize("field_first", [True, False])
async def test_a_note_that_goes_takes_what_it_brought_with_it(camper: JoinedCamper, field_first: bool) -> None:
    answers = [_first_name_alone(STAFF_NOT), apart(NOTES, confidence=0.95, parse_notes="from the note")]
    for answer in answers if field_first else answers[::-1]:
        camper.night(answer)
    assert camper.shown() == {STAFF_NOT: (*MATCHED, 0.95)}
    assert camper.rows()[STAFF_NOT].parse_notes == "from the note"

    camper.answer_goes(NOTES)

    field = camper.rows()[STAFF_NOT]
    assert camper.shown() == {STAFF_NOT: (*WAITS, 0.9)}
    assert field.source_fields == [STAFF_NOT]
    assert field.parse_notes == ""
    alone = JoinedCamper(camper.scratch, camper.routes)
    alone.night(_first_name_alone(STAFF_NOT))
    assert {**field.metadata, "original_request_id": ""} == {
        **alone.rows()[STAFF_NOT].metadata,
        "original_request_id": "",
    }, "nothing of the note is left"
    assert camper.links() == {(STAFF_NOT, STAFF_NOT, True)}


async def test_the_note_is_back_when_the_field_goes(camper: JoinedCamper) -> None:
    camper.night(apart(STAFF_NOT), apart(NOTES, confidence=0.8))
    camper.answer_goes(STAFF_NOT)
    assert camper.shown() == {NOTES: (*MATCHED, 0.8)}

    camper.night(apart(STAFF_NOT, friend=3100002))
    assert set(camper.shown()) == {STAFF_NOT, NOTES}, "the field names somebody else now"


async def test_one_of_two_notes_that_goes_leaves_the_other(camper: JoinedCamper) -> None:
    camper.night(_first_name_alone(STAFF_NOT), apart(NOTES, confidence=0.95), apart(INTERNAL, confidence=0.92))

    camper.answer_goes(INTERNAL)
    assert camper.shown() == {STAFF_NOT: (*MATCHED, 0.95)}
    assert camper.rows()[STAFF_NOT].source_fields == [STAFF_NOT, NOTES]
    assert [s["source_field"] for s in camper.rows()[STAFF_NOT].metadata["merged_sources"]] == [STAFF_NOT, NOTES]

    camper.answer_goes(NOTES)
    assert camper.shown() == {STAFF_NOT: (*WAITS, 0.9)}


async def test_the_other_note_still_says_who_was_meant(camper: JoinedCamper) -> None:
    """Both notes give the full name. The field must not wait again because one of them goes."""
    sure = apart(NOTES, confidence=0.95, parse_notes="from the one")
    less = apart(INTERNAL, confidence=0.92, parse_notes="from the other")
    camper.night(_first_name_alone(STAFF_NOT), sure, less)

    camper.answer_goes(NOTES)

    left = camper.rows()[STAFF_NOT]
    assert camper.shown() == {STAFF_NOT: (*MATCHED, 0.92)}
    assert left.parse_notes == "from the other"
    alone = JoinedCamper(camper.scratch, camper.routes)
    less = apart(INTERNAL, confidence=0.92, parse_notes="from the other")
    alone.night(_first_name_alone(STAFF_NOT), less)
    for note in ("fuller_name", "before_join", "merged_sources"):
        assert left.metadata[note] == alone.rows()[STAFF_NOT].metadata[note], "as if only that note had ever been there"

    camper.answer_goes(INTERNAL)
    assert camper.shown() == {STAFF_NOT: (*WAITS, 0.9)}


async def test_one_the_sync_hid_is_not_taken_for_staffs_when_the_one_before_it_goes(camper: JoinedCamper) -> None:
    camper.night(apart(NOTES), apart(INTERNAL, confidence=0.8))
    note = camper.rows()[NOTES]
    camper.pb.collection("bunk_requests").update(note.id, {"status": "declined", "staff_touched": True})
    camper.night(apart(STAFF_NOT))

    camper.answer_goes(NOTES)

    rows = camper.rows()
    assert rows[INTERNAL].merged_into == rows[STAFF_NOT].id
    assert rows[INTERNAL].metadata["joined_into"] == rows[STAFF_NOT].id


@pytest.mark.parametrize("status", ["declined", "resolved"])
async def test_a_note_behind_staffs_own_request_comes_and_goes_and_changes_nothing(
    camper: JoinedCamper, status: str
) -> None:
    camper.night(apart(STAFF_NOT))
    field = camper.rows()[STAFF_NOT]
    camper.pb.collection("bunk_requests").update(field.id, {"status": status, "staff_touched": True})
    before = camper.rows()[STAFF_NOT]

    camper.night(apart(NOTES, confidence=0.99))
    assert set(camper.shown()) == {STAFF_NOT}
    camper.answer_goes(NOTES)

    after = camper.rows()[STAFF_NOT]
    ours = {"updated", "metadata", "source_fields"}
    assert {k: v for k, v in vars(after).items() if k not in ours} == {
        k: v for k, v in vars(before).items() if k not in ours
    }
    assert after.source_fields == [STAFF_NOT]


async def test_what_staff_declined_is_back_when_the_stronger_answer_goes(camper: JoinedCamper) -> None:
    camper.night(apart(NOTES))
    note = camper.rows()[NOTES]
    camper.pb.collection("bunk_requests").update(note.id, {"status": "declined", "staff_touched": True})
    camper.night(apart(STAFF_NOT))
    assert {field: shown[0] for field, shown in camper.shown().items()} == {STAFF_NOT: "pending"}

    camper.answer_goes(STAFF_NOT)

    assert {field: shown[0] for field, shown in camper.shown().items()} == {NOTES: "declined"}


async def test_a_join_made_twice_is_the_same_as_once(camper: JoinedCamper) -> None:
    camper.night(apart(STAFF_NOT))
    camper.night(apart(NOTES, confidence=0.95))
    camper.answer_goes(NOTES)
    camper.night(apart(NOTES, confidence=0.95))
    at_once = JoinedCamper(camper.scratch, camper.routes)
    at_once.night(apart(STAFF_NOT), apart(NOTES, confidence=0.95))

    def looks(who: JoinedCamper) -> Any:
        row = who.rows()[STAFF_NOT]
        metadata = {k: v for k, v in row.metadata.items() if k != "original_request_id"}
        return who.shown(), row.source_fields, json.dumps(metadata, sort_keys=True), who.links()

    assert looks(camper) == looks(at_once)
