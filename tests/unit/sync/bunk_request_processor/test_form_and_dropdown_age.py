"""The form's text and the dropdown can each ask for older or younger kids. When the two disagree the form's request
waits for staff, and when the family corrects one of them it is matched again, whichever run reads which answer.

The runs are the real ones over an in-memory PocketBase. Only the AI's reading of the text is made up.
"""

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
    YOUNGER,
    _nightly,
    _no_ai,  # noqa: F401 — autouse here too
    _Store,
)

FORM, DROPDOWN, NOTE = "bunk_request_form", "socialize_with", "bunking_notes"
TEXT = {AgePreference.OLDER: "Older kids please", AgePreference.YOUNGER: "Younger kids please"}
UNCLEAR = "Kids of the right age please"
READS = {UNCLEAR: None, **{text: age for age, text in TEXT.items()}}
DISAGREE = {FORM: ("older", "pending"), DROPDOWN: ("younger", "resolved")}


@pytest.fixture(autouse=True)
def _ai_reads_the_text() -> Iterator[None]:
    async def batch_parse(_: Any, requests: list[ParseRequest], *__: Any) -> list[ParseResult]:
        return [
            ParseResult(
                parsed_requests=[
                    ParsedRequest(
                        raw_text=request.request_text,
                        request_type=RequestType.AGE_PREFERENCE,
                        target_name=None,
                        age_preference=READS[request.request_text],
                        source_field=request.field_name,
                        confidence=0.85,
                        csv_position=1,
                        metadata={},
                    )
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


def _age_rows(store: _Store) -> dict[str, tuple[str, str]]:
    return {r["source_field"]: (r["age_preference_target"], r["status"]) for r in store.requests().values()}


def _stored(store: _Store, field: str) -> dict[str, Any]:
    return next(r for r in store.requests().values() if r["source_field"] == field)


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
async def test_a_dropdown_changed_later_sends_the_forms_request_to_staff() -> None:
    store = await _both_older()

    store.answer(DROPDOWN, YOUNGER, changed=True)
    await _nightly(store)

    assert _age_rows(store) == DISAGREE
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
async def test_a_form_text_added_later_waits_when_the_dropdown_disagrees() -> None:
    store = _Store()
    store.answer(DROPDOWN, YOUNGER)
    await _nightly(store)

    store.answer(FORM, TEXT[AgePreference.OLDER])
    result = await _nightly(store)

    assert _age_rows(store) == DISAGREE
    assert result["statistics"]["status_pending"] == 1, "the run counts the request as it was left"
    assert result["statistics"]["status_resolved"] == 0


@pytest.mark.asyncio
@pytest.mark.parametrize("corrected", [FORM, DROPDOWN])
async def test_the_forms_request_is_matched_again_once_the_family_corrects_one(corrected: str) -> None:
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
    assert _age_rows(store) == {FORM: (age, "resolved"), DROPDOWN: (age, "resolved")}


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

    assert _age_rows(store) == {FORM: ("older", "resolved"), DROPDOWN: ("older", "resolved")}


@pytest.mark.asyncio
@pytest.mark.parametrize("form_first", [True, False])
@pytest.mark.parametrize(("dropdown", "status"), [(YOUNGER, "pending"), (OLDER, "resolved")])
async def test_a_dropdown_held_in_a_staff_notes_request_is_compared_too(
    form_first: bool, dropdown: str, status: str
) -> None:
    """Read without the form, the dropdown's answer is merged into the note's request and has none of its own."""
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

    assert _age_rows(store) == {FORM: ("older", status), NOTE: ("younger", "resolved")}


STAFF_WORK = {
    "edited": {"staff_touched": True},
    "merged into another": {"merged_into": "kept"},
    "others merged into it": {"metadata": {"merged_from": ["absorbed"]}},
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

    assert DROPDOWN in _age_rows(store)
    assert store.requests()["form"] == before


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

    with patch.object(RequestRepository, "settle_form_age", side_effect=ConnectionError("busy")):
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

    with patch.object(RequestRepository, "settle_form_age", side_effect=ConnectionError("busy")):
        await _nightly(store)
    assert not store.stored_answer(DROPDOWN)["processed"]

    await _nightly(store)
    assert _age_rows(store)[FORM] == ("older", "pending")
