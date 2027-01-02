"""Forecast's Weekend and Bay Area programs (#3696): their own rows, units and totals, never in a summer number.

- Enrolled, by the day enrolled, in every season (docs/architecture/analytics-counting-rules.md).
- "Last year" is the same number of days after each program's own sign-ups opened (owner, 2026-12-23).
"""

from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field, replace
from datetime import date
from decimal import Decimal
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock

import pytest

from api.schemas.forecast import (
    ForecastProgramSection,
    ForecastProgramsResponse,
    ForecastResponse,
    ProgramForecast,
    SessionForecast,
)
from api.schemas.not_compared import ApartSession, NotCompared
from api.services.forecast_programs import ForecastProgramsService
from api.services.metrics_repository import FamilyRate
from bunking.session_lineage import LineageRow
from tests.unit.api.conftest import create_mock_session, wire_session_lineages

ENROLLED, APPLIED, WAITLISTED, CANCELLED, INCOMPLETE = 2, 4, 8, 32, 512
STATUS = {2: "enrolled", 4: "applied", 8: "waitlisted", 32: "cancelled", 512: "incomplete"}
TODAY = date(2026, 11, 23)  # 20 days after 2027's priority date
# Twenty days into 2026's own season is Dec 2; Open comes after it in 2026 and before it in 2027
OPENINGS = {
    2027: {"priority_reg_date": "2026-11-03", "early_reg_date": "2026-11-10", "open_reg_date": "2026-11-17"},
    2026: {"priority_reg_date": "2025-11-12", "early_reg_date": "2025-11-18", "open_reg_date": "2025-12-04"},
    2025: {"priority_reg_date": "2024-11-12", "early_reg_date": "2024-11-18", "open_reg_date": "2024-12-04"},
}

CAMP_SESSION, FC1, FC2, FC7, ALONE_1, WEEKEND, RETREAT = 1001, 4001, 4002, 4007, 4101, 5001, 6001
YEAR_ONE, YEAR_TWO, HEBREW_1, HEBREW_2 = 7001, 7002, 8001, 8002
Session = tuple[int, str, str, str, str]


def _sessions(year: int, *specs: Session, parents: Mapping[int, int] | None = None) -> dict[int, Any]:
    return {
        sid: create_mock_session(
            sid,
            name,
            year=year,
            session_type=kind,
            start_date=f"{year}-{start}",
            end_date=f"{year}-{end}",
            parent_id=(parents or {}).get(sid),
        )
        for sid, name, kind, start, end in specs
    }


SUMMER: Session = (CAMP_SESSION, "Session 1", "main", "06-15", "07-05")
FAMILY_1: Session = (FC1, "Family Camp 1: Memorial Day", "family", "05-28", "05-31")
FAMILY_2: Session = (FC2, "Family Camp 2", "family", "08-19", "08-22")
FAMILY_7: Session = (FC7, "Family Camp 7", "family", "09-25", "09-28")
ADULT_REG: Session = (ALONE_1, "Adult Reg: Family Camp 1", "family_adult", "05-28", "05-31")
GROWN_UPS: Session = (WEEKEND, "Autumn Adult Weekend", "adult", "10-14", "10-17")
TEENS: Session = (RETREAT, "Teen Winter Retreat", "teen", "12-20", "12-22")
COHORT_1: Session = (YEAR_ONE, "B*Mitzvah Year 1", "bmitzvah", "08-28", "12-28")
COHORT_2: Session = (YEAR_TWO, "B*Mitzvah Year 2", "bmitzvah", "08-26", "12-28")
CLASS_1: Session = (HEBREW_1, "Hebrew 1", "hebrew", "10-08", "12-03")
CLASS_2: Session = (HEBREW_2, "Hebrew 2", "hebrew", "01-08", "03-26")
EVERYTHING = (
    CLASS_2, TEENS, COHORT_2, COHORT_1, SUMMER, GROWN_UPS, FAMILY_7, ADULT_REG, FAMILY_2, FAMILY_1, CLASS_1,
)  # fmt: skip


def app(
    pid: int,
    sid: int,
    applied: str,
    enrolled: str | None = None,
    *,
    status: int = ENROLLED,
    gender: str = "F",
) -> Any:
    """One application: the day it was sent in, and the day it took the status it has now."""
    return SimpleNamespace(
        person_id=pid,
        status_id=status,
        status=STATUS[status],
        effective_date=f"{applied} 00:00:00.000Z",
        enrollment_date=f"{enrolled or applied} 20:00:00.000Z",
        created="2027-10-01 06:00:00.000Z",  # long after every opening here: the dates are the clock
        expand={"session": SimpleNamespace(cm_id=sid), "person": SimpleNamespace(cm_id=pid, gender=gender)},
    )


@dataclass
class Seasons:
    records: Mapping[int, list[Any]]
    sessions: Mapping[int, dict[int, Any]] = field(
        default_factory=lambda: {
            year: _sessions(year, *EVERYTHING, parents={ALONE_1: FC1}) for year in (2027, 2026, 2025)
        }
    )
    lineages: Iterable[LineageRow] = ()
    openings: Mapping[int, dict[str, str]] = field(default_factory=lambda: OPENINGS)
    charges: Mapping[int, dict[tuple[int, int], str]] = field(default_factory=dict)
    homes: Mapping[int, int] = field(default_factory=dict)
    born: Mapping[int, date] = field(default_factory=dict)
    answers: Mapping[int, dict[int, str]] = field(default_factory=dict)
    more_adults: Mapping[int, str] = field(default_factory=dict)
    """Child → the adults their form names besides the parents."""
    names: Mapping[int, tuple[str, str, str]] = field(default_factory=dict)
    """Person → (first, last, preferred)."""
    goals: Mapping[int | str, int] = field(default_factory=dict)
    prices: Mapping[int, int] = field(default_factory=dict)
    rates: Mapping[int, FamilyRate] = field(default_factory=dict)
    sent_in: Mapping[int, dict[tuple[int, int], str]] = field(default_factory=dict)
    retired: Iterable[int] = ()
    """Sessions CampMinder stopped returning. As in production, only the lineage read says so."""
    cancelled: Iterable[tuple[int, int]] = ()
    """(Season, session): no read serves it or its people, but the lineages still know it, with its mark."""
    broken: int | None = None
    """A season whose records can't be read."""

    def repo(self) -> AsyncMock:
        repo = AsyncMock()
        cancelled = set(self.cancelled)

        async def fetch_sessions(year: int, types: Any = None) -> dict[int, Any]:
            found = {sid: s for sid, s in self.sessions.get(year, {}).items() if (year, sid) not in cancelled}
            return {sid: s for sid, s in found.items() if types is None or s.session_type in types}

        async def live(year: int, status_filter: Any = None, **_: Any) -> list[Any]:
            wanted = status_filter or "enrolled"
            return [r for r in self.records.get(year, []) if r.status == wanted]

        async def dated(year: int, **_: Any) -> list[Any]:
            if year == self.broken:
                raise RuntimeError("no such table")
            return [r for r in self.records.get(year, []) if (year, r.expand["session"].cm_id) not in cancelled]

        async def persons(year: int) -> dict[int, Any]:
            return {
                r.person_id: SimpleNamespace(
                    **dict(
                        zip(
                            ("first_name", "last_name", "preferred_name"),
                            self.names.get(r.person_id, ("", "", "")),
                            strict=True,
                        )
                    ),
                    household_id=self.homes.get(r.person_id),
                    birthdate=born.isoformat() if (born := self.born.get(r.person_id)) else None,
                )
                for r in self.records.get(year, [])
            }

        async def dates(year: int, *, strict: bool = False) -> dict[str, str]:
            return self.openings.get(year, {})

        async def charges(year: int) -> dict[tuple[int, int], str]:
            return self.charges.get(year, {})

        async def answers(year: int) -> dict[int, str]:
            return self.answers.get(year, {})

        async def sent_in(year: int) -> dict[tuple[int, int], str]:
            return self.sent_in.get(year, {})

        repo.fetch_sessions.side_effect = fetch_sessions
        repo.fetch_sent_in_times.side_effect = sent_in
        repo.fetch_attendees.side_effect = live
        repo.fetch_attendees_with_dates.side_effect = dated
        repo.fetch_persons.side_effect = persons
        repo.fetch_registration_dates.side_effect = dates
        repo.fetch_first_charges.side_effect = charges
        repo.fetch_total_adults_answers.side_effect = answers
        repo.fetch_additional_adults_answers.return_value = dict(self.more_adults)
        repo.fetch_family_camp_adult_names.return_value = {}
        repo.fetch_billed_infants.return_value = set()
        repo.fetch_application_times.return_value = {}
        repo.fetch_budget_config.return_value = {k: {"participant_goal": v} for k, v in self.goals.items()}
        repo.fetch_session_prices.return_value = {k: Decimal(v) for k, v in self.prices.items()}
        repo.fetch_family_rates.return_value = dict(self.rates)
        wire_session_lineages(repo, dict(self.sessions), self.lineages)
        for session in repo.fetch_lineage_sessions.return_value:
            if session.cm_id in self.retired:
                session.retired_at = "2026-11-01 06:00:00.000Z"
            if (session.year, session.cm_id) in cancelled:
                session.cancelled_at = "2026-11-01 06:00:00.000Z"
        return repo

    async def programs(self, **kwargs: Any) -> ForecastProgramsResponse:
        asked = {"year": 2027, "summer": summer(), "today": TODAY, **kwargs}
        return await ForecastProgramsService(self.repo()).calculate_programs(**asked)


def summer(**total: Any) -> ForecastResponse:
    grand = {"enrolled": 100, "waitlisted": 5, "prior_year_count": 90, "two_year_prior_count": 80, **total}
    if grand["prior_year_count"] is not None:  # as Forecast answers; None beside a figure says nothing compares
        grand.setdefault("participants_vs_prior_year", grand["enrolled"] - grand["prior_year_count"])
    return ForecastResponse(
        year=2027,
        sessions=[],
        prior_basis="same_point",
        grand_total=SessionForecast(session_cm_id=0, session_name="Grand Total", session_type="total", **grand),
    )


def row(section: ForecastProgramSection, name: str) -> ProgramForecast:
    [found] = [r for r in section.rows if r.name == name]
    return found


@pytest.mark.asyncio
class TestTheTwoSections:
    async def test_weekends_and_bay_area_programs_each_in_their_own_order_and_no_summer_session(self) -> None:
        page = await Seasons({}).programs()

        assert [r.name for r in page.weekend.rows] == [
            "Family Camp 1: Memorial Day",
            "Family Camp 2",
            "Family Camp 7",
            "Autumn Adult Weekend",
            "Teen Winter Retreat",
        ]
        assert [r.name for r in page.bay_area.rows] == ["B*Mitzvah Year 1", "B*Mitzvah Year 2", "Hebrew"]
        assert (page.weekend.total.name, page.bay_area.total.name) == ("Weekend Programs", "Bay Area Programs")

    async def test_a_family_camp_weekend_counts_people_with_its_adult_reg(self) -> None:
        """Two children and the two adults their family gives, and an adult who signed up on their own."""
        page = await Seasons(
            {2027: [app(1, FC1, "2026-11-03"), app(2, FC1, "2026-11-03"), app(3, ALONE_1, "2026-11-10")]},
            homes={1: 10, 2: 10, 3: 30},
            born={1: date(2026, 1, 1), 2: date(2019, 1, 1), 3: date(1980, 1, 1)},
            answers={2027: {1: "2", 2: "0"}},
        ).programs()

        weekend = row(page.weekend, "Family Camp 1: Memorial Day")
        assert (weekend.enrolled, weekend.children, weekend.adults, weekend.infants) == (5, 2, 3, 1)
        assert weekend.families_without_adults == 0
        assert (weekend.enrolled_boys, weekend.enrolled_girls) == (None, None)
        assert (page.weekend.total.enrolled, page.weekend.total.infants) == (5, 1)
        assert page.bay_area.total.enrolled == 0

    async def test_every_other_program_counts_who_is_enrolled(self) -> None:
        page = await Seasons(
            {
                2027: [
                    app(1, YEAR_ONE, "2026-11-03", gender="M"),
                    app(2, YEAR_ONE, "2026-11-03"),
                    app(3, YEAR_ONE, "2026-11-03", status=APPLIED),
                    app(4, YEAR_ONE, "2026-11-03", status=WAITLISTED),
                ]
            }
        ).programs()

        cohort = row(page.bay_area, "B*Mitzvah Year 1")
        assert (cohort.enrolled, cohort.enrolled_boys, cohort.enrolled_girls, cohort.waitlisted) == (2, 1, 1, 1)
        assert (cohort.children, cohort.adults, cohort.infants) == (None, None, None)

    async def test_hebrew_is_one_row_of_every_class_a_child_once_in_each(self) -> None:
        page = await Seasons(
            {2027: [app(1, HEBREW_1, "2026-11-03"), app(1, HEBREW_2, "2026-11-03"), app(2, HEBREW_1, "2026-11-03")]}
        ).programs()

        hebrew = row(page.bay_area, "Hebrew")
        assert hebrew.enrolled == 3
        assert hebrew.session_cm_ids == [HEBREW_2, HEBREW_1]  # by date

    async def test_the_parts_of_one_program_are_one_row_and_a_person_counts_once(self) -> None:
        three, two = (5011, "Adult Weekend (3 nights)", "adult", "10-14", "10-17"), (5012, "Adult Weekend (2 nights)", "adult", "10-15", "10-17")  # fmt: skip
        page = await Seasons(
            {2027: [app(1, 5011, "2026-11-03"), app(1, 5012, "2026-11-03"), app(2, 5012, "2026-11-03")]},
            sessions={2027: _sessions(2027, three, two)},
            lineages=[LineageRow(2027, 5011, "AW:A", "part"), LineageRow(2027, 5012, "AW:A", "part")],
        ).programs()

        [weekend] = page.weekend.rows
        assert (weekend.session_cm_ids, weekend.enrolled) == ([5011, 5012], 2)

    async def test_an_empty_shell_has_no_row_and_one_with_people_does(self) -> None:
        """A placeholder is a session created in advance."""
        shells = {2027: _sessions(2027, FAMILY_1, FAMILY_2)}
        rows = [LineageRow(2027, FC1, "FC:1", "placeholder"), LineageRow(2027, FC2, "FC:2", "placeholder")]
        page = await Seasons({2027: [app(1, FC2, "2026-11-03")]}, sessions=shells, lineages=rows).programs()

        assert [r.name for r in page.weekend.rows] == ["Family Camp 2"]

    async def test_nor_has_an_empty_one_campminder_no_longer_returns(self) -> None:
        sessions = {2027: _sessions(2027, FAMILY_1, FAMILY_2, FAMILY_7)}
        page = await Seasons({2027: [app(1, FC2, "2026-11-03")]}, sessions=sessions, retired=(FC1, FC2)).programs()

        assert [r.name for r in page.weekend.rows] == ["Family Camp 2", "Family Camp 7"]

    async def test_an_adult_reg_with_no_weekend_keeps_a_row_so_nobody_is_lost(self) -> None:
        page = await Seasons(
            {2027: [app(1, ALONE_1, "2026-11-03")]}, sessions={2027: _sessions(2027, FAMILY_2, ADULT_REG)}
        ).programs()

        assert {r.name: r.enrolled for r in page.weekend.rows} == {"Adult Reg: Family Camp 1": 1, "Family Camp 2": 0}

    async def test_who_waits_leaves_out_the_adults_who_already_have_a_place(self) -> None:
        page = await Seasons(
            {
                2027: [
                    app(1, FC1, "2026-11-03"),
                    app(2, FC1, "2026-11-10", status=WAITLISTED),
                    app(3, FC1, "2026-11-10", status=WAITLISTED),
                ]
            },
            homes={1: 10, 2: 10, 3: 30},
            answers={2027: {1: "2", 3: "2"}},
        ).programs()

        weekend = row(page.weekend, "Family Camp 1: Memorial Day")
        assert (weekend.enrolled, weekend.waitlisted) == (3, 4)  # a brother alone, and a child with two adults

    async def test_an_adult_whose_partner_has_a_place_still_waits_for_their_own(self) -> None:
        """No child of theirs is on the weekend, so no family's number holds them. A parent's is held by theirs."""
        couple = [app(1, ALONE_1, "2026-11-03"), app(2, ALONE_1, "2026-11-10", status=WAITLISTED)]
        family = [app(3, FC1, "2026-11-03"), app(4, ALONE_1, "2026-11-10", status=WAITLISTED)]
        page = await Seasons(
            {2027: [*couple, *family]},
            homes={1: 10, 2: 10, 3: 30, 4: 30},
            answers={2027: {3: "2"}},
        ).programs()

        weekend = row(page.weekend, "Family Camp 1: Memorial Day")
        assert (weekend.enrolled, weekend.waitlisted) == (4, 1)

    async def test_an_adult_the_familys_form_names_counts_once_when_they_sign_up_themselves(self) -> None:
        """A child, two parents and an uncle, by the name he goes by."""
        page = await Seasons(
            {2027: [app(1, FC1, "2026-11-03"), app(2, ALONE_1, "2026-11-10")]},
            homes={1: 10, 2: 20},
            born={1: date(2019, 1, 1), 2: date(1980, 1, 1)},
            answers={2027: {1: "3"}},
            more_adults={1: "Cy Lomax (uncle)"},
            names={2: ("Cedric", "Lomax", "Cy")},
        ).programs()

        weekend = row(page.weekend, "Family Camp 1: Memorial Day")
        assert (weekend.children, weekend.adults) == (1, 3)

    async def test_nor_are_they_waiting_for_a_place_their_family_already_counts(self) -> None:
        family = [app(1, FC1, "2026-11-03"), app(2, ALONE_1, "2026-11-10", status=WAITLISTED)]

        async def shown(number: str) -> tuple[int, int | None]:
            page = await Seasons(
                {2027: family},
                homes={1: 10, 2: 20},
                answers={2027: {1: number}},
                more_adults={1: "Cedric Lomax"},
                names={2: ("Cedric", "Lomax", "")},
            ).programs()
            weekend = row(page.weekend, "Family Camp 1: Memorial Day")
            return weekend.enrolled, weekend.waitlisted

        assert await shown("3") == (4, 0)
        assert await shown("") == (1, 1)  # no number, so nobody has counted him

    async def test_but_one_more_than_their_familys_number_holds_is_waiting(self) -> None:
        """A number with room for one of the two adults it names."""
        page = await Seasons(
            {
                2027: [
                    app(1, FC1, "2026-11-03"),
                    app(2, ALONE_1, "2026-11-10", status=WAITLISTED),
                    app(3, ALONE_1, "2026-11-10", status=WAITLISTED),
                ]
            },
            homes={1: 10, 2: 20, 3: 30},
            answers={2027: {1: "1"}},
            more_adults={1: "Cedric Lomax and Bianca Quesada"},
            names={2: ("Cedric", "Lomax", ""), 3: ("Bianca", "Quesada", "")},
        ).programs()

        weekend = row(page.weekend, "Family Camp 1: Memorial Day")
        assert (weekend.enrolled, weekend.waitlisted) == (2, 1)

    async def test_a_waiting_familys_number_leaves_out_an_adult_who_has_a_place(self) -> None:
        page = await Seasons(
            {2027: [app(1, FC1, "2026-11-03", status=WAITLISTED), app(2, ALONE_1, "2026-11-10")]},
            homes={1: 10, 2: 20},
            answers={2027: {1: "3"}},
            more_adults={1: "Cedric Lomax"},
            names={2: ("Cedric", "Lomax", "")},
        ).programs()

        weekend = row(page.weekend, "Family Camp 1: Memorial Day")
        assert (weekend.enrolled, weekend.waitlisted) == (1, 3)  # the child and two adults still wait


@pytest.mark.asyncio
class TestLastYear:
    async def test_a_weekend_is_beside_its_own_number_whatever_its_theme_or_id(self) -> None:
        """The lineage table holds the number (owner, #3512): last year's Family Camp 1 had another id and theme."""
        old: Session = (4099, "Family Camp 1: Harvest", "family", "05-22", "05-25")
        page = await Seasons(
            {2027: [app(1, FC1, "2026-11-03")], 2026: [app(p, 4099, "2025-11-12") for p in (1, 2, 3)]},
            sessions={2027: _sessions(2027, FAMILY_1), 2026: _sessions(2026, old), 2025: {}},
            lineages=[LineageRow(2027, FC1, "FC:1"), LineageRow(2026, 4099, "FC:1")],
        ).programs()

        [weekend] = page.weekend.rows
        assert (weekend.prior_year_count, weekend.prior_names) == (3, ["Family Camp 1: Harvest"])
        assert weekend.participants_vs_prior_year == -2
        assert (weekend.two_year_prior_count, weekend.two_year_names) == (None, None)

    async def test_a_program_that_signs_up_with_summer_reads_summers_registration_day(self) -> None:
        """Day 20 is Dec 2 last year. Counted by the day enrolled: an applicant approved on Dec 3 isn't there yet, and
        someone who left on Dec 3 still is."""
        page = await Seasons(
            {
                2027: [app(1, WEEKEND, "2026-11-10")],
                2026: [
                    app(1, WEEKEND, "2025-11-12"),
                    app(2, WEEKEND, "2025-11-20", "2025-12-03"),
                    app(3, WEEKEND, "2025-11-20", "2025-12-03", status=CANCELLED),
                ],
            }
        ).programs()

        weekend = row(page.weekend, "Autumn Adult Weekend")
        assert (weekend.prior_year_count, weekend.prior_as_of_date) == (2, "2025-12-02")
        assert (weekend.opened_on, weekend.prior_opened_on, weekend.own_calendar) == ("2026-11-03", "2025-11-12", False)

    async def test_a_program_that_opens_later_counts_from_its_own_first_sign_up(self) -> None:
        """The retreat opened on Nov 20 this year, three days ago, and on Aug 2 last year: Aug 5, not Dec 2."""
        page = await Seasons(
            {
                2027: [app(1, RETREAT, "2026-11-20")],
                2026: [app(p, RETREAT, day) for p, day in ((1, "2026-08-02"), (2, "2026-08-05"), (3, "2026-08-06"))],
            }
        ).programs()

        retreat = row(page.weekend, "Teen Winter Retreat")
        assert (retreat.prior_year_count, retreat.prior_as_of_date) == (2, "2026-08-05")
        assert (retreat.opened_on, retreat.prior_opened_on, retreat.own_calendar) == ("2026-11-20", "2026-08-02", True)

    async def test_one_year_with_summer_and_one_on_its_own_counts_days_from_each_opening(self) -> None:
        page = await Seasons(
            {
                2027: [app(1, YEAR_TWO, "2026-11-03")],
                2026: [app(p, YEAR_TWO, day) for p, day in ((1, "2026-02-19"), (2, "2026-03-11"), (3, "2026-03-12"))],
            }
        ).programs()

        cohort = row(page.bay_area, "B*Mitzvah Year 2")
        assert (cohort.prior_year_count, cohort.prior_as_of_date) == (2, "2026-03-11")  # Feb 19 plus 20 days

    async def test_a_sign_up_the_office_entered_early_does_not_open_a_program(self) -> None:
        page = await Seasons(
            {2027: [app(1, FC1, "2026-10-16"), app(2, FC1, "2026-11-03")], 2026: [app(1, FC1, "2025-12-02")]}
        ).programs()

        weekend = row(page.weekend, "Family Camp 1: Memorial Day")
        assert (weekend.opened_on, weekend.prior_as_of_date) == ("2026-11-03", "2025-12-02")

    async def test_nor_does_a_form_nobody_sent_in(self) -> None:
        page = await Seasons({2027: [app(1, RETREAT, "2026-11-20", status=INCOMPLETE)]}).programs()

        assert row(page.weekend, "Teen Winter Retreat").opened_on is None

    async def test_a_form_started_earlier_opens_it_the_day_it_was_sent_in(self) -> None:
        """An application counts on the day it was sent in (owner, 2026-12-23). The sync was running, so it saw both."""
        started, summers = app(1, RETREAT, "2026-11-19"), app(2, CAMP_SESSION, "2026-11-03")
        started.created, summers.created = "2026-11-19 20:00:00.000Z", "2026-10-20 20:00:00.000Z"
        page = await Seasons(
            {2027: [started, summers]}, sent_in={2027: {(1, RETREAT): "2026-11-21 20:00:00.000Z"}}
        ).programs()

        assert row(page.weekend, "Teen Winter Retreat").opened_on == "2026-11-21"

    async def test_until_someone_applies_both_years_read_summers_registration_day(self) -> None:
        """Nobody has applied yet this year, so there is no opening to count from. Last year's early start still shows,
        and a program that opened later shows the 0 it had."""
        page = await Seasons({2026: [app(1, WEEKEND, "2025-11-19"), app(1, RETREAT, "2026-08-02")]}).programs()

        weekend, retreat = (row(page.weekend, name) for name in ("Autumn Adult Weekend", "Teen Winter Retreat"))
        assert (weekend.opened_on, weekend.prior_year_count, weekend.participants_vs_prior_year) == (None, 1, -1)
        assert (retreat.opened_on, retreat.prior_year_count, retreat.prior_as_of_date) == (None, 0, "2025-12-02")

    async def test_a_past_day_reads_every_season_at_it(self) -> None:
        """Day 7, Nov 10: this year's second was approved on Nov 11. A past waitlist can't be rebuilt."""
        page = await Seasons(
            {
                2027: [app(1, WEEKEND, "2026-11-03"), app(2, WEEKEND, "2026-11-03", "2026-11-11")],
                2026: [app(1, WEEKEND, "2025-11-19"), app(2, WEEKEND, "2025-11-20")],
                2025: [app(1, WEEKEND, "2024-11-19"), app(2, WEEKEND, "2024-11-20")],
            }
        ).programs(day_offset=7)

        weekend = row(page.weekend, "Autumn Adult Weekend")
        assert (weekend.enrolled, weekend.prior_year_count, weekend.two_year_prior_count) == (1, 1, 1)
        assert (page.as_of_date, weekend.waitlisted, page.weekend.total.waitlisted) == ("2026-11-10", None, None)

    async def test_day_1_of_an_opening_reads_each_seasons_own(self) -> None:
        """Open came 14 days in this year and 22 last year: a program that signs up with summer reads Nov 18 and Dec 5,
        as the summer tables do."""
        page = await Seasons(
            {2027: [app(1, WEEKEND, "2026-11-18")], 2026: [app(1, WEEKEND, "2025-12-04", "2025-12-05")]}
        ).programs(opening="open")

        weekend = row(page.weekend, "Autumn Adult Weekend")
        assert (page.as_of_date, weekend.prior_as_of_date) == ("2026-11-18", "2025-12-05")
        assert (weekend.enrolled, weekend.prior_year_count) == (1, 1)

    async def test_once_a_program_has_started_it_is_beside_last_years_final(self) -> None:
        """Each on its own start, as summer is once its last session starts: on Oct 15 the autumn weekend has begun and
        December's retreat has not."""
        page = await Seasons(
            {
                2027: [app(1, WEEKEND, "2026-11-03"), app(1, RETREAT, "2027-08-02")],
                2026: [
                    app(1, WEEKEND, "2025-11-12"),
                    app(2, WEEKEND, "2025-11-12", "2026-11-30"),
                    app(3, WEEKEND, "2025-11-12", "2026-11-30", status=CANCELLED),
                    app(1, RETREAT, "2026-08-02"),
                    app(2, RETREAT, "2026-11-30"),
                ],
            }
        ).programs(today=date(2027, 10, 15))

        weekend, retreat = (row(page.weekend, name) for name in ("Autumn Adult Weekend", "Teen Winter Retreat"))
        assert (weekend.prior_year_count, weekend.prior_as_of_date) == (2, None)
        assert (retreat.prior_year_count, retreat.prior_as_of_date) == (1, "2026-10-15")

    async def test_final_counts_the_sign_ups_after_the_last_week(self) -> None:
        """Ruling 227: week 41 ends in August, and the autumn weekend signs people up until October."""
        seasons = Seasons(
            {
                2027: [
                    app(1, WEEKEND, "2026-11-03"),
                    app(2, WEEKEND, "2027-09-20"),
                    app(3, WEEKEND, "2027-09-21", status=CANCELLED),
                ],
                2026: [app(1, WEEKEND, "2025-11-12"), app(2, WEEKEND, "2026-09-20"), app(3, WEEKEND, "2026-10-01")],
            }
        )
        over = date(2027, 12, 27)
        week_41 = row((await seasons.programs(today=over, day_offset=286)).weekend, "Autumn Adult Weekend")
        final = row((await seasons.programs(today=over)).weekend, "Autumn Adult Weekend")

        assert (week_41.enrolled, week_41.prior_year_count) == (1, 1)
        assert (final.enrolled, final.prior_year_count, final.prior_as_of_date) == (2, 3, None)

    async def test_week_0_reads_the_week_before_registration_in_both_years(self) -> None:
        page = await Seasons(
            {
                2027: [app(1, WEEKEND, "2026-10-20"), app(2, WEEKEND, "2026-10-30")],
                2026: [app(1, WEEKEND, "2025-10-20"), app(2, WEEKEND, "2025-11-05"), app(3, WEEKEND, "2025-11-11")],
            }
        ).programs(day_offset=-1)

        weekend = row(page.weekend, "Autumn Adult Weekend")
        assert (weekend.enrolled, weekend.prior_year_count, weekend.prior_as_of_date) == (1, 2, "2025-11-11")

    async def test_a_past_day_with_no_registration_date_is_refused_as_on_the_summer_forecast(self) -> None:
        with pytest.raises(ValueError, match="2027"):
            await Seasons({}, openings={}).programs(day_offset=7)

    async def test_what_is_not_offered_this_year_is_named_and_in_the_total(self) -> None:
        page = await Seasons(
            {
                2027: [app(1, FC1, "2026-11-03")],
                2026: [app(1, FC1, "2025-11-12"), app(2, FC7, "2025-11-12"), app(3, HEBREW_1, "2025-11-12")],
                2025: [app(2, FC7, "2024-11-12"), app(3, FC7, "2024-11-12")],
            },
            sessions={
                2027: _sessions(2027, FAMILY_1),
                2026: _sessions(2026, FAMILY_1, FAMILY_7, CLASS_1),
                2025: _sessions(2025, FAMILY_7),
            },
        ).programs()

        assert page.weekend.not_offered is not None
        assert (page.weekend.not_offered.prior_year_count, page.weekend.not_offered.two_year_prior_count) == (1, 2)
        assert [(p.name, p.prior) for p in page.weekend.not_offered.prior_parts or []] == [("Family Camp 7", 1)]
        assert (page.weekend.total.prior_year_count, page.weekend.total.two_year_prior_count) == (2, 2)
        assert page.weekend.total.participants_vs_prior_year == -1
        assert page.bay_area.rows == []
        assert page.bay_area.total.prior_year_count == 1

    async def test_with_no_registration_dates_there_is_no_comparison_and_the_page_can_say_why(self) -> None:
        page = await Seasons(
            {2027: [app(1, FC1, "2026-11-03")], 2026: [app(1, FC1, "2025-11-12")]},
            openings={2026: OPENINGS[2026]},
        ).programs(summer=summer(prior_year_count=None, two_year_prior_count=None))

        assert page.prior_unavailable_reason == "no_registration_anchor"
        weekend = row(page.weekend, "Family Camp 1: Memorial Day")
        assert (weekend.enrolled, weekend.opened_on) == (1, "2026-11-03")
        for total in (weekend, page.weekend.total, page.all_programs):
            assert (total.prior_year_count, total.participants_vs_prior_year) == (None, None)

    async def test_an_earlier_season_that_cannot_be_read_leaves_its_column_blank(self) -> None:
        page = await Seasons(
            {2027: [app(1, FC1, "2026-11-03")], 2025: [app(1, FC1, "2024-11-12")]}, broken=2026
        ).programs()

        weekend = row(page.weekend, "Family Camp 1: Memorial Day")
        assert (weekend.prior_year_count, weekend.two_year_prior_count) == (None, 1)
        assert (page.weekend.total.prior_year_count, page.weekend.total.two_year_prior_count) == (None, 1)
        assert page.not_loaded == ["prior"]

    async def test_what_summer_could_not_read_is_missing_from_the_row_of_every_program_too(self) -> None:
        partial = summer().model_copy(update={"not_loaded": ["two_year", "maxes"]})
        page = await Seasons({2027: [app(1, FC1, "2026-11-03")]}).programs(summer=partial)
        assert page.not_loaded == ["two_year"]  # these sections have no Max


@pytest.mark.asyncio
class TestGoalsAndRevenue:
    async def test_goals_come_from_registration_config(self) -> None:
        """The rows Manage > Registration keeps for summer: one per session, and one for a type shown as one row."""
        page = await Seasons(
            {2027: [app(1, WEEKEND, "2026-11-03"), app(2, HEBREW_1, "2026-11-03")]},
            goals={WEEKEND: 4, "type:hebrew": 10},
        ).programs()

        weekend, hebrew = row(page.weekend, "Autumn Adult Weekend"), row(page.bay_area, "Hebrew")
        assert (weekend.participant_goal, weekend.pct_of_goal, weekend.participants_vs_budget) == (4, 25.0, -3)
        assert (hebrew.participant_goal, hebrew.pct_of_goal) == (10, 10.0)
        assert (weekend.goal_key, hebrew.goal_key) == (f"session_{WEEKEND}", "type_hebrew")

    async def test_an_infant_is_priced_at_the_infant_fee_and_everyone_else_at_the_standard_one(self) -> None:
        page = await Seasons(
            {2027: [app(1, FC1, "2026-11-03"), app(2, FC1, "2026-11-03")]},
            homes={1: 10, 2: 10},
            born={1: date(2026, 1, 1), 2: date(2019, 1, 1)},
            answers={2027: {1: "2"}},
            goals={FC1: 10},
            rates={FC1: FamilyRate(Decimal(500), Decimal(200))},
        ).programs()

        weekend = row(page.weekend, "Family Camp 1: Memorial Day")
        assert (weekend.price, weekend.infant_price) == (500, 200)
        assert (weekend.budget_revenue, weekend.actual_revenue) == (5000, 1700)  # 3 at 500 and 1 at 200
        assert (weekend.revenue_delta, weekend.revenue_pct) == (-3300, 34.0)

    async def test_an_infant_with_no_infant_fee_entered_leaves_the_revenue_blank(self) -> None:
        seasons = Seasons(
            {2027: [app(1, FC1, "2026-11-03"), app(2, FC2, "2026-11-03")]},
            born={1: date(2026, 1, 1), 2: date(2019, 1, 1)},
            rates={FC1: FamilyRate(Decimal(500), None), FC2: FamilyRate(Decimal(500), None)},
        )
        page = await seasons.programs()

        assert [r.actual_revenue for r in page.weekend.rows[:2]] == [None, 500]

    async def test_an_adult_reg_with_no_weekend_has_its_own_fee(self) -> None:
        page = await Seasons(
            {2027: [app(1, ALONE_1, "2026-11-03")]},
            sessions={2027: _sessions(2027, ADULT_REG)},
            goals={ALONE_1: 3},
            prices={ALONE_1: 500},
        ).programs()

        [alone] = page.weekend.rows
        assert (alone.price, alone.budget_revenue, alone.actual_revenue) == (500, 1500, 500)

    async def test_classes_at_two_prices_are_each_priced_at_their_own(self) -> None:
        """And one with no price entered leaves the revenue blank only once someone is in it."""
        apps = [app(1, HEBREW_1, "2026-11-03"), app(2, HEBREW_1, "2026-11-03"), app(3, HEBREW_2, "2026-11-03")]
        both = await Seasons({2027: apps}, prices={HEBREW_1: 400, HEBREW_2: 300}).programs()
        one = await Seasons({2027: apps[:2]}, prices={HEBREW_1: 400}).programs()
        unpriced = await Seasons({2027: apps}, prices={HEBREW_1: 400}).programs()

        found = [row(page.bay_area, "Hebrew") for page in (both, one, unpriced)]
        assert [(hebrew.price, hebrew.actual_revenue) for hebrew in found] == [(None, 1100), (400, 800), (400, None)]

    async def test_with_no_goal_yet_a_priced_program_still_shows_what_it_has_brought_in(self) -> None:
        """How these programs start: the page has no goal for them until staff type one."""
        page = await Seasons({2027: [app(1, WEEKEND, "2026-11-03")]}, prices={WEEKEND: 700}).programs()

        for found in (row(page.weekend, "Autumn Adult Weekend"), page.weekend.total):
            assert (found.participant_goal, found.budget_revenue, found.actual_revenue) == (None, None, 700)
            assert (found.pct_of_goal, found.revenue_delta, found.revenue_pct) == (None, None, None)

    async def test_a_total_compares_only_the_programs_with_a_goal(self) -> None:
        """% of goal, vs budget and the revenue change never mix programs with a goal and without one, as in summer."""
        page = await Seasons(
            {2027: [app(1, WEEKEND, "2026-11-03"), app(2, RETREAT, "2026-11-03"), app(3, RETREAT, "2026-11-03")]},
            goals={WEEKEND: 4},
            prices={WEEKEND: 700, RETREAT: 100},
        ).programs()

        total = page.weekend.total
        assert (total.enrolled, total.participant_goal, total.goal_enrolled, total.pct_of_goal) == (3, 4, 1, 25.0)
        assert (total.budget_revenue, total.actual_revenue, total.goal_revenue) == (2800, 900, 700)
        assert (total.revenue_delta, total.revenue_pct, total.participants_vs_budget) == (-2100, 25.0, -3)


@pytest.mark.asyncio
class TestAllPrograms:
    async def test_it_is_a_row_of_its_own_that_adds_the_summer_total_to_the_two_sections(self) -> None:
        page = await Seasons(
            {
                2027: [app(1, WEEKEND, "2026-11-03"), app(2, YEAR_ONE, "2026-11-03")],
                2026: [app(1, WEEKEND, "2025-11-12"), app(2, HEBREW_1, "2025-11-12")],
            },
            goals={WEEKEND: 2, YEAR_ONE: 2},
            prices={WEEKEND: 700, YEAR_ONE: 300},
        ).programs(
            summer=summer(
                participant_goal=200,
                goal_enrolled=98,
                budget_revenue=2000.0,
                actual_revenue=980.0,
                revenue_delta=-1020.0,
            )
        )

        everyone = page.all_programs
        assert (everyone.name, everyone.program_type) == ("All programs", "total")
        assert (everyone.enrolled, everyone.waitlisted, everyone.participant_goal) == (102, 5, 204)
        assert (everyone.goal_enrolled, everyone.pct_of_goal, everyone.participants_vs_budget) == (100, 49.0, -104)
        assert (everyone.prior_year_count, everyone.participants_vs_prior_year) == (92, 10)
        assert everyone.two_year_prior_count == 80
        assert (everyone.budget_revenue, everyone.actual_revenue, everyone.goal_revenue) == (4000, 1980, 1980)
        assert (page.weekend.total.enrolled, page.bay_area.total.enrolled) == (1, 1)

    @pytest.mark.parametrize("goals", [{}, {WEEKEND: 2}])
    async def test_it_has_no_goal_until_every_section_has_one(self, goals: dict[int | str, int]) -> None:
        """The owner's mock with no goals entered: summer's goal alone is not a goal for every program."""
        page = await Seasons(
            {2027: [app(1, WEEKEND, "2026-11-03"), app(2, YEAR_ONE, "2026-11-03")]},
            goals=goals,
            prices={WEEKEND: 700, YEAR_ONE: 300},
        ).programs(summer=summer(participant_goal=200, goal_enrolled=98, budget_revenue=2000.0, actual_revenue=980.0))

        everyone = page.all_programs
        assert (everyone.enrolled, everyone.actual_revenue) == (102, 1980)
        assert (everyone.participant_goal, everyone.goal_enrolled, everyone.pct_of_goal) == (None, None, None)
        assert (everyone.participants_vs_budget, everyone.budget_revenue, everyone.revenue_delta) == (None, None, None)

    async def test_a_section_with_no_programs_does_not_hold_the_goal_back(self) -> None:
        page = await Seasons(
            {2027: [app(1, WEEKEND, "2026-11-03")]},
            sessions={2027: _sessions(2027, *(spec for spec in EVERYTHING if spec[0] == WEEKEND))},
            goals={WEEKEND: 2},
        ).programs(summer=summer(participant_goal=200, goal_enrolled=98))

        assert page.bay_area.rows == []
        assert page.all_programs.participant_goal == 202

    async def test_a_budget_whose_revenue_is_unknown_is_never_compared(self) -> None:
        """An infant with no infant fee: the weekends' revenue is unknown, not 0 against their whole budget."""
        page = await Seasons(
            {2027: [app(1, FC1, "2026-11-03")]},
            born={1: date(2026, 1, 1)},
            goals={FC1: 10, YEAR_ONE: 1},
            rates={FC1: FamilyRate(Decimal(500), None)},
        ).programs(summer=summer(participant_goal=200, budget_revenue=2000.0, actual_revenue=980.0))

        everyone = page.all_programs
        assert (everyone.budget_revenue, everyone.goal_revenue) == (7000, None)
        assert (everyone.revenue_delta, everyone.revenue_pct) == (None, None)

    async def test_no_comparison_when_summers_cannot_be_shown(self) -> None:
        """With no registration dates the summer figures still carry a number, which no page may show."""
        unavailable = summer().model_copy(update={"prior_basis": "unavailable"})
        page = await Seasons({}).programs(summer=unavailable)

        assert (page.all_programs.prior_year_count, page.all_programs.two_year_prior_count) == (None, None)


def _all_over(**fields: Any) -> Seasons:
    """Three seasons of Family Camp 1 and 2 and two Hebrew classes, everybody in on the day registration opened."""
    people = {2027: (3, 5, 2, 1), 2026: (4, 6, 3, 2), 2025: (5, 7, 4, 3)}
    records = {
        year: [
            app(1000 * place + n, sid, OPENINGS[year]["priority_reg_date"])
            for place, (sid, count) in enumerate(zip((FC1, FC2, HEBREW_1, HEBREW_2), counts, strict=True))
            for n in range(count)
        ]
        for year, counts in people.items()
    }
    return Seasons(records, **fields)


@pytest.mark.asyncio
class TestACancelledProgram:
    """Cancelled in one season, it is not compared with the other's: the change, the totals and All programs."""

    async def test_cancelled_last_year_it_counts_this_year_and_in_no_change(self) -> None:
        page = await _all_over(cancelled=[(2026, FC1), (2026, ALONE_1)]).programs()
        weekend = row(page.weekend, "Family Camp 1: Memorial Day")
        assert (weekend.enrolled, weekend.prior_year_count, weekend.participants_vs_prior_year) == (3, None, None)
        assert weekend.two_year_prior_count == 5
        total = page.weekend.total
        assert (total.enrolled, total.prior_year_count, total.participants_vs_prior_year) == (8, 6, -1)
        assert page.weekend.not_offered is None
        assert page.weekend.not_compared is not None
        [told] = page.weekend.not_compared.this_year
        assert (told.cm_id, told.name, told.session_type, told.campers) == (
            FC1, "Family Camp 1: Memorial Day", "family", 3,
        )  # fmt: skip
        everyone = page.all_programs
        assert (everyone.enrolled, everyone.prior_year_count, everyone.participants_vs_prior_year) == (111, 101, 7)

    async def test_cancelled_this_year_it_leaves_last_years_figures(self) -> None:
        page = await _all_over(cancelled=[(2027, FC1), (2027, ALONE_1)]).programs()
        total = page.weekend.total
        assert (total.enrolled, total.prior_year_count, total.participants_vs_prior_year) == (5, 6, -1)
        assert total.two_year_prior_count == 7
        assert page.weekend.not_offered is None
        assert page.weekend.not_compared is not None
        assert [(s.name, s.campers) for s in page.weekend.not_compared.prior] == [("Family Camp 1: Memorial Day", 4)]
        assert [s.campers for s in page.weekend.not_compared.two_year] == [5]

    async def test_what_leaves_last_year_is_counted_on_the_day_its_row_was(self) -> None:
        """Once the weekend's own day has come, a row reads last year at its final, so somebody who signed up late there
        is in what leaves; before it, at the same day of registration."""
        seasons = _all_over(cancelled=[(2027, FC1), (2027, ALONE_1)])
        late = {**seasons.records, 2026: [*seasons.records[2026], app(99, FC1, "2026-04-20")]}
        for today, people in ((date(2027, 6, 1), 5), (date(2026, 12, 1), 4)):
            page = await replace(seasons, records=late).programs(today=today)
            assert page.weekend.not_compared is not None
            assert [s.campers for s in page.weekend.not_compared.prior] == [people]

    async def test_hebrew_is_one_program_cancelled_only_with_every_class(self) -> None:
        one = await _all_over(cancelled=[(2026, HEBREW_1)]).programs()
        hebrew = row(one.bay_area, "Hebrew")
        assert (hebrew.enrolled, hebrew.prior_year_count) == (3, 2)
        assert one.bay_area.not_compared is None
        both = await _all_over(cancelled=[(2026, HEBREW_1), (2026, HEBREW_2)]).programs()
        hebrew = row(both.bay_area, "Hebrew")
        assert (hebrew.enrolled, hebrew.prior_year_count, hebrew.participants_vs_prior_year) == (3, None, None)
        assert both.bay_area.not_compared is not None
        assert [(s.name, s.campers) for s in both.bay_area.not_compared.this_year] == [("Hebrew", 3)]

    async def test_all_programs_still_compares_when_a_section_lost_all_it_had(self) -> None:
        page = await _all_over(cancelled=[(2027, HEBREW_1), (2027, HEBREW_2)]).programs()
        everyone = page.all_programs
        assert page.bay_area.total.prior_year_count is None or page.bay_area.total.prior_year_count == 0
        assert (everyone.enrolled, everyone.prior_year_count, everyone.participants_vs_prior_year) == (108, 100, 8)

    async def test_no_loss_where_last_year_cancelled_every_program_of_this_year(self) -> None:
        """Family Camp 2 is not offered any more, and with nothing beside it that is no loss."""
        seasons = Seasons(
            {
                2027: [app(n, FC1, "2026-11-03") for n in range(3)],
                2026: [app(100 + n, FC2, "2025-11-12") for n in range(6)],
            },
            sessions={2027: _sessions(2027, FAMILY_1), 2026: _sessions(2026, FAMILY_1, FAMILY_2)},
            cancelled=[(2026, FC1)],
        )
        page = await seasons.programs()
        total = page.weekend.total
        assert (total.enrolled, total.prior_year_count, total.participants_vs_prior_year) == (3, 6, None)
        everyone = page.all_programs  # summer still compares, so there the 6 count as ever: 100 - 90 - 6
        assert (everyone.enrolled, everyone.prior_year_count, everyone.participants_vs_prior_year) == (103, 96, 4)

        camp, empty = (
            SessionForecast(session_cm_id=sid, session_name=name, session_type="main", enrolled=n, waitlisted=0)
            for sid, name, n in ((CAMP_SESSION, "Session 1", 100), (CAMP_SESSION + 1, "Session 2", 0))
        )
        told = ApartSession(cm_id=CAMP_SESSION, name="Session 1", session_type="main", campers=100)
        # Summer's own total has no change; Session 2 is one CampMinder dropped, with nobody in it
        cancelled = summer(participants_vs_prior_year=None).model_copy(
            update={"sessions": [camp, empty], "not_compared": {"camp": NotCompared(this_year=[told])}}
        )
        everyone = (await seasons.programs(summer=cancelled)).all_programs
        assert (everyone.enrolled, everyone.prior_year_count, everyone.participants_vs_prior_year) == (103, 96, None)
