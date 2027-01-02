"""Several answers of one speaker that became one request in the sync come apart again: when staff split it, and when one of the answers
changes or is emptied. On a real PocketBase, with the real hooks, the real split and the real saves of a run.
"""

from __future__ import annotations

import json
from typing import Any
from unittest.mock import Mock

import httpx
import pytest

from bunking.sync.bunk_request_processor.core.models import BunkRequest, Person, RequestStatus
from bunking.sync.bunk_request_processor.data.repositories import RequestRepository
from bunking.sync.bunk_request_processor.data.repositories.source_link_repository import SourceLinkRepository
from tests.integration.pocketbase.conftest import ScratchPocketBase
from tests.integration.pocketbase.test_request_saves_are_atomic import SESSION, YEAR, Camper
from tests.unit.sync.bunk_request_processor.test_one_request import (
    BY_HAND,
    DROPDOWN,
    FORM,
    INTERNAL,
    NOTES,
    STAFF_NOT,
    STAFFS,
    _doubtful,
    _first_name_alone,
    age,
    apart,
    ask,
    night,
)

pytestmark = pytest.mark.asyncio

TARIQ = Person(cm_id=1002, first_name="Tariq", last_name="Castellanos")  # the friend of `ask`


class JoinedCamper(Camper):
    """A camper whose answers the sync reads, one run after another."""

    def __init__(self, scratch: ScratchPocketBase, routes: Any) -> None:
        super().__init__(scratch, routes)
        self.answers = {
            field: self.create("original_bunk_requests", requester=self.person, year=YEAR, field=field, content="words")
            for field in (FORM, DROPDOWN, *STAFFS)
        }

    def night(self, *requests: BunkRequest) -> Any:
        for request in requests:
            request.requester_cm_id, request.session_cm_id, request.year = self.cm_id, SESSION, YEAR
        run = night(self.pb, *requests, answers=self.answers)  # type: ignore[arg-type]
        assert run._stats["requests_save_failed"] == 0
        run._enrolled_sessions = {TARIQ.cm_id: [SESSION]}
        run.temporal_name_cache = Mock(get_person={TARIQ.cm_id: TARIQ}.get)
        run._answer_only_named(run.saved)
        return run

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


async def test_a_request_saved_before_links_were_kept_gets_its_own_when_it_is_joined(camper: JoinedCamper) -> None:
    camper.night(apart(STAFF_NOT))
    (link,) = camper.pb.collection("bunk_request_sources").get_full_list(
        query_params={"filter": f'bunk_request = "{camper.rows()[STAFF_NOT].id}"'}
    )
    camper.pb.collection("bunk_request_sources").delete(link.id)

    camper.night(apart(NOTES))

    assert camper.links() == {(STAFF_NOT, STAFF_NOT, True), (STAFF_NOT, NOTES, False)}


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
    assert field.metadata == alone.rows()[STAFF_NOT].metadata, "nothing of the note is left"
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


# --- The family's and staff's


async def test_when_staffs_leading_answer_goes_the_familys_request_is_not_touched(camper: JoinedCamper) -> None:
    camper.night(*(apart(field) for field in (FORM, *STAFFS)))
    assert set(camper.shown()) == {FORM, STAFF_NOT}
    before = camper.rows()[FORM]

    camper.answer_goes(STAFF_NOT)

    assert set(camper.shown()) == {FORM, NOTES, INTERNAL}, "the two notes until one of them is read again"
    assert all(shown == (*MATCHED, 0.9) for shown in camper.shown().values())
    assert vars(camper.rows()[FORM]) == vars(before)
    camper.night(apart(NOTES))
    assert set(camper.shown()) == {FORM, NOTES}


async def test_the_dropdown_counts_again_when_the_form_changes(camper: JoinedCamper) -> None:
    camper.night(age(DROPDOWN, "older"))
    camper.night(age(FORM, "older"), age(NOTES, "older"))
    assert set(camper.shown()) == {FORM, NOTES}

    camper.answer_goes(FORM)

    assert {field: shown[0] for field, shown in camper.shown().items()} == {DROPDOWN: "resolved", NOTES: "resolved"}


# --- The leading answer goes after staff decided about it


def _statuses(camper: JoinedCamper) -> dict[str, str]:
    return {field: shown[0] for field, shown in camper.shown().items()}


async def _staff_declined_the_one_that_leads(camper: JoinedCamper) -> None:
    camper.night(apart(INTERNAL))
    declined = {"status": "declined", "staff_touched": True}
    camper.pb.collection("bunk_requests").update(camper.rows()[INTERNAL].id, declined)
    camper.night(apart(NOTES))
    assert _statuses(camper) == {INTERNAL: "declined"}


async def test_what_was_behind_a_request_staff_declined_waits_for_them(camper: JoinedCamper) -> None:
    """Approved again it would undo what they decided, and nobody would see it."""
    await _staff_declined_the_one_that_leads(camper)
    camper.answer_goes(INTERNAL)
    assert camper.shown() == {NOTES: ("pending", "needs_review", 0.9)}


async def test_the_changed_answer_that_asks_for_it_again_starts_over(camper: JoinedCamper) -> None:
    await _staff_declined_the_one_that_leads(camper)
    camper.answer_goes(INTERNAL)
    camper.night(apart(INTERNAL))
    assert _statuses(camper) == {INTERNAL: "resolved"}


async def test_a_field_that_waits_leaves_the_approved_note_in_force(camper: JoinedCamper) -> None:
    for nights in ([[NOTES], [STAFF_NOT]], [[STAFF_NOT], [NOTES]], [[STAFF_NOT, NOTES]]):
        who = JoinedCamper(camper.scratch, camper.routes)
        for answers in nights:
            who.night(*(_doubtful(field) if field == STAFF_NOT else apart(field) for field in answers))
        assert _statuses(who) == {STAFF_NOT: "pending", NOTES: "resolved"}


# --- Staff change who the leading one is about


def _staff_pick(camper: JoinedCamper, request_id: str, **changes: Any) -> None:
    """A save from the Requests page, by a signed-in member of staff."""
    password = "made-up-password"
    email = f"staff-{camper.cm_id}@example.com"
    user = camper.create("users", email=email, password=password, passwordConfirm=password, is_admin=True)
    url = camper.pb.base_url.rstrip("/")
    signed_in = httpx.post(
        f"{url}/api/collections/users/impersonate/{user}", headers={"Authorization": camper.pb.auth_store.token}
    )
    httpx.patch(
        f"{url}/api/collections/bunk_requests/records/{request_id}",
        headers={"Authorization": signed_in.raise_for_status().json()["token"]},
        json={**changes, "staff_touched": True},
    ).raise_for_status()


@pytest.mark.parametrize(("note_writes", "comes_back"), [("Tariq C. Ramirez", True), ("Tariq Castellanos", False)])
async def test_a_note_comes_back_when_staff_say_the_field_means_somebody_else(
    camper: JoinedCamper, note_writes: str, comes_back: bool
) -> None:
    """Unless it writes the same name: then what staff say about the name goes for the note too."""
    camper.night(apart(STAFF_NOT), apart(NOTES, target_name=note_writes, confidence=0.8))
    assert set(camper.shown()) == {STAFF_NOT}

    _staff_pick(camper, camper.rows()[STAFF_NOT].id, requestee_id=3100002)

    rows = camper.rows()
    assert rows[STAFF_NOT].requestee_id == 3100002
    if not comes_back:
        assert set(camper.shown()) == {STAFF_NOT}
        return
    assert camper.shown()[NOTES] == (*MATCHED, 0.8)
    assert rows[NOTES].requestee_id == 1002
    assert rows[STAFF_NOT].source_fields == [STAFF_NOT]
    assert camper.links() == {(STAFF_NOT, STAFF_NOT, True), (NOTES, NOTES, True)}


async def test_a_friend_typed_in_by_hand_is_back_when_the_form_no_longer_names_them(camper: JoinedCamper) -> None:
    """The form is emptied, or read again with other words: its request goes, and what the family told us stays."""
    typed_in = ask(BY_HAND)
    typed_in.requester_cm_id, typed_in.session_cm_id, typed_in.year = camper.cm_id, SESSION, YEAR
    RequestRepository(camper.pb).create(typed_in)
    camper.pb.collection("bunk_requests").update(str(typed_in.id), {"staff_touched": True})
    camper.night(ask(FORM))
    assert camper.shown() == {FORM: (*MATCHED, 0.9)}

    camper.answer_goes(FORM)

    assert camper.shown() == {BY_HAND: (*MATCHED, 0.9)}


# --- An answer that only names the camper waits behind a request for them (processing/only_named.py)


def _only_names(field: str) -> BunkRequest:
    return ask(field, status=RequestStatus.PENDING, reason="only_named", confidence=0.0, only_named=True)


ONLY_NAMED_WAITS = ("pending", "only_named", 0)
OF_ANOTHER_KIND_OR_SPEAKER = pytest.mark.parametrize(
    "real",
    [
        lambda: ask(FORM),
        lambda: ask(FORM, target_name="Tariq"),
        lambda: apart(STAFF_NOT),
        lambda: apart(INTERNAL),
        lambda: ask(INTERNAL, target_name="Tariq"),
    ],
    ids=["the family's", "the family's, a first name", "staff's field", "a note, apart", "a note, a first name"],
)


@OF_ANOTHER_KIND_OR_SPEAKER
@pytest.mark.parametrize(
    "staff", [{}, {"status": "resolved"}, {"status": "declined"}], ids=["", "approved", "declined"]
)
async def test_a_name_that_waits_is_back_when_the_request_for_the_camper_goes(
    camper: JoinedCamper, real: Any, staff: dict[str, str]
) -> None:
    camper.night(_only_names(NOTES))
    before = camper.rows()[NOTES]
    request = real()
    camper.night(request)
    field = request.source_field
    assert set(camper.shown()) == {field}
    assert camper.rows()[field].source_fields in (None, [], [field]), "it is no part of that request"
    if staff:
        camper.pb.collection("bunk_requests").update(camper.rows()[field].id, {**staff, "staff_touched": True})

    camper.answer_goes(field)

    assert camper.shown() == {NOTES: ONLY_NAMED_WAITS}
    after = camper.rows()[NOTES]
    assert (after.id, after.requestee_id, after.original_text) == (before.id, TARIQ.cm_id, before.original_text)
    assert not after.staff_touched
    camper.night(real())
    assert set(camper.shown()) == {field}, "and behind it again when the answer asks once more"


@OF_ANOTHER_KIND_OR_SPEAKER
async def test_a_name_that_waits_takes_nothing_with_it_when_it_goes(camper: JoinedCamper, real: Any) -> None:
    camper.night(_only_names(NOTES))
    request = real()
    camper.night(request)
    before = camper.rows()[request.source_field]

    camper.answer_goes(NOTES)

    after = camper.rows()
    assert set(after) == {request.source_field}
    same = {"updated": "", "source_fields": [request.source_field]}  # its own answer, which an empty list stands for
    assert {**vars(before), **same} == {**vars(after[request.source_field]), "updated": ""}


@pytest.mark.parametrize("child", [{}, {"requestee_id": 3100002}], ids=["", "and the child, of the same name"])
async def test_staff_who_change_the_kind_are_not_asked_about_the_name(
    camper: JoinedCamper, child: dict[str, int]
) -> None:
    camper.night(_only_names(NOTES))
    camper.night(ask(FORM))

    _staff_pick(camper, camper.rows()[FORM].id, request_type="not_bunk_with", **child)

    assert set(camper.shown()) == {FORM}


async def test_a_name_that_waits_is_back_when_staff_say_a_first_name_means_somebody_else(camper: JoinedCamper) -> None:
    camper.night(_only_names(NOTES))
    camper.night(ask(FORM, target_name="Tariq"))

    _staff_pick(camper, camper.rows()[FORM].id, requestee_id=3100002)

    assert camper.shown()[NOTES] == ONLY_NAMED_WAITS


async def _merged_and_split(camper: JoinedCamper) -> None:
    other = camper.request(DROPDOWN, "bunk_with", 3100002)
    await camper.merge(camper.rows()[STAFF_NOT].id, other, final_type="not_bunk_with")
    await camper.split(camper.rows()[STAFF_NOT].id, other)


async def _split(camper: JoinedCamper) -> None:
    await camper.split(camper.rows()[STAFF_NOT].id, camper.rows()[NOTES].id)


async def _another_kind(camper: JoinedCamper) -> None:
    _staff_pick(camper, camper.rows()[STAFF_NOT].id, request_type="bunk_with")


async def _another_kind_and_back(camper: JoinedCamper) -> None:
    await _another_kind(camper)
    camper.pb.collection("bunk_requests").update(camper.rows()[STAFF_NOT].id, {"request_type": "not_bunk_with"})


async def _a_note_goes(camper: JoinedCamper) -> None:
    camper.answer_goes(NOTES)


async def _the_leading_one_goes(camper: JoinedCamper) -> None:
    camper.answer_goes(STAFF_NOT)


@pytest.mark.parametrize(
    "change", [_merged_and_split, _split, _another_kind, _another_kind_and_back, _a_note_goes, _the_leading_one_goes]
)
async def test_the_other_requests_end_as_they_do_without_the_name(camper: JoinedCamper, change: Any) -> None:
    """Staff's field and two notes are one request, and the form's row waits behind it or is not there at all."""

    def ordinary(one: JoinedCamper, before: dict[str, Any]) -> dict[str, dict[str, Any]]:
        rows = one.rows()
        fields = {row.id: field for field, row in [*before.items(), *rows.items()]}
        own = {"id", "requester_id", "created", "updated", "merge_timestamp"}

        def same_ids(value: Any) -> Any:
            if isinstance(value, dict):
                return {key: same_ids(v) for key, v in value.items() if key not in own}
            return [same_ids(v) for v in value] if isinstance(value, list) else fields.get(value, value)

        return {field: same_ids(vars(row)) for field, row in rows.items() if field != FORM}

    without = JoinedCamper(camper.scratch, camper.routes)
    camper.night(_only_names(FORM))
    for one in (camper, without):
        one.night(_first_name_alone(STAFF_NOT))
        one.night(apart(NOTES, confidence=0.95, parse_notes="from the note"))
        one.night(apart(INTERNAL, confidence=0.92))
    assert set(camper.shown()) == set(without.shown()) == {STAFF_NOT}

    before = camper.rows(), without.rows()
    for one in (camper, without):
        await change(one)

    assert ordinary(camper, before[0]) == ordinary(without, before[1])
    assert camper.links() - {(FORM, FORM, True)} == without.links()


async def test_what_the_family_and_staff_wrote_is_read_by_question(camper: JoinedCamper) -> None:
    """For a name staff declined (_still_only_named)."""
    answers = SourceLinkRepository(camper.pb).answers_of(camper.cm_id, YEAR)
    assert answers == dict.fromkeys(camper.answers, "words")
