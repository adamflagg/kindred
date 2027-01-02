"""Forecast's Weekend and Bay Area programs (#3696): the server side of the two sections below the summer ones.

Nothing here enters a summer number, and no summer service reads it. ``all_programs`` adds the summer total the page
already shows to the two sections, in a row of its own.

- Enrolled is who had a place, by the day enrolled, in every season (analytics-counting-rules.md). A Family Camp weekend
  counts people (``family_camp_people.py``).
- "Last year" is as many days after EACH PROGRAM'S OWN sign-ups opened (owner, 2026-12-23), see ``_opening``. Once this
  year's program has started it is last year's final, as summer's is once the season is over.
- The same program in another season is its session lineage. What no row continues is said in ``not_offered``, so a
  section's rows add up to its total.
- Goals are the budget config's, as summer's are: ``session_<id>``, and ``type_hebrew`` for the one row of classes.
"""

from __future__ import annotations

import asyncio
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal
from typing import TYPE_CHECKING, Any, Final

from api.schemas.forecast import (
    ForecastPart,
    ForecastProgramSection,
    ForecastProgramsResponse,
    ForecastResponse,
    Opening,
    ProgramForecast,
    ProgramNotOffered,
    ProgramsNotOffered,
)
from api.schemas.not_compared import ApartSession, NotCompared
from api.services.applications import applied_on, is_applicant, synced_live
from api.services.camp_calendar import REGISTRATION_TIERS, get_camp_today
from api.services.day_enrolled import by_day_enrolled, enrolled_on
from api.services.family_camp_people import SeasonFamilies, WeekendPeople, families_of, weekend_people
from api.services.forecast_service import BAY_AREA_TYPES as _BAY_AREA
from api.services.forecast_service import EARLIER_SEASONS, ReadDay, first_day, read_day
from api.services.forecast_service import WEEKEND_TYPES as _WEEKEND
from api.services.metrics_repository import FamilyRate
from api.services.reconstruction import parse_date_only, people_once
from api.services.same_point import read_same_day_point, registration_anchor
from api.services.season_pairing import as_int, left_out, match_in
from api.services.session_lineage_loader import load_session_lineages
from api.utils.retired import is_retired
from api.utils.session_metrics import get_person_from_expand, get_session_from_expand, lineage_row_map
from bunking.camp_time import pacific_day
from bunking.logging_config import get_logger
from bunking.session_lineage import SCOPE_TYPES, TARGET_ROLES, SessionLineages

if TYPE_CHECKING:
    from api.services.metrics_repository import MetricsRepository

logger = get_logger(__name__)

_ENROLLED: Final = 2
_WAITLISTED: Final = 8
_FAMILY_CAMP: Final = frozenset({"family", "family_adult"})


def _name(session: Any) -> str:
    return str(getattr(session, "name", "") or "")


def _names_of(person: Any) -> set[tuple[str, str]]:
    """The (first, last) names someone goes by."""
    first, preferred, last = (str(getattr(person, f"{part}_name", "") or "") for part in ("first", "preferred", "last"))
    return {(first, last), (preferred, last)}


def _iso(day: date | None) -> str | None:
    return day.isoformat() if day else None


def _known(values: Iterable[float | None]) -> Any:
    """The sum of the ones there are; None when there is none."""
    found = [v for v in values if v is not None]
    return sum(found) if found else None


def _whole(values: Iterable[float | None]) -> Any:
    """The sum, or None when any is missing (or there is none): never a partial figure."""
    found = list(values)
    return None if not found or any(v is None for v in found) else sum(v for v in found if v is not None)


def _pct(part: float | None, whole: float | None) -> float | None:
    return round(part / whole * 100, 1) if part is not None and whole else None


def _times(people: int, price: float | None) -> float | None:
    return None if price is None else people * price


def _less(a: Any, b: Any) -> Any:
    return None if a is None or b is None else a - b


@dataclass(frozen=True)
class _Program:
    """One row: a session, the parts of one program, a weekend with its Adult Reg, or every Hebrew class."""

    name: str
    kind: str
    sessions: tuple[int, ...]
    """By date. Not its Adult Regs."""
    alone: tuple[int, ...] = ()
    """The Adult Regs of a weekend."""

    @property
    def goal_key(self) -> str:
        return "type_hebrew" if self.kind == "hebrew" else f"session_{self.sessions[0]}"

    @property
    def groups(self) -> list[tuple[int, ...]]:
        """The sessions across which a person counts once: each Hebrew class is its own."""
        return [(sid,) for sid in self.sessions] if self.kind == "hebrew" else [self.sessions]


@dataclass(frozen=True)
class _Season:
    """One season's programs outside summer and everyone in them."""

    year: int
    sessions: Mapping[int, Any]
    records: Mapping[int, list[Any]]
    """By session, dated by the day enrolled. One per person across the parts of a program."""
    applicants: Mapping[int, set[int]]
    """By session: everyone who ever began a sign-up, whatever became of it."""
    first_application: Mapping[int, date]
    reg_dates: dict[str, str]
    families: SeasonFamilies
    programs: list[_Program]

    @property
    def anchor(self) -> date | None:
        return registration_anchor(self.reg_dates)

    def held(self, sids: Iterable[int], day: ReadDay) -> set[int]:
        """Who had a place in any of ``sids`` at the end of ``day``; with no cutoff, who has one now."""
        records = [r for sid in sids for r in self.records.get(sid, ())]
        found = (
            [r for r in records if r.status_id == _ENROLLED]
            if day.cutoff is None
            else enrolled_on(records, day.cutoff, day.since)[0]
        )
        return {int(r.person_id) for r in found}

    def weekend(self, program: _Program, day: ReadDay) -> WeekendPeople:
        return self._people(program, *self._places(program, day))

    def _places(self, program: _Program, day: ReadDay) -> tuple[set[int], set[int]]:
        """(who is on the weekend itself, who is by its Adult Reg)."""
        if program.kind == "family_adult":
            return set(), self.held(program.sessions, day)
        return self.held(program.sessions, day), self.held(program.alone, day)

    def _people(
        self,
        program: _Program,
        enrolled: set[int],
        alone: set[int],
        already_in: Iterable[int] = (),
        placed: Iterable[int] = (),
    ) -> WeekendPeople:
        return weekend_people(
            enrolled,
            alone,
            first_day=first_day(self.sessions[program.sessions[0]]),
            families=self.families,
            began={person for sid in program.alone for person in self.applicants.get(sid, ())},
            already_in=frozenset(already_in),
            placed=frozenset(placed),
        )

    def count(self, program: _Program, day: ReadDay) -> int:
        if program.kind in _FAMILY_CAMP:
            return self.weekend(program, day).total
        return sum(len(self.held(group, day)) for group in program.groups)

    def waiting(self, program: _Program) -> int:
        """Who waits today and has no place."""

        def waits(sids: Iterable[int]) -> set[int]:
            return {int(r.person_id) for sid in sids for r in self.records.get(sid, ()) if r.status_id == _WAITLISTED}

        if program.kind not in _FAMILY_CAMP:
            return sum(len(waits(group) - self.held(group, ReadDay())) for group in program.groups)
        enrolled, alone = self._places(program, ReadDay())
        inside = enrolled | alone
        homes = {self.families.household(person) for person in inside}
        if program.kind == "family_adult":
            return self._people(program, set(), waits(program.sessions) - inside, homes).total
        # An adult whose family is on the weekend is in its number, whatever became of a sign-up of their own
        with_family = {self.families.household(person) for person in enrolled}
        asked = {p for p in waits(program.alone) - inside if self.families.household(p) not in with_family}
        # Nor is one the family's form names, when its number counts them: their own place would add nobody. One after
        # another, because a number can hold one of the two it names and not both
        own: set[int] = set()
        let_in, here = alone, self._people(program, enrolled, alone).total
        for person in sorted(asked):
            let_in = let_in | {person}
            before, here = here, self._people(program, enrolled, let_in).total
            if here > before:
                own.add(person)
        return self._people(program, waits(program.sessions) - inside, own, homes, alone).total

    def genders(self, program: _Program, day: ReadDay) -> tuple[int | None, int | None]:
        """(boys, girls) among the enrolled, each once per group; (None, None) when no one has a gender on file."""
        gender = {
            int(r.person_id): getattr(get_person_from_expand(r), "gender", None)
            for sid in program.sessions
            for r in self.records.get(sid, ())
        }
        found = [gender.get(person) for group in program.groups for person in self.held(group, day)]
        return (found.count("M"), found.count("F")) if any(found) else (None, None)


@dataclass(frozen=True)
class _Read:
    """The day the page is read at."""

    year: int
    as_of: date
    past: ReadDay | None
    """Set when a past day was asked for."""
    offset: int | None
    """Days since the season's registration day. None: its dates can't be used, so nothing compares."""
    opening: Opening | None

    @property
    def now(self) -> ReadDay:
        return self.past or ReadDay()

    def summers_day(self, prior: _Season) -> ReadDay | None:
        """The day the summer tables read ``prior`` at."""
        return read_day(prior.reg_dates, None if self.opening else self.offset, self.past is not None, self.opening)


@dataclass(frozen=True)
class _Beside:
    """A row's figure in an earlier season."""

    count: int | None = None
    day: ReadDay | None = None
    opened: date | None = None
    own_calendar: bool = False
    names: list[str] | None = None
    """None when that season ran no such program."""


@dataclass(frozen=True)
class _Prior:
    """An earlier season beside this one."""

    rows: list[_Beside]
    gone: dict[str, list[tuple[str, int | None]]]
    """By session type: the programs no row continues, and their people. One counts None when its day is unknown."""
    ran: set[str]
    """The session types with a program that season, apart from the ones in no comparison."""
    off: list[ApartSession]
    """That season's programs in no comparison, cancelled this year (``left_out``): in no total."""
    alone: set[int]
    """This year's rows the same way, by index: that season cancelled them."""


def _opening(season: _Season, programs: Iterable[_Program]) -> tuple[date | None, bool]:
    """(the day these programs' sign-ups opened, whether that is a calendar of their own).

    CampMinder keeps no opening day, so it is read from the applications. When the first came by the season's last
    opening's Day 1 (the day after it, when the page reads it), the program opened with the season and reads its
    registration day: a sign-up the office entered early doesn't move it. A first application after that is its own
    opening. None until someone applies.
    """
    first = min(
        (
            day
            for program in programs
            for sid in (*program.sessions, *program.alone)
            if (day := season.first_application.get(sid)) is not None
        ),
        default=None,
    )
    openings = [
        date.fromisoformat(parse_date_only(raw))
        for _, key, _ in REGISTRATION_TIERS
        if (raw := season.reg_dates.get(key))
    ]
    if first is None or not openings:
        return first, False
    return (season.anchor or min(openings), False) if first <= max(openings) + timedelta(days=1) else (first, True)


def _programs(sessions: Mapping[int, Any], lineages: SessionLineages | None, year: int) -> list[_Program]:
    """A season's rows in the order the page lists them."""
    row_of = lineage_row_map(sessions, lineages, year)
    parts: dict[int, list[int]] = {}
    adult_regs: dict[int, list[int]] = {}
    classes: list[int] = []
    for sid in sorted(sessions, key=lambda sid: (first_day(sessions[sid]) or date.max, sid)):
        kind, parent = sessions[sid].session_type, as_int(getattr(sessions[sid], "parent_id", None)) or 0
        if kind == "hebrew":
            classes.append(sid)
        elif kind == "family_adult" and parent in sessions:
            adult_regs.setdefault(row_of.get(parent, parent), []).append(sid)
        else:
            parts.setdefault(row_of.get(sid, sid), []).append(sid)

    found = [
        _Program(_name(sessions[row]), sessions[row].session_type, tuple(sids), tuple(adult_regs.get(row, ())))
        for row, sids in parts.items()
    ]
    order = {kind: rank for rank, kind in enumerate((*_WEEKEND, *_BAY_AREA))}
    order["family_adult"] = order["family"]

    def by_page(program: _Program) -> tuple[Any, ...]:
        # The cohorts of a Bay Area program start within days of each other, so they go by name
        dated = "" if program.kind == "bmitzvah" else str(first_day(sessions[program.sessions[0]]) or date.max)
        return order[program.kind], dated, program.name

    found.sort(key=by_page)
    return [*found, _Program("Hebrew", "hebrew", tuple(classes))] if classes else found


def _same_programs(
    program: _Program, lineages: SessionLineages, year: int, prior: _Season, back: int
) -> list[_Program]:
    """``program`` in ``prior``, by session lineage. Hebrew classes have none: the row is every class of a season."""
    if program.kind == "hebrew":
        return [p for p in prior.programs if p.kind == "hebrew"]
    ids: set[int] = set()
    for sid in program.sessions:
        # By the lineage's own season, so a winter retreat filed a year late still finds the one before it
        if (lineage := lineages.lineage_of(year, sid)) is not None:
            found = lineages.same_session_in(year, sid, lineage.position - back)
            ids |= {int(s.cm_id) for s in found if int(s.year) == prior.year}
    return [p for p in prior.programs if ids.intersection(p.sessions)]


def _shell(program: _Program, season: _Season, lineages: SessionLineages | None) -> bool:
    """A session made in advance or by mistake, or one CampMinder no longer returns: no row while nobody is in it."""

    def empty(sid: int) -> bool:
        if is_retired(season.sessions[sid]):
            return True
        if lineages is None or season.sessions[sid].session_type not in SCOPE_TYPES:
            return False
        # None, for a type that has lineages: CampMinder no longer returns it
        lineage = lineages.lineage_of(season.year, sid)
        return lineage is None or lineage.role not in TARGET_ROLES

    return all(map(empty, program.sessions))


class ForecastProgramsService:
    def __init__(self, repository: MetricsRepository) -> None:
        self.repository = repository

    async def calculate_programs(
        self,
        year: int,
        *,
        summer: ForecastResponse,
        day_offset: int | None = None,
        opening: Opening | None = None,
        today: date | None = None,
    ) -> ForecastProgramsResponse:
        """The two sections, read as ``ForecastService.calculate_forecast`` reads summer for the same ``day_offset`` or
        ``opening``. ``summer`` is that forecast, for the row of every program. ValueError when ``year`` has no such
        registration date."""
        today = today or get_camp_today()
        point = await read_same_day_point(self.repository, year, today)
        reason = point if isinstance(point, str) else None
        # The row of every program holds summer's figures, so what summer could not read is missing there too
        unread: set[ForecastPart] = {part for part in summer.not_loaded if part != "maxes"}
        lineages = await self._load_lineages(unread)
        season = await self._read_season(year, lineages)

        past: ReadDay | None = None
        as_of = today
        if opening is not None or day_offset is not None:
            past = read_day(season.reg_dates, day_offset, True, opening)
            if past is None or past.cutoff is None or season.anchor is None:
                raise ValueError(f"No {opening or 'priority or early'} registration date configured for {year}")
            as_of = past.cutoff
        offset = None if reason or season.anchor is None else (as_of - season.anchor).days
        read = _Read(year, as_of, past, offset, opening)

        goals, prices, rates, *earlier = await asyncio.gather(
            self.repository.fetch_budget_config(year),
            self.repository.fetch_session_prices(year),
            self.repository.fetch_family_rates(year),
            *(self._read_prior(year, back, lineages, read, unread) for back in (1, 2)),
        )
        rows = [
            (program, row)
            for program in season.programs
            if (row := self._row(program, season, read, goals, prices, rates))
            and not (
                _shell(program, season, lineages)
                and not (row.enrolled or row.waitlisted)
                and row.participant_goal is None
            )
        ]
        shown = [program for program, _row in rows]
        priors = [
            self._beside(shown, season, prior, lineages, read, back) if prior and lineages else None
            for back, prior in enumerate(earlier, start=1)
        ]
        compared = [self._compared(row, i, season, program, priors) for i, (program, row) in enumerate(rows)]
        weekend, weekend_ran = self._section("Weekend Programs", _WEEKEND, compared, priors)
        bay_area, bay_area_ran = self._section("Bay Area Programs", _BAY_AREA, compared, priors)
        return ForecastProgramsResponse(
            year=year,
            weekend=weekend,
            bay_area=bay_area,
            all_programs=_everyone(summer, [(weekend, weekend_ran), (bay_area, bay_area_ran)]),
            as_of_date=_iso(as_of) if past else None,
            prior_unavailable_reason=reason,
            not_loaded=sorted(unread),
        )

    # -- the reads ---------------------------------------------------------------------------------------------------

    async def _read_season(self, year: int, lineages: SessionLineages | None) -> _Season:
        repo = self.repository
        sessions, raw, charges, reg_dates = await asyncio.gather(
            repo.fetch_sessions(year, [*_WEEKEND, *_BAY_AREA]),
            repo.fetch_attendees_with_dates(year, expand_person=True),
            repo.fetch_first_charges(year),
            repo.fetch_registration_dates(year),
        )

        def session_of(record: Any) -> int:
            return int(getattr(get_session_from_expand(record), "cm_id", 0) or 0)

        # Whether the sync was already running is a fact about the whole season, summer included (``synced_live``)
        anchor = registration_anchor(reg_dates)
        live = anchor is not None and synced_live(raw, anchor)
        records = [r for r in raw if session_of(r) in sessions]
        form_times = {} if live or not records else await repo.fetch_application_times(year)
        sent_in = await repo.fetch_sent_in_times(year) if live and records else {}
        applicants: dict[int, set[int]] = {}
        first: dict[int, date] = {}
        for record in records:
            sid, person = session_of(record), int(record.person_id)
            applicants.setdefault(sid, set()).add(person)
            if not is_applicant(record):
                continue
            day = applied_on(
                record,
                live=live,
                form_times=form_times.get(person, []),
                first_charge=charges.get((person, sid)),
                sent_in=sent_in.get((person, sid)),
            )
            if day is not None:
                first[sid] = min(first.get(sid, day), day)

        by_session: dict[int, list[Any]] = {}
        for record in people_once(by_day_enrolled(records, charges), lineage_row_map(sessions, lineages, year)):
            by_session.setdefault(session_of(record), []).append(record)
        return _Season(
            year=year,
            sessions=sessions,
            records=by_session,
            applicants=applicants,
            first_application=first,
            reg_dates=reg_dates,
            families=await self._read_families(year, sessions),
            programs=_programs(sessions, lineages, year),
        )

    async def _read_families(self, year: int, sessions: Mapping[int, Any]) -> SeasonFamilies:
        if not any(s.session_type in _FAMILY_CAMP for s in sessions.values()):
            return SeasonFamilies({}, {}, {}, {})
        repo = self.repository
        persons, answers, more, names, billed = await asyncio.gather(
            repo.fetch_persons(year),
            repo.fetch_total_adults_answers(year),
            repo.fetch_additional_adults_answers(year),
            repo.fetch_family_camp_adult_names(year),
            repo.fetch_billed_infants(year),
        )
        return families_of(
            {
                pid: (
                    as_int(getattr(p, "household_id", None)),
                    pacific_day(str(getattr(p, "birthdate", "") or "")[:10]),
                )
                for pid, p in persons.items()
            },
            answers,
            names,
            billed,
            more,
            {pid: _names_of(p) for pid, p in persons.items()},
        )

    async def _read_prior(
        self, year: int, back: int, lineages: SessionLineages | None, read: _Read, unread: set[ForecastPart]
    ) -> _Season | None:
        """The season ``back`` years before ``year``. None when nothing can be compared with it; a failed read is logged
        and named in ``unread``, as in summer."""
        if read.offset is None or lineages is None:
            return None
        try:
            return await self._read_season(year - back, lineages)
        except Exception:
            logger.warning("Failed to read %d for the comparison, continuing without it", year - back, exc_info=True)
            unread.add(EARLIER_SEASONS[back])
            return None

    async def _load_lineages(self, unread: set[ForecastPart]) -> SessionLineages | None:
        try:
            return await load_session_lineages(self.repository)
        except Exception:
            logger.warning("Failed to load session lineages, continuing without comparison", exc_info=True)
            unread.add("pairing")
            return None

    # -- this year ---------------------------------------------------------------------------------------------------

    def _row(
        self,
        program: _Program,
        season: _Season,
        read: _Read,
        goals: Mapping[int | str, dict[str, Any]],
        prices: Mapping[int, Decimal],
        rates: Mapping[int, FamilyRate],
    ) -> ProgramForecast:
        """The row with no comparison yet."""
        # One goal a row: a program in parts has it on whichever of its sessions staff typed it
        keys: list[int | str] = ["type:hebrew"] if program.kind == "hebrew" else [*program.sessions]
        goal = _known(goals.get(key, {}).get("participant_goal") for key in keys)

        row = ProgramForecast(
            name=program.name,
            program_type=program.kind,
            session_cm_ids=list(program.sessions),
            enrolled=0,
            waitlisted=None if read.past else season.waiting(program),
            goal_key=program.goal_key,
            participant_goal=goal,
        )
        if program.kind in _FAMILY_CAMP:
            people = season.weekend(program, read.now)
            row.enrolled, row.children, row.adults = people.total, people.children, people.adults
            row.infants, row.families_without_adults = people.infants, people.without_adults
            rate = rates.get(program.sessions[0])
            if program.kind == "family_adult":  # with no weekend to take a fee from, it keeps its own
                rate = FamilyRate(prices.get(program.sessions[0]), None)
            standard, infant = (rate.standard, rate.infant) if rate else (None, None)
            row.price = float(standard) if standard is not None else None
            row.infant_price = float(infant) if infant is not None else None
            infants = 0 if not people.infants else _times(people.infants, row.infant_price)
            actual = _whole([_times(people.total - people.infants, row.price), infants])
        else:
            row.enrolled = season.count(program, read.now)
            row.enrolled_boys, row.enrolled_girls = season.genders(program, read.now)
            row.price = _shared(prices, program.sessions)
            counted = [(len(season.held(group, read.now)), _shared(prices, group)) for group in program.groups]
            priced = [(n, price) for n, price in counted if n or price is not None]
            actual = _whole(_times(n, price) for n, price in priced)
        row.actual_revenue = actual
        row.budget_revenue = None if goal is None else _times(goal, row.price)
        return _derived(row, row.enrolled, row.actual_revenue)

    # -- the comparison ----------------------------------------------------------------------------------------------

    def _beside(
        self,
        shown: Sequence[_Program],
        season: _Season,
        prior: _Season,
        lineages: SessionLineages,
        read: _Read,
        back: int,
    ) -> _Prior:
        """``prior`` beside this year's rows."""
        rows: list[_Beside] = []
        claimed: set[tuple[int, ...]] = set()  # an earlier program is on one row only, so it counts once
        for program in shown:
            same = [p for p in _same_programs(program, lineages, read.year, prior, back) if p.sessions not in claimed]
            claimed |= {p.sessions for p in same}
            if not same:
                rows.append(_Beside())
                continue
            day, opened, own = self._prior_day(program, season, same, prior, read)
            rows.append(
                _Beside(
                    count=None if day is None else sum(prior.count(p, day) for p in same),
                    day=day,
                    opened=opened,
                    own_calendar=own,
                    names=[_name(prior.sessions[sid]) for p in same for sid in p.sessions],
                )
            )
        gone: dict[str, list[tuple[str, int | None]]] = {}
        day = read.summers_day(prior)  # nothing this year to count days from
        cancelled_now = left_out(prior.sessions, prior.year, read.year, lineages)
        cancelled_then = left_out(season.sessions, read.year, prior.year, lineages)
        off: list[ApartSession] = []
        for program in prior.programs:
            if program.sessions[0] in cancelled_now:
                last_row_day = self._cancelled_day(program, prior, lineages, read)
                people = prior.count(program, last_row_day) if last_row_day else None
                off.append(_apart(program, people))
            elif program.sessions not in claimed:
                people = prior.count(program, day) if day else None
                gone.setdefault(program.kind, []).append((program.name, people))
        return _Prior(
            rows,
            gone,
            {p.kind for p in prior.programs if p.sessions[0] not in cancelled_now},
            off,
            {i for i, program in enumerate(shown) if program.sessions[0] in cancelled_then},
        )

    @staticmethod
    def _cancelled_day(program: _Program, prior: _Season, lineages: SessionLineages, read: _Read) -> ReadDay | None:
        """The day to count ``program`` at when this year cancelled it: the day its row read until then (``_prior_day``),
        its final once this year's own dates have come. A sign-up calendar of its own went with its sign-ups, so before
        that it is summer's day."""
        matches = [
            m for sid in program.sessions for m in match_in(prior.year, sid, prior.sessions[sid], read.year, lineages)
        ]
        starts = [day for match in matches if (day := first_day(match))]
        return ReadDay() if read.past is None and starts and read.as_of >= max(starts) else read.summers_day(prior)

    @staticmethod
    def _prior_day(
        program: _Program, season: _Season, same: Sequence[_Program], prior: _Season, read: _Read
    ) -> tuple[ReadDay | None, date | None, bool]:
        """(the day to read ``same`` at, the day it opened, whether either year kept a calendar of its own)."""
        opened, own = _opening(season, [program])
        before, own_before = _opening(prior, same)
        on_its_own = own or own_before
        starts = [day for sid in program.sessions if (day := first_day(season.sessions[sid]))]
        if read.past is None and starts and read.as_of >= max(starts):
            return ReadDay(), before, on_its_own
        with_summer = read.summers_day(prior)
        if with_summer is not None and (opened is None or not on_its_own):
            return with_summer, before, False
        start = before or prior.anchor
        if start is None or opened is None:
            return None, before, on_its_own
        cutoff = start + (read.as_of - opened)
        since = read.past.since if read.past else None
        return ReadDay(cutoff, cutoff - (read.as_of - since) if since else None), before, on_its_own

    @staticmethod
    def _compared(
        row: ProgramForecast, index: int, season: _Season, program: _Program, priors: Sequence[_Prior | None]
    ) -> ProgramForecast:
        last, older = (p.rows[index] if p else _Beside() for p in priors)
        opened, own = _opening(season, [program])
        return row.model_copy(
            update={
                "opened_on": _iso(opened),
                "prior_opened_on": _iso(last.opened),
                "own_calendar": last.own_calendar if last.names else own,
                "prior_year_count": last.count,
                "participants_vs_prior_year": _less(row.enrolled, last.count),
                "prior_as_of_date": _iso(last.day.cutoff) if last.day else None,
                "prior_names": last.names,
                "two_year_prior_count": older.count,
                "two_year_names": older.names,
            }
        )

    @staticmethod
    def _section(
        name: str, kinds: Sequence[str], every_row: Sequence[ProgramForecast], priors: Sequence[_Prior | None]
    ) -> tuple[ForecastProgramSection, list[bool]]:
        """The section, and for each earlier season whether its total is known to be nothing: it ran no such program."""
        mine = [i for i, row in enumerate(every_row) if row.program_type in kinds]
        rows = [every_row[i] for i in mine]
        totals: list[int | None] = []
        ran_none: list[bool] = []
        gone: list[tuple[int | None, list[ProgramNotOffered] | None]] = []
        for prior in priors:
            if prior is None:
                totals.append(None)
                ran_none.append(False)
                gone.append((None, None))
                continue
            left = [(kind, *found) for kind in kinds for found in prior.gone.get(kind, ())]
            beside = [prior.rows[i].count for i in mine if prior.rows[i].names is not None]
            totals.append(_whole([*beside, *(people for _kind, _name, people in left)]))
            ran_none.append(prior.ran.isdisjoint(kinds))
            parts = [ProgramNotOffered(name=n, program_type=kind, prior=people) for kind, n, people in left if people]
            gone.append((sum(p.prior for p in parts), parts) if parts else (None, None))
        (last, last_parts), (older, older_parts) = gone
        off_last, off_older = ([a for a in p.off if a.session_type in kinds] if p else [] for p in priors)
        apart = [
            ApartSession(
                cm_id=row.session_cm_ids[0], name=row.name, session_type=row.program_type, campers=row.enrolled
            )
            for i, row in zip(mine, rows, strict=True)
            if priors[0] is not None and i in priors[0].alone
        ]
        not_offered = ProgramsNotOffered(
            prior_year_count=last, prior_parts=last_parts, two_year_prior_count=older, two_year_parts=older_parts
        )
        section = ForecastProgramSection(
            rows=rows,
            not_offered=not_offered if last_parts or older_parts else None,
            not_compared=NotCompared(this_year=apart, prior=off_last, two_year=off_older)
            if apart or off_last or off_older
            else None,
            total=_total(name, rows, *totals, apart=apart),
        )
        return section, ran_none


def _shared(prices: Mapping[int, Decimal], sids: Iterable[int]) -> float | None:
    """The price the priced sessions share; None when none is priced or they differ (the teen programs' rule)."""
    found = {prices[sid] for sid in sids if sid in prices}
    return float(found.pop()) if len(found) == 1 else None


def _derived(row: ProgramForecast, people: int | None, revenue: float | None) -> ProgramForecast:
    """``row`` with what its goal and budget make of ``people`` and ``revenue``."""
    row.pct_of_goal = _pct(people, row.participant_goal)
    row.participants_vs_budget = _less(people, row.participant_goal)
    row.revenue_delta = _less(revenue, row.budget_revenue)
    row.revenue_pct = _pct(revenue, row.budget_revenue)
    return row


def _apart(program: _Program, people: int | None) -> ApartSession:
    return ApartSession(cm_id=program.sessions[0], name=program.name, session_type=program.kind, campers=people)


def _campers(apart: Iterable[ApartSession]) -> int:
    return sum(one.campers or 0 for one in apart)


def _change(enrolled: int, rows: int, apart: Sequence[ApartSession], prior: int | None) -> int | None:
    """A total's change: without the programs ``apart``, which last year cancelled. None when those are all of its
    ``rows``, by the rule of summer's totals (``forecast_comparison.nothing_compared``)."""
    compared = enrolled - _campers(apart)
    return None if apart and len(apart) == rows and compared == 0 else _less(compared, prior)


def _total(
    name: str,
    rows: Sequence[ProgramForecast],
    prior: int | None,
    two_year: int | None,
    *,
    apart: Sequence[ApartSession],
) -> ProgramForecast:
    """The rows added up. The change leaves out the programs ``apart``, which are in no comparison (``_change``). % of goal, vs budget and the revenue change count only the programs with a goal, as summer's total does; 0 is not a goal."""
    with_goal = [r for r in rows if r.participant_goal]
    budgeted = [r for r in with_goal if r.budget_revenue is not None]
    enrolled = sum(r.enrolled for r in rows)
    total = ProgramForecast(
        name=name,
        program_type="total",
        enrolled=enrolled,
        infants=_known(r.infants for r in rows),
        waitlisted=_known(r.waitlisted for r in rows),
        participant_goal=_known(r.participant_goal for r in with_goal),
        goal_enrolled=_known(r.enrolled for r in with_goal),
        prior_year_count=prior,
        participants_vs_prior_year=_change(enrolled, len(rows), apart, prior),
        two_year_prior_count=two_year,
        budget_revenue=_known(r.budget_revenue for r in budgeted),
        actual_revenue=_known(r.actual_revenue for r in rows),
        goal_revenue=_whole(r.actual_revenue for r in budgeted),
    )
    return _derived(total, total.goal_enrolled, total.goal_revenue)


def _everyone(
    summer: ForecastResponse, sections: Sequence[tuple[ForecastProgramSection, list[bool]]]
) -> ProgramForecast:
    """Every program: summer's grand total and the two sections'. A comparison is shown only when all three have one, or
    ran nothing that season, and a goal only when all three have one, or run nothing this season."""
    top = summer.grand_total
    compares = summer.prior_basis != "unavailable"
    totals = [section.total for section, _ran_none in sections]

    def prior(back: int, summers: int | None, field: str) -> int | None:
        found = [0 if ran_none[back] else getattr(section.total, field) for section, ran_none in sections]
        return _whole([summers, *found]) if compares else None

    last, older = (
        prior(0, top.prior_year_count, "prior_year_count"),
        prior(1, top.two_year_prior_count, "two_year_prior_count"),
    )
    enrolled = top.enrolled + sum(t.enrolled for t in totals)
    sets = [*summer.not_compared.values(), *(s.not_compared for s, _ran_none in sections if s.not_compared)]
    apart = [one for found in sets for one in found.this_year]
    rows = sum(r.parent_cm_id is None for r in summer.sessions) + sum(len(s.rows) for s, _ran_none in sections)
    has_goals = top.participant_goal is not None and all(
        section.total.participant_goal is not None for section, _ran_none in sections if section.rows
    )
    budgeted = [(top.budget_revenue, top.actual_revenue), *((t.budget_revenue, t.goal_revenue) for t in totals)]
    everyone = ProgramForecast(
        name="All programs",
        program_type="total",
        enrolled=enrolled,
        waitlisted=_known([top.waitlisted, *(t.waitlisted for t in totals)]),
        prior_year_count=last,
        participants_vs_prior_year=_change(enrolled, rows, apart, last),
        two_year_prior_count=older,
        actual_revenue=_known([top.actual_revenue, *(t.actual_revenue for t in totals)]),
    )
    if has_goals:
        everyone.participant_goal = _known([top.participant_goal, *(t.participant_goal for t in totals)])
        everyone.goal_enrolled = _known([top.goal_enrolled, *(t.goal_enrolled for t in totals)])
        everyone.budget_revenue = _known(budget for budget, _revenue in budgeted)
        everyone.goal_revenue = _whole(revenue for budget, revenue in budgeted if budget is not None)
    return _derived(everyone, everyone.goal_enrolled, everyone.goal_revenue)
