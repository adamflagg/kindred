"""Staff write in a bunking note more than once, and CampMinder often shows the newest line on top. The reader takes the
last line for the newest, so the lines go to it oldest first. What no date can settle is not settled by the place in the
note: both requests stay (owner, 2027-01-01).

The runs are real ones over an in-memory PocketBase. Only the AI's reading is made up, by the prompt's own rule: of two
lines that say the opposite about one child, the earlier is superseded.
"""

from collections.abc import Iterator
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest

from bunking.sync.bunk_request_processor.core.models import ParsedRequest, ParseRequest, ParseResult, RequestType
from bunking.sync.bunk_request_processor.services.phase1_parse_service import Phase1ParseService
from bunking.sync.bunk_request_processor.services.staff_note_parser import oldest_first, parse_multi_staff_notes

from .test_changed_answers import MODULE, TARIQ_CASTELLANOS, _no_ai  # noqa: F401 -- autouse here too
from .test_first_name_alone_waits import QUIANA, _Summer
from .test_friend_in_second_session import _run

NOTE, FORM = "bunking_notes", "bunk_request_form"
APRIL, JUNE, JULY = "(Apr  7 2026  9:05AM)", "(Jun 12 2026  1:20PM)", "(Jul  3 2026 11:45AM)"
APART, WITH = "not Quiana Voss", "Quiana Voss"


@pytest.fixture
def read(request: pytest.FixtureRequest) -> Iterator[list[ParseRequest]]:
    """What the AI was given. With `unsure` as the parameter it supersedes nothing."""
    unsure = getattr(request, "param", None) == "unsure"
    given: list[ParseRequest] = []

    async def batch_parse(_: Any, requests: list[ParseRequest], *__: Any) -> list[ParseResult]:
        results = []
        for asked in requests:
            given.append(asked)
            lines = asked.request_text.split(" | ")
            names = [line.removeprefix("not ") for line in lines]
            parsed = [
                ParsedRequest(
                    raw_text=asked.request_text,
                    request_type=RequestType.NOT_BUNK_WITH if line.startswith("not ") else RequestType.BUNK_WITH,
                    target_name=name,
                    age_preference=None,
                    source_field=asked.field_name,
                    confidence=0.95,
                    csv_position=place + 1,
                    metadata={},
                    is_superseded=not unsure and name in names[place + 1 :],
                )
                for place, (line, name) in enumerate(zip(lines, names, strict=True))
            ]
            results.append(ParseResult(parsed_requests=parsed, is_valid=True, parse_request=asked))
        return results

    with (
        patch.object(Phase1ParseService, "batch_parse", batch_parse),
        patch(f"{MODULE}.check_ai_model", AsyncMock(return_value=None)),
    ):
        yield given


def _camp(note: str, field: str = NOTE) -> _Summer:
    camp = _Summer()
    camp.child(QUIANA, "Quiana Voss")
    camp.child(TARIQ_CASTELLANOS, "Tariq Castellanos")
    camp.says(note, field=field)
    return camp


def _asked(camp: _Summer) -> set[tuple[int, str, str]]:
    return {(r["requestee_id"], r["request_type"], r["status"]) for r in camp.shown()}


@pytest.mark.asyncio
@pytest.mark.parametrize("newest_on_top", [True, False])
@pytest.mark.parametrize(
    ("april", "june", "kind"), [(APART, WITH, "bunk_with"), (WITH, APART, "not_bunk_with")], ids=["now ok", "now apart"]
)
async def test_the_newest_line_counts_wherever_it_stands(
    read: list[ParseRequest], newest_on_top: bool, april: str, june: str, kind: str
) -> None:
    lines = [f"{april} MORGAN CHEN {APRIL}", f"{june} RILEY CHEN {JUNE}"]
    camp = _camp("\n".join(reversed(lines) if newest_on_top else lines))

    await _run(camp)

    assert [asked.request_text for asked in read] == [f"{april} | {june}"]
    assert _asked(camp) == {(QUIANA, kind, "resolved")}


@pytest.mark.asyncio
async def test_lines_in_no_order_are_sorted_and_the_last_to_write_is_the_newest(read: list[ParseRequest]) -> None:
    camp = _camp(f"{APART} MORGAN CHEN {JUNE}\n{WITH} RILEY CHEN {JULY}\nTariq Castellanos AVERY CHEN {APRIL}")

    await _run(camp)

    assert [asked.request_text for asked in read] == [f"Tariq Castellanos | {APART} | {WITH}"]
    assert _asked(camp) == {(QUIANA, "bunk_with", "resolved"), (TARIQ_CASTELLANOS, "bunk_with", "resolved")}
    staff = read[0].staff_metadata
    assert staff
    assert staff["staff_name"] == "Riley Chen"
    assert [entry["staff"] for entry in staff["all_staff"]] == ["Avery Chen", "Morgan Chen", "Riley Chen"]


@pytest.mark.asyncio
async def test_one_line_without_a_date_leaves_the_order_alone(read: list[ParseRequest]) -> None:
    """It may belong to the line above or below it, so nobody can say where it goes."""
    camp = _camp(f"{WITH} RILEY CHEN {JUNE}\nTariq Castellanos\n{APART} MORGAN CHEN {APRIL}")

    await _run(camp)

    assert [asked.request_text for asked in read] == [f"{WITH} | Tariq Castellanos | {APART}"]


@pytest.mark.asyncio
@pytest.mark.parametrize("field", [NOTE, "internal_notes"])
@pytest.mark.parametrize("read", ["unsure"], indirect=True)
@pytest.mark.parametrize("lines", [(APART, WITH), (WITH, APART)], ids=["apart first", "with first"])
async def test_with_and_apart_both_stay_when_nothing_says_which_is_newer(
    read: list[ParseRequest], lines: tuple[str, str], field: str
) -> None:
    camp = _camp(" | ".join(lines), field)

    await _run(camp)

    assert _asked(camp) == {(QUIANA, "bunk_with", "resolved"), (QUIANA, "not_bunk_with", "resolved")}


@pytest.mark.parametrize(
    ("note", "order"),
    [
        (f"one MORGAN CHEN {APRIL}", ["one"]),
        (f"b MORGAN CHEN {JUNE}\na RILEY CHEN {APRIL}", ["a", "b"]),
        (f"a MORGAN CHEN {APRIL}\nb RILEY CHEN {JUNE}", ["a", "b"]),
        (f"a MORGAN CHEN {JUNE}\nb RILEY CHEN {JUNE}", ["a", "b"]),
        ("b MORGAN CHEN (June 2 2026 12:10PM)\na RILEY CHEN (Jun 2 2026 12:10AM)", ["a", "b"]),
        (f"b MORGAN CHEN {JUNE}\na RILEY CHEN (Feb 30 2026 9:05AM)", ["b", "a"]),
        (f"b MORGAN CHEN {JUNE}\na RILEY CHEN (spring 2026)", ["b", "a"]),
        ("b\na", ["b", "a"]),
        ("", []),
    ],
    ids=["one line", "newest on top", "oldest on top", "same minute", "noon and midnight", "no such day", "no day"]
    + ["no dates", "empty"],
)
def test_oldest_first(note: str, order: list[str]) -> None:
    """Only when every line has a date that can be read."""
    assert [line["content"] for line in oldest_first(parse_multi_staff_notes(note))] == order
