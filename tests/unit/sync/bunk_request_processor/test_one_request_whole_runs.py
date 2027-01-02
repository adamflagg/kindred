"""One speaker, one request, with each answer read by a whole run of its own: staff's own field and a staff note about
the same child are one, and the family's form keeps its own. Only the AI's reading is made up, and PocketBase is in
memory. How the requests are joined is in test_one_request.py."""

from typing import Any
from unittest.mock import patch

import pytest

from bunking.sync.bunk_request_processor.debug.trace_collector import TraceCollector
from bunking.sync.bunk_request_processor.debug.trace_models import DispositionTrace

from .test_changed_answers import _nightly, _no_ai  # noqa: F401 -- autouse here too
from .test_first_name_alone_waits import QUIANA, _Summer
from .test_form_and_dropdown_age import FORM
from .test_friend_in_second_session import (
    FIRST,
    _run,
    _the_ai_reads_one_name_per_line,  # noqa: F401 -- autouse here too
)

NOTE, OTHER_NOTE = "bunking_notes", "internal_notes"
APPROVED = (QUIANA, "resolved", "exact_match")


def _camp() -> _Summer:
    camp = _Summer()
    camp.child(QUIANA, "Quiana Voss")
    return camp


def _reworded(camp: _Summer, field: str, text: str) -> None:
    """The import saw new words for an answer that was read already."""
    camp.says(text, field=field)
    camp.tables["original_bunk_requests"][f"{field} {camp.pilar.id}"]["content_changed"] = True


@pytest.mark.asyncio
@pytest.mark.parametrize("order", [(NOTE, OTHER_NOTE), (OTHER_NOTE, NOTE)], ids=" then ".join)
async def test_two_notes_are_one_request_whichever_is_read_first(order: tuple[str, str]) -> None:
    camp = _camp()
    for field in order:
        camp.says("Quiana Voss", field=field)
        await _run(camp)

    assert camp.pilars() == [APPROVED]
    (row,) = camp.shown()
    assert (row["source_field"], row["source_fields"]) == (NOTE, [NOTE, OTHER_NOTE])


@pytest.mark.asyncio
@pytest.mark.parametrize("order", [(FORM, NOTE), (NOTE, FORM)], ids=" then ".join)
async def test_the_familys_form_and_a_note_are_two_requests(order: tuple[str, str]) -> None:
    camp = _camp()
    for field in order:
        camp.says("Quiana Voss", field=field)
        await _run(camp)

    assert camp.pilars() == [APPROVED, APPROVED]
    assert {row["source_field"] for row in camp.shown()} == {FORM, NOTE}


@pytest.mark.asyncio
@pytest.mark.parametrize("field", [NOTE, OTHER_NOTE])
async def test_an_answer_that_is_edited_and_still_names_her_joins_again(field: str) -> None:
    camp = _camp()
    camp.says("Quiana Voss", field=NOTE)
    camp.says("Quiana Voss", field=OTHER_NOTE)
    await _run(camp)

    _reworded(camp, field, "Quiana Voss")
    await _run(camp)

    assert camp.pilars() == [APPROVED]
    (row,) = camp.shown()
    assert (row["source_field"], row["source_fields"]) == (NOTE, [NOTE, OTHER_NOTE])


@pytest.mark.asyncio
@pytest.mark.parametrize("status", ["declined", "resolved"])
async def test_an_edited_note_changes_nothing_about_what_staff_did(status: str) -> None:
    camp = _camp()
    camp.says("not Quiana Voss", field=NOTE)
    camp.says("not Quiana Voss", field=OTHER_NOTE)
    await _run(camp)
    (row,) = camp.shown()
    staffs: dict[str, Any] = {"status": status, "staff_touched": True, "disposition_reason": "staff's"}
    row.update(staffs)

    _reworded(camp, OTHER_NOTE, "not Quiana Voss")
    await _run(camp)

    assert camp.pilars() == [(QUIANA, status, "staff's")]


@pytest.mark.asyncio
async def test_the_trace_of_each_answer_names_its_own_request() -> None:
    """The family's request stands beside staff's: that a note went behind the other says nothing about the form."""
    camp = _camp()
    fields = (FORM, NOTE, OTHER_NOTE)
    for field in fields:
        camp.says("Quiana Voss", field=field)
    traces: dict[str, DispositionTrace] = {}

    def keep(_: TraceCollector, key: str, disposition: DispositionTrace) -> None:
        traces[key] = disposition

    with patch.object(TraceCollector, "record_disposition", keep):
        await _nightly(camp, session_cm_ids=[FIRST], collect_traces=True)

    ids = {row["source_field"]: row["id"] for row in camp.requests().values()}
    seen = {
        field: (trace.final_bunk_requests[0].status, trace.final_bunk_requests[0].bunk_request_id)
        for field in fields
        for key, trace in traces.items()
        if key == f"{field} {camp.pilar.id}"
    }
    assert seen == {
        FORM: ("RESOLVED", ids[FORM]),
        NOTE: ("RESOLVED", ids[NOTE]),
        OTHER_NOTE: ("DEDUPED", ids[NOTE]),
    }


@pytest.mark.asyncio
@pytest.mark.parametrize("nights", [1, 2])
async def test_a_real_run_links_every_answer_to_the_request_staff_see(nights: int) -> None:
    """Contributing Sources on the Requests page shows the words behind these links."""
    camp = _camp()
    for field in (NOTE, OTHER_NOTE):
        camp.says("Quiana Voss", field=field)
        if nights == 2:
            await _run(camp)
    await _run(camp)

    (row,) = camp.shown()
    links = camp.tables["bunk_request_sources"].values()
    assert {(link["bunk_request"], link["original_request"], link["is_primary"]) for link in links} == {
        (row["id"], f"{NOTE} {camp.pilar.id}", True),
        (row["id"], f"{OTHER_NOTE} {camp.pilar.id}", False),
    }
