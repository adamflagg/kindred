"""Older and younger wishes look at the campers in the cabin, never at its counselors.

CampMinder's cabin assignments carry the counselors too, and a counselor's grade is stored as 0. Read as a bunkmate,
one made a "younger" wish met and an "older" wish not met in nearly every cabin. A bunkmate is someone enrolled in the
session, or in an all-gender session of the same board, which is also whom Check Bunking counts.

Fictional ids, built in-test.
"""

from __future__ import annotations

from typing import Any
from unittest.mock import MagicMock

import pytest
from pocketbase.models.record import Record

from api.constants.collections import ATTENDEES, BUNK_ASSIGNMENTS, BUNK_ASSIGNMENTS_DRAFT, BUNK_REQUESTS
from bunking.satisfaction.aggregate import session_satisfaction
from bunking.satisfaction.api_shape import SatisfactionResponse
from tests.fixtures.pb_projection import project

YEAR = 2026
SESSION, ALL_GENDER = 1000001, 1000002
SCENARIO = "scenarioabc1234"
CABIN = 10
ASKER, FRIEND, COUNSELOR = 1, 2, 90


def _assignment(cm_id: int, grade: int, bunk_cm_id: int = CABIN) -> dict[str, Any]:
    return {
        "id": f"a{cm_id:014d}",
        "person": f"p{cm_id:014d}",
        "bunk": f"b{bunk_cm_id:014d}",
        "expand": {"person": {"cm_id": cm_id, "grade": grade, "year": YEAR}, "bunk": {"cm_id": bunk_cm_id}},
    }


def _age_wish(target: str) -> dict[str, Any]:
    return {
        "id": "wish",
        "requester_id": ASKER,
        "requestee_id": 0,
        "request_type": "age_preference",
        "source_field": "bunk_request_form",
        "age_preference_target": target,
    }


class _PB:
    """Serves fixed rows per collection, projected as asked, and keeps every filter."""

    def __init__(self, rows: dict[str, list[dict[str, Any]]]) -> None:
        self._rows = rows
        self.filters: dict[str, str] = {}

    def collection(self, name: str) -> MagicMock:
        def get_full_list(batch: int = 100, query_params: dict[str, Any] | None = None) -> list[Record]:
            params = query_params or {}
            self.filters[name] = params["filter"]
            return [Record(project(row, params.get("fields"))) for row in self._rows.get(name, [])]

        coll = MagicMock()
        coll.get_full_list.side_effect = get_full_list
        return coll


def _answer(
    target: str, assignments: list[dict[str, Any]], enrolled: list[int], scenario: str | None = None
) -> tuple[SatisfactionResponse, _PB]:
    pb = _PB(
        {
            BUNK_ASSIGNMENTS_DRAFT if scenario else BUNK_ASSIGNMENTS: assignments,
            BUNK_REQUESTS: [_age_wish(target)],
            ATTENDEES: [{"id": f"t{cm_id:014d}", "person_id": cm_id} for cm_id in enrolled],
        }
    )
    return session_satisfaction([SESSION, ALL_GENDER], YEAR, scenario, pb), pb


def _wish(resp: SatisfactionResponse) -> tuple[bool, str | None]:
    (status,) = resp.campers[ASKER].per_request
    return status.satisfied, status.detail


@pytest.mark.parametrize("scenario", [None, SCENARIO])
@pytest.mark.parametrize(
    ("target", "friend_grade", "met", "detail"),
    [
        ("older", 5, True, "All bunkmates are same grade (5)"),
        ("older", 4, False, "Has younger bunkmates (grade 4) - conflicts with 'prefer older'"),
        ("younger", 6, False, "Has older bunkmates (grade 6) - conflicts with 'prefer younger'"),
        ("younger", 5, True, "All bunkmates are same grade (5)"),
    ],
)
def test_a_counselor_is_not_a_very_young_bunkmate(
    scenario: str | None, target: str, friend_grade: int, met: bool, detail: str
) -> None:
    cabin = [_assignment(ASKER, 5), _assignment(FRIEND, friend_grade), _assignment(COUNSELOR, 0)]

    resp, _ = _answer(target, cabin, enrolled=[ASKER, FRIEND], scenario=scenario)

    assert _wish(resp) == (met, detail)


def test_counselors_alone_are_no_bunkmates_at_all() -> None:
    resp, _ = _answer("younger", [_assignment(ASKER, 5), _assignment(COUNSELOR, 0)], enrolled=[ASKER])

    assert _wish(resp) == (False, "No bunkmates yet")


def test_an_enrolled_kindergartner_still_counts_as_younger() -> None:
    """Grade 0 is also kindergarten: enrollment decides who is a camper, not the grade."""
    resp, _ = _answer("younger", [_assignment(ASKER, 1), _assignment(FRIEND, 0)], enrolled=[ASKER, FRIEND])

    assert _wish(resp) == (True, "Has younger bunkmates (down to grade 0)")


def test_enrollment_is_read_for_the_whole_board_and_only_live_enrolled_rows() -> None:
    _, pb = _answer("older", [_assignment(ASKER, 5)], enrolled=[ASKER])

    sent = pb.filters[ATTENDEES]
    for part in (
        f"session.cm_id = {SESSION}",
        f"session.cm_id = {ALL_GENDER}",
        f"year = {YEAR}",
        "status_id = 2",
        "retired_at = ''",
    ):
        assert part in sent
