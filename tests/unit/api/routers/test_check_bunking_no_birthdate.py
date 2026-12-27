"""Check Bunking and a camper with no birthdate, from the stored rows to the result.

Such a camper used to read as age 0, so their cabin was flagged for an age spread of ten years or more. The age
checks leave them out, and the camper is listed as something to fix in CampMinder (owner, 2026-12-23).

Fictional session, cabins and campers, built in-test.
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


class FakePB:
    """One session with cabin B-3; `campers` is {cm_id: (first name, last name, birthdate, cabin cm_id or None)}."""

    def __init__(self, campers: dict[int, tuple[str, str, str, int | None]]) -> None:
        session = SimpleNamespace(id="s1", cm_id=SESSION, name="Session A", type="main", year=YEAR)
        cabin = SimpleNamespace(id="b3", cm_id=20003, name="B-3", gender="M")
        self.rows: dict[str, list[Any]] = {
            "bunks": [cabin],
            "bunk_plans": [SimpleNamespace(id="p1", expand={"bunk": cabin, "session": session})],
            "attendees": [
                SimpleNamespace(id=f"at{cm}", person_id=cm, expand={"session": session, "person": None})
                for cm in campers
            ],
            "persons": [
                SimpleNamespace(
                    id=f"pe{cm}", cm_id=cm, first_name=first, last_name=last, grade=6, gender="M", birthdate=birthdate
                )
                for cm, (first, last, birthdate, _) in campers.items()
            ],
            "bunk_assignments": [
                SimpleNamespace(
                    id=f"as{cm}",
                    year=YEAR,
                    is_manual=False,
                    expand={"person": SimpleNamespace(cm_id=cm), "session": session, "bunk": cabin},
                )
                for cm, (_, _, _, cabin_cm_id) in campers.items()
                if cabin_cm_id
            ],
            "camp_sessions": [session],
        }

    def collection(self, name: str) -> Any:
        return SimpleNamespace(get_full_list=lambda batch=None, query_params=None: list(self.rows.get(name, [])))


async def check_bunking(campers: dict[int, tuple[str, str, str, int | None]]) -> list[dict[str, Any]]:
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
        patch("api.routers.validation.pb", FakePB(campers)),
        patch("api.routers.validation.build_session_context", AsyncMock(return_value=ctx)),
        patch("api.routers.validation.fetch_session_data_v2", AsyncMock(side_effect=RuntimeError("not under test"))),
        patch("api.routers.validation.load_session_lineages", AsyncMock(side_effect=RuntimeError("not under test"))),
        patch("api.routers.validation.fetch_prior_year_bunking", AsyncMock(return_value=[])),
    ):
        result = await validate_bunking(ValidateBunkingRequest(session_cm_id=SESSION, year=YEAR), user=MagicMock())
    issues: list[dict[str, Any]] = result["issues"]
    return issues


@pytest.mark.asyncio
@pytest.mark.parametrize("birthdate", ["", "not a date"])
async def test_a_camper_with_no_readable_birthdate_is_listed_and_does_not_flag_their_cabin(birthdate: str) -> None:
    issues = await check_bunking(
        {
            5001: ("Tariq", "Castellanos", "2014-05-03", 20003),
            5002: ("Jasper", "Delacroix", "2014-09-12", 20003),
            5003: ("Cedric", "Lomax", birthdate, 20003),
        }
    )

    assert [i["message"] for i in issues if i["type"] == "age_spread_warning"] == []
    assert [
        (i["details"]["person_name"], i["details"]["bunk_name"]) for i in issues if i["type"] == "missing_birthdate"
    ] == [("Cedric Lomax", "B-3")]


@pytest.mark.asyncio
async def test_the_rest_of_the_cabin_is_still_checked() -> None:
    """Two campers three years apart are flagged for their own spread, not for the missing birthdate."""
    issues = await check_bunking(
        {
            5001: ("Tariq", "Castellanos", "2012-05-03", 20003),
            5002: ("Jasper", "Delacroix", "2015-05-03", 20003),
            5003: ("Cedric", "Lomax", "", 20003),
        }
    )

    assert [i["details"]["age_spread_months"] for i in issues if i["type"] == "age_spread_warning"] == [36]
