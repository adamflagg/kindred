"""What one speaker asks for in several answers is one request, whichever night each is read (owner, 2027-01-01).

The family speaks in the form and the dropdown, staff in their "not bunk with" field and the two notes. What the family
asks for and what staff ask for stay two requests. Every answer keeps a request of its own, and the weaker ones are hidden behind the strongest, as in a staff merge. What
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
STAFFS = [STAFF_NOT, NOTES, INTERNAL]  # the strongest first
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
            "original_text": f"words of {field}",
            "target_name": "Tariq Castellanos",
            **metadata,
        },
    )


def apart(field: str, **extra: Any) -> BunkRequest:
    """Keep the camper away from that child: the one kind all three of staff's answers can ask for."""
    return ask(field, NOT_WITH, **extra)


def age(field: str, which: str | None, **extra: Any) -> BunkRequest:
    return ask(field, AGE, friend=None, reason="directional_preference", age_preference=which, **extra)


def night(store: _Store, *requests: BunkRequest, answers: dict[str, str] | None = None) -> Any:
    """One run's last steps: join, then save.

    Args:
        answers: The id of each answer, by question
    """
    answers = answers or {r.source_field: f"answer {r.source_field}" for r in requests}
    run: Any = object.__new__(RequestOrchestrator)
    run.year = YEAR
    run.request_repository = RequestRepository(store)  # type: ignore[arg-type]
    run.source_link_repository = SourceLinkRepository(store)  # type: ignore[arg-type]
    run.deduplicator = Deduplicator()
    run.self_reference_rule = Mock(validate=Mock(return_value=Mock(is_valid=True)))
    run._stats = defaultdict(int)
    run._source_request_ids = {(r.requester_cm_id, r.source_field): answers[r.source_field] for r in requests}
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
        for order in itertools.permutations(STAFFS)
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
        night(store, *(apart(field) for field in answers))

    (one,) = live(store)
    assert one["source_field"] == STAFF_NOT
    assert one["source_fields"] == STAFFS
    assert [s["source_field"] for s in metadata(one)["merged_sources"]] == STAFFS
    assert [of(store, field)["merged_into"] for field in (NOTES, INTERNAL)] == [one["id"], one["id"]]
    assert links(store) == {(STAFF_NOT, STAFF_NOT, True), (STAFF_NOT, NOTES, False), (STAFF_NOT, INTERNAL, False)}

    at_once = _Store()
    night(at_once, *(apart(field) for field in STAFFS))
    assert looks(store) == looks(at_once)


@pytest.mark.parametrize("at_once", [True, False], ids=["read in one run", "read in four"])
@pytest.mark.parametrize("order", list(itertools.permutations([FORM, *STAFFS])), ids=" then ".join)
def test_the_family_and_staff_each_keep_a_request_of_their_own(order: tuple[str, ...], at_once: bool) -> None:
    store = _Store()
    for run in [order] if at_once else [[field] for field in order]:
        night(store, *(apart(field) for field in run))
    assert {r["source_field"]: r["source_fields"] or [r["source_field"]] for r in live(store)} == {
        FORM: [FORM],
        STAFF_NOT: STAFFS,
    }
    assert of(store, FORM)["status"] == of(store, STAFF_NOT)["status"] == "resolved"


@pytest.mark.parametrize("note", [NOTES, INTERNAL])
def test_a_friend_the_family_and_a_note_name_is_two_requests(note: str) -> None:
    for order in ([FORM, note], [note, FORM]):
        store = _Store()
        for field in order:
            night(store, ask(field))
        assert {r["source_field"] for r in live(store)} == {FORM, note}


@pytest.mark.parametrize(
    ("kind", "first", "second", "leads"),
    [
        (NOT_WITH, STAFF_NOT, NOTES, STAFF_NOT),
        (NOT_WITH, NOTES, STAFF_NOT, STAFF_NOT),
        (NOT_WITH, INTERNAL, STAFF_NOT, STAFF_NOT),
        (NOT_WITH, INTERNAL, NOTES, NOTES),
        (WITH, INTERNAL, NOTES, NOTES),
        (WITH, NOTES, INTERNAL, NOTES),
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
    night(store, apart(STAFF_NOT, confidence=0.7))
    night(store, apart(NOTES, confidence=0.95))
    assert of(store, STAFF_NOT)["confidence_score"] == 0.95
    assert of(store, NOTES)["confidence_score"] == 0.95
    assert metadata(of(store, STAFF_NOT))["merged_sources"][0]["confidence_score"] == 0.7, "its own stays known"


def test_a_friend_named_twice_in_one_answer_keeps_the_surer_reading() -> None:
    store = _Store()
    night(store, apart(STAFF_NOT, confidence=0.9), apart(STAFF_NOT, confidence=0.7), apart(NOTES, confidence=0.8))
    night(store, apart(INTERNAL, confidence=0.85))
    (one,) = live(store)
    assert (one["confidence_score"], one["source_fields"]) == (0.9, [STAFF_NOT, INTERNAL, NOTES])


@pytest.mark.parametrize("two_runs", [True, False], ids=["read in two runs", "read in one"])
@pytest.mark.parametrize("old_first", [True, False])
@pytest.mark.parametrize(
    ("old", "current"),
    [(age(NOTES, "younger"), age(INTERNAL, "younger")), (ask(NOTES, confidence=0.99), ask(INTERNAL))],
    ids=["an age", "a friend"],
)
def test_an_old_note_never_leads_a_current_answer(
    old: BunkRequest, current: BunkRequest, old_first: bool, two_runs: bool
) -> None:
    """The rules declined it for its age. Leading, it would take the answer that counts out of sight."""
    store = _Store()
    old = replace(old, status=DECLINED, disposition_reason="stale_dated_note", metadata={**old.metadata}, behind=[])
    current = replace(current, metadata={**current.metadata}, behind=[])
    answers = [old, current] if old_first else [current, old]
    for run in [[answer] for answer in answers] if two_runs else [answers]:
        night(store, *run)
    (one,) = live(store)
    assert (one["source_field"], one["status"]) == (current.source_field, "resolved")


def test_an_old_note_goes_behind_what_staff_did_with_the_other_note() -> None:
    store = _Store()
    night(store, age(INTERNAL, "younger"))
    of(store, INTERNAL).update(_touched("pending"))
    night(store, replace(age(NOTES, "younger"), status=DECLINED, disposition_reason="stale_dated_note"))
    (one,) = live(store)
    assert (one["source_field"], one["status"]) == (INTERNAL, "pending")


@pytest.mark.parametrize(
    "other",
    [{"friend": 1003}, {"kind": NOT_WITH}],
    ids=["another friend", "the opposite"],
)
def test_anything_else_stays_a_request_of_its_own(other: dict[str, Any]) -> None:
    store = _Store()
    night(store, ask(INTERNAL))
    night(store, ask(NOTES, **other))
    assert len(live(store)) == 2


def test_another_session_or_season_is_another_request() -> None:
    for where in ({"session_cm_id": SESSION + 1}, {"year": YEAR + 1}):
        store = _Store()
        night(store, ask(INTERNAL))
        later = ask(NOTES)
        for name, value in where.items():
            setattr(later, name, value)
        night(store, later)
        assert len(live(store)) == 2, where


@pytest.mark.parametrize("nobody", [-77, None], ids=["a made-up id", "no id at all"])
def test_two_notes_that_write_the_same_unknown_name_are_one(nobody: int | None) -> None:
    for two_runs in (True, False):
        store = _Store()
        answers = [ask(field, friend=nobody, status=PENDING, reason="needs_review") for field in (NOTES, INTERNAL)]
        for run in [[answer] for answer in answers] if two_runs else [answers]:
            night(store, *run)
        (one,) = live(store)
        assert one["source_fields"] == [NOTES, INTERNAL]


def test_two_notes_that_write_different_unknown_names_are_two() -> None:
    store = _Store()
    for field, name in ((NOTES, "Juno Abernathy"), (INTERNAL, "Juno Averbuch")):
        answer = ask(field, friend=None, status=PENDING, reason="needs_review", target_name=name)
        night(store, replace(answer, requested_name=name))
    assert len(live(store)) == 2


def test_a_second_run_with_nothing_new_changes_nothing() -> None:
    store = _Store()
    night(store, apart(STAFF_NOT))
    night(store, apart(NOTES, confidence=0.95))
    before = json.dumps(looks(store)["rows"], sort_keys=True)
    updates: list[str] = []
    table = type(store.collection("bunk_requests"))
    write = table.update
    table.update = lambda self, row_id, data: updates.append(row_id) or write(self, row_id, data)  # type: ignore[method-assign, func-returns-value]
    try:
        run = night(store, apart(STAFF_NOT), apart(NOTES, confidence=0.95))
    finally:
        table.update = write  # type: ignore[method-assign]
    assert json.dumps(looks(store)["rows"], sort_keys=True) == before
    assert updates == []
    assert run.saved == []
    assert run._stats["requests_skipped_existing"] == 2


def test_two_that_stand_apart_are_left_alone_by_a_run_with_nothing_new() -> None:
    store = _Store()
    answers = [_doubtful(STAFF_NOT), apart(NOTES), apart(INTERNAL)]
    night(store, *(replace(a, metadata={**a.metadata}) for a in answers))
    before = json.dumps(looks(store)["rows"], sort_keys=True)
    night(store, *answers)
    assert json.dumps(looks(store)["rows"], sort_keys=True) == before
    assert {r["source_field"] for r in live(store)} == {STAFF_NOT, NOTES}


def test_two_requests_stored_before_this_rule_become_one_when_an_answer_is_read_again() -> None:
    store = _Store()
    child = {"requestee_id": TARIQ_CASTELLANOS, "request_type": "not_bunk_with", "confidence_score": 0.9}
    for row_id, field in (("note", NOTES), ("field", STAFF_NOT)):
        store.request(row_id, field, csv_position=1, metadata={"target_name": "Tariq Castellanos"}, **child)
    night(store, apart(NOTES))
    (one,) = live(store)
    assert one["id"] == "field"
    assert store.requests()["note"]["merged_into"] == "field"


def test_a_child_named_twice_in_one_answer_keeps_the_first_pick_and_the_earliest_place() -> None:
    """The second spelling was read more surely, but the child was the first one the family named."""
    store = _Store()
    first = replace(ask(FORM, confidence=0.8), is_first_requested=True, csv_position=1)
    night(store, first, replace(ask(FORM, confidence=0.95), csv_position=3))
    (one,) = live(store)
    assert (one["is_first_requested"], one["csv_position"], one["confidence_score"]) == (True, 1, 0.95)


# --- One that waits beside one that is in force


def _doubtful(field: str, name: str = "Tariq C") -> BunkRequest:
    return apart(field, status=PENDING, reason="needs_review", confidence=0.78, target_name=name)


def _in_every_way(*answers: BunkRequest) -> list[list[list[BunkRequest]]]:
    """Read in one run, and one a night in every order."""

    def fresh(nights: list[list[BunkRequest]]) -> list[list[BunkRequest]]:
        return [[replace(a, metadata={**a.metadata}, behind=[]) for a in run] for run in nights]

    return [fresh([list(answers)]), *(fresh([[a] for a in order]) for order in itertools.permutations(answers))]


def _shown(nights: list[list[BunkRequest]]) -> dict[str, str]:
    store = _Store()
    for answers in nights:
        night(store, *answers)
    return {r["source_field"]: r["status"] for r in live(store)}


def test_an_approved_note_never_goes_behind_a_field_that_waits() -> None:
    """Out of sight it would not count until somebody decides about the field."""
    for nights in _in_every_way(_doubtful(STAFF_NOT), apart(NOTES)):
        assert _shown(nights) == {STAFF_NOT: "pending", NOTES: "resolved"}


def test_an_approved_note_never_goes_behind_a_field_kindred_declined() -> None:
    for nights in _in_every_way(apart(STAFF_NOT, status=DECLINED, reason="boy_and_girl"), apart(NOTES)):
        assert _shown(nights) == {STAFF_NOT: "declined", NOTES: "resolved"}


def test_a_doubtful_note_is_not_hidden_behind_an_approved_one_that_writes_another_name() -> None:
    for nights in _in_every_way(apart(STAFF_NOT), _doubtful(NOTES)):
        assert _shown(nights) == {STAFF_NOT: "resolved", NOTES: "pending"}


def test_a_doubtful_note_that_writes_the_same_name_goes_behind_the_approved_one() -> None:
    for nights in _in_every_way(apart(INTERNAL), _doubtful(NOTES, "Tariq Castellanos")):
        assert _shown(nights) == {INTERNAL: "resolved"}


def test_of_two_notes_the_approved_one_leads_also_when_it_is_less_sure() -> None:
    waits = apart(NOTES, status=PENDING, reason="needs_review", confidence=0.99)
    for nights in _in_every_way(waits, apart(INTERNAL, confidence=0.86)):
        assert _shown(nights) == {INTERNAL: "resolved"}


def test_a_note_that_names_the_child_twice_has_one_request() -> None:
    """The database has one place for it, whatever became of each spelling."""
    store = _Store()
    night(store, apart(STAFF_NOT), apart(NOTES), _doubtful(NOTES), _doubtful(INTERNAL))
    assert {r["source_field"]: r["status"] for r in live(store)} == {STAFF_NOT: "resolved", INTERNAL: "pending"}
    assert len(store.requests()) == 3


# --- What staff did


def _touched(status: str) -> dict[str, Any]:
    return {"status": status, "staff_touched": True}


@pytest.mark.parametrize("status", ["declined", "resolved", "pending"])
@pytest.mark.parametrize(
    ("kind", "field"),
    [(WITH, NOTES), (NOT_WITH, NOTES), (NOT_WITH, STAFF_NOT)],
)
def test_a_later_note_changes_nothing_about_a_request_staff_worked_on(
    kind: RequestType, status: str, field: str
) -> None:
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


@pytest.mark.parametrize("status", ["declined", "resolved", "pending"])
@pytest.mark.parametrize(("staffs", "later"), [(NOTES, FORM), (STAFF_NOT, FORM), (FORM, NOTES), (FORM, STAFF_NOT)])
def test_what_staff_decided_about_one_speaker_says_nothing_about_the_other(
    staffs: str, later: str, status: str
) -> None:
    store = _Store()
    night(store, apart(staffs))
    of(store, staffs).update(_touched(status))
    night(store, apart(later))
    assert {r["source_field"]: r["status"] for r in live(store)} == {staffs: status, later: "resolved"}


def test_the_same_note_read_again_does_not_bring_back_what_staff_declined() -> None:
    """The note was joined, staff declined the request, and then somebody adds a line to the note."""
    store = _Store()
    night(store, apart(STAFF_NOT), apart(NOTES))
    of(store, STAFF_NOT).update(_touched("declined"))
    del store.requests()[of(store, NOTES)["id"]]

    night(store, apart(NOTES))

    (one,) = live(store)
    assert (one["source_field"], one["status"]) == (STAFF_NOT, "declined")


@pytest.mark.parametrize("later", [NOTES, INTERNAL])
def test_a_note_does_not_bring_back_a_hard_separation_staff_declined(later: str) -> None:
    store = _Store()
    night(store, ask(STAFF_NOT, NOT_WITH))
    of(store, STAFF_NOT).update(_touched("declined"))
    for field in (later, NOTES, INTERNAL):
        night(store, ask(field, NOT_WITH))
    (one,) = live(store)
    assert (one["source_field"], one["status"]) == (STAFF_NOT, "declined")
    assert set(one["source_fields"]) == {STAFF_NOT, NOTES, INTERNAL}


@pytest.mark.parametrize("status", ["resolved", "pending"])
def test_a_stronger_answer_leads_and_keeps_what_staff_decided(status: str) -> None:
    store = _Store()
    night(store, apart(NOTES))
    of(store, NOTES).update(_touched(status), disposition_reason="staff's")

    run = night(store, apart(STAFF_NOT, status=RequestStatus(status), reason="Kindred's"))

    (one,) = live(store)
    assert one["source_field"] == STAFF_NOT
    assert of(store, NOTES)["merged_into"] == one["id"]
    if status == "resolved":
        assert (one["status"], one["disposition_reason"], one["staff_touched"]) == ("resolved", "staff's", True)
        assert [r.status for r in run.saved] == [RESOLVED]
    else:
        assert one["status"] == "pending"


def test_a_field_that_waits_does_not_hide_the_note_staff_approved() -> None:
    store = _Store()
    night(store, apart(NOTES))
    of(store, NOTES).update(_touched("resolved"))
    night(store, _doubtful(STAFF_NOT), apart(INTERNAL))
    assert {r["source_field"]: r["status"] for r in live(store)} == {STAFF_NOT: "pending", NOTES: "resolved"}
    assert of(store, INTERNAL)["merged_into"] == of(store, NOTES)["id"], "the other note goes behind staff's own"


@pytest.mark.parametrize("nights", [[[STAFF_NOT, INTERNAL]], [[STAFF_NOT], [INTERNAL]], [[INTERNAL], [STAFF_NOT]]])
def test_two_that_wait_beside_what_staff_approved_are_one_in_any_order(nights: list[list[str]]) -> None:
    store = _Store()
    night(store, apart(NOTES))
    of(store, NOTES).update(_touched("resolved"))
    for answers in nights:
        night(store, *(_doubtful(field) for field in answers))
    assert {r["source_field"]: r["status"] for r in live(store)} == {STAFF_NOT: "pending", NOTES: "resolved"}
    assert of(store, INTERNAL)["merged_into"] == of(store, STAFF_NOT)["id"]


def test_a_note_that_waits_with_another_name_is_not_hidden_behind_what_staff_decided() -> None:
    for status in ("resolved", "declined"):
        store = _Store()
        night(store, apart(STAFF_NOT))
        of(store, STAFF_NOT).update(_touched(status))
        night(store, _doubtful(NOTES))
        assert {r["source_field"]: r["status"] for r in live(store)} == {STAFF_NOT: status, NOTES: "pending"}


def test_a_stronger_answer_about_a_child_staff_declined_waits_for_staff() -> None:
    """Staff turned down the note, and have not seen that their own field asks for it now."""
    store = _Store()
    night(store, apart(NOTES))
    of(store, NOTES).update(_touched("declined"))

    night(store, apart(STAFF_NOT))

    (one,) = live(store)
    assert (one["source_field"], one["status"], one["disposition_reason"]) == (STAFF_NOT, "pending", "needs_review")
    assert of(store, NOTES)["status"] == "declined"


@pytest.mark.parametrize(
    "nights", [[[STAFF_NOT], [INTERNAL]], [[INTERNAL], [STAFF_NOT]], [[STAFF_NOT, INTERNAL]]], ids=str
)
@pytest.mark.parametrize("doubtful", [False, True])
def test_no_other_note_brings_back_what_staff_declined_past_a_field_that_waits(
    nights: list[list[str]], doubtful: bool
) -> None:
    """Staff declined the note, so their own field waits for them. The other note says the same, and approved on its
    own it would undo the decline."""
    store = _Store()
    night(store, apart(NOTES))
    of(store, NOTES).update(_touched("declined"))
    for answers in nights:
        night(store, *(_doubtful(f) if doubtful and f == STAFF_NOT else apart(f) for f in answers))
    assert {r["source_field"]: r["status"] for r in live(store)} == {STAFF_NOT: "pending"}


@pytest.mark.parametrize("leads", [STAFF_NOT, NOTES])
def test_what_staff_decide_while_a_run_is_saving_stays(leads: str) -> None:
    """The run read the note's request before staff declined it. It saves nothing about it, and the next run sees it."""
    store = _Store()
    first, second = (NOTES, STAFF_NOT) if leads == STAFF_NOT else (NOTES, INTERNAL)
    night(store, apart(first))
    table = type(store.collection("bunk_requests"))
    read = table.get_full_list

    def read_then_staff_decline(self: Any, *args: Any, **kwargs: Any) -> Any:
        rows = read(self, *args, **kwargs)
        if self.name == "bunk_requests":
            of(store, first).update(_touched("declined"))
        return rows

    table.get_full_list = read_then_staff_decline  # type: ignore[method-assign]
    try:
        run = night(store, apart(second))
    finally:
        table.get_full_list = read  # type: ignore[method-assign]
    assert {r["source_field"]: r["status"] for r in store.requests().values()} == {first: "declined"}
    assert run._failed_source_request_ids == {f"answer {second}"}

    night(store, apart(second))
    assert {r["source_field"]: r["status"] for r in live(store)} == {
        leads: "pending" if leads == STAFF_NOT else "declined"
    }


def test_split_stays_split() -> None:
    store = _Store()
    night(store, apart(STAFF_NOT), apart(NOTES))
    staff_split(store)
    night(store, apart(NOTES))
    night(store, apart(INTERNAL))
    assert {r["source_field"] for r in live(store)} == {STAFF_NOT, NOTES, INTERNAL}


@pytest.mark.parametrize("reworded", [STAFF_NOT, NOTES])
def test_split_stays_split_when_one_of_the_two_answers_is_reworded(reworded: str) -> None:
    store = _Store()
    night(store, apart(STAFF_NOT), apart(NOTES))
    staff_split(store)
    del store.requests()[of(store, reworded)["id"]]
    night(store, apart(reworded))
    assert {r["source_field"] for r in live(store)} == {STAFF_NOT, NOTES}


def test_a_note_about_a_pair_staff_merged_goes_behind_what_they_kept() -> None:
    store = _Store()
    night(store, apart(STAFF_NOT))
    kept = of(store, STAFF_NOT)
    store.request("gone", NOTES, requestee_id=TARIQ_CASTELLANOS, request_type="not_bunk_with", merged_into=kept["id"])
    kept |= {"source_fields": [STAFF_NOT, NOTES], "metadata": {**metadata(kept), "merged_from": ["gone"]}}

    night(store, apart(INTERNAL))

    (one,) = live(store)
    assert one["source_fields"] == STAFFS
    assert metadata(one)["merged_from"] == ["gone"], "staff did not merge the new one"


def test_the_day_one_requests_status_changed_is_not_the_others() -> None:
    store = _Store()
    night(store, apart(NOTES))
    of(store, NOTES)["metadata"] = {**metadata(of(store, NOTES)), "status_changed_at": "2027-05-14T18:00:00Z"}
    night(store, apart(STAFF_NOT))
    (one,) = live(store)
    assert one["source_field"] == STAFF_NOT
    assert "status_changed_at" not in metadata(one)


# --- A first name alone


def _first_name_alone(field: str) -> BunkRequest:
    waits = "first_name_grades_apart"
    return apart(field, status=PENDING, reason=waits, target_name="Tariq", first_name_not_enough=waits)


def test_a_fuller_name_in_a_note_settles_staffs_field() -> None:
    for nights in _in_every_way(_first_name_alone(STAFF_NOT), apart(NOTES)):
        store = _Store()
        for answers in nights:
            night(store, *answers)
        (one,) = live(store)
        now = (one["source_field"], one["status"], one["disposition_reason"])
        assert now == (STAFF_NOT, "resolved", "exact_match")
        assert metadata(one)["fuller_name"] == "Tariq Castellanos"
        assert "first_name_not_enough" not in metadata(one)


def test_a_fuller_name_in_a_note_does_not_settle_the_familys_form() -> None:
    for nights in _in_every_way(_first_name_alone(FORM), apart(NOTES)):
        assert _shown(nights) == {FORM: "pending", NOTES: "resolved"}


def test_a_name_settled_by_one_note_does_not_hide_the_other_that_waits() -> None:
    """The settled one is in force, so a third answer that waits with another name is not hidden behind it."""
    for nights in _in_every_way(_first_name_alone(STAFF_NOT), apart(NOTES), _doubtful(INTERNAL, "Tariq Castle")):
        assert _shown(nights) == {STAFF_NOT: "resolved", INTERNAL: "pending"}


def test_what_the_enrollment_job_did_since_stays() -> None:
    """The child cancelled after the two were joined, and the job declined both rows. A third answer must not approve
    the request again."""
    store = _Store()
    night(store, _first_name_alone(STAFF_NOT), apart(NOTES))
    for row in store.requests().values():
        row.update(status="declined", disposition_reason="target_not_attending")
    night(store, apart(INTERNAL, status=DECLINED, reason="target_not_attending"))
    (one,) = live(store)
    assert (one["status"], one["disposition_reason"]) == ("declined", "target_not_attending")


# --- Older and younger


@pytest.mark.parametrize("order", list(itertools.permutations([FORM, DROPDOWN, NOTES, INTERNAL])), ids=" then ".join)
def test_answers_of_one_speaker_that_ask_for_the_same_age_are_one_request(order: tuple[str, ...]) -> None:
    store = _Store()
    for field in order:
        night(store, age(field, "older"))
    assert {r["source_field"]: (r["status"], r["source_fields"]) for r in live(store)} == {
        FORM: ("resolved", [FORM, DROPDOWN]),
        NOTES: ("resolved", [NOTES, INTERNAL]),
    }


@pytest.mark.parametrize("order", list(itertools.permutations([FORM, DROPDOWN])), ids=" then ".join)
def test_a_form_and_a_dropdown_that_disagree_are_both_approved(order: tuple[str, ...]) -> None:
    """Reading settles no conflict (owner, 2027-01-01)."""
    for nights in ([[field] for field in order], [list(order)]):
        store = _Store()
        for answers in nights:
            night(store, *(age(field, "older" if field == FORM else "younger") for field in answers))
        assert {(r["source_field"], r["status"]) for r in live(store)} == {(FORM, "resolved"), (DROPDOWN, "resolved")}


def test_ages_end_the_same_in_every_order() -> None:
    """Older and younger from both speakers: nobody's answer goes behind one that asks for the opposite."""
    answers = [age(FORM, "older"), age(DROPDOWN, "younger"), age(NOTES, "older"), age(INTERNAL, "younger")]
    for nights in _in_every_way(*answers):
        assert _shown(nights) == dict.fromkeys([FORM, DROPDOWN, NOTES, INTERNAL], "resolved")


@pytest.mark.parametrize("unclear", [None, ""])
@pytest.mark.parametrize(("first", "second"), [(FORM, DROPDOWN), (NOTES, INTERNAL)])
def test_an_unclear_age_is_joined_with_nothing(first: str, second: str, unclear: str | None) -> None:
    waits = {"status": PENDING}
    for nights in _in_every_way(age(first, unclear, **waits), age(second, "older")):
        assert _shown(nights) == {first: "pending", second: "resolved"}
    for nights in _in_every_way(age(first, unclear, **waits), age(second, unclear, **waits)):
        assert _shown(nights) == {first: "pending", second: "pending"}


def test_one_answer_that_is_unclear_twice_has_one_request() -> None:
    store = _Store()
    run = night(store, age(FORM, None, status=PENDING), age(FORM, None, status=PENDING))
    assert len(store.requests()) == 1
    assert run._stats["requests_skipped_existing"] == 0


@pytest.mark.parametrize("age_now", ["older", "younger"])
def test_an_age_staff_corrected_counts_as_they_left_it(age_now: str) -> None:
    """Staff changed the note's request from older to younger. Another note is compared with that, not with the words."""
    store = _Store()
    night(store, age(NOTES, "older"))
    of(store, NOTES).update(_touched("resolved"), age_preference_target="younger")
    night(store, age(INTERNAL, age_now))
    assert {r["source_field"] for r in live(store)} == ({NOTES} if age_now == "younger" else {NOTES, INTERNAL})


@pytest.mark.parametrize(
    ("declined", "later", "stays_apart"), [(NOTES, INTERNAL, False), (FORM, DROPDOWN, True), (FORM, NOTES, True)]
)
def test_the_age_staff_declined_stays_declined(declined: str, later: str, stays_apart: bool) -> None:
    """Another note changes nothing. A new pick by the family in the dropdown is its own request, and the declined one
    stays as it is."""
    store = _Store()
    night(store, age(declined, "older"))
    of(store, declined).update(_touched("declined"))
    night(store, age(later, "older"))
    expected = {(declined, "declined"), *([(later, "resolved")] if stays_apart else [])}
    assert {(r["source_field"], r["status"]) for r in live(store)} == expected


@pytest.mark.parametrize("other_asks", ["older", "younger"])
@pytest.mark.parametrize(("twice", "other"), [(FORM, DROPDOWN), (NOTES, INTERNAL)])
@pytest.mark.parametrize("clear_first", [True, False])
def test_an_answer_that_is_also_clear_about_the_age_counts_as_clear(
    twice: str, other: str, other_asks: str, clear_first: bool
) -> None:
    """The database has one place for an answer's older or younger."""
    store = _Store()
    said = [age(twice, "older"), age(twice, None, status=PENDING)]
    run = night(store, *(said if clear_first else reversed(said)), age(other, other_asks))
    assert run._stats["requests_save_failed"] == 0
    assert (of(store, twice)["age_preference_target"], of(store, twice)["status"]) == ("older", "resolved")
    assert len(store.requests()) == 2
    assert {r["source_field"] for r in live(store)} == ({twice} if other_asks == "older" else {twice, other})


@pytest.mark.parametrize("first", ["older", "younger"])
@pytest.mark.parametrize(("twice", "other"), [(FORM, DROPDOWN), (NOTES, INTERNAL)])
def test_one_answer_that_asks_for_older_and_younger_is_unclear(twice: str, other: str, first: str) -> None:
    """Nobody can say which one it means, so it waits, as one request, and the other answer counts."""
    store = _Store()
    unclear = replace(age(twice, None, status=PENDING), disposition_reason="undirected_preference")
    said = [age(twice, "older"), age(twice, "younger"), unclear]
    run = night(store, *(said if first == "older" else reversed(said)), age(other, "older"))
    assert run._stats["requests_save_failed"] == 0
    assert len(store.requests()) == 2
    row = of(store, twice)
    assert (row["age_preference_target"] or "", row["status"], row["disposition_reason"]) == (
        "",
        "pending",
        "undirected_preference",
    )
    assert of(store, other)["status"] == "resolved"
    assert {r["source_field"] for r in live(store)} == {twice, other}


def test_an_old_note_that_asks_for_older_and_younger_stays_declined() -> None:
    store = _Store()
    old = {"status": DECLINED, "confidence": 0.9}
    night(store, *(replace(age(NOTES, asks, **old), disposition_reason="stale_dated_note") for asks in _AGES))
    assert (of(store, NOTES)["status"], of(store, NOTES)["disposition_reason"]) == ("declined", "stale_dated_note")


_AGES = ("older", "younger")


@pytest.mark.parametrize(
    "form",
    [
        {"status": "pending", "disposition_reason": "needs_review"},
        {"status": "pending", "staff_touched": True},
        {"status": "declined", "staff_touched": True},
        {"status": "declined", "disposition_reason": "session_mismatch"},
    ],
    ids=["waits", "left waiting by staff", "declined by staff", "declined by an enrollment job"],
)
def test_a_dropdown_never_goes_behind_a_form_request_that_is_not_approved(form: dict[str, Any]) -> None:
    """Filling in the dropdown is always an approved request (owner, 2027-01-01), also when the form asks for the same."""
    store = _Store()
    night(store, age(FORM, "older"))
    of(store, FORM).update(form)
    before = dict(of(store, FORM))

    night(store, age(DROPDOWN, "older"))

    assert of(store, FORM) == before
    assert (of(store, DROPDOWN)["status"], of(store, DROPDOWN)["merged_into"] or "") == ("resolved", "")


@pytest.mark.parametrize("nights", [[[FORM, DROPDOWN]], [[FORM], [DROPDOWN]], [[DROPDOWN], [FORM]]], ids=str)
def test_a_dropdown_never_goes_behind_a_form_that_waits_for_staffs_decline(nights: list[list[str]]) -> None:
    """Staff declined the same age typed in by hand, so the form's waits for them. It does not take the dropdown along."""
    store = _Store()
    night(store, age(BY_HAND, "older"))
    of(store, BY_HAND).update(_touched("declined"))

    for answers in nights:
        night(store, *(age(field, "older") for field in answers))

    assert {(r["source_field"], r["status"]) for r in live(store)} == {(FORM, "pending"), (DROPDOWN, "resolved")}


def test_an_age_that_waits_because_staff_declined_it_is_not_approved_when_the_other_answer_changes() -> None:
    store = _Store()
    night(store, age(DROPDOWN, "older"))
    of(store, DROPDOWN).update(_touched("declined"))
    night(store, age(FORM, "older"))
    assert (of(store, FORM)["status"], of(store, FORM)["disposition_reason"]) == ("pending", "needs_review")

    RequestRepository(store).delete_from_answer(PILAR_BIRDSONG, DROPDOWN, YEAR)  # type: ignore[arg-type]

    assert of(store, FORM)["status"] == "pending"


# --- What the Requests page lists under Contributing Sources


def test_every_source_link_has_the_notes_of_its_own_answer() -> None:
    store = _Store()
    night(store, apart(STAFF_NOT, parse_notes="from the field"), apart(NOTES, parse_notes="from the note"))
    night(store, apart(INTERNAL, parse_notes="from the other note"))
    assert {link["source_field"]: link["parse_notes"] for link in store.tables["bunk_request_sources"].values()} == {
        STAFF_NOT: "from the field",
        NOTES: "from the note",
        INTERNAL: "from the other note",
    }


@pytest.mark.parametrize(("stored", "later"), [(STAFF_NOT, NOTES), (NOTES, STAFF_NOT), (NOTES, INTERNAL)])
def test_a_request_saved_without_a_link_gets_it_when_it_is_joined(stored: str, later: str) -> None:
    """No request saved before this rule has one."""
    store = _Store()
    store.answer(stored, "words")
    child = {"requestee_id": TARIQ_CASTELLANOS, "request_type": "not_bunk_with", "confidence_score": 0.9}
    store.request("before", stored, csv_position=1, metadata={"target_name": "Tariq Castellanos"}, **child)
    night(store, apart(later))
    leads = STAFF_NOT if STAFF_NOT in (stored, later) else NOTES
    assert links(store) == {(leads, stored, stored == leads), (leads, later, later == leads)}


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
    night(store, apart(NOTES))
    table = type(store.collection("bunk_requests"))
    write = table.update

    def refuse(*_: Any) -> Any:
        raise RuntimeError("busy")

    table.update = refuse  # type: ignore[method-assign, assignment]
    try:
        run = night(store, apart(STAFF_NOT))
    finally:
        table.update = write  # type: ignore[method-assign]
    assert f"answer {STAFF_NOT}" in run._failed_source_request_ids

    night(store, apart(STAFF_NOT))
    (one,) = live(store)
    assert one["source_field"] == STAFF_NOT


@pytest.mark.parametrize(("staff", "shown"), [("resolved", "resolved"), ("declined", "pending")])
def test_staffs_own_request_that_could_not_be_hidden_is_hidden_by_the_next_run(staff: str, shown: str) -> None:
    store = _Store()
    night(store, apart(NOTES))
    of(store, NOTES).update(_touched(staff))
    table = type(store.collection("bunk_requests"))
    write = table.update
    table.update = Mock(side_effect=RuntimeError("busy"))  # type: ignore[method-assign]
    try:
        run = night(store, apart(STAFF_NOT))
    finally:
        table.update = write  # type: ignore[method-assign]
    assert f"answer {STAFF_NOT}" in run._failed_source_request_ids

    night(store, apart(STAFF_NOT))

    (one,) = live(store)
    assert (one["source_field"], one["status"]) == (STAFF_NOT, shown)
    assert (of(store, NOTES)["merged_into"], of(store, NOTES)["status"]) == (one["id"], staff)
    assert links(store) == {(STAFF_NOT, STAFF_NOT, True), (STAFF_NOT, NOTES, False)}
