"""#3156: Today's This week > Awards is the development headline's own count, at the week's boundaries (owner,
2026-12-11: "we should in fact DRY this up"). So a cancelled aided registration, a $0 award and an outside grant on
a camper who did not attend add nothing to the week, exactly as they add nothing to the headline. Fictional only."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

import pytest

from api.schemas.financial_aid_grants import GrantsResponse
from api.schemas.financial_aid_reports import DatedColumn
from api.services.financial_aid_development_repository import PersonRecord
from api.services.financial_aid_development_service import FinancialAidDevelopmentService
from api.services.financial_aid_grants_register import RegisterRow
from api.services.financial_aid_today_week import TodayWeekService
from bunking.financial_aid.decisions.rounds import DecisionEvent
from tests.unit.api.services.decisions_fakes import FakeDecisionsStore, FakeRules, approved, grant_row, seed_request
from tests.unit.api.services.development_fakes import FakeDevelopmentStore, went
from tests.unit.api.services.financial_aid_fakes import YEAR, intake_rules
from tests.unit.api.services.reports_fakes import FakeReportsStore, posted, report_season

pytestmark = pytest.mark.asyncio

NOW = datetime(2027, 4, 1, 17, 0, tzinfo=UTC)  # Thursday; this week began Monday March 29
SUNDAY = date(2027, 3, 28)  # the day before this week
AVA, NOAH = "reqava000000001", "reqnoah00000001"
EMMA_P, LIAM_P, AVA_P, NOAH_P = 1000011, 1000021, 1000031, 1000041


class _Grants:
    def __init__(self, register: list[RegisterRow]) -> None:
        self.register = register

    async def read_with_rows(self, year: int) -> tuple[GrantsResponse, list[RegisterRow]]:
        empty = GrantsResponse(year=year, grants=[], needs_camper=[], unmapped=[], waiting=[], expected=[])
        return empty, self.register

    async def register_rows(self, year: int) -> Sequence[RegisterRow]:
        return self.register if year == YEAR else []

    async def fund_names(self) -> dict[str, str]:
        return {"regional_fund": "Regional Fund"}


def _season() -> FakeDecisionsStore:
    """Emma posted March 9 (an earlier week). This week: Ava is posted, Noah is posted but cancelled his registration,
    and Liam's Round 1 is posted at $0."""
    store = report_season()
    seed_request(store, AVA, household=1000003, person=AVA_P, session=1000101)
    seed_request(store, NOAH, household=1000004, person=NOAH_P, session=1000101)
    this_week = date(2027, 3, 30)
    store.events.append(posted("ev0000000000002", AVA, 1, "900", 2, on=this_week))
    store.events.append(posted("ev0000000000003", NOAH, 1, "900", 2, on=this_week))
    store.events.append(posted("ev0000000000004", "reqliam00000001", 1, "0", 3, on=this_week))
    return store


def _development(*, family_camp: bool = False) -> FakeDevelopmentStore:
    family = (
        [went(p, 1000005, 1000201, session_type="family", start=date(2027, 5, 28)) for p in (1000051, 1000052)]
        if family_camp
        else []
    )
    return FakeDevelopmentStore(
        registrations=[
            *family,
            went(EMMA_P, 1000001),
            went(LIAM_P, 1000002),
            went(AVA_P, 1000003, registered_on=date(2027, 1, 5)),
            went(NOAH_P, 1000004, status=32, changed_on=date(2027, 3, 31)),
        ],
        people=[PersonRecord(p, h, None, "", "") for p, h in ((EMMA_P, 1000001), (LIAM_P, 1000002), (AVA_P, 1000003))],
    )


def _services(
    register: list[RegisterRow], *, family_camp: bool = False, store: FakeDecisionsStore | None = None
) -> tuple[TodayWeekService, FinancialAidDevelopmentService]:
    store, grants = store if store is not None else _season(), _Grants(register)
    rules = FakeRules(approved(intake_rules()))
    headline = FinancialAidDevelopmentService(
        store, rules, grants.register_rows, _development(family_camp=family_camp), FakeReportsStore(), clock=lambda: NOW
    )
    week = TodayWeekService(store=store, grants=grants, pricing=rules, clock=lambda: NOW, awards=headline.awards_by_day)
    return week, headline


async def _headline_awards(headline: FinancialAidDevelopmentService, column: DatedColumn | None = None) -> int:
    out = await headline.development(YEAR, column=column)
    index = len(out.columns) - 1
    row = next(r for r in out.rows if r.key == "awards" and r.group is None)
    value = row.values[index]
    assert value is not None
    return int(value)


async def _week_awards(week: TodayWeekService) -> tuple[float, float]:
    out = await week.read(YEAR, casework=False, finance=False, development=True)
    figure = next(f for f in (out.development or []) if f.key == "awards")
    return figure.value, figure.previous


async def test_the_week_card_gains_what_the_headline_gained() -> None:
    """The same moment, the same count: the card's figure is the headline today minus the headline at the end of last
    Sunday. Ava's award counts; Noah's cancelled registration and Liam's $0 post do not."""
    week, headline = _services([])
    now = await _headline_awards(headline)
    before = await _headline_awards(headline, DatedColumn(season=YEAR, as_of=SUNDAY))
    value, _ = await _week_awards(week)
    assert value == now - before == 1


async def test_an_outside_grant_on_a_camper_who_did_not_attend_is_no_award() -> None:
    """The headline's attendance gate also drops outside grants: a grant on Noah, who cancelled, is no award."""
    on_noah = replace(
        grant_row(NOAH, "300"),
        person_cm_id=NOAH_P,
        household_cm_id=1000004,
        recorded_on="2027-03-31",
        recorded_at=datetime(2027, 3, 31, 17, 0, tzinfo=UTC),
        transaction_cm_id=9002,
    )
    week, headline = _services([on_noah])
    assert (await _week_awards(week))[0] == await _headline_awards(headline) - await _headline_awards(
        headline, DatedColumn(season=YEAR, as_of=SUNDAY)
    )
    assert (await _week_awards(week))[0] == 1


async def test_the_card_reads_no_family_data_from_development() -> None:
    """The headline count crosses to the week read as numbers only."""
    week, _ = _services([])
    out = await week.read(YEAR, casework=False, finance=False, development=True)
    assert "1000003" not in out.model_dump_json()


async def test_a_family_camp_household_is_one_award_however_many_of_its_people_are_granted() -> None:
    """The headline counts a Family Camp group by household, not by person: two members granted on one Family Camp
    session this week are one award, on the card as on the headline."""
    members = [
        replace(
            grant_row(AVA, "200"),
            household_cm_id=1000005,
            person_cm_id=person,
            session_cm_id=1000201,
            program_family="family_camp",
            recorded_on="2027-03-31",
            recorded_at=datetime(2027, 3, 31, 17, 0, tzinfo=UTC),
            transaction_cm_id=9100 + person,
        )
        for person in (1000051, 1000052)
    ]
    week, headline = _services(members, family_camp=True)
    expected = await _headline_awards(headline) - await _headline_awards(
        headline, DatedColumn(season=YEAR, as_of=SUNDAY)
    )
    assert (await _week_awards(week))[0] == expected == 2  # Ava's, and the one household's


async def test_a_converted_round_1_match_lock_is_gained_in_the_week_of_its_campminder_day() -> None:
    """Owner 12-17: a converted Round 1 (not ticked Posted) holds only a match lock, which counts as posted money. Its
    award is dated by the lock's CampMinder day, so it shows as gained that week, not as long-standing (date.min)."""
    store = _season()
    store.events = [e for e in store.events if e.request_id != "reqemma00000001"]
    lock_day = date(2027, 3, 31)  # this week (Monday March 29 on)
    event = posted("ev0000000000009", "reqemma00000001", 1, "500", 2, on=lock_day)
    recorded = DecisionEvent(
        id="ev0000000000008",
        request_id="reqemma00000001",
        round=1,
        kind="match",
        created=event.created - timedelta(days=1),
        amount=Decimal(500),
        snapshot={"fund": "riverbend_match", "source": "staff"},
    )
    lock = {**(event.snapshot or {}), "match": "500", "match_fund": "riverbend_match", "regular_open": True}
    store.events += [recorded, replace(event, snapshot=lock)]
    week, headline = _services([], store=store)
    now = await _headline_awards(headline)
    before = await _headline_awards(headline, DatedColumn(season=YEAR, as_of=SUNDAY))
    assert (await _week_awards(week))[0] == now - before == 2  # Ava's, and Emma's converted lock
