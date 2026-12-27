"""Today's This week (spec 2026-10-10 §8): a read of its own, so the to-dos never wait on it or fail with it.

Figures run Monday through today against the same weekdays of last week. The feed is this week's latest six events
the caller may see; development's carries grant postings (funder and amount) and funder edits only, and no household id, family
name, camper name or request id (§9.4). Every datetime becomes camp time before it is read as a date."""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable, Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
from typing import Final, Literal, Protocol

from api.constants.collections import AID_GRANTORS
from api.schemas.financial_aid_decisions import GridRowOut
from api.schemas.financial_aid_surfaces import (
    TodayWeekResponse,
    WeekFeedKind,
    WeekFeedOut,
    WeekFigureOut,
)
from api.services.aid_season_cache import AidSeasonCache
from api.services.camp_calendar import CAMP_TZ
from api.services.financial_aid_decisions_service import DecisionsStore, FinancialAidDecisionsService, PricingRules
from api.services.financial_aid_grants_register import HOUSEHOLD_PROGRAM_FAMILIES, RegisterRow
from api.services.financial_aid_grants_service import GrantsLoader, OneGrantsLoad
from api.services.financial_aid_household_page import HouseholdLabeler
from api.services.financial_aid_intake_types import RequestRecord
from api.services.financial_aid_rules_service import RulesNotFoundError, RulesVersion
from api.services.financial_aid_today import (
    WAITING_TOO_LONG_DAYS,
    RulesDrafts,
    waiting_overdue_on,
    week_start,
)
from bunking.financial_aid.change_replay import LogRow
from bunking.financial_aid.decisions.rounds import DecisionEvent, offers_nothing
from bunking.financial_aid.money import whole_dollars
from bunking.financial_aid.scenarios.describe import CARD_TITLES

FEED_SIZE: Final = 6
AWARDS_TITLE: Final = (
    "Awards the season gained, counted the way the headline counts them: each camper and session once, the camp's "
    "aid and outside grants together (a grant on a session the camp already posted adds none)."
)


def _day(moment: datetime) -> date:
    return moment.astimezone(CAMP_TZ).date()


def _in(day: date, start: date, end: date) -> bool:
    return start <= day <= end


def _window(today: date) -> tuple[date, date, date, date]:
    """(this week's start, its end, last week's start, last week's end): the same weekdays, so a Wednesday compares
    Monday through Wednesday with Monday through Wednesday."""
    this_start = week_start(today)
    last_start = this_start - timedelta(days=7)
    return this_start, today, last_start, last_start + (today - this_start)


def _figure(
    key: str, label: str, value: float, previous: float, unit: str = "count", title: str = "", note: str = ""
) -> WeekFigureOut:
    return WeekFigureOut(key=key, label=label, value=value, previous=previous, unit=unit, title=title, note=note)


class _Counted:
    """The two windows over one list of dated items."""

    def __init__(self, today: date) -> None:
        self.this_start, self.this_end, self.last_start, self.last_end = _window(today)

    def split[T](self, items: Iterable[T], when: Callable[[T], date]) -> tuple[list[T], list[T]]:
        items = list(items)
        return (
            [i for i in items if _in(when(i), self.this_start, self.this_end)],
            [i for i in items if _in(when(i), self.last_start, self.last_end)],
        )


def _amount(event: DecisionEvent) -> Decimal:
    return event.amount or Decimal(0)


def _live_grants(register: Iterable[RegisterRow]) -> list[RegisterRow]:
    return [r for r in register if r.counts and not r.is_reversed and r.recorded_at is not None]


def _may_post_a_commitment(live: Iterable[RegisterRow], unplaced: Iterable[RegisterRow]) -> set[int]:
    """The household lines (transaction ids) that may be the posting of a commitment still counting: each commitment
    holds back one, its best by the rule Needs attention suggests it with (financial_aid_grants_register
    ._suggested_commitments). Once staff place the line it takes the commitment's place, so the two are one grant."""
    lines = list(unplaced)
    taken: set[int] = set()
    promised = (c for c in live if c.kind == "commitment" and c.program_family not in HOUSEHOLD_PROGRAM_FAMILIES)
    for c in sorted(promised, key=lambda c: (c.recorded_on, c.commitment_id)):
        same = [
            r
            for r in lines
            if r.transaction_cm_id not in taken
            and r.grantor_key == c.grantor_key
            and r.household_cm_id == c.household_cm_id
            and r.recorded_on >= c.recorded_on
        ]
        if same:
            best = min(same, key=lambda r: (r.amount != c.amount, r.recorded_on, r.transaction_cm_id))
            taken.add(best.transaction_cm_id)
    return taken


def _development_grants(register: Iterable[RegisterRow]) -> list[RegisterRow]:
    """Development's grants: the live ones above, plus every live outside line CampMinder posted that sits on no camper
    (`counts` False: a grant to the whole household). It pays for no request yet, but it is money given, and Awards
    beside it counts it. A line nobody has decided who pays is not outside, so it is not one; a line that may be the
    posting of a commitment counted here is left out, so one grant never counts twice."""
    rows = list(register)
    live = _live_grants(rows)
    unplaced = [
        r
        for r in rows
        if r.kind == "ledger"
        and r.side == "outside"
        and not r.counts
        and not r.is_reversed
        and r.recorded_at is not None
    ]
    waits = _may_post_a_commitment(live, unplaced)
    return live + [r for r in unplaced if r.transaction_cm_id not in waits]


# A tick -> the undos that take it back. As the fold reads it (rounds._latest_undo): an `unpost` of the round also
# clears a late match posted on it.
_UNDONE_BY: Final[dict[str, tuple[str, ...]]] = {
    "post": ("unpost",),
    "accept": ("unaccept",),
    "match_post": ("match_unpost", "unpost"),
}
_UNDOS: Final = frozenset(undo for undos in _UNDONE_BY.values() for undo in undos)


def _without_undone(events: Sequence[DecisionEvent]) -> list[DecisionEvent]:
    """The events minus every Posted or Accepted tick a later undo took back on the same round (owner, 2026-10-14: a
    tick made by mistake and undone is not this week's news, and a re-tick stands on its own). The undo events stay,
    so a reader that replays a round's standing (development's awards) sees the same history."""
    undos_later: set[tuple[str, int, str]] = set()  # (request, round, undo kind) seen after the current event
    undone: set[str] = set()
    for event in sorted(events, key=lambda e: (e.created, e.id), reverse=True):  # one pass, newest first
        undos = _UNDONE_BY.get(event.kind, ())
        if any((event.request_id, event.round, undo) in undos_later for undo in undos):
            undone.add(event.id)
        elif event.kind in _UNDOS:
            undos_later.add((event.request_id, event.round, event.kind))
    return [e for e in events if e.id not in undone]


def _standing_posts(events: Sequence[DecisionEvent], until: date) -> dict[tuple[str, int], bool]:
    """Each round's standing at the end of `until`: True when its latest post or unpost recorded by then is a post.
    Families helped and development's awards both replay a round this way, so the two cannot drift apart."""
    standing: dict[tuple[str, int], bool] = {}
    for event in sorted(events, key=lambda e: (e.created, e.id)):
        if event.kind in ("post", "unpost") and _day(event.created) <= until:
            standing[(event.request_id, event.round)] = event.kind == "post"
    return standing


def _recorded_day(row: RegisterRow) -> date:
    # _live_grants keeps only dated rows
    return _day(row.recorded_at) if row.recorded_at is not None else date.min


def _registrar(
    windows: _Counted,
    events: Sequence[DecisionEvent],
    register: Sequence[RegisterRow],
    request_household: Mapping[str, int],
) -> list[WeekFigureOut]:
    def by_kind(*kinds: str) -> tuple[list[DecisionEvent], list[DecisionEvent]]:
        return windows.split((e for e in events if e.kind in kinds), lambda e: _day(e.created))

    posted, posted_before = by_kind("post", "match_post")  # a late match's own tick is an offer posted (spec A v2)
    accepted, accepted_before = by_kind("accept")
    cleared, cleared_before = by_kind("post", "match_post", "approve", "refuse")
    grants, grants_before = windows.split(_live_grants(register), _recorded_day)

    def households(items: Sequence[DecisionEvent]) -> int:
        return len({request_household.get(e.request_id, e.request_id) for e in items})

    return [
        _figure("posted", "Offers posted", len(posted), len(posted_before)),
        _figure("answered", "Families answered", households(accepted), households(accepted_before)),
        _figure("grants", "Grants entered", len(grants), len(grants_before)),
        _figure("cleared", "Queue cleared", len(cleared), len(cleared_before)),
    ]


def _finance(
    windows: _Counted,
    events: Sequence[DecisionEvent],
    request_household: Mapping[str, int],
    *,
    history: Sequence[DecisionEvent],
    reversed_on: Mapping[str, date],
) -> list[WeekFigureOut]:
    """You approved, Avg award and Families helped. `events` are the week's ticks with the undone ones dropped;
    `history` is every event, which Families helped replays to the end of each window. "Posted in CM" is not here:
    it is the budget's Posted by week, so it is counted from the budget's own rows in the Today read
    (TodayResponse.posted_this_week)."""

    def of(kind: str) -> tuple[list[DecisionEvent], list[DecisionEvent]]:
        return windows.split((e for e in events if e.kind == kind), lambda e: _day(e.created))

    approved, approved_before = of("approve")
    posts, posts_before = of("post")

    def average(items: Sequence[DecisionEvent]) -> float:
        return float(sum((_amount(e) for e in items), Decimal(0)) / len(items)) if items else 0.0

    def helped(until: date) -> int:
        """Households with a posting standing at the end of `until`: a round's latest post or unpost recorded by then
        decides it (an undone tick is not help, a re-tick is), and a request whose posted money CampMinder had
        reversed by then (D54) is not helped either."""
        return len(
            {
                request_household.get(request_id, request_id)
                for (request_id, _), posted in _standing_posts(history, until).items()
                if posted and not ((day := reversed_on.get(request_id)) is not None and day <= until)
            }
        )

    return [
        _figure(
            "approved",
            "You approved",
            float(sum((_amount(e) for e in approved), Decimal(0))),
            float(sum((_amount(e) for e in approved_before), Decimal(0))),
            "dollars",
            # spec §7.2: "with {n} req"; nothing approved yet this week says nothing
            note=f"{n} req" if (n := len({e.request_id for e in approved})) else "",
        ),
        _figure("avg", "Avg award", average(posts), average(posts_before), "dollars"),
        _figure("helped", "Families helped so far", helped(windows.this_end), helped(windows.last_end)),
    ]


def _award_days(windows: _Counted) -> frozenset[date]:
    """The days whose headline Awards count the card needs: the end of each window and the day before it began."""
    one_day = timedelta(days=1)
    return frozenset((windows.this_end, windows.this_start - one_day, windows.last_end, windows.last_start - one_day))


def _development(
    windows: _Counted,
    register: Sequence[RegisterRow],
    funder_log: Sequence[LogRow],
    awards: Mapping[date, int],
) -> list[WeekFigureOut]:
    outside = [r for r in _development_grants(register) if r.side == "outside"]  # who pays, by the who-pays rule
    now, before = windows.split(outside, _recorded_day)
    edits, edits_before = windows.split(funder_log, lambda r: _day(r.created))
    one_day = timedelta(days=1)

    def gained(start: date, end: date) -> int:
        """How many awards the headline's count gained from `start` through `end`: what stood by the end of `end`
        less what stood by the end of the day before `start`, both read by the headline's own filters."""
        return awards[end] - awards[start - one_day]

    def dollars(rows: Sequence[RegisterRow]) -> float:
        return float(sum((r.amount for r in rows), Decimal(0)))

    return [
        _figure("outside_in", "Outside grants in", dollars(now), dollars(before), "dollars"),
        # Ruling 15: every award, camp aid and outside grants together, counted by the headline itself (#3156).
        _figure(
            "awards",
            "Awards",
            gained(windows.this_start, windows.this_end),
            gained(windows.last_start, windows.last_end),
            title=AWARDS_TITLE,
        ),
        _figure(
            "funders_edited",
            "Funders edited",
            len({r.entity_id for r in edits}),
            len({r.entity_id for r in edits_before}),
        ),
    ]


def _overdue(rows: Sequence[GridRowOut], windows: _Counted, now: datetime) -> list[tuple[GridRowOut, datetime]]:
    """Final check S2: each request the Waiting on the family line counts over 14 days, stamped at camp midnight of the
    day the line first counts it (waiting_overdue_on: the CampMinder post day + 15, on the line's own population),
    when that falls in this week and is not later than now. An undated post (the 2026 reproduced load) is no item."""
    out: list[tuple[GridRowOut, datetime]] = []
    for row in rows:
        day = waiting_overdue_on(row)
        if day is None or not _in(day, windows.this_start, windows.this_end):
            continue
        at = datetime.combine(day, time.min, tzinfo=CAMP_TZ).astimezone(UTC)
        if at <= now:
            out.append((row, at))
    return out


def _funder_name(row: LogRow, names: Mapping[str, str]) -> str:
    for side in (row.after, row.before):
        if side and side.get("name"):
            return str(side["name"])
    return names.get(row.entity_id, "A funder")


UNMATCHED: Final = "Unmatched"  # a grant whose description names no funder yet (audit R25: never "A funder")
HrefKind = Literal["household", "funders", "rules", "none"]


@dataclass(frozen=True)
class _Item:
    """A feed item before its household is named: `words` makes the line from the household's name (or from nothing,
    for an item with no household), and the name is the item's link (`linked`)."""

    kind: WeekFeedKind
    at: datetime
    words: Callable[[str], str]
    household: int | None = None
    href_kind: HrefKind = "none"
    name: str = ""  # the link's words when they do not come from a household (a funder, a rules section)
    person: int = 0  # the camper a camper request's item names (ruling 18); 0 = a household-level item
    day_only: bool = False  # `at` is a day's camp midnight, not a moment something happened (WeekFeedOut.day_only)


def _fmt(template: str, **fixed: str | int) -> Callable[[str], str]:
    """An item's words with its name (`{n}`) still to come: the household is named only once the item is kept."""
    return lambda name: template.format(n=name, **fixed)


def _section_items(version: RulesVersion | None, windows: _Counted) -> list[_Item]:
    """Spec §8.1 ✎: each rules section saved as a draft, or approved, this week, named as the Rules tab names it."""
    if version is None:
        return []
    items: list[_Item] = []
    for section, status in version.section_status.items():
        title = CARD_TITLES.get(section, section)
        for at, verb in ((status.edited_at, "saved as a draft"), (status.approved_at, "approved")):
            if at is not None and _in(_day(at), windows.this_start, windows.this_end):
                items.append(_Item("section", at, _fmt("{n} section {v}", v=verb), href_kind="rules", name=title))
    return items


class GrantsReads(GrantsLoader, Protocol):
    """The register load, and every fund's name for the grant and funder items."""

    async def fund_names(self) -> dict[str, str]: ...


# The development headline's own Grants/Awards count at the end of each day asked for (the development service's
# `awards_by_day`), so the card and the headline can never use different filters.
AwardsRead = Callable[[int, Collection[date]], Awaitable[Mapping[date, int]]]


class TodayWeekService:
    def __init__(
        self,
        *,
        store: DecisionsStore,
        grants: GrantsReads,
        pricing: PricingRules,
        awards: AwardsRead,
        labels: HouseholdLabeler | None = None,
        rules: RulesDrafts | None = None,
        clock: Callable[[], datetime] | None = None,
        season_cache: AidSeasonCache | None = None,
    ) -> None:
        """`pricing`: the season's rules, so the waiting-14+-days items are the Waiting on the family line's own rows
        (final check S2). `labels`: the household page's label helper, naming a feed item's household as the grid does
        (audit R24); None: its family name. `rules`: the rules draft, for finance's section edits (spec §8.1 ✎)."""
        self._store = store
        self._grants = grants
        self._pricing = pricing
        self._awards = awards
        self._labels = labels
        self._rules = rules
        self._clock = clock or (lambda: datetime.now(UTC))
        self._season_cache = season_cache  # the live-season cache staff reads share (layer 2)

    async def read(self, year: int, *, casework: bool, finance: bool, development: bool) -> TodayWeekResponse:
        now = self._clock()
        today = _day(now)
        windows = _Counted(today)
        families = casework or finance  # family-level data, and the names that come with it
        shared = OneGrantsLoad(self._grants, year)
        # Development's Awards are the headline's own count (#3156); its feed names no family (§9.4).
        # Only family callers price the season (S2's waiting rows).
        # season() must start BEFORE shared.read(): the season cache's stamp depends on that order.
        # (The waiting rows' season() starts here, ahead of the gather's shared.read().)
        awards_read = asyncio.ensure_future(self._awards(year, _award_days(windows)) if development else _no_awards())
        waiting_read = asyncio.ensure_future(self._priced_season(year, shared) if families else _no_season())
        (_, register), events, requests, funder_log, grantor_names, rules = await asyncio.gather(
            shared.read(),
            self._store.fetch_decision_events(year),
            self._store.fetch_requests(year) if families else _none(),
            self._store.fetch_change_log(year, AID_GRANTORS),
            self._grants.fund_names(),
            self._latest_rules(year) if finance else _no_rules(),
        )
        waiting, reversed_on = await waiting_read
        headline_awards = await awards_read
        request_household = {r.id: r.household_cm_id for r in requests}
        request_person = {r.id: r.person_cm_id for r in requests}

        # A match CampMinder posted on its own is no offer: Offers posted, Queue cleared, Avg award and the feed leave its
        # post out. Families helped replays `events` whole, so the family whose money stands stays counted.
        standing = [e for e in _without_undone(events) if not offers_nothing(e)]
        kept = self._feed(
            windows,
            now,
            standing,
            register,
            funder_log,
            request_household,
            grantor_names,
            request_person=request_person,
            waiting=waiting,
            families=families,
            development=development,
            finance=finance,
            sections=_section_items(rules, windows),
        )
        households = {i.household for i in kept if i.household is not None}
        names = await self._names(year, kept) if families and households else _Names({}, {})
        feed = [_out(item, names) for item in kept]
        return TodayWeekResponse(
            year=year,
            week_of=windows.this_start,
            registrar=_registrar(windows, standing, register, request_household) if casework else None,
            finance=(
                _finance(windows, standing, request_household, history=events, reversed_on=reversed_on)
                if finance
                else None
            ),
            development=(_development(windows, register, funder_log, headline_awards) if development else None),
            feed=feed,
        )

    async def _priced_season(self, year: int, shared: OneGrantsLoad) -> tuple[list[GridRowOut], Mapping[str, date]]:
        """The season priced as the Today read prices it: its rows as the grid builds them (no names: the kept items are
        named later), so Waiting on the family's population and clock are the line's own (S2), and the day each
        request's posted money came back from CampMinder (D54), which Families helped nets out."""
        decisions = FinancialAidDecisionsService(
            self._store, self._pricing, shared.register, clock=self._clock, season_cache=self._season_cache
        )
        season = await decisions.season(year)
        rows = [decisions.row_of(season, ({}, {}), request_id) for request_id in season.priced]
        return rows, season.reversed_on

    async def _latest_rules(self, year: int) -> RulesVersion | None:
        if self._rules is None:
            return None
        try:
            return await self._rules.load(year)
        except RulesNotFoundError:
            return None

    async def _names(self, year: int, kept: Sequence[_Item]) -> _Names:
        """The kept items' names, last names only (owner ruling 19, 1a), so a line fits one line: a camper request's
        item reads the camper's surname (CampMinder's last name); a household-level one the adults' surnames as the
        household labeler joins them (a shared one once, else "A & B"). Without a labeler, or for a camper or a
        household the reads do not name, the grid's name: the camper's full name, else the family name."""
        households = {i.household for i in kept if i.household is not None}
        persons = {i.person for i in kept if i.household is not None and i.person > 0}
        level = {i.household for i in kept if i.household is not None and i.person <= 0}
        (found, campers), legal = await asyncio.gather(
            self._store.fetch_names(year, households, persons),
            self._store.fetch_camper_names(year, persons) if persons else _no_campers(),
        )
        named = dict(found)
        if self._labels is not None and level:
            for household, label in (await self._labels(year, level)).items():
                named[household] = label.surnames or label.label or named.get(household, "")
        surnames = {p: last for p, (_, last) in legal.items() if last}
        return _Names(named, {**campers, **surnames})

    @staticmethod
    def _feed(
        windows: _Counted,
        now: datetime,
        events: Sequence[DecisionEvent],
        register: Sequence[RegisterRow],
        funder_log: Sequence[LogRow],
        request_household: Mapping[str, int],
        grantor_names: Mapping[str, str],
        *,
        request_person: Mapping[str, int] | None = None,
        waiting: Sequence[GridRowOut] = (),
        families: bool,
        finance: bool,
        development: bool,
        sections: Sequence[_Item] = (),
    ) -> list[_Item]:
        """This week's latest six items (ruling W6: Monday 00:00 camp time through now, so nothing older and nothing
        future-dated), newest first, before their households are named (only the kept ones are)."""
        items: list[_Item] = list(sections) if finance else []
        persons = request_person or {}

        def at_home(request_id: str) -> tuple[int | None, HrefKind]:
            household = request_household.get(request_id)
            return household, "household" if household is not None else "none"

        def who(request_id: str) -> int:
            return persons.get(request_id, 0)

        if families:
            for event in events:
                household, href = at_home(event.request_id)
                round_, money = event.round, whole_dollars(_amount(event))
                if event.kind == "post":
                    items.append(
                        _Item(
                            "posted",
                            event.created,
                            _fmt("{n} · R{r} {m}", r=round_, m=money),
                            household,
                            href,
                            person=who(event.request_id),
                        )
                    )
                elif event.kind == "accept":
                    items.append(
                        _Item(
                            "accepted",
                            event.created,
                            _fmt("{n} accepted"),
                            household,
                            href,
                            person=who(event.request_id),
                        )
                    )
                elif event.kind == "approve" and finance:
                    items.append(
                        _Item(
                            "approved",
                            event.created,
                            _fmt("{n} · R{r} approved {m}", r=round_, m=money),
                            household,
                            href,
                            person=who(event.request_id),
                        )
                    )
            for late, at in _overdue(waiting, windows, now):
                items.append(
                    _Item(
                        "overdue",
                        at,
                        _fmt(f"{{n}} waiting {WAITING_TOO_LONG_DAYS}+ days"),
                        late.household_cm_id,
                        "household",
                        person=late.person_cm_id,
                        day_only=True,
                    )
                )
        if families or development:  # a caller with no section sees no funder or grant item
            for row in _live_grants(register) if families else _development_grants(register):
                grantor = grantor_names.get(row.grantor_key, UNMATCHED)
                at = row.recorded_at or now
                if families:
                    # Audit N4 / ruling W2: the name leads, so a narrow column never cuts it; ruling 19: short words.
                    items.append(
                        _Item(
                            "grant",
                            at,
                            _fmt("{n} · {g} grant", g=grantor),
                            row.household_cm_id,
                            "household",
                            person=row.person_cm_id,
                        )
                    )
                else:  # the mock: development's grant lines are plain, and name no family (§9.4)
                    items.append(
                        _Item("grant", at, _fmt("{g} grant · {m} posted", g=grantor, m=whole_dollars(row.amount)))
                    )
            for log in funder_log:
                funder = _funder_name(log, grantor_names)
                items.append(_Item("funder", log.created, _fmt("{n} updated"), None, "funders", funder))
        this_week = [i for i in items if _day(i.at) >= windows.this_start and i.at <= now]
        this_week.sort(key=lambda i: i.at, reverse=True)
        return this_week[:FEED_SIZE]


@dataclass(frozen=True)
class _Names:
    households: Mapping[int, str]
    campers: Mapping[int, str]


def _out(item: _Item, names: _Names) -> WeekFeedOut:
    """The item's words, its household named (`names`, ruling 18), and the words that are its link."""
    name = item.name
    if item.household is not None:
        camper = names.campers.get(item.person, "") if item.person > 0 else ""
        name = camper or names.households.get(item.household, "") or "Unknown"
    elif item.kind in {"posted", "accepted", "approved", "overdue"}:
        name = "Unknown"
    words = item.words(name)
    linked = name if item.href_kind != "none" else ""
    return WeekFeedOut(
        kind=item.kind,
        at=item.at,
        day_only=item.day_only,
        words=words,
        name=linked,
        household_cm_id=item.household,
        href_kind=item.href_kind,
    )


async def _no_awards() -> Mapping[date, int]:
    return {}


async def _none() -> list[RequestRecord]:
    return []


async def _no_season() -> tuple[list[GridRowOut], Mapping[str, date]]:
    return [], {}


async def _no_rules() -> RulesVersion | None:
    return None


async def _no_campers() -> dict[int, tuple[str, str]]:
    return {}
