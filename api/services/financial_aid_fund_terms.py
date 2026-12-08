"""Season fund terms (who-pays spec §5): what a fund IS in a season, and the one write that changes it.

A season reads its own ``aid_fund_terms`` row, else the latest earlier season's (``payer.terms_for``). PR 1's backfill
wrote one row per fund at 2017, so every season inherits it until someone edits one.

**An edit to one season never changes another** (owner, 12-07: "a fund edit should only affect current year"). Before
``write`` changes season Y, it "pins" every later season S in (Y, current season] that has no row of its own and
reads the same row Y reads: S gets its own row carrying the values it read before the edit (and that row's
``changed_at``). Then Y is written: an update of Y's own row, or a create when Y was inheriting. A later season with
a row of its own -- and every season that inherits from that row -- already reads something else, so it is left
alone. A season after the current one has no staff reading it yet, so nothing past the current season is pinned; it
inherits whatever the latest season at or before it holds, as any new season does. That is why no season-creation
hook is needed.

``changed_at`` (what D16b's "did anything pricing this request change" reads) moves only when side, pays_last or
program_families change; ``incentive``, ``by_request`` and ``aid_form_question`` price nothing.

Every row of one edit is ONE commit_aid_writes operation (one batch, one operation_id, one log row each), so the pins
and the edit commit together or not at all, and the season cache's listener clears exactly the seasons written: each
row carries its own ``year`` (aid_fund_terms is not season-spanning, aid_season_cache.py).
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, fields, replace
from datetime import UTC, datetime
from typing import Any, Final, Literal

from api.constants.collections import AID_FUND_TERMS
from api.services.financial_aid_intake_service import season_lock
from api.services.financial_aid_ledger_service import FinancialAidValidationError
from api.services.financial_aid_repository import FinancialAidRepository
from bunking.financial_aid.change_log import AidWrite, commit_aid_writes, race_conflict
from bunking.financial_aid.payer import (
    BASE_TERMS_YEAR,
    NOT_AID,
    OWN_AID_KEY,
    UNDECIDED,
    Fund,
    FundTerms,
    PayerIndex,
    payer_from_legacy,
    terms_for,
)
from bunking.pocketbase_batch import BatchRequestFailedError

Side = Literal["camp", "outside"]

# The terms whose change moves changed_at: the ones that price a request (spec §5).
_DATED_FIELDS = ("side", "pays_last", "program_families")
# The aid form question a line's source_family answers, as the backfill reads it (1500000258_aid_who_pays.js
# FORM_QUESTION_BY_FAMILY, check_who_pays_backfill.py).
FORM_QUESTION_BY_FAMILY: Final[Mapping[str, str]] = {
    "one_happy_camper": "one_happy_camper",
    "synagogue_federation": "synagogue",
}


@dataclass(frozen=True)
class TermsChange:
    """The terms an edit sets; None leaves a term as the season reads it."""

    side: Side | None = None
    by_request: bool | None = None
    program_families: frozenset[str] | None = None
    incentive: bool | None = None
    pays_last: bool | None = None
    aid_form_question: str | None = None


def _side(value: object) -> Side:
    if value == "camp":
        return "camp"
    if value == "outside":
        return "outside"
    raise ValueError(f"aid_fund_terms side {value!r} is neither camp nor outside")


def fund_terms_from_record(record: Any) -> FundTerms:
    """An ``aid_fund_terms`` record as FundTerms. An unset json field reads back as None: no families."""
    return FundTerms(
        fund_key=str(record.fund_key),
        year=int(record.year),
        side=_side(record.side),
        by_request=bool(getattr(record, "by_request", False)),
        program_families=frozenset(str(f) for f in (getattr(record, "program_families", None) or [])),
        incentive=bool(getattr(record, "incentive", False)),
        pays_last=bool(getattr(record, "pays_after_camp_aid", False)),
        aid_form_question=str(getattr(record, "aid_form_question", "") or ""),
        changed_at=str(getattr(record, "changed_at", "") or ""),
    )


def payer_index_from_records(sources: Iterable[Any], grantors: Iterable[Any], terms: Iterable[Any]) -> PayerIndex:
    """The one PayerIndex, from the three loads it reads: aid_sources (description_key -> payer), aid_grantors (the
    funds; a set ``retired_at`` is archived) and every season's aid_fund_terms rows."""
    rows = [fund_terms_from_record(r) for r in terms]
    return PayerIndex(
        {str(s.description_key): str(getattr(s, "payer", "") or UNDECIDED) for s in sources},
        {
            str(g.key): Fund(
                key=str(g.key),
                name=str(getattr(g, "name", "") or ""),
                archived=bool(getattr(g, "retired_at", "")),
                notes=str(getattr(g, "notes", "") or ""),
            )
            for g in grantors
        },
        {(t.fund_key, t.year): t for t in rows},
    )


def fund_terms_record(terms: FundTerms) -> dict[str, Any]:
    """FundTerms as an ``aid_fund_terms`` record body: families sorted, pays_last under its column name."""
    return {
        "fund_key": terms.fund_key,
        "year": terms.year,
        "side": terms.side,
        "by_request": terms.by_request,
        "program_families": sorted(terms.program_families),
        "incentive": terms.incentive,
        "pays_after_camp_aid": terms.pays_last,
        "aid_form_question": terms.aid_form_question,
        "changed_at": terms.changed_at,
    }


def _applied(terms: FundTerms, changes: TermsChange, year: int) -> FundTerms:
    values = {f.name: getattr(changes, f.name) for f in fields(changes) if getattr(changes, f.name) is not None}
    return replace(terms, year=year, **values)


def _entity_id(fund_key: str, year: int) -> str:
    return f"{fund_key}:{year}"


def pb_stamp(moment: datetime) -> str:
    """``moment`` in PocketBase's date format (UTC), as changed_at and decided_at store it: to the millisecond, since
    the "changed after it was decided" check compares at that precision (financial_aid_decisions_repository)."""
    at = moment.astimezone(UTC)
    return at.strftime("%Y-%m-%d %H:%M:%S.") + f"{at.microsecond // 1000:03d}Z"


def plan_terms_writes(
    records: Iterable[Any],
    fund_key: str,
    year: int,
    changes: TermsChange,
    *,
    current_season: int,
    now: datetime,
    new_side: Side | None = None,
) -> tuple[list[AidWrite], FundTerms]:
    """The writes that set ``changes`` on ``fund_key``'s terms for season ``year`` (the pins first, then the edit),
    without committing them, and the terms ``year`` reads afterwards. ``records`` are aid_fund_terms records (any
    fund's; only ``fund_key``'s are read). An edit that changes nothing plans no write and returns the row the season
    already reads. A caller with its own commit_aid_writes batch appends these writes to it, so the terms and its own
    writes commit together (who-pays PR 1's dual write); ``FundTermsService.write`` commits them alone.

    A fund with no terms in or before ``year`` gets its first row, whose side is ``changes.side``, else ``new_side``
    (a caller that knows what a NEW fund is, without forcing the side of one that has terms);
    FinancialAidValidationError when neither names it. Every other term starts off. Nothing is pinned then: the later
    seasons had no terms to keep. A fund with NO row at all gets that first row at ``BASE_TERMS_YEAR`` (2017, the
    backfill's), not at ``year``: a line's payer is not per season, so a first row at ``year`` would leave the fund's
    lines in earlier seasons reading no terms. Every season inherits it, and the returned terms are that row's.

    Every caller holds the current season's lock, so writers of one fund's terms never interleave in this process;
    the unique (fund_key, year) index is the backstop: two batches that both create one season's row (a first row at
    the base year, a pin) cannot both commit, and the second is refused whole (a 409)."""
    own = [r for r in records if str(r.fund_key) == fund_key]
    own_ids = {int(r.year): str(r.id) for r in own}
    rows = {(fund_key, terms.year): terms for terms in map(fund_terms_from_record, own)}

    inherited = terms_for(rows, fund_key, year)
    if inherited is None:
        side = changes.side or new_side
        if side is None:
            raise FinancialAidValidationError(
                f"fund {fund_key!r} has no terms in or before {year}; name its side to give it its first"
            )
        if not own:
            year = BASE_TERMS_YEAR  # the fund's first row, which every season reads (docstring)
        base = FundTerms(
            fund_key=fund_key,
            year=year,
            side=side,
            by_request=False,
            program_families=frozenset(),
            incentive=False,
            pays_last=False,
            aid_form_question="",
            changed_at="",
        )
    else:
        base = inherited
    edited = _applied(base, changes, year)
    if inherited is not None and replace(edited, year=inherited.year) == inherited:
        return [], inherited  # nothing to write, nothing to log
    if inherited is None or any(getattr(edited, f) != getattr(base, f) for f in _DATED_FIELDS):
        edited = replace(edited, changed_at=pb_stamp(now))

    writes: list[AidWrite] = []
    if inherited is not None:
        writes.extend(
            AidWrite(
                collection=AID_FUND_TERMS,
                action="create",
                year=season,
                data=fund_terms_record(replace(inherited, year=season)),
                log_action="pin",
                entity_id=_entity_id(fund_key, season),
            )
            for season in range(year + 1, current_season + 1)
            if season not in own_ids and terms_for(rows, fund_key, season) is inherited
        )
    own_id = own_ids.get(year)
    after = fund_terms_record(edited)
    if own_id is None:
        writes.append(
            AidWrite(
                collection=AID_FUND_TERMS,
                action="create",
                year=year,
                data=after,
                entity_id=_entity_id(fund_key, year),
            )
        )
    else:
        before = fund_terms_record(base)
        writes.append(
            AidWrite(
                collection=AID_FUND_TERMS,
                action="update",
                year=year,
                record_id=own_id,
                before=before,
                data={k: v for k, v in after.items() if before[k] != v},
                entity_id=_entity_id(fund_key, year),
            )
        )
    return writes, edited


@dataclass(frozen=True)
class FundLine:
    """One aid_sources line as the PR 1 dual write reads it: the old fields that say whether (and how) it pays
    through a fund. ``program_families`` is its implied_program_families; ``source_family`` says which aid form
    question (if any) its fund answers."""

    id: str
    funder_type: str
    counts_as_aid: bool
    grantor_key: str
    incentive: bool
    program_families: frozenset[str]
    source_family: str


def fund_line_from_record(record: Any) -> FundLine:
    """An ``aid_sources`` record as a FundLine. An unset json field reads back as None: no families."""
    return FundLine(
        id=str(record.id),
        funder_type=str(getattr(record, "funder_type", "") or ""),
        counts_as_aid=bool(getattr(record, "counts_as_aid", False)),
        grantor_key=str(getattr(record, "grantor_key", "") or ""),
        incentive=bool(getattr(record, "incentive", False)),
        program_families=frozenset(str(f) for f in (getattr(record, "implied_program_families", None) or [])),
        source_family=str(getattr(record, "source_family", "") or ""),
    )


def _pays_through(line: FundLine | None, fund_key: str) -> bool:
    return line is not None and payer_from_legacy(line.funder_type, line.counts_as_aid, line.grantor_key) == fund_key


def line_terms_writes(
    records: Iterable[Any],
    fund_keys: Iterable[str],
    lines: Iterable[FundLine],
    before: Mapping[str, FundLine],
    *,
    year: int,
    current_season: int,
    now: datetime,
) -> list[AidWrite]:
    """Who-pays PR 1's dual write for a write to aid_sources lines: each AFFECTED fund's terms for ``year`` re-derived
    from its lines as the backfill derived them, to go in the line write's own operation. ONE terms write per fund
    (plus its pins), never per line; a fund whose terms already agree writes nothing.

    ``lines`` are every aid_sources line as it is AFTER the edit; ``before`` the lines the edit wrote, by id, as they
    were before it. A line pays through a fund when the legacy rule (``payer_from_legacy``) names that fund.

    **An edit moves only the terms it changed** (controller ruling on #3425). A term is re-derived only when an edited
    line that pays through the fund (before or after) changed what that term is derived from, or moved into or out of
    the fund: program_families when its families changed, incentive when its incentive flag changed, aid_form_question
    when its source_family changed. Any other term stays as the season reads it, so an incentive-only save never
    rewrites the families (nor moves changed_at), and an edit to one line never carries a past season's group into the
    season it writes. A fund with no terms in or before ``year`` has every term derived, for its first row.

    Re-derived, the fund's program_families are the union of its paying lines' families (a line with none adds
    nothing; when they disagree, the union, as the migration's STOP would have caught at backfill); its incentive is
    the flag those edited lines carry when they agree, and is left as the season reads it otherwise; its
    aid_form_question is the one question its paying lines answer ('' when none does; left as the season reads it when
    they answer both, where the backfill STOPs). ``fund_keys`` with no fund behind them ('' undecided, not_aid) and the
    camp's own fund (by request, no program list, no incentive) are skipped. A fund with no terms yet gets its first
    row, side outside: every fund a line names by grantor_key is an outside fund."""
    records = list(records)
    lines = list(lines)
    after = {line.id: line for line in lines if line.id in before}
    writes: list[AidWrite] = []
    for fund_key in sorted(set(fund_keys) - {UNDECIDED, NOT_AID, OWN_AID_KEY}):
        own = {(fund_key, int(r.year)): fund_terms_from_record(r) for r in records if str(r.fund_key) == fund_key}
        first = terms_for(own, fund_key, year) is None
        families = incentive = question = first
        flagged: list[FundLine] = []
        for line_id, old in before.items():
            new = after.get(line_id)
            was, pays = _pays_through(old, fund_key), _pays_through(new, fund_key)
            if not (was or pays):
                continue
            moved = was != pays
            families = families or moved or new is None or old.program_families != new.program_families
            question = question or moved or new is None or old.source_family != new.source_family
            if pays and new is not None and (first or moved or old.incentive != new.incentive):
                flagged.append(new)
                incentive = True
        if not (families or incentive or question):
            continue
        paying = [line for line in lines if _pays_through(line, fund_key)]
        flags = {line.incentive for line in flagged}
        questions = {q for line in paying if (q := FORM_QUESTION_BY_FAMILY.get(line.source_family))}
        changes = TermsChange(
            program_families=frozenset(f for line in paying for f in line.program_families) if families else None,
            incentive=flags.pop() if incentive and len(flags) == 1 else None,
            aid_form_question=(
                (questions.pop() if len(questions) == 1 else ("" if not questions else None)) if question else None
            ),
        )
        planned, _ = plan_terms_writes(
            records, fund_key, year, changes, current_season=current_season, now=now, new_side="outside"
        )
        writes.extend(planned)
    return writes


class FundTermsService:
    def __init__(self, repo: FinancialAidRepository, *, clock: Callable[[], datetime] | None = None) -> None:
        self.repo = repo
        self._clock = clock or (lambda: datetime.now(UTC))

    async def write(
        self, fund_key: str, year: int, changes: TermsChange, *, reason: str, actor: str, current_season: int
    ) -> FundTerms:
        """Set ``changes`` on ``fund_key``'s terms for season ``year``, pinning the later seasons that were inheriting
        (module docstring), in one commit_aid_writes operation of its own. Returns the terms ``year`` reads afterwards.
        An edit that changes nothing writes nothing and returns the row the season already reads. A fund with no terms
        in or before ``year`` needs ``changes.side`` (``plan_terms_writes``). Read, planned and committed under
        the CURRENT season's lock, the one every other writer of a fund's terms shares (classify, map, Set a Group,
        the grantor directory) whichever season it edits: without it an edit that read the terms before another
        committed could write over it."""
        async with season_lock(current_season):
            return await self._write(fund_key, year, changes, reason=reason, actor=actor, current_season=current_season)

    async def _write(
        self, fund_key: str, year: int, changes: TermsChange, *, reason: str, actor: str, current_season: int
    ) -> FundTerms:
        writes, edited = plan_terms_writes(
            await self.repo.fetch_fund_terms(),
            fund_key,
            year,
            changes,
            current_season=current_season,
            now=self._clock(),
        )
        if not writes:
            return edited
        try:
            await asyncio.to_thread(
                commit_aid_writes, self.repo.pb, writes, actor=actor, reason=reason, require_reason=True
            )
        except BatchRequestFailedError as exc:
            # Someone created one of these seasons' rows first (the unique fund_key + year index): the batch rolled
            # back whole, so it is G6's refusal (409) and the person reloads and tries again.
            if (conflict := race_conflict(exc)) is not None:
                raise conflict from exc
            raise
        return edited
