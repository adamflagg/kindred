"""The form's text and the dropdown can each ask for older or younger kids. When the two disagree both requests wait
for staff, and when the family corrects one of them both are matched again, whichever run reads which answer. What staff
did with either one stays (owner, 2027-01-01).

The runs are the real ones over an in-memory PocketBase. Only the AI's reading of the text is made up.
"""

import contextlib
import json
from collections.abc import Iterator
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest

from bunking.sync.bunk_request_processor.core.models import (
    AgePreference,
    ParsedRequest,
    ParseRequest,
    ParseResult,
    RequestType,
)
from bunking.sync.bunk_request_processor.data.repositories import RequestRepository
from bunking.sync.bunk_request_processor.integration.openai_provider import OpenAIProvider
from bunking.sync.bunk_request_processor.services.phase1_parse_service import Phase1ParseService

from .test_changed_answers import (
    MODULE,
    OLDER,
    OTHER_SESSION,
    PILAR_BIRDSONG,
    SESSION,
    YEAR,
    YOUNGER,
    _nightly,
    _no_ai,  # noqa: F401 — autouse here too
    _Store,
    no_ai,
)

FORM, DROPDOWN, NOTE = "bunk_request_form", "socialize_with", "bunking_notes"
TEXT = {AgePreference.OLDER: "Older kids please", AgePreference.YOUNGER: "Younger kids please"}
UNCLEAR = "Kids of the right age please"
REWORDED = {age: f"{text}, as in past summers" for age, text in TEXT.items()}
READS = {UNCLEAR: None, **{texts[age]: age for texts in (TEXT, REWORDED) for age in AgePreference}}
NO_WISH = "No wishes this year"
DISAGREE = {FORM: ("older", "pending"), DROPDOWN: ("younger", "pending")}
WHY = "form_and_dropdown_disagree"


@contextlib.contextmanager
def ai_reads_the_text() -> Iterator[None]:
    async def batch_parse(_: Any, requests: list[ParseRequest], *__: Any) -> list[ParseResult]:
        return [
            ParseResult(
                parsed_requests=[
                    ParsedRequest(
                        raw_text=request.request_text,
                        request_type=RequestType.AGE_PREFERENCE,
                        target_name=None,
                        age_preference=age,
                        source_field=request.field_name,
                        confidence=0.85,
                        csv_position=1,
                        metadata={},
                    )
                    for age in ([READS[request.request_text]] if request.request_text != NO_WISH else [])
                ],
                is_valid=True,
                parse_request=request,
            )
            for request in requests
        ]

    with (
        patch.object(Phase1ParseService, "batch_parse", batch_parse),
        patch(f"{MODULE}.check_ai_model", AsyncMock(return_value=None)),
        patch.object(OpenAIProvider, "_call_with_structured_output", AsyncMock(side_effect=AssertionError("AI call"))),
    ):
        yield


@pytest.fixture(autouse=True)
def _ai_reads_the_text() -> Iterator[None]:
    with ai_reads_the_text():
        yield


async def process_requests(pb: Any, year: int, session_cm_id: int) -> None:
    """One run over a real PocketBase, for tests/integration/pocketbase/test_age_answers_through_the_night.py."""
    with no_ai(), ai_reads_the_text():
        await _nightly(pb, year=year, session_cm_ids=[session_cm_id])


def _age_rows(store: _Store) -> dict[str, tuple[str, str]]:
    return {r["source_field"]: (r["age_preference_target"], r["status"]) for r in store.shown()}


def _stored(store: _Store, field: str) -> dict[str, Any]:
    return next(r for r in store.requests().values() if r["source_field"] == field)


def _reasons(store: _Store) -> dict[str, str]:
    return {r["source_field"]: r["disposition_reason"] for r in store.shown()}


def _merged_sources(store: _Store, field: str) -> list[str]:
    """PocketBase hands a JSON column back decoded; the store keeps what it was given."""
    metadata = _stored(store, field)["metadata"]
    metadata = json.loads(metadata) if isinstance(metadata, str) else metadata
    return [source["source_field"] for source in metadata.get("merged_sources", [])]


async def _both_older() -> _Store:
    store = _Store()
    store.answer(FORM, TEXT[AgePreference.OLDER])
    store.answer(DROPDOWN, OLDER)
    await _nightly(store)
    assert _age_rows(store) == {FORM: ("older", "resolved")}
    assert _merged_sources(store, FORM) == [FORM, DROPDOWN]
    return store


@pytest.mark.asyncio
async def test_a_dropdown_changed_later_sends_both_to_staff() -> None:
    store = await _both_older()

    store.answer(DROPDOWN, YOUNGER, changed=True)
    await _nightly(store)

    assert _age_rows(store) == DISAGREE
    assert _reasons(store) == {FORM: WHY, DROPDOWN: WHY}
    assert DROPDOWN not in _merged_sources(store, FORM), "the family took that dropdown answer back"


@pytest.mark.asyncio
async def test_a_text_that_cannot_be_read_drops_the_old_dropdown_answer_too() -> None:
    store = _Store()
    store.answer(FORM, UNCLEAR)
    store.answer(DROPDOWN, OLDER)
    await _nightly(store)
    assert _merged_sources(store, FORM) == [FORM, DROPDOWN]
    was = _stored(store, FORM)["status"]

    store.answer(DROPDOWN, YOUNGER, changed=True)
    await _nightly(store)

    assert _merged_sources(store, FORM) == [FORM]
    assert _stored(store, FORM)["status"] == was


@pytest.mark.asyncio
async def test_a_form_text_added_later_sends_both_to_staff() -> None:
    store = _Store()
    store.answer(DROPDOWN, YOUNGER)
    await _nightly(store)

    store.answer(FORM, TEXT[AgePreference.OLDER])
    result = await _nightly(store)

    assert _age_rows(store) == DISAGREE
    assert _reasons(store) == {FORM: WHY, DROPDOWN: WHY}
    assert result["statistics"]["status_pending"] == 1, "the run counts the request it made as it was left"
    assert result["statistics"]["status_resolved"] == 0


@pytest.mark.asyncio
async def test_both_read_in_one_run_wait() -> None:
    store = _Store()
    store.answer(FORM, TEXT[AgePreference.OLDER])
    store.answer(DROPDOWN, YOUNGER)
    result = await _nightly(store)

    assert _age_rows(store) == DISAGREE
    assert _reasons(store) == {FORM: WHY, DROPDOWN: WHY}
    assert result["statistics"]["status_pending"] == 2
    assert result["statistics"]["status_resolved"] == 0


@pytest.mark.asyncio
@pytest.mark.parametrize("corrected", [FORM, DROPDOWN])
async def test_both_are_matched_again_once_the_family_corrects_one(corrected: str) -> None:
    store = _Store()
    store.answer(FORM, TEXT[AgePreference.OLDER])
    store.answer(DROPDOWN, YOUNGER)
    await _nightly(store)
    assert _age_rows(store) == DISAGREE

    if corrected == FORM:
        store.answer(FORM, TEXT[AgePreference.YOUNGER], changed=True)
    else:
        store.answer(DROPDOWN, OLDER, changed=True)
    await _nightly(store)

    age = "younger" if corrected == FORM else "older"
    assert _age_rows(store) == {FORM: (age, "resolved")}, "they ask for the same now, so they are one request"
    assert _stored(store, DROPDOWN)["merged_into"]
    assert set(_reasons(store).values()) == {"directional_preference"}


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("field", "new", "left"),
    [
        (FORM, NO_WISH, {DROPDOWN: ("younger", "resolved")}),
        (DROPDOWN, NO_WISH, {FORM: ("older", "resolved")}),
    ],
)
async def test_an_answer_changed_to_ask_for_nothing_lets_the_other_go(
    field: str, new: str, left: dict[str, tuple[str, str]]
) -> None:
    store = _Store()
    store.answer(FORM, TEXT[AgePreference.OLDER])
    store.answer(DROPDOWN, YOUNGER)
    await _nightly(store)

    store.answer(field, new, changed=True)
    await _nightly(store)

    assert _age_rows(store) == left
    assert _reasons(store) == dict.fromkeys(left, "directional_preference")


@pytest.mark.asyncio
async def test_a_form_read_again_by_hand_that_asks_for_nothing_now_lets_the_dropdown_go() -> None:
    store = _Store()
    store.answer(FORM, TEXT[AgePreference.OLDER])
    store.answer(DROPDOWN, YOUNGER)
    await _nightly(store)

    store.answer(FORM, NO_WISH)
    await _nightly(store, clear_existing=True)

    assert _age_rows(store) == {DROPDOWN: ("younger", "resolved")}


def test_clearing_one_session_leaves_what_waits_in_another() -> None:
    """A run over some sessions deletes only theirs (session_cm_ids), and both answers still stand in the other."""
    store: Any = _Store()
    waiting = {"status": "pending", "disposition_reason": WHY, "metadata": {}}
    for session in (SESSION, OTHER_SESSION):
        store.request(f"form {session}", FORM, age_preference_target="older", session_id=session, **waiting)
        store.request(f"dropdown {session}", DROPDOWN, age_preference_target="younger", session_id=session, **waiting)

    RequestRepository(store).clear_by_source_fields(PILAR_BIRDSONG, [FORM], YEAR, [OTHER_SESSION])

    assert {row_id: row["status"] for row_id, row in store.requests().items()} == {
        f"form {SESSION}": "pending",
        f"dropdown {SESSION}": "pending",
        f"dropdown {OTHER_SESSION}": "resolved",
    }


@pytest.mark.asyncio
async def test_a_request_set_aside_for_a_move_no_longer_waits_when_the_camper_comes_back() -> None:
    """reconcile_request_lifecycle puts a declined request back as its note says it was."""
    store = _Store()
    moved = {"session_id": OTHER_SESSION, "status": "declined", "disposition_reason": "session_mismatch"}
    note = {"status": "pending", "disposition_reason": WHY}
    store.request("form", FORM, age_preference_target="older", metadata={"before_session_move": note}, **moved)
    store.request("dropdown", DROPDOWN, age_preference_target="younger", metadata={}, **moved)

    store.answer(DROPDOWN, NO_WISH, changed=True)
    await _nightly(store)

    (form,) = store.requests().values()
    assert form["status"] == "declined"
    assert form["metadata"]["before_session_move"] == {
        "status": "resolved",
        "disposition_reason": "directional_preference",
    }


@pytest.mark.asyncio
@pytest.mark.parametrize("note", list(AgePreference))
async def test_a_staff_note_read_with_them_does_not_hide_that_they_disagree(note: AgePreference) -> None:
    """The note is kept with the form's request, as it is when all three agree."""
    store = _Store()
    store.answer(FORM, TEXT[AgePreference.OLDER])
    store.answer(DROPDOWN, YOUNGER)
    store.answer(NOTE, TEXT[note])
    await _nightly(store)

    assert _age_rows(store) == DISAGREE
    assert _merged_sources(store, FORM) == [FORM, NOTE]
    assert _merged_sources(store, DROPDOWN) == []


@pytest.mark.asyncio
@pytest.mark.parametrize("note", list(AgePreference))
async def test_a_corrected_dropdown_settles_it_with_a_staff_note_there_too(note: AgePreference) -> None:
    store = _Store()
    store.answer(FORM, TEXT[AgePreference.OLDER])
    store.answer(DROPDOWN, YOUNGER)
    store.answer(NOTE, TEXT[note])
    await _nightly(store)

    # The import has every other answer held by the old request read again (readSharersAgain in bunk_requests.go).
    for sharer in set(_merged_sources(store, DROPDOWN)) - {DROPDOWN}:
        store.stored_answer(sharer)["processed"] = ""
    store.answer(DROPDOWN, OLDER, changed=True)
    await _nightly(store)

    assert _age_rows(store) == {FORM: ("older", "resolved")}
    assert _merged_sources(store, FORM) == [FORM, NOTE, DROPDOWN]


@pytest.mark.asyncio
@pytest.mark.parametrize("form_first", [True, False])
@pytest.mark.parametrize(("dropdown", "status"), [(YOUNGER, "pending"), (OLDER, "resolved")])
async def test_a_dropdown_held_in_a_staff_notes_request_is_compared_too(
    form_first: bool, dropdown: str, status: str
) -> None:
    """Read without the form, the dropdown's request is hidden behind the note's, so the note's waits for it."""
    store = _Store()
    if form_first:
        store.answer(FORM, TEXT[AgePreference.OLDER])
        await _nightly(store)
    store.answer(DROPDOWN, dropdown)
    store.answer(NOTE, TEXT[AgePreference.YOUNGER])
    await _nightly(store)
    if not form_first:
        store.answer(FORM, TEXT[AgePreference.OLDER])
        await _nightly(store)

    assert _age_rows(store) == {FORM: ("older", status), NOTE: ("younger", status)}

    store.answer(DROPDOWN, OLDER, changed=True)
    await _nightly(store)
    assert _age_rows(store) == {
        FORM: ("older", "resolved"),
        NOTE: ("younger", "resolved"),
    }
    assert DROPDOWN not in _merged_sources(store, NOTE)


STAFF_WORK = {
    "edited": {"staff_touched": True},
    "merged into another": {"merged_into": "kept"},
    "others merged into it": {"metadata": {"merged_from": ["absorbed"]}},
    "merged and split again": {"metadata": {"merged_from": []}},
    "holds a hand-made one": {"source_fields": [FORM, "manual"]},
}


@pytest.mark.asyncio
@pytest.mark.parametrize("work", STAFF_WORK.values(), ids=STAFF_WORK.keys())
@pytest.mark.parametrize(("dropdown", "status"), [(YOUNGER, "resolved"), (OLDER, "pending")])
async def test_a_request_staff_worked_on_is_never_changed(work: dict[str, Any], dropdown: str, status: str) -> None:
    store = _Store()
    metadata = {"merged_sources": [{"source_field": FORM}, {"source_field": DROPDOWN}], **work.get("metadata", {})}
    row = {"age_preference_target": "older", "status": status, **work, "metadata": metadata}
    store.request("form", FORM, **row)
    before = dict(store.requests()["form"])

    store.answer(DROPDOWN, dropdown)
    await _nightly(store)

    assert store.requests()["form"] == before
    # The dropdown's answer is new, and a new one that disagrees waits, unless the form's is merged away.
    waits = dropdown == YOUNGER and not work.get("merged_into")
    assert _age_rows(store)[DROPDOWN][1] == ("pending" if waits else "resolved")


@pytest.mark.asyncio
@pytest.mark.parametrize("work", STAFF_WORK.values(), ids=STAFF_WORK.keys())
@pytest.mark.parametrize("staffs", [FORM, DROPDOWN])
@pytest.mark.parametrize("other", ["resolved", "pending"])
@pytest.mark.parametrize("agree", [True, False])
async def test_the_same_words_read_again_change_neither(
    work: dict[str, Any], staffs: str, other: str, agree: bool
) -> None:
    """reconcile_request_lifecycle has a moved camper's unchanged answers read again."""
    store = _Store()
    asks = {FORM: "older", DROPDOWN: "older" if agree else "younger"}
    for field, age in asks.items():
        row = {"source_fields": [field], **work} if field == staffs else {"status": other}
        store.request(field, field, **{"age_preference_target": age, "metadata": {}, **row})
    before = {row_id: dict(row) for row_id, row in store.requests().items()}

    store.answer(FORM, TEXT[AgePreference.OLDER])
    store.answer(DROPDOWN, OLDER if agree else YOUNGER)
    await _nightly(store)

    assert store.requests() == before


@pytest.mark.asyncio
async def test_a_new_form_text_never_changes_what_staff_did_with_the_dropdown() -> None:
    store = _Store()
    store.answer(FORM, TEXT[AgePreference.OLDER])
    store.answer(DROPDOWN, YOUNGER)
    await _nightly(store)
    _stored(store, DROPDOWN).update(status="resolved", staff_touched=True)

    store.answer(FORM, REWORDED[AgePreference.OLDER], changed=True)
    await _nightly(store)
    assert _age_rows(store) == {FORM: ("older", "pending"), DROPDOWN: ("younger", "resolved")}

    store.answer(FORM, TEXT[AgePreference.YOUNGER], changed=True)
    await _nightly(store)
    assert _age_rows(store) == {FORM: ("younger", "resolved")}, "with what staff decided"
    assert _stored(store, FORM)["staff_touched"]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "dropdown",
    [
        {"status": "declined", "staff_touched": True},
        {"merged_into": "a note", "staff_touched": True},
        {"age_preference_target": ""},
        {"session_id": OTHER_SESSION},
    ],
    ids=["declined", "merged away", "no older or younger", "another session"],
)
async def test_only_a_live_dropdown_request_of_the_same_session_counts(dropdown: dict[str, Any]) -> None:
    store = _Store()
    store.request("dropdown", DROPDOWN, **{"age_preference_target": "younger", **dropdown})

    store.answer(FORM, TEXT[AgePreference.OLDER])
    await _nightly(store)

    assert _age_rows(store)[FORM] == ("older", "resolved")


@pytest.mark.asyncio
async def test_a_declined_form_request_stays_declined() -> None:
    store = _Store()
    store.request("form", FORM, age_preference_target="older", status="declined", disposition_reason="session_mismatch")

    store.answer(DROPDOWN, OLDER)
    await _nightly(store)

    assert _age_rows(store)[FORM] == ("older", "declined")


@pytest.mark.asyncio
async def test_an_answer_that_could_not_be_compared_is_read_again() -> None:
    store = await _both_older()
    store.answer(DROPDOWN, YOUNGER, changed=True)

    with patch.object(RequestRepository, "settle_age_answers", side_effect=ConnectionError("busy")):
        await _nightly(store)
    assert not store.stored_answer(DROPDOWN)["processed"]

    await _nightly(store)
    assert _age_rows(store) == DISAGREE
    assert store.stored_answer(DROPDOWN)["processed"]


@pytest.mark.asyncio
async def test_a_dropdown_in_a_notes_request_that_could_not_be_compared_is_read_again() -> None:
    store = _Store()
    store.answer(FORM, TEXT[AgePreference.OLDER])
    await _nightly(store)
    store.answer(DROPDOWN, YOUNGER)
    store.answer(NOTE, TEXT[AgePreference.YOUNGER])

    with patch.object(RequestRepository, "settle_age_answers", side_effect=ConnectionError("busy")):
        await _nightly(store)
    assert not store.stored_answer(DROPDOWN)["processed"]

    await _nightly(store)
    assert _age_rows(store)[FORM] == ("older", "pending")
