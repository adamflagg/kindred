"""Reads a family's past seasons (kindred#3526) and lays them out program by program, newest first.

The money rules are financial_aid_past_seasons'. This decides who the family is each season, turns each season's
records into those rules' inputs, and says what changed from the last season the family was there: who is new or gone,
and which session kept its name and changed its length (bunking.session_lineage's "same session").

Seasons with rounds come from the priced season every Camperships screen reads (its cache included), so a request's
cost, ask and rounds are the grid's own. Everything else is read for this one family, all seasons at once.
"""

from __future__ import annotations

import asyncio
from collections import defaultdict
from collections.abc import Awaitable, Callable, Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass
from decimal import Decimal
from typing import Any, Final, Protocol

from api.schemas.financial_aid_past_seasons import (
    PastAcrossOut,
    PastCamperOut,
    PastCampersChangedOut,
    PastFiguresOut,
    PastProgramKey,
    PastProgramOut,
    PastSeasonOut,
    PastSeasonsResponse,
    PastSessionOut,
    PastSharesOut,
    PastUndecidedOut,
)
from api.services.financial_aid_decisions_service import Season
from api.services.financial_aid_grants_register import RegisterRow, counts_as_outside
from api.services.financial_aid_intake_types import ORIGIN_FORM, CorrectionRecord, request_origin
from api.services.financial_aid_ledger_service import aid_dollars, aid_lines, family_household_set, money
from api.services.financial_aid_past_fees import Fee, FeeLine, camper_fees, weekend_fees
from api.services.financial_aid_past_seasons import (
    FAMILY,
    PROGRAMS,
    AidLine,
    CamperAmount,
    FamilySeason,
    Figures,
    ProgramSeason,
    RequestPart,
    SeasonLines,
    Side,
    Stay,
    season_lines,
)
from api.services.financial_aid_reconciliation import page_scope
from api.services.financial_aid_reports_facts import report_requests
from api.services.financial_aid_reports_service import FIRST_REPORT_SEASON, FIRST_REQUEST_SEASON
from api.services.financial_aid_session_resolver import PROGRAM_SESSION_TYPES
from api.utils.cancelled import is_cancelled
from bunking.financial_aid.payer import PayerIndex
from bunking.financial_aid.reports.facts import REPORT_ROUNDS
from bunking.financial_aid.reports.recipients import ReportedRecipient
from bunking.session_fees import ADULT_REG_SESSION_TYPE
from bunking.session_lineage import FOLD_TYPES, SessionLineages, rows_from_records

_ZERO = Decimal(0)


@dataclass(frozen=True)
class PersonRow:
    year: int
    person_cm_id: int
    household_cm_id: int
    first_name: str
    last_name: str
    birthdate: str = ""


@dataclass(frozen=True)
class RegistrationRow:
    """An enrolled registration of the season."""

    year: int
    person_cm_id: int
    session_cm_id: int


@dataclass(frozen=True)
class FeeRow:
    year: int
    fee: FeeLine


@dataclass(frozen=True)
class AskRow:
    """One person's aid form: what it asks per program (0: blank)."""

    year: int
    person_cm_id: int
    summer: Decimal
    family_camp: Decimal
    bmitzvah: Decimal


@dataclass(frozen=True)
class FamilyRows:
    registrations: Sequence[RegistrationRow] = ()
    fees: Sequence[FeeRow] = ()
    asks: Sequence[AskRow] = ()
    sheet: Sequence[ReportedRecipient] = ()


@dataclass(frozen=True)
class SessionsAndLineages:
    sessions: Sequence[Any] = ()  # every camp_sessions row, every season
    lineages: Sequence[Any] = ()  # every session_lineages row


class PastSeasonsReads(Protocol):
    async def links(self, first: int, last: int) -> list[Any]: ...
    async def payer_index(self) -> PayerIndex: ...
    async def postings(self, first: int, last: int, households: Collection[int]) -> list[Any]: ...
    async def people(
        self, first: int, last: int, households: Collection[int], persons: Collection[int]
    ) -> list[PersonRow]: ...
    async def family(
        self, first: int, last: int, households: Collection[int], persons: Collection[int]
    ) -> FamilyRows: ...
    async def sessions(self) -> SessionsAndLineages: ...


class SeasonReads(Protocol):
    """The decisions service: a priced season (cached), and whether it is done."""

    async def season(self, year: int) -> Season: ...
    async def is_done(self, year: int) -> bool: ...


CorrectionReads = Callable[[int], Awaitable[Sequence[CorrectionRecord]]]
FIRST_SEASON: Final = FIRST_REPORT_SEASON


# CampMinder's program families (aid_postings.program_family), the sheet's programs and the sessions' types, as buckets.
_BY_FAMILY: Final[Mapping[str, PastProgramKey]] = {
    "summer": "summer",
    "quest": "summer",
    "teen": "summer",
    "bmitzvah": "bmitzvah",
    "family_camp": "family_camp",
    "adult_weekend": "adult_weekend",
    "family_school": "family_school",
}
_BY_SHEET: Final[Mapping[str, PastProgramKey]] = {
    "summer": "summer",
    "bmitzvah": "bmitzvah",
    "family_camp": "family_camp",
    "weekend": "adult_weekend",
}
_BY_TYPE: Final[Mapping[str, PastProgramKey]] = {
    **{kind: _BY_FAMILY[program] for program, kinds in PROGRAM_SESSION_TYPES.items() for kind in kinds},
    "school": "family_school",
}


# They meet through the year, so their first and last dates are the year's, not a stay's.
_MEETS_ALL_YEAR: Final[frozenset[PastProgramKey]] = frozenset({"bmitzvah", "family_school"})


def _bucket(family: Any) -> PastProgramKey | None:
    return _BY_FAMILY.get(str(family or ""))


@dataclass(frozen=True)
class _Request:
    """A live request of a season with rounds, in the family that season."""

    part: RequestPart
    asked: Decimal | None


def _requests(
    season: Season, corrections: Sequence[CorrectionRecord], family: Collection[int]
) -> tuple[dict[str, _Request], list[CamperAmount]]:
    """(the family's live requests, what its aid forms asked for on the ones cancelled since)."""
    out: dict[str, _Request] = {}
    cancelled: list[CamperAmount] = []
    for facts in report_requests(season, received={}, corrections=corrections):
        request = season.requests[facts.request_id]
        program = _bucket(request.program_key)
        if program is None or facts.household_cm_id not in family:
            continue
        one = facts.round(1)
        # Only the aid form's own answer is "Asked": a registration's ask, or one staff typed in, is not.
        asked = one.ask if one is not None and request_origin(request.program_option_key) == ORIGIN_FORM else None
        person = FAMILY if program == "family_camp" else facts.person_cm_id
        if facts.standing == "cancelled" and facts.counts_as_received and asked:
            cancelled.append(CamperAmount(program, person, asked))
        if not facts.live:
            continue
        first, second, third = (r.posted if (r := facts.round(n)) is not None else None for n in REPORT_ROUNDS)
        out[facts.request_id] = _Request(
            RequestPart(
                program,
                person,
                facts.session_cm_id,
                facts.cost,
                request.headcount_non_infant + request.headcount_infant,
                (first, second, third),
                facts.outside_funded(),
            ),
            asked,
        )
    return out, cancelled


def _posted_or_counted(row: RegisterRow) -> bool:
    """Whether an outside grant is in the season. The register counts a line only once it is on a camper, since it is
    asking what lowers an award. Here a live posted line always counts, as in the seasons before."""
    posted = row.kind == "ledger" and not row.is_reversed
    return counts_as_outside(row.counts or posted, row.side)


def _candidates(posting: Any) -> frozenset[PastProgramKey]:
    """The programs a line with none could be for."""
    found = (_bucket(f) for f in (posting.candidate_program_families or ()))
    return frozenset(c for c in found if c is not None)


def _season_with_rounds_lines(
    season: Season, requests: Mapping[str, _Request], family: Collection[int], postings: Iterable[Any]
) -> list[AidLine]:
    """The camp's live lines, and each grant as the grants register places it. Neither carries the programs a line
    could be for, so those come from the family's `postings`."""
    could_be = {int(p.transaction_cm_id): found for p in postings if (found := _candidates(p))}
    out = [
        AidLine(
            "camp",
            ln.amount,
            _bucket(ln.program_family),
            could_be.get(ln.transaction_cm_id, frozenset()),
            ln.attributed_person_cm_id or ln.person_cm_id,
        )
        for ln in season.camp_lines
        if ln.live() and ln.household_cm_id in family
    ]
    for row in season.register:
        on = [(requests[s.request_id].part, s.amount) for s in row.requests if s.request_id in requests]
        if not _posted_or_counted(row) or not (on or row.household_cm_id in family):
            continue
        out.extend(AidLine("outside", amount, part.program, person_cm_id=part.person_cm_id) for part, amount in on)
        left = row.amount - sum((amount for _, amount in on), _ZERO)
        if left and row.household_cm_id in family:
            program = _bucket(row.program_family) or _bucket(row.line_program_family)
            candidates = could_be.get(row.transaction_cm_id, frozenset())
            out.append(AidLine("outside", left, program, candidates, row.person_cm_id))
    return out


def _posted_lines(postings: Iterable[Any], payers: PayerIndex, year: int) -> tuple[list[AidLine], Decimal]:
    """(a past season's camp and outside lines, the money nobody has said who pays)."""
    out: list[AidLine] = []
    undecided = _ZERO
    for posting, meaning in aid_lines(postings, payers, year):
        amount = aid_dollars(posting.amount)
        if meaning.side not in ("camp", "outside"):
            undecided += amount
            continue
        out.append(
            AidLine(
                "camp" if meaning.side == "camp" else "outside",
                amount,
                _bucket(posting.program_family),
                _candidates(posting),
                int(posting.attributed_person_cm_id or 0) or int(posting.person_cm_id or 0),
            )
        )
    return out, undecided


class _Sessions:
    """Every session of every season, and which are the same one from season to season."""

    def __init__(self, read: SessionsAndLineages) -> None:
        self._by_id = {(int(s.year), int(s.cm_id)): s for s in read.sessions}
        self.lineages = SessionLineages(rows_from_records(read.lineages), read.sessions)

    def get(self, year: int, cm_id: int) -> Any | None:
        return self._by_id.get((year, cm_id))

    def program(self, year: int, cm_id: int) -> PastProgramKey | None:
        return _BY_TYPE.get(str(getattr(self.get(year, cm_id), "session_type", "") or ""))

    def parent(self, year: int, cm_id: int) -> int:
        """The session an all-gender cabin or an adults-only registration rides with; any other is its own."""
        session = self.get(year, cm_id)
        kind = str(getattr(session, "session_type", "") or "")
        return int(getattr(session, "parent_id", 0) or 0) or cm_id if kind in FOLD_TYPES else cm_id

    def weekends(self, year: int) -> dict[int, str]:
        """The season's Family Camp weekends. One CampMinder dropped can share its name with the one made in its
        place, and fees are found by name, so it is left out. A cancelled one is in, so its bill finds it and not
        another weekend (`_stays` then drops it), and first, so one that runs under the same name takes the bill."""
        found = [
            (c, s) for (y, c), s in self._by_id.items() if y == year and s.session_type == "family" and not s.retired_at
        ]
        return {c: str(s.name) for c, s in sorted(found, key=lambda pair: not is_cancelled(pair[1]))}

    def cancelled(self, year: int, cm_id: int) -> bool:
        return is_cancelled(self.get(year, cm_id))

    def adult_regs(self, year: int) -> dict[int, int]:
        found = [c for (y, c), s in self._by_id.items() if y == year and s.session_type == ADULT_REG_SESSION_TYPE]
        return {c: weekend for c in found if (weekend := self.parent(year, c)) != c}

    def nights(self, year: int, cm_id: int) -> int | None:
        """None when the dates are no stay: a program that meets all year, or a session of one day."""
        if self.program(year, cm_id) in _MEETS_ALL_YEAR:
            return None
        try:
            return SessionLineages.nights(self.get(year, cm_id)) or None
        except ValueError:
            return None

    def length_before(self, year: int, cm_id: int, before: int, attended: Collection[int]) -> int | None:
        """How long this session was in season `before`, when the family was at it then and it differs now."""
        if self.nights(year, cm_id) is None:
            return None
        there = {self.parent(before, c) for c in attended}
        then = [
            s
            for s in self.lineages.same_session_in(year, self.parent(year, cm_id), before)
            if int(s.year) == before and int(s.cm_id) in there
        ]
        change = SessionLineages.length_change([s for s in [self.get(year, cm_id)] if s is not None], then)
        return (change[1] or None) if change is not None else None


@dataclass(frozen=True)
class _Year:
    """One season of the family, worked out."""

    inputs: FamilySeason
    lines: SeasonLines
    undecided: Decimal

    def counts(self, program: PastProgramKey) -> bool:
        """Whether the season gives the program a place on the page: an ask, a request, or aid that is (or may be) its."""
        own = self.lines.programs.get(program)
        return (
            any(a.program == program and a.amount for a in self.inputs.asks)
            or any(r.program == program for r in self.inputs.requests)
            or (own is not None and (own.under_across or bool(own.totals.camp) or bool(own.totals.outside)))
        )

    def active(self) -> bool:
        return bool(self.lines.programs) or self.lines.across is not None or any(a.amount for a in self.inputs.asks)


def _asks(rows: Iterable[AskRow], homes: Mapping[int, int]) -> list[CamperAmount]:
    """The aid forms' asks. Family Camp's is the household's: its children's forms can repeat it, so each home's
    largest counts once (as intake reads it)."""
    out: list[CamperAmount] = []
    weekend: dict[int, Decimal] = {}
    for row in rows:
        if row.summer:
            out.append(CamperAmount("summer", row.person_cm_id, row.summer))
        if row.bmitzvah:
            out.append(CamperAmount("bmitzvah", row.person_cm_id, row.bmitzvah))
        home = homes.get(row.person_cm_id, 0)
        weekend[home] = max(weekend.get(home, _ZERO), row.family_camp)
    return out + [CamperAmount("family_camp", FAMILY, amount) for amount in weekend.values() if amount]


def _money(value: Decimal | None) -> float | None:
    return money(value) if value is not None else None


def _figures_out(f: Figures) -> dict[str, Any]:
    return {
        "price": _money(f.price),
        "asked": _money(f.asked),
        "rounds": [_money(r) for r in f.rounds] if f.rounds is not None else None,
        "camp": _money(f.camp),
        "outside": _money(f.outside),
        "family_share": _money(f.family_share),
        "over_price": money(f.over_price),
        "camp_beyond_rounds": money(f.camp_beyond_rounds),
        "shares": PastSharesOut(camp=f.shares[0], outside=f.shares[1], family=f.shares[2]) if f.shares else None,
    }


class _Layout:
    """The worked-out seasons as the response, with everything a line names."""

    def __init__(self, years: Mapping[int, _Year], people: Iterable[PersonRow], sessions: _Sessions) -> None:
        self._years = years
        self._sessions = sessions
        self._people = {p.person_cm_id: p for p in sorted(people, key=lambda p: p.year)}  # the latest season's name

    def _first_name(self, person_cm_id: int) -> str:
        person = self._people.get(person_cm_id)
        return person.first_name if person is not None else ""

    def _oldest_first(self, persons: Iterable[int]) -> list[int]:
        def key(person_cm_id: int) -> tuple[str, str, int]:
            person = self._people.get(person_cm_id)
            return (person.birthdate if person else "") or "9999", self._first_name(person_cm_id), person_cm_id

        return sorted(persons, key=key)

    def _before(self, program: PastProgramKey, year: int) -> tuple[int, ProgramSeason] | None:
        """The last earlier season somebody in the family was in the program."""
        for earlier in sorted((y for y in self._years if y < year), reverse=True):
            own = self._years[earlier].lines.programs.get(program)
            if own is not None and own.campers:
                return earlier, own
        return None

    def _session(
        self, year: int, cm_id: int, fee: Fee | None, before: tuple[int, ProgramSeason] | None
    ) -> PastSessionOut:
        length = None
        if before is not None:
            attended = {session for camper in before[1].campers for session, _ in camper.sessions}
            length = self._sessions.length_before(year, cm_id, before[0], attended)
        session = self._sessions.get(year, cm_id)
        return PastSessionOut(
            session_cm_id=cm_id,
            name=str(getattr(session, "name", "") or ""),
            session_type=str(getattr(session, "session_type", "") or ""),
            nights=self._sessions.nights(year, cm_id),
            price=_money(fee.price) if fee is not None else None,
            price_missing="no_fee_billed" if fee is None else None,
            people=(fee.people or None) if fee is not None else None,
            nights_before=length,
            nights_before_year=before[0] if before is not None and length is not None else None,
        )

    def _ever_before(self, program: PastProgramKey, year: int) -> set[int]:
        earlier = (w.lines.programs.get(program) for y, w in self._years.items() if y < year)
        return {c.person_cm_id for own in earlier if own is not None for c in own.campers}

    def _changed(
        self, program: PastProgramKey, own: ProgramSeason, before: tuple[int, ProgramSeason] | None
    ) -> PastCampersChangedOut | None:
        if before is None or not own.campers:
            return None
        now = {c.person_cm_id for c in own.campers}
        then = {c.person_cm_id for c in before[1].campers}
        if now == then:
            return None
        back = (now - then) & self._ever_before(program, before[0])
        return PastCampersChangedOut(
            year=before[0],
            count=len(then),
            added=[self._first_name(p) for p in self._oldest_first(now - then - back)],
            back=[self._first_name(p) for p in self._oldest_first(back)],
            gone=[self._first_name(p) for p in self._oldest_first(then - now)],
        )

    def _season(self, program: PastProgramKey, year: int) -> PastSeasonOut:
        worked = self._years[year]
        own = worked.lines.programs.get(program)
        if own is None:
            not_here = sum((a.amount for a in worked.inputs.asks if a.program == program), _ZERO)
            return PastSeasonOut(
                year=year,
                so_far=worked.inputs.so_far,
                kind="away",
                asked_not_here=_money(not_here or None),
                totals=None,
                campers=[],
            )
        before = self._before(program, year)
        campers = {c.person_cm_id: c for c in own.campers}
        return PastSeasonOut(
            year=year,
            so_far=worked.inputs.so_far,
            kind="here",
            totals=PastFiguresOut(**_figures_out(own.totals)),
            asked_not_here=_money(own.asked_not_here or None),
            aid_under_across=own.under_across,
            campers=[
                PastCamperOut(
                    person_cm_id=person,
                    first_name=self._first_name(person),
                    last_name=self._people[person].last_name if person in self._people else "",
                    sessions=[self._session(year, cm_id, fee, before) for cm_id, fee in campers[person].sessions],
                    split_recorded=campers[person].split_recorded,
                    **_figures_out(campers[person].figures),
                )
                for person in self._oldest_first(campers)
            ],
            campers_before=self._changed(program, own, before),
            aid_without_program=money(own.without_program),
            camp_not_split=money(own.camp_not_split),
            outside_not_split=money(own.outside_not_split),
        )

    def out(self, year: int, household_cm_id: int) -> PastSeasonsResponse:
        active = [y for y, worked in self._years.items() if worked.active()]
        shown = sorted((y for y in self._years if active and y >= min(active)), reverse=True)
        return PastSeasonsResponse(
            year=year,
            household_cm_id=household_cm_id,
            first_season=FIRST_SEASON,
            programs=[
                PastProgramOut(program=program, seasons=[self._season(program, y) for y in shown])
                for program in PROGRAMS
                if any(self._years[y].counts(program) for y in shown)
            ],
            across=[
                PastAcrossOut(
                    year=y,
                    so_far=self._years[y].inputs.so_far,
                    programs=list(across.programs),
                    aid_without_program=money(across.without_program),
                    totals=PastFiguresOut(**_figures_out(across.totals)),
                )
                for y in shown
                if (across := self._years[y].lines.across) is not None
            ],
            undecided=[
                PastUndecidedOut(year=y, amount=money(worked.undecided))
                for y in sorted(self._years, reverse=True)
                if (worked := self._years[y]).undecided
            ],
        )


class PastSeasonsService:
    def __init__(self, reads: PastSeasonsReads, seasons: SeasonReads, corrections: CorrectionReads) -> None:
        self._reads = reads
        self._seasons = seasons
        self._corrections = corrections

    async def _priced(self, year: int) -> tuple[Season, Sequence[CorrectionRecord], bool]:
        """(the priced season, its corrections, whether it is the dashboard's own). Only the prior season N-1 and older
        have an older season that is done, so N is the first season whose prior isn't."""
        season, corrections, prior_done = await asyncio.gather(
            self._seasons.season(year), self._corrections(year), self._seasons.is_done(year - 1)
        )
        return season, corrections, not prior_done

    async def read(self, year: int, household_cm_id: int) -> PastSeasonsResponse:
        """The family's seasons from FIRST_SEASON through `year`. A household with none answers empty lists."""
        every = range(FIRST_SEASON, year + 1)
        with_rounds = [y for y in every if y >= FIRST_REQUEST_SEASON]
        links, payers, found, *priced = await asyncio.gather(
            self._reads.links(FIRST_SEASON, year),
            self._reads.payer_index(),
            self._reads.sessions(),
            *(self._priced(y) for y in with_rounds),
        )
        sessions = _Sessions(found)
        seasons = dict(zip(with_rounds, priced, strict=True))
        homes: dict[int, set[int]] = {}
        for y in every:
            own = [ln for ln in links if int(ln.year) == y]
            scope = {household_cm_id}
            if y in seasons:
                scope |= set(page_scope(household_cm_id, seasons[y][0].requests, seasons[y][0].shares).households)
            homes[y] = {h for s in scope for h in family_household_set(own, s)}
        requests: dict[int, dict[str, _Request]] = {}
        cancelled: dict[int, list[CamperAmount]] = {}
        for y, (season, corrections, _) in seasons.items():
            requests[y], cancelled[y] = _requests(season, corrections, homes[y])
        households = set().union(*homes.values())
        postings = await self._reads.postings(FIRST_SEASON, year, households)
        named = {r.part.person_cm_id for of in requests.values() for r in of.values()} - {FAMILY}
        people = await self._reads.people(FIRST_SEASON, year, households, named)
        rows = await self._reads.family(FIRST_SEASON, year, households, {p.person_cm_id for p in people} | named)
        years: dict[int, _Year] = {}
        for y in every:
            family = {p.person_cm_id: p.household_cm_id for p in people if p.year == y}
            here = {p for p, h in family.items() if h in homes[y]} | {
                r.part.person_cm_id for r in requests.get(y, {}).values()
            }
            stays, fees = _stays(y, sessions, rows, here, homes[y])
            mine = [p for p in postings if int(p.year) == y and int(p.household_cm_id) in homes[y]]
            lines, undecided = _posted_lines(mine, payers, y)
            if y in seasons:
                lines = _season_with_rounds_lines(seasons[y][0], requests[y], homes[y], mine)
                live = [r.part for r in requests[y].values()]
                asks = [
                    CamperAmount(r.part.program, r.part.person_cm_id, r.asked)
                    for r in requests[y].values()
                    if r.asked is not None
                ]
                # A camper who cancelled one session and came to another asked once, on the request they kept.
                there = {(s.program, s.person_cm_id) for s in stays} | {(r.program, r.person_cm_id) for r in live}
                asks += [a for a in cancelled[y] if (a.program, a.person_cm_id) not in there]
            else:
                asks = _asks((a for a in rows.asks if a.year == y and a.person_cm_id in here), family)
            inputs = FamilySeason(
                year=y,
                rounds_recorded=y in seasons,
                so_far=y in seasons and seasons[y][2],
                stays=stays,
                lines=lines,
                asks=asks,
                sheet=_sheet(rows.sheet, y, here),
                fees=fees,
                requests=[r.part for r in requests.get(y, {}).values()],
            )
            years[y] = _Year(inputs, season_lines(inputs), undecided)
        return _Layout(years, people, sessions).out(year, household_cm_id)


def _sheet(rows: Iterable[ReportedRecipient], year: int, here: Collection[int]) -> dict[Side, list[CamperAmount]]:
    out: dict[Side, list[CamperAmount]] = {"camp": [], "outside": []}
    for r in rows:
        program = _BY_SHEET.get(r.program)
        if r.year == year and r.person_cm_id in here and program is not None:
            out[r.source].append(CamperAmount(program, r.person_cm_id, r.amount))
    return out


def _stays(
    year: int, sessions: _Sessions, rows: FamilyRows, here: Collection[int], homes: Collection[int]
) -> tuple[list[Stay], dict[tuple[int, int], Fee]]:
    """Who was where that season, and what each was billed. A Family Camp weekend is the family's own, whether a child
    is registered at it or only its fees say the family went. A cancelled session is no stay, whether a sign-up or a
    bill names it, and aid given there is still in the season's totals. Both are matched to their bills first and left
    out after, so its bill is never read as another session's price."""
    billed = [
        f.fee for f in rows.fees if f.year == year and (f.fee.household_cm_id in homes or f.fee.person_cm_id in here)
    ]
    weekends: list[int] = []
    attended: dict[int, list[int]] = defaultdict(list)
    adult_regs = sessions.adult_regs(year)
    stays: list[Stay] = []
    for r in rows.registrations:
        if r.year != year or r.person_cm_id not in here:
            continue
        weekend = adult_regs.get(r.session_cm_id, r.session_cm_id)
        program = sessions.program(year, weekend)
        if program == "family_camp":
            weekends.append(weekend)
        elif program is not None:
            attended[r.person_cm_id].append(r.session_cm_id)
            if not sessions.cancelled(year, r.session_cm_id):
                stays.append(Stay(program, r.person_cm_id, r.session_cm_id))
    fees = {
        (person, session): fee
        for person, at in attended.items()
        for session, fee in camper_fees(billed, person, at).items()
        if not sessions.cancelled(year, session)
    }
    by_weekend = weekend_fees(billed, sessions.weekends(year), list(dict.fromkeys(weekends)), adult_regs)
    visited = [w for w in sorted({*weekends, *by_weekend}) if not sessions.cancelled(year, w)]
    fees |= {(FAMILY, weekend): by_weekend[weekend] for weekend in visited if weekend in by_weekend}
    return stays + [Stay("family_camp", FAMILY, w) for w in visited], fees
