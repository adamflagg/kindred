"""One friend asked for in several answers is one request, whichever night each answer is read (owner, 2027-01-01).

Every answer keeps a request of its own, and the weaker ones are hidden behind the strongest, as in a staff merge. What
staff did with a request stays. The saves are the real ones over an in-memory PocketBase; the nights on a real one are
in tests/integration/pocketbase/test_one_request_comes_apart.py.
"""

import itertools
import json
from collections import defaultdict
from dataclasses import replace
from typing import Any
from unittest.mock import Mock

import pytest

from bunking.sync.bunk_request_processor.core.models import BunkRequest, RequestStatus, RequestType
from bunking.sync.bunk_request_processor.data.repositories import RequestRepository
from bunking.sync.bunk_request_processor.data.repositories.source_link_repository import SourceLinkRepository
from bunking.sync.bunk_request_processor.orchestrator.orchestrator import RequestOrchestrator
from bunking.sync.bunk_request_processor.processing.deduplicator import Deduplicator

from .test_changed_answers import PILAR_BIRDSONG, SESSION, TARIQ_CASTELLANOS, YEAR, _Store

FORM, STAFF_NOT, NOTES, INTERNAL, DROPDOWN, BY_HAND = (
    "bunk_request_form",
    "staff_not_bunk_with",
    "bunking_notes",
    "internal_notes",
    "socialize_with",
    "manual",
)
STRONGEST_FIRST = [FORM, NOTES, INTERNAL]
WITH, NOT_WITH, AGE = RequestType.BUNK_WITH, RequestType.NOT_BUNK_WITH, RequestType.AGE_PREFERENCE
PENDING, RESOLVED, DECLINED = RequestStatus.PENDING, RequestStatus.RESOLVED, RequestStatus.DECLINED


def ask(
    field: str,
    kind: RequestType = WITH,
    *,
    friend: int | None = TARIQ_CASTELLANOS,
    status: RequestStatus = RESOLVED,
    reason: str = "exact_match",
    confidence: float = 0.9,
    **metadata: Any,
) -> BunkRequest:
    """What one answer asks for, as a run is about to save it."""
    return BunkRequest(
        requester_cm_id=PILAR_BIRDSONG,
        requested_cm_id=friend,
        requested_name="Tariq Castellanos",
        request_type=kind,
        session_cm_id=SESSION,
        is_first_requested=False,
        confidence_score=confidence,
        source_field=field,
        csv_position=1,
        year=YEAR,
        status=status,
        disposition_reason=reason,
        metadata={
            "original_request_id": f"answer {field}",
            "original_text": f"words of {field}",
            "target_name": "Tariq Castellanos",
            **metadata,
        },
    )


def age(field: str, wish: str, **extra: Any) -> BunkRequest:
    return ask(field, AGE, friend=None, reason="directional_preference", age_preference=wish, **extra)


def night(store: _Store, *requests: BunkRequest) -> Any:
    """One run's last steps: join, then save."""
    run: Any = object.__new__(RequestOrchestrator)
    run.year = YEAR
    run.request_repository = RequestRepository(store)  # type: ignore[arg-type]
    run.source_link_repository = SourceLinkRepository(store)  # type: ignore[arg-type]
    run.deduplicator = Deduplicator()
    run.self_reference_rule = Mock(validate=Mock(return_value=Mock(is_valid=True)))
    run._stats = defaultdict(int)
    run._source_request_ids = {(r.requester_cm_id, r.source_field): r.metadata["original_request_id"] for r in requests}
    run._failed_source_request_ids = set()
    kept, run.joined = run._apply_validation_pipeline(list(requests))
    run.saved = run._save_bunk_requests(kept)
    return run


def metadata(row: dict[str, Any]) -> dict[str, Any]:
    value = row["metadata"]
    decoded: dict[str, Any] = json.loads(value) if isinstance(value, str) else value
    return decoded


def live(store: _Store) -> list[dict[str, Any]]:
    return [r for r in store.requests().values() if not r["merged_into"]]


def of(store: _Store, field: str) -> dict[str, Any]:
    (row,) = (r for r in store.requests().values() if r["source_field"] == field)
    return row


def links(store: _Store) -> set[tuple[str, str, bool]]:
    """(question whose request it is, question linked to it, the request's own one)"""
    requests = store.requests()
    return {
        (requests[link["bunk_request"]]["source_field"], link["source_field"], link["is_primary"])
        for link in store.tables.get("bunk_request_sources", {}).values()
    }


def looks(store: _Store) -> dict[str, Any]:
    """Everything stored, with each row known by its question: the row ids differ from one order to the next."""
    ids = {row["id"]: row["source_field"] for row in store.requests().values()}
    rows = {}
    for row in store.requests().values():
        known = {**row, "id": "", "merged_into": ids.get(row["merged_into"], ""), "metadata": metadata(row)}
        known["source_fields"] = row["source_fields"] or [row["source_field"]]
        if "joined_into" in known["metadata"]:
            known["metadata"]["joined_into"] = ids[known["metadata"]["joined_into"]]
        rows[row["source_field"]] = known
    return {"rows": rows, "links": links(store)}


def staff_split(store: _Store) -> None:
    """As POST /api/requests/split leaves the two (test_requests_merge_split.py has the real one)."""
    for row in store.requests().values():
        row["merged_into"], row["source_fields"] = "", [row["source_field"]]
        row["metadata"] = {**metadata(row), "split_apart": True}


@pytest.mark.parametrize(
    "nights",
    [
        pytest.param(nights, id=" then ".join("+".join(answers) for answers in nights))
        for order in itertools.permutations(STRONGEST_FIRST)
        for nights in (
            [[order[0]], [order[1]], [order[2]]],
            [[order[0], order[1]], [order[2]]],
            [[order[0]], [order[1], order[2]]],
            [list(order)],
        )
    ],
)
def test_every_order_gives_the_same_one_request(nights: list[list[str]]) -> None:
    store = _Store()
    for answers in nights:
        night(store, *(ask(field) for field in answers))

    (one,) = live(store)
    assert one["source_field"] == FORM
    assert one["source_fields"] == STRONGEST_FIRST
    assert [s["source_field"] for s in metadata(one)["merged_sources"]] == STRONGEST_FIRST
    assert [of(store, field)["merged_into"] for field in (NOTES, INTERNAL)] == [one["id"], one["id"]]
    assert links(store) == {(FORM, FORM, True), (FORM, NOTES, False), (FORM, INTERNAL, False)}

    at_once = _Store()
    night(at_once, *(ask(field) for field in STRONGEST_FIRST))
    assert looks(store) == looks(at_once)


@pytest.mark.parametrize(
    ("kind", "first", "second", "leads"),
    [
        (WITH, FORM, NOTES, FORM),
        (WITH, NOTES, FORM, FORM),
        (WITH, INTERNAL, FORM, FORM),
        (NOT_WITH, FORM, INTERNAL, FORM),
        (NOT_WITH, NOTES, FORM, FORM),
        (NOT_WITH, INTERNAL, NOTES, NOTES),
    ],
)
def test_the_stronger_question_leads_also_when_it_comes_later(
    kind: RequestType, first: str, second: str, leads: str
) -> None:
    store = _Store()
    night(store, ask(first, kind))
    run = night(store, ask(second, kind))

    (one,) = live(store)
    assert one["source_field"] == leads
    assert [r.source_field for r in run.saved] == ([second] if leads == second else []), "one that is hidden isn't new"
    assert run._stats["duplicates_removed"] == (0 if leads == second else 1)


def test_two_notes_are_led_by_the_surer_one() -> None:
    store = _Store()
    night(store, ask(NOTES, confidence=0.8))
    night(store, ask(INTERNAL, confidence=0.95))

    (one,) = live(store)
    assert one["source_field"] == INTERNAL


def test_a_surer_note_makes_the_one_request_surer() -> None:
    store = _Store()
    night(store, ask(FORM, confidence=0.7))
    night(store, ask(NOTES, confidence=0.95))
    assert of(store, FORM)["confidence_score"] == 0.95
    assert of(store, NOTES)["confidence_score"] == 0.95
    assert metadata(of(store, FORM))["merged_sources"][0]["confidence_score"] == 0.7, "its own stays known"


def test_a_friend_named_twice_in_one_answer_keeps_the_surer_reading() -> None:
    store = _Store()
    night(store, ask(FORM, confidence=0.9), ask(FORM, confidence=0.7), ask(NOTES, confidence=0.8))
    night(store, ask(INTERNAL, confidence=0.85))
    (one,) = live(store)
    assert (one["confidence_score"], one["source_fields"]) == (0.9, STRONGEST_FIRST[:1] + [INTERNAL, NOTES])


@pytest.mark.parametrize("apart", [True, False], ids=["read in two runs", "read in one"])
@pytest.mark.parametrize("old_first", [True, False])
@pytest.mark.parametrize(
    ("old", "current"),
    [(age(NOTES, "younger"), age(DROPDOWN, "younger")), (ask(NOTES, confidence=0.99), ask(INTERNAL))],
    ids=["the family's dropdown", "a note of this year"],
)
def test_an_old_note_never_leads_a_current_answer(
    old: BunkRequest, current: BunkRequest, old_first: bool, apart: bool
) -> None:
    """The rules declined it for its age. Leading, it would take the answer that counts out of sight."""
    store = _Store()
    old = replace(old, status=DECLINED, disposition_reason="stale_dated_note", metadata={**old.metadata})
    current = replace(current, metadata={**current.metadata})
    answers = [old, current] if old_first else [current, old]
    for run in [[answer] for answer in answers] if apart else [answers]:
        night(store, *run)
    (one,) = live(store)
    assert (one["source_field"], one["status"]) == (current.source_field, "resolved")


def test_an_old_note_goes_behind_what_staff_did_with_the_dropdown() -> None:
    store = _Store()
    night(store, age(DROPDOWN, "younger"))
    of(store, DROPDOWN).update(_touched("pending"))
    night(store, replace(age(NOTES, "younger"), status=DECLINED, disposition_reason="stale_dated_note"))
    (one,) = live(store)
    assert (one["source_field"], one["status"]) == (DROPDOWN, "pending")


@pytest.mark.parametrize(("first", "second"), [(STAFF_NOT, FORM), (FORM, STAFF_NOT), (STAFF_NOT, NOTES)])
def test_a_hard_staff_separation_stays_apart(first: str, second: str) -> None:
    store = _Store()
    night(store, ask(first, NOT_WITH))
    night(store, ask(second, NOT_WITH))
    assert {r["source_field"] for r in live(store)} == {first, second}


@pytest.mark.parametrize(
    "other",
    [{"friend": 1003}, {"kind": NOT_WITH}],
    ids=["another friend", "the opposite wish"],
)
def test_another_wish_stays_a_request_of_its_own(other: dict[str, Any]) -> None:
    store = _Store()
    night(store, ask(FORM))
    night(store, ask(NOTES, **other))
    assert len(live(store)) == 2


def test_another_session_or_season_is_another_request() -> None:
    for where in ({"session_cm_id": SESSION + 1}, {"year": YEAR + 1}):
        store = _Store()
        night(store, ask(FORM))
        later = ask(NOTES)
        for name, value in where.items():
            setattr(later, name, value)
        night(store, later)
        assert len(live(store)) == 2, where


def test_a_second_run_with_nothing_new_changes_nothing() -> None:
    store = _Store()
    night(store, ask(FORM))
    night(store, ask(NOTES, confidence=0.95))
    before = json.dumps(looks(store)["rows"], sort_keys=True)
    updates: list[str] = []
    table = type(store.collection("bunk_requests"))
    write = table.update
    table.update = lambda self, row_id, data: updates.append(row_id) or write(self, row_id, data)  # type: ignore[method-assign, func-returns-value]
    try:
        run = night(store, ask(FORM), ask(NOTES, confidence=0.95))
    finally:
        table.update = write  # type: ignore[method-assign]
    assert json.dumps(looks(store)["rows"], sort_keys=True) == before
    assert updates == []
    assert run.saved == []
    assert run._stats["requests_skipped_existing"] == 2


def test_two_requests_stored_before_this_rule_become_one_when_an_answer_is_read_again() -> None:
    store = _Store()
    friend = {"requestee_id": TARIQ_CASTELLANOS, "request_type": "bunk_with", "confidence_score": 0.9, "metadata": {}}
    for row_id, field in (("note", NOTES), ("form", FORM)):
        store.request(row_id, field, csv_position=1, **friend)
    night(store, ask(NOTES))
    (one,) = live(store)
    assert one["id"] == "form"
    assert store.requests()["note"]["merged_into"] == "form"


# --- What staff did


def _touched(status: str) -> dict[str, Any]:
    return {"status": status, "staff_touched": True}


@pytest.mark.parametrize("kind", [WITH, NOT_WITH])
@pytest.mark.parametrize("status", ["declined", "resolved", "pending"])
@pytest.mark.parametrize("field", [FORM, NOTES, BY_HAND])
def test_a_later_note_changes_nothing_about_a_request_staff_worked_on(
    kind: RequestType, status: str, field: str
) -> None:
    if (kind, field) == (NOT_WITH, BY_HAND):
        pytest.skip("a separation made by hand is a hard one")
    store = _Store()
    night(store, ask(field, kind))
    of(store, field).update(_touched(status))

    night(store, ask(INTERNAL, kind, confidence=0.99))

    (one,) = live(store)
    assert (one["source_field"], one["status"], one["staff_touched"]) == (field, status, True)
    assert one["confidence_score"] == 0.9
    assert one["source_fields"] == [field, INTERNAL]
    assert of(store, INTERNAL)["merged_into"] == one["id"]
    assert (field, INTERNAL, False) in links(store)


def test_the_same_note_read_again_does_not_bring_back_what_staff_declined() -> None:
    """The note was joined, staff declined the request, and then somebody adds a line to the note."""
    store = _Store()
    night(store, ask(FORM, NOT_WITH), ask(NOTES, NOT_WITH))
    of(store, FORM).update(_touched("declined"))
    del store.requests()[of(store, NOTES)["id"]]

    night(store, ask(NOTES, NOT_WITH))

    (one,) = live(store)
    assert (one["source_field"], one["status"]) == (FORM, "declined")


@pytest.mark.parametrize("later", [NOTES, INTERNAL])
def test_a_note_does_not_bring_back_a_hard_separation_staff_declined(later: str) -> None:
    """A hard separation is joined with nothing softer, but staff declined this one: the note goes behind it."""
    store = _Store()
    night(store, ask(STAFF_NOT, NOT_WITH))
    of(store, STAFF_NOT).update(_touched("declined"))
    for field in (later, NOTES, INTERNAL):
        night(store, ask(field, NOT_WITH))
    (one,) = live(store)
    assert (one["source_field"], one["status"]) == (STAFF_NOT, "declined")
    assert set(one["source_fields"]) == {STAFF_NOT, NOTES, INTERNAL}


@pytest.mark.parametrize(("status", "later"), [("resolved", NOTES), ("pending", NOTES), ("declined", FORM)])
def test_any_other_hard_separation_stays_apart_after_staff_worked_on_it(status: str, later: str) -> None:
    """The family asks for it itself, or staff's own separation is in force."""
    store = _Store()
    night(store, ask(STAFF_NOT, NOT_WITH))
    of(store, STAFF_NOT).update(_touched(status))
    night(store, ask(later, NOT_WITH))
    assert {(r["source_field"], r["status"]) for r in live(store)} == {(STAFF_NOT, status), (later, "resolved")}


@pytest.mark.parametrize("status", ["resolved", "pending"])
def test_a_stronger_answer_leads_and_keeps_what_staff_decided(status: str) -> None:
    store = _Store()
    night(store, ask(NOTES))
    of(store, NOTES).update(_touched(status), disposition_reason="staff's")

    run = night(store, ask(FORM, status=PENDING, reason="needs_review"))

    (one,) = live(store)
    assert one["source_field"] == FORM
    assert of(store, NOTES)["merged_into"] == one["id"]
    if status == "resolved":
        assert (one["status"], one["disposition_reason"], one["staff_touched"]) == ("resolved", "staff's", True)
        assert [r.status for r in run.saved] == [RESOLVED]
    else:
        assert one["status"] == "pending"


def test_a_stronger_answer_about_a_friend_staff_declined_waits_for_staff() -> None:
    """Declining a staff note is not declining what the family now asks for itself, so nobody decides it unseen."""
    store = _Store()
    night(store, ask(NOTES))
    of(store, NOTES).update(_touched("declined"))

    night(store, ask(FORM))

    (one,) = live(store)
    assert (one["source_field"], one["status"], one["disposition_reason"]) == (FORM, "pending", "needs_review")
    assert of(store, NOTES)["status"] == "declined"


def test_split_stays_split() -> None:
    store = _Store()
    night(store, ask(FORM), ask(NOTES))
    staff_split(store)
    night(store, ask(NOTES))
    night(store, ask(INTERNAL))
    assert {r["source_field"] for r in live(store)} == {FORM, NOTES, INTERNAL}


@pytest.mark.parametrize("reworded", [FORM, NOTES])
def test_split_stays_split_when_one_of_the_two_answers_is_reworded(reworded: str) -> None:
    store = _Store()
    night(store, ask(FORM), ask(NOTES))
    staff_split(store)
    del store.requests()[of(store, reworded)["id"]]
    night(store, ask(reworded))
    assert {r["source_field"] for r in live(store)} == {FORM, NOTES}


def test_a_note_about_a_pair_staff_merged_goes_behind_what_they_kept() -> None:
    store = _Store()
    night(store, ask(FORM))
    kept = of(store, FORM)
    store.request("gone", NOTES, requestee_id=TARIQ_CASTELLANOS, request_type="bunk_with", merged_into=kept["id"])
    kept |= {"source_fields": [FORM, NOTES], "metadata": {**metadata(kept), "merged_from": ["gone"]}}

    night(store, ask(INTERNAL))

    (one,) = live(store)
    assert one["source_fields"] == [FORM, NOTES, INTERNAL]
    assert metadata(one)["merged_from"] == ["gone"], "staff did not merge the new one"


# --- A first name alone


def _first_name_alone(field: str) -> BunkRequest:
    waits = "first_name_grades_apart"
    return ask(field, status=PENDING, reason=waits, target_name="Tariq", first_name_not_enough=waits)


@pytest.mark.parametrize("form_first", [True, False])
def test_a_fuller_name_in_a_later_note_settles_the_form(form_first: bool) -> None:
    store = _Store()
    answers = [_first_name_alone(FORM), ask(NOTES)]
    for answer in answers if form_first else answers[::-1]:
        night(store, answer)
    (one,) = live(store)
    assert (one["source_field"], one["status"], one["disposition_reason"]) == (FORM, "resolved", "exact_match")
    assert metadata(one)["fuller_name"] == "Tariq Castellanos"
    assert "first_name_not_enough" not in metadata(one)


def test_what_the_enrollment_job_did_since_stays() -> None:
    """The friend cancelled after the two were joined, and the job declined both rows. A third answer must not approve
    the request again."""
    store = _Store()
    night(store, _first_name_alone(FORM), ask(NOTES))
    for row in store.requests().values():
        row.update(status="declined", disposition_reason="target_not_attending")
    night(store, ask(INTERNAL, status=DECLINED, reason="target_not_attending"))
    (one,) = live(store)
    assert (one["status"], one["disposition_reason"]) == ("declined", "target_not_attending")


# --- Older and younger


@pytest.mark.parametrize("order", list(itertools.permutations([FORM, NOTES, DROPDOWN])), ids=" then ".join)
def test_answers_that_ask_for_the_same_age_are_one_request(order: tuple[str, ...]) -> None:
    store = _Store()
    for field in order:
        night(store, age(field, "older"))
    (one,) = live(store)
    assert (one["source_field"], one["status"]) == (FORM, "resolved")
    assert one["source_fields"] == [FORM, NOTES, DROPDOWN]


@pytest.mark.parametrize("order", list(itertools.permutations([FORM, DROPDOWN])), ids=" then ".join)
def test_a_form_and_a_dropdown_that_disagree_both_wait(order: tuple[str, ...]) -> None:
    store = _Store()
    for field in order:
        night(store, age(field, "older" if field == FORM else "younger"))
    assert {(r["source_field"], r["status"]) for r in live(store)} == {(FORM, "pending"), (DROPDOWN, "pending")}


@pytest.mark.parametrize(("later", "apart"), [(NOTES, False), (DROPDOWN, True)])
def test_the_age_staff_declined_stays_declined(later: str, apart: bool) -> None:
    """A staff note changes nothing. A new pick by the family in the dropdown is its own request, and the declined one
    stays as it is."""
    store = _Store()
    night(store, age(FORM, "older"))
    of(store, FORM).update(_touched("declined"))
    night(store, age(later, "older"))
    expected = {(FORM, "declined"), *([(DROPDOWN, "resolved")] if apart else [])}
    assert {(r["source_field"], r["status"]) for r in live(store)} == expected


def test_a_later_note_that_disagrees_about_the_age_keeps_its_own_request() -> None:
    store = _Store()
    night(store, age(FORM, "older"))
    night(store, age(NOTES, "younger"))
    assert {(r["source_field"], r["status"]) for r in live(store)} == {(FORM, "resolved"), (NOTES, "resolved")}


def test_a_form_that_agrees_with_the_note_lets_the_dropdown_hidden_behind_it_disagree() -> None:
    store = _Store()
    night(store, age(NOTES, "older"), age(DROPDOWN, "younger"))
    night(store, age(FORM, "older"))
    assert {(r["source_field"], r["status"]) for r in live(store)} == {(FORM, "pending"), (DROPDOWN, "pending")}
    assert of(store, NOTES)["merged_into"] == of(store, FORM)["id"]


# --- When something fails


def test_a_camper_whose_requests_cannot_be_read_has_the_answers_read_again() -> None:
    store = _Store()
    night(store, ask(FORM))
    run_store: Any = Mock(wraps=store)
    table = store.collection("bunk_requests")
    broken = Mock(wraps=table)
    broken.get_full_list.side_effect = RuntimeError("busy")
    run_store.collection.side_effect = lambda name: broken if name == "bunk_requests" else store.collection(name)

    run = night(run_store, ask(NOTES))

    assert run._failed_source_request_ids == {f"answer {NOTES}"}
    assert [r["source_field"] for r in store.requests().values()] == [FORM], "a second request beside the first"


def test_a_request_that_could_not_be_hidden_is_joined_by_the_next_run() -> None:
    store = _Store()
    night(store, ask(NOTES))
    table = type(store.collection("bunk_requests"))
    write = table.update

    def refuse(*_: Any) -> Any:
        raise RuntimeError("busy")

    table.update = refuse  # type: ignore[method-assign, assignment]
    try:
        run = night(store, ask(FORM))
    finally:
        table.update = write  # type: ignore[method-assign]
    assert f"answer {FORM}" in run._failed_source_request_ids

    night(store, ask(FORM))
    (one,) = live(store)
    assert one["source_field"] == FORM


@pytest.mark.parametrize(("staff", "shown"), [("resolved", "resolved"), ("declined", "pending")])
def test_staffs_own_request_that_could_not_be_hidden_is_hidden_by_the_next_run(staff: str, shown: str) -> None:
    store = _Store()
    night(store, ask(NOTES))
    of(store, NOTES).update(_touched(staff))
    table = type(store.collection("bunk_requests"))
    write = table.update
    table.update = Mock(side_effect=RuntimeError("busy"))  # type: ignore[method-assign]
    try:
        run = night(store, ask(FORM))
    finally:
        table.update = write  # type: ignore[method-assign]
    assert f"answer {FORM}" in run._failed_source_request_ids

    night(store, ask(FORM))

    (one,) = live(store)
    assert (one["source_field"], one["status"]) == (FORM, shown)
    assert (of(store, NOTES)["merged_into"], of(store, NOTES)["status"]) == (one["id"], staff)
    assert links(store) == {(FORM, FORM, True), (FORM, NOTES, False)}
