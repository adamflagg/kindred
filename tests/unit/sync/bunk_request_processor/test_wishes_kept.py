"""What a family or staff wrote is kept: a name with a hyphen, an apostrophe or dots is not taken for one the AI made
up, and an enrolled camper named in a note is not taken for staff.

The runs are the real ones over an in-memory PocketBase. Only the AI's reading of the answer is made up.
"""

from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from bunking.sync.bunk_request_processor.core.models import (
    ParsedRequest,
    ParseRequest,
    ParseResult,
    Person,
    RequestType,
)
from bunking.sync.bunk_request_processor.resolution.interfaces import ResolutionResult
from bunking.sync.bunk_request_processor.services.phase1_parse_service import Phase1ParseService
from bunking.sync.bunk_request_processor.services.phase2_resolution_service import (
    Phase2ResolutionService,
    ResolutionCase,
)
from bunking.sync.bunk_request_processor.services.phase3_disambiguation_service import Phase3DisambiguationService

from .test_changed_answers import (
    MODULE,
    _nightly,
    _no_ai,  # noqa: F401 — autouse here too
)
from .test_friend_in_second_session import FIRST, FORM, SECOND, THIRD, _Camp

QUIANA_VOSS, MARY_KATE, ENROLLED = 1003, 1004, 1005
NOTE = "bunking_notes"
FIGHT = "Keep apart from Quiana Voss. Quiana Voss said they fight."


async def _run(camp: _Camp, *names: str, kind: RequestType = RequestType.NOT_BUNK_WITH) -> list[str]:
    """One run in which the AI reads `names` out of every answer. Returns the names sent to the AI for matching."""
    sent: list[str] = []

    async def batch_parse(_: Any, requests: list[ParseRequest], *__: Any) -> list[ParseResult]:
        return [
            ParseResult(
                parsed_requests=[
                    ParsedRequest(
                        raw_text=request.request_text,
                        request_type=kind,
                        target_name=name,
                        age_preference=None,
                        source_field=request.field_name,
                        confidence=0.95,
                        csv_position=position,
                        metadata={},
                    )
                    for position, name in enumerate(names)
                ],
                is_valid=True,
                parse_request=request,
            )
            for request in requests
        ]

    async def batch_disambiguate(_: Any, cases: list[Any], *__: Any) -> list[Any]:
        sent.extend(
            parsed.target_name or ""
            for parse_result, results in cases
            for parsed, result in zip(parse_result.parsed_requests, results, strict=True)
            if not result.is_resolved and result.candidates
        )
        return cases

    with (
        patch.object(Phase1ParseService, "batch_parse", batch_parse),
        patch.object(Phase3DisambiguationService, "batch_disambiguate", batch_disambiguate),
        patch(f"{MODULE}.check_ai_model", AsyncMock(return_value=None)),
    ):
        await _nightly(camp, session_cm_ids=[FIRST, SECOND, THIRD])
    return sent


@pytest.fixture
def camp() -> _Camp:
    return _Camp()


def _saved(camp: _Camp) -> list[tuple[int | None, str]]:
    """(friend, status) of every stored request; None for a name matched to nobody."""
    return [
        (r["requestee_id"] if (r["requestee_id"] or 0) > 0 else None, r["status"]) for r in camp.requests().values()
    ]


@pytest.mark.asyncio
async def test_a_wish_for_a_hyphenated_first_name_is_saved_for_staff(camp: _Camp) -> None:
    camp.answer(FORM, "Mary-Kate please")

    await _run(camp, "Mary-Kate", kind=RequestType.BUNK_WITH)

    assert _saved(camp) == [(None, "pending")]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("answer", "invented"),
    [("As her mom I can tell you she is shy", "Asher"), ("She had a very good summer", "Avery")],
)
async def test_two_ordinary_words_are_not_a_friend_the_ai_made_up(camp: _Camp, answer: str, invented: str) -> None:
    camp.friend(ENROLLED, f"{invented} Voss", FIRST)
    camp.answer(FORM, answer)

    await _run(camp, invented, kind=RequestType.BUNK_WITH)

    assert _saved(camp) == []


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("answer", "read"),
    [("With Mary Ann Voss", "Maryann"), ("With So Yeon", "Soyeon"), ("With Birdsong Voss", "BirdsongVoss")],
)
async def test_a_name_the_family_wrote_in_two_words_is_kept(camp: _Camp, answer: str, read: str) -> None:
    camp.answer(FORM, answer)

    await _run(camp, read, kind=RequestType.BUNK_WITH)

    assert _saved(camp) == [(None, "pending")]


@pytest.mark.asyncio
async def test_a_camper_whose_whole_name_is_punctuated_is_kept_apart(camp: _Camp) -> None:
    camp.friend(MARY_KATE, "Mary-Kate O'Quillan", FIRST)
    camp.answer(NOTE, "Keep apart from Mary-Kate O'Quillan")

    await _run(camp, "Mary-Kate O'Quillan")

    assert _saved(camp) == [(MARY_KATE, "resolved")]


@pytest.mark.asyncio
@pytest.mark.parametrize("field", [NOTE, "internal_notes"])
async def test_an_enrolled_camper_who_said_something_is_not_staff(camp: _Camp, field: str) -> None:
    camp.friend(QUIANA_VOSS, "Quiana Voss", FIRST)
    camp.answer(field, FIGHT)

    await _run(camp, "Quiana Voss")

    assert _saved(camp) == [(QUIANA_VOSS, "resolved")]


@pytest.mark.asyncio
async def test_she_is_found_in_the_campers_second_session(camp: _Camp) -> None:
    camp.friend(QUIANA_VOSS, "Quiana Voss", SECOND)
    camp.answer(NOTE, FIGHT)

    await _run(camp, "Quiana Voss")

    assert camp.outcome() == [(QUIANA_VOSS, SECOND, "resolved", "auto_resolved")]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("camper", "status_id", "parents"),
    [
        ("Quiana Voss", 8, ""),
        ("Quiana Vosse", 2, ""),
        ("Quiana Thistlewood-Voss", 2, ""),
        ("Quianna Voss", 2, ""),
        ("Quiana Birdsong", 2, '[{"first": "Greta", "last": "Voss"}]'),
    ],
    ids=[
        "waitlisted",
        "surname nearly the same",
        "part of a surname",
        "first name nearly the same",
        "parent's surname",
    ],
)
async def test_anyone_else_a_note_quotes_stays_with_staff_and_out_of_the_ai(
    camp: _Camp, camper: str, status_id: int, parents: str
) -> None:
    camp.friend(QUIANA_VOSS, camper, FIRST, status_id=status_id)
    camp.tables["persons"][f"p{QUIANA_VOSS}"]["parent_names"] = parents
    camp.answer(NOTE, FIGHT)

    sent = await _run(camp, "Quiana Voss")

    assert _saved(camp) == [(None, "pending")]
    [request] = camp.requests().values()
    assert request["resolution_method"] == "staff_filtered"
    assert sent == []


@pytest.mark.asyncio
async def test_two_campers_of_that_name_are_matched_as_in_any_other_note(camp: _Camp) -> None:
    camp.friend(QUIANA_VOSS, "Quiana Voss", FIRST)
    camp.friend(1005, "Quiana Voss", FIRST)
    camp.answer(NOTE, FIGHT)

    assert await _run(camp, "Quiana Voss") == ["Quiana Voss"]


@pytest.mark.asyncio
async def test_a_note_that_quotes_its_own_camper_does_not_match_another_of_that_name(camp: _Camp) -> None:
    camp.friend(QUIANA_VOSS, "Pilar Birdsong", FIRST)
    camp.answer(NOTE, "Pilar Birdsong said they fight.")

    await _run(camp, "Pilar Birdsong")

    assert _saved(camp) == [(None, "pending")]


def test_a_refused_near_match_still_shows_which_strategies_ran() -> None:
    near = Person(cm_id=QUIANA_VOSS, first_name="Quiana", last_name="Vosse")
    tried = [{"strategy": "exact_match"}]
    found = ResolutionResult(person=near, confidence=0.9, method="exact_match")
    found.metadata = {"pipeline_strategies_tried": tried}
    pipeline = MagicMock()
    pipeline.batch_resolve.return_value = [found]
    service = Phase2ResolutionService(pipeline, staff_name_filter=lambda _: True, is_enrolled=lambda _: True)
    parsed = ParsedRequest(
        raw_text=FIGHT,
        request_type=RequestType.NOT_BUNK_WITH,
        target_name="Quiana Voss",
        age_preference=None,
        source_field=NOTE,
        confidence=0.95,
        csv_position=0,
        metadata={},
    )
    case = ResolutionCase(ParseResult(parsed_requests=[parsed], is_valid=True, parse_request=MagicMock()))

    service._resolve_batch([case])

    [result] = case.resolution_results
    assert result is not None
    assert (result.person, result.method) == (None, "staff_filtered")
    assert result.metadata == {"filtered_name": "Quiana Voss", "pipeline_strategies_tried": tried}
