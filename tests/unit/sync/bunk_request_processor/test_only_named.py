# ruff: noqa: F811 (the fixtures are another module's)
"""A camper whose full name stands in an answer, but for whom no request was made, waits for staff in Pending.

For the request form and staff's two notes (owner, 2027-01-01; their "not bunk with" box: test_staffs_field_never_lost).
The runs are the real ones over an in-memory PocketBase; only the AI's replies are made up.
"""

import json
from typing import Any

import pytest

from bunking.sync.bunk_request_processor.core.models import ParsedRequest, ParseRequest, Person, RequestType
from bunking.sync.bunk_request_processor.data.repositories import RequestRepository
from bunking.sync.bunk_request_processor.integration.ai_types import ParsedResponse
from bunking.sync.bunk_request_processor.processing.only_named import (
    campers_left_out,
    request_for_staff,
    who_is_named,
)

from .test_changed_answers import PILAR_BIRDSONG, _no_ai  # noqa: F401 — autouse here too
from .test_first_name_alone_waits import QUIANA, _Summer
from .test_friend_in_second_session import FIRST, FORM, SECOND, THIRD
from .test_one_request import BY_HAND, ask
from .test_staffs_field_never_lost import _AI, APART, NOTES, TARIQ, WITH, _read_again, _run, ai, camp  # noqa: F401

OTHER_NOTES = "internal_notes"
REASON = "only_named"
TEXT = "Quiana Voss, and her own grade. Tariq Castellanos"


def _pilars(camp: _Summer) -> list[tuple[str, str, int, str, str]]:
    """(answer, kind, child or 0, status, reason) of each request of Pilar's."""
    return sorted(
        (r["source_field"], r["request_type"], max(r["requestee_id"] or 0, 0), r["status"], r["disposition_reason"])
        for r in camp.requests().values()
        if r["requester_id"] == PILAR_BIRDSONG
    )


def _waits(child: int = TARIQ, field: str = FORM) -> tuple[str, str, int, str, str]:
    return (field, "bunk_with", child, "pending", REASON)


def _read(child: int = QUIANA, field: str = FORM) -> tuple[str, str, int, str, str]:
    return (field, "bunk_with", child, "resolved", "exact_match")


class TestTheNameGoesToPending:
    @pytest.mark.asyncio
    @pytest.mark.parametrize("field", [FORM, NOTES, OTHER_NOTES])
    async def test_beside_the_one_the_ai_read(self, camp: _Summer, ai: _AI, field: str) -> None:
        camp.says(TEXT, field=field)
        ai.gives(TEXT, [("Quiana Voss", WITH)])

        await _run(camp)

        assert _pilars(camp) == sorted([_read(field=field), _waits(field=field)])
        row = next(r for r in camp.requests().values() if r["requestee_id"] == TARIQ)
        assert row["requested_person_name"] == "Tariq Castellanos"
        assert row["original_text"] == TEXT
        assert row["source_fragment"] == "Tariq Castellanos"
        assert row["confidence_score"] == 0

    @pytest.mark.asyncio
    async def test_also_when_the_ai_read_nothing(self, camp: _Summer, ai: _AI) -> None:
        camp.says("She loves tariq castellanos!")
        ai.gives("She loves tariq castellanos!", [])

        result = await _run(camp)

        assert _pilars(camp) == [_waits()]
        (row,) = camp.requests().values()
        assert row["source_fragment"] == "tariq castellanos"
        assert "warnings" not in result  # the answer has a request now

    @pytest.mark.asyncio
    async def test_named_in_two_answers_it_is_one_row_the_familys(self, camp: _Summer, ai: _AI) -> None:
        for field in (NOTES, FORM):
            camp.says(f"Tariq Castellanos {field}", field=field)
            ai.gives(f"Tariq Castellanos {field}", [])

        await _run(camp)

        assert _pilars(camp) == [_waits()]

    @pytest.mark.asyncio
    async def test_a_sister_or_brother_too(self, camp: _Summer, ai: _AI) -> None:
        camp.child(1010, "Walter Birdsong", gender="M", household_id=7)
        camp.pilar.household_id = 7
        camp.says("Her brother is Walter Birdsong")
        ai.gives("Her brother is Walter Birdsong", [])

        await _run(camp)

        assert _pilars(camp) == [_waits(1010)]

    @pytest.mark.asyncio
    async def test_it_is_not_matched_when_two_campers_have_the_name(self, camp: _Summer, ai: _AI) -> None:
        camp.child(1011, "Tariq Castellanos")
        camp.says("Tariq Castellanos")
        ai.gives("Tariq Castellanos", [])

        await _run(camp)

        assert _pilars(camp) == [_waits(0)]

    @pytest.mark.asyncio
    async def test_of_two_with_the_name_the_one_in_her_session_is_meant(self, camp: _Summer, ai: _AI) -> None:
        camp.child(1011, "Tariq Castellanos", SECOND)
        camp.says("Tariq Castellanos")
        ai.gives("Tariq Castellanos", [])

        await _run(camp)

        assert _pilars(camp) == [_waits()]

    @pytest.mark.asyncio
    async def test_a_preferred_name_kept_in_quotes(self, camp: _Summer, ai: _AI) -> None:
        camp.child(1013, "Vikram Ravenscroft", preferred_name='"Vik"')
        camp.says("Vik, Ravenscroft or Vik Ravenscroft")
        ai.gives("Vik, Ravenscroft or Vik Ravenscroft", [])

        await _run(camp)

        assert _pilars(camp) == [_waits(1013)]

    @pytest.mark.asyncio
    async def test_a_friend_in_another_session_is_declined_as_any_other(self, camp: _Summer, ai: _AI) -> None:
        camp.child(1012, "Renata Fairweather", SECOND)
        camp.says("Renata Fairweather")
        ai.gives("Renata Fairweather", [])

        await _run(camp)

        assert _pilars(camp) == [(FORM, "bunk_with", 1012, "declined", "session_mismatch")]


class TestNoRow:
    @pytest.mark.asyncio
    @pytest.mark.parametrize("text", ["Tariq", "Castellanos", "Renata Lomax", "Pilar Birdsong", "Tariq, Castellanos"])
    async def test_for_less_than_a_full_name_or_nobody_enrolled(self, camp: _Summer, ai: _AI, text: str) -> None:
        camp.says(text)
        ai.gives(text, [])

        await _run(camp)

        assert _pilars(camp) == []

    @pytest.mark.asyncio
    async def test_when_the_ai_gave_the_name_in_part(self, camp: _Summer, ai: _AI) -> None:
        camp.says("Tariq Castellanos")
        ai.gives("Tariq Castellanos", ["Tariq"])

        await _run(camp)

        assert [child for _, _, child, *_ in _pilars(camp)] == [TARIQ]
        assert REASON not in {reason for *_, reason in _pilars(camp)}

    @pytest.mark.asyncio
    @pytest.mark.parametrize("kind", [WITH, APART])
    async def test_when_another_answer_asks_about_the_child(self, camp: _Summer, ai: _AI, kind: RequestType) -> None:
        camp.says("Her friend Tariq Castellanos")
        ai.gives("Her friend Tariq Castellanos", [])
        camp.says("Tariq Castellanos", field=NOTES)
        ai.gives("Tariq Castellanos", [("Tariq Castellanos", kind)])

        await _run(camp)

        assert [(field, kind_) for field, kind_, *_ in _pilars(camp)] == [(NOTES, kind.value)]

    @pytest.mark.asyncio
    @pytest.mark.parametrize("status", ["pending", "resolved", "declined"])
    async def test_when_an_earlier_run_saved_a_request_for_the_child(self, camp: _Summer, ai: _AI, status: str) -> None:
        camp.says("Tariq Castellanos", field=NOTES)
        ai.gives("Tariq Castellanos", [("Tariq Castellanos", WITH)])
        await _run(camp)
        (row,) = camp.requests().values()
        row["status"] = status

        camp.says("Her friend Tariq Castellanos")
        ai.gives("Her friend Tariq Castellanos", [])
        await _run(camp)

        assert [(field, state) for field, _, _, state, _ in _pilars(camp)] == [(NOTES, status)]

    @pytest.mark.asyncio
    @pytest.mark.parametrize("kind", [WITH, APART])
    @pytest.mark.parametrize("status", ["pending", "resolved", "declined"])
    async def test_when_staff_typed_in_a_request_for_the_child(
        self, camp: _Summer, ai: _AI, kind: RequestType, status: str
    ) -> None:
        """Typed in by hand, it has no answer behind it, only the camper picked from the list."""
        typed_in = ask(BY_HAND, kind, friend=TARIQ)
        typed_in.session_cm_id = FIRST
        assert RequestRepository(camp).create(typed_in)  # type: ignore[arg-type]
        (row,) = camp.requests().values()
        row.update(requested_person_name="", metadata="{}", status=status, staff_touched=True)

        camp.says("Her friend Tariq Castellanos")
        ai.gives("Her friend Tariq Castellanos", [])
        await _run(camp)

        assert [(field, child, state) for field, _, child, state, _ in _pilars(camp)] == [(BY_HAND, TARIQ, status)]

    @pytest.mark.asyncio
    async def test_when_staff_gave_the_named_request_to_another_child(self, camp: _Summer, ai: _AI) -> None:
        camp.says("Tariq Castellanos", field=NOTES)
        ai.gives("Tariq Castellanos", [("Tariq Castellanos", WITH)])
        await _run(camp)
        (row,) = camp.requests().values()
        row.update(requestee_id=QUIANA, requested_person_name="Quiana Voss", staff_touched=True)

        camp.says("Her friend Tariq Castellanos")
        ai.gives("Her friend Tariq Castellanos", [])
        await _run(camp)

        assert [child for _, _, child, *_ in _pilars(camp)] == [QUIANA]

    @pytest.mark.asyncio
    async def test_when_a_note_takes_it_back(self, camp: _Summer, ai: _AI, monkeypatch: pytest.MonkeyPatch) -> None:
        """The AI read it, so it was not left out."""
        text = "6/4 with Tariq Castellanos | 6/5 no longer"
        camp.says(text, field=NOTES)

        def parse(said: str, field: str) -> ParsedResponse:
            asked = ParsedRequest(said, WITH, "Tariq Castellanos", None, field, 0.95, 1, {}, is_superseded=True)
            return ParsedResponse(requests=[asked], confidence=0.95)

        monkeypatch.setattr(ai, "parse", parse)

        await _run(camp)

        assert _pilars(camp) == []

    @pytest.mark.asyncio
    async def test_from_an_old_line_of_a_note(self, camp: _Summer, ai: _AI) -> None:
        text = "2022 - great week with Tariq Castellanos\n2026 - loves Quiana Voss"
        camp.says(text, field=OTHER_NOTES)
        ai.gives(text, [])

        await _run(camp)

        assert _pilars(camp) == [_waits(QUIANA, OTHER_NOTES)]

    @pytest.mark.asyncio
    async def test_from_an_old_signed_line_of_a_note(self, camp: _Summer, ai: _AI) -> None:
        """Its date goes before the AI reads the note, and a newer line does not make it new."""
        camp.says(
            "great week with Tariq Castellanos MORGAN CHEN (Jul  4 2022  1:58PM)\n"
            "loves Quiana Voss MORGAN CHEN (May  2 2026  1:58PM)",
            field=NOTES,
        )
        ai.gives("great week with Tariq Castellanos | loves Quiana Voss", [])

        await _run(camp)

        assert _pilars(camp) == [_waits(QUIANA, NOTES)]

    @pytest.mark.asyncio
    async def test_from_an_answer_the_ai_could_not_read(self, camp: _Summer, ai: _AI) -> None:
        camp.says("Tariq Castellanos")
        ai.gives("Tariq Castellanos", "refused")
        camp.says("Quiana Voss", field=NOTES)
        ai.gives("Quiana Voss", [("Quiana Voss", WITH)])

        await _run(camp)

        assert _pilars(camp) == [_read(field=NOTES)]

    @pytest.mark.asyncio
    async def test_in_a_dry_run(self, camp: _Summer, ai: _AI) -> None:
        camp.says("Tariq Castellanos")
        ai.gives("Tariq Castellanos", [])

        await _run(camp, dry_run=True)

        assert _pilars(camp) == []


class TestItChangesNothingElse:
    @pytest.mark.asyncio
    async def test_it_is_no_sign_that_the_two_asked_for_each_other(self, camp: _Summer, ai: _AI) -> None:
        """Tariq asks for Pilar. That she only names him does not make it mutual."""
        tariq = next(p for p in camp.tables["persons"].values() if p["cm_id"] == TARIQ)
        camp.says("Tariq Castellanos")
        ai.gives("Tariq Castellanos", [])
        camp.says("Pilar Birdsong", who=type("P", (), tariq)())

        await _run(camp)

        (his,) = (r for r in camp.requests().values() if r["requester_id"] == TARIQ)
        assert his["disposition_reason"] == "exact_match"
        assert not json.loads(his["metadata"])["is_reciprocal"]

    @pytest.mark.asyncio
    async def test_the_first_friend_stays_the_first(self, camp: _Summer, ai: _AI) -> None:
        text = "Tariq Castellanos, Quiana Voss is most important"
        camp.says(text)
        ai.gives(text, ["Quiana Voss"])

        await _run(camp)

        rows = camp.requests().values()
        first = {r["requestee_id"]: (bool(r["is_first_requested"]), bool(r["priority_keyword_detected"])) for r in rows}
        assert first == {QUIANA: (True, True), TARIQ: (False, False)}

    @pytest.mark.asyncio
    @pytest.mark.parametrize("text", ["Tariq Castellanos", "Pilar Birdsong would like Tariq Castellanos"])
    async def test_the_only_friend_named_is_the_first(self, camp: _Summer, ai: _AI, text: str) -> None:
        camp.says(text)
        ai.gives(text, [])

        await _run(camp)

        (row,) = camp.requests().values()
        assert row["is_first_requested"]


class TestReadAgain:
    @pytest.mark.asyncio
    @pytest.mark.parametrize("status", ["pending", "declined", "resolved"])
    async def test_the_same_words_make_no_second_row(self, camp: _Summer, ai: _AI, status: str) -> None:
        camp.says("Tariq Castellanos")
        ai.gives("Tariq Castellanos", [])
        await _run(camp)
        (row,) = camp.requests().values()
        row["status"] = status

        _read_again(camp)
        await _run(camp)

        assert _pilars(camp) == [(FORM, "bunk_with", TARIQ, status, REASON)]

    @pytest.mark.asyncio
    async def test_one_staff_declined_stays_declined_when_the_family_rewords_the_answer(
        self, camp: _Summer, ai: _AI
    ) -> None:
        await self._declined_then(camp, ai, "Her friend is Tariq Castellanos", [])

        assert _pilars(camp) == [(FORM, "bunk_with", TARIQ, "declined", REASON)]

    @pytest.mark.asyncio
    async def test_one_declined_for_another_session_gets_the_new_words(self, camp: _Summer, ai: _AI) -> None:
        """The sweep declined it, not staff, so it is made again like any other."""
        camp.child(1012, "Renata Fairweather", SECOND)
        camp.says("Renata Fairweather")
        ai.gives("Renata Fairweather", [])
        await _run(camp)

        text = "Her cousin is Renata Fairweather"
        camp.stored_answer(f"{FORM} p1").update(content=text, content_hash=text, processed="", content_changed=True)
        ai.gives(text, [])
        await _run(camp)

        assert _pilars(camp) == [(FORM, "bunk_with", 1012, "declined", "session_mismatch")]
        (row,) = camp.requests().values()
        assert row["original_text"] == text

    @pytest.mark.asyncio
    async def test_but_when_the_ai_reads_a_request_in_the_new_words_that_counts(self, camp: _Summer, ai: _AI) -> None:
        await self._declined_then(camp, ai, "Please with Tariq Castellanos", ["Tariq Castellanos"])

        assert _pilars(camp) == [_read(TARIQ)]

    @pytest.mark.asyncio
    async def test_it_also_stays_when_the_name_is_now_in_a_note(self, camp: _Summer, ai: _AI) -> None:
        camp.says("She sat with Tariq Castellanos", field=NOTES)
        camp.stored_answer(f"{NOTES} p1")["processed"] = "2026-03-02"
        ai.gives("She sat with Tariq Castellanos", [])

        await self._declined_then(camp, ai, "Nobody", [], read_again=True)

        assert _pilars(camp) == [(FORM, "bunk_with", TARIQ, "declined", REASON)]

    @pytest.mark.asyncio
    @pytest.mark.parametrize("note", ["not read in this run", "the AI call fails"])
    async def test_it_also_stays_when_this_run_did_not_read_the_note(self, camp: _Summer, ai: _AI, note: str) -> None:
        """The note has the name all the same: read a night later, it would ask staff again."""
        camp.says("She sat with Tariq Castellanos", field=NOTES)
        camp.stored_answer(f"{NOTES} p1")["processed"] = "2026-03-02"
        ai.gives("She sat with Tariq Castellanos", "refused")

        await self._declined_then(camp, ai, "Nobody", [], read_again=note == "the AI call fails")
        assert _pilars(camp) == [(FORM, "bunk_with", TARIQ, "declined", REASON)]

        ai.gives("She sat with Tariq Castellanos", [])
        camp.stored_answer(f"{NOTES} p1")["processed"] = ""
        await _run(camp)
        assert _pilars(camp) == [(FORM, "bunk_with", TARIQ, "declined", REASON)]

    @pytest.mark.asyncio
    async def test_but_not_in_place_of_a_request_when_a_note_names_the_camper(self, camp: _Summer, ai: _AI) -> None:
        """Both have one place in the database: the decline would keep out what the family asks for now."""
        camp.says("She sat with Tariq Castellanos", field=NOTES)
        camp.stored_answer(f"{NOTES} p1")["processed"] = "2026-03-02"

        await self._declined_then(camp, ai, "Please with Tariq Castellanos", ["Tariq Castellanos"])

        assert _pilars(camp) == [_read(TARIQ)]

    @pytest.mark.asyncio
    async def test_nor_in_place_of_one_for_the_camper_staff_gave_it_to(self, camp: _Summer, ai: _AI) -> None:
        """Staff said another camper was meant and declined. A note still has the first name, and the form asks for the
        other one now."""
        camp.says("Tariq Castellanos")
        ai.gives("Tariq Castellanos", [])
        await _run(camp)
        (row,) = camp.requests().values()
        row.update(requestee_id=QUIANA, status="declined", staff_touched=True)

        camp.says("She sat with Tariq Castellanos", field=NOTES)
        ai.gives("She sat with Tariq Castellanos", [])
        camp.stored_answer(f"{FORM} p1").update(
            content="Quiana Voss", content_hash="Quiana Voss", processed="", content_changed=True
        )
        await _run(camp)

        assert sorted(_pilars(camp)) == sorted([_read(QUIANA), _waits(field=NOTES)])

    @pytest.mark.asyncio
    async def test_and_when_the_name_is_gone_so_is_the_row(self, camp: _Summer, ai: _AI) -> None:
        await self._declined_then(camp, ai, "Nobody", [])

        assert _pilars(camp) == []

    @pytest.mark.asyncio
    async def test_a_second_answer_with_the_name_keeps_it_when_the_first_drops_it(self, camp: _Summer, ai: _AI) -> None:
        """The import has the note read again then (readSharersAgain in pocketbase/sync/bunk_requests.go)."""
        camp.says("Tariq Castellanos")
        camp.says("She sat with Tariq Castellanos", field=NOTES)
        ai.gives("Tariq Castellanos", [])
        ai.gives("She sat with Tariq Castellanos", [])
        await _run(camp)
        assert _pilars(camp) == [_waits(field=FORM)]

        camp.stored_answer(f"{NOTES} p1")["processed"] = ""
        camp.stored_answer(f"{FORM} p1").update(
            content="Nobody", content_hash="Nobody", processed="", content_changed=True
        )
        ai.gives("Nobody", [])
        await _run(camp)

        assert _pilars(camp) == [_waits(field=NOTES)]

    @staticmethod
    async def _declined_then(camp: _Summer, ai: _AI, text: str, reply: list[Any], *, read_again: bool = False) -> None:
        camp.says("Tariq Castellanos")
        ai.gives("Tariq Castellanos", [])
        await _run(camp)
        (row,) = camp.requests().values()
        row.update(status="declined", staff_touched=True)
        if read_again:
            _read_again(camp)
        answer = camp.stored_answer(f"{FORM} p1")
        answer.update(content=text, content_hash=text, processed="", content_changed=True)
        ai.gives(text, reply)
        await _run(camp)

    @pytest.mark.asyncio
    async def test_a_declined_one_hides_no_request_another_note_makes_later(self, camp: _Summer, ai: _AI) -> None:
        camp.says("Her friend Tariq Castellanos", field=NOTES)
        ai.gives("Her friend Tariq Castellanos", [])
        await _run(camp)
        (row,) = camp.requests().values()
        row.update(status="declined", staff_touched=True)

        camp.says("Put her with Tariq Castellanos", field=OTHER_NOTES)
        ai.gives("Put her with Tariq Castellanos", [("Tariq Castellanos", WITH)])
        await _run(camp)

        assert _pilars(camp) == [
            (NOTES, "bunk_with", TARIQ, "declined", REASON),
            _read(TARIQ, OTHER_NOTES),
        ]
        assert not any(r.get("merged_into") for r in camp.requests().values())

    @pytest.mark.asyncio
    async def test_one_left_behind_in_an_old_session_does_not_count(self, camp: _Summer, ai: _AI) -> None:
        camp.says("Tariq Castellanos")
        ai.gives("Tariq Castellanos", [])
        await _run(camp)
        (row,) = camp.requests().values()
        row.update(session_id=THIRD, status="declined")

        _read_again(camp)
        await _run(camp)

        assert _waits() in _pilars(camp)

    @pytest.mark.asyncio
    @pytest.mark.parametrize("reworded", [False, True])
    async def test_nor_does_one_staff_approved_before_she_changed_session(
        self, camp: _Summer, ai: _AI, reworded: bool
    ) -> None:
        """The nightly job declined it for the move (declineForMove), not staff."""
        camp.says("Tariq Castellanos")
        ai.gives("Tariq Castellanos", [])
        await _run(camp)
        (row,) = camp.requests().values()
        was = {"status": "resolved", "disposition_reason": REASON}
        row.update(
            session_id=THIRD,
            status="declined",
            disposition_reason="session_mismatch",
            staff_touched=True,
            metadata=json.dumps({**json.loads(row["metadata"]), "before_session_move": was}),
        )

        _read_again(camp)
        if reworded:
            text = "Her friend is Tariq Castellanos"
            camp.stored_answer(f"{FORM} p1").update(content=text, content_hash=text, content_changed=True)
            ai.gives(text, [])
        await _run(camp)

        assert _waits() in _pilars(camp)
        assert len(_pilars(camp)) == (1 if reworded else 2)

    @pytest.mark.asyncio
    async def test_one_declined_for_the_camper_staff_picked_stays_declined(self, camp: _Summer, ai: _AI) -> None:
        """Two have the name, so the row had no match until staff gave it one."""
        camp.child(1011, "Tariq Castellanos")
        camp.says("Tariq Castellanos")
        ai.gives("Tariq Castellanos", [])
        await _run(camp)
        (row,) = camp.requests().values()
        row.update(requestee_id=TARIQ, status="declined", staff_touched=True)

        text = "Her friend is Tariq Castellanos"
        camp.stored_answer(f"{FORM} p1").update(content=text, content_hash=text, processed="", content_changed=True)
        ai.gives(text, [])
        await _run(camp)

        assert _pilars(camp) == [(FORM, "bunk_with", TARIQ, "declined", REASON)]

    @pytest.mark.asyncio
    async def test_a_real_request_it_goes_behind_is_not_one_that_only_names(self, camp: _Summer, ai: _AI) -> None:
        """Else staff's decline of the real one would not count for what is read later."""
        camp.says("Her friend Tariq Castellanos", field=NOTES)
        ai.gives("Her friend Tariq Castellanos", [])
        await _run(camp)
        camp.says("Put her with Tariq Castellanos", field=OTHER_NOTES)
        ai.gives("Put her with Tariq Castellanos", [("Tariq Castellanos", WITH)])
        await _run(camp)

        (real,) = (r for r in camp.requests().values() if r["source_field"] == OTHER_NOTES)
        assert (real["status"], bool(real["merged_into"])) == ("resolved", False)
        assert REASON not in json.loads(real["metadata"])


class TestAnotherAnswerAsksForTheCamperLater:
    """The same as when both are read in one night: no question about a camper who has a request."""

    @staticmethod
    async def _named_then(camp: _Summer, ai: _AI, field: str, name: str, kind: RequestType) -> dict[str, Any]:
        """A note only names him; the row that makes, as it is once the other answer is read."""
        camp.says("She sat with Tariq Castellanos", field=NOTES)
        ai.gives("She sat with Tariq Castellanos", [])
        await _run(camp)
        (row,) = camp.requests().values()
        camp.says(f"About {name}", field=field)
        ai.gives(f"About {name}", [(name, kind)])
        await _run(camp)
        return row

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("field", "name", "kind"),
        [
            (FORM, "Tariq Castellanos", WITH),
            (OTHER_NOTES, "Tariq Castellanos", APART),
            (OTHER_NOTES, "Tariq Castellanos", WITH),
            (OTHER_NOTES, "Tariq", WITH),
        ],
    )
    async def test_the_question_goes_behind_that_request(
        self, camp: _Summer, ai: _AI, field: str, name: str, kind: RequestType
    ) -> None:
        row = await self._named_then(camp, ai, field, name, kind)

        (real,) = camp.shown()
        assert (real["source_field"], real["request_type"], real["requestee_id"]) == (field, kind.value, TARIQ)
        assert real["disposition_reason"] != REASON
        # Hidden, not deleted: when that request goes it is back (deleteFreeingMerged in merged_away.go)
        assert (row["merged_into"], row["status"]) == (real["id"], "pending")
        assert row["metadata"]["joined_into"] == real["id"]

    @pytest.mark.asyncio
    async def test_it_stays_behind_when_a_third_answer_joins_that_request(self, camp: _Summer, ai: _AI) -> None:
        row = await self._named_then(camp, ai, "staff_not_bunk_with", "Tariq Castellanos", APART)

        camp.says("Apart from Tariq Castellanos", field=OTHER_NOTES)
        ai.gives("Apart from Tariq Castellanos", [("Tariq Castellanos", APART)])
        await _run(camp)

        (real,) = camp.shown()
        assert real["source_fields"] == ["staff_not_bunk_with", OTHER_NOTES]
        assert row["merged_into"] == row["metadata"]["joined_into"] == real["id"]

    @pytest.mark.asyncio
    async def test_a_first_name_alone_still_waits_for_its_own_reason(self, camp: _Summer, ai: _AI) -> None:
        """That the note has the full name says nothing of what the other answer asks for."""
        tariq = next(p for p in camp.tables["persons"].values() if p["cm_id"] == TARIQ)
        tariq["grade"] = 8

        await self._named_then(camp, ai, OTHER_NOTES, "Tariq", WITH)

        (real,) = camp.shown()
        assert (real["status"], real["disposition_reason"]) == ("pending", "first_name_grades_apart")

    @pytest.mark.asyncio
    async def test_also_when_the_note_was_declined_for_her_session_and_is_back(self, camp: _Summer, ai: _AI) -> None:
        """The sweep gives it another reason (enrollment_change); it still only names her."""
        tariq = next(p for p in camp.tables["persons"].values() if p["cm_id"] == TARIQ)
        tariq["grade"] = 8
        camp.says("She sat with Tariq Castellanos", field=NOTES)
        ai.gives("She sat with Tariq Castellanos", [])
        await _run(camp)
        (row,) = camp.requests().values()
        row["disposition_reason"] = "enrollment_change"

        camp.says("About Tariq", field=OTHER_NOTES)
        ai.gives("About Tariq", [("Tariq", WITH)])
        await _run(camp)

        (real,) = camp.shown()
        assert (real["status"], real["disposition_reason"]) == ("pending", "first_name_grades_apart")

    @pytest.mark.asyncio
    async def test_not_behind_a_request_for_somebody_else(self, camp: _Summer, ai: _AI) -> None:
        row = await self._named_then(camp, ai, FORM, "Quiana Voss", WITH)

        assert not row["merged_into"]
        assert len(camp.shown()) == 2

    @pytest.mark.asyncio
    async def test_one_staff_worked_on_stays(self, camp: _Summer, ai: _AI) -> None:
        camp.says("She sat with Tariq Castellanos", field=NOTES)
        ai.gives("She sat with Tariq Castellanos", [])
        await _run(camp)
        (row,) = camp.requests().values()
        row.update(staff_touched=True)

        camp.says("Tariq Castellanos")
        await _run(camp)

        assert not row["merged_into"]


def _person(cm_id: int, first: str, last: str, called: str | None = None) -> Person:
    return Person(cm_id=cm_id, first_name=first, last_name=last, preferred_name=called)


PEOPLE = [
    _person(1, "Quiana", "Voss"),
    _person(2, "Tariq", "Castellanos"),
    _person(3, "Quiana", "Voss-Huckaby"),
    _person(4, "Josephine", "D'Almeida", "Maggie"),
    _person(5, "Mary Kate", "Yilmaz"),
    _person(6, "Cedric", "Lomax", "Ced"),
    _person(7, "Samuel", "Popescu"),
    _person(8, "Sam", "Igwe"),
    _person(9, "Samuel", "Igwe"),
    _person(10, "Christopher", "Bhatt"),
    _person(11, "Vikram", "Ravenscroft", '"Vik"'),
]


@pytest.mark.parametrize(
    ("text", "named"),
    [
        ("Tariq Castellanos, quiana voss.", [(2,), (1,)]),
        ("Quiana Voss-Huckaby", [(3,)]),
        ("Quiana Voss and Quiana Voss-Huckaby", [(1,), (3,)]),
        ("Maggie Dalmeida or Josephine D'Almeida", [(4,)]),
        ("Mary-Kate Yilmaz", [(5,)]),
        ("Mary Yilmaz", [(5,)]),
        ("Cedric 'Ced' Lomax", [(6,)]),
        ('Cedric "Ced" Lomax', [(6,)]),
        ("Cedric (Ced) Lomax", [(6,)]),
        ("Sam Popescu", [(7,)]),
        ("Sam Igwe", [(8,)]),
        ("Vik Ravenscroft", [(11,)]),
        ("Christina Bhatt", []),
        ("Castellanos Tariq", []),
        ("Tariq and Ravi Castellanos", []),
        ("Quiana\nVoss", []),
        ("Quiana", []),
    ],
)
def test_who_is_named(text: str, named: list[tuple[int, ...]]) -> None:
    assert [one.campers for one in who_is_named(text, PEOPLE)] == named


@pytest.mark.parametrize(
    ("asked", "left"),
    [
        ([], [1, 2]),
        ([("Quiana Voss", 1)], [2]),
        ([("Quiana", None), ("Castellanos", None)], []),
        ([("Tariq", 2), ("Quiana", 99)], []),
        ([("Her friend", 2)], [1]),
        ([("Renata", 50)], [1, 2]),
    ],
)
def test_campers_left_out(asked: list[tuple[str, int | None]], left: list[int]) -> None:
    found = campers_left_out("Quiana Voss, Tariq Castellanos", asked, PEOPLE)
    assert [one.campers for one in found] == [(camper,) for camper in left]


@pytest.mark.parametrize(
    ("text", "marked"),
    [
        ("with quiana  voss.", "quiana  voss"),
        ("Cedric (Quiana) Voss", "(Quiana) Voss"),
        ("Cedric \u2018Quiana\u2019 Voss", "\u2018Quiana\u2019 Voss"),
        ("(Quiana Voss)", "Quiana Voss"),
        ("Quiäna Voss", ""),
    ],
)
def test_the_name_is_marked_as_it_is_written(text: str, marked: str) -> None:
    answer = ParseRequest(text, FORM, "Pilar Birdsong", PILAR_BIRDSONG, "5", FIRST, "", 2026, {})
    assert request_for_staff(answer, "Quiana Voss", 1).metadata["source_fragment"] == marked
