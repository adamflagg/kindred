"""Every figure staff can click on Overview, Waitlist, Cancellations and Retention opens a list as long as the figure.

One made-up pair of seasons is served to each page and to the list behind it (`DrilldownService`), and the page's own
click is replayed for every figure, in every kind of pick the session filter offers. The seasons hold what has parted a
card from its list before: all-gender cabins, a session that runs in two parts, a teen trip outside the summer, a Family
Camp weekend, campers in several sessions, moves within a program, campers back after withdrawing, aged-out grades, schools
and cities with no tidied name, and returners from outside the picked group.

A new clickable figure needs its line in the page's function below: the breakdown type and value its click sends.

One bar is longer than its list on purpose (owner, 2026-12-23): "Enrollment by Session Length" counts a camper once per
session, as Overview's length table does, so a camper in two sessions of one length counts twice on its bar and is one row
on its list. On At Camp a line under the bar says so. The bar is held to the sessions named on the rows (`by_session`).
"""

import random
from collections.abc import AsyncIterator
from dataclasses import replace
from types import SimpleNamespace
from typing import Any, NamedTuple
from unittest.mock import AsyncMock

import pytest

from api.services.cancellation_service import CancellationService
from api.services.drilldown_service import DrilldownService
from api.services.registration_service import RegistrationService
from api.services.retention_service import RetentionService
from api.services.session_availability_service import SessionAvailabilityService
from api.services.waitlist_service import WaitlistService
from api.utils.session_metrics import Picked
from bunking.session_lineage import LineageRow
from tests.unit.api.conftest import create_mock_session, wire_day_applied, wire_session_lineages

LAST, THIS = 2026, 2027
CAMP = ["main", "embedded", "ag"]
QUEST, TEENS = ["quest"], ["scit", "tli"]
CANCELLED = ["cancelled", "withdrawn", "dismissed"]
ONE, TWO, CABIN, TWO_A, NORTH, SOUTH, TRIP, LEADERS, STAFF, WINTER, FAMILY, STARTER = range(1, 13)
IN_BOTH = 1  # this camper holds a spot in Session 2 and in its all-gender cabin, in both seasons
MOVED = {2: (CABIN, TWO), 3: (NORTH, SOUTH)}  # camper: (left, now in). They only moved inside a session


def _sessions(year: int) -> dict[int, Any]:
    """A season's sessions, with ids of its own: ``_sid`` turns the names above into them."""
    rows = [
        (ONE, "Session 1", "main", "06-13", "06-19", None),
        (TWO, "Session 2", "main", "06-20", "07-03", None),
        (CABIN, "All-Gender Cabin", "ag", "06-20", "07-03", TWO),
        (TWO_A, "Session 2a", "embedded", "06-20", "06-26", None),
        (NORTH, "Session 3 North", "main", "07-04", "07-17", None),
        (SOUTH, "Session 3 South", "main", "07-18", "07-31", None),
        (TRIP, "Rock Quest", "quest", "06-20", "07-03", None),
        (LEADERS, "Teen Leaders", "tli", "06-20", "07-17", None),
        (STAFF, "Counselors in Training", "scit", "07-04", "07-24", None),
        (WINTER, "Winter City Trip", "scit", "02-14", "02-20", None),  # outside the summer: counted nowhere
        (FAMILY, "Family Weekend", "family", "08-28", "08-31", None),  # another program: counted nowhere
    ]
    if year == LAST:  # inside Session 2, and not offered this year: added to it when Session 2 is picked
        rows.append((STARTER, "Starter Camp", "embedded", "06-28", "07-03", None))
    return {
        _sid(year, n): create_mock_session(
            _sid(year, n),
            name,
            year,
            kind,
            f"{year}-{start}",
            f"{year}-{end}",
            parent_id=_sid(year, parent) if parent else None,
        )
        for n, name, kind, start, end, parent in rows
    }


def _sid(year: int, n: int) -> int:
    return year * 100 + n


SESSIONS = {year: _sessions(year) for year in (LAST, THIS)}
# Every session goes on from last year's, and Session 3 runs in two parts
LINEAGES = [
    LineageRow(year, _sid(year, n), f"SUM:{'three' if n in (NORTH, SOUTH) else n}", role=role)
    for year in (LAST, THIS)
    for n in (ONE, TWO, TWO_A, NORTH, SOUTH, TRIP, LEADERS, STAFF)
    for role in ["part" if n in (NORTH, SOUTH) else "member"]
]


def _persons(year: int, rng: random.Random) -> dict[int, Any]:
    out = {}
    for pid in range(1, 241):
        born = rng.choice([None, *range(2009, 2020)])
        # As the family typed it, and the tidied name: some have only the first
        typed_school, school = rng.choice(
            [("riverside elem", "Riverside"), ("Oak Valley", "Oak Valley"), ("Hillcrest", ""), ("", "")]
        )
        typed_city, city = rng.choice([("Springfield", "Springfield, IL"), ("Shelbyville", ""), ("", "")])
        out[pid] = SimpleNamespace(
            cm_id=pid,
            year=year,
            first_name=f"Camper{pid}",
            last_name="Testfamily",
            preferred_name=None,
            grade=7 if pid == IN_BOTH else rng.choice([None, 3, 5, 7, 9, 10, 10, 11, 12]),
            gender=rng.choice(["F", "M", ""]),
            gender_identity_name=rng.choice(["", "", "Girl/woman", "Non-binary"]),
            gender_identity_write_in="",
            years_at_camp=rng.choice([None, 0, 1, 1, 2, 5]),
            birthdate=f"{born}-04-02" if born else "",
            school=typed_school,
            normalized_school=school,
            address_city=typed_city,
            address_state=city[-2:],
            normalized_city=city,
            normalized_congregation=rng.choice(["Beth Test", ""]),
            parent_names=[],
            primary_childhood_household="",
            retired_at="",
        )
    return out


def _season(year: int, rng: random.Random) -> tuple[list[Any], list[Any]]:
    """The season's records and the status changes behind them: most campers in one session, some in up to three."""
    records, changes = [], []
    for pid in range(1, 241):
        picks = rng.sample([n for n in range(1, 13) if _sid(year, n) in SESSIONS[year]], rng.choice([0, 1, 1, 1, 2, 3]))
        for n in [TWO, CABIN] if pid == IN_BOTH else picks:
            status = rng.choice(["enrolled", "enrolled", "enrolled", "waitlisted", *CANCELLED, "applied"])
            status = "enrolled" if pid == IN_BOTH else status
            session = SESSIONS[year][_sid(year, n)]
            records.append(
                SimpleNamespace(
                    person_id=pid,
                    year=year,
                    status=status,
                    effective_date=f"{year - 1}-11-15",
                    enrollment_date=f"{year - 1}-12-01 20:00:00.000Z",
                    expand={"session": session},
                )
            )
            before = rng.choice(["", "waitlisted", "applied", "enrolled", "incomplete", *CANCELLED])
            if before and before != status and (status in CANCELLED or before in ("waitlisted", *CANCELLED)):
                changes.append(
                    SimpleNamespace(
                        person_id=pid, year=year, old_status=before, new_status=status, expand={"session": session}
                    )
                )
    records = [r for r in records if r.person_id not in MOVED]
    changes = [c for c in changes if c.person_id not in MOVED]
    for pid, places in MOVED.items():
        for n, status in zip(places, ("cancelled", "enrolled"), strict=True):
            expand = {"session": SESSIONS[year][_sid(year, n)]}
            records.append(
                SimpleNamespace(
                    person_id=pid,
                    year=year,
                    status=status,
                    effective_date=f"{year - 1}-11-15",
                    enrollment_date=f"{year - 1}-12-01 20:00:00.000Z",
                    expand=expand,
                )
            )
            if status == "cancelled":
                changes.append(
                    SimpleNamespace(person_id=pid, year=year, old_status="enrolled", new_status=status, expand=expand)
                )
    return records, changes


@pytest.fixture(scope="module")
def repo() -> Any:
    rng = random.Random(20271223)
    persons = {year: _persons(year, rng) for year in (LAST, THIS)}
    seasons = {year: _season(year, rng) for year in (LAST, THIS)}
    history = [
        SimpleNamespace(person_id=r.person_id, year=year, expand=r.expand)
        for year, (records, _) in seasons.items()
        for r in records
        if r.status == "enrolled"
    ]

    def attendees(year: int, status_filter: Any = None) -> list[Any]:
        wanted = status_filter if isinstance(status_filter, list) else [status_filter or "enrolled"]
        return [r for r in seasons[year][0] if r.status in wanted]

    def changes(year: int, old_status: str | None = None, new_statuses: Any = None) -> list[Any]:
        return [r for r in seasons[year][1] if old_status in (None, r.old_status) and r.new_status in new_statuses]

    def sessions(year: int, session_types: Any = None) -> dict[int, Any]:
        return {
            sid: s for sid, s in SESSIONS.get(year, {}).items() if not session_types or s.session_type in session_types
        }

    def with_persons(year: int, status_filter: Any = None) -> list[Any]:
        found = attendees(year, status_filter)
        return [
            SimpleNamespace(**vars(r) | {"expand": r.expand | {"person": persons[year][r.person_id]}}) for r in found
        ]

    fake = AsyncMock()
    wire_day_applied(fake)
    fake.fetch_attendees.side_effect = attendees
    fake.fetch_attendees_with_persons.side_effect = with_persons
    fake.fetch_availability_config.return_value = []
    fake.fetch_status_history.side_effect = changes
    fake.fetch_sessions.side_effect = sessions
    fake.fetch_persons.side_effect = lambda year: persons[year]
    fake.fetch_summer_enrollment_history.side_effect = lambda ids, max_year: [
        r for r in history if r.person_id in ids and r.year <= max_year
    ]
    fake.fetch_drilldown_households.return_value = {}
    fake.fetch_bunk_assignments.return_value = []
    wire_session_lineages(fake, SESSIONS, LINEAGES)
    return fake


class Click(NamedTuple):
    """One clickable figure: what its click sends, and the number shown (with how many of them returned, if it says).

    ``by_session``: the number counts a camper once per session, so it is held to the sessions named on the list's rows.
    """

    type: str
    value: str
    shown: int
    ask: dict[str, Any]
    returned: int | None = None
    by_session: bool = False


Figures = AsyncIterator[Click]


def _or_null(value: Any) -> str:
    return "null" if value is None else str(value)


def _every_part(pick: dict[str, Any]) -> dict[str, Any]:
    """Overview's and Waitlist's lists ask for every part of a picked session that runs in parts."""
    picked: Picked = pick["picked"]
    return pick | {"picked": replace(picked, all_parts=bool(picked.sessions))}


async def _overview(repo: Any, pick: dict[str, Any]) -> Figures:
    pick = _every_part(pick)
    ask = {"status_filter": ["enrolled"]} | pick
    page = await RegistrationService(repo).calculate_registration(THIS, **pick)
    yield Click("status", "enrolled", page.total_enrolled, ask)
    yield Click("waitlist_total", "all", page.total_waitlisted or 0, ask)
    yield Click("cancellation_total", "all", page.total_cancelled, ask | {"status_filter": ["cancelled"]})
    yield Click("returning_status", "new", page.new_vs_returning.new_count, ask)
    yield Click("returning_status", "returning", page.new_vs_returning.returning_count, ask)
    for gender in page.by_gender:
        yield Click("gender", gender.gender, gender.count, ask)
    for grade in page.by_grade:
        yield Click("grade", _or_null(grade.grade), grade.count, ask)
    for bar in page.by_gender_grade:
        yield Click("grade", _or_null(bar.grade), bar.total, ask)
    for age in page.by_age:
        yield Click("age_band", age.band, age.count, ask)
    for summers in page.by_summer_years:
        yield Click("years_at_camp", str(summers.summer_years), summers.count, ask)
    for first in page.by_first_summer_year:
        yield Click("first_summer_year", str(first.first_summer_year), first.count, ask)
    if not pick["picked"].one_session:  # hidden with one session picked
        for row in page.by_session:
            yield Click("session", str(row.session_cm_id), row.count, ask)
        for length in page.by_session_length_by_session:
            yield Click("session_length", length.length_category, length.total, ask, by_session=True)
        for length_bar in page.by_gender_by_session_length:
            yield Click("session_length", length_bar.length_category, length_bar.total, ask)


async def _waitlist(repo: Any, pick: dict[str, Any]) -> Figures:
    ask = {"status_filter": ["waitlisted"]} | _every_part(pick)
    page = await WaitlistService(repo).calculate_waitlist(THIS, **pick)
    yield Click("waitlist_total", "all", page.total_waitlisted, ask)
    yield Click("waitlist_no_enrollment", "true", page.waitlisted_no_enrollment, ask)
    yield Click("waitlist_has_enrollment", "true", page.waitlisted_has_enrollment, ask)
    yield Click("waitlist_accepted", "true", page.total_accepted, ask)
    yield Click("waitlist_declined", "true", page.total_declined, ask)
    for row in page.by_session:
        yield Click("waitlist_total", str(row.session_cm_id), row.waitlisted, ask)
    for grade in page.by_grade:
        yield Click("grade", _or_null(grade.grade), grade.count, ask)
    for gender in page.by_gender:
        yield Click("gender", gender.gender, gender.count, ask)


async def _cancellations(repo: Any, pick: dict[str, Any]) -> Figures:
    ask = {"status_filter": CANCELLED}
    page = await CancellationService(repo).calculate_cancellations(THIS, **pick)
    yield Click("cancellation_total", "all", page.total_cancelled, ask)
    yield Click("cancellation_was_enrolled", "true", page.was_enrolled or 0, ask)
    yield Click("cancellation_was_waitlisted", "true", page.was_waitlisted or 0, ask)
    yield Click("cancellation_was_applied", "true", page.was_applied or 0, ask)
    yield Click("cancellation_other_prior", "true", page.other_prior_status or 0, ask)
    yield Click("cancellation_has_other_sessions", "true", page.has_other_sessions, ask)
    yield Click("cancellation_no_other_sessions", "true", page.no_other_sessions, ask)
    yield Click("cancellation_re_enrolled", "true", page.total_re_enrolled or 0, ask)
    for row in page.by_session:
        yield Click("cancellation_total", str(row.session_cm_id), row.total_cancelled, ask)
    for grade in page.by_grade:
        yield Click("grade", _or_null(grade.grade), grade.count, ask)
    for gender in page.by_gender:
        yield Click("gender", gender.gender, gender.count, ask)


async def _retention(repo: Any, pick: dict[str, Any], transition: bool = False) -> Figures:
    """Retention lists last season's campers. Its charts show how many there were and how many of them returned."""
    page = await RetentionService(repo).calculate_retention(LAST, THIS, include_teen_pipeline=transition, **pick)
    ask = {"status_filter": ["enrolled"], "compare_year": THIS, "include_teen_pipeline": transition}
    everyone, back = page.base_year_total, page.returned_count
    yield Click("retention_all", "all", everyone, ask, back)
    yield Click("retention_returned", "all", back, ask, back)
    yield Click("retention_not_returned", "all", everyone - back, ask, 0)
    # This year's session holds this year's campers: its bar's returned count is the part that was here last year
    for bar in page.by_session:
        yield Click("retention_session", str(bar.session_cm_id), bar.returned_count, ask, bar.returned_count)
    for gender in page.by_gender:
        # The pie holds the campers who returned, and so does the list its click opens
        yield Click(
            "gender", gender.gender, gender.returned_count, ask | {"returned_only": True}, gender.returned_count
        )
    for grade in page.by_grade:
        yield Click("grade", _or_null(grade.grade), grade.base_count, ask, grade.returned_count)
    for summers in page.by_summer_years:
        yield Click("summer_years", str(summers.summer_years), summers.base_count, ask, summers.returned_count)
    for first in page.by_first_summer_year:
        yield Click("first_summer_year", str(first.first_summer_year), first.base_count, ask, first.returned_count)
    for city in page.by_city:
        yield Click("city", city.city, city.base_count, ask, city.returned_count)
    for school in page.by_school:
        yield Click("school", school.school, school.base_count, ask, school.returned_count)
    for synagogue in page.by_synagogue:
        yield Click("synagogue", synagogue.synagogue, synagogue.base_count, ask, synagogue.returned_count)


async def _retention_with_transition(repo: Any, pick: dict[str, Any]) -> Figures:
    async for click in _retention(repo, pick, transition=True):
        yield click


PICKS: dict[str, dict[str, Any]] = {
    "all summer": {"session_types": [*CAMP, *QUEST, *TEENS], "picked": Picked()},
    "at camp": {"session_types": CAMP, "picked": Picked()},
    "quests": {"session_types": QUEST, "picked": Picked()},
    "teens": {"session_types": TEENS, "picked": Picked()},
    "one week": {"session_types": CAMP, "picked": Picked(lengths="1-week")},
    "two weeks": {"session_types": CAMP, "picked": Picked(lengths="2-week")},
    "a session with an all-gender cabin": {"session_types": [*CAMP, *QUEST], "picked": Picked(_sid(THIS, TWO))},
    "an embedded session": {"session_types": [*CAMP, *QUEST], "picked": Picked(_sid(THIS, TWO_A))},
    "one part of a session in two": {"session_types": [*CAMP, *QUEST], "picked": Picked(_sid(THIS, NORTH))},
    "two sessions": {
        "session_types": [*CAMP, *QUEST],
        "picked": Picked((_sid(THIS, TWO), _sid(THIS, NORTH))),
    },
    "a session, the quests and a teen program": {
        "session_types": [*CAMP, *QUEST, "scit"],
        "picked": Picked(_sid(THIS, TWO), kinds=(*QUEST, "scit")),
    },
    "two lengths": {"session_types": CAMP, "picked": Picked(lengths=("1-week", "2-week"))},
}
PAGES = {
    "overview": (_overview, THIS),
    "waitlist": (_waitlist, THIS),
    "cancellations": (_cancellations, THIS),
    "retention": (_retention, LAST),
    "retention, camp to teen transition on": (_retention_with_transition, LAST),
}


@pytest.mark.asyncio
@pytest.mark.parametrize("pick", PICKS)
@pytest.mark.parametrize("page", PAGES)
async def test_every_clickable_figure_is_the_length_of_its_list(repo: Any, page: str, pick: str) -> None:
    figures, listed_year = PAGES[page]
    checked, parted = 0, []
    async for click in figures(repo, PICKS[pick]):
        rows = await DrilldownService(repo).get_attendees_for_breakdown(
            listed_year, click.type, click.value, **(PICKS[pick] | click.ask)
        )
        shown = (click.shown, click.returned)
        count = sum(len(r.sessions) for r in rows) if click.by_session else len(rows)
        listed = (count, None if click.returned is None else sum(r.is_returning for r in rows))
        checked += click.shown > 0
        # Two charts can send the same click, so each figure is held on its own
        if listed != shown:
            parted.append((click.type, click.value, listed, shown))
    assert checked >= 5, "the made-up season must give this page figures to check"
    assert parted == [], "(click, value, list, figure)"


@pytest.mark.asyncio
@pytest.mark.parametrize("statuses", [CANCELLED, ["cancelled"]], ids=["cancellations", "overview"])
@pytest.mark.parametrize("pick", PICKS)
async def test_the_cancelled_list_holds_only_campers_who_left_a_session(
    repo: Any, pick: str, statuses: list[str]
) -> None:
    """A camper who only moved inside a session (its all-gender cabin, its other half) is still that session's."""
    whole = {_sid(THIS, CABIN): _sid(THIS, TWO), _sid(THIS, SOUTH): _sid(THIS, NORTH)}
    held = {
        (r.person_id, whole.get(sid, sid))
        for r in await repo.fetch_attendees(THIS, "enrolled")
        for sid in [r.expand["session"].cm_id]
    }
    rows = await DrilldownService(repo).get_attendees_for_breakdown(
        THIS,
        "cancellation_total",
        "all",
        status_filter=statuses,
        **_every_part(PICKS[pick]),
    )
    left = {(r.person_id, whole.get(s.session_cm_id, s.session_cm_id)) for r in rows for s in r.sessions}
    assert left
    assert left & held == set()


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("pick", "bars", "group"),
    [
        ("a session with an all-gender cabin", {TWO, STARTER}, {TWO, CABIN, STARTER}),
        ("an embedded session", {TWO_A}, {TWO_A}),
    ],
)
async def test_a_session_picked_on_retention_reads_as_its_own_bars(
    repo: Any, pick: str, bars: set[int], group: set[int]
) -> None:
    """The cards and "Retention by <last year> Session" count one group: last year's session, its all-gender cabins and
    the embedded session that ran inside it and isn't offered this year. One that goes on this year stays its own.
    """
    page = await RetentionService(repo).calculate_retention(LAST, THIS, **PICKS[pick])
    assert {b.session_cm_id for b in page.by_prior_session} == {_sid(LAST, n) for n in bars}
    if len(page.by_prior_session) == 1:
        [bar] = page.by_prior_session
        assert (page.base_year_total, page.returned_count) == (bar.base_count, bar.returned_count)

    rows = await DrilldownService(repo).get_attendees_for_breakdown(
        LAST, "retention_all", "all", compare_year=THIS, **PICKS[pick]
    )
    assert {s.session_cm_id for r in rows for s in r.sessions} == {_sid(LAST, n) for n in group}


@pytest.mark.asyncio
@pytest.mark.parametrize("view", ["all summer", "teens"])
async def test_a_teen_waitlist_number_on_availability_lists_its_campers(repo: Any, view: str) -> None:
    """Teen rows are gated to the summer, which the camp sessions define: the Teens view asks for none of those."""
    page = await SessionAvailabilityService(repo).calculate_availability(THIS, **PICKS[view])
    assert {row.session_type for row in page.teen_sessions} == set(TEENS)
    for row in page.teen_sessions:
        rows = await DrilldownService(repo).get_attendees_for_breakdown(
            THIS, "waitlist_teen_program", row.session_type, status_filter=["waitlisted"], **PICKS[view]
        )
        assert len(rows) == row.waitlisted > 0
