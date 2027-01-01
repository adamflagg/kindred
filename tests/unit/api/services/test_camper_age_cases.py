"""One camper has one age on one day: Check Bunking and Optimize side by side, over the rows the camper card's own test
reads too (`tests/fixtures/camper_age_cases.json`, `frontend/src/utils/displayAge.test.ts`).

Owner rulings 2026-09-24 and 2027-01-01: this season and a coming one show the age today, a past season the age on the
first day of the camper's session, whatever today is.
"""

from __future__ import annotations

import json
import logging
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from api.routers.validation import validate_bunking
from api.schemas import ValidateBunkingRequest
from api.services.data_fetcher import prepare_direct_solver_input
from bunking.camp_time import CAMP_TZ
from bunking.models_v2 import DirectPerson

CASES = json.loads((Path(__file__).parents[3] / "fixtures" / "camper_age_cases.json").read_text())["cases"]
SESSION = 9100002
SECOND_SESSION = 9100003

each_day = pytest.mark.parametrize("case", CASES, ids=[case["why"] for case in CASES])


@contextmanager
def clock(day: str) -> Iterator[None]:
    """One minute before midnight at camp on `day`, when it is already tomorrow in UTC."""
    now = datetime.fromisoformat(f"{day}T23:59:00").replace(tzinfo=CAMP_TZ)
    with patch("bunking.camp_time._utcnow", return_value=now):
        yield


def enrolled(cm_id: int, starts: str, born: str, *, session: int = SESSION) -> SimpleNamespace:
    """An attendee row as PocketBase sends it, its session expanded: both dates carry a time."""
    return SimpleNamespace(
        id=f"att{cm_id}-{session}",
        person_id=cm_id,
        expand={
            "session": SimpleNamespace(
                cm_id=session, session_type="main", start_date=f"{starts} 07:00:00.000Z" if starts else ""
            ),
            "person": SimpleNamespace(
                id=f"per{cm_id}",
                cm_id=cm_id,
                first_name="Pilar",
                last_name="Birdsong",
                grade=5,
                gender="F",
                birthdate=f"{born} 00:00:00.000Z" if born else "",
            ),
        },
    )


def optimize_people(season: int, *attendees: SimpleNamespace) -> list[DirectPerson]:
    """The campers Optimize is handed."""
    return prepare_direct_solver_input(list(attendees), [], [], [], [], year=season).persons


async def check_bunking_ages(season: int, *attendees: SimpleNamespace) -> list[float | None]:
    """The ages Check Bunking hands its checks."""
    people = {a.person_id: a.expand["person"] for a in attendees}
    rows: dict[str, list[Any]] = {"attendees": list(attendees), "persons": list(people.values())}
    pb = SimpleNamespace(
        collection=lambda name: SimpleNamespace(
            get_full_list=lambda batch=None, query_params=None: list(rows.get(name, []))
        )
    )
    context = SimpleNamespace(
        session_pb_id="sess00000000001",
        session_cm_id=SESSION,
        session_name="Session A",
        session_type="main",
        year=season,
        related_session_ids=[SESSION],
        session_pb_id_filter='session = "sess00000000001"',
        session_relation_filter='session = "sess00000000001"',
        session_id_filter=f"session_id = {SESSION}",
    )
    with (
        patch("api.routers.validation.pb", pb),
        patch("api.routers.validation.build_session_context", AsyncMock(return_value=context)),
        patch("api.routers.validation.fetch_session_data_v2", AsyncMock(side_effect=RuntimeError("not under test"))),
        patch("api.routers.validation.load_session_lineages", AsyncMock(side_effect=RuntimeError("not under test"))),
        patch("api.routers.validation.fetch_prior_year_bunking", AsyncMock(return_value=[])),
        patch("api.routers.validation.BunkingValidator") as validator,
    ):
        validator.return_value.validate_bunking.return_value = MagicMock(model_dump=lambda: {})
        await validate_bunking(ValidateBunkingRequest(session_cm_id=SESSION, year=season), user=MagicMock())
    return [person.age for person in validator.return_value.validate_bunking.call_args.kwargs["persons"]]


@each_day
def test_optimize(case: dict[str, Any]) -> None:
    with clock(case["today"]):
        (person,) = optimize_people(case["season"], enrolled(5001, case["starts"], case["born"]))
        assert person.age == (None if case["age"] is None else pytest.approx(case["age"]))


@each_day
@pytest.mark.asyncio
async def test_check_bunking(case: dict[str, Any]) -> None:
    with clock(case["today"]):
        ages = await check_bunking_ages(case["season"], enrolled(5001, case["starts"], case["born"]))
    assert ages == [None if case["age"] is None else pytest.approx(case["age"])]


@pytest.mark.asyncio
async def test_each_camper_of_a_past_board_is_read_on_their_own_sessions_first_day() -> None:
    """A board holds its all-gender session too, and a camper's two rows there count once, by the first."""
    rows = [
        enrolled(5001, "2026-06-20", "2015-07-01"),
        enrolled(5002, "2026-07-05", "2015-07-01", session=SECOND_SESSION),
        enrolled(5001, "2026-07-05", "2015-07-01", session=SECOND_SESSION),
    ]
    with clock("2027-01-01"):
        ages = [person.age for person in optimize_people(2026, *rows)]
        assert ages == [pytest.approx(10.11), pytest.approx(11.0)]
        assert await check_bunking_ages(2026, *rows) == ages


@pytest.mark.asyncio
async def test_a_past_session_with_no_first_day_keeps_todays_age() -> None:
    row = enrolled(5001, "", "2016-06-10")
    with clock("2027-01-01"):
        (person,) = optimize_people(2026, row)
        assert person.age == pytest.approx(10.06)
        assert await check_bunking_ages(2026, row) == [person.age]


def test_an_unreadable_birthdate_is_logged_once_however_often_optimize_reads_the_age(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """The age checks read it for every cabin: one bad row must not fill the log of a run."""
    (person,) = optimize_people(2027, enrolled(5001, "2027-06-20", "not-a-date"))
    with caplog.at_level(logging.ERROR, logger="bunking.camper_age"):
        assert [person.age for _ in range(3)] == [None, None, None]
    assert [r.name for r in caplog.records if r.levelno >= logging.ERROR] == ["bunking.camper_age"]
