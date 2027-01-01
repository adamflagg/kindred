"""A friend named in the form and in a staff note, with each answer read by a whole run of its own. Only the AI's reading
is made up, and PocketBase is in memory. How the requests are joined is in test_one_request.py."""

from typing import Any

import pytest

from .test_changed_answers import _no_ai  # noqa: F401 -- autouse here too
from .test_first_name_alone_waits import QUIANA, _Summer
from .test_form_and_dropdown_age import FORM
from .test_friend_in_second_session import (
    _run,
    _the_ai_reads_one_name_per_line,  # noqa: F401 -- autouse here too
)

NOTE = "bunking_notes"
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
@pytest.mark.parametrize("order", [(FORM, NOTE), (NOTE, FORM)], ids=" then ".join)
async def test_one_request_whichever_is_read_first(order: tuple[str, str]) -> None:
    camp = _camp()
    for field in order:
        camp.says("Quiana Voss", field=field)
        await _run(camp)

    assert camp.pilars() == [APPROVED]
    (row,) = camp.shown()
    assert (row["source_field"], row["source_fields"]) == (FORM, [FORM, NOTE])


@pytest.mark.asyncio
@pytest.mark.parametrize("field", [FORM, NOTE])
async def test_an_answer_that_is_edited_and_still_names_her_joins_again(field: str) -> None:
    camp = _camp()
    camp.says("Quiana Voss")
    camp.says("Quiana Voss", field=NOTE)
    await _run(camp)

    _reworded(camp, field, "Quiana Voss")
    await _run(camp)

    assert camp.pilars() == [APPROVED]
    (row,) = camp.shown()
    assert (row["source_field"], row["source_fields"]) == (FORM, [FORM, NOTE])


@pytest.mark.asyncio
@pytest.mark.parametrize("status", ["declined", "resolved"])
async def test_an_edited_note_changes_nothing_about_what_staff_did(status: str) -> None:
    camp = _camp()
    camp.says("not Quiana Voss")
    camp.says("not Quiana Voss", field=NOTE)
    await _run(camp)
    (row,) = camp.shown()
    staffs: dict[str, Any] = {"status": status, "staff_touched": True, "disposition_reason": "staff's"}
    row.update(staffs)

    _reworded(camp, NOTE, "not Quiana Voss")
    await _run(camp)

    assert camp.pilars() == [(QUIANA, status, "staff's")]
