"""Reports › Development: development's report for one season (clean spec §5.7, §5.10, §5.11, §9.4; D87–D94, D99,
D101, D103, D142). Pure: no I/O.

ONE basis, all money (D87): the camp's awarded money (D80: Posted, net of clawback, on included requests) and every
live outside grant line (the CampMinder ledger, D55), together. The groups are the season's budget pools (D100's
reporting groups). The service resolves every input to a group first; this module only counts.

  who counts      campers who ATTENDED (CampMinder status 2) a session of the group and got money from any source,
                  once per group (D92); in a group that counts families (Family Camp and adult weekends), the
                  households that attended and got money. Money on a camper or household that didn't attend is
                  not development's (a cancelled camper is not counted).
  awards          (item 32) a distinct attendee/session combo that gets ANY aid, the camp's or an outside funder's:
                  a camper per session, a household per session or program in a families group. The camp's aid plus
                  a grant on one combo is one award; two sessions are two; a cancelled request is none.
  household-level a grant line on a household with no camper (D142: a never-applied household with more than one
                  eligible camper) counts in the money and the families, never in a camper cut; the report says how
                  much and how many (`household_level`).
  need (§5.10)    per request: the highest of (the camp's awards in the rounds before an ask + that ask), over its
                  asked rounds, so every ask is a floor; at most the request's priced session cost (Rule M, owner
                  10-08, per request; no cost known: as typed). Total Requests = Σ need over attended
                  requests. % of need met (the summer group only) = Σ per camper min(all money the camper got, the
                  camper's need) ÷ Σ need.
  teens (D103)    the summer group's recipients aged 13–17 on the first day of their first session in the group;
                  youth 0–12; "18 and over"; "age unknown" when no birthdate.
  first-time      (D99, the default definition, stated on the line) summer: no summer-group attendance in any earlier
                  season loaded (2017 on); a family group: the household's first season in that group.
  gender (D94)    CampMinder's gender identity, "self-described" for a write-in, "not given" when blank; for the
                  summer group's recipients and for everyone enrolled in it.
  families (D93)  CampMinder households that got money, counted once; `shared_households` / `shared_campers` say how
                  many households share a camper (the camper's own household plus its linked households).
  not in a group money development counts but no group holds (NOT_REPORTED): a session that isn't a reported
                  program (Family School, "other"), a grant line no group claims (its funder "needs a group", or it
                  funds two groups, D100), or a line grouped by its funder whose household attended only another
                  group (`GrantMoney.from_fund`). It is in Total Awards Granted, its incentive money in "of which
                  incentive grants", and the families, shown as its own line, and in no camper cut; its people
                  attended anything at all.
  match fund      Round 1's match part (`ReportRequest.match_awarded`, Posted, net of clawback) is the camp's own money: inside
                  the camp's tally unchanged, shown in the sources under its match fund (`match_funds`, data) and in "of which
                  incentive grants" when that fund is incentive. A fund no season lists as a match fund stays the camp's source.
  TLI + SCIT      (§5.11, D89: "stays a program line") the summer group's recipients who attended a teen-program
                  session (SCIT, TLI).
  appeals (D101)  requests with an ask in Round 2 or later, for a camper (or household) who attended, once per
                  request; approved = posted Round 2+ money above $0: in full when every appeal round posted at least
                  its own ask, else in part. Every cancel reason (D158, amending D101) counts every cancelled aid request, attended or not; "declined for
                  insufficient aid" is the aid_not_enough one.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Collection, Iterable, Mapping
from dataclasses import dataclass, field, replace
from datetime import date
from decimal import Decimal
from typing import Final, Literal

from bunking.financial_aid.money import ZERO
from bunking.financial_aid.reports.facts import REPORT_ROUNDS, ReportRequest, average, is_capped, need
from bunking.financial_aid.scenarios.committee import pct

# D94: the one gender identity rule, shared with Analytics (#2898); re-exported for this module's callers.
from bunking.gender_identity import NOT_GIVEN as NOT_GIVEN
from bunking.gender_identity import SELF_DESCRIBED as SELF_DESCRIBED
from bunking.gender_identity import gender_label as gender_label

GroupKind = Literal["summer", "families", "campers"]
AID_NOT_ENOUGH: Final = "aid_not_enough"  # D141's "declined: aid not enough / financial constraints"
NOT_RECORDED_REASON: Final = "not_recorded"  # a cancellation with no reason given (every one before 2027)
TEEN, YOUTH, ADULT, AGE_UNKNOWN = "13–17", "0–12", "18 and over", "age unknown"
CAMP_SOURCE: Final = ""  # the camp's own awards' source key in `by_source`
NOT_REPORTED: Final = ""  # the group key of money development counts in its totals but in no group


@dataclass(frozen=True)
class DevGroup:
    key: str  # a budget pool of the season's rules
    label: str
    kind: GroupKind  # summer: counts campers and carries the summer-only lines; families: counts households


@dataclass(frozen=True)
class Attendance:
    """One status-2 registration (attended, as of the column's date) in a reported group."""

    person_cm_id: int
    household_cm_id: int
    group: str  # NOT_REPORTED: a session that isn't a reported program (still attended)
    start: date | None  # the session's first day
    teen_program: bool = False  # an SCIT or TLI session (§5.11's TLI + SCIT line)


@dataclass(frozen=True)
class Person:
    person_cm_id: int
    birthdate: date | None
    gender: str  # the label to count under (gender_label)


@dataclass(frozen=True)
class GrantMoney:
    """One live outside-grant line (the ledger, D55): on a camper (person > 0) or the household (person 0)."""

    source_key: str
    household_cm_id: int
    person_cm_id: int
    group: str | None  # None: no reported group (a program development doesn't report)
    amount: Decimal
    session_cm_id: int = 0  # the session the line is placed on; 0 when the ledger names none
    # The group is its funder's, not its placement's (owner ruling 2026-12-08): nobody placed the line, so it took the
    # one group its funder pays for. When its household didn't attend that group, the money stays in no group.
    from_fund: bool = False
    # The outside fund that pays the line (the register's grantor key). `source_key` is the line's DESCRIPTION, so a
    # round credited to a fund (`FundCredit.source_key`) is matched against this, never against `source_key`.
    fund_key: str = ""
    # The day the line was recorded (the camp's day); date.min when the register dates none. It dates the line's award,
    # never whether it is one: Awards.count(by=day) reads it, the headline's own count reads none.
    on: date = date.min


@dataclass(frozen=True)
class FundCredit:
    """Where an outside-the-budget round's money counts: the outside fund (`source_key`, as a grant line's) that pays
    for its decision type, and whether that fund carries the incentive label."""

    source_key: str
    incentive: bool


@dataclass(frozen=True)
class DevelopmentInputs:
    groups: tuple[DevGroup, ...]
    requests: tuple[ReportRequest, ...]  # Part A's facts: the camp's money, asks, standing, cancel reasons
    grants: tuple[GrantMoney, ...]
    attendance: tuple[Attendance, ...]
    persons: Mapping[int, Person]
    earlier_summer: frozenset[int]  # persons with a summer-group attendance in an earlier season
    earlier_family_households: Mapping[str, frozenset[int]]  # family group key -> households seen in it before
    family_of: Mapping[int, str] = field(default_factory=dict)  # household -> its aid family (aid_household_links)
    # The descriptions whose fund carries the incentive label in the column's season (D88; who-pays spec §5): a detail line
    incentive_sources: frozenset[str] = frozenset()
    # Decision-type key -> the fund whose outside money a round of that type is (`RoundFacts.outside_funder`). Only the
    # keys named here are credited; a round below the line with an unknown funder counts nowhere, as before.
    round_funders: Mapping[str, FundCredit] = field(default_factory=dict)
    # The season's camp match funds by key (N5): where Round 1's match part shows (`FundCredit.source_key` is the fund's
    # key) and whether that fund carries the incentive label. A fund named by a round and absent here credits only the
    # camp source (the service warns once).
    match_funds: Mapping[str, FundCredit] = field(default_factory=dict)


@dataclass(frozen=True)
class SourceLine:
    source_key: str  # CAMP_SOURCE for the camp's own awards
    group: str
    amount: Decimal
    awards: int
    # Internal, for Today's campers helped only (CSTATE-CSS-X2, owner 12-08): NEVER copied into a response (D66, D90).
    # Who the line's money helped: the camper, else the household (negated) in a family group or for a line that names
    # no camper. Unlike Recipients it also holds money in no group. Not compared, so a line still equals its money and
    # count.
    helped: frozenset[int] = field(default=frozenset(), compare=False)


@dataclass(frozen=True)
class HouseholdLevel:
    lines: int
    households: int
    amount: Decimal


@dataclass(frozen=True)
class Appeals:
    submitted: int
    approved_in_full: int
    approved_in_part: int
    declined_insufficient_aid: int


@dataclass(frozen=True)
class GroupFigures:
    group: str
    total_awards: Decimal  # Total Awards Granted (all money)
    camp_awards: Decimal
    outside_awards: Decimal
    awards: int
    camp_award_count: int
    outside_award_count: int
    average_award: Decimal | None
    total_requests: Decimal  # Σ need (§5.10)
    recipients: int  # campers, or households in a family group
    families: int
    household_level: HouseholdLevel
    appeals: Appeals
    pct_need_met: Decimal | None = None  # the summer group only
    ages: Mapping[str, int] = field(default_factory=dict)  # the summer group only
    first_time: int | None = None
    returning: int | None = None
    gender_recipients: Mapping[str, int] = field(default_factory=dict)  # the summer group only
    gender_enrolled: Mapping[str, int] = field(default_factory=dict)  # the summer group only
    incentive_awards: Decimal = ZERO  # the incentive-flagged sources' money (D88's detail line)
    teen_programs: int | None = None  # the summer group only: recipients at a TLI or SCIT session
    cancelled_by_reason: Mapping[str, int] = field(default_factory=dict)  # D158: every cancelled aid request, by reason
    requests_capped: int = 0  # Rule M: requests above their session's cost, counted at the cost in total_requests
    # Internal, for the ZIP read only: NEVER copied into a response (D66, D90: no family's row, ever).
    money_by_recipient: Mapping[int, Decimal] = field(default_factory=dict)  # camper (or household) -> all money
    household_level_by_household: Mapping[int, Decimal] = field(default_factory=dict)


@dataclass(frozen=True)
class NotInGroup:
    """Money development counts but no group holds (D100's "needs a group", Family School, "other")."""

    camp: Decimal
    outside: Decimal
    awards: int
    households: int
    cancelled_by_reason: Mapping[str, int] = field(default_factory=dict)
    incentive: Decimal = ZERO  # the incentive-flagged sources' money among `outside` (D88's detail line)

    @property
    def total(self) -> Decimal:
        return self.camp + self.outside


@dataclass(frozen=True)
class DevelopmentColumn:
    groups: tuple[GroupFigures, ...]
    total_awards: Decimal
    awards: int
    total_requests: Decimal
    recipients: int  # Σ of the groups' recipients (campers + families), as the sheet adds them
    families: int  # households across every group, once each
    shared_households: int
    shared_campers: int
    by_source: tuple[SourceLine, ...]
    not_in_group: NotInGroup = NotInGroup(ZERO, ZERO, 0, 0)
    requests_capped: int = 0  # Rule M: the groups' requests counted at their session's cost in Total Requests
    budget: Decimal | None = None  # the Budget row: this camp's first approved budget total; the service's
    # A dated column: requests whose posted award that day's read can't place, so none of these figures; the service's.
    awards_not_placed: int = 0
    # Every group's awards, and the not-in-a-group ones, with the day each first stood: `awards` is their count, and
    # Today's This week › Awards counts them by day, so the card can never use another filter than the headline.
    award_ledgers: tuple[Awards, ...] = ()

    def awards_by(self, day: date) -> int:
        """The headline's awards that already stood at the end of `day` (today's filters, each award dated)."""
        return sum(ledger.count(day) for ledger in self.award_ledgers)


def age_on(birthdate: date | None, day: date | None) -> int | None:
    if birthdate is None or day is None:
        return None
    return day.year - birthdate.year - ((day.month, day.day) < (birthdate.month, birthdate.day))


def age_band(age: int | None) -> str:
    if age is None:
        return AGE_UNKNOWN
    return YOUTH if age <= 12 else TEEN if age <= 17 else ADULT


@dataclass
class Awards:
    """Item 32 (owner rule 2026-10-02): an award is a distinct attendee/session combo that gets ANY aid, the camp's or
    an outside funder's. The attendee is the camper (a household in a families group; a household-level line in a
    camper group is its own household's). A line with no session joins the attendee's session combo when they have
    one and stands as the attendee's one award otherwise (most ledger lines name no session)."""

    placed: dict[tuple[int, int], date] = field(default_factory=dict)
    unplaced: dict[int, date] = field(default_factory=dict)

    def add(self, group: DevGroup | None, person: int, household: int, session: int, since: date = date.min) -> None:
        """One award, first standing on `since` (date.min: undated, so long standing). An attendee and session already
        awarded keep the earlier day."""
        who = person if person > 0 and (group is None or group.kind != "families") else -household
        if session > 0:
            self.placed[(who, session)] = min(since, self.placed.get((who, session), since))
        else:
            self.unplaced[who] = min(since, self.unplaced.get(who, since))

    def count(self, by: date | None = None) -> int:
        """The awards standing by the end of `by`; every award when None, which is the headline's own count."""
        placed = {key for key, since in self.placed.items() if by is None or since <= by}
        unplaced = {who for who, since in self.unplaced.items() if by is None or since <= by}
        return len(placed) + len(unplaced - {who for who, _ in placed})


def awarded_since(request: ReportRequest) -> date:
    """The day the request's camp award first stood: its earliest posted round's CampMinder day (date.min when that
    round is undated, as a reproduced load's are)."""
    return min((f.posted_on or date.min for f in request.rounds if (f.posted or ZERO) > 0), default=date.min)


@dataclass
class _Tally:
    awards: Awards = field(default_factory=Awards)
    camp: Decimal = ZERO
    outside: Decimal = ZERO
    camp_count: int = 0
    outside_count: int = 0
    requests: Decimal = ZERO
    recipients: set[int] = field(default_factory=set)
    households: set[int] = field(default_factory=set)
    household_lines: int = 0
    household_level_households: set[int] = field(default_factory=set)
    household_amount: Decimal = ZERO
    household_money: dict[int, Decimal] = field(default_factory=lambda: defaultdict(lambda: ZERO))
    camper_money: dict[int, Decimal] = field(default_factory=lambda: defaultdict(lambda: ZERO))
    camper_need: dict[int, Decimal] = field(default_factory=lambda: defaultdict(lambda: ZERO))
    submitted: int = 0
    in_full: int = 0
    in_part: int = 0
    declined: int = 0
    incentive: Decimal = ZERO
    cancelled: dict[str, int] = field(default_factory=lambda: defaultdict(int))
    requests_capped: int = 0


def development_column(inputs: DevelopmentInputs) -> DevelopmentColumn:
    # Money is RULED as built (R2b): one basis, all money (the camp's awards plus every live outside grant line).
    # RULED (owner 2026-10-02), item 29b: Total Requests counts attended requests only.
    groups = {g.key: g for g in inputs.groups}
    attended_people: dict[str, set[int]] = defaultdict(set)
    attended_households: dict[str, set[int]] = defaultdict(set)
    first_start: dict[tuple[str, int], date] = {}
    camper_home: dict[tuple[str, int], int] = {}
    anyone: set[int] = set()  # everyone who attended anything: the not-in-a-group money's population
    any_household: set[int] = set()
    teen_program: dict[str, set[int]] = defaultdict(set)
    for a in inputs.attendance:
        anyone.add(a.person_cm_id)
        any_household.add(a.household_cm_id)
        if a.teen_program:
            teen_program[a.group].add(a.person_cm_id)
        camper_home.setdefault((a.group, a.person_cm_id), a.household_cm_id)
        attended_people[a.group].add(a.person_cm_id)
        attended_households[a.group].add(a.household_cm_id)
        if a.start is not None:
            key = (a.group, a.person_cm_id)
            first_start[key] = min(first_start.get(key, a.start), a.start)
    tallies: dict[str, _Tally] = {key: _Tally() for key in groups}
    # RULED: group by funder (owner item 52), DONE in Part C (C7): this is per source description; the service's
    # `_sources` folds a funder's descriptions into one line through Funding sources' `funder_rows`.
    by_source: dict[tuple[str, str], tuple[Decimal, int]] = defaultdict(lambda: (ZERO, 0))
    helped_by_source: dict[tuple[str, str], set[int]] = defaultdict(set)
    outside_groups = _Tally()  # NOT_REPORTED's money

    def attended_anything(person: int, household: int) -> bool:
        return person in anyone if person > 0 else household in any_household

    def source(key: str, group: str, money: Decimal, whom: int) -> None:
        amount, count = by_source[(key, group)]
        by_source[(key, group)] = (amount + money, count + 1)
        helped_by_source[(key, group)].add(whom)

    def helped(group: DevGroup | None, person: int, household: int) -> int:
        """Who money helped (campers helped, each once): the camper, else the household (negated) in a family group or
        for a line that names no camper."""
        return person if person > 0 and (group is None or group.kind != "families") else -household

    def attended(group: DevGroup, person: int, household: int) -> bool:
        if group.kind == "families" or person <= 0:
            return household in attended_households[group.key]
        return person in attended_people[group.key]

    def credit_outside(
        group: DevGroup | None,
        tally: _Tally,
        key: str,
        group_key: str,
        person: int,
        household: int,
        session: int,
        amount: Decimal,
        incentive: bool,
        since: date = date.min,
    ) -> None:
        """One outside amount of a funder, on a camper or household that already passed the attendance gate, first
        standing on `since`."""
        tally.outside += amount
        tally.outside_count += 1
        tally.awards.add(group, person, household, session, since)
        tally.households.add(household)
        if incentive:
            tally.incentive += amount
        source(key, group_key, amount, helped(group, person, household))
        if group is None:
            return
        if group.kind == "families":
            tally.recipients.add(household)
            tally.camper_money[household] += amount  # the ZIP read's dollars; a family group's key
        elif person > 0:
            tally.recipients.add(person)
            tally.camper_money[person] += amount
        else:
            tally.household_lines += 1
            tally.household_level_households.add(household)
            tally.household_amount += amount
            tally.household_money[household] += amount

    # A round's outside money is skipped where its own fund's ledger line sits on the same camper and session, so the
    # money counts once (the line's amount alone).
    # Only lines that are counted suppress it: a line its own attendance gate skipped leaves the round as the record.
    credited: list[tuple[GrantMoney, DevGroup | None]] = []
    for line in inputs.grants:
        placed = groups.get(line.group or NOT_REPORTED)
        if placed is not None and line.from_fund and not attended(placed, line.person_cm_id, line.household_cm_id):
            placed = None  # its funder's group, which the household didn't attend: no group, never dropped
        if placed is None:
            if attended_anything(line.person_cm_id, line.household_cm_id):
                credited.append((line, None))
        elif attended(placed, line.person_cm_id, line.household_cm_id):
            credited.append((line, placed))
    line_keys = {(line.fund_key, line.person_cm_id, line.session_cm_id) for line, _ in credited if line.fund_key}

    def camp_money(
        request: ReportRequest, group: DevGroup | None, group_key: str, tally: _Tally, money: Decimal
    ) -> None:
        """The camp's awarded `money` on the sources (N5): Round 1's match part is the camp's money under its match
        fund's name, and `of which incentive` when the fund is; the rest is the camp's own source. The camp tally
        itself is the caller's and is unchanged by the split."""
        whom = helped(group, request.person_cm_id, request.household_cm_id)
        match = request.match_awarded()
        round_1 = request.round(1)
        credit = inputs.match_funds.get(round_1.match_fund) if match > 0 and round_1 is not None else None
        if credit is None:
            source(CAMP_SOURCE, group_key, money, whom)
            return
        if money > match:
            source(CAMP_SOURCE, group_key, money - match, whom)
        source(credit.source_key, group_key, match, whom)
        if credit.incentive:
            tally.incentive += match

    def round_credits(request: ReportRequest) -> list[tuple[FundCredit, Decimal, date]]:
        credits: list[tuple[FundCredit, Decimal, date]] = []
        for n in REPORT_ROUNDS:
            facts = request.round(n)
            credit = inputs.round_funders.get(facts.outside_funder) if facts and facts.outside_funder else None
            if credit is None or (credit.source_key, request.person_cm_id, request.session_cm_id) in line_keys:
                continue
            amount = request.outside_funded((n,))
            if amount > 0:
                # a credit exists only when this round named a funder, so `facts` is never None here
                since = facts.posted_on or date.min if facts else date.min  # pragma: no mutate  # `facts` is always set
                credits.append((credit, amount, since))
        return credits

    for request in inputs.requests:
        if not request.counts_as_received:  # a posted duplicate is Finance's cancelled line alone, never Development's
            continue
        group = groups.get(request.pool or NOT_REPORTED)
        if group is None:
            money = request.awarded()
            if money > 0 and attended_anything(request.person_cm_id, request.household_cm_id):
                outside_groups.camp += money
                outside_groups.camp_count += 1
                outside_groups.awards.add(
                    None, request.person_cm_id, request.household_cm_id, request.session_cm_id, awarded_since(request)
                )
                outside_groups.households.add(request.household_cm_id)
                camp_money(request, None, NOT_REPORTED, outside_groups, money)
            if attended_anything(request.person_cm_id, request.household_cm_id):
                for credit, amount, since in round_credits(request):
                    credit_outside(
                        None,
                        outside_groups,
                        credit.source_key,
                        NOT_REPORTED,
                        request.person_cm_id,
                        request.household_cm_id,
                        request.session_cm_id,
                        amount,
                        credit.incentive,
                        since,
                    )
            if request.standing == "cancelled":
                outside_groups.cancelled[request.cancel_reason or NOT_RECORDED_REASON] += 1
            continue
        tally = tallies[group.key]
        if request.standing == "cancelled":  # D158 (amends D101): every reason, attended or not, awarded or not
            tally.cancelled[request.cancel_reason or NOT_RECORDED_REASON] += 1
            if request.cancel_reason == AID_NOT_ENOUGH:
                tally.declined += 1
        if not request.live:  # 29b: only a live request of a camper who attended is in the need and appeal figures
            continue
        if not attended(group, request.person_cm_id, request.household_cm_id):
            continue
        whom = request.household_cm_id if group.kind == "families" else request.person_cm_id
        money = request.awarded()
        tally.requests += need(request)
        tally.camper_need[whom] += need(request)
        tally.requests_capped += int(is_capped(request))
        if money > 0:
            tally.camp += money
            tally.camp_count += 1
            tally.awards.add(
                group, request.person_cm_id, request.household_cm_id, request.session_cm_id, awarded_since(request)
            )
            tally.recipients.add(whom)
            tally.households.add(request.household_cm_id)
            tally.camper_money[whom] += money
            camp_money(request, group, group.key, tally, money)
        for credit, amount, since in round_credits(request):
            credit_outside(
                group,
                tally,
                credit.source_key,
                group.key,
                request.person_cm_id,
                request.household_cm_id,
                request.session_cm_id,
                amount,
                credit.incentive,
                since,
            )
        asked = [f for n in (2, 3) if (f := request.round(n)) is not None and f.ask is not None]
        if asked:
            tally.submitted += 1
            if request.awarded((2, 3)) > 0:
                if all((f.posted or ZERO) >= (f.ask or ZERO) for f in asked):
                    tally.in_full += 1
                else:
                    tally.in_part += 1
    for line, group in credited:
        credit_outside(
            group,
            outside_groups if group is None else tallies[group.key],
            line.source_key,
            NOT_REPORTED if group is None else group.key,
            line.person_cm_id,
            line.household_cm_id,
            line.session_cm_id,
            line.amount,
            line.source_key in inputs.incentive_sources,
            line.on,
        )

    figures = tuple(_figures(groups[key], tallies[key], inputs, first_start, teen_program[key]) for key in groups)
    families = set().union(outside_groups.households, *(t.households for t in tallies.values()))
    recipient_campers = {
        camper: household
        for (group_key, camper), household in camper_home.items()
        if group_key in groups and groups[group_key].kind != "families" and camper in tallies[group_key].recipients
    }
    shared_households, shared_campers = _shared(inputs, families, recipient_campers)
    not_in_group = NotInGroup(
        camp=outside_groups.camp,
        outside=outside_groups.outside,
        awards=outside_groups.awards.count(),
        households=len(outside_groups.households),
        cancelled_by_reason=dict(outside_groups.cancelled),
        incentive=outside_groups.incentive,
    )
    return DevelopmentColumn(
        groups=figures,
        total_awards=sum((f.total_awards for f in figures), not_in_group.total),
        awards=sum(f.awards for f in figures) + not_in_group.awards,
        total_requests=sum((f.total_requests for f in figures), ZERO),
        recipients=sum(f.recipients for f in figures),
        families=len(families),
        shared_households=shared_households,
        shared_campers=shared_campers,
        by_source=tuple(
            SourceLine(source_key, group, amount, count, frozenset(helped_by_source[(source_key, group)]))
            for (source_key, group), (amount, count) in sorted(by_source.items(), key=lambda kv: (kv[0][1], kv[0][0]))
        ),
        not_in_group=not_in_group,
        requests_capped=sum(f.requests_capped for f in figures),
        award_ledgers=(*(t.awards for t in tallies.values()), outside_groups.awards),
    )


def _figures(
    group: DevGroup,
    tally: _Tally,
    inputs: DevelopmentInputs,
    first_start: Mapping[tuple[str, int], date],
    teen_program: Collection[int] = frozenset(),
) -> GroupFigures:
    total = tally.camp + tally.outside
    awards = tally.awards.count()
    out = GroupFigures(
        group=group.key,
        total_awards=total,
        camp_awards=tally.camp,
        outside_awards=tally.outside,
        awards=awards,
        camp_award_count=tally.camp_count,
        outside_award_count=tally.outside_count,
        average_award=average(total, awards),
        total_requests=tally.requests,
        recipients=len(tally.recipients),
        families=len(tally.households),
        household_level=HouseholdLevel(
            tally.household_lines, len(tally.household_level_households), tally.household_amount
        ),
        appeals=Appeals(tally.submitted, tally.in_full, tally.in_part, tally.declined),
        incentive_awards=tally.incentive,
        cancelled_by_reason=dict(tally.cancelled),
        requests_capped=tally.requests_capped,
        money_by_recipient={k: v for k, v in tally.camper_money.items() if v > 0},
        household_level_by_household=dict(tally.household_money),
    )
    if group.kind == "families":
        earlier = inputs.earlier_family_households.get(group.key, frozenset())
        first = sum(1 for h in tally.recipients if h not in earlier)
        return replace(out, first_time=first, returning=len(tally.recipients) - first)
    if group.kind != "summer":
        return out
    met = sum(
        (min(tally.camper_money.get(c, ZERO), n) for c, n in tally.camper_need.items() if n > 0),
        ZERO,
    )
    needed = sum((n for n in tally.camper_need.values() if n > 0), ZERO)
    ages: dict[str, int] = defaultdict(int)
    genders: dict[str, int] = defaultdict(int)
    for camper in tally.recipients:
        person = inputs.persons.get(camper)
        ages[age_band(age_on(person.birthdate if person else None, first_start.get((group.key, camper))))] += 1
        genders[person.gender if person is not None else NOT_GIVEN] += 1
    enrolled: dict[str, int] = defaultdict(int)
    for camper in {a.person_cm_id for a in inputs.attendance if a.group == group.key}:
        person = inputs.persons.get(camper)
        enrolled[person.gender if person is not None else NOT_GIVEN] += 1
    first = sum(1 for c in tally.recipients if c not in inputs.earlier_summer)
    return replace(
        out,
        pct_need_met=pct(met, needed),
        ages=dict(ages),
        first_time=first,
        returning=len(tally.recipients) - first,
        teen_programs=sum(1 for camper in tally.recipients if camper in teen_program),
        gender_recipients=dict(genders),
        gender_enrolled=dict(enrolled),
    )


def _shared(inputs: DevelopmentInputs, families: Iterable[int], campers: Mapping[int, int]) -> tuple[int, int]:
    """D93's caption: the households among `families` that share an aid family (aid_household_links) with another of
    them, and the recipient campers (`campers`: camper -> their household) who live in one of those households."""
    groups: dict[str, set[int]] = defaultdict(set)
    for household in families:
        key = inputs.family_of.get(household)
        if key:
            groups[key].add(household)
    shared: set[int] = set()
    for members in groups.values():
        if len(members) > 1:
            shared |= members
    return len(shared), sum(1 for household in campers.values() if household in shared)
