"""What the step that chooses between children tells the AI about them, and which names it never gets.

Parents' names are never sent (owner, 2027-01-01). City and congregation go along as they always did: on a list with
one child, and not on a list of several, which the friend links rebuild. A list that rests on a parent's last name stays
with staff, because the AI can't know why those children fit.

The runs are the real ones over an in-memory PocketBase. Only the AI's answers are made up, and the written lines below
are what main sent for the same children before parents' names could be read at all.
"""

from collections.abc import Iterator
from typing import Any
from unittest.mock import MagicMock, patch

import pytest

from bunking.sync.bunk_request_processor.core.models import Person
from bunking.sync.bunk_request_processor.integration.ai_schemas import AIDisambiguationResponse
from bunking.sync.bunk_request_processor.integration.batch_processor import BatchProcessor
from bunking.sync.bunk_request_processor.integration.openai_provider import OpenAIProvider
from bunking.sync.bunk_request_processor.resolution.interfaces import ResolutionResult

from .social import test_social_graph
from .test_changed_answers import _no_ai  # noqa: F401 — autouse here too
from .test_first_name_alone_waits import BOY_AND_GIRL, _Summer
from .test_friend_in_second_session import (
    SECOND,
    _run,
    _the_ai_reads_one_name_per_line,  # noqa: F401 — autouse here too
)

QUIANA, TARIQ, MARGARET, MAGGIE, OTHER_MAGGIE = 1003, 1004, 1005, 1006, 1007
CASTELLANOS = [
    {"first": "Bianca", "last": "Birdsong", "relationship": "Mother"},
    {"first": "Desmond", "last": "Castellanos", "relationship": "Father"},
]
FACTS: dict[str, Any] = {
    "school": "Riverside Elementary",
    "normalized_city": "Oakland, CA",
    "address_city": "Oakland",
    "address_state": "CA",
    "normalized_congregation": "Temple Example",
    "parent_names": CASTELLANOS,
}


@pytest.fixture(autouse=True)
def prompts() -> Iterator[list[str]]:
    """Every text sent for choosing between children. The AI fits none of them."""
    sent: list[str] = []

    async def answer(*, prompt: str, **_: Any) -> tuple[AIDisambiguationResponse, None]:
        sent.append(prompt)
        return AIDisambiguationResponse(no_match=True, no_match_reason="none fits"), None

    with patch("openai.AsyncOpenAI", return_value=MagicMock()):
        provider = OpenAIProvider(api_key="test-key", model="gpt-6-luna")

    async def send(_: Any, disambiguation_requests: list[Any], **__: Any) -> list[Any]:
        return [await provider.disambiguate(*asked) for asked in disambiguation_requests]

    with (
        patch.object(provider, "_call_with_structured_output", answer),
        patch.object(BatchProcessor, "batch_disambiguate", send),
    ):
        yield sent


def _children_told(prompt: str) -> list[str]:
    return prompt.split("Possible matches for ")[1].split("\n\nContext:")[0].splitlines()[1:]


@pytest.mark.asyncio
async def test_a_list_with_one_child_says_what_it_always_said(prompts: list[str]) -> None:
    camp = _Summer()
    camp.child(QUIANA, "Quiana Voss", **FACTS)
    camp.says("Quiana Huckaby")

    await _run(camp)

    [prompt] = prompts
    assert _children_told(prompt) == [
        "1. Quiana Voss (ID: 1003) - School: Riverside Elementary, Grade: 5, City: Oakland, CA, "
        "Congregation: Temple Example"
    ]


@pytest.mark.asyncio
async def test_a_list_of_several_children_says_what_it_always_said(prompts: list[str]) -> None:
    camp = _Summer()
    camp.child(QUIANA, "Quiana Voss", **FACTS)
    camp.child(TARIQ, "Quiana Lomax", **FACTS | {"school": "Lakeside School"}, grade=4)
    camp.says("Quiana")

    await _run(camp)

    [prompt] = prompts
    assert sorted(line[3:] for line in _children_told(prompt)) == [
        "Quiana Lomax (ID: 1004) - School: Lakeside School, Grade: 4, Social distance: 999, Mutual friends: 0 "
        "[Found by: social_graph_analysis]",
        "Quiana Voss (ID: 1003) - School: Riverside Elementary, Grade: 5, Social distance: 999, Mutual friends: 0 "
        "[Found by: social_graph_analysis]",
    ]


@pytest.mark.asyncio
async def test_a_nickname_and_a_parents_last_name_wait_for_staff_without_the_ai(prompts: list[str]) -> None:
    """Margaret Castellanos, or Maggie Mirzoyan, whose father is a Castellanos: the AI would see only Margaret fit."""
    camp = _Summer()
    camp.child(MARGARET, "Margaret Castellanos")
    camp.child(MAGGIE, "Maggie Mirzoyan", **FACTS)
    camp.says("Maggie Castellanos")

    await _run(camp)

    assert prompts == []
    [(child, status, _)] = camp.pilars()
    assert (child < 0, status) == (True, "pending")
    [row] = camp.requests().values()
    assert not row["ai_parsed"]


@pytest.mark.asyncio
async def test_two_children_with_such_a_parent_wait_for_staff_without_the_ai(prompts: list[str]) -> None:
    camp = _Summer()
    camp.child(MAGGIE, "Maggie Mirzoyan", **FACTS)
    camp.child(OTHER_MAGGIE, "Maggie Lomax", **FACTS)
    camp.says("Maggie Castellanos")

    await _run(camp)

    assert prompts == []
    [(child, status, _)] = camp.pilars()
    assert (child < 0, status) == (True, "pending")


@pytest.mark.asyncio
async def test_the_other_name_of_the_same_answer_still_goes_to_the_ai(prompts: list[str]) -> None:
    camp = _Summer()
    camp.child(MARGARET, "Margaret Castellanos")
    camp.child(MAGGIE, "Maggie Mirzoyan", **FACTS)
    camp.child(QUIANA, "Quiana Voss")
    camp.says("Maggie Castellanos\nQuiana Huckaby")

    await _run(camp)

    [prompt] = prompts
    assert 'which person "Quiana Huckaby" refers to' in prompt


@pytest.mark.asyncio
async def test_a_parents_last_name_settles_it_and_a_first_name_alone_still_waits() -> None:
    """A parent's last name is a last name: the rule for a first name alone has nothing to say to it."""
    for written, stored in [
        ("Tariq Castellanos", (TARIQ, "resolved", "exact_match")),
        ("Tariq", (TARIQ, "pending", BOY_AND_GIRL)),
    ]:
        camp = _Summer()
        camp.child(TARIQ, "Tariq Birdsong", grade=8, gender="M", **FACTS)
        camp.child(OTHER_MAGGIE, "Tariq Huckaby", SECOND)
        camp.says(written)

        await _run(camp)

        assert camp.pilars() == [stored]


@pytest.mark.asyncio
async def test_the_last_name_check_after_the_ai_still_knows_the_parents() -> None:
    """The friend links rebuild each child. What the AI isn't told, the check on its pick needs."""
    here = Person(cm_id=1, first_name="Maggie", last_name="Mirzoyan", gender="F", parent_names=CASTELLANOS)
    other = Person(cm_id=2, first_name="Maggie", last_name="Voss", gender="F")
    graph = test_social_graph.TestEnhanceResolution._graph_of_a_girl(here, other)

    result = await graph.enhance_resolution(
        resolution=ResolutionResult(candidates=[here, other], confidence=0.5, method="exact_match"),
        requester_cm_id=100,
        session_cm_id=1000,
    )

    assert [sorted(c.parent_last_names) for c in result.candidates or []] == [["Birdsong", "Castellanos"], []]
