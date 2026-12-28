"""A new scenario made from CampMinder's cabins takes the campers along, not the counselors.

A scenario is where staff try out places for campers. The nightly clean-up removes a draft row of somebody not enrolled
(`stranded_assignment_cleanup.go`), so a copied counselor sat in the cabin for a day and then went.

Fictional ids, built in-test.
"""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock

import pytest

from api.services.summer_scenario_write_service import SummerScenarioWriteService

YEAR = 2026
SESSION, ALL_GENDER = 9100002, 9100003
CAMPER, SECOND, COUNSELOR = 5001, 5002, 8001


class FakePB:
    def __init__(self, enrolled: list[int]) -> None:
        self.created: list[dict[str, Any]] = []
        self.filters: dict[str, str] = {}
        session = SimpleNamespace(cm_id=SESSION)
        rows = [
            SimpleNamespace(
                id=f"a{cm}",
                person=f"pb{cm}",
                bunk="b3",
                session="s1",
                year=YEAR,
                expand={"person": SimpleNamespace(cm_id=cm), "session": session, "bunk": SimpleNamespace(cm_id=20003)},
            )
            for cm in (CAMPER, SECOND, COUNSELOR)
        ]
        self.rows: dict[str, list[Any]] = {
            "bunk_assignments": rows,
            "bunk_assignments_draft": rows,
            "attendees": [SimpleNamespace(person_id=cm) for cm in enrolled],
        }

    def collection(self, name: str) -> Any:
        def get_full_list(batch: int = 100, query_params: dict[str, Any] | None = None) -> list[Any]:
            self.filters[name] = (query_params or {})["filter"]
            return list(self.rows.get(name, []))

        return SimpleNamespace(get_full_list=get_full_list, create=self.created.append)


async def seed(pb: Any, *, from_scenario: str | None = None) -> list[str]:
    ctx: Any = SimpleNamespace(
        year=YEAR,
        session_relation_filter=f"session.cm_id = {SESSION} || session.cm_id = {ALL_GENDER}",
        id_cache=SimpleNamespace(
            get_person_pb_id=AsyncMock(side_effect=lambda cm: f"pb{cm}"),
            get_bunk_pb_id=AsyncMock(return_value="b3"),
            get_session_pb_id=AsyncMock(return_value="s1"),
            get_bunk_plan_id=AsyncMock(return_value="plan1"),
        ),
    )
    request: Any = SimpleNamespace(copy_from_scenario=from_scenario, should_copy_from_production=not from_scenario)
    await SummerScenarioWriteService(pb).seed_summer_scenario(request, ctx, "scn_new")
    return [row["person"] for row in pb.created]


@pytest.mark.asyncio
async def test_a_copy_of_campminders_cabins_leaves_the_counselors_out() -> None:
    pb = FakePB(enrolled=[CAMPER, SECOND])

    assert await seed(pb) == [f"pb{CAMPER}", f"pb{SECOND}"]
    # The whole board counts, so somebody enrolled only in the all-gender session keeps their row.
    for part in (f"session.cm_id = {SESSION}", f"session.cm_id = {ALL_GENDER}", "status_id = 2", "retired_at = ''"):
        assert part in pb.filters["attendees"]


@pytest.mark.asyncio
async def test_a_copy_of_a_scenario_is_still_the_whole_scenario() -> None:
    pb = FakePB(enrolled=[CAMPER])

    assert await seed(pb, from_scenario="scn_old") == [f"pb{CAMPER}", f"pb{SECOND}", f"pb{COUNSELOR}"]
