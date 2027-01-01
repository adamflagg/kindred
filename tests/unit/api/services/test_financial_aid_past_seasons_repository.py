"""PastSeasonsRepository (kindred#3526): one family's rows across seasons, each read filtered to that family. Invented
people and figures."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from decimal import Decimal
from types import SimpleNamespace
from typing import Any

import pytest

from api.services.financial_aid_past_fees import FeeLine
from api.services.financial_aid_past_seasons_repository import PastSeasonsRepository
from api.services.financial_aid_past_seasons_service import AskRow, FeeRow, PersonRow, RegistrationRow

pytestmark = pytest.mark.asyncio

HOME, OTHER_HOME, PILAR = 9000001, 9000002, 1000001


class _Pb:
    """Answers each collection's rows and keeps every query."""

    def __init__(self, rows: Mapping[str, Sequence[Any]] | None = None) -> None:
        self.rows = rows or {}
        self.asked: list[dict[str, Any]] = []

    def collection(self, name: str) -> Any:
        def get_full_list(batch: int, query_params: dict[str, Any]) -> list[Any]:
            self.asked.append({"collection": name, **query_params})
            return list(self.rows.get(name, ()))

        return SimpleNamespace(get_full_list=get_full_list)

    def filters(self, name: str) -> list[str]:
        return [q["filter"] for q in self.asked if q["collection"] == name]


async def test_live_postings_and_links_are_read_once_for_every_season() -> None:
    pb = _Pb()
    repo = PastSeasonsRepository(pb)
    await repo.postings(2022, 2025, {OTHER_HOME, HOME})
    await repo.links(2022, 2025)
    assert pb.filters("aid_postings") == [
        "year >= 2022 && year <= 2025 && is_reversed = false && "
        f"(household_cm_id = {HOME} || household_cm_id = {OTHER_HOME})"
    ]
    assert pb.filters("aid_household_links") == ["year >= 2022 && year <= 2025"]


async def test_people_are_the_homes_own_and_those_named_by_the_name_they_go_by() -> None:
    row = SimpleNamespace(
        id="p1", year=2025, cm_id=PILAR, household_id=HOME, first_name="Pilar", preferred_name=" Pip ",
        last_name="Birdsong", birthdate="2012-03-01 00:00:00.000Z",
    )  # fmt: skip
    pb = _Pb({"persons": [row]})
    people = await PastSeasonsRepository(pb).people(2022, 2025, {HOME}, {PILAR})
    assert people == [PersonRow(2025, PILAR, HOME, "Pip", "Birdsong", "2012-03-01 00:00:00.000Z")]
    assert pb.filters("persons") == [f"year >= 2022 && year <= 2025 && (household_id = {HOME} || cm_id = {PILAR})"]


async def test_the_familys_rows_are_enrolled_registrations_live_fees_forms_and_the_sheet() -> None:
    pb = _Pb(
        {
            "attendees": [
                SimpleNamespace(id="a1", year=2025, person_id=PILAR, expand={"session": SimpleNamespace(cm_id=700002)}),
                SimpleNamespace(id="a2", year=2025, person_id=PILAR, expand={}),
            ],
            "financial_transactions": [
                SimpleNamespace(
                    id="t1", year=2025, household_cm_id=HOME, person_cm_id=PILAR, session_cm_id=700002,
                    description="Session 2", amount=6480.0, quantity=1,
                ),
            ],
            "financial_aid_applications": [
                SimpleNamespace(
                    id="f1", year=2025, person_id=PILAR, summer_amount_requested=3500, fc_amount_requested=0,
                    tbm_amount_requested=None,
                )
            ],
            "aid_reported_recipients": [
                SimpleNamespace(
                    id="r1", year=2025, person_cm_id=PILAR, household_cm_id=HOME, program="summer", source="camp",
                    funder="", amount=2200, sheet_tab="Aid", sheet_row=4, match="personal_id",
                )
            ],
        }
    )  # fmt: skip
    rows = await PastSeasonsRepository(pb).family(2022, 2025, {HOME}, {PILAR})
    assert rows.registrations == [RegistrationRow(2025, PILAR, 700002)]
    assert rows.fees == [FeeRow(2025, FeeLine(HOME, PILAR, 700002, "Session 2", Decimal("6480.00"), 1.0))]
    assert rows.asks == [AskRow(2025, PILAR, Decimal("3500.00"), Decimal("0.00"), Decimal("0.00"))]
    assert [(r.year, r.person_cm_id, r.amount) for r in rows.sheet] == [(2025, PILAR, Decimal("2200.00"))]
    seasons = "year >= 2022 && year <= 2025"
    assert pb.filters("attendees") == [
        f"{seasons} && status_id = 2 && retired_at = '' && session.cancelled_at = '' && (person_id = {PILAR})",
    ]
    assert pb.filters("financial_transactions") == [
        f"{seasons} && is_reversed = false && amount > 0 && (household_cm_id = {HOME} || person_cm_id = {PILAR})"
    ]
    assert pb.filters("financial_aid_applications") == [f"{seasons} && (person_id = {PILAR})"]
    assert pb.filters("aid_reported_recipients") == [f"{seasons} && (person_cm_id = {PILAR})"]


async def test_a_big_family_is_read_in_filters_pocketbase_takes_and_no_row_twice() -> None:
    """A row matching in two chunks (its home in one, its person in the other) is one row."""
    row = SimpleNamespace(
        id="t1", year=2025, household_cm_id=HOME, person_cm_id=PILAR, session_cm_id=0, description="Session 2",
        amount=100, quantity=1,
    )  # fmt: skip
    pb = _Pb({"financial_transactions": [row]})
    rows = await PastSeasonsRepository(pb).family(2022, 2025, {HOME}, set(range(PILAR, PILAR + 200)))
    assert len(rows.fees) == 1
    asked = pb.filters("financial_transactions")
    assert len(asked) > 1
    assert max(len(f) for f in asked) < 3500


async def test_nobody_reads_nothing() -> None:
    """A filter with no person in it would be the whole table."""
    pb = _Pb()
    repo = PastSeasonsRepository(pb)
    rows = await repo.family(2022, 2025, set(), set())
    assert (rows.registrations, rows.fees, rows.asks, rows.sheet) == ([], [], [], [])
    assert await repo.people(2022, 2025, set(), {0}) == []
    assert await repo.postings(2022, 2025, set()) == []
    assert pb.asked == []


async def test_every_season_of_sessions_and_links_between_them_is_read() -> None:
    """The lineage rule walks back through earlier seasons, so neither read names a year."""
    session, link = SimpleNamespace(id="s1"), SimpleNamespace(id="l1")
    pb = _Pb({"camp_sessions": [session], "session_lineages": [link]})
    found = await PastSeasonsRepository(pb).sessions()
    assert (list(found.sessions), list(found.lineages)) == ([session], [link])
    assert all("filter" not in q for q in pb.asked)
    assert {"parent_id", "retired_at", "start_date", "end_date"} <= set(pb.asked[0]["fields"].split(","))


async def test_a_last_name_typed_into_the_nickname_is_not_part_of_the_first_name() -> None:
    row = SimpleNamespace(
        id="p1", year=2025, cm_id=PILAR, household_id=HOME, first_name="Theodore", preferred_name="Teddy Winterbourne",
        last_name="Winterbourne", birthdate="",
    )  # fmt: skip
    (person,) = await PastSeasonsRepository(_Pb({"persons": [row]})).people(2022, 2025, {HOME}, {PILAR})
    assert (person.first_name, person.last_name) == ("Teddy", "Winterbourne")
