"""Reports › Development (Reports back end, Part B; clean spec §5.7, §5.10, §5.11, §9.4; D65, D66, D87–D94, D96,
D99–D103, D142): development's report, one aggregate read (D21), `financial_aid.view` or `financial_aid.summary`.

Rows are development's lines grouped Money · Counts · Appeals and cancellations; columns are the latest five historical seasons (from 2019) plus the live one:
  r   figures stored once in aid_reported_history (view "development"). A 2025 or earlier column is `rebuilt` from
      that season's own sources (owner ruling 2026-10-29, HX-2 C): this camp's awards and their count are the stored
      totals of that season's Campership sheet, and its outside grants are that season's live CampMinder lines, decided
      and placed as a P column's are. Total Awards Granted is both; the average is the camp's awards ÷ their count.
      A 2026 column is what development reported, as typed;
  P   Kindred's figures for a season it priced (from 2027; 2026 once its decisions load, D67): all money, the
      camp's awarded (D80) plus every live outside grant line (D87), on campers who attended (D92).
Every column the dashboard works out has its funder lines, those same outside lines by who pays them, so they add up to
that total (owner 2026-12-22); only a typed 2026 column has none.
An r column's summer age lines are the dashboard's all the same, counted from that season's Campership sheet once it
is loaded (aid_reported_recipients; owner ruling 2026-10-16), and blank until then.

Groups are the season's budget pools (D100). Each money line finds its group: the camp's awards by their request's
home pool; an outside line by its session's program, else by its program family's pool, else (nobody placed it) by
the one group its funder pays for that season (owner ruling 2026-12-08). A household-level line (D142, or one nobody
placed) counts here even though the register doesn't count it for pricing ("Known limits": development sums those
itself); it is shown as household-level in every camper cut, and never as a recipient.

Nothing here is a family's row (D66, D90): the response carries aggregates only.
"""

from __future__ import annotations

import asyncio
import hashlib
from collections import defaultdict
from collections.abc import Callable, Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import UTC, date, datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Final, Literal, NamedTuple, Protocol

from api.schemas.financial_aid import SourceChangeOut
from api.schemas.financial_aid_reports import (
    GROUP_CHANGE_WARNING,
    DatedColumn,
    DevelopmentColumnOut,
    DevelopmentGroupOut,
    DevelopmentResponse,
    DevelopmentRowOut,
    DevelopmentSourceOut,
    FundingSourceOut,
    FundingSourceRowOut,
    FundingSourcesResponse,
    NotBuiltOut,
    OtherFundersOut,
    ZipGroupOut,
    ZipResponse,
    ZipRowOut,
    ZipTableOut,
)
from api.services.aid_build_reads import build_scoped_reads
from api.services.aid_season_cache import AidSeasonCache
from api.services.aid_sync_inputs import unstored_inputs
from api.services.camp_calendar import CAMP_TZ
from api.services.financial_aid_calc_inputs import ag_parent_of
from api.services.financial_aid_cancellations import CANCEL_REASON_LABELS, CANCEL_REASONS
from api.services.financial_aid_decisions_service import (
    FIRST_TICKED_SEASON,
    DecisionsStore,
    FinancialAidDecisionsService,
    PricingRules,
    RegisterSource,
    Season,
    as_of_instant,
)
from api.services.financial_aid_development_repository import (
    AttendanceRecord,
    GrantorRecord,
    OutsideCreditRecord,
    PersonRecord,
    SourceRecord,
)
from api.services.financial_aid_grants_register import PROGRAM_FAMILY_BY_SESSION_TYPE, RegisterRow, camp_day
from api.services.financial_aid_intake_types import RequestRecord, SessionRow
from api.services.financial_aid_ledger_service import as_of_cutoff, money, parse_pb_datetime
from api.services.financial_aid_reconciliation import SeasonLedger, live_net
from api.services.financial_aid_reported_recipients_repository import StoredRecipient
from api.services.financial_aid_reports_facts import report_requests
from api.services.financial_aid_reports_service import ReportsRefusedError, ReportsStore
from api.services.financial_aid_rules_service import RulesVersion
from bunking.financial_aid.change_log import AidOperationResult, AidWrite
from bunking.financial_aid.decisions.budget import counted_part
from bunking.financial_aid.decisions.pricing import RoundView, posted_view
from bunking.financial_aid.decisions.rounds import RoundState
from bunking.financial_aid.money import ZERO
from bunking.financial_aid.payer import LineMeaning, PayerIndex, Side, is_camp_fund
from bunking.financial_aid.reports.development import (
    ADULT,
    AGE_UNKNOWN,
    AID_NOT_ENOUGH,
    CAMP_SOURCE,
    NOT_RECORDED_REASON,
    NOT_REPORTED,
    TEEN,
    YOUTH,
    Attendance,
    DevelopmentColumn,
    DevelopmentInputs,
    DevGroup,
    FundCredit,
    GrantMoney,
    GroupFigures,
    GroupKind,
    Person,
    development_column,
    gender_label,
)
from bunking.financial_aid.reports.facts import REPORT_ROUNDS, ReportRequest, average
from bunking.financial_aid.reports.history import LAST_REBUILT_SEASON, ReportedFigure
from bunking.financial_aid.reports.prices import SummerAid
from bunking.financial_aid.reports.recipients import (
    SUMMER_AID_FAMILIES,
    OutsideCredit,
    sheet_ages,
    summer_recipients,
)
from bunking.financial_aid.reports.zips import HouseholdAddress, ZipRow, ZipTable, every_camper, with_aid
from bunking.financial_aid.rules import AidRules, resolve_program
from bunking.financial_aid.rules.lookup import PARENT_PROGRAM_TYPES
from bunking.financial_aid.rules.schema import SectionName

# §9.4 began at 2022; owner 2026-12-22: 2021, and 2019 now its sheet reads. 2020 gave no aid: no figures, so no column.
FIRST_DEVELOPMENT_SEASON: Final = 2019
FIRST_REQUEST_SEASON: Final = 2026
DEVELOPMENT_LOOKBACK_SEASONS: Final = 5  # owner 10-09 Q5: historical seasons shown, counted by season
SUMMER_TYPES: Final = frozenset({"main", "embedded", "ag", "quest", "scit", "tli", "teen"})
TEEN_PROGRAM_TYPES: Final = frozenset({"scit", "tli"})  # §5.11: "TLI + SCIT stays a program line"
# Not camper programs development reports (queue "Known limits": B*Mitzvah is; Family School and "other" aren't).
NOT_REPORTED_FAMILIES: Final = frozenset({"family_school", "other"})
FAMILY_TYPES: Final = frozenset({"family", "family_adult", "adult"})  # family_adult: Adult Reg (kindred#3213)
FIRST_TIME_SUMMER: Final = "No Summer Camp or Quest session at camp in any earlier season from 2017 (the default)"
FIRST_TIME_FAMILY: Final = (
    "The household's first weekend program: no earlier Family or Adult weekend session at camp since 2017 (the default)"
)
AWARDS_DEFINITION: Final = (
    "An award is a distinct attendee and session combination that gets any aid, the camp's or an outside funder's "
    "(a household per session or program in a families group). The camp's aid plus a grant on the same session is "
    "one award; two sessions are two; a cancelled registration is none"
)
AVERAGE_AWARD_DEFINITION: Final = (
    "Total Awards Granted (the camp's aid plus outside grants) ÷ Grants/Awards, each a distinct attendee and "
    f"session with any aid. {LAST_REBUILT_SEASON} and earlier: this camp's aid alone ÷ its awards"
)
# D158: development sees every cancel reason. "aid not enough" keeps its own line (declined_insufficient).
_CANCEL_ROWS: Final[tuple[tuple[str, str], ...]] = (
    *((f"cancelled_{r}", f"Cancelled: {CANCEL_REASON_LABELS[r]}") for r in CANCEL_REASONS if r != AID_NOT_ENOUGH),
    (f"cancelled_{NOT_RECORDED_REASON}", "Cancelled: reason not recorded"),
)
# A past read carries no CampMinder cancellations (3c-1), so a dated column can't count who declined or cancelled, for
# any reason: those lines are null there and named, never a false zero.
DATED_NOT_REBUILT: Final = ("declined_insufficient", *(key for key, _ in _CANCEL_ROWS))
# Owner ruling L (10-08): Development's any-aid count (Statistics' camp-only count stays "Awards").
GRANTS_AWARDS_LABEL: Final = "Grants/Awards"
# The development-v2 mock's Budget row (owner 10-08): this camp's own aid budget, never the all-money total.
BUDGET_LABEL: Final = "Budget (this camp's, the first board-passed)"
BUDGET_DEFINITION: Final = (
    "This camp's own aid budget as first passed by the board, one total, never the all-money total. A season the "
    "dashboard reads uses the season's first approved budget, which doesn't move with later revisions; a "
    "past or as-reported season uses the budget finance typed. A column as of a day before that first approval shows none"
)
GROUPS_FROM: Final = "groups_from"  # #53: the report year follows an earlier season's groups (the notice's key)
NOT_BUILT: Final[Mapping[str, str]] = {
    "need_met_history": "% of need met before 2026 shows only where it was reported: no per-round asks exist to compute it",
}


def _ages_need_sheet(seasons: Sequence[int]) -> str:
    """Why an as-reported season's age lines are blank: its Campership sheet isn't loaded (owner 2026-10-16)."""
    which = "that season's Campership sheet is" if len(seasons) == 1 else "those seasons' Campership sheets are"
    return f"Teens, youth and the other age lines for {', '.join(map(str, seasons))} are blank until {which} loaded"


Unit = Literal["dollars", "count", "percent"]
Section = Literal["money", "counts", "appeals"]


class DevelopmentRules(PricingRules, Protocol):
    """The rules development reads: pricing's, plus the season's first approved budget (the Budget row, D96)."""

    async def first_approved(self, year: int, sections: Collection[SectionName]) -> RulesVersion | None: ...


class DevelopmentStore(Protocol):
    """What development reads (DevelopmentRepository has it; tests use a fake)."""

    async def attendances(self, year: int) -> list[AttendanceRecord]: ...
    async def earlier_attendance(
        self, year: int, person_cm_ids: Collection[int], household_cm_ids: Collection[int]
    ) -> list[AttendanceRecord]: ...
    async def persons(self, year: int, person_cm_ids: Collection[int]) -> list[PersonRecord]: ...
    async def households(self, year: int, household_cm_ids: Collection[int]) -> dict[int, HouseholdAddress]: ...
    async def family_keys(self, year: int) -> dict[int, str]: ...
    async def sources(self) -> list[SourceRecord]: ...
    async def grantors(self) -> list[GrantorRecord]: ...
    async def reported_recipients(self, year: int) -> list[StoredRecipient]: ...
    async def outside_credits(self, year: int, payers: PayerIndex) -> list[OutsideCreditRecord]: ...
    async def source_lines(self, year: int, payers: PayerIndex) -> dict[str, tuple[int, Decimal]]: ...
    async def payer_index(self) -> PayerIndex: ...
    async def source_changes(self) -> dict[str, SourceChangeOut]: ...
    async def commit(
        self, writes: Sequence[AidWrite], *, actor: str, reason: str | None = None
    ) -> AidOperationResult: ...


class Borrowed(NamedTuple):
    """The season whose groups another season follows, and its sessions: those rules name its sessions, which the
    following season's link to (OD-15). A season with no approved rules of its own follows one (#53, #3284), and a
    past column follows the report's own groups."""

    year: int
    document: AidRules
    sessions: tuple[SessionRow, ...]


def _rules_key(follows: Borrowed | None) -> str:
    """The groups a kept past season was built under: the rules and the sessions they name, by content."""
    if follows is None:
        return "no rules"
    text = f"{follows.year}|{follows.document.model_dump_json()}|{sorted(follows.sessions, key=lambda s: s.cm_id)!r}"
    return hashlib.sha256(text.encode()).hexdigest()


def _own_groups(season: Season) -> Borrowed | None:
    """The groups a past column follows when the report year has approved rules of its own; None: `_groups_from`'s."""
    if season.rules is None:
        return None
    return Borrowed(season.year, season.rules.document, tuple(season.sessions.values()))


def _grouped(own: AidRules | None, sessions: Iterable[SessionRow], borrowed: Borrowed | None) -> Grouping:
    """A season's groups: by its own approved rules, else by the season it follows (#53), linked to it (OD-15)."""
    if own is not None or borrowed is None:
        return grouping(own, sessions)
    return grouping(borrowed.document, sessions, counterparts=borrowed.sessions)


def _groups_note(year: int, borrowed: Borrowed | None, found: Grouping) -> list[NotBuiltOut]:
    """The line under a table whose groups are another season's (#53); none when they are `year`'s own, or none."""
    if borrowed is None or not found.groups:
        return []
    # A past season will never get rules of its own, so it never says "until ... approved".
    reason = (
        f"Groups follow {borrowed.year}'s rules ({year} has no rules of its own)"
        if borrowed.year > year
        else f"Groups follow {borrowed.year}'s rules until {year}'s are approved"
    )
    return [NotBuiltOut(figure=GROUPS_FROM, reason=reason)]


type FunderLine = tuple[str, str]  # a money-by-source line: its source key (`_funder_key`) and its group
type WhoPaid = Literal["the camp", "another funder"]


class ColumnLines(NamedTuple):
    """One column's dollars by funder line. A side with no such lines to read (None) is blank, never $0: a rebuilt past
    season's camp awards are one stored figure, so no camp match fund's part of it is known."""

    outside: Mapping[FunderLine, Decimal]
    camp: Mapping[FunderLine, Decimal] | None

    def of(self, who_paid: WhoPaid) -> Mapping[FunderLine, Decimal] | None:
        return self.outside if who_paid == "another funder" else self.camp


class OutsideMoney(NamedTuple):
    outside: Decimal
    incentive: Decimal  # of `outside`: the funds labelled incentive that season


@dataclass(frozen=True)
class PastSeason:
    """What the dashboard computes for one rebuilt past column. `outside`: its outside grants by group, NOT_REPORTED for
    the money in no group; None when no rules give the report any groups. `funders`: the same money by funder and group,
    so it adds up to `outside`; None with it. `ages`: its summer age lines; None until its Campership sheet is loaded."""

    outside: Mapping[str, OutsideMoney] | None
    funders: Mapping[FunderLine, Decimal] | None
    ages: Mapping[str, int] | None
    # Internal, for Year over year's shares (kindred#3668): NEVER copied into a response (D66).
    campers: frozenset[int] | None = None  # the campers `ages` counts, and every camper a summer grant names
    families: frozenset[int] = frozenset()  # the households with a summer grant that names no camper


class SheetSummer(NamedTuple):
    """The summer recipients on a past season's Campership sheet: how many by age, and who."""

    ages: dict[str, int]
    campers: frozenset[int]


@dataclass(frozen=True)
class Grouping:
    """How a season's money and registrations find their development group (D100's reporting groups)."""

    groups: tuple[DevGroup, ...]
    by_session: Mapping[int, str]  # session -> pool, for every session a rules program claims
    by_family: Mapping[str, str]  # program family -> pool (the first program claiming that family's sessions)


def _links(session: SessionRow) -> tuple[tuple[object, ...] | None, ...]:
    """How a session finds its counterparts in the rules season, closest first: the same CampMinder session group and
    type, the same type, the same program family (OD-15)."""
    group = (session.group_cm_id, session.session_type) if session.group_cm_id > 0 else None
    return group, (session.session_type,), (PROGRAM_FAMILY_BY_SESSION_TYPE.get(session.session_type, "other"),)


def _counterpart_program(document: AidRules, counterparts: Iterable[SessionRow]) -> Callable[[SessionRow], str | None]:
    """RULED (owner 2026-12-08, OD-15 "C": "the sessions, generally, don't change 'type', and should be able to be
    easily linked by session group parents"). Approved rules list their programs by their own season's session ids, so
    a season following another season's rules (#53, #3284) finds most of its sessions under ids those rules never
    name. Such a session takes the program its counterparts in the rules season resolve to: at the closest link
    (`_links`) where any counterpart has a program, and only when they all agree on the pool and on being open to aid
    (so a session like one closed to aid stays out); disagreeing counterparts link nothing."""
    by_id = {session.cm_id: session for session in counterparts}
    claimed: dict[tuple[int, tuple[object, ...]], set[str]] = defaultdict(set)
    for session in by_id.values():
        key = resolve_program(document, session.cm_id, session.session_type, ag_parent=ag_parent_of(session, by_id))
        if key is None:
            continue
        for level, link in enumerate(_links(session)):
            if link is not None:
                claimed[(level, link)].add(key)

    def program(session: SessionRow) -> str | None:
        for level, link in enumerate(_links(session)):
            keys = claimed.get((level, link)) if link is not None else None
            if keys:
                answers = {(document.programs[k].open_to_aid, document.programs[k].budget_pool) for k in keys}
                return min(keys) if len(answers) == 1 else None
        return None

    return program


def grouping(
    document: AidRules | None, sessions: Iterable[SessionRow], *, counterparts: Iterable[SessionRow] = ()
) -> Grouping:
    """Owner rule (2026-10-02, item 28): development counts only attendees of AID-ELIGIBLE sessions, those a program
    open to aid claims in the season's rules. A session no program claims, or one a program closed to aid claims, is
    in no group (and so in `by_session` not at all); an attendee of only those sessions counts nowhere.
    `counterparts`: the rules season's sessions, when the season follows another season's rules (OD-15,
    `_counterpart_program`); a season with rules of its own passes none and resolves by its rules alone."""
    if document is None:
        return Grouping((), {}, {})
    by_session: dict[int, str] = {}
    types_by_pool: dict[str, set[str]] = defaultdict(set)
    by_family: dict[str, str] = {}
    by_id = {session.cm_id: session for session in sessions}
    linked = _counterpart_program(document, counterparts)
    for cm_id, session in by_id.items():
        session_type = session.session_type
        family = PROGRAM_FAMILY_BY_SESSION_TYPE.get(session_type, "other")
        # An AG / Adult Reg session takes its parent's program (resolve_program's PARENT_PROGRAM_TYPES), through the
        # link too: a renamed parent's counterparts decide before the session's own, which may sit under parents in
        # different programs.
        parent = by_id.get(session.parent_cm_id) if session_type in PARENT_PROGRAM_TYPES else None
        key = (
            resolve_program(document, cm_id, session_type, ag_parent=ag_parent_of(session, by_id))
            or (linked(parent) if parent is not None else None)
            or linked(session)
        )
        program = document.programs[key] if key is not None else None
        if program is None or not program.open_to_aid:
            continue
        if family in NOT_REPORTED_FAMILIES:
            by_session[cm_id] = NOT_REPORTED  # an aid-eligible session of a program not reported (queue "Known limits")
            continue
        pool = program.budget_pool
        if pool is None:
            continue
        by_session[cm_id] = pool
        types_by_pool[pool].add(session_type)
        by_family.setdefault(family, pool)
    groups: list[DevGroup] = []
    for key, budget_pool in document.budget.pools.items():
        types = types_by_pool.get(key, set())
        kind: GroupKind = (
            "families" if types and types <= FAMILY_TYPES else "summer" if types & SUMMER_TYPES else "campers"
        )
        groups.append(DevGroup(key, budget_pool.label, kind))
    return Grouping(tuple(groups), by_session, by_family)


def pool_families(year: int, pool: str | None, found: Grouping) -> frozenset[str]:
    """The program families a reporting group (one of `year`'s budget pools) pays for: every family whose sessions
    that season's rules put in the pool (`found.by_family`). None is no group: no families. A pool the season doesn't
    have, or one no program of the season funds, is refused (ReportsRefusedError)."""
    if pool is None:
        return frozenset()
    if pool not in {g.key for g in found.groups}:
        raise ReportsRefusedError(f"{pool!r} is not one of {year}'s budget pools")
    families = frozenset(f for f, key in found.by_family.items() if key == pool)
    if not families:
        raise ReportsRefusedError(f"No program of {year} funds {pool!r}: nothing to point the fund at")
    return families


SEVERAL_GROUPS: Final = "several groups"


def group_of(families: Iterable[str], found: Grouping) -> tuple[str | None, str]:
    """The reporting group program families read as in a season, and its label: the one pool they all reach; None
    with "several groups" when they reach more than one, None with "" when none."""
    pools = {found.by_family[f] for f in families if f in found.by_family}
    if len(pools) != 1:
        return None, SEVERAL_GROUPS if pools else ""
    (pool,) = pools
    return pool, {g.key: g.label for g in found.groups}.get(pool, pool)


def _iso_day(text: str) -> date | None:
    try:
        return date.fromisoformat(text[:10]) if text else None
    except ValueError:
        return None


def _live_on(row: RegisterRow, as_of: date | None) -> bool:
    """A ledger line live now, or (a dated column) posted by `as_of` and not reversed by then."""
    if as_of is None:
        return not row.is_reversed
    posted = _iso_day(row.recorded_on)  # already the camp day (build_register)
    reversed_on = _iso_day(camp_day(row.reversal_date))  # true UTC: an evening reversal is the camp's day before
    if posted is None or posted > as_of:
        return False
    return not row.is_reversed or (reversed_on is not None and reversed_on > as_of)


def grant_money(
    rows: Iterable[RegisterRow],
    grouping_: Grouping,
    *,
    as_of: date | None = None,
    fund_families: Callable[[str], Iterable[str]] | None = None,
) -> tuple[GrantMoney, ...]:
    """Every live ledger line an outside fund pays (the register's, by who pays it; D87: every outside grant is money
    given; it counts as an award by item 32's distinct combos), placed or not: a
    commitment not yet posted is not money given out, and a reversed line isn't either. A dated column reads the
    lines as they stood at the end of `as_of`; which camper a line sits on is today's placement.

    A line's group is its placement's: its session's pool, else its program family's. RULED (owner 2026-12-08):
    "using the funders program vs the applied line item program SHOULD match in lieu of it being put on a specific
    child/parent/family with a specific target program which lives in one of the groups anyway, this would just slot
    in the ones that are currently inappropriately hidden." So when the line names no program (no session, no
    family), it takes the one group its funder pays for that season (`fund_families`: a line's source key -> its
    fund's program families); a line placed on a program in no pool keeps no group. No camper is made up for it. No
    group is left for a funder with none (D100's "needs a group") or one paying for several."""
    out: list[GrantMoney] = []
    for row in rows:
        if row.kind != "ledger" or not _live_on(row, as_of):
            continue
        from_fund = False
        if row.session_cm_id > 0 and row.session_cm_id in grouping_.by_session:
            group: str | None = grouping_.by_session[row.session_cm_id]
        else:
            group = grouping_.by_family.get(row.program_family)
            # Only a line that names no program takes its funder's group: one placed on a program in no pool keeps
            # its placement's (none), as it would on a session in no pool.
            if group is None and fund_families is not None and row.session_cm_id <= 0 and not row.program_family:
                group, _ = group_of(fund_families(row.source_key), grouping_)  # None: no group, or several
                from_fund = group is not None
        out.append(
            GrantMoney(
                row.source_key,
                row.household_cm_id,
                row.person_cm_id,
                group,
                row.amount,
                row.session_cm_id,
                from_fund=from_fund,
                fund_key=row.grantor_key,
                # Owner 12-17 ("A"), matching the headline's dated column: an outside grant is dated by its
                # CampMinder post day, or its commitment day until it posts, so its award can move from its
                # committed week to its posted week.
                on=_iso_day(row.recorded_on) or date.min,
            )
        )
    return tuple(out)


def _outside_grants(
    rows: Sequence[RegisterRow], grouping_: Grouping, payers: PayerIndex, year: int, *, as_of: date | None = None
) -> tuple[tuple[GrantMoney, ...], frozenset[str]]:
    """`year`'s outside grants (`grant_money`) and which descriptions are incentive that season (D88's incentive fact:
    the label of the fund paying the line, its terms for the season). One rule for a priced column and a past one."""
    grants = grant_money(
        rows, grouping_, as_of=as_of, fund_families=lambda key: payers.meaning(key, year).program_families
    )
    return grants, frozenset(key for key in {row.source_key for row in rows} if payers.meaning(key, year).incentive)


def attended_on(record: AttendanceRecord, as_of: date | None) -> bool:
    """Enrolled now (status 2); for a dated column, registered by `as_of` and enrolled then: still enrolled, or
    cancelled only after it (a cancelled row's day is CampMinder's PostDate)."""
    if as_of is None:
        return record.status_id == 2
    if record.registered_on is not None and record.registered_on > as_of:
        return False
    if record.status_id == 2:
        return True
    return record.changed_on is not None and record.changed_on > as_of


def held_in_campminder(season: Season, as_of: date | None) -> frozenset[str]:
    """The live requests CampMinder holds camp aid on, now or by the end of `as_of`, marked Posted or not."""
    if as_of is None:
        ledger, at = season.ledger, None
    else:
        ledger, at = season.past_ledger or SeasonLedger(), as_of_instant(as_of)
    return frozenset(rid for rid, lines in ledger.by_request.items() if live_net(lines, at) > 0)


def _nothing_stands(_: AttendanceRecord) -> bool:
    return False


def aid_that_stands(
    records: Sequence[AttendanceRecord],
    grouping_: Grouping,
    sessions: Iterable[SessionRow],
    requests: Iterable[ReportRequest],
    grants: Iterable[GrantMoney],
    *,
    as_of: date | None = None,
    held: Collection[str] = frozenset(),
) -> Callable[[AttendanceRecord], bool]:
    """Whether a cancelled session's registration still counts as attended: only while aid given there was not taken
    back. RULED (owner, 373): "aid should be refunded, presumably ... but if it didn't we should reflect it". A line
    naming no session counts there when its camper (or household) was at nothing else, in the group its program names
    when it names one: a grant for another program is no money for this session. `held`: the requests CampMinder holds
    aid on (`held_in_campminder`), which stands before anyone marks it Posted."""
    off = {s.cm_id for s in sessions if s.cancelled}
    if not off:
        return _nothing_stands
    ran = [r for r in records if not r.session_cancelled and attended_on(r, as_of)]
    campers_elsewhere, homes_elsewhere = {r.person_cm_id for r in ran}, {r.household_cm_id for r in ran}
    campers: set[tuple[int, str | None]] = set()  # who, and the group of the session their money is on (None: none)
    homes: set[tuple[int, str | None]] = set()  # a line on the household
    families: set[tuple[int, str | None]] = set()  # any line, for a family group: its money is the household's
    money: list[tuple[ReportRequest | GrantMoney, Decimal]] = [(r, r.awarded() + r.outside_funded()) for r in requests]
    money += [(g, g.amount) for g in grants]
    for line, amount in money:
        person, household, session = line.person_cm_id, line.household_cm_id, line.session_cm_id
        stays = amount > 0 or (isinstance(line, ReportRequest) and line.request_id in held)
        if not stays or (session > 0 and session not in off):
            continue
        if session <= 0 and (person in campers_elsewhere if person > 0 else household in homes_elsewhere):
            continue
        if session > 0:
            group = grouping_.by_session.get(session)
        else:
            group = line.group if isinstance(line, GrantMoney) else None
        if person > 0:
            campers.add((person, group))
        else:
            homes.add((household, group))
        families.add((household, group))

    def stands(record: AttendanceRecord) -> bool:
        groups = (grouping_.by_session.get(record.session_cm_id), None)
        home = families if record.session_type in FAMILY_TYPES else homes
        return any((record.person_cm_id, g) in campers or (record.household_cm_id, g) in home for g in groups)

    return stands


def attendance(
    records: Iterable[AttendanceRecord],
    grouping_: Grouping,
    *,
    as_of: date | None = None,
    stands: Callable[[AttendanceRecord], bool] = _nothing_stands,
) -> tuple[Attendance, ...]:
    """The season's registrations of every grouped (aid-eligible) session (NOT_REPORTED ones included: they
    attended) that count as attended, now or as of a dated column. A cancelled session's is no time at camp, unless aid
    given there `stands` (`aid_that_stands`)."""
    return tuple(
        Attendance(
            r.person_cm_id,
            r.household_cm_id,
            grouping_.by_session[r.session_cm_id],
            r.start,
            teen_program=r.session_type in TEEN_PROGRAM_TYPES,
        )
        for r in records
        if r.session_cm_id in grouping_.by_session and attended_on(r, as_of) and (not r.session_cancelled or stands(r))
    )


def reported_requests(requests: Iterable[ReportRequest], grouping_: Grouping) -> tuple[ReportRequest, ...]:
    """A request on a session that isn't a reported program (Family School, "other"), or in no pool, is development's
    money in no group. So is one on a session no group claims (closed to aid, or claimed by no program: item 28):
    its program can still name a pool, notably under borrowed groups (#53), where nothing is priced. An unmatched
    request (no session) keeps its pool, as before. A request whose program the rules can't name, on a session the
    grouping linked to its rules season's counterparts (OD-15), takes that session's group: under rules of the season's
    own, a grouped session always names a program with a pool, so this happens only under borrowed groups."""
    groups = {g.key for g in grouping_.groups}

    def placed(r: ReportRequest) -> ReportRequest:
        session_group = grouping_.by_session.get(r.session_cm_id) if r.session_cm_id > 0 else None
        if r.pool is None and session_group in groups:
            return replace(r, pool=session_group)
        if r.pool not in groups:
            return replace(r, pool=NOT_REPORTED)
        if r.session_cm_id <= 0 or session_group in groups:
            return r
        return replace(r, pool=NOT_REPORTED)

    return tuple(placed(r) for r in requests)


@dataclass(frozen=True)
class _RowSpec:
    key: str
    section: Section
    label: str
    unit: Unit
    per_group: bool
    kinds: frozenset[GroupKind] | None  # the group kinds the line exists for; None: every kind
    typed: str | None  # the development metric typed history holds for it
    definition: str = ""


# The development-v2 mock's lines, in its order and words (final audit O1/O2). Each long definition is the row's
# numbered note on screen, never part of its label; the owner-ruled labels (Budget's, "Grants/Awards") stay exact.
_ROWS: Final[tuple[_RowSpec, ...]] = (
    _RowSpec("budget", "money", BUDGET_LABEL, "dollars", False, None, "budget", BUDGET_DEFINITION),
    _RowSpec("total_requests", "money", "Total requests (demand) = Σ need", "dollars", True, None, "total_requests"),
    _RowSpec("total_awards", "money", "Total Awards Granted (all money)", "dollars", True, None, "total_awards"),
    _RowSpec("camp_awards", "money", "this camp's awards (awarded = Posted)", "dollars", True, None, None),
    _RowSpec("outside_awards", "money", "outside grants, every funder", "dollars", True, None, None),
    _RowSpec("incentive_awards", "money", "of which incentive, any source", "dollars", True, None, None),
    # Money no group holds: a funder with no group (D100's "needs a group") or several, a funder-grouped line whose
    # household attended only another group, a session in no pool (Family School, "other"). In the totals, its own line.
    _RowSpec(
        "not_in_group_amount",
        "money",
        "Money in no group (a funder with no group or several, a family outside its funder's group, a session in no "
        "pool)",
        "dollars",
        False,
        None,
        None,
    ),
    _RowSpec("not_in_group_awards", "money", "Grants/Awards in no group", "count", False, None, None),
    _RowSpec("awards", "money", GRANTS_AWARDS_LABEL, "count", True, None, "awards", AWARDS_DEFINITION),
    _RowSpec(
        "average_award",
        "money",
        "Average award",
        "dollars",
        True,
        None,
        None,
        AVERAGE_AWARD_DEFINITION,
    ),
    _RowSpec("need_met", "money", "% of need met", "percent", True, frozenset({"summer"}), "need_met"),
    _RowSpec(
        "recipients", "counts", "Recipients (attended and got money, any source)", "count", True, None, "recipients"
    ),
    _RowSpec("families", "counts", "Families (CampMinder households)", "count", True, None, "families"),
    _RowSpec("shared_households", "counts", "including households that share a camper", "count", False, None, None),
    _RowSpec("shared_campers", "counts", "campers those households share", "count", False, None, None),
    _RowSpec("teens", "counts", "Teens, 13–17 on their first session day", "count", True, frozenset({"summer"}), None),
    _RowSpec("youth", "counts", "Youth, 0–12", "count", True, frozenset({"summer"}), None),
    _RowSpec("adults", "counts", "18 and over", "count", True, frozenset({"summer"}), None),
    _RowSpec("age_unknown", "counts", "Age unknown", "count", True, frozenset({"summer"}), None),
    _RowSpec(
        "teen_programs",
        "counts",
        "Teen leadership (program line)",
        "count",
        True,
        frozenset({"summer"}),
        "teen_programs",
    ),
    # The gender lines follow here (_rows), as the mock draws them: after the ages, before First-time.
    _RowSpec("first_time", "counts", "First-time", "count", True, frozenset({"summer", "families"}), "first_time"),
    _RowSpec("returning", "counts", "Returning", "count", True, frozenset({"summer", "families"}), "returning"),
    _RowSpec(
        "household_level_lines", "counts", "Household-level grants not tied to a camper", "count", True, None, None
    ),
    _RowSpec(
        "household_level_amount",
        "counts",
        "Household-level grant dollars not tied to a camper",
        "dollars",
        True,
        None,
        None,
    ),
    _RowSpec(
        "appeals_submitted",
        "appeals",
        "Appeals (asks in Round 2 or later, campers who attended)",
        "count",
        True,
        None,
        "appeals_submitted",
    ),
    _RowSpec("appeals_in_full", "appeals", "approved in full", "count", True, None, None),
    _RowSpec("appeals_in_part", "appeals", "approved in part", "count", True, None, None),
    _RowSpec("appeals_approved", "appeals", "approved, in full or in part", "count", True, None, "appeals_approved"),
    _RowSpec(
        "declined_insufficient",
        "appeals",
        "Declined enrollment due to insufficient aid",
        "count",
        True,
        None,
        "declined_insufficient",
    ),
    *(_RowSpec(key, "appeals", label, "count", True, None, None) for key, label in _CANCEL_ROWS),
)
# The first-time line's words for each kind of group (the mock's "First-time campers" and "First weekend program").
FIRST_TIME_LABELS: Final[Mapping[GroupKind, str]] = {
    "summer": "First-time campers",
    "families": "First weekend program",
}


def _group_value(key: str, figures: GroupFigures) -> Decimal | int | None:
    if key.startswith("cancelled_"):
        return figures.cancelled_by_reason.get(key.removeprefix("cancelled_"), 0)
    simple: dict[str, Decimal | int | None] = {
        "total_awards": figures.total_awards,
        "camp_awards": figures.camp_awards,
        "outside_awards": figures.outside_awards,
        "incentive_awards": figures.incentive_awards,
        "awards": figures.awards,
        "average_award": figures.average_award,
        "total_requests": figures.total_requests,
        "need_met": figures.pct_need_met,
        "recipients": figures.recipients,
        "families": figures.families,
        "teens": figures.ages.get(TEEN, 0),
        "youth": figures.ages.get(YOUTH, 0),
        "adults": figures.ages.get(ADULT, 0),
        "age_unknown": figures.ages.get(AGE_UNKNOWN, 0),
        "first_time": figures.first_time,
        "returning": figures.returning,
        "teen_programs": figures.teen_programs,
        "household_level_lines": figures.household_level.lines,
        "household_level_amount": figures.household_level.amount,
        "appeals_submitted": figures.appeals.submitted,
        "appeals_in_full": figures.appeals.approved_in_full,
        "appeals_in_part": figures.appeals.approved_in_part,
        "appeals_approved": figures.appeals.approved_in_full + figures.appeals.approved_in_part,
        "declined_insufficient": figures.appeals.declined_insufficient_aid,
    }
    return simple.get(key)


def _total_value(key: str, column: DevelopmentColumn) -> Decimal | int | None:
    if key == "families":
        return column.families
    if key == "shared_households":
        return column.shared_households
    if key == "shared_campers":
        return column.shared_campers
    if key == "average_award":
        return average(column.total_awards, column.awards)
    if key in {"need_met", "teens", "youth", "adults", "age_unknown", "teen_programs"}:
        return None  # a summer-group line: its group row is the figure
    outside_groups: dict[str, Decimal | int] = {
        "total_awards": column.not_in_group.total,
        "camp_awards": column.not_in_group.camp,
        "outside_awards": column.not_in_group.outside,
        "incentive_awards": column.not_in_group.incentive,  # "of which" reconciles with the incentive money by source
        "awards": column.not_in_group.awards,
        "declined_insufficient": column.not_in_group.cancelled_by_reason.get(AID_NOT_ENOUGH, 0),
        **{f"cancelled_{r}": n for r, n in column.not_in_group.cancelled_by_reason.items()},
        "not_in_group_amount": column.not_in_group.total,
        "not_in_group_awards": column.not_in_group.awards,
    }
    if key.startswith("not_in_group"):
        return outside_groups[key]
    values = [_group_value(key, g) for g in column.groups]
    known = [v for v in values if v is not None]
    total = sum(known, Decimal(0)) if known else None
    extra = outside_groups.get(key)  # the totals hold the money no group holds (all money, D87)
    return total + extra if total is not None and extra is not None else total


_AGE_LINES: Final[Mapping[str, str]] = {"teens": TEEN, "youth": YOUTH, "adults": ADULT, "age_unknown": AGE_UNKNOWN}


def _rebuilt_age(
    ages: Mapping[str, int] | None, key: str, scope: DevGroup | None, groups: Sequence[DevGroup]
) -> int | None:
    """D158: an r column's age line is the dashboard's count by age of that season's Campership sheet (owner
    2026-10-16), on the one summer group's row; None until the sheet is loaded, or when there isn't exactly one
    summer group to put it on."""
    summer = [g for g in groups if g.kind == "summer"]
    if ages is None or scope is None or len(summer) != 1 or scope.key != summer[0].key:
        return None
    return ages.get(_AGE_LINES[key], 0)


def _number(value: Decimal | int | None, unit: Unit) -> float | None:
    if value is None:
        return None
    if unit == "dollars":
        return money(Decimal(value))
    return float(value)


class FinancialAidDevelopmentService:
    def __init__(
        self,
        store: DecisionsStore,
        rules: DevelopmentRules,
        register: RegisterSource,
        development: DevelopmentStore,
        history: ReportsStore,
        *,
        clock: Callable[[], datetime] | None = None,
        season_cache: AidSeasonCache | None = None,
        past_cache: AidSeasonCache | None = None,
    ) -> None:
        self._store = store
        self._rules = rules
        self._register = register
        self._development = development
        self._history = history
        self._past_cache = past_cache
        self._clock: Callable[[], datetime] = clock or (lambda: datetime.now(UTC))
        self._decisions = FinancialAidDecisionsService(
            store, rules, register, clock=self._clock, season_cache=season_cache
        )

    def _today(self) -> date:
        return self._clock().astimezone(CAMP_TZ).date()

    async def season_grouping(self, year: int) -> Grouping:
        """The season's groups without pricing it: the newest approved programs and budget, and its sessions; with
        none approved, the nearest approved season's (`_groups_from`), as the reports. The Funders tab turns a fund's
        reporting group into its program families through it (`pool_families`), and back (`group_of`)."""
        found, _ = await self._season_groups(year)
        return found

    async def _season_groups(self, year: int) -> tuple[Grouping, Borrowed | None]:
        """`season_grouping`, and the season whose groups it follows when the year has no approved rules (owner
        ruling 2026-12-23: Funders showed every outside fund as needing a group it offered no choice of)."""
        approved = await self._rules.latest_approved(year, ["programs", "budget"])
        borrowed = await self._groups_from(year) if approved is None else None
        sessions = await self._store.fetch_sessions(year)
        return _grouped(approved.document if approved is not None else None, sessions, borrowed), borrowed

    # --- ZIP codes (§9.4's second screen, D90; Part C) ---------------------------------------------------------

    async def zip_codes(self, year: int, group: str | None = None) -> ZipResponse:
        """Every enrolled camper of `group` (the summer group when omitted; `all` counts each person and household
        once) by ZIP, and (once the season's decisions exist) development's recipients there with all their money. Small groups as they are; never a family's row (D90). Both tables
        are built on `grouping`, so only attendees of aid-eligible sessions are counted (owner rule, item 28). A season
        with no approved rules follows the nearest approved season's groups and says so, as Development does (owner
        ruling 2026-12-23)."""
        today = self._today()
        season = await self._decisions.season(year)
        borrowed = await self._groups_from(year) if season.rules is None else None
        priced = year >= FIRST_TICKED_SEASON or any(
            view.status == "posted" for p in season.priced.values() for view in p.rounds
        )
        if priced:
            native = await self._native(season, await self._development.payer_index(), borrowed=borrowed)
            found, attended, column = native.grouping, native.attended, native.column
        else:
            document = season.rules.document if season.rules is not None else None
            found = _grouped(document, season.sessions.values(), borrowed)
            payers = await self._development.payer_index()
            records = await self._development.attendances(year)
            sessions = season.sessions.values()
            grants, _ = _outside_grants(season.register, found, payers, year)
            attended = attendance(records, found, stands=aid_that_stands(records, found, sessions, (), grants))
            column = None
        chosen, group_key, group_label = _zip_groups(found.groups, group, year)
        wanted = {g.key for g in chosen}
        enrolled = {(a.person_cm_id, a.household_cm_id) for a in attended if a.group in wanted}
        # Camper-keyed money (camper groups) and household money (a household-level line, or a family group's
        # recipients: money there is a household's, so it lands on the household, not on a camper). Across groups
        # each line sits in exactly one, so summing never counts one twice; a person or household is a set member.
        camper_money: dict[int, Decimal] = defaultdict(lambda: ZERO)
        household_money: dict[int, Decimal] = defaultdict(lambda: ZERO)
        kinds = {g.key: g.kind for g in found.groups}
        built = column is not None and bool(chosen)
        for figures in column.groups if column is not None else ():
            if figures.group not in wanted:
                continue
            for recipient, amount in figures.money_by_recipient.items():
                (household_money if kinds[figures.group] == "families" else camper_money)[recipient] += amount
            for household, amount in figures.household_level_by_household.items():
                household_money[household] += amount
        household_of = dict(enrolled)
        homes = await self._development.households(year, {h for _, h in enrolled} | set(household_money))
        aid = with_aid(camper_money, household_of, household_money, homes) if built else None
        no_aid = (
            []
            if aid is not None
            else [
                NotBuiltOut(
                    figure="with_aid",
                    reason=f"Campers who got aid by ZIP need {year}'s decisions; the published page stands in",
                )
            ]
        )
        return ZipResponse(
            year=year,
            figures_on=today,
            group=group_key,
            group_label=group_label,
            groups=[ZipGroupOut(key=g.key, label=g.label) for g in found.groups]
            + ([ZipGroupOut(key=ALL_GROUPS, label=ALL_GROUPS_LABEL)] if found.groups else []),
            every_camper=_zip_table(every_camper(sorted(enrolled), homes)),
            with_aid=_zip_table(aid) if aid is not None else None,
            not_built=[*no_aid, *_groups_note(year, borrowed, found)],
        )

    # --- Funding sources (D88, D100; Part C) -----------------------------------------------------------------

    async def funding_sources(self, year: int) -> FundingSourcesResponse:
        """Every source with its three facts and its reporting group under `year`'s pools, by who pays it in `year`
        (who-pays spec §5): the descriptions an outside fund pays (the per-description edit list) and the rows by fund
        (D159). Read-only rows follow: the undecided (N3: listed, so staff can decide them) and the camp's own. A
        description decided never aid is no funding source and is not listed. One read scope (aid_build_reads),
        so the names, the funds and the who-pays index share one read of each table."""
        with build_scoped_reads():
            found, borrowed = await self._season_groups(year)
            payers, every, grantor_rows, changed = await asyncio.gather(
                self._development.payer_index(),
                self._development.sources(),
                self._development.grantors(),
                self._development.source_changes(),
            )
            counted = await self._development.source_lines(year, payers)
        grantors = {g.key: g for g in grantor_rows}
        meanings = _meanings(payers, every, year)
        by_side: dict[Side, list[SourceRecord]] = defaultdict(list)
        for source in every:
            # Who pays it in the season (who-pays spec §5); one decided never aid is no funding source, listed nowhere
            # here (Money › Funders lists it under Not aid).
            by_side[meanings[source.description_key].side].append(source)
        outside, unclassified, own = by_side["outside"], by_side["undecided"], by_side["camp"]
        return FundingSourcesResponse(
            year=year,
            groups=[
                DevelopmentGroupOut(
                    key=g.key,
                    label=g.label,
                    kind=g.kind,
                    families=sorted(f for f, pool in found.by_family.items() if pool == g.key),
                )
                for g in found.groups
            ],
            sources=[
                _funding_source(
                    s,
                    found,
                    meanings[s.description_key],
                    counted=counted.get(s.description_key, (0, ZERO)),
                    last=changed.get(s.id),
                )
                for s in sorted(outside, key=lambda s: (s.source_name.lower(), s.id))
            ],
            rows=[
                *funder_rows(outside, grantors, found, "outside", meanings, counted=counted, changed=changed),
                *funder_rows(unclassified, grantors, found, "unclassified", meanings, counted=counted, changed=changed),
                *funder_rows(own, grantors, found, "camp", meanings, counted=counted, changed=changed),
            ],
            group_change_warning=GROUP_CHANGE_WARNING,
            not_built=_groups_note(year, borrowed, found),
        )

    async def _native(
        self,
        season: Season,
        payers: PayerIndex,
        *,
        as_of: date | None = None,
        now: Season | None = None,
        budget: Decimal | None = None,
        borrowed: Borrowed | None = None,
    ) -> _Native:
        """One P column: `season` priced now, or (a dated column) `season` as of the end of `as_of` (3c-1's past
        read) with the live season's (`now`) register cut to that day. `budget`: the Budget row's total. `borrowed`: the
        newest approved season's rules and sessions, whose groups a season with no approved rules of its own follows
        (#53), its own sessions linked to those (OD-15). `payers`: who pays each line, whose fund's label for the
        season is its incentive fact (who-pays spec §5)."""
        # Development's money is all money (the camp's awards plus every live outside grant line) on campers who
        # attended (D29, ruled as built: R2b).
        own = season.rules.document if season.rules is not None else None
        document = borrowed.document if own is None and borrowed is not None else own
        grouping_ = _grouped(own, season.sessions.values(), borrowed)
        records = await self._development.attendances(season.year)
        lines = (season if now is None else now).register
        corrections = await self._store.fetch_corrections(season.year, None)
        if as_of is not None:
            cutoff = as_of_cutoff(as_of)
            corrections = [
                c for c in corrections if (made := parse_pb_datetime(c.created)) is not None and made < cutoff
            ]
        requests = reported_requests(
            report_requests(season, received={}, corrections=corrections, document=document), grouping_
        )
        grants, incentive_sources = _outside_grants(lines, grouping_, payers, season.year, as_of=as_of)
        stands = aid_that_stands(
            records,
            grouping_,
            season.sessions.values(),
            requests,
            grants,
            as_of=as_of,
            held=held_in_campminder(season, as_of),
        )
        attended = attendance(records, grouping_, as_of=as_of, stands=stands)
        kinds = {g.key: g.kind for g in grouping_.groups}
        summer_people = {a.person_cm_id for a in attended if kinds.get(a.group) == "summer"}
        family_households = {a.household_cm_id for a in attended if kinds.get(a.group) == "families"}
        earlier = await self._development.earlier_attendance(season.year, summer_people, family_households)
        people = await self._development.persons(season.year, summer_people)
        inputs = DevelopmentInputs(
            groups=grouping_.groups,
            # The requests are placed by the same rules as the groups: under borrowed groups (#53) the season has
            # no rules, so an unpriced request would otherwise have no pool and fall outside every group.
            requests=requests,
            grants=grants,
            attendance=attended,
            persons={
                p.person_cm_id: Person(
                    p.person_cm_id, p.birthdate, gender_label(p.gender_identity_name, p.gender_identity_write_in)
                )
                for p in people
            },
            earlier_summer=frozenset(r.person_cm_id for r in earlier if r.session_type in SUMMER_TYPES),
            earlier_family_households={
                g.key: frozenset(r.household_cm_id for r in earlier if r.session_type in FAMILY_TYPES)
                for g in grouping_.groups
                if g.kind == "families"
            },
            family_of=await self._development.family_keys(season.year),
            incentive_sources=incentive_sources,
            round_funders=_round_funders(requests, payers, season.year),
            match_funds=_match_funds(requests, payers, season.year),
        )
        built = development_column(inputs)
        if now is not None:
            built = replace(
                built, awards_not_placed=_awards_not_placed(season, now, requests, inputs, grouping_.by_session)
            )
        if budget is not None:  # the Budget row: this camp's first approved budget total (D96)
            built = replace(built, budget=budget)
        return _Native(built, grouping_, attended)

    async def _sheet_summer(
        self, year: int, payers: PayerIndex, records: Sequence[AttendanceRecord] | None = None
    ) -> SheetSummer | None:
        """A stored season's summer recipients and their ages, from that season's Campership sheet; None until it is loaded.
        `records`: the season's registrations, when the caller has read them."""
        # RULED (owner 2026-10-16, CS-AGES25): "don't auto count all summer kids in a family if one kid in the family
        # (or the family got aid) automatically, it overcounts summer, and don't forget to include families who only
        # got external aid, else you undercount families. the real answer is 'we need the google sheet' for each year
        # back to 2022." So the age lines count exactly the sheet's summer recipients (the camp's award or an outside
        # grant) who were enrolled at summer that season. This replaces the ledger rebuild: owner item 50's every
        # summer camper of a household-level line's household, and D142's sole-camper tie, overcounted.
        listed = [s.recipient for s in await self._development.reported_recipients(year)]
        if not listed:
            return None  # item 51 still holds: a season with nothing to count is blank, named once, never zero
        # RULED (owner 2026-10-16, #55 = a): a family whose only aid was an outside credit, with no row on the sheet
        # (2025's tool keeps outside grants in per-application columns, not a Grants tab), is a recipient family; its
        # camper enters the age lines only when certain (bunking.financial_aid.reports.recipients._certain_camper),
        # never fanned out to siblings, and only from a summer, Quest or teen source or program: a Family Camp,
        # B*Mitzvah or weekend grant adds nobody, even posted to a summer camper. Past seasons' synced aid_requests
        # are never read here (FIRST_REQUEST_SEASON). A source is a summer one when the fund paying it pays for summer,
        # Quest or teen that season (its terms' program families, who-pays spec §5).
        outside = [
            OutsideCredit(
                household_cm_id=c.household_cm_id,
                person_cm_id=c.person_cm_id,
                attributed_person_cm_id=c.attributed_person_cm_id,
                attribution_level=c.attribution_level,
                summer_source=bool(SUMMER_AID_FAMILIES & payers.meaning(c.source_key, year).program_families)
                or c.program_family in SUMMER_AID_FAMILIES,
            )
            for c in await self._development.outside_credits(year, payers)
        ]
        if records is None:
            records = await self._development.attendances(year)
        # A cancelled session's sign-ups stay in: the sheet says the camper was given aid, and the column's awards are
        # the sheet's own stored figures, so its recipients are counted from the same list.
        stays = [r for r in records if r.status_id == 2 and r.session_type in SUMMER_TYPES]
        people = await self._development.persons(year, {r.person_cm_id for r in stays})
        at_summer = [(r.person_cm_id, r.household_cm_id, r.start) for r in stays]
        births = {p.person_cm_id: Person(p.person_cm_id, p.birthdate, "") for p in people}
        return SheetSummer(
            sheet_ages(listed, at_summer, births, outside), summer_recipients(listed, at_summer, outside)
        )

    async def _past_season(self, year: int, follows: Borrowed | None) -> PastSeason:
        """A rebuilt column's figures, kept once built (aid_past_seasons_cache). A build reads its own who-pays index:
        the page's was read before a clear this build could straddle, and the kept figures must hold nothing older."""

        async def build() -> PastSeason:
            with unstored_inputs():
                return await self._build_past_season(year, follows, await self._development.payer_index())

        if self._past_cache is None:
            with build_scoped_reads():
                return await build()
        # A closed season reads the same on any day, so its entries share one.
        return await self._past_cache.get_or_build_part(year, date.min, _rules_key(follows), build)

    async def warm_past_seasons(self, year: int) -> None:
        """Build what `year`'s report shows of the past, one season at a time, so nobody waits on it
        (aid_sync_inputs._warm_past_seasons): under the groups the report asks for, or the build answers nothing."""
        first = max(FIRST_DEVELOPMENT_SEASON, year - DEVELOPMENT_LOOKBACK_SEASONS)
        with build_scoped_reads():
            season = await self._decisions.season(year)
            follows = _own_groups(season) or await self._groups_from(year)
            stored = {s.figure.year for s in await self._history.reported() if s.figure.view == "development"}
            for shown in sorted(y for y in stored if first <= y <= min(year, LAST_REBUILT_SEASON)):
                await self._past_season(shown, follows)

    async def _build_past_season(self, year: int, follows: Borrowed | None, payers: PayerIndex) -> PastSeason:
        """A rebuilt column's outside grants and ages. RULED (owner 2026-10-29, HX-2 C, "broad"): each past season from
        its own sources. Its groups are the report's (`follows`), its own sessions linked to that season's (OD-15).
        No request is read: the camp's awards are the stored figures, and past synced aid_requests are never read here
        (FIRST_REQUEST_SEASON)."""
        records, register, sessions = await asyncio.gather(
            self._development.attendances(year), self._register(year), self._store.fetch_sessions(year)
        )
        sheet = await self._sheet_summer(year, payers, records)
        ages, campers = sheet if sheet is not None else (None, None)
        if follows is None:
            return PastSeason(None, None, ages, campers)
        found = grouping(follows.document, sessions, counterparts=follows.sessions if follows.year != year else ())
        grants, incentive_sources = _outside_grants(register, found, payers, year)
        column = development_column(
            DevelopmentInputs(
                groups=found.groups,
                requests=(),
                grants=grants,
                attendance=attendance(records, found, stands=aid_that_stands(records, found, sessions, (), grants)),
                persons={},
                earlier_summer=frozenset(),
                earlier_family_households={},
                incentive_sources=incentive_sources,
            )
        )
        outside = {g.group: OutsideMoney(g.outside_awards, g.incentive_awards) for g in column.groups}
        outside[NOT_REPORTED] = OutsideMoney(column.not_in_group.outside, column.not_in_group.incentive)
        # With no request read, every line of `by_source` is an outside grant: what `outside` is summed from.
        listed = {g.key for g in await self._development.grantors()}
        funders: dict[FunderLine, Decimal] = defaultdict(lambda: ZERO)
        for line in column.by_source:
            funders[(_funder_key(line.source_key, payers.meaning(line.source_key, year), listed), line.group)] += (
                line.amount
            )
        if campers is not None:
            # A grant's camper got aid even where the family's sheet row is for a sibling: her money is in the total.
            # The age lines stay the sheet's own (CS-AGES25).
            campers |= _campers_named(column, found)
        return PastSeason(outside, dict(funders), ages, campers, _families_named(column, found))

    async def _groups_from(self, year: int) -> Borrowed | None:
        """RULED (owner 2026-10-16, #53, "go with a"): a report year whose rules aren't approved yet has no groups,
        so its report would lose the program breakdown. It follows the newest approved season's groups instead,
        until its own are approved. Extends #53 to past seasons: a season before any approved rules (2025) has no
        earlier season to follow, so it takes the nearest approved season AFTER it. The backward lookback keeps
        priority. None: no season has approved rules."""
        for earlier in range(year - 1, FIRST_REQUEST_SEASON - 1, -1):
            found = await self._rules.latest_approved(earlier, ["programs", "budget"])
            if found is not None:
                return Borrowed(earlier, found.document, tuple(await self._store.fetch_sessions(earlier)))
        # Only a season before requests existed looks forward; 2026+ is exactly as before.
        for later in range(year + 1, max(self._today().year, year) + 2) if year < FIRST_REQUEST_SEASON else ():
            found = await self._rules.latest_approved(later, ["programs", "budget"])
            if found is not None:
                return Borrowed(later, found.document, tuple(await self._store.fetch_sessions(later)))
        return None

    async def awards_by_day(self, year: int, days: Collection[date]) -> dict[date, int]:
        """The headline's Grants/Awards total as it counted at the end of each of `days`: today's own column (the same
        attendance, standing, duplicate, $0 and group filters), each award dated by when it first stood. Today's This
        week › Awards reads these, so the card and the headline share one filter and cannot disagree (#3156)."""
        with build_scoped_reads():
            payers = await self._development.payer_index()
            season = await self._decisions.season(year)
            follows = await self._groups_from(year) if season.rules is None else None
            column = (await self._native(season, payers, borrowed=follows)).column
        return {day: column.awards_by(day) for day in days}

    async def summer_aid(self, year: int, seasons: Iterable[int]) -> dict[int, SummerAid | None]:
        """This report's own total for its summer groups in each of `seasons`, and who got some, for Year over year's
        prices table (kindred#3668), so the two tabs can't disagree. A season the dashboard priced is its live column;
        an earlier one is the camp's stored total plus that season's grants, as `_past_money` adds them. None: the
        season isn't priced or stored, or no approved rules say what its summer group is."""
        out: dict[int, SummerAid | None] = {}
        with build_scoped_reads():
            payers = await self._development.payer_index()
            current = await self._decisions.season(year)
            follows = _own_groups(current) or await self._groups_from(year)
            stored = [s.figure for s in await self._history.reported() if s.figure.view == "development"]
            for shown in sorted(set(seasons)):
                if shown <= LAST_REBUILT_SEASON:
                    out[shown] = await self._past_summer(shown, follows, stored)
                    continue
                season = current if shown == year else await self._decisions.season(shown)
                if not _priced(season):
                    out[shown] = None
                    continue
                borrowed = await self._groups_from(shown) if season.rules is None else None
                out[shown] = _native_summer(await self._native(season, payers, borrowed=borrowed))
        return out

    async def _past_summer(
        self, year: int, follows: Borrowed | None, stored: Sequence[ReportedFigure]
    ) -> SummerAid | None:
        typed = [f for f in stored if f.year == year]
        if follows is None or not typed:
            return None
        latest = max(f.as_of for f in typed)
        figures = [f for f in typed if f.as_of == latest]
        past = await self._past_season(year, follows)
        groups = [g for g in grouping(follows.document, follows.sessions).groups if g.kind == "summer"]
        totals = [_past_money("total_awards", figures, past, g, groups) for g in groups]
        known = [t for t in totals if t is not None]
        if not known or len(known) < len(totals):
            return None
        return SummerAid(sum(known, ZERO), past.campers, past.families)

    async def development(self, year: int, *, column: DatedColumn | None = None) -> DevelopmentResponse:
        """The report, with `column` (one season as of a past day) on demand beside the others: owner 10-08, "Show
        As Of a Date…", not saved and gone when staff leave. Saved columns are not read (the backend stays, unused)."""
        today = self._today()
        if column is not None:
            if column.season > year:
                raise ReportsRefusedError(f"{column.season} is not a season of the {year} report")
            _check_dated(column.season, column.as_of, today)
            if column.season < year - 1:
                raise ReportsRefusedError(
                    f"{column.season} is not shown on the {year} report (this season and the last)"
                )
        # One read scope for the page (aid_build_reads; it writes nothing): the names, the funds and the who-pays
        # index share one read of each table, and the index is read once for every season, column and row.
        with build_scoped_reads():
            return await self._report(year, column, today)

    async def _report(self, year: int, column: DatedColumn | None, today: date) -> DevelopmentResponse:
        sources, payers = await asyncio.gather(self._development.sources(), self._development.payer_index())
        natives: dict[int, DevelopmentColumn] = {}
        dated: dict[tuple[int, date], DevelopmentColumn] = {}
        group_labels: dict[
            str, str
        ] = {}  # every column's own groups by name: one may have a pool the report year hasn't
        latest: Grouping | None = None
        current: Season | None = None  # the report year's own season
        borrowed: Borrowed | None = None  # #53: the season whose groups the report year follows
        # Owner 10-09 Q5: the dashboard group is the live season and the last closed one; older ones show as reported.
        for season_year in range(max(FIRST_REQUEST_SEASON, year - 1), year + 1):
            season = await self._decisions.season(season_year)
            if season_year == year:
                current = season
            if not _priced(season):
                continue  # 2026 before its decisions load (D67): as reported only
            # The Budget row (owner 10-08, D96): the season's FIRST approved budget, fixed when a later version is
            # approved; a dated column shows it too (the board-passed figure, not the budget as of the day), or none
            # when its day came before that first approval.
            first = await self._rules.first_approved(season_year, ["budget"])
            budget = first.document.budget.total if first is not None else None
            if season_year == year and season.rules is None:
                borrowed = await self._groups_from(year)
            follows = borrowed if borrowed is not None and season_year == year else None
            native = await self._native(season, payers, budget=budget, borrowed=follows)
            natives[season_year], latest = native.column, native.grouping
            group_labels |= {g.key: g.label for g in native.grouping.groups}
            if column is not None and column.season == season_year:
                as_then = await self._decisions.past_season(season_year, column.as_of, "campminder")
                # Final audit O10: before the board first passed the budget there was no approved budget that day.
                passed = budget if _budget_passed_by(first, column.as_of) else None
                then = await self._native(
                    as_then, payers, as_of=column.as_of, now=season, budget=passed, borrowed=follows
                )
                dated[(season_year, column.as_of)] = then.column
                group_labels = {g.key: g.label for g in then.grouping.groups} | group_labels
        reported = [
            s.figure for s in await self._history.reported() if FIRST_DEVELOPMENT_SEASON <= s.figure.year <= year
        ]
        typed = [f for f in reported if f.view == "development"]
        # The Budget row's r figures: finance's typed budget (the first typed is the board-passed one, D96). Only a
        # season development typed has an r column to carry it; finance's other figures never reach development.
        budgets = sorted((f for f in reported if f.view == "finance" and f.metric == "budget"), key=lambda f: f.as_of)
        if current is None:
            current = await self._decisions.season(year)
        if latest is None:
            if current.rules is None:
                borrowed = await self._groups_from(year)
            own = current.rules.document if current.rules is not None else None
            latest = _grouped(own, current.sessions.values(), borrowed)
        # The season whose rules made the report's groups, which every past column follows.
        follows = _own_groups(current) or borrowed
        columns = _columns(typed, natives, today, dated, budgets, report_year=year)
        past: dict[int, PastSeason] = {}
        ages: dict[int, Mapping[str, int] | None] = {}
        for shown in sorted({c.season for c, _ in columns if c.basis == "r"} - set(natives)):
            if shown <= LAST_REBUILT_SEASON:
                past[shown] = await self._past_season(shown, follows)
                ages[shown] = past[shown].ages
            else:
                sheet = await self._sheet_summer(shown, payers)
                ages[shown] = sheet.ages if sheet is not None else None
        not_built = [NotBuiltOut(figure=k, reason=v) for k, v in NOT_BUILT.items()]
        not_built += _groups_note(year, borrowed, latest)
        if waiting := sorted(season for season, found in ages.items() if found is None):
            not_built.append(NotBuiltOut(figure="ages_need_sheet", reason=_ages_need_sheet(waiting)))
        rows = _rows(latest.groups, columns, ages, past)
        grantors = {g.key: g for g in await self._development.grantors()}
        listed, helped = _sources(natives.get(year), latest, sources, grantors, payers, year)
        by_funder = [
            _column_lines(c, data, past, latest, sources, grantors, payers)
            if (c.season, c.basis, c.as_of) != (year, "P", today)
            else None  # the live column's figures are `listed` itself
            for c, data in columns
        ]
        with_past, past_sources = _past_sources(
            listed, by_funder, latest, group_labels, sources, grantors, payers, year
        )
        return DevelopmentResponse(
            year=year,
            figures_on=today,
            groups=[DevelopmentGroupOut(key=g.key, label=g.label, kind=g.kind) for g in latest.groups],
            columns=[_name_blank_lines(c, index, rows) if c.not_rebuilt else c for index, (c, _) in enumerate(columns)],
            rows=rows,
            sources=with_past,
            past_sources=past_sources,
            not_built=not_built,
            # Counted from the year's own column, which starts in 2026: before it, unknown, never 0 (owner 267).
            campers_helped=_campers_helped(natives.get(year)) if year >= FIRST_REQUEST_SEASON else None,
            families_helped=_families_helped(natives.get(year)) if year >= FIRST_REQUEST_SEASON else None,
            other_funders=other_funders(listed, helped),
        )


# Today's funder bar names this many outside funders before it folds the rest into one key (mock today-v2).
FUNDERS_SHOWN: Final = 6


def other_funders(sources: Sequence[DevelopmentSourceOut], helped: Mapping[str, set[int]]) -> OtherFundersOut | None:
    """Today's "N other funders" key (CSTATE-CSS-X2, owner 12-08, ruling #61): with more than seven outside funders,
    every one past the top six folds into one key whose campers helped counts each camper once across the group.
    Ranked by a funder's amount over all its lines (the bar names it once), then by name, so it never hangs on line
    order. Folded here, not on the page, because the ids behind each count never leave the server (D66, D90)."""
    amounts: dict[str, float] = defaultdict(float)
    for s in sources:
        if s.who_paid == "another funder":
            amounts[s.name] += s.amount
    if len(amounts) <= FUNDERS_SHOWN + 1:
        return None
    ranked = sorted(amounts, key=lambda name: (-amounts[name], name))
    folded = ranked[FUNDERS_SHOWN:]
    distinct = set().union(*(helped.get(n, set()) for n in folded))
    return OtherFundersOut(names=folded, campers=len(distinct), families=_households(distinct))


def _households(helped: Iterable[int]) -> int:
    """How many of a helped set are households (owner 12-09): a household whose grant names no camper is stored as its
    negated id (`helped` in the development report), so the split of "helped" into campers and families is a sign. A line
    with no camper and no household id at all would be 0 and read as a camper; the whole count already had it as one."""
    return sum(1 for who in helped if who < 0)


def _campers_helped(column: DevelopmentColumn | None) -> int:
    """Today's development headline (CSTATE-CSS-X2, owner 12-08): everyone this season's money helped, each once, money
    in no group included. Recipients adds up the groups instead, so it leaves out money no group holds."""
    if column is None:
        return 0
    return len(frozenset().union(*(line.helped for line in column.by_source)))


def _families_helped(column: DevelopmentColumn | None) -> int:
    """The households among `_campers_helped` (owner 12-09): the same set, so the two parts always add to the whole."""
    if column is None:
        return 0
    return _households(frozenset().union(*(line.helped for line in column.by_source)))


ColumnData = DevelopmentColumn | list[ReportedFigure]


@dataclass(frozen=True)
class _Native:
    column: DevelopmentColumn
    grouping: Grouping
    attended: tuple[Attendance, ...]


def _columns(
    typed: Sequence[ReportedFigure],
    natives: Mapping[int, DevelopmentColumn],
    today: date,
    dated: Mapping[tuple[int, date], DevelopmentColumn] | None = None,
    budgets: Sequence[ReportedFigure] = (),
    *,
    report_year: int,
) -> list[tuple[DevelopmentColumnOut, ColumnData]]:
    """The seasons the report shows (owner 10-09 Q5): the DEVELOPMENT_LOOKBACK_SEASONS calendar seasons before the
    report year (a gap in the typed years does not reach further back), from the stored figures (counted by season: one
    typed on two dates keeps both columns), the report year's own typed column, and the dashboard's live season plus the last closed one. Each season: its typed column (one
    per as-of date), then its P column."""
    typed = [f for f in typed if report_year - DEVELOPMENT_LOOKBACK_SEASONS <= f.year <= report_year]
    natives = {y: c for y, c in natives.items() if y >= report_year - 1}
    out: list[tuple[DevelopmentColumnOut, ColumnData]] = []
    by_season: dict[tuple[int, date], list[ReportedFigure]] = defaultdict(list)
    for figure in typed:
        by_season[(figure.year, figure.as_of)].append(figure)
    seasons = sorted({y for y, _ in by_season} | set(natives))
    for season in seasons:
        for (year, as_of), figures in sorted(by_season.items()):
            if year == season:
                out.append(
                    (
                        DevelopmentColumnOut(
                            season=season,
                            basis="r",
                            as_of=as_of,
                            rebuilt=season <= LAST_REBUILT_SEASON,
                            label=str(season) if season <= LAST_REBUILT_SEASON else f"{season} (as reported)",
                        ),
                        [*figures, *(b for b in budgets if b.year == season)],
                    )
                )
        if season in natives:
            out.append(
                (
                    DevelopmentColumnOut(
                        season=season,
                        basis="P",
                        as_of=today,
                        label=str(season),
                        requests_capped=natives[season].requests_capped,
                    ),
                    natives[season],
                )
            )
        for (year, as_of), column in sorted((dated or {}).items()):
            if year == season:
                out.append(
                    (
                        DevelopmentColumnOut(
                            season=season,
                            basis="P",
                            as_of=as_of,
                            label=f"{season} as of {as_of:%b} {as_of.day}",
                            not_rebuilt=list(DATED_NOT_REBUILT),
                            requests_capped=column.requests_capped,
                            awards_not_placed=column.awards_not_placed,
                        ),
                        column,
                    )
                )
    return out


def _priced(season: Season) -> bool:
    """Whether the dashboard holds the season's money: 2026 doesn't until its decisions load (D67)."""
    return season.year >= FIRST_TICKED_SEASON or any(
        view.status == "posted" for priced in season.priced.values() for view in priced.rounds
    )


def _campers_named(column: DevelopmentColumn, found: Grouping) -> frozenset[int]:
    """The campers with summer money in their own name."""
    summer = {g.key for g in found.groups if g.kind == "summer"}
    return frozenset(c for g in column.groups if g.group in summer for c in g.money_by_recipient)


def _families_named(column: DevelopmentColumn, found: Grouping) -> frozenset[int]:
    """The households with a summer grant that names no camper."""
    summer = {g.key for g in found.groups if g.kind == "summer"}
    return frozenset(h for g in column.groups if g.group in summer for h in g.household_level_by_household)


def _native_summer(native: _Native) -> SummerAid | None:
    summer = {g.key for g in native.grouping.groups if g.kind == "summer"}
    figures = [g for g in native.column.groups if g.group in summer]
    if not figures:
        return None
    return SummerAid(
        sum((g.total_awards for g in figures), ZERO),
        _campers_named(native.column, native.grouping),
        _families_named(native.column, native.grouping),
    )


def _awards_not_placed(
    as_then: Season,
    now: Season,
    requests: Iterable[ReportRequest],
    inputs: DevelopmentInputs,
    by_session: Mapping[int, str],
) -> int:
    """Owner ruling 2026-12-23: how many requests held a posted award by then that a dated column's figures leave out,
    so its note can say so (as Statistics names them, never a silent $0). Either the dashboard has no such request that
    day (CampMinder posted before it was recorded here, or it was deleted since), or a live one's money can't be
    replayed (`posted_unknown`). Money the column would not count anyway is never named: a camper not enrolled that day,
    or an award CampMinder had reversed by then.

    A converted Round 1's match lock (N10) is posted money though its round is not. It keeps its CampMinder day when a
    form's request takes it over, so on a day the match-only request already held it, the column has that money: only
    what the form's request holds beyond that match is left out."""
    placed = {
        now.requests[rid].duplicate_of
        for rid in as_then.requests.keys() & now.requests.keys()
        if any(state.posted for state in as_then.rounds.get(rid, {}).values())
    }
    lines = {(line.fund_key, line.person_cm_id, line.session_cm_id) for line in inputs.grants if line.fund_key}
    kinds = {g.key: g.kind for g in inputs.groups}

    def attended(request: RequestRecord) -> bool:
        """The column's own gate (`development_column`): in the request's group, else anywhere."""
        group = by_session.get(request.session_cm_id)
        by_person = request.person_cm_id > 0 and kinds.get(group or "") != "families"
        return any(
            (a.person_cm_id == request.person_cm_id if by_person else a.household_cm_id == request.household_cm_id)
            for a in inputs.attendance
            if group is None or a.group == group
        )

    def left_out(rid: str, state: RoundState) -> bool:
        held = state.match_in_lock if rid in placed else ZERO  # the match-only request has this much that day
        if not state.posted:
            return state.match_in_lock > held
        view = posted_view(state, None, None, None)
        camp, outside = counted_part(view, state.locked_amount or ZERO)
        request = now.requests.get(rid)
        # An outside funder's part is in the column already when its grant line is (as `round_credits`).
        credited = request is not None and (
            (view.decision_type or "", request.person_cm_id, request.session_cm_id) in lines
        )
        return camp > held or (outside > 0 and not credited)

    unrecorded = 0
    for rid, by_round in as_then.rounds.items():
        if rid in as_then.requests or not any(left_out(rid, state) for state in by_round.values()):
            continue
        request = now.requests.get(rid)
        if request is not None and not attended(request):
            continue
        back = now.reversed_on.get(rid)
        if back is None or as_then.as_of is None or back > as_then.as_of:
            unrecorded += 1
    live = {r.request_id for r in requests if r.live}
    unknown = sum(
        any(_camp_lock(view) > 0 for view in as_then.priced[rid].rounds) and attended(as_then.requests[rid])
        for rid in as_then.posted_unknown & live & as_then.priced.keys()
    )
    return unrecorded + unknown


def _camp_lock(view: RoundView) -> Decimal:
    """A round's posted camp money, which is all an unreplayable request's column loses (`report_requests`): an outside
    funder's part of it stays."""
    if view.status == "posted" and view.locked is not None:
        return counted_part(view, view.locked)[0]
    return view.match_posted  # a converted Round 1's match lock (N10); 0 on any other round


def _budget_passed_by(first: RulesVersion | None, day: date) -> bool:
    """Whether the season's first approved budget had been approved by the end of `day` (camp time). A status that
    carries no approval time (a version from before approvals were timed) counts as passed."""
    if first is None:
        return False
    status = first.section_status.get("budget")
    at = (status.approved_at or status.locked_at) if status is not None else None
    return at is None or at < as_of_cutoff(day)


def _name_blank_lines(
    column: DevelopmentColumnOut, index: int, rows: Sequence[DevelopmentRowOut]
) -> DevelopmentColumnOut:
    """A dated column names every line it leaves blank (final audit O10: the note's count is what renders): the
    lines a past read can't rebuild first, then each line null in that column for every group and in total."""
    keys = dict.fromkeys(r.key for r in rows)
    blank = [k for k in keys if all(r.values[index] is None for r in rows if r.key == k)]
    named = [*column.not_rebuilt, *(k for k in blank if k not in column.not_rebuilt)]
    return column.model_copy(update={"not_rebuilt": named})


def _check_dated(season: int, day: date, today: date) -> None:
    """A dated column needs dated decisions, so 2026 (reproduced, undated, D67) and earlier are refused; its day must
    be a past day of its season (today is not past: development shows a column only once its day is)."""
    if season < FIRST_TICKED_SEASON:
        raise ReportsRefusedError(
            f"A dated column needs dated decisions: {season} has none (only {FIRST_TICKED_SEASON} on)"
        )
    if not season - 1 <= day.year <= season or day >= today:
        raise ReportsRefusedError(f"pick a past day of the {season} season")


def _typed_value(figures: Sequence[ReportedFigure], metric: str | None, pool: str) -> Decimal | None:
    if metric is None:
        return None
    found = [f for f in figures if f.metric == metric and f.pool == pool and f.tier == 0 and f.phase == 0]
    return found[0].value if found else None


def _outside(past: PastSeason, scope: DevGroup | None) -> OutsideMoney | None:
    """A past season's outside grants in one group, or (None) in every group and in none; None with no groups at all."""
    if past.outside is None:
        return None
    if scope is not None:
        return past.outside.get(scope.key, OutsideMoney(ZERO, ZERO))
    every = past.outside.values()
    return OutsideMoney(sum((m.outside for m in every), ZERO), sum((m.incentive for m in every), ZERO))


def _stored_in_no_group(figures: Sequence[ReportedFigure], metric: str, groups: Sequence[DevGroup]) -> Decimal | None:
    """What a past season's stored total holds beyond its groups' (a Family School award: in the season, in no
    program). None when either is not stored, or when the groups add up to more than the season: a mistake in the
    stored figures, never a negative line."""
    season = _typed_value(figures, metric, "")
    # Any group's figure, shown or not, says the season's split is known; only the shown ones come out of the total.
    if season is None or not any(f.metric == metric and f.pool for f in figures):
        return None
    rest = season - sum((v for g in groups if (v := _typed_value(figures, metric, g.key)) is not None), ZERO)
    return rest if rest >= 0 else None


def _past_money(
    key: str, figures: Sequence[ReportedFigure], past: PastSeason, scope: DevGroup | None, groups: Sequence[DevGroup]
) -> Decimal | None:
    """A rebuilt column's money lines: the camp's awards are the stored total of that season's Campership sheet, the
    outside grants that season's CampMinder lines, and Total Awards Granted both. The program lines and the money in no
    group add up to the total."""
    camp = _typed_value(figures, "total_awards", scope.key if scope is not None else "")
    outside = _outside(past, scope)
    if key == "camp_awards":
        return camp
    if key == "not_in_group_awards":
        return _stored_in_no_group(figures, "awards", groups)
    if outside is None:
        return None
    if key == "outside_awards":
        return outside.outside
    if key == "incentive_awards":
        return outside.incentive
    if key == "not_in_group_amount":
        in_none = (past.outside or {})[NOT_REPORTED].outside
        return in_none + (_stored_in_no_group(figures, "total_awards", groups) or ZERO)
    return camp + outside.outside if camp is not None else None


# The lines `_past_money` answers; every other line of a rebuilt column is a stored figure, or its age lines.
_PAST_MONEY: Final = frozenset(
    {
        "total_awards",
        "camp_awards",
        "outside_awards",
        "incentive_awards",
        "not_in_group_amount",
        "not_in_group_awards",
    }
)


def _rows(
    groups: Sequence[DevGroup],
    columns: Sequence[tuple[DevelopmentColumnOut, ColumnData]],
    ages: Mapping[int, Mapping[str, int] | None],
    past: Mapping[int, PastSeason],
) -> list[DevelopmentRowOut]:
    out: list[DevelopmentRowOut] = []
    for spec in _ROWS:
        scopes: list[DevGroup | None] = [
            g for g in groups if spec.per_group and (spec.kinds is None or g.kind in spec.kinds)
        ]
        if spec.kinds is None:
            scopes.append(None)
        for scope in scopes:
            values: list[float | None] = []
            for column, data in columns:
                value: Decimal | int | None
                if spec.key in column.not_rebuilt:
                    value = None
                elif isinstance(data, DevelopmentColumn) and spec.key == "budget":
                    value = data.budget  # total only (owner 10-08): the row has no group
                elif isinstance(data, DevelopmentColumn):
                    if scope is None:
                        value = _total_value(spec.key, data)
                    else:
                        figures = next((g for g in data.groups if g.group == scope.key), None)
                        value = _group_value(spec.key, figures) if figures is not None else None
                else:
                    pool = scope.key if scope is not None else ""
                    if spec.key in _AGE_LINES:
                        value = _rebuilt_age(ages.get(column.season), spec.key, scope, groups)
                    elif spec.key in _PAST_MONEY and column.season in past:
                        value = _past_money(spec.key, data, past[column.season], scope, groups)
                    elif spec.key == "average_award":
                        # A rebuilt column's too: the camp's awards over their count, both of that season's sheet.
                        total = _typed_value(data, "total_awards", pool)
                        count = _typed_value(data, "awards", pool)
                        # facts.average's rule (ROUND_HALF_UP), kept inline: a typed count is a Decimal.
                        value = (
                            (total / count).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
                            if total is not None and count
                            else None
                        )
                    else:
                        value = _typed_value(data, spec.typed, pool)
                values.append(_number(value, spec.unit))
            definition = spec.definition
            label = spec.label
            if spec.key in {"first_time", "returning"} and scope is not None:
                definition = FIRST_TIME_SUMMER if scope.kind == "summer" else FIRST_TIME_FAMILY
                if spec.key == "first_time":
                    label = FIRST_TIME_LABELS.get(scope.kind, spec.label)
            out.append(
                DevelopmentRowOut(
                    key=spec.key,
                    section=spec.section,
                    label=label,
                    group=scope.key if scope is not None else None,
                    unit=spec.unit,
                    definition=definition,
                    values=values,
                )
            )
        if spec.key == "teen_programs":
            out.extend(_gender_rows(groups, columns))
    return out


def _gender_rows(
    groups: Sequence[DevGroup], columns: Sequence[tuple[DevelopmentColumnOut, ColumnData]]
) -> list[DevelopmentRowOut]:
    """D94: one row per gender identity label, for the summer group's recipients and for everyone enrolled in it.
    Kindred's columns only: development never typed these."""
    out: list[DevelopmentRowOut] = []
    for group in (g for g in groups if g.kind == "summer"):
        for key, label in (
            ("gender_recipients", "Gender, campers who got money"),
            ("gender_enrolled", "Gender, every camper"),
        ):
            found: list[Mapping[str, int]] = []
            for _, data in columns:
                figures = (
                    next((f for f in data.groups if f.group == group.key), None)
                    if isinstance(data, DevelopmentColumn)
                    else None
                )
                found.append(
                    (figures.gender_recipients if key == "gender_recipients" else figures.gender_enrolled)
                    if figures is not None
                    else {}
                )
            out.extend(
                DevelopmentRowOut(
                    key=key,
                    section="counts",
                    label=f"{label}: {name}",
                    group=group.key,
                    unit="count",
                    definition="",
                    values=[
                        float(f.get(name, 0)) if isinstance(data, DevelopmentColumn) else None
                        for f, (_, data) in zip(found, columns, strict=True)
                    ],
                )
                for name in sorted(set().union(*found) if found else set())
            )
    return out


ALL_GROUPS: Final = "all"
ALL_GROUPS_LABEL: Final = "All groups"


def _zip_groups(
    groups: Sequence[DevGroup], asked: str | None, year: int
) -> tuple[tuple[DevGroup, ...], str | None, str]:
    """Which groups the ZIP tables count, as (groups, key, label). Omitted: the summer group (the tables' default).
    A pool key of the season's rules: that group. `all`: every group of the rules, a household once. Else refused."""
    if asked is None:
        summer = next((g for g in groups if g.kind == "summer"), None)
        return ((summer,), summer.key, summer.label) if summer else ((), None, "")
    if asked == ALL_GROUPS and groups:
        return tuple(groups), ALL_GROUPS, ALL_GROUPS_LABEL
    found = next((g for g in groups if g.key == asked), None)
    if found is None:
        raise ReportsRefusedError(f"{asked!r} is not a group of {year}'s rules")
    return (found,), found.key, found.label


def _zip_table(table: ZipTable) -> ZipTableOut:
    def row(r: ZipRow) -> ZipRowOut:
        return ZipRowOut(
            zip=r.zip,
            kind=r.kind,
            campers=r.campers,
            families=r.families,
            dollars=money(r.dollars) if r.dollars is not None else None,
        )

    return ZipTableOut(rows=[row(r) for r in table.rows], total=row(table.total), zips=table.zips)


def _funding_source(
    source: SourceRecord,
    found: Grouping,
    meaning: LineMeaning,
    *,
    families_changed: bool = False,
    counted: tuple[int, Decimal] | None = None,
    last: SourceChangeOut | None = None,
) -> FundingSourceOut:
    """One description as Funding sources shows it in a season: what it is, by who pays it and that fund's terms for
    the season (who-pays spec §5): the side, the incentive label, the program families and so the group."""
    families = sorted(meaning.program_families)
    pools = {found.by_family[f] for f in families if f in found.by_family}
    labels = {g.key: g.label for g in found.groups}
    group = next(iter(pools)) if len(pools) == 1 else None
    editable = meaning.side == "outside"
    return FundingSourceOut(
        source_id=source.id,
        description_key=source.description_key,
        name=source.source_name,
        editable=editable,
        families_changed=families_changed,
        incentive=meaning.incentive,
        group=group,
        group_label=labels.get(group, group) if group is not None else ("several groups" if pools else ""),
        needs_group=meaning.needs_group,  # the ledger's rule (D100): an outside fund with no group, never camp's
        families=families,
        lines=counted[0] if counted is not None else None,
        amount=money(counted[1]) if counted is not None else None,
        last_change=last,
    )


RowSection = Literal["outside", "camp", "unclassified"]


def _row_of(
    grantor: GrantorRecord | None,
    members: Sequence[SourceRecord],
    found: Grouping,
    section: RowSection,
    meanings: Mapping[str, LineMeaning],
    *,
    families_changed: bool = False,
    counted: Mapping[str, tuple[int, Decimal]] | None = None,
    changed: Mapping[str, SourceChangeOut] | None = None,
) -> FundingSourceRowOut:
    ordered = sorted(members, key=lambda s: (s.source_name.lower(), s.id))
    tallies = None if counted is None else [counted.get(s.description_key, (0, ZERO)) for s in ordered]
    descriptions = [
        _funding_source(
            s,
            found,
            meanings[s.description_key],
            counted=None if tallies is None else tallies[i],
            last=None if changed is None else changed.get(s.id),
        )
        for i, s in enumerate(ordered)
    ]
    latest = max((d.last_change for d in descriptions if d.last_change is not None), key=lambda c: c.at, default=None)
    groups = {d.group for d in descriptions}
    labels = {d.group_label for d in descriptions}
    incentives = {d.incentive for d in descriptions}
    return FundingSourceRowOut(
        kind="funder" if grantor is not None else "description",
        section=section,
        grantor_key=grantor.key if grantor is not None else "",
        name=grantor.name if grantor is not None else descriptions[0].name,
        retired=grantor.retired if grantor is not None else False,
        editable=all(d.editable for d in descriptions),
        incentive=next(iter(incentives)) if len(incentives) == 1 else None,
        group=next(iter(groups)) if len(groups) == 1 else None,
        group_label=next(iter(labels)) if len(labels) == 1 else "several groups",
        needs_group=all(d.needs_group for d in descriptions),
        descriptions=descriptions,
        families_changed=families_changed,
        lines=sum(n for n, _ in tallies) if tallies is not None else None,
        amount=money(sum((a for _, a in tallies), ZERO)) if tallies is not None else None,  # Decimals, rounded once
        last_change=latest,
    )


def funder_rows(
    sources: Sequence[SourceRecord],
    grantors: Mapping[str, GrantorRecord],
    found: Grouping,
    section: RowSection,
    meanings: Mapping[str, LineMeaning],
    *,
    counted: Mapping[str, tuple[int, Decimal]] | None = None,
    changed: Mapping[str, SourceChangeOut] | None = None,
) -> list[FundingSourceRowOut]:
    """D159: one row per outside fund that pays descriptions (who pays them in the season, `meanings` by description
    key; a retired fund still names its row, for history), else one row per description; by name. Only an outside
    fund groups: the camp's own descriptions and the undecided ones stay a row each. Funding sources and
    Development's money by source both group through this one helper."""
    by_funder: dict[str, list[SourceRecord]] = defaultdict(list)
    singles: list[SourceRecord] = []
    for source in sources:
        fund = meanings[source.description_key].grantor_key  # the payer, when an outside fund pays it
        if fund and fund in grantors:
            by_funder[fund].append(source)
        else:
            singles.append(source)
    rows = [
        _row_of(grantors[key], members, found, section, meanings, counted=counted, changed=changed)
        for key, members in by_funder.items()
    ]
    rows += [_row_of(None, [source], found, section, meanings, counted=counted, changed=changed) for source in singles]
    return sorted(rows, key=lambda r: (r.name.lower(), r.grantor_key, r.descriptions[0].source_id))


FUNDER_PREFIX: Final = "funder:"  # a money-by-source line's key when a fund pays it: the prefix, then the fund's key


def _sources(
    column: DevelopmentColumn | None,
    grouping_: Grouping,
    sources: Sequence[SourceRecord],
    grantors: Mapping[str, GrantorRecord],
    payers: PayerIndex,
    year: int,
) -> tuple[list[DevelopmentSourceOut], dict[str, set[int]]]:
    """Money by source (D88), one line per fund where an outside fund pays descriptions, else one per description
    (owner item 52): the same grouping Funding sources shows, through `funder_rows`. A line's incentive fact is its
    fund's label in the column's season (who-pays spec §5), so a fund's money is one line in a season; incentive and
    need-based money still never share a line (D88's three facts). An undecided source is its own line (N3).
    Also each line name's helped ids, for `other_funders` only: they never go into a response (D66, D90)."""
    if column is None:
        return [], {}
    labels = {g.key: g.label for g in grouping_.groups}
    by_key = {s.description_key: s for s in sources}
    funds = payers.funds()
    meanings = _meanings(payers, sources, year)
    funder_of = {
        d.description_key: row
        for row in funder_rows(
            [s for s in sources if meanings[s.description_key].side == "outside"],
            grantors,
            grouping_,
            "outside",
            meanings,
        )
        if row.kind == "funder"
        for d in row.descriptions
    }
    merged: dict[tuple[str, str, bool], DevelopmentSourceOut] = {}
    totals: dict[tuple[str, str, bool], Decimal] = {}
    # Each funder's campers helped, by the name Today's funder key folds its lines under (CSTATE-CSS-X2): ids stay here.
    helped: dict[str, set[int]] = defaultdict(set)
    for line in column.by_source:
        source = by_key.get(line.source_key)
        camp = line.source_key == CAMP_SOURCE
        funder = funder_of.get(line.source_key)
        # A round below the line is credited to the fund its decision type names, whose key is no description's.
        round_fund = not camp and source is None and line.source_key in funds
        meaning = payers.payer_meaning(line.source_key, year) if round_fund else payers.meaning(line.source_key, year)
        incentive = meaning.incentive
        source_key = (
            f"{FUNDER_PREFIX}{funder.grantor_key}"
            if funder is not None
            else f"{FUNDER_PREFIX}{line.source_key}"
            if round_fund
            else line.source_key
        )
        key = (source_key, line.group, incentive)
        totals[key] = totals.get(key, ZERO) + line.amount  # summed exactly, rounded once
        # A round below the line is in its request's own group, so its fund's group facts matter only when it has none.
        # Its fund's own ledger lines are not exempt, so a line folded into the same row keeps its flags (scan of #3450).
        group_facts = not round_fund or line.group == NOT_REPORTED
        needs_group, several_groups = _group_facts(meaning, grouping_) if group_facts else (False, False)
        if key in merged:
            was = merged[key]
            helped[was.name] |= line.helped
            merged[key] = was.model_copy(
                update={
                    "awards": was.awards + line.awards,
                    "needs_group": was.needs_group or needs_group,
                    "several_groups": was.several_groups or several_groups,
                }
            )
            continue
        if camp:
            name = "The camp's awards"
        elif funder is not None:
            name = funder.name
        elif round_fund:
            name = grantors[line.source_key].name if line.source_key in grantors else funds[line.source_key].name
        else:
            name = source.source_name if source is not None else line.source_key
        helped[name] |= line.helped
        merged[key] = DevelopmentSourceOut(
            source_key=source_key,
            name=name,
            who_paid="the camp" if camp or meaning.side == "camp" else "another funder",
            incentive=incentive,
            group=line.group,
            group_label=labels.get(line.group, line.group),
            amount=money(line.amount),
            awards=line.awards,
            needs_group=needs_group,
            several_groups=several_groups,
        )
    listed = [
        out.model_copy(
            update={
                "amount": money(totals[key]),
                "funder_campers": len(helped[out.name]),
                "funder_families": _households(helped[out.name]),
            }
        )
        for key, out in merged.items()
    ]
    return listed, helped


def _funder_key(description_key: str, meaning: LineMeaning, listed: Collection[str]) -> str:
    """The line a description's money is on, as `funder_rows` groups it: the outside fund that pays it, when the funders
    list (`listed`) has that fund, else the description itself."""
    fund = meaning.grantor_key
    return f"{FUNDER_PREFIX}{fund}" if fund and fund in listed else description_key


def _group_facts(meaning: LineMeaning, grouping_: Grouping) -> tuple[bool, bool]:
    """Why a line in no group has none: its funder has no group ("needs a group"), or pays for several. Neither, and the
    line is in no group by its own placement or its household. An outside funder whose families reach no pool this
    season needs a group too (scan of #3446)."""
    placed = group_of(meaning.program_families, grouping_)
    needs_group = meaning.needs_group or (meaning.side == "outside" and placed == (None, ""))
    return needs_group, placed[1] == SEVERAL_GROUPS


def _column_lines(
    column: DevelopmentColumnOut,
    data: ColumnData,
    past: Mapping[int, PastSeason],
    grouping_: Grouping,
    sources: Sequence[SourceRecord],
    grantors: Mapping[str, GrantorRecord],
    payers: PayerIndex,
) -> ColumnLines | None:
    """A column's own funder lines, or None when it has none to show: a typed column, or one with no groups. A dashboard
    column's are the ones its season's own report lists (`_sources`), so the two can't disagree."""
    if not isinstance(data, DevelopmentColumn):
        built = past.get(column.season)
        return ColumnLines(built.funders, None) if built is not None and built.funders is not None else None
    if not data.groups:
        return None  # no approved rules (or an as-of day before them): its outside total is blank, so its lines are
    lines: dict[WhoPaid, dict[FunderLine, Decimal]] = {
        "the camp": defaultdict(lambda: ZERO),
        "another funder": defaultdict(lambda: ZERO),
    }
    for line in _sources(data, grouping_, sources, grantors, payers, column.season)[0]:
        if line.source_key != CAMP_SOURCE:  # the camp's by-request aid is no line
            lines[line.who_paid][(line.source_key, line.group)] += Decimal(str(line.amount))
    return ColumnLines(lines["another funder"], lines["the camp"])


def _past_sources(
    listed: Sequence[DevelopmentSourceOut],
    columns: Sequence[ColumnLines | None],
    grouping_: Grouping,
    group_labels: Mapping[str, str],
    sources: Sequence[SourceRecord],
    grantors: Mapping[str, GrantorRecord],
    payers: PayerIndex,
    year: int,
) -> tuple[list[DevelopmentSourceOut], list[DevelopmentSourceOut]]:
    """The other columns' dollars by funder (owner 2026-12-22): `listed` (the report year's lines, their order and facts
    kept) with each line's `past`, and the lines only another column has, largest first over the columns shown. A line is
    a funder's money in one group, as in the live column, so a column's lines add up to its outside grants. A line's
    label, incentive mark and group facts are the report year's, whatever the other season called the funder; a pool the
    report year doesn't have keeps its own column's name (`group_labels`), never its key."""
    totals: dict[tuple[WhoPaid, FunderLine], Decimal] = defaultdict(lambda: ZERO)
    paid: set[tuple[WhoPaid, FunderLine]] = set()
    sides: tuple[WhoPaid, ...] = ("the camp", "another funder")
    for column in columns:
        for who in sides:
            for line, amount in ((column.of(who) if column is not None else None) or {}).items():
                totals[(who, line)] += amount
                if amount:
                    paid.add((who, line))

    def by_column(who: WhoPaid, line: FunderLine) -> list[float | None]:
        shown = [column.of(who) if column is not None else None for column in columns]
        return [money(lines.get(line, ZERO)) if lines is not None else None for lines in shown]

    with_past: list[DevelopmentSourceOut] = []
    for source in listed:
        own = (source.source_key, source.group)
        paid.discard((source.who_paid, own))
        blank: list[float | None] = [None] * len(columns)  # the camp's by-request aid, which no column lists
        past = by_column(source.who_paid, own) if source.source_key != CAMP_SOURCE else blank
        with_past.append(source.model_copy(update={"past": past}))

    names = {s.description_key: s.source_name for s in sources}
    labels = {**group_labels, **{g.key: g.label for g in grouping_.groups}}
    funds = {**{key: fund.name for key, fund in payers.funds().items()}, **{k: g.name for k, g in grantors.items()}}
    only: list[DevelopmentSourceOut] = []
    for who, line in paid:
        key, group = line
        fund = key.removeprefix(FUNDER_PREFIX) if key.startswith(FUNDER_PREFIX) else None
        meaning = payers.meaning(key, year) if fund is None else payers.payer_meaning(fund, year)
        needs_group, several_groups = _group_facts(meaning, grouping_)
        only.append(
            DevelopmentSourceOut(
                source_key=key,
                name=names.get(key, key) if fund is None else funds.get(fund, fund),
                who_paid=who,
                incentive=meaning.incentive,
                group=group,
                group_label=labels.get(group, group),
                amount=0.0,
                awards=0,
                needs_group=needs_group,
                several_groups=several_groups,
                past=by_column(who, line),
            )
        )
    only.sort(key=lambda s: (-totals[(s.who_paid, (s.source_key, s.group))], s.name, s.source_key, s.group, s.who_paid))
    return with_past, only


def _match_funds(requests: Iterable[ReportRequest], payers: PayerIndex, year: int) -> dict[str, FundCredit]:
    """The season's camp match funds, from data (the terms' `is_camp_fund`), for the funds Round 1's match part names.
    A match whose fund is not one of them credits the camp's own source alone, with one warning per key (N5)."""
    named = {
        round_1.match_fund
        for request in requests
        if request.match_awarded() > 0 and (round_1 := request.round(1)) is not None and round_1.match_fund
    }
    # A fund retired since its match posted still names that money, so `archived` is ignored: the test is the terms'.
    funders: dict[str, FundCredit] = {}
    known = payers.funds()
    for key in sorted(named):
        terms = payers.fund_terms(key, year)
        if key in known and terms is not None and is_camp_fund(terms.side, terms):
            funders[key] = FundCredit(key, terms.incentive)
    for key in sorted(named - set(funders)):
        payers.warn_once(key, year, "match fund %r is no camp match fund in season %s; its money counts as the camp's")
    return funders


def _round_funders(requests: Iterable[ReportRequest], payers: PayerIndex, year: int) -> dict[str, FundCredit]:
    """The outside fund behind each decision type a round below the line names (who-pays: the type's key is the fund's).
    A key that names no outside fund (none at all, or the camp's own) credits nothing, with one warning per key."""
    keys = {
        f.outside_funder
        for request in requests
        for n in REPORT_ROUNDS
        if (f := request.round(n)) is not None and f.outside_funder
    }
    funders: dict[str, FundCredit] = {}
    for key in sorted(keys):
        meaning = payers.payer_meaning(key, year)
        if meaning.side == "outside":
            funders[key] = FundCredit(key, meaning.incentive)
        else:
            payers.warn_once(
                key, year, "outside-the-budget round type %r pays no outside fund (season %s); not counted"
            )
    return funders


def _meanings(payers: PayerIndex, sources: Iterable[SourceRecord], year: int) -> dict[str, LineMeaning]:
    """What each description means in `year` (who-pays spec §5): who pays it, and that fund's terms for the season."""
    return {s.description_key: payers.meaning(s.description_key, year) for s in sources}
