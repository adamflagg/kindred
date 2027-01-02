"""Staff's "not bunk with" answer never ends with nothing: what the AI does not read as a request waits in Pending.

The AI is asked once more when it finds nothing. If that gives nothing either, each child the answer names in full gets
a pending request, and without such a name staff's own words do (owner, 2027-01-01). And every run says which answers it
read and left without a request. The runs are the real ones over an in-memory PocketBase; only the AI's replies are
made up.
"""

import logging
from collections.abc import Iterator
from typing import Any
from unittest.mock import AsyncMock, patch

import httpx2
import pytest
from openai import APITimeoutError

from bunking.sync.bunk_request_processor.core.models import ParsedRequest, RequestType
from bunking.sync.bunk_request_processor.integration.ai_types import ParsedResponse
from bunking.sync.bunk_request_processor.integration.batch_processor import BatchProcessor
from bunking.sync.bunk_request_processor.integration.openai_provider import OpenAIProvider
from bunking.sync.bunk_request_processor.processing.staffs_field_answers import names_in_full, names_left_out

from .test_changed_answers import MODULE, PILAR_BIRDSONG, _nightly, _no_ai  # noqa: F401 — autouse here too
from .test_first_name_alone_waits import QUIANA, _Summer
from .test_friend_in_second_session import FIRST, FORM, SECOND, THIRD

FIELD, NOTES = "staff_not_bunk_with", "bunking_notes"
TARIQ = 1005
ORCHESTRATOR = "bunking.sync.bunk_request_processor.orchestrator.orchestrator.RequestOrchestrator"
WITH, APART = RequestType.BUNK_WITH, RequestType.NOT_BUNK_WITH


class _AI:
    """Replies to each answer in turn, the last reply again and again. An answer without one is read as it stands."""

    def __init__(self) -> None:
        self.replies: dict[str, list[Any]] = {}
        self.asked: list[str] = []

    def gives(self, text: str, *replies: Any) -> None:
        """A reply is a list of names, each alone or with its type, or an error to raise."""
        self.replies[text] = list(replies)

    def parse(self, text: str, field: str) -> ParsedResponse:
        self.asked.append(text)
        replies = self.replies.get(text) or [[text]]
        reply = replies.pop(0) if len(replies) > 1 else replies[0]
        if isinstance(reply, Exception):
            raise reply
        if isinstance(reply, str):  # refused
            return ParsedResponse(requests=[], confidence=0.0, metadata={"error": reply, "error_type": "ValueError"})
        named = [name if isinstance(name, tuple) else (name, WITH if field == FORM else APART) for name in reply]
        return ParsedResponse(
            requests=[
                ParsedRequest(
                    raw_text=text,
                    request_type=kind,
                    target_name=name,
                    age_preference=None,
                    source_field=field,
                    confidence=0.95,
                    csv_position=position,
                    metadata={"source_fragment": name or ""},
                )
                for position, (name, kind) in enumerate(named, start=1)
            ],
            confidence=0.95,
        )


@pytest.fixture(autouse=True)
def ai(mock_provider_factory: Any) -> Iterator[_AI]:
    made_up = _AI()
    mock_provider_factory.return_value.create.return_value = OpenAIProvider(api_key="test-key", model="made-up")

    async def parse_request(_: Any, request_text: str, context: Any) -> ParsedResponse:
        return made_up.parse(request_text, context.field_type)

    async def picks_nobody(_: Any, requests: list[tuple[ParsedRequest, Any]], *__: Any) -> list[ParsedResponse]:
        return [ParsedResponse(requests=[p], confidence=0.95, metadata={}) for p, _context in requests]

    with (
        patch.object(OpenAIProvider, "parse_request", parse_request),
        patch.object(BatchProcessor, "batch_disambiguate", picks_nobody),
        patch(f"{MODULE}.check_ai_model", AsyncMock(return_value=None)),
        patch("asyncio.sleep", AsyncMock()),
    ):
        yield made_up


@pytest.fixture
def camp() -> _Summer:
    summer = _Summer()
    summer.child(QUIANA, "Quiana Voss")
    summer.child(TARIQ, "Tariq Castellanos")
    return summer


async def _run(camp: _Summer, **kwargs: Any) -> dict[str, Any]:
    return await _nightly(camp, session_cm_ids=[FIRST, SECOND, THIRD], **kwargs)


def _from(camp: _Summer, field: str = FIELD) -> list[tuple[str, int, str, str]]:
    """(type, child or 0, name, status) of Pilar's requests from that answer."""
    return [
        (r["request_type"], max(r["requestee_id"] or 0, 0), r["requested_person_name"], r["status"])
        for r in camp.requests().values()
        if r["source_field"] == field and r["requester_id"] == PILAR_BIRDSONG
    ]


def _read_again(camp: _Summer) -> None:
    """As reconcile_request_lifecycle has it done, with the text unchanged."""
    for answer in camp.tables["original_bunk_requests"].values():
        answer["processed"] = ""


def _is_read(camp: _Summer, field: str = FIELD) -> bool:
    return bool(camp.stored_answer(f"{field} p1")["processed"])


QUIANA_WAITS = ("not_bunk_with", QUIANA, "Quiana Voss", "pending")
TARIQ_WAITS = ("not_bunk_with", TARIQ, "Tariq Castellanos", "pending")


class TestWhatTheAIDoesNotRead:
    @pytest.mark.asyncio
    @pytest.mark.parametrize("reply", [[], [None], ["Renata Lomax"]], ids=["empty", "no name", "a name not in it"])
    async def test_it_waits_in_pending_with_the_child_matched(self, camp: _Summer, ai: _AI, reply: list[Any]) -> None:
        camp.says("Quiana Voss", field=FIELD)
        ai.gives("Quiana Voss", reply)

        await _run(camp)

        assert _from(camp) == [QUIANA_WAITS]
        assert _is_read(camp)

    @pytest.mark.asyncio
    async def test_the_name_is_found_in_a_sentence_and_the_words_are_kept(self, camp: _Summer, ai: _AI) -> None:
        words = "Please keep her away from quiana voss this year"
        camp.says(words, field=FIELD)
        ai.gives(words, [])

        await _run(camp)

        assert _from(camp) == [QUIANA_WAITS]
        (row,) = camp.requests().values()
        assert row["original_text"] == words

    @pytest.mark.asyncio
    @pytest.mark.parametrize("words", ["Quinnie", "The girl from the blue cabin", "Orson Marchetti"])
    async def test_a_name_nobody_has_waits_as_staffs_own_words(self, camp: _Summer, ai: _AI, words: str) -> None:
        camp.says(words, field=FIELD)
        ai.gives(words, [])

        await _run(camp)

        assert _from(camp) == [("not_bunk_with", 0, words, "pending")]

    @pytest.mark.asyncio
    @pytest.mark.parametrize(("field", "kind"), [(FORM, WITH), (NOTES, APART)])
    async def test_a_request_from_another_answer_does_not_stand_for_it(
        self, camp: _Summer, ai: _AI, field: str, kind: RequestType
    ) -> None:
        camp.says("Quiana Voss", field=FIELD)
        camp.says("With Quiana Voss again", field=field)
        ai.gives("Quiana Voss", [])
        ai.gives("With Quiana Voss again", [("Quiana Voss", kind)])

        await _run(camp)

        assert _from(camp) == [QUIANA_WAITS]
        assert [(kind_, status) for kind_, _, _, status in _from(camp, field)] == [(kind.value, "resolved")]

    @pytest.mark.asyncio
    async def test_two_names_and_nothing_read_are_two_requests(self, camp: _Summer, ai: _AI) -> None:
        camp.says("Quiana Voss and Tariq Castellanos", field=FIELD)
        ai.gives("Quiana Voss and Tariq Castellanos", [])

        await _run(camp)

        assert _from(camp) == [QUIANA_WAITS, TARIQ_WAITS]

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("words", "other"),
        [
            ("Quiana Voss, Orson Marchetti", ["Orson Marchetti"]),  # not enrolled
            ("Quiana Voss & Tari Castellanos.", ["Tari Castellanos"]),  # not quite his name
            ("Quiana Voss and Quinnie", ["Quinnie"]),
            ("Quiana Voss, they fought last year", []),
            ("Pilar Birdsong, Quiana Voss", []),
            ("Quiana Voss or Orson Marchetti", ["Orson Marchetti"]),
            ("Quiana Voss AND Orson Marchetti", ["Orson Marchetti"]),
            ("Quiana Voss. Orson J. Marchetti", ["Orson J. Marchetti"]),
            ("Quiana Voss | Orson Marchetti", ["Orson Marchetti"]),
            ("Quiana Voss - Orson Marchetti", ["Orson Marchetti"]),
            ("Quiana Voss, Or Marchetti", ["Or Marchetti"]),  # a name, not the small word
            ("N/A; Quiana Voss", []),
            ("NA - Quiana Voss", []),
        ],
    )
    async def test_a_name_beside_a_full_one_is_not_lost_either(
        self, camp: _Summer, ai: _AI, words: str, other: list[str]
    ) -> None:
        camp.says(words, field=FIELD)
        ai.gives(words, [])

        await _run(camp)

        names = [name for _, _, name, _ in _from(camp)]
        assert len(names) == 1 + len(other)
        assert {status for *_, status in _from(camp)} == {"pending"}
        kept = [r["source_fragment"] for r in camp.requests().values()]
        assert kept == ["Quiana Voss", *other]

    @pytest.mark.asyncio
    async def test_of_two_names_the_one_not_read_waits(self, camp: _Summer, ai: _AI) -> None:
        camp.says("Quiana Voss and Tariq Castellanos", field=FIELD)
        ai.gives("Quiana Voss and Tariq Castellanos", ["Quiana Voss"])

        await _run(camp)

        assert _from(camp) == [(*QUIANA_WAITS[:3], "resolved"), TARIQ_WAITS]

    @pytest.mark.asyncio
    async def test_the_campers_own_name_is_not_one_of_them(self, camp: _Summer, ai: _AI) -> None:
        camp.says("Pilar Birdsong not with Quiana Voss", field=FIELD)
        ai.gives("Pilar Birdsong not with Quiana Voss", [])

        await _run(camp)

        assert _from(camp) == [QUIANA_WAITS]

    @pytest.mark.asyncio
    async def test_a_good_reading_is_approved_as_before(self, camp: _Summer, ai: _AI) -> None:
        camp.says("Quiana Voss", field=FIELD)

        await _run(camp)

        assert _from(camp) == [(*QUIANA_WAITS[:3], "resolved")]
        assert ai.asked == ["Quiana Voss"]

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        "words", ["N/A", "none", "N/A -", "None.", "No", "no one", "Nobody!", "-", "none at this time"]
    )
    async def test_an_answer_that_asks_for_nothing_gets_none(self, camp: _Summer, ai: _AI, words: str) -> None:
        camp.says(words, field=FIELD)
        ai.gives(words, [])

        await _run(camp)

        assert (_from(camp), ai.asked) == ([], [words])

    @pytest.mark.asyncio
    async def test_no_other_answer_gets_such_a_request(self, camp: _Summer, ai: _AI) -> None:
        """A note is asked once, and the name in it waits for another reason (test_only_named.py)."""
        camp.says("Quiana Voss", field=NOTES)
        ai.gives("Quiana Voss", [])

        await _run(camp)

        assert (camp.pilars(), ai.asked) == ([(QUIANA, "pending", "only_named")], ["Quiana Voss"])

    @pytest.mark.asyncio
    async def test_it_is_never_approved_by_itself_later_either(self, camp: _Summer, ai: _AI) -> None:
        """The other camper leaves and comes back into another session: a sure match would be called met."""
        camp.says("Quiana Voss", field=FIELD)
        ai.gives("Quiana Voss", [])
        await _run(camp)
        here = camp.tables["attendees"].pop(f"p{QUIANA} in {FIRST}")
        await _run(camp)
        assert [status for *_, status in _from(camp)] == ["declined"]

        camp.enroll(here["expand"]["person"], SECOND)
        await _run(camp)

        assert _from(camp) == [QUIANA_WAITS]


class TestAskedOnceMore:
    @pytest.mark.asyncio
    @pytest.mark.parametrize("first", [[], [None]], ids=["empty", "no name"])
    async def test_a_second_reading_that_works_is_approved(self, camp: _Summer, ai: _AI, first: list[Any]) -> None:
        camp.says("Quiana Voss", field=FIELD)
        ai.gives("Quiana Voss", first, ["Quiana Voss"])

        result = await _run(camp)

        assert _from(camp) == [(*QUIANA_WAITS[:3], "resolved")]
        assert ai.asked == ["Quiana Voss"] * 2
        assert result["statistics"]["phase1_successful"] == result["statistics"]["ai_parse_requests"] == 1

    @pytest.mark.asyncio
    async def test_never_a_third_time(self, camp: _Summer, ai: _AI) -> None:
        camp.says("Quiana Voss", field=FIELD)
        ai.gives("Quiana Voss", [])

        await _run(camp)

        assert ai.asked == ["Quiana Voss"] * 2


class TestAFailedCall:
    @pytest.mark.asyncio
    @pytest.mark.parametrize("empty_first", [False, True])
    @pytest.mark.parametrize(
        "failure",
        ["refused", APITimeoutError(request=httpx2.Request("POST", "http://ai"))],
        ids=["refused", "time-out"],
    )
    async def test_it_makes_no_request_and_the_next_run_reads_it(
        self, camp: _Summer, ai: _AI, failure: Any, empty_first: bool
    ) -> None:
        camp.says("Quiana Voss", field=FIELD)
        camp.says("Tariq Castellanos")  # the run itself goes on
        ai.gives("Quiana Voss", *([[]] if empty_first else []), failure)

        await _run(camp)
        assert (_from(camp), _is_read(camp), _is_read(camp, FORM)) == ([], False, True)

        ai.gives("Quiana Voss", ["Quiana Voss"])
        await _run(camp)
        assert _from(camp) == [(*QUIANA_WAITS[:3], "resolved")]

    @pytest.mark.asyncio
    async def test_also_when_the_whole_batch_failed(self, camp: _Summer) -> None:
        camp.says("Quiana Voss", field=FIELD)

        with patch.object(BatchProcessor, "batch_parse_requests", AsyncMock(side_effect=RuntimeError("broken"))):
            await _run(camp)

        assert (_from(camp), _is_read(camp)) == ([], False)


class TestReadAgain:
    @pytest.mark.asyncio
    @pytest.mark.parametrize("status", ["declined", "resolved"])
    @pytest.mark.parametrize("second", [[], ["Quiana Voss"]], ids=["still nothing", "now read"])
    async def test_staffs_work_stands(self, camp: _Summer, ai: _AI, status: str, second: list[Any]) -> None:
        camp.says("Quiana Voss", field=FIELD)
        ai.gives("Quiana Voss", [])
        await _run(camp)
        (row,) = camp.requests().values()
        row.update(status=status, staff_touched=True)

        _read_again(camp)
        ai.gives("Quiana Voss", second)
        await _run(camp)

        assert _from(camp) == [(*QUIANA_WAITS[:3], status)]
        assert _is_read(camp)

    @pytest.mark.asyncio
    @pytest.mark.parametrize("second", [[], ["Quinnie"]], ids=["still nothing", "now read"])
    async def test_also_when_staff_said_who_was_meant(self, camp: _Summer, ai: _AI, second: list[Any]) -> None:
        camp.says("not with Quinnie", field=FIELD)
        ai.gives("not with Quinnie", [])
        await _run(camp)
        (row,) = camp.requests().values()
        row.update(status="resolved", staff_touched=True, requestee_id=QUIANA)

        _read_again(camp)
        ai.gives("not with Quinnie", second)
        await _run(camp)

        assert _from(camp) == [("not_bunk_with", QUIANA, "not with Quinnie", "resolved")]

    @pytest.mark.asyncio
    async def test_a_name_staff_gave_to_another_child_stays_with_that_child(self, camp: _Summer, ai: _AI) -> None:
        camp.child(1006, "Cedric Lomax")
        camp.says("Quiana Voss, Tariq Castellanos", field=FIELD)
        ai.gives("Quiana Voss, Tariq Castellanos", ["Quiana Voss"])
        await _run(camp)
        row = next(r for r in camp.requests().values() if r["requestee_id"] == TARIQ)
        row.update(status="resolved", staff_touched=True, requestee_id=1006)

        _read_again(camp)
        await _run(camp)

        assert sorted(child for _, child, _, _ in _from(camp)) == [QUIANA, 1006]

    @pytest.mark.asyncio
    async def test_a_first_name_alone_is_the_one_staff_ruled_out(self, camp: _Summer, ai: _AI) -> None:
        """Staff said Tariq was meant. The AI reads "Quiana" now, which would be approved against her."""
        camp.says("Quiana Voss", field=FIELD)
        ai.gives("Quiana Voss", [])
        await _run(camp)
        (row,) = camp.requests().values()
        row.update(status="resolved", staff_touched=True, requestee_id=TARIQ)

        _read_again(camp)
        ai.gives("Quiana Voss", ["Quiana"])
        await _run(camp)

        assert [child for _, child, _, _ in _from(camp)] == [TARIQ]

    @pytest.mark.asyncio
    async def test_what_the_ai_read_the_first_time_stands_for_the_answer(self, camp: _Summer, ai: _AI) -> None:
        camp.says("not with Quinnie", field=FIELD)
        ai.gives("not with Quinnie", ["Quinnie"])
        await _run(camp)
        (row,) = camp.requests().values()
        row.update(status="resolved", staff_touched=True, requestee_id=QUIANA)

        _read_again(camp)
        ai.gives("not with Quinnie", [])
        await _run(camp)

        assert _from(camp) == [("not_bunk_with", QUIANA, "Quinnie", "resolved")]

    @pytest.mark.asyncio
    @pytest.mark.parametrize("second", [[], ["Quiana Voss"]], ids=["nothing", "only one"])
    async def test_also_for_one_of_two_names(self, camp: _Summer, ai: _AI, second: list[Any]) -> None:
        camp.child(1006, "Cedric Lomax")
        words = "Quiana Voss, Tariq Castellanos"
        camp.says(words, field=FIELD)
        ai.gives(words, ["Quiana Voss", "Tariq Castellanos"])
        await _run(camp)
        row = next(r for r in camp.requests().values() if r["requestee_id"] == TARIQ)
        row.update(status="resolved", staff_touched=True, requestee_id=1006)

        _read_again(camp)
        ai.gives(words, second)
        await _run(camp)

        assert sorted(child for _, child, _, _ in _from(camp)) == [QUIANA, 1006]

    @pytest.mark.asyncio
    async def test_a_changed_answer_starts_over(self, camp: _Summer, ai: _AI) -> None:
        camp.says("not with Quinnie", field=FIELD)
        ai.gives("not with Quinnie", [])
        await _run(camp)

        camp.says("Tariq Castellanos", field=FIELD)
        camp.stored_answer(f"{FIELD} p1")["content_changed"] = True
        await _run(camp)

        assert _from(camp) == [(*TARIQ_WAITS[:3], "resolved")]

    @pytest.mark.asyncio
    async def test_a_camper_who_moved_gets_it_in_the_new_session(self, camp: _Summer, ai: _AI) -> None:
        camp.says("not with Quinnie", field=FIELD)
        ai.gives("not with Quinnie", [])
        await _run(camp)
        del camp.tables["attendees"][f"p1 in {FIRST}"]
        camp.enroll(camp.pilar, SECOND)

        _read_again(camp)
        await _run(camp)

        assert sorted(r["session_id"] for r in camp.requests().values()) == [FIRST, SECOND]

    @pytest.mark.asyncio
    async def test_when_the_stored_ones_cannot_be_read_the_answer_waits(self, camp: _Summer, ai: _AI) -> None:
        camp.says("Quiana Voss", field=FIELD)
        ai.gives("Quiana Voss", [])

        with patch(
            "bunking.sync.bunk_request_processor.data.repositories.request_repository.RequestRepository.from_staffs_field",
            side_effect=RuntimeError("busy"),
        ):
            await _run(camp)

        assert (_from(camp), _is_read(camp)) == ([], False)


class TestTheRunSaysSo:
    """Every answer stamped read has a request or a reason, and two kinds without one are a warning."""

    @pytest.mark.asyncio
    async def test_one_line_with_the_numbers(
        self, camp: _Summer, ai: _AI, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(logging.getLogger("bunking"), "propagate", True)
        tariq = camp.tables["attendees"][f"p{TARIQ} in {FIRST}"]["expand"]["person"]
        quiana = camp.tables["attendees"][f"p{QUIANA} in {FIRST}"]["expand"]["person"]
        camp.says("Quiana Voss")
        camp.says("kind kids", field=NOTES)
        camp.says("N/A", tariq)
        camp.says("Chipmunks or Renata", tariq, field=NOTES)
        camp.says("a quiet cabin", quiana)
        ai.gives("kind kids", [])
        ai.gives("Chipmunks or Renata", ["Felix Gyamfi"])
        ai.gives("a quiet cabin", "refused")

        with caplog.at_level(logging.INFO):
            result = await _run(camp)

        (line,) = [r.getMessage() for r in caplog.records if r.getMessage().startswith("Answers read:")]
        assert line == (
            "Answers read: 4, with a request: 1, without: 3 "
            "(only N/A: 1, the AI found nothing: 1, the name is not in the answer: 1); left for the next run: 1"
        )
        assert "warnings" not in result

    @pytest.mark.asyncio
    async def test_a_form_that_names_an_enrolled_child_and_got_nothing_is_a_warning(
        self, camp: _Summer, ai: _AI
    ) -> None:
        camp.says("She loves Quiana Voss")
        ai.gives("She loves Quiana Voss", [])

        with patch(f"{ORCHESTRATOR}._campers_only_named", return_value=[]):  # else she waits in Pending
            result = await _run(camp)

        assert result["warnings"] == [
            f"The request form of camper {PILAR_BIRDSONG} names an enrolled camper in full and made no request: "
            "the AI found nothing"
        ]

    @pytest.mark.asyncio
    @pytest.mark.parametrize("words", ["Orson Marchetti", "Quiana", "Pilar Birdsong likes to sing"])
    async def test_a_form_that_names_nobody_in_full_is_not(self, camp: _Summer, ai: _AI, words: str) -> None:
        camp.says(words)
        ai.gives(words, [])

        assert "warnings" not in await _run(camp)

    @pytest.mark.asyncio
    async def test_staffs_field_without_a_request_is_a_warning(self, camp: _Summer, ai: _AI) -> None:
        camp.says("Quiana Voss", field=FIELD)
        ai.gives("Quiana Voss", [])

        with patch("bunking.sync.bunk_request_processor.orchestrator.orchestrator.requests_for_staff", return_value=[]):
            result = await _run(camp)

        assert result["warnings"] == [
            f'Staff\'s "not bunk with" answer about camper {PILAR_BIRDSONG} made no request: the AI found nothing'
        ]

    @pytest.mark.asyncio
    async def test_one_found_already_there_has_a_request(self, camp: _Summer) -> None:
        camp.says("Quiana Voss", field=FIELD)
        await _run(camp)
        _read_again(camp)

        assert "warnings" not in await _run(camp)

    @pytest.mark.asyncio
    async def test_a_dry_run_stamps_nothing_and_says_nothing(self, camp: _Summer, ai: _AI) -> None:
        camp.says("She loves Quiana Voss")
        ai.gives("She loves Quiana Voss", [])

        assert "warnings" not in await _run(camp, dry_run=True)


NAMES = {
    1: ["Quiana Voss"],
    2: ["Tariq Castellanos"],
    3: ["Quiana Voss-Huckaby"],
    4: ["Josephine D'Almeida", "Maggie D'Almeida"],
    5: ["Mary-Kate Yilmaz"],
    6: ["Quiana Huckaby"],
}


@pytest.mark.parametrize(
    ("text", "found"),
    [
        ("Tariq Castellanos, quiana voss.", ["Tariq Castellanos", "Quiana Voss"]),
        ("Quiana Voss-Huckaby", ["Quiana Voss-Huckaby"]),
        ("Quiana Voss and Quiana Voss-Huckaby", ["Quiana Voss", "Quiana Voss-Huckaby"]),
        ("Maggie Dalmeida", ["Maggie D'Almeida"]),
        ("Mary Kate Yilmaz / Marykate Yilmaz", ["Mary-Kate Yilmaz"]),
        ("Quiana Voss's sister", ["Quiana Voss"]),
        ("Quiana, Voss", []),
        ("Quiana", []),
        ("Quiana Vossler", []),
        ("", []),
    ],
)
def test_names_in_full(text: str, found: list[str]) -> None:
    assert names_in_full(text, NAMES) == found


@pytest.mark.parametrize(
    ("text", "asked", "left"),
    [
        ("Quiana Voss, Tariq Castellanos", ["Quiana Voss"], ["Tariq Castellanos"]),
        ("Quiana Voss, Tariq Castellanos", ["Quiana", "Castellanos"], []),
        ("Quiana Voss, Quiana Huckaby", ["Quiana"], ["Quiana Huckaby"]),
        ("Quiana Voss, Quiana Huckaby", ["Quiana Huckaby"], ["Quiana Voss"]),
        ("Quiana Voss", ["Quiana Castellanos"], ["Quiana Voss"]),
        ("Quiana Voss", ["QUIANA VOSS."], []),
    ],
)
def test_names_left_out(text: str, asked: list[str], left: list[str]) -> None:
    assert names_left_out(text, asked, NAMES) == left
