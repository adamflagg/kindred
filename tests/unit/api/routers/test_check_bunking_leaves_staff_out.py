"""Check Bunking's "no longer enrolled" line names campers who left, never the cabin's counselors.

CampMinder's cabin assignments carry the counselors, who are not enrolled in the session, so every one of them was
counted as a camper who had cancelled.

Fictional session, cabins and people, built in-test.
"""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from api.routers.validation import validate_bunking
from api.schemas import ValidateBunkingRequest

YEAR = 2026
SESSION = 9100002
CAMPER, CANCELLED, COUNSELOR = 5001, 5002, 8001


class FakePB:
    """One session with cabin B-3. Everyone in `in_cabin` has a cabin row; only `enrolled` are campers."""

    def __init__(self, in_cabin: list[int], enrolled: list[int], staff: list[int]) -> None:
        session = SimpleNamespace(id="s1", cm_id=SESSION, name="Session A", type="main", year=YEAR)
        cabin = SimpleNamespace(id="b3", cm_id=20003, name="B-3", gender="M")
        self.filters: dict[str, str] = {}
        self.rows: dict[str, list[Any]] = {
            "bunks": [cabin],
            "bunk_plans": [SimpleNamespace(id="p1", expand={"bunk": cabin, "session": session})],
            "attendees": [
                SimpleNamespace(id=f"at{cm}", person_id=cm, expand={"session": session, "person": None})
                for cm in enrolled
            ],
            "persons": [
                SimpleNamespace(
                    id=f"pe{cm}",
                    cm_id=cm,
                    first_name="Tariq",
                    last_name="Castellanos",
                    grade=6,
                    gender="M",
                    birthdate="2014-05-03",
                )
                for cm in enrolled
            ],
            "bunk_assignments": [
                SimpleNamespace(
                    id=f"as{cm}",
                    year=YEAR,
                    is_manual=False,
                    expand={"person": SimpleNamespace(cm_id=cm), "session": session, "bunk": cabin},
                )
                for cm in in_cabin
            ],
            "camp_sessions": [session],
            "staff": [SimpleNamespace(id=f"st{cm}", person_id=cm) for cm in staff],
            "bunk_requests": [],
        }

    def collection(self, name: str) -> Any:
        def get_full_list(batch: int | None = None, query_params: dict[str, Any] | None = None) -> list[Any]:
            self.filters[name] = (query_params or {}).get("filter", "")
            return list(self.rows.get(name, []))

        return SimpleNamespace(get_full_list=get_full_list)


async def check_bunking(pb: FakePB) -> dict[str, Any]:
    ctx = SimpleNamespace(
        session_pb_id="s1",
        session_cm_id=SESSION,
        session_name="Session A",
        session_type="main",
        year=YEAR,
        related_session_ids=[SESSION],
        session_pb_id_filter='session = "s1"',
        session_id_filter=f"session_id = {SESSION}",
    )
    with (
        patch("api.routers.validation.pb", pb),
        patch("api.routers.validation.build_session_context", AsyncMock(return_value=ctx)),
        patch("api.routers.validation.fetch_session_data_v2", AsyncMock(side_effect=RuntimeError("not under test"))),
        patch("api.routers.validation.load_session_lineages", AsyncMock(side_effect=RuntimeError("not under test"))),
        patch("api.routers.validation.fetch_prior_year_bunking", AsyncMock(return_value=[])),
    ):
        return await validate_bunking(ValidateBunkingRequest(session_cm_id=SESSION, year=YEAR), user=MagicMock())


def no_longer_enrolled(result: dict[str, Any]) -> list[tuple[int, list[str]]]:
    return [(i["details"]["count"], i["affected_ids"]) for i in result["issues"] if i["type"] == "stale_assignments"]


@pytest.mark.asyncio
async def test_a_counselor_is_not_a_camper_who_left() -> None:
    pb = FakePB(in_cabin=[CAMPER, COUNSELOR], enrolled=[CAMPER], staff=[COUNSELOR])

    assert no_longer_enrolled(await check_bunking(pb)) == []
    assert f"year = {YEAR}" in pb.filters["staff"], "last season's counselor may be this season's camper who left"


@pytest.mark.asyncio
async def test_a_camper_who_left_is_still_named_beside_the_counselors() -> None:
    pb = FakePB(in_cabin=[CAMPER, CANCELLED, COUNSELOR], enrolled=[CAMPER], staff=[COUNSELOR])

    assert no_longer_enrolled(await check_bunking(pb)) == [(1, [str(CANCELLED)])]


@pytest.mark.asyncio
async def test_someone_enrolled_who_also_works_at_camp_keeps_their_place() -> None:
    """A trainee can be in the staff list and enrolled. They are a camper here, so they stay counted as placed."""
    result = await check_bunking(FakePB(in_cabin=[CAMPER], enrolled=[CAMPER], staff=[CAMPER]))

    assert result["statistics"]["assigned_campers"] == 1
    assert result["statistics"]["unassigned_campers"] == 0


@pytest.mark.asyncio
async def test_a_keep_apart_from_a_counselor_is_still_checked() -> None:
    """Only the "no longer enrolled" count leaves the counselors out: a request still finds the cabin they sleep in."""
    pb = FakePB(in_cabin=[CAMPER, COUNSELOR], enrolled=[CAMPER], staff=[COUNSELOR])
    pb.rows["bunk_requests"] = [
        SimpleNamespace(
            id="r1",
            requester_id=CAMPER,
            requestee_id=COUNSELOR,
            request_type="not_bunk_with",
            status="resolved",
            session_id=SESSION,
            year=YEAR,
            source_field="bunk_request_form",
        )
    ]

    result = await check_bunking(pb)

    assert result["statistics"]["negative_request_violations"] == 1
    assert no_longer_enrolled(result) == []
