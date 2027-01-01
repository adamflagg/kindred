""" "Quiana Voss" on a form is one child. When the AI reads it as two first names, they become one request again.

Only with nothing but a space between them, and only when the two words are the full name of exactly one child enrolled
that season (owner, 2027-01-01). The runs are the real ones over an in-memory PocketBase; the AI is made up, and reads
every word with a capital as a name of its own.
"""

import re
from collections.abc import Iterator
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest

from bunking.sync.bunk_request_processor.core.models import (
    ParsedRequest,
    ParseRequest,
    ParseResult,
    Person,
    RequestType,
)
from bunking.sync.bunk_request_processor.processing.one_name_read_as_two import join_names_read_as_two
from bunking.sync.bunk_request_processor.services.phase1_parse_service import Phase1ParseService
from bunking.sync.bunk_request_processor.shared.name_utils import stand_side_by_side

from .test_changed_answers import MODULE, _no_ai  # noqa: F401 — autouse here too
from .test_first_name_alone_waits import NAMESAKE, QUIANA, _Summer
from .test_friend_in_second_session import FIRST, SECOND, _run

TARIQ = 1005


def _wish(text: str) -> RequestType:
    return RequestType.NOT_BUNK_WITH if text.startswith("not ") else RequestType.BUNK_WITH


@pytest.fixture(autouse=True)
def _the_ai_reads_every_capital_as_a_name() -> Iterator[None]:
    """An answer that starts with "not" is a wish to be kept apart."""

    async def batch_parse(_: Any, requests: list[ParseRequest], *__: Any) -> list[ParseResult]:
        return [
            ParseResult(
                parsed_requests=[
                    ParsedRequest(
                        raw_text=request.request_text,
                        request_type=_wish(request.request_text),
                        target_name=name,
                        age_preference=None,
                        source_field=request.field_name,
                        confidence=0.95,
                        csv_position=position,
                        metadata={"source_fragment": name},
                    )
                    for position, name in enumerate(re.findall(r"\b[A-Z]\w+", request.request_text), start=1)
                ],
                is_valid=True,
                parse_request=request,
            )
            for request in requests
        ]

    with (
        patch.object(Phase1ParseService, "batch_parse", batch_parse),
        patch(f"{MODULE}.check_ai_model", AsyncMock(return_value=None)),
    ):
        yield


@pytest.mark.asyncio
async def test_two_words_that_are_one_childs_name_are_one_request() -> None:
    camp = _Summer()
    camp.child(QUIANA, "Quiana Voss")
    camp.says("Quiana Voss")

    await _run(camp)

    assert camp.pilars() == [(QUIANA, "resolved", "exact_match")]


@pytest.mark.asyncio
@pytest.mark.parametrize("text", ["Quiana Voss.", "my friend Quiana  Voss please", "quiet kids\nQuiana Voss\nthanks"])
async def test_wherever_it_stands_in_the_answer(text: str) -> None:
    camp = _Summer()
    camp.child(QUIANA, "Quiana Voss")
    camp.says(text)

    await _run(camp)

    assert camp.pilars() == [(QUIANA, "resolved", "exact_match")]


@pytest.mark.asyncio
@pytest.mark.parametrize("between", [", ", " and ", " & ", "/", " / ", "\n", "; ", ". ", " - ", " + "])
async def test_anything_else_between_them_is_two_names(between: str) -> None:
    camp = _Summer()
    camp.child(QUIANA, "Quiana Voss")
    camp.says(f"Quiana{between}Voss")

    await _run(camp)

    assert len(camp.pilars()) == 2


@pytest.mark.asyncio
async def test_a_child_with_the_second_word_as_first_name_does_not_get_a_request() -> None:
    camp = _Summer()
    camp.child(QUIANA, "Quiana Voss")
    camp.child(TARIQ, "Voss Castellanos")
    camp.says("Quiana Voss")

    await _run(camp)

    assert camp.pilars() == [(QUIANA, "resolved", "exact_match")]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("first", "more"),
    [("Madeline", {}), ("Josephine", {"preferred_name": "Maggie"})],
    ids=["nickname", "preferred name"],
)
async def test_short_and_preferred_names_count(first: str, more: dict[str, Any]) -> None:
    camp = _Summer()
    camp.child(QUIANA, f"{first} Umber", **more)
    camp.says("Maggie Umber")

    await _run(camp)

    ((child, status, _),) = camp.pilars()
    assert (child, status) == (QUIANA, "resolved")


@pytest.mark.asyncio
async def test_two_children_of_that_name_leave_it_as_it_is() -> None:
    camp = _Summer()
    camp.child(QUIANA, "Quiana Voss")
    camp.child(NAMESAKE, "Quiana Voss", SECOND)
    camp.says("Quiana Voss")

    await _run(camp)

    assert len(camp.pilars()) == 2


@pytest.mark.asyncio
async def test_nobody_of_that_name_leaves_it_as_it_is() -> None:
    camp = _Summer()
    camp.child(QUIANA, "Quiana Huckaby")
    camp.says("Quiana Voss")

    await _run(camp)

    assert len(camp.pilars()) == 2


@pytest.mark.asyncio
async def test_a_child_who_is_not_enrolled_does_not_count() -> None:
    camp = _Summer()
    quiana = camp.child(QUIANA, "Quiana Voss")
    del camp.tables["attendees"][f"p{QUIANA} in {FIRST}"]
    camp.enroll(quiana, FIRST, status_id=16)
    camp.says("Quiana Voss")

    await _run(camp)

    assert len(camp.pilars()) == 2


@pytest.mark.asyncio
async def test_the_camper_herself_does_not_count() -> None:
    camp = _Summer()
    camp.says("Pilar Birdsong")

    await _run(camp)

    assert len(camp.requests()) == 2


@pytest.mark.asyncio
async def test_a_wish_to_be_kept_apart_is_read_the_same_way() -> None:
    camp = _Summer()
    camp.child(QUIANA, "Quiana Voss")
    camp.says("not Quiana Voss")

    await _run(camp)

    assert camp.pilars() == [(QUIANA, "resolved", "auto_resolved")]


def test_two_different_wishes_stay_two() -> None:
    requests = [
        ParsedRequest(
            raw_text="Quiana Voss",
            request_type=wish,
            target_name=name,
            age_preference=None,
            source_field="bunking_notes",
            confidence=0.95,
            csv_position=position,
            metadata={},
        )
        for position, (name, wish) in enumerate(
            [("Quiana", RequestType.BUNK_WITH), ("Voss", RequestType.NOT_BUNK_WITH)], start=1
        )
    ]
    quiana = Person(cm_id=QUIANA, first_name="Quiana", last_name="Voss")

    assert join_names_read_as_two(requests, "Quiana Voss", lambda *_: quiana) == requests


@pytest.mark.asyncio
async def test_three_words_that_fit_two_ways_are_left_alone() -> None:
    camp = _Summer()
    camp.child(QUIANA, "Quiana Voss")
    camp.child(TARIQ, "Voss Castellanos")
    camp.says("Quiana Voss Castellanos")

    await _run(camp)

    assert len(camp.pilars()) == 3


@pytest.mark.asyncio
async def test_the_rest_of_the_answer_counts_on_from_it() -> None:
    """The first wish still weighs most, and the next one is the second."""
    camp = _Summer()
    camp.child(QUIANA, "Quiana Voss")
    camp.child(TARIQ, "Tariq Castellanos")
    camp.says("Quiana Voss, Tariq")

    await _run(camp)

    rows = sorted(camp.requests().values(), key=lambda r: r["csv_position"])
    assert [(r["requestee_id"], r["csv_position"], r["is_first_requested"]) for r in rows] == [
        (QUIANA, 1, True),
        (TARIQ, 2, False),
    ]
    assert rows[0]["source_fragment"] == "Quiana Voss"


@pytest.mark.parametrize(
    ("text", "together"),
    [
        ("Quiana Voss", True),
        ("QUIANA VOSS!", True),
        ("(Quiana Voss)", True),
        ("Quiana\u00a0Voss", True),
        ("Quiana Voss. Quiana is her best friend", True),
        ("Quiana Voss and Voss", False),  # a Voss of his own, too
        ("Voss Quiana", False),
        ("Quiana-Voss", False),
        ("Quiana\tVoss", False),
        ("Quiana Voss-Huckaby", False),
        ("Quiana", False),
        ("", False),
    ],
)
def test_what_counts_as_side_by_side(text: str, together: bool) -> None:
    assert stand_side_by_side("Quiana", "Voss", text) is together
