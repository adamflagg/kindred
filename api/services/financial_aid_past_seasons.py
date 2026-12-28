"""A family's past seasons side by side (kindred#3526; owner rulings 2026-12-17 and 2026-12-23). Read-only.

What counts, in every season alike:
  the camp's aid   what CampMinder holds as the camp's own money. It always counts and always wins. A season's old
                   sheet is read only to say which camper each part was for, and only when its amounts add up to
                   CampMinder's.
  outside grants   what other funders gave, by the who-pays rule.
  asked            the aid form's own figure, never a later ask for Round 2 or 3, nor a registration's. The total
                   is the campers' who came, as the price is; an ask for anyone else is `asked_not_here`.
  the price        the sessions' price: the request's own cost where the dashboard prices the season, else the fee
                   CampMinder billed (financial_aid_past_fees).
  family's share   the price less both, never below 0: an over-covered camper owes nothing and never lowers a
                   sibling's share, as on the page's header. The rest is `over_price`.

Rounds exist from FIRST_REQUEST_SEASON (2026). A season with rounds counts the rounds as posted, plus any camp money
CampMinder holds beyond them. Once such a season is over, a request matched to no session for somebody who never
enrolled is `asked_not_here`, as in the seasons before, unless it holds money.

Programs are buckets and never cross. Money CampMinder holds with no program goes to the only one the family was in;
a family in several shows that season's aid once, "across" them (owner, 2026-12-17). Then the programs' own lines
carry no aid at all, since a part of it can't be placed.

A family is the household the page is for and those linked to it that season, plus, where the dashboard has requests,
the households sharing them: one total for a family in two homes.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from decimal import Decimal
from typing import Final, Literal, get_args

from api.schemas.financial_aid_past_seasons import PastProgramKey
from api.services.financial_aid_past_fees import Fee

_ZERO = Decimal(0)
FAMILY: Final = 0  # the person a Family Camp line is on: the household itself
PROGRAMS: Final[tuple[PastProgramKey, ...]] = get_args(PastProgramKey)
_SHEET_ROUNDING: Final = Decimal(1)
Side = Literal["camp", "outside"]
Rounds = tuple[Decimal | None, Decimal | None, Decimal | None]


@dataclass(frozen=True)
class Stay:
    """Somebody in the family at one session: a camper, or the FAMILY at a Family Camp weekend."""

    program: PastProgramKey
    person_cm_id: int
    session_cm_id: int


@dataclass(frozen=True)
class AidLine:
    """Money a season holds for the family. `candidates`: the programs it could be for when `program` is None."""

    side: Side
    amount: Decimal
    program: PastProgramKey | None = None
    candidates: frozenset[PastProgramKey] = frozenset()
    person_cm_id: int = 0  # 0: not known, or the household's


@dataclass(frozen=True)
class CamperAmount:
    """What the aid form asked, or what the old sheet says one camper got."""

    program: PastProgramKey
    person_cm_id: int
    amount: Decimal


@dataclass(frozen=True)
class RequestPart:
    """One live aid request of a season with rounds. `outside_round`: round money an outside funder pays in full."""

    program: PastProgramKey
    person_cm_id: int
    session_cm_id: int
    cost: Decimal | None
    people: int
    rounds: Rounds
    outside_round: Decimal = _ZERO


@dataclass(frozen=True)
class FamilySeason:
    year: int
    rounds_recorded: bool
    so_far: bool = False
    stays: Sequence[Stay] = ()
    lines: Sequence[AidLine] = ()
    asks: Sequence[CamperAmount] = ()
    sheet: Mapping[Side, Sequence[CamperAmount]] = field(default_factory=dict)
    fees: Mapping[tuple[int, int], Fee] = field(default_factory=dict)  # (person, session)
    requests: Sequence[RequestPart] = ()


@dataclass(frozen=True)
class Figures:
    price: Decimal | None
    asked: Decimal | None
    rounds: Rounds | None
    camp: Decimal | None
    outside: Decimal | None
    family_share: Decimal | None = None
    over_price: Decimal = _ZERO
    shares: tuple[int, int, int] | None = None

    @property
    def camp_beyond_rounds(self) -> Decimal:
        """How much more camp aid the line holds than its rounds add up to; 0 when no rounds were recorded."""
        if self.rounds is None or self.camp is None:
            return _ZERO
        return self.camp - (_sum(self.rounds) or _ZERO)


@dataclass(frozen=True)
class CamperLine:
    person_cm_id: int
    sessions: tuple[tuple[int, Fee | None], ...]
    split_recorded: bool
    figures: Figures


@dataclass(frozen=True)
class ProgramSeason:
    campers: tuple[CamperLine, ...]
    totals: Figures
    under_across: bool = False
    asked_not_here: Decimal = _ZERO
    without_program: Decimal = _ZERO
    camp_not_split: Decimal = _ZERO
    outside_not_split: Decimal = _ZERO


@dataclass(frozen=True)
class Across:
    programs: tuple[PastProgramKey, ...]
    without_program: Decimal
    totals: Figures


@dataclass(frozen=True)
class SeasonLines:
    programs: Mapping[PastProgramKey, ProgramSeason]
    across: Across | None = None


def percents(price: Decimal, camp: Decimal, outside: Decimal) -> tuple[int, int, int] | None:
    """Who paid the price, as whole percents adding to 100 (the largest remainders round up, the first of equals).
    The camp's aid fills the price first and grants what is left of it, as the page's header applies them."""
    if price <= 0:
        return None
    paid_camp = min(camp, price)
    paid_outside = min(outside, price - paid_camp)
    raw = [part * 100 / price for part in (paid_camp, paid_outside, price - paid_camp - paid_outside)]
    whole = [int(part) for part in raw]
    spare = 100 - sum(whole)
    for i in sorted(range(3), key=lambda i: whole[i] - raw[i])[:spare]:
        whole[i] += 1
    return whole[0], whole[1], whole[2]


def _sum(values: Iterable[Decimal | None]) -> Decimal | None:
    known = [v for v in values if v is not None]
    return sum(known, _ZERO) if known else None


def _amount(rows: Iterable[AidLine | CamperAmount]) -> Decimal:
    return sum((r.amount for r in rows), _ZERO)


def _by_camper(rows: Iterable[AidLine | CamperAmount]) -> dict[int, Decimal]:
    out: dict[int, Decimal] = defaultdict(Decimal)
    for r in rows:
        out[r.person_cm_id] += r.amount
    return out


def split_by_camper(
    lines: Sequence[AidLine], campers: Collection[int], sheet: Sequence[CamperAmount]
) -> dict[int, Decimal] | None:
    """What each camper got of `lines` (one program, one side), or None when nobody recorded it.

    CampMinder's own word first: every line on a camper who was there. Else the old sheet's, only when its campers were
    all there and its amounts add up to CampMinder's (within a dollar, the sheet's rounding, which the largest part
    takes). Never a guess: a sheet that disagrees splits nothing."""
    total = _amount(lines)
    if len(campers) == 1:
        return dict.fromkeys(campers, total)
    posted = _by_camper(lines)
    if posted.keys() <= set(campers):
        return {c: posted.get(c, _ZERO) for c in campers}
    listed = _by_camper(sheet)
    off = total - sum(listed.values(), _ZERO)
    if not listed or not listed.keys() <= set(campers) or abs(off) > _SHEET_ROUNDING:
        return None
    listed[max(sorted(listed), key=lambda c: listed[c])] += off
    return {c: listed.get(c, _ZERO) for c in campers}


def _figures(
    price: Decimal | None,
    asked: Decimal | None,
    rounds: Rounds | None,
    camp: Decimal | None,
    outside: Decimal | None,
    parts: Sequence[Figures] = (),
) -> Figures:
    """One line's figures. `parts`: the campers' own lines, given only when they hold all of its money; what the
    family owes is then theirs added up, so an over-covered camper never lowers a sibling's share."""
    if price is None or camp is None or outside is None:
        return Figures(price, asked, rounds, camp, outside)
    if parts:
        over = sum((p.over_price for p in parts), _ZERO)
        share = sum((p.family_share or _ZERO for p in parts), _ZERO)
        paid_camp = sum((min(p.camp or _ZERO, p.price or _ZERO) for p in parts), _ZERO)
        shares = percents(price, paid_camp, price - share - paid_camp)
    else:
        over = max(_ZERO, camp + outside - price)
        share = max(_ZERO, price - camp - outside)
        shares = percents(price, camp, outside)
    return Figures(price, asked, rounds, camp, outside, share, over, shares)


def _rounds(requests: Sequence[RequestPart]) -> Rounds:
    first, second, third = (_sum(r.rounds[n] for r in requests) for n in range(3))
    return first, second, third


def _posted(requests: Iterable[RequestPart]) -> Decimal:
    """The camp's own money on the requests' rounds."""
    return sum((amount for r in requests for amount in r.rounds if amount is not None), _ZERO)


@dataclass(frozen=True)
class _Program:
    """One program's inputs, with every line it holds resolved to it."""

    key: PastProgramKey
    stays: tuple[Stay, ...]
    requests: tuple[RequestPart, ...]
    camp: tuple[AidLine, ...]
    outside: tuple[AidLine, ...]
    asks: tuple[CamperAmount, ...]
    without_program: Decimal

    @property
    def campers(self) -> tuple[int, ...]:
        return tuple(dict.fromkeys([*(s.person_cm_id for s in self.stays), *(r.person_cm_id for r in self.requests)]))

    def _held_by_rounds(self) -> Decimal:
        """What CampMinder holds, or will, for the rounds. An outside funder's round is posted under the camp's own
        description, so it is in here though it is not the camp's."""
        return _posted(self.requests) + sum((r.outside_round for r in self.requests), _ZERO)

    def beyond_rounds(self) -> Decimal:
        """The camp's money CampMinder holds that no round accounts for. A round posted today isn't in CampMinder yet,
        and is never taken off."""
        return max(_ZERO, _amount(self.camp) - self._held_by_rounds())

    def rounds_not_seen(self) -> Decimal:
        """The rounds' money no line of this program accounts for."""
        return max(_ZERO, self._held_by_rounds() - _amount(self.camp))

    def camp_total(self) -> Decimal:
        return _posted(self.requests) + self.beyond_rounds()


def _sessions(
    program: _Program, person: int, fees: Mapping[tuple[int, int], Fee]
) -> tuple[tuple[int, Fee | None], ...]:
    """Each session a camper was at or asked aid for, with its price: the request's own cost, else the billed fee."""
    out: dict[int, Fee | None] = {
        s.session_cm_id: fees.get((person, s.session_cm_id)) for s in program.stays if s.person_cm_id == person
    }
    for r in program.requests:
        if r.person_cm_id != person or not r.session_cm_id:
            continue
        billed = fees.get((person, r.session_cm_id))
        people = r.people or (billed.people if billed is not None else 0)
        out[r.session_cm_id] = Fee(r.cost, people) if r.cost is not None else billed
    return tuple(sorted(out.items()))


def _price(sessions: Sequence[tuple[int, Fee | None]]) -> Decimal | None:
    if not sessions or any(fee is None for _, fee in sessions):
        return None
    return sum((fee.price for _, fee in sessions if fee is not None), _ZERO)


def _camp_split(program: _Program, season: FamilySeason) -> tuple[dict[int, Decimal] | None, Decimal]:
    """(each camper's camp aid, the part of the total on no camper). None: not recorded for any of them."""
    campers = program.campers
    if not season.rounds_recorded:
        sheet = [a for a in season.sheet.get("camp", ()) if a.program == program.key]
        split = split_by_camper(program.camp, campers, sheet) if campers else None
        return split, _ZERO if split is not None else _amount(program.camp)
    of = {c: [r for r in program.requests if r.person_cm_id == c] for c in campers}
    split = {c: _posted(of[c]) for c in campers}
    beyond = program.beyond_rounds()
    if not beyond:
        return split, _ZERO
    if len(campers) == 1:
        return {campers[0]: split[campers[0]] + beyond}, _ZERO
    in_campminder = _by_camper(program.camp)
    extra = {
        c: max(_ZERO, in_campminder.get(c, _ZERO) - split[c] - sum((r.outside_round for r in of[c]), _ZERO))
        for c in campers
    }
    if sum(extra.values(), _ZERO) != beyond:
        return split, beyond
    return {c: split[c] + extra[c] for c in campers}, _ZERO


def _nothing_yet(season: FamilySeason, requests: Sequence[RequestPart], camp: Decimal) -> bool:
    """An open season's aid still to come: a request with no round posted, and no money in CampMinder either."""
    return (
        season.so_far
        and bool(requests)
        and not camp
        and all(amount is None for r in requests for amount in r.rounds)
        and not any(r.outside_round for r in requests)
    )


def _program_season(program: _Program, season: FamilySeason, *, under_across: bool) -> ProgramSeason:
    camp, camp_left = _camp_split(program, season)
    sheet = [a for a in season.sheet.get("outside", ()) if a.program == program.key]
    outside = split_by_camper(program.outside, program.campers, sheet) if program.campers else None
    outside_left = _ZERO if outside is not None else _amount(program.outside)
    recorded = camp is not None and outside is not None
    lines: list[CamperLine] = []
    for person in program.campers:
        sessions = _sessions(program, person, season.fees)
        requests = [r for r in program.requests if r.person_cm_id == person]
        asked = _sum(a.amount for a in program.asks if a.person_cm_id == person)
        rounds = _rounds(requests) if season.rounds_recorded and not under_across else None
        mine = camp[person] if camp is not None and not under_across else None
        theirs = outside[person] if outside is not None and not under_across else None
        if mine is not None and _nothing_yet(season, requests, mine):
            mine = None
        lines.append(CamperLine(person, sessions, recorded, _figures(_price(sessions), asked, rounds, mine, theirs)))
    price = _sum(ln.figures.price for ln in lines) if all(ln.figures.price is not None for ln in lines) else None
    asked = _sum(ln.figures.asked for ln in lines)
    not_here = _amount(a for a in program.asks if a.person_cm_id not in program.campers)
    if under_across:
        figures = Figures(price, asked, None, None, None)
        return ProgramSeason(tuple(lines), figures, under_across=True, asked_not_here=not_here)
    total = program.camp_total() if season.rounds_recorded else _amount(program.camp)
    whole = recorded and not camp_left and not outside_left
    parts = [_figures(f.price, None, None, f.camp or _ZERO, f.outside) for f in (ln.figures for ln in lines)]
    return ProgramSeason(
        tuple(lines),
        _figures(
            price,
            asked,
            _rounds(program.requests) if season.rounds_recorded else None,
            None if _nothing_yet(season, program.requests, total) else total,
            _amount(program.outside),
            parts if whole else (),
        ),
        asked_not_here=not_here,
        without_program=program.without_program,
        camp_not_split=camp_left,
        outside_not_split=outside_left,
    )


def _place(season: FamilySeason) -> tuple[dict[PastProgramKey, _Program], list[AidLine], tuple[PastProgramKey, ...]]:
    """Every program with its lines, the lines no one program can take, and the programs those could be for."""
    present = {s.program for s in season.stays} | {r.program for r in season.requests}
    held: dict[PastProgramKey, list[AidLine]] = defaultdict(list)
    without: dict[PastProgramKey, Decimal] = defaultdict(Decimal)
    loose: list[tuple[AidLine, frozenset[PastProgramKey]]] = []
    for ln in season.lines:
        options = frozenset({ln.program}) if ln.program is not None else (ln.candidates & present) or frozenset(present)
        if len(options) != 1:
            loose.append((ln, options))
            continue
        (program,) = options
        held[program].append(ln)
        if ln.program is None:
            without[program] += ln.amount

    def build(program: PastProgramKey) -> _Program:
        lines = held[program]
        return _Program(
            program,
            tuple(s for s in season.stays if s.program == program),
            tuple(r for r in season.requests if r.program == program),
            tuple(ln for ln in lines if ln.side == "camp"),
            tuple(ln for ln in lines if ln.side == "outside")
            + tuple(
                AidLine("outside", r.outside_round, program, person_cm_id=r.person_cm_id)
                for r in season.requests
                if r.program == program and r.outside_round
            ),
            tuple(a for a in season.asks if a.program == program),
            without[program],
        )

    programs = {key: build(key) for key in PROGRAMS if key in present or key in held}
    # Posted rounds already say which program their money is for, so camp money with no program first covers the rounds
    # CampMinder doesn't show elsewhere, in the programs it could be for. Only the rest is on no program.
    uncovered = {key: p.rounds_not_seen() for key, p in programs.items()}
    left: list[AidLine] = []
    could_be: set[PastProgramKey] = set()
    for ln, options in loose:
        amount = ln.amount
        for key in PROGRAMS if ln.side == "camp" else ():
            if key in options:
                taken = min(uncovered[key], amount)
                uncovered[key], amount = uncovered[key] - taken, amount - taken
        if amount:
            left.append(replace(ln, amount=amount))
            could_be |= options
    return programs, left, tuple(key for key in PROGRAMS if key in could_be)


def _came(season: FamilySeason) -> tuple[RequestPart, ...]:
    """The requests that put somebody in the season: all of them while it is open, since they can still enrol."""
    if season.so_far:
        return tuple(season.requests)
    enrolled = {(s.program, s.person_cm_id) for s in season.stays}
    return tuple(
        r
        for r in season.requests
        if r.session_cm_id
        or (r.program, r.person_cm_id) in enrolled
        or r.outside_round
        or any(amount is not None for amount in r.rounds)
    )


def season_lines(season: FamilySeason) -> SeasonLines:
    """One season, program by program, and `across` them when some of its aid can be put on none."""
    season = replace(season, requests=_came(season))
    programs, loose, over = _place(season)
    out = {key: _program_season(p, season, under_across=key in over) for key, p in programs.items()}
    if not loose:
        return SeasonLines(out)
    within = [programs[key] for key in over]
    prices = [out[key].totals.price for key in over]
    loose_camp = _amount(ln for ln in loose if ln.side == "camp")
    totals = _figures(
        _sum(prices) if prices and None not in prices else None,
        _sum(out[key].totals.asked for key in over),
        _rounds([r for p in within for r in p.requests]) if season.rounds_recorded else None,
        loose_camp + sum((p.camp_total() for p in within), _ZERO),
        _amount(ln for ln in loose if ln.side == "outside") + sum((_amount(p.outside) for p in within), _ZERO),
    )
    return SeasonLines(out, Across(over, _amount(loose), totals))
