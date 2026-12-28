"""Money > To place (campership SP11-rest; clean spec §8.1; D12, D16, D26, D58, D62, D81, D104, D146).

One read and four writes over the season the decisions service prices (D21: the server decides).

  read        the open lines by reason, with Kindred's suggestions and what confirming each would lock
              (financial_aid.view; §4.10: the confirmation shows the total it locks);
  place       Confirm or Split, one line or a whole class (casework): one aid_attribution_overrides row
              (source `staff`) per line that puts it, or each part of it, on its request, AND the Posted ticks
              the placed money makes, as ONE operation (D12, D16, D81). A placement ticks the rounds the money
              covers in full, oldest first, at their decided amounts, dated the latest live line's day on the
              request: the ledger's own walk (ledger_ticks, D146), so a person's placement and the overnight
              tick never disagree. A round whose request something re-priced after its posting day is not
              ticked: the money is placed and the response names the round for a person to tick (D16);
  leave       Leave at family level, with a note (casework): an aid_flag_dispositions row, flag `to_place`;
  reopen      undo that (casework);
  reclassify  Reclassify (rules, D104): the override's source_key_override, with a reason. Go applies it on
              the next aid_postings run; until then the line is listed apart as reclassified.

Every write goes through 4a's commit_aid_writes (the store's `commit`), and a write that changes nothing
writes nothing (change_row refuses a no-op). A write that lost a race (someone created or removed the same
row first) is AidWriteConflictError, answered 409 (G6); any other refused batch is a 422. Nothing here works
before FIRST_TICKED_SEASON: 2026's money was never ticked (SP10b Decision 9).
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable, Collection, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import TYPE_CHECKING, Any, Final, Protocol

from api.constants.collections import AID_ATTRIBUTION_OVERRIDES, AID_FLAG_DISPOSITIONS
from api.schemas.financial_aid_to_place import (
    CandidateOut,
    EvidenceOut,
    LeaveLineIn,
    LeftToTickOut,
    NoRequestOut,
    NotTickedOut,
    PartOut,
    PlaceLineIn,
    PlaceLinesIn,
    PlaceLinesRow,
    PlaceOut,
    PlacePreviewIn,
    PlacePreviewOut,
    ReclassifyLineIn,
    ReversedOut,
    RoundStatusOut,
    SuggestionOut,
    TickedOut,
    ToPlaceGroupOut,
    ToPlaceLineOut,
    ToPlaceResponse,
    ToPlaceWriteOut,
)
from api.services.aid_build_reads import build_scoped_reads
from api.services.camp_calendar import CAMP_TZ
from api.services.financial_aid_decisions_service import (
    FIRST_TICKED_SEASON,
    DecisionNotFoundError,
    DecisionRefusedError,
    FinancialAidDecisionsService,
    Season,
)
from api.services.financial_aid_grants_register import Placement
from api.services.financial_aid_intake_service import season_lock
from api.services.financial_aid_intake_types import STATUS_WITHDRAWN
from api.services.financial_aid_ledger_service import money, refused_line_name
from api.services.financial_aid_reconciliation import (
    CampLine,
    LedgerTick,
    SeasonLedger,
    SplitPart,
    camp_date,
    live_net,
    locked_total,
)
from api.services.financial_aid_to_place import (
    LEFT_DISPOSITION,
    REASONS,
    TO_PLACE_FLAG,
    Candidate,
    ChangedReason,
    LeftLine,
    LineDetail,
    Outcome,
    OverrideRow,
    Reason,
    SinceInputs,
    SourceRow,
    Suggestion,
    ToPlaceItem,
    page_scope,
    placement_outcome,
    to_place,
    withheld_why,
    withhold,
)
from bunking.financial_aid.change_diff import changed_fields
from bunking.financial_aid.change_log import AidOperationResult, AidWrite, AidWriteConflictError
from bunking.financial_aid.decisions import PricedRequest
from bunking.financial_aid.decisions.pricing import RoundView
from bunking.financial_aid.money import ZERO, dollars
from bunking.pocketbase_batch import BatchLimitError, BatchRequestFailedError, refused_as_not_unique

if TYPE_CHECKING:
    from api.services.financial_aid_household_page import HouseholdLabeler

GROUP_LABELS: Final[dict[Reason, str]] = {
    "several": "Several requests could take this line",
    "no_request": "No request behind this line",
    "program_mismatch": "The description names another program",
}

PENDING_RECLASS: Final = "its reclassification waits for the next ledger sync"


class ToPlaceStore(Protocol):
    async def fetch_line_details(self, year: int) -> dict[int, LineDetail]: ...
    async def fetch_override_rows(self, year: int) -> dict[int, OverrideRow]: ...
    async def fetch_left_lines(self, year: int) -> dict[int, LeftLine]: ...
    async def fetch_source_rows(self, year: int) -> dict[str, SourceRow]: ...
    async def fetch_names(
        self, year: int, household_cm_ids: Collection[int], person_cm_ids: Collection[int]
    ) -> tuple[dict[int, str], dict[int, str]]: ...
    async def commit(
        self,
        writes: Sequence[AidWrite],
        *,
        actor: str,
        operation_id: str | None = None,
        reason: str | None = None,
        require_reason: bool = False,
        allow_chunking: bool = False,
    ) -> AidOperationResult: ...


def _gate(year: int) -> str:
    """Why To place has nothing for this season, or ""."""
    if year < FIRST_TICKED_SEASON:
        return f"{year} predates To place, which starts in {FIRST_TICKED_SEASON}"
    return ""


def _blank_override(year: int, transaction_cm_id: int) -> dict[str, Any]:
    """A new override row before an action sets its own fields: at family level, in the line's own class."""
    return {
        "transaction_cm_id": transaction_cm_id,
        "year": year,
        "attributed_person_cm_id": 0,
        "attributed_session_cm_id": 0,
        "program_family": "",
        "source_key_override": "",
        "source": "staff",
        "note": "",
        "split": [],
    }


def pending_reclass(override: OverrideRow | None, detail: LineDetail | None) -> str:
    """The source a reclassification names while Go hasn't applied it yet (the line's effective description
    is still another); "" when there is none, or once it is applied (D104)."""
    if override is None or not override.source_key_override:
        return ""
    if detail is not None and detail.description_key == override.source_key_override:
        return ""
    return override.source_key_override


@dataclass(frozen=True)
class SortedLines:
    """To place's items as its read lists them: the open lines by reason (every reason, in §8.1's order), the lines
    left at family level (D58), and the lines whose reclassification waits for the next ledger sync (D104), each with the
    source it names. Only the open lines are counted (open_count, open_total, and Today's line)."""

    groups: dict[Reason, list[ToPlaceItem]]
    left: list[ToPlaceItem]
    reclassified: list[tuple[ToPlaceItem, str]]

    @property
    def open(self) -> list[ToPlaceItem]:
        return [item for found in self.groups.values() for item in found]


def sort_lines(
    items: Sequence[ToPlaceItem],
    overrides: Mapping[int, OverrideRow],
    details: Mapping[int, LineDetail],
    left: Mapping[int, LeftLine],
) -> SortedLines:
    """Each item to its list: a pending reclassification first, then a line left at family level, else open."""
    groups: dict[Reason, list[ToPlaceItem]] = {reason: [] for reason in REASONS}
    left_items: list[ToPlaceItem] = []
    reclassified: list[tuple[ToPlaceItem, str]] = []
    for item in items:
        txn = item.line.transaction_cm_id
        pending = pending_reclass(overrides.get(txn), details.get(txn))
        if pending:
            reclassified.append((item, pending))
        elif txn in left:
            left_items.append(item)
        else:
            groups[item.reason].append(item)
    return SortedLines(groups=groups, left=left_items, reclassified=reclassified)


@dataclass(frozen=True)
class OpenToPlace:
    """Today's To place line (§6.4, §8.1): the open lines Money › To place counts (open_count, open_total), and the
    households CampMinder posted them to. `skipped` is To place's reason for an empty season (SP11 Decision 12)."""

    lines: int
    households: int
    total: Decimal
    skipped: str = ""


NO_OPEN_LINES: Final = OpenToPlace(lines=0, households=0, total=ZERO)


class ToPlaceCounts(Protocol):
    """The three reads To place's open lines need beyond the priced season (the repository's own)."""

    async def fetch_line_details(self, year: int) -> dict[int, LineDetail]: ...
    async def fetch_override_rows(self, year: int) -> dict[int, OverrideRow]: ...
    async def fetch_left_lines(self, year: int) -> dict[int, LeftLine]: ...


async def open_to_place(season: Season, store: ToPlaceCounts) -> OpenToPlace:
    """The season's open To place lines, counted exactly as ToPlaceService.read counts open_count and open_total
    (the same to_place and sort_lines), over a season the caller already priced: Today prices once (D21). Nothing
    before FIRST_TICKED_SEASON (SP10b Decision 9)."""
    if skipped := _gate(season.year):
        return OpenToPlace(lines=0, households=0, total=ZERO, skipped=skipped)
    details, overrides, left = await asyncio.gather(
        store.fetch_line_details(season.year),
        store.fetch_override_rows(season.year),
        store.fetch_left_lines(season.year),
    )
    items = to_place(season, details)
    found = sort_lines(items, overrides, details, left).open
    return OpenToPlace(
        lines=len(found),
        households=len({item.line.household_cm_id for item in found}),
        total=sum((item.unplaced for item in found), ZERO),
    )


def _left_to_tick(
    priced: Sequence[PricedRequest],
    ledger: SeasonLedger,
    ticked: Collection[tuple[str, int]],
    undone: Collection[tuple[str, int]],
    withheld: Collection[tuple[str, int]] = frozenset(),
) -> list[LeftToTickOut]:
    """Each placed request's first round still waiting for a tick, and why the placement left it. A round whose
    tick was withheld (D16) is named apart, with its reasons, so the walk stops there without naming it."""
    out: list[LeftToTickOut] = []
    for request in priced:
        held = live_net(ledger.lines(request.request_id))
        locked = locked_total(request)
        for view in sorted(request.rounds, key=lambda v: v.round):
            key = (request.request_id, view.round)
            if key in ticked:
                locked += view.decided or ZERO
                continue
            if key in withheld:
                break
            if view.status == "posted":
                continue
            if view.status != "needs_offer" or view.decided is None:
                break
            if key in undone:
                why = "You unchecked Posted on this round: mark it posted again by hand if that is right"
                out.append(LeftToTickOut(request_id=request.request_id, round=view.round, why=why, kind="unchecked"))
            else:
                why = (
                    f"CampMinder holds {dollars(held)} on this request; Round {view.round} needs "
                    f"{dollars(locked + view.decided)}: mark it posted by hand if that is right"
                )
                out.append(
                    LeftToTickOut(
                        request_id=request.request_id,
                        round=view.round,
                        why=why,
                        kind="short",
                        holds=money(held),
                        needs=money(locked + view.decided),
                    )
                )
            break
    return out


Withheld = Sequence[tuple[LedgerTick, tuple[ChangedReason, ...]]]


@dataclass(frozen=True)
class _Plan:
    """What placing some lines would do, before anything is written: the season it was worked out on, the override
    and leave-end writes it would make (built in memory: _staged checks a placement by building its write), the
    outcome, the ticks it writes and the ones D16 withholds (named in not_ticked), and the total it locks. The write
    commits it; the preview (slice 3, ask 8) reads it and writes nothing."""

    season: Season
    writes: tuple[AidWrite, ...]
    outcome: Outcome
    ticks: tuple[LedgerTick, ...]
    held: tuple[tuple[LedgerTick, tuple[ChangedReason, ...]], ...]
    not_ticked: tuple[NotTickedOut, ...]
    locking: Decimal


def _ticked_out(ticks: Sequence[LedgerTick]) -> list[TickedOut]:
    return [TickedOut(request_id=t.request_id, round=t.round, amount=money(t.amount)) for t in ticks]


def _left_out(outcome: Outcome, season: Season, ticks: Sequence[LedgerTick], withheld: Withheld) -> list[LeftToTickOut]:
    ticked = {(t.request_id, t.round) for t in ticks}
    held = {(t.request_id, t.round) for t, _ in withheld}
    return _left_to_tick(outcome.priced, outcome.ledger, ticked, season.undone, held)


def _suggested(
    item: ToPlaceItem, suggestion: Suggestion
) -> tuple[dict[int, Placement], dict[int, tuple[SplitPart, ...]]]:
    """A suggestion as the placement (one part) or split (several) confirming it would write."""
    txn = item.line.transaction_cm_id
    by_id = {c.request_id: c for c in item.candidates}
    if len(suggestion.parts) == 1:
        return {txn: by_id[suggestion.parts[0].request_id].placement(txn)}, {}
    return {}, {txn: tuple(by_id[p.request_id].part(p.amount) for p in suggestion.parts)}


def not_ticked_out(transaction_cm_id: int, tick: LedgerTick, reasons: Sequence[ChangedReason]) -> NotTickedOut:
    """D16, owner ruling 2026-10-01, refined (option a): the money is placed, and this round's automatic tick is
    withheld, at night too (`withheld_why`, the text Requests › Not reconciled shows for it as well, D162)."""
    return NotTickedOut(
        transaction_cm_id=transaction_cm_id,
        request_id=tick.request_id,
        round=tick.round,
        posted_on=tick.posted_on,
        reasons=[r.text for r in reasons],
        why=withheld_why(tick, reasons),
    )


def not_ticked_outs(held: Sequence[tuple[int, LedgerTick, Sequence[ChangedReason]]]) -> list[NotTickedOut]:
    """Every withheld round of one placement, in order, with the shared "after it was posted on <day>, <changes>"
    explanation said ONCE per line: a split's parts withheld for the same changes (same posting day, same list) would otherwise
    repeat it, whole, in "What Confirm does". The first such part keeps the full `withheld_why`; each later one says
    only that its own round wasn't marked either, for the same changes (Money › To place, owner/coordinator 10-08).
    Only an identical explanation on the same line folds (another line is another row on screen): a part withheld for other changes keeps its own."""
    seen: set[tuple[int, date, tuple[str, ...]]] = set()
    out: list[NotTickedOut] = []
    for transaction_cm_id, tick, reasons in held:
        item = not_ticked_out(transaction_cm_id, tick, reasons)
        key = (transaction_cm_id, tick.posted_on, tuple(item.reasons))
        if key in seen:
            item.why = f"Round {tick.round} wasn't marked posted automatically either: the same changes as above."
        seen.add(key)
        out.append(item)
    return out


def _raced(exc: BatchRequestFailedError) -> bool:
    """Someone created the same row first (a unique index) or removed it first (404): a race, not a refusal."""
    return exc.status == 404 or refused_as_not_unique(exc)


# A reversal counts as "just before" a posting when CampMinder reversed it within this many days of it.
_REPOST_WINDOW_DAYS: Final = 3


def _round_status(view: RoundView) -> RoundStatusOut:
    """A round as the opened row's status line shows it: a posted round's locked amount, else what is decided."""
    amount = view.locked if view.status == "posted" else view.decided
    return RoundStatusOut(round=view.round, status=view.status, amount=money(amount) if amount is not None else None)


def _reposted_after(line: CampLine, camp_lines: Sequence[CampLine]) -> list[ReversedOut]:
    """The household's camp-aid lines CampMinder reversed before this one was posted: on its own camp day unless
    the reversal's time is later than the posting's, else up to `_REPOST_WINDOW_DAYS` days before it, one per day with
    their sum (display only)."""
    if line.post_date is None:
        return []
    posted = camp_date(line.post_date)
    by_day: dict[date, Decimal] = {}
    for other in camp_lines:
        if (
            other.transaction_cm_id == line.transaction_cm_id
            or other.household_cm_id != line.household_cm_id
            or not other.is_reversed
            or other.reversal_date is None
        ):
            continue
        day = camp_date(other.reversal_date)
        if day == posted and other.reversal_date > line.post_date:
            continue  # the posting's own day: a reversal made AFTER it did not come first (a tie reads as before)
        if 0 <= (posted - day).days <= _REPOST_WINDOW_DAYS:
            by_day[day] = by_day.get(day, ZERO) + other.amount
    return [ReversedOut(amount=money(total), reversed_on=day) for day, total in sorted(by_day.items())]


class ToPlaceService:
    def __init__(
        self,
        decisions: FinancialAidDecisionsService,
        store: ToPlaceStore,
        *,
        labels: HouseholdLabeler,
        clock: Callable[[], datetime] | None = None,
    ) -> None:
        self._decisions = decisions
        self._store = store
        self._labels = labels  # names each line's family as the household page does (ruling D, owner 10-06)
        self._clock: Callable[[], datetime] = clock or (lambda: datetime.now(UTC))

    def _today(self) -> date:
        return self._clock().astimezone(CAMP_TZ).date()

    async def _since(self, season: Season, ticks: Sequence[LedgerTick]) -> SinceInputs | None:
        """D16b's loads for these ticks, once: the decisions service's, which its overnight and hand ticks read too."""
        return await self._decisions.since_inputs(season, ticks)

    @staticmethod
    def _withhold(
        season: Season, ticks: Sequence[LedgerTick], since: SinceInputs | None
    ) -> tuple[list[LedgerTick], list[tuple[LedgerTick, tuple[ChangedReason, ...]]]]:
        """The one check the preview and the write both run (§4.10): `withhold`, which the overnight tick and a
        person's tick run too (D152)."""
        return withhold(season, ticks, since)

    # --- the read ---------------------------------------------------------------------------------

    async def read(self, year: int, household_cm_id: int | None = None) -> ToPlaceResponse:
        """The season's To place, or one household page's part of it (D26: the page's scope)."""
        if skipped := _gate(year):
            return ToPlaceResponse(
                year=year, household_cm_id=household_cm_id, open_count=0, open_total=0, groups=[], skipped=skipped
            )
        # One scope for the page's reads (aid_build_reads): the line details and the description rows both read who
        # pays (who-pays spec §5a), so each who-pays table is read once, not once per reader. Reads only.
        with build_scoped_reads():
            season, details, overrides, left, sources = await asyncio.gather(
                self._decisions.season(year),
                self._store.fetch_line_details(year),
                self._store.fetch_override_rows(year),
                self._store.fetch_left_lines(year),
                self._store.fetch_source_rows(year),
            )
        items = to_place(season, details)
        if household_cm_id is not None:
            scope = page_scope(household_cm_id, season)
            items = [i for i in items if i.line.household_cm_id in scope]
        households = {i.line.household_cm_id for i in items} | {c.household_cm_id for i in items for c in i.candidates}
        people = {i.line.person_cm_id for i in items if i.line.person_cm_id > 0} | {
            c.person_cm_id for i in items for c in i.candidates if c.person_cm_id > 0
        }
        (families, persons), labels = await asyncio.gather(
            self._store.fetch_names(year, households, people),
            self._labels(year, {i.line.household_cm_id for i in items}),  # the response's lines' households
        )
        today = self._today()

        def described(key: str) -> str:
            source = sources.get(key)
            return source.description if source is not None else key

        outcomes: dict[int, Outcome] = {}
        for item in items:
            txn = item.line.transaction_cm_id
            if item.suggestion is not None and not pending_reclass(overrides.get(txn), details.get(txn)):
                placements, splits = _suggested(item, item.suggestion)
                targets = [p.request_id for p in item.suggestion.parts]
                outcomes[txn] = placement_outcome(season, placements, splits, targets, today=today)
        since = await self._since(season, [t for outcome in outcomes.values() for t in outcome.ticks])

        def suggestion_out(item: ToPlaceItem) -> SuggestionOut | None:
            outcome = outcomes.get(item.line.transaction_cm_id)
            if item.suggestion is None or outcome is None:
                return None
            ticks, held = self._withhold(season, outcome.ticks, since)
            return SuggestionOut(
                parts=[PartOut(request_id=p.request_id, amount=money(p.amount)) for p in item.suggestion.parts],
                evidence=[EvidenceOut(kind=e.kind, text=e.text) for e in item.suggestion.evidence],
                would_tick=_ticked_out(ticks),
                would_lock=money(sum((t.amount for t in ticks), ZERO)),
                would_leave=_left_out(outcome, season, ticks, held),
                would_not_tick=not_ticked_outs([(item.line.transaction_cm_id, t, reasons) for t, reasons in held]),
            )

        def no_request_out(line: CampLine) -> NoRequestOut:
            withdrawn = sorted(
                (
                    r
                    for r in season.requests.values()
                    if r.household_cm_id == line.household_cm_id and r.status == STATUS_WITHDRAWN
                ),
                key=lambda r: r.id,
            )
            if line.person_cm_id <= 0:
                # A household-level line: a withdrawn request in the household means someone did apply, so say
                # whose request it was ("" when it names no camper; the client says "the household's").
                if withdrawn:
                    first = withdrawn[0]
                    who = persons.get(first.person_cm_id, "") if first.person_cm_id > 0 else ""
                    return NoRequestOut(kind="withdrawn", person=who)
                return NoRequestOut(kind="household_no_application")
            who = persons.get(line.person_cm_id, "")
            mine = any(r.person_cm_id == line.person_cm_id for r in withdrawn)
            return NoRequestOut(kind="withdrawn" if mine else "person_no_application", person=who)

        def line_out(item: ToPlaceItem, pending: str, note: str) -> ToPlaceLineOut:
            line = item.line
            detail = details.get(line.transaction_cm_id)
            named = labels.get(line.household_cm_id)
            return ToPlaceLineOut(
                transaction_cm_id=line.transaction_cm_id,
                household_cm_id=line.household_cm_id,
                family=families.get(line.household_cm_id, ""),
                person_cm_id=line.person_cm_id,
                person=persons.get(line.person_cm_id, "") if line.person_cm_id > 0 else "",
                amount=money(line.amount),
                unplaced=money(item.unplaced),
                posted_on=camp_date(line.post_date) if line.post_date is not None else None,
                description=described(detail.description_key) if detail is not None else "",
                reason=item.reason,
                candidates=[self._candidate_out(c, season, families, persons) for c in item.candidates],
                suggestion=suggestion_out(item) if not pending else None,
                left_note=note,
                reclassified_to=described(pending) if pending else "",
                household_label=named.label if named is not None else "",
                household_label_tiebreak=named.tiebreak if named is not None else "",
                posting_note=detail.note if detail is not None else "",
                reposted_after=_reposted_after(line, season.camp_lines),
                no_request=no_request_out(line) if not item.candidates else None,
            )

        sorted_lines = sort_lines(items, overrides, details, left)
        groups, left_items, reclassified = sorted_lines.groups, sorted_lines.left, sorted_lines.reclassified

        def total(found: Sequence[ToPlaceItem]) -> float:
            return money(sum((i.unplaced for i in found), ZERO))

        return ToPlaceResponse(
            year=year,
            household_cm_id=household_cm_id,
            open_count=sum(len(found) for found in groups.values()),
            open_total=total([i for found in groups.values() for i in found]),
            groups=[
                ToPlaceGroupOut(
                    reason=reason,
                    label=GROUP_LABELS[reason],
                    count=len(found),
                    total=total(found),
                    lines=[line_out(i, "", "") for i in found],
                )
                for reason, found in groups.items()
            ],
            left=[line_out(i, "", left[i.line.transaction_cm_id].note) for i in left_items],
            left_total=total(left_items),
            reclassified=[line_out(i, pending, "") for i, pending in reclassified],
            reclassified_total=total([i for i, _ in reclassified]),
        )

    @staticmethod
    def _candidate_out(c: Candidate, season: Season, families: dict[int, str], persons: dict[int, str]) -> CandidateOut:
        session = season.sessions.get(c.session_cm_id)
        priced = season.priced.get(c.request_id)
        return CandidateOut(
            request_id=c.request_id,
            household_cm_id=c.household_cm_id,
            family=families.get(c.household_cm_id, ""),
            person_cm_id=c.person_cm_id,
            camper=persons.get(c.person_cm_id, "") if c.person_cm_id > 0 else "",
            session_cm_id=c.session_cm_id,
            session=session.name if session is not None else "",
            session_type=session.session_type if session is not None else "",
            not_yet_in_campminder=money(c.not_yet_in_campminder),
            cancelled=c.cancelled,
            rounds=[_round_status(view) for view in sorted(priced.rounds, key=lambda v: v.round)]
            if priced is not None
            else [],
        )

    # --- the writes ---------------------------------------------------------------------------------

    @staticmethod
    def _pool_item(
        season: Season, transaction_cm_id: int, pool: Mapping[int, ToPlaceItem] | None = None
    ) -> ToPlaceItem:
        """The line's To place item, or why it has none (the caller names the line: `_named`)."""
        items = pool if pool is not None else {i.line.transaction_cm_id: i for i in to_place(season, {})}
        item = items.get(transaction_cm_id)
        if item is not None:
            return item
        if any(line.transaction_cm_id == transaction_cm_id and line.live() for line in season.camp_lines):
            raise DecisionRefusedError("already on a request")
        raise DecisionNotFoundError(f"no longer a live camp-aid line in {season.year}")

    async def _named(self, season: Season, problems: Sequence[tuple[int, str]]) -> str:
        """Refusals in staff's words, each led by its line's family and amount (`refused_line_name`). The families are
        tie-broken over To place's, as the page's own labels are."""
        lines = {line.transaction_cm_id: line for line in season.camp_lines}
        refused = {lines[txn].household_cm_id for txn, _ in problems if txn in lines}
        labels = await self._labels(season.year, refused | {i.line.household_cm_id for i in to_place(season, {})})

        def name(txn: int) -> str:
            if (line := lines.get(txn)) is None:
                return refused_line_name("")
            named = labels.get(line.household_cm_id)
            return refused_line_name(named.words if named is not None else "", line.amount)

        return "; ".join(f"{name(txn)}: {words}" for txn, words in problems)

    async def _check_open(self, season: Season, transaction_cm_id: int) -> None:
        """Leave's and Reclassify's check that the line is in To place, refused by name."""
        try:
            self._pool_item(season, transaction_cm_id)
        except (DecisionRefusedError, DecisionNotFoundError) as exc:
            raise type(exc)(await self._named(season, [(transaction_cm_id, str(exc))])) from exc

    async def _commit(
        self, writes: Sequence[AidWrite], *, actor: str, reason: str | None, require_reason: bool = False
    ) -> AidOperationResult:
        """One operation. Nothing is written when PocketBase refuses the batch: a row someone created or removed
        first (a double click, two staff) is a race, AidWriteConflictError (409, G6's wording); anything else
        is a refusal (422). G6's own stale-revision refusal arrives as AidWriteConflictError already."""
        try:
            return await self._store.commit(writes, actor=actor, reason=reason, require_reason=require_reason)
        except BatchRequestFailedError as exc:
            if _raced(exc):
                url = exc.request.url.strip("/").split("/") if exc.request is not None else []
                collection = url[2] if len(url) > 2 else ""
                record_id = url[4] if len(url) > 4 else ""
                raise AidWriteConflictError(collection=collection, record_id=record_id) from exc
            raise DecisionRefusedError(f"nothing was written: {exc.message}") from exc

    async def place(self, year: int, transaction_cm_id: int, body: PlaceLineIn, actor: str) -> PlaceOut:
        """Confirm (one part) or Split (several) one line."""
        row = PlaceLinesRow(transaction_cm_id=transaction_cm_id, parts=body.parts)
        lines = PlaceLinesIn(lines=[row], note=body.note, expected_locked=body.expected_locked)
        return await self.place_lines(year, lines, actor)

    def _staged(
        self,
        year: int,
        item: ToPlaceItem,
        current: OverrideRow | None,
        detail: LineDetail | None,
        row: PlaceLinesRow,
        note: str,
        actor: str,
    ) -> tuple[Placement | None, tuple[SplitPart, ...], AidWrite]:
        """One line's placement (or split) and its override write, checked against the line and its family.
        A reclassification Go already applied stays on the override (D104)."""
        txn = row.transaction_cm_id
        if pending_reclass(current, detail):
            raise DecisionRefusedError(PENDING_RECLASS)
        by_id = {c.request_id: c for c in item.candidates}
        for part in row.parts:
            if part.request_id not in by_id:
                raise DecisionRefusedError("this family does not hold the request picked")
        total = sum((p.amount for p in row.parts), ZERO)
        if total != item.line.amount:
            partly = (
                "; this line is partly placed; a placement replaces all of it, so its parts must add up to the "
                "whole line."
                if item.unplaced != item.line.amount
                else ""
            )
            raise DecisionRefusedError(
                f"the parts add up to {dollars(total)}; the line is {dollars(item.line.amount)}{partly}"
            )
        whole = by_id[row.parts[0].request_id].placement(txn) if len(row.parts) == 1 else None
        split = () if whole is not None else tuple(by_id[p.request_id].part(p.amount) for p in row.parts)
        owned: dict[str, Any] = {  # the placement's fields; the line's class is the reclassification's
            "attributed_person_cm_id": whole.person_cm_id if whole is not None else 0,
            "attributed_session_cm_id": whole.session_cm_id if whole is not None else 0,
            "program_family": whole.program_family if whole is not None else "",
            "source": "staff",
            "note": note or (current.note if current is not None else ""),
            "split": [part.fields() for part in split],
        }
        write = self._override_write(year, txn, current, owned, actor, "place_line", reason=note or None)
        if write is None:
            raise DecisionRefusedError("it is already placed that way")
        return whole, split, write

    @staticmethod
    def _ticked_round_problems(
        season: Season, outcome: Outcome, rows: Sequence[PlaceLinesRow]
    ) -> list[tuple[int, str]]:
        """OD-29: a placement replaces the line's whole old placement, so it can take money off a request that
        already holds some of it. Where that request has a ticked (Posted) round, the round's lock was made on
        that money: refuse, naming the round, and let a person untick it first. Only money taken OFF counts;
        keeping or adding money to a ticked round is fine. The "changed since" withhold is a separate rule. Every
        ticked round is named: any one of them refuses, so naming only one would refuse again once it is unchecked.
        Line amounts are positive, so only a request that holds the line now can lose money: just those are read.
        A cancelled request is skipped, as a withdrawn one is (which the ledger never holds money on)."""
        holders: dict[int, list[str]] = {}
        for request_id, held in season.ledger.by_request.items():
            for txn in dict.fromkeys(ln.transaction_cm_id for ln in held):
                holders.setdefault(txn, []).append(request_id)
        problems: list[tuple[int, str]] = []
        for row in rows:
            txn = row.transaction_cm_id
            for request_id in holders.get(txn, ()):
                if request_id in season.cancellations:
                    continue  # owner, 2026-12-08: a cancelled request is treated like a withdrawn one
                before = sum((ln.amount for ln in season.ledger.lines(request_id) if ln.transaction_cm_id == txn), ZERO)
                after = sum((ln.amount for ln in outcome.ledger.lines(request_id) if ln.transaction_cm_id == txn), ZERO)
                ticked = sorted(n for n, state in season.rounds.get(request_id, {}).items() if state.posted)
                if after < before and ticked:
                    named = (
                        f"Round {ticked[0]} on this request is"
                        if len(ticked) == 1
                        else f"Rounds {', '.join(map(str, ticked[:-1]))} and {ticked[-1]} on this request are"
                    )
                    them = "it" if len(ticked) == 1 else "them"
                    problems.append(
                        (txn, f"{named} already marked Posted. Uncheck Posted on {them} first, then re-split.")
                    )
        return problems

    async def _plan(self, year: int, rows: Sequence[PlaceLinesRow], note: str, actor: str) -> _Plan:
        """One plan for the write and its preview (§4.10: what you confirm is what's written). Each line's override,
        the end of any Leave at family level, where the money lands, and the Posted ticks it makes, less the ticks
        D16 withholds. Reads only: every write is built in memory and returned, never committed here."""
        season, overrides, details, left = await asyncio.gather(
            self._decisions.season(year),
            self._store.fetch_override_rows(year),
            self._store.fetch_line_details(year),
            self._store.fetch_left_lines(year),
        )
        pool = {i.line.transaction_cm_id: i for i in to_place(season, {})}
        whole: dict[int, Placement] = {}
        splits: dict[int, tuple[SplitPart, ...]] = {}
        writes: list[AidWrite] = []
        problems: list[tuple[int, str]] = []
        for row in rows:
            txn = row.transaction_cm_id
            try:
                item = self._pool_item(season, txn, pool)
                placement, split, write = self._staged(
                    year, item, overrides.get(txn), details.get(txn), row, note, actor
                )
            except DecisionRefusedError as exc:
                problems.append((txn, str(exc)))
                continue
            except DecisionNotFoundError as exc:
                raise DecisionNotFoundError(await self._named(season, [(txn, str(exc))])) from exc
            if placement is not None:
                whole[txn] = placement
            else:
                splits[txn] = split
            writes.append(write)
            if txn in left:
                writes.append(self._left_delete(year, txn, left[txn]))
        if problems:
            raise DecisionRefusedError(await self._named(season, problems))
        targets = [p.request_id for row in rows for p in row.parts]
        outcome = placement_outcome(season, whole, splits, targets, today=self._today())
        for row in rows:
            for part in row.parts:
                landed = sum(
                    (
                        ln.amount
                        for ln in outcome.ledger.lines(part.request_id)
                        if ln.transaction_cm_id == row.transaction_cm_id
                    ),
                    ZERO,
                )
                if landed != part.amount:
                    cause = next(
                        (c for c in pool[row.transaction_cm_id].candidates if c.request_id == part.request_id), None
                    )
                    why = (
                        " (its session is not known yet and its camper has another request): resolve the "
                        "request's session first"
                        if cause is not None and cause.session_cm_id == 0
                        else ""
                    )
                    problems.append(
                        (
                            row.transaction_cm_id,
                            f"the {dollars(part.amount)} part would not land on the request picked{why}",
                        )
                    )
        problems.extend(self._ticked_round_problems(season, outcome, rows))
        if problems:
            raise DecisionRefusedError(await self._named(season, problems))
        # D16, owner ruling 2026-10-01, refined (option a): each round locks at its decided amount as of its posting
        # day. Where something that prices the request was recorded after that day, the money is still placed and
        # only that round's automatic tick is withheld (no Posted row, no rules lock), named per line for a person.
        since = await self._since(season, outcome.ticks)
        ticks, held = self._withhold(season, outcome.ticks, since)
        first_line: dict[str, int] = {}  # each withheld round named once, against the first line on its request
        for row in rows:
            for part in row.parts:
                first_line.setdefault(part.request_id, row.transaction_cm_id)
        not_ticked = not_ticked_outs([(first_line[tick.request_id], tick, reasons) for tick, reasons in held])
        return _Plan(
            season=season,
            writes=tuple(writes),
            outcome=outcome,
            ticks=tuple(ticks),
            held=tuple(held),
            not_ticked=tuple(not_ticked),
            locking=sum((t.amount for t in ticks), ZERO),
        )

    async def place_lines(self, year: int, body: PlaceLinesIn, actor: str) -> PlaceOut:
        """Confirm or Split one line, or confirm a whole class of them (D16), all or nothing: each line's
        override, the Posted ticks the placed money makes, and the end of any Leave at family level on those
        lines, as ONE operation (D12, D81). The ticks D16 withholds are not written; they come back in
        `not_ticked`, per line."""
        if skipped := _gate(year):
            raise DecisionRefusedError(skipped)
        if len(body.lines) > 1 and body.expected_locked is not None:
            raise DecisionRefusedError(
                "a confirm of several lines shows an estimate; confirm lines one by one to check the exact total"
            )
        # The plan reads the lines' override rows and the commit updates them: both under the season's lock, which
        # every other writer of those rows takes too (a reclassification, Grants' placement, the bulk load), so a
        # write that read a row before another committed can never write back what it read.
        async with season_lock(year):
            return await self._place_locked(year, body, actor)

    async def _place_locked(self, year: int, body: PlaceLinesIn, actor: str) -> PlaceOut:
        """place_lines' plan, check and commit; the caller holds season_lock(year) (not reentrant)."""
        plan = await self._plan(year, body.lines, body.note, actor)
        if body.expected_locked is not None and plan.locking != body.expected_locked:
            raise DecisionRefusedError(
                f"this now locks {dollars(plan.locking)}, not the {dollars(Decimal(body.expected_locked))} you "
                "confirmed: reload To place and check it again"
            )
        posts: list[AidWrite] = []
        locks: list[AidWrite] = []
        not_locked: list[str] = []
        if plan.ticks:
            posts, locks, sections = await self._decisions.tick_writes(
                plan.season,
                plan.ticks,
                actor,
                lock_source="placement",
                note=lambda tick: (
                    f"Placing family-level money checked Posted: CampMinder shows {dollars(tick.in_campminder)} "
                    "on this request"
                ),
            )
            not_locked = list(sections)
        try:
            result = await self._commit([*locks, *plan.writes, *posts], actor=actor, reason=body.note or None)
        except BatchLimitError as exc:
            raise DecisionRefusedError(
                f"{len(body.lines)} lines are too many to place at once; place them in smaller groups"
            ) from exc
        return PlaceOut(
            year=year,
            operation_id=result.operation_id,
            placed=[row.transaction_cm_id for row in body.lines],
            ticked=_ticked_out(plan.ticks),
            left_to_tick=_left_out(plan.outcome, plan.season, plan.ticks, plan.held),
            not_ticked=list(plan.not_ticked),
            sections_not_locked=not_locked,
        )

    async def preview(self, year: int, transaction_cm_id: int, body: PlacePreviewIn, actor: str) -> PlacePreviewOut:
        """A typed Split… or Place on another request, before the click (slice 3, ask 8): the write's own plan,
        stopped before anything is written. It refuses as the write would, with the write's own words."""
        if skipped := _gate(year):
            raise DecisionRefusedError(skipped)
        row = PlaceLinesRow(transaction_cm_id=transaction_cm_id, parts=body.parts)
        plan = await self._plan(year, [row], body.note, actor)
        return PlacePreviewOut(
            year=year,
            transaction_cm_id=transaction_cm_id,
            parts=[PartOut(request_id=p.request_id, amount=money(p.amount)) for p in body.parts],
            would_tick=_ticked_out(plan.ticks),
            would_lock=money(plan.locking),
            would_leave=_left_out(plan.outcome, plan.season, plan.ticks, plan.held),
            would_not_tick=list(plan.not_ticked),
        )

    @staticmethod
    def _override_write(
        year: int,
        transaction_cm_id: int,
        current: OverrideRow | None,
        owned: dict[str, Any],
        actor: str,
        action: str,
        reason: str | None,
    ) -> AidWrite | None:
        """The override's create or update and its log row; None when it would change nothing. `owned` is the fields
        the action decides: a create starts the rest blank, and an update sends only `owned`, so it never writes back
        another action's field as it read it. The record also stores who wrote it; the log row's actor column says
        that, so the logged diff is the row's own fields."""
        if current is None:
            row = {**_blank_override(year, transaction_cm_id), **owned}
            return AidWrite(
                collection=AID_ATTRIBUTION_OVERRIDES,
                action="create",
                year=year,
                data={**row, "actor": actor},
                after=row,
                log_action=action,
                reason=reason,
            )
        before = current.snapshot(year)
        after = {**before, **owned}
        if changed_fields(before, after) == ({}, {}):
            return None
        return AidWrite(
            collection=AID_ATTRIBUTION_OVERRIDES,
            action="update",
            year=year,
            record_id=current.id,
            before=before,
            data={**owned, "actor": actor},
            after=after,
            log_action=action,
            reason=reason,
        )

    @staticmethod
    def _left_snapshot(year: int, transaction_cm_id: int, note: str) -> dict[str, Any]:
        return {
            "transaction_cm_id": transaction_cm_id,
            "year": year,
            "flag": TO_PLACE_FLAG,
            "disposition": LEFT_DISPOSITION,
            "note": note,
        }

    def _left_delete(self, year: int, transaction_cm_id: int, current: LeftLine, action: str = "placed") -> AidWrite:
        return AidWrite(
            collection=AID_FLAG_DISPOSITIONS,
            action="delete",
            year=year,
            record_id=current.id,
            before=self._left_snapshot(year, transaction_cm_id, current.note),
            log_action=action,
        )

    def _unchanged(self, year: int, transaction_cm_id: int) -> ToPlaceWriteOut:
        return ToPlaceWriteOut(year=year, transaction_cm_id=transaction_cm_id, written=0, operation_id="")

    async def leave(self, year: int, transaction_cm_id: int, body: LeaveLineIn, actor: str) -> ToPlaceWriteOut:
        """Leave at family level, with a note (D58): the line leaves the open count; the Note on the family's
        requests stays (D81), since CampMinder still holds the money. Refused while a reclassification of the
        line waits for the sync: it is already out of the open count."""
        if skipped := _gate(year):
            raise DecisionRefusedError(skipped)
        season, left, overrides, details = await asyncio.gather(
            self._decisions.season(year),
            self._store.fetch_left_lines(year),
            self._store.fetch_override_rows(year),
            self._store.fetch_line_details(year),
        )
        await self._check_open(season, transaction_cm_id)
        if pending_reclass(overrides.get(transaction_cm_id), details.get(transaction_cm_id)):
            raise DecisionRefusedError(PENDING_RECLASS)
        current = left.get(transaction_cm_id)
        if current is not None and current.note == body.note:
            return self._unchanged(year, transaction_cm_id)
        payload = self._left_snapshot(year, transaction_cm_id, body.note)
        write = (
            AidWrite(
                collection=AID_FLAG_DISPOSITIONS,
                action="create",
                year=year,
                data=payload,
                log_action="leave_at_family_level",
            )
            if current is None
            else AidWrite(
                collection=AID_FLAG_DISPOSITIONS,
                action="update",
                year=year,
                record_id=current.id,
                before=self._left_snapshot(year, transaction_cm_id, current.note),
                data={"note": body.note},
                log_action="leave_at_family_level",
            )
        )
        result = await self._commit([write], actor=actor, reason=body.note, require_reason=True)
        return ToPlaceWriteOut(
            year=year, transaction_cm_id=transaction_cm_id, written=1, operation_id=result.operation_id
        )

    async def reopen(self, year: int, transaction_cm_id: int, reason: str, actor: str) -> ToPlaceWriteOut:
        """Undo Leave at family level: the line is open in To place again."""
        if skipped := _gate(year):
            raise DecisionRefusedError(skipped)
        current = (await self._store.fetch_left_lines(year)).get(transaction_cm_id)
        if current is None:
            return self._unchanged(year, transaction_cm_id)
        write = self._left_delete(year, transaction_cm_id, current, action="reopen")
        result = await self._commit([write], actor=actor, reason=reason, require_reason=True)
        return ToPlaceWriteOut(
            year=year, transaction_cm_id=transaction_cm_id, written=1, operation_id=result.operation_id
        )

    async def reclassify(
        self, year: int, transaction_cm_id: int, body: ReclassifyLineIn, actor: str
    ) -> ToPlaceWriteOut:
        """Reclassify (D104, `rules`): the line's money is really another source's. Writes the override's
        source_key_override (keeping any placement it holds), with a reason. Go applies it on the next
        aid_postings run, which is when the line leaves camp aid (or moves within it). The target must be a
        description whose payer is decided and isn't Not aid (a camp-side or an outside fund, by the who-pays rule this
        season): this plan's choice, D104 doesn't make it."""
        if skipped := _gate(year):
            raise DecisionRefusedError(skipped)
        async with season_lock(year):  # read the override row and commit its update together (place_lines)
            return await self._reclassify_locked(year, transaction_cm_id, body, actor)

    async def _reclassify_locked(
        self, year: int, transaction_cm_id: int, body: ReclassifyLineIn, actor: str
    ) -> ToPlaceWriteOut:
        """reclassify's reads, checks and commit; the caller holds season_lock(year) (not reentrant)."""
        with build_scoped_reads():  # the reads alone, as read() does: the write below is outside the scope
            season, details, overrides, sources, left = await asyncio.gather(
                self._decisions.season(year),
                self._store.fetch_line_details(year),
                self._store.fetch_override_rows(year),
                self._store.fetch_source_rows(year),
                self._store.fetch_left_lines(year),
            )
        await self._check_open(season, transaction_cm_id)
        key = body.source_key
        target = sources.get(key)
        if target is None:
            raise DecisionRefusedError(f"source {key!r} is not in aid_sources")
        if not target.counts_as_aid:  # who pays it: undecided, or ruled never aid (who-pays spec §7)
            raise DecisionRefusedError(f"source {key!r} is not classified as aid")
        detail = details.get(transaction_cm_id)
        current = overrides.get(transaction_cm_id)
        if not pending_reclass(current, detail) and detail is not None and detail.description_key == key:
            raise DecisionRefusedError(
                await self._named(season, [(transaction_cm_id, f"already {target.description}")])
            )
        owned = {"source_key_override": key, "source": "staff", "note": body.reason}  # any placement is kept
        write = self._override_write(year, transaction_cm_id, current, owned, actor, "reclassify", reason=body.reason)
        if write is None:
            return self._unchanged(year, transaction_cm_id)
        writes = [write]
        if transaction_cm_id in left:  # a reclassified line is out of the count; its leave ends with it
            writes.append(self._left_delete(year, transaction_cm_id, left[transaction_cm_id], action="reclassified"))
        result = await self._commit(writes, actor=actor, reason=body.reason, require_reason=True)
        return ToPlaceWriteOut(
            year=year, transaction_cm_id=transaction_cm_id, written=1, operation_id=result.operation_id
        )
