"""kindred#3526: the read behind a family's past seasons. Invented family, invented figures."""

from __future__ import annotations

from collections.abc import Collection, Sequence
from dataclasses import dataclass, field, replace
from decimal import Decimal
from types import SimpleNamespace
from typing import Any

import pytest

from api.schemas.financial_aid_past_seasons import PastProgramOut, PastSeasonOut, PastSeasonsResponse
from api.services.financial_aid_cancellations import Cancellation
from api.services.financial_aid_decisions_service import Season
from api.services.financial_aid_grants_register import RegisterRow, RequestShare
from api.services.financial_aid_intake_types import RequestRecord
from api.services.financial_aid_past_fees import FeeLine
from api.services.financial_aid_past_seasons_service import (
    AskRow,
    FamilyRows,
    FeeRow,
    PastSeasonsService,
    PersonRow,
    RegistrationRow,
    SessionsAndLineages,
)
from api.services.financial_aid_reconciliation import CampLine
from bunking.financial_aid.calculator.inputs import ApplicationInputs
from bunking.financial_aid.decisions import PricedRequest, RoundView
from bunking.financial_aid.payer import Fund, FundTerms, PayerIndex
from bunking.financial_aid.reports.recipients import ReportedRecipient

HOME, OTHER_HOME, STRANGER = 9000001, 9000002, 9000099
PILAR, JASPER = 1000001, 1000002
S2, AG2, STARTER, FC4, YEAR_1, SCHOOL = 700002, 700012, 700001, 800004, 700010, 700011
CAMP_LINE, GRANT_LINE = "camp aid", "community grant"


def d(value: float) -> Decimal:
    return Decimal(str(value))


def session(year: int, cm_id: int, name: str, kind: str, nights: int, parent: int = 0) -> SimpleNamespace:
    return SimpleNamespace(
        id=f"s{year}{cm_id}",
        year=year,
        cm_id=cm_id,
        name=name,
        session_type=kind,
        start_date=f"{year}-06-01 07:00:00.000Z",
        end_date=f"{year}-06-{1 + nights:02d} 07:00:00.000Z",
        parent_id=parent,
        retired_at="",
    )


SESSIONS = [
    session(year, cm_id, name, kind, nights, parent)
    for year in range(2021, 2028)
    for cm_id, name, kind, nights, parent in (
        (S2, "Session 2", "main", 12 if year == 2027 else 19, 0),
        (AG2, "All-Gender Cabin-Session 2", "ag", 12 if year == 2027 else 19, S2),
        (STARTER, "Starter Camp", "main", 5, 0),
        (FC4, "Family Camp 4: Labor Day Weekend", "family", 3, 0),
        (YEAR_1, "Year 1", "bmitzvah", 20, 0),
    )
]


def a_longer_one(row: SimpleNamespace) -> SimpleNamespace:
    """The same session, five nights longer."""
    return SimpleNamespace(**{**vars(row), "end_date": f"{row.year}-06-26 07:00:00.000Z"})


def replace_dates(row: SimpleNamespace, start: str, end: str) -> SimpleNamespace:
    return SimpleNamespace(**{**vars(row), "start_date": f"{start} 07:00:00.000Z", "end_date": f"{end} 07:00:00.000Z"})


def posting(year: int, amount: float, program: str = "summer", *, key: str = CAMP_LINE, **kw: Any) -> SimpleNamespace:
    """An aid_postings row: CampMinder's sign, so aid is negative."""
    return SimpleNamespace(
        **{
            "year": year,
            "household_cm_id": HOME,
            "amount": -amount,
            "effective_source_key": key,
            "source_key": key,
            "program_family": program,
            "candidate_program_families": [],
            "attributed_person_cm_id": 0,
            "person_cm_id": 0,
            **kw,
        }
    )


def fee(year: int, amount: float, person: int = PILAR, session_cm_id: int = S2, text: str = "Session") -> FeeRow:
    return FeeRow(year, FeeLine(HOME, person, session_cm_id, text, d(amount), 1))


def ask(year: int, person: int = PILAR, summer: float = 0, family_camp: float = 0, bmitzvah: float = 0) -> AskRow:
    return AskRow(year, person, d(summer), d(family_camp), d(bmitzvah))


def person(year: int, cm_id: int = PILAR, household: int = HOME) -> PersonRow:
    first, born = {PILAR: ("Pilar", "2012-03-01"), JASPER: ("Jasper", "2014-03-01")}[cm_id]
    return PersonRow(year, cm_id, household, first, "Birdsong", born)


def link(year: int, household: int, family: str = "fam-1", *, excluded: bool = False) -> SimpleNamespace:
    return SimpleNamespace(year=year, household_cm_id=household, family_key=family, excluded=excluded)


def terms(key: str, side: Any) -> FundTerms:
    return FundTerms(key, 2017, side, True, frozenset(), False, False, "", "")


PAYERS = PayerIndex(
    {CAMP_LINE: "own_aid", GRANT_LINE: "community", "a line nobody knows": ""},
    {"own_aid": Fund("own_aid", "Camp aid", False, ""), "community": Fund("community", "Community", False, "")},
    {("own_aid", 2017): terms("own_aid", "camp"), ("community", 2017): terms("community", "outside")},
)


@dataclass
class FakeReads:
    """Answers only for the households and people asked for, as the database would."""

    postings_: Sequence[Any] = ()
    people_: Sequence[PersonRow] = ()
    rows: FamilyRows = field(default_factory=FamilyRows)
    links_: Sequence[Any] = ()
    lineages_: Sequence[Any] = ()
    sessions_: Sequence[Any] = field(default_factory=lambda: SESSIONS)
    asked: list[tuple[int, int]] = field(default_factory=list)

    async def links(self, first: int, last: int) -> list[Any]:
        return [r for r in self.links_ if first <= r.year <= last]

    async def payer_index(self) -> PayerIndex:
        return PAYERS

    async def postings(self, first: int, last: int, households: Collection[int]) -> list[Any]:
        self.asked.append((first, last))
        return [p for p in self.postings_ if first <= p.year <= last and p.household_cm_id in households]

    async def people(
        self, first: int, last: int, households: Collection[int], persons: Collection[int]
    ) -> list[PersonRow]:
        return [p for p in self.people_ if p.household_cm_id in households or p.person_cm_id in persons]

    async def family(self, first: int, last: int, households: Collection[int], persons: Collection[int]) -> FamilyRows:
        r = self.rows
        return FamilyRows(
            [x for x in r.registrations if x.person_cm_id in persons],
            [x for x in r.fees if x.fee.household_cm_id in households or x.fee.person_cm_id in persons],
            [x for x in r.asks if x.person_cm_id in persons],
            [x for x in r.sheet if x.person_cm_id in persons],
        )

    async def sessions(self) -> SessionsAndLineages:
        return SessionsAndLineages(self.sessions_, self.lineages_)


@dataclass
class FakeSeasons:
    by_year: dict[int, Season] = field(default_factory=dict)
    done: int = 2025
    asked: list[int] = field(default_factory=list)

    async def season(self, year: int) -> Season:
        self.asked.append(year)
        return self.by_year.get(year, bare_season(year))

    async def is_done(self, year: int) -> bool:
        return year <= self.done


def bare_season(year: int, **kw: Any) -> Season:
    return Season(
        year,
        None,
        **{**{"requests": {}, "priced": {}, "rounds": {}, "register": (), "holds": {}, "sessions": {}}, **kw},
    )


def record(
    rid: str, *, year: int = 2026, person_cm_id: int = PILAR, household: int = HOME, session_cm_id: int = S2,
    ask: float = 3500, program: str = "summer", key: str = "session 2", status: str = "active", people: int = 0,
) -> RequestRecord:  # fmt: skip
    return RequestRecord(
        rid, year, "app", household, person_cm_id, session_cm_id, program, key, key, "enrollment", ask, people, 0, "",
        status, "",
    )  # fmt: skip


def view(n: int, posted: float, ask: float | None = None) -> RoundView:
    return RoundView(n, "posted", None if ask is None else d(ask), d(posted), d(posted), True, None, True, None)


def priced_season(
    year: int, requests: Sequence[tuple[RequestRecord, Sequence[float], float | None]], **kw: Any
) -> Season:
    """Requests with their posted rounds and their cost."""
    return bare_season(
        year,
        requests={r.id: r for r, _, _ in requests},
        priced={
            r.id: PricedRequest(
                r.id,
                r.household_cm_id,
                True,
                None,
                None,
                tuple(view(n, a, r.ask if n == 1 else None) for n, a in enumerate(posted, start=1)),
                (),
                (),
                ApplicationInputs(),
                None,
                None,
            )
            for r, posted, _ in requests
        },
        cost_only={r.id: d(cost) for r, _, cost in requests if cost is not None},
        **kw,
    )


def camp_line(amount: float, household: int = HOME, **kw: Any) -> CampLine:
    return CampLine(1, household, 0, d(amount), None, False, None, **{"program_family": "summer", **kw})


AIDED_2027 = FakeSeasons({2027: priced_season(2027, [], camp_lines=(camp_line(900),))})


async def read(
    reads: FakeReads, seasons: FakeSeasons | None = None, year: int = 2027, household: int = HOME
) -> PastSeasonsResponse:
    async def corrections(_: int) -> Sequence[Any]:
        return ()

    return await PastSeasonsService(reads, seasons or FakeSeasons(), corrections).read(year, household)


def program(got: PastSeasonsResponse, key: str = "summer") -> PastProgramOut:
    return next(p for p in got.programs if p.program == key)


def season_of(got: PastSeasonsResponse, year: int, key: str = "summer") -> PastSeasonOut:
    return next(s for s in program(got, key).seasons if s.year == year)


def here(*years: int, cm_id: int = PILAR, session_cm_id: int = S2) -> list[RegistrationRow]:
    return [RegistrationRow(y, cm_id, session_cm_id) for y in years]


PILAR_ALWAYS = [person(y) for y in range(2022, 2028)]


# --- which seasons and programs --------------------------------------------------------------------


@pytest.mark.asyncio
async def test_a_past_season_carries_its_camper_session_price_ask_and_aid() -> None:
    rows = FamilyRows(here(2025), [fee(2025, 6480)], [ask(2025, summer=3500)])
    got = await read(FakeReads([posting(2025, 3200), posting(2025, 500, key=GRANT_LINE)], PILAR_ALWAYS, rows))
    season = season_of(got, 2025)
    assert (season.kind, season.so_far) == ("here", False)
    assert season.totals is not None
    totals = season.totals
    assert (totals.price, totals.asked, totals.camp, totals.outside) == (6480, 3500, 3200, 500)
    assert (totals.family_share, totals.rounds) == (2780, None)
    assert totals.shares is not None
    assert (totals.shares.camp, totals.shares.outside, totals.shares.family) == (49, 8, 43)
    (camper,) = season.campers
    assert (camper.person_cm_id, camper.first_name, camper.last_name) == (PILAR, "Pilar", "Birdsong")
    assert [(s.name, s.nights, s.price, s.price_missing) for s in camper.sessions] == [("Session 2", 19, 6480, None)]


@pytest.mark.asyncio
async def test_seasons_run_newest_first_from_the_familys_first_with_the_gaps_named() -> None:
    rows = FamilyRows(here(2023, 2025), [fee(2023, 5900), fee(2025, 6480)])
    got = await read(FakeReads([posting(2023, 800), posting(2025, 3200)], PILAR_ALWAYS, rows))
    assert [(s.year, s.kind) for s in program(got).seasons] == [
        (2027, "away"), (2026, "away"), (2025, "here"), (2024, "away"), (2023, "here"),
    ]  # fmt: skip
    assert season_of(got, 2024).totals is None
    assert got.first_season == 2022


@pytest.mark.asyncio
async def test_nothing_before_2022_or_after_the_season_asked_for_is_read() -> None:
    reads = FakeReads([posting(2021, 900), posting(2027, 900)], [person(2021), *PILAR_ALWAYS])
    reads.rows = FamilyRows(here(2021, 2024, 2027))
    seasons = FakeSeasons()
    got = await read(reads, seasons, year=2025)
    assert got.programs == []  # 2024 had neither an ask nor aid
    assert reads.asked == [(2022, 2025)]
    assert seasons.asked == []  # and no season with rounds is priced for it


@pytest.mark.asyncio
async def test_a_program_the_family_never_asked_or_got_aid_for_is_left_out() -> None:
    rows = FamilyRows(
        [*here(2025), *here(2025, session_cm_id=FC4)],
        [fee(2025, 6480), fee(2025, 715, session_cm_id=FC4, text="Family Camp 4 - Child")],
    )
    got = await read(FakeReads([posting(2025, 3200)], PILAR_ALWAYS, rows))
    assert [p.program for p in got.programs] == ["summer"]


@pytest.mark.asyncio
async def test_an_ask_from_a_season_nobody_came_is_kept() -> None:
    rows = FamilyRows(here(2025), [fee(2025, 6480)], [ask(2024, summer=1500), ask(2025, summer=2000)])
    season = season_of(await read(FakeReads([], PILAR_ALWAYS, rows)), 2024)
    assert (season.kind, season.asked_not_here, season.totals) == ("away", 1500, None)


@pytest.mark.asyncio
async def test_a_sibling_who_asked_and_did_not_come_is_named_apart_from_the_total() -> None:
    people = [person(2025), person(2025, JASPER)]
    rows = FamilyRows(here(2025), [fee(2025, 6480)], [ask(2025, summer=2000), ask(2025, JASPER, summer=1500)])
    season = season_of(await read(FakeReads([posting(2025, 900)], people, rows)), 2025)
    assert season.totals is not None
    assert (season.totals.asked, season.asked_not_here) == (2000, 1500)


@pytest.mark.asyncio
async def test_a_price_nobody_billed_is_missing_with_its_reason() -> None:
    got = await read(FakeReads([posting(2025, 3200)], PILAR_ALWAYS, FamilyRows(here(2025))))
    (camper,) = season_of(got, 2025).campers
    assert (camper.sessions[0].price, camper.sessions[0].price_missing) == (None, "no_fee_billed")
    assert (camper.price, camper.family_share, camper.camp) == (None, None, 3200)


# --- who the family is -----------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_a_family_in_two_homes_shows_one_total_from_either() -> None:
    reads = FakeReads(
        [
            posting(2025, 3000),
            posting(2025, 1000, household_cm_id=OTHER_HOME),
            posting(2025, 9, household_cm_id=STRANGER),
        ],
        [person(2025), person(2025, JASPER, OTHER_HOME)],
        FamilyRows([*here(2025), *here(2025, cm_id=JASPER)], [fee(2025, 6480), fee(2025, 6480, JASPER)]),
        [link(2025, HOME), link(2025, OTHER_HOME)],
    )
    for household in (HOME, OTHER_HOME):
        season = season_of(await read(reads, household=household), 2025)
        assert season.totals is not None
        assert (season.totals.price, season.totals.camp) == (12960, 4000)
        assert [c.first_name for c in season.campers] == ["Pilar", "Jasper"]


@pytest.mark.asyncio
async def test_a_link_holds_for_its_own_season_only() -> None:
    reads = FakeReads(
        [posting(2024, 3000), posting(2024, 1000, household_cm_id=OTHER_HOME)],
        [person(2024)],
        FamilyRows(here(2024), [fee(2024, 6195)]),
        [link(2025, HOME), link(2025, OTHER_HOME)],
    )
    totals = season_of(await read(reads), 2024).totals
    assert totals is not None
    assert totals.camp == 3000


# --- programs, the sheet, and money nobody decided ---------------------------------------------------


@pytest.mark.asyncio
async def test_quest_and_teen_aid_is_summers_and_two_programs_with_none_named_show_once() -> None:
    unnamed = posting(2025, 5000, "", candidate_program_families=["family_camp", "summer"])
    rows = FamilyRows(
        [*here(2025), *here(2025, session_cm_id=FC4)],
        [fee(2025, 6480), fee(2025, 715, session_cm_id=FC4, text="Family Camp 4 - Child")],
        [ask(2025, summer=3000, family_camp=900)],
    )
    got = await read(FakeReads([unnamed, posting(2025, 750, "quest")], PILAR_ALWAYS, rows))
    (across,) = got.across
    assert (across.year, across.programs, across.aid_without_program) == (2025, ["summer", "family_camp"], 5000)
    assert (across.totals.price, across.totals.asked, across.totals.camp) == (7195, 3900, 5750)
    assert [p.program for p in got.programs] == ["summer", "family_camp"]
    assert season_of(got, 2025).aid_under_across
    assert season_of(got, 2025, "family_camp").aid_under_across


@pytest.mark.asyncio
async def test_the_old_sheet_says_which_camper_the_aid_was_for() -> None:
    def on_sheet(cm_id: int, amount: float) -> ReportedRecipient:
        return ReportedRecipient(2025, cm_id, HOME, "summer", "camp", "", d(amount), "Aid", 4, "personal_id")

    reads = FakeReads(
        [posting(2025, 3000)],
        [person(2025), person(2025, JASPER)],
        FamilyRows(
            [*here(2025), *here(2025, cm_id=JASPER, session_cm_id=STARTER)],
            [fee(2025, 6480), fee(2025, 1795, JASPER, STARTER)],
            sheet=[on_sheet(PILAR, 2200), on_sheet(JASPER, 800)],
        ),
    )
    season = season_of(await read(reads), 2025)
    assert [(c.first_name, c.camp, c.split_recorded) for c in season.campers] == [
        ("Pilar", 2200, True), ("Jasper", 800, True),
    ]  # fmt: skip


@pytest.mark.asyncio
async def test_a_line_nobody_has_decided_is_named_and_counted_nowhere() -> None:
    lines = [posting(2025, 3200), posting(2025, 111, key="a line nobody knows")]
    got = await read(FakeReads(lines, PILAR_ALWAYS, FamilyRows(here(2025), [fee(2025, 6480)])))
    assert [(u.year, u.amount) for u in got.undecided] == [(2025, 111)]
    totals = season_of(got, 2025).totals
    assert totals is not None
    assert (totals.camp, totals.outside) == (3200, 0)


@pytest.mark.asyncio
async def test_an_undecided_line_is_named_in_a_season_with_rounds_too() -> None:
    got = await read(FakeReads([posting(2026, 111, key="a line nobody knows")], PILAR_ALWAYS))
    assert [(u.year, u.amount) for u in got.undecided] == [(2026, 111)]


@pytest.mark.asyncio
async def test_family_camp_asks_once_per_household() -> None:
    """Each child's form can repeat the family's one ask; two homes each ask for their own."""
    reads = FakeReads(
        [posting(2025, 900, "family_camp")],
        [
            person(2025),
            person(2025, JASPER),
            replace(person(2025, JASPER), person_cm_id=1000003, household_cm_id=OTHER_HOME),
        ],
        FamilyRows(
            here(2025, session_cm_id=FC4),
            asks=[
                ask(2025, family_camp=1000),
                ask(2025, JASPER, family_camp=1000),
                ask(2025, 1000003, family_camp=400),
            ],
        ),
        [link(2025, HOME), link(2025, OTHER_HOME)],
    )
    season = season_of(await read(reads), 2025, "family_camp")
    assert season.totals is not None
    assert season.totals.asked == 1400
    assert [c.person_cm_id for c in season.campers] == [0]


@pytest.mark.asyncio
async def test_a_weekend_billed_with_no_child_registered_is_still_the_familys() -> None:
    rows = FamilyRows(fees=[FeeRow(2025, FeeLine(HOME, 0, 0, "Family Camp 4 - Adult", d(1430), 2))])
    got = await read(FakeReads([posting(2025, 400, "family_camp")], PILAR_ALWAYS, rows))
    (camper,) = season_of(got, 2025, "family_camp").campers
    assert [(s.name, s.people, s.price) for s in camper.sessions] == [("Family Camp 4: Labor Day Weekend", 2, 1430)]


@pytest.mark.asyncio
async def test_a_weekend_campminder_dropped_never_takes_its_replacements_fees() -> None:
    """Deleted and made again under the same name: an adult's line finds its weekend by that name."""
    dropped = SimpleNamespace(
        **{**vars(session(2025, 800999, "Family Camp 4", "family", 3)), "retired_at": "2025-02-01"}
    )
    rows = FamilyRows(
        here(2025, session_cm_id=FC4), [FeeRow(2025, FeeLine(HOME, 0, 0, "Family Camp 4 - Adult", d(1430), 2))]
    )
    reads = FakeReads([posting(2025, 400, "family_camp")], PILAR_ALWAYS, rows, sessions_=[*SESSIONS, dropped])
    (camper,) = season_of(await read(reads), 2025, "family_camp").campers
    assert [(s.session_cm_id, s.price) for s in camper.sessions] == [(FC4, 1430)]


# --- what changed ------------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_a_kept_session_with_a_new_length_says_what_it_was() -> None:
    reads = FakeReads([posting(2024, 900), posting(2027, 900)], PILAR_ALWAYS, FamilyRows(here(2024, 2027)))
    got = await read(reads)
    (now,) = season_of(got, 2027).campers[0].sessions
    assert (now.nights, now.nights_before, now.nights_before_year) == (12, 19, 2024)
    (then,) = season_of(got, 2024).campers[0].sessions
    assert (then.nights, then.nights_before) == (19, None)


@pytest.mark.asyncio
async def test_a_program_that_runs_all_year_has_no_nights() -> None:
    """Its dates are the months it meets, so they are no stay, and a longer year is no change to name."""
    rows = FamilyRows([RegistrationRow(y, PILAR, YEAR_1) for y in (2024, 2025)])
    sessions = [a_longer_one(s) if (s.year, s.cm_id) == (2025, YEAR_1) else s for s in SESSIONS]
    reads = FakeReads([posting(2025, 900, "bmitzvah")], PILAR_ALWAYS, rows, sessions_=sessions)
    (now,) = season_of(await read(reads), 2025, "bmitzvah").campers[0].sessions
    assert (now.nights, now.nights_before) == (None, None)


@pytest.mark.asyncio
async def test_family_school_meets_through_the_school_year_so_it_has_no_nights() -> None:
    school = [
        replace_dates(session(y, SCHOOL, "Family School", "school", 1), f"{y - 1}-10-{y - 2015:02d}", f"{y}-05-03")
        for y in (2024, 2025)
    ]
    rows = FamilyRows([RegistrationRow(y, PILAR, SCHOOL) for y in (2024, 2025)])
    reads = FakeReads([posting(2025, 900, "family_school")], PILAR_ALWAYS, rows, sessions_=[*SESSIONS, *school])
    (now,) = season_of(await read(reads), 2025, "family_school").campers[0].sessions
    assert (now.name, now.nights, now.nights_before) == ("Family School", None, None)


@pytest.mark.asyncio
async def test_a_session_that_ends_the_day_it_starts_has_no_nights() -> None:
    day = session(2025, 700020, "Trial Day", "main", 0)
    rows = FamilyRows(here(2025, session_cm_id=700020))
    reads = FakeReads([posting(2025, 900)], PILAR_ALWAYS, rows, sessions_=[*SESSIONS, day])
    (now,) = season_of(await read(reads), 2025).campers[0].sessions
    assert now.nights is None


@pytest.mark.asyncio
async def test_a_session_that_was_one_day_before_has_no_length_to_name() -> None:
    """It had no nights then, so the note never says "up from 0"."""
    days = [session(2024, 700020, "Trial Day", "main", 0), session(2025, 700020, "Trial Day", "main", 3)]
    rows = FamilyRows([*here(2024, session_cm_id=700020), *here(2025, session_cm_id=700020)])
    reads = FakeReads([posting(2024, 900), posting(2025, 900)], PILAR_ALWAYS, rows, sessions_=[*SESSIONS, *days])
    (now,) = season_of(await read(reads), 2025).campers[0].sessions
    assert (now.nights, now.nights_before) == (3, None)


@pytest.mark.asyncio
async def test_an_all_gender_cabin_is_its_sessions_own_length_story() -> None:
    rows = FamilyRows([*here(2026), *here(2027, session_cm_id=AG2)])
    got = await read(FakeReads(people_=PILAR_ALWAYS, rows=rows), AIDED_2027)
    assert season_of(got, 2027).campers[0].sessions[0].nights_before == 19


@pytest.mark.asyncio
async def test_a_session_carries_its_type_so_the_screen_can_shorten_its_name() -> None:
    rows = FamilyRows([*here(2025), RegistrationRow(2026, PILAR, AG2)])
    got = await read(FakeReads([posting(2025, 900)], PILAR_ALWAYS, rows), AIDED_2027)
    assert season_of(got, 2025).campers[0].sessions[0].session_type == "main"
    assert season_of(got, 2026).campers[0].sessions[0].session_type == "ag"


@pytest.mark.asyncio
async def test_a_session_the_family_did_not_go_to_before_has_no_length_note() -> None:
    rows = FamilyRows([*here(2026, session_cm_id=STARTER), *here(2027)])
    got = await read(FakeReads(people_=PILAR_ALWAYS, rows=rows), AIDED_2027)
    assert season_of(got, 2027).campers[0].sessions[0].nights_before is None


@pytest.mark.asyncio
async def test_a_new_and_a_missing_camper_are_named_against_the_last_season_here() -> None:
    people = [*PILAR_ALWAYS, *(person(y, JASPER) for y in range(2022, 2028))]
    rows = FamilyRows([*here(2023, 2025), *here(2025, 2027, cm_id=JASPER)])
    got = await read(FakeReads([posting(2023, 900)], people, rows))
    joined, left = season_of(got, 2025).campers_before, season_of(got, 2027).campers_before
    assert joined is not None
    assert (joined.year, joined.count, joined.added, joined.gone) == (2023, 1, ["Jasper"], [])
    assert left is not None
    assert (left.year, left.count, left.added, left.gone) == (2025, 2, [], ["Pilar"])
    assert season_of(got, 2023).campers_before is None


@pytest.mark.asyncio
async def test_a_camper_who_skipped_a_season_is_back_not_new() -> None:
    people = [*PILAR_ALWAYS, *(person(y, JASPER) for y in range(2022, 2028))]
    rows = FamilyRows([*here(2023, 2025, 2026), *here(2023, 2026, cm_id=JASPER)])
    got = await read(FakeReads([posting(2023, 900)], people, rows))
    returned = season_of(got, 2026).campers_before
    assert returned is not None
    assert (returned.year, returned.added, returned.back, returned.gone) == (2025, [], ["Jasper"], [])


# --- seasons with rounds -----------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_a_season_with_rounds_is_the_requests_grids_own() -> None:
    season = priced_season(2026, [(record("r1"), (2400, 500, 300), 6690)], camp_lines=(camp_line(3200),))
    rows = FamilyRows(here(2026), [fee(2026, 6000)], [ask(2026, summer=9999)])
    got = season_of(await read(FakeReads(people_=PILAR_ALWAYS, rows=rows), FakeSeasons({2026: season})), 2026)
    assert got.totals is not None
    assert (got.totals.price, got.totals.asked, got.totals.rounds, got.totals.camp) == (
        6690,
        3500,
        [2400, 500, 300],
        3200,
    )


@pytest.mark.asyncio
async def test_the_read_says_how_much_campminder_holds_beyond_the_rounds() -> None:
    season = priced_season(2026, [(record("r1"), (2400,), 6690)], camp_lines=(camp_line(2650),))
    got = season_of(await read(FakeReads(people_=PILAR_ALWAYS), FakeSeasons({2026: season})), 2026)
    assert got.totals is not None
    assert (got.totals.camp, got.totals.camp_beyond_rounds) == (2650, 250)
    assert got.campers[0].camp_beyond_rounds == 250


@pytest.mark.asyncio
async def test_only_the_dashboards_own_season_is_so_far() -> None:
    """2026 can still change while 2027 is the season, but it is no season in progress."""
    seasons = FakeSeasons({y: priced_season(y, [(record(f"r{y}", year=y), (1000,), 6690)]) for y in (2026, 2027)})
    got = await read(FakeReads(people_=PILAR_ALWAYS), seasons)
    assert [(s.year, s.so_far) for s in program(got).seasons] == [(2027, True), (2026, False)]


@pytest.mark.asyncio
async def test_a_request_no_aid_form_made_shows_its_aid_and_no_ask() -> None:
    added = record("r1", key=f"added:{S2}")
    season = priced_season(2026, [(added, (1000,), 6690)])
    got = season_of(await read(FakeReads(people_=PILAR_ALWAYS), FakeSeasons({2026: season})), 2026)
    assert got.totals is not None
    assert (got.totals.asked, got.totals.camp) == (None, 1000)


@pytest.mark.asyncio
async def test_a_request_of_another_family_or_no_longer_live_is_left_out() -> None:
    others = [
        (record("r1"), (1000.0,), 6690.0),
        (record("r2", household=STRANGER, person_cm_id=1000050), (7000.0,), 6690.0),
        (record("r3", status="withdrawn", key="other"), (), 6690.0),
    ]
    season = priced_season(2026, others, camp_lines=(camp_line(1000), camp_line(7000, STRANGER)))
    got = season_of(await read(FakeReads(people_=PILAR_ALWAYS), FakeSeasons({2026: season})), 2026)
    assert got.totals is not None
    assert (got.totals.price, got.totals.camp) == (6690, 1000)


@pytest.mark.asyncio
async def test_a_cancelled_requests_ask_is_one_for_somebody_not_here() -> None:
    """As in the seasons before rounds. A camper who only changed session is here, and asked once."""
    cancelled = {rid: Cancellation("campminder", None, None, "") for rid in ("r2", "r3")}
    requests = [
        (record("r1"), (1000.0,), 6690.0),
        (record("r2", person_cm_id=JASPER, ask=1500), (), None),
        (record("r3", session_cm_id=STARTER, key="starter", ask=800), (), None),
    ]
    seasons = FakeSeasons(
        {
            2026: priced_season(2026, requests, cancellations=cancelled),
            2027: priced_season(2027, [(replace(requests[1][0], year=2027), (), None)], cancellations=cancelled),
        }
    )
    got = await read(FakeReads(people_=PILAR_ALWAYS), seasons)
    both = season_of(got, 2026)
    assert both.totals is not None
    assert (both.totals.asked, both.asked_not_here) == (3500, 1500)
    away = season_of(got, 2027)
    assert (away.kind, away.asked_not_here) == ("away", 1500)


@pytest.mark.asyncio
async def test_an_outside_grant_counts_from_the_grants_register_with_its_camper() -> None:
    def grant(**kw: Any) -> RegisterRow:
        base = RegisterRow(
            "ledger", 1, "", HOME, 0, "none", 0, "summer", "community", GRANT_LINE, d(500), "2026-04-01", None, False,
            "", False, True, "", (),
        )  # fmt: skip
        return replace(base, **kw)

    register = (
        grant(person_cm_id=PILAR),
        grant(amount=d(100), requests=(RequestShare("r1", d(100)),), program_family=""),
        grant(amount=d(40), counts=False, is_reversed=True),
        grant(kind="commitment", amount=d(30), counts=False, cancelled=True),
        grant(amount=d(70), household_cm_id=STRANGER),
    )
    season = priced_season(2026, [(record("r1"), (1000,), 6690)], register=register)
    got = season_of(await read(FakeReads(people_=PILAR_ALWAYS), FakeSeasons({2026: season})), 2026)
    assert got.totals is not None
    assert got.totals.outside == 600
    assert got.campers[0].outside == 600


@pytest.mark.asyncio
async def test_a_live_grant_line_on_no_camper_counts_as_it_did_in_the_seasons_before() -> None:
    """The grants register counts one toward no request until it is on a camper (a family who never asked the camp for
    aid has none). The money is posted all the same, so the family's share is less by it."""
    line = RegisterRow(
        "ledger", 1, "", HOME, 0, "none", 0, "", "community", GRANT_LINE, d(700), "2026-04-01", None, False, "", False,
        False, "", (), line_program_family="summer",
    )  # fmt: skip
    season = bare_season(2026, register=(line,))
    rows = FamilyRows(here(2026), [fee(2026, 6690)])
    totals = season_of(await read(FakeReads(people_=PILAR_ALWAYS, rows=rows), FakeSeasons({2026: season})), 2026).totals
    assert totals is not None
    assert (totals.camp, totals.outside, totals.family_share) == (0, 700, 5990)


@pytest.mark.asyncio
@pytest.mark.parametrize("side", ["camp", "outside"])
async def test_a_line_with_no_program_goes_to_the_only_one_it_could_be_for_in_a_season_with_rounds_too(
    side: str,
) -> None:
    unnamed: dict[str, Any] = {"transaction_cm_id": 77, "candidate_program_families": ["quest", "summer"]}
    if side == "camp":
        lines = [posting(2026, 500, "", **unnamed)]
        season = bare_season(2026, camp_lines=(replace(camp_line(500, program_family=""), transaction_cm_id=77),))
    else:
        lines = [posting(2026, 500, "", key=GRANT_LINE, **unnamed)]
        grant = RegisterRow(
            "ledger", 77, "", HOME, 0, "none", 0, "", "community", GRANT_LINE, d(500), "2026-04-01", None, False, "",
            False, False, "", (),
        )  # fmt: skip
        season = bare_season(2026, register=(grant,))
    rows = FamilyRows([*here(2026), *here(2026, session_cm_id=FC4)], [fee(2026, 6690)])
    got = await read(FakeReads(lines, PILAR_ALWAYS, rows), FakeSeasons({2026: season}))
    assert got.across == []
    totals = season_of(got, 2026).totals
    assert totals is not None
    assert (totals.camp, totals.outside) == ((500, 0) if side == "camp" else (0, 500))


@pytest.mark.asyncio
async def test_a_camper_named_only_by_a_request_is_read_and_named_too() -> None:
    """A child of another home whose aid this household asked for."""
    season = priced_season(2026, [(record("r1", person_cm_id=JASPER), (1000,), 6690)])
    reads = FakeReads(people_=[person(2026, JASPER, STRANGER)])
    (camper,) = season_of(await read(reads, FakeSeasons({2026: season})), 2026).campers
    assert camper.first_name == "Jasper"


@pytest.mark.asyncio
async def test_a_family_with_nothing_to_show_answers_empty() -> None:
    got = await read(FakeReads())
    assert (got.programs, got.across, got.undecided) == ([], [], [])
