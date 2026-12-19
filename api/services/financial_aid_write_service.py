"""Campership ledger writes (sub-project 4): who pays each CampMinder line (who-pays spec §5), staff
household links and reviewed attribution overrides.

Every write goes through sub-project 4a's commit_aid_writes, which sends the
record write and its aid_change_log row in ONE PocketBase batch: they commit
together or not at all. Nothing here writes through the repository (it is
read-only) and nothing logs afterwards. Each method is one staff action, so it
makes one commit_aid_writes call and every row it writes shares one
operation_id. actor is the real signed-in person (AuthUser.email), recorded
on every write.

A reason is required on every link and override write (spec §14.4: overrides and exceptions; a delete already
requires one at the API); a who-pays decision's note is optional (who-pays spec §5).

Links and overrides take effect on the next aid_postings run
(POST /api/custom/sync/aid-postings?year= runs it on demand). The Go sync never comes here: spec §14.4 does not
log the CampMinder sync.
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any

from api.constants.collections import (
    AID_ATTRIBUTION_OVERRIDES,
    AID_HOUSEHOLD_LINKS,
    AID_SOURCES,
)
from api.schemas.financial_aid import (
    AidSourceRow,
    BulkLoadResult,
    HouseholdLinkCreate,
    HouseholdLinkRow,
    LoadRejection,
    OverrideBulkLoad,
    PayerIn,
)
from api.services.financial_aid_fund_terms import pb_stamp
from api.services.financial_aid_intake_service import season_lock
from api.services.financial_aid_ledger_service import (
    FinancialAidNotFoundError,
    FinancialAidValidationError,
    normalize_aid_label,
    source_row,
)
from api.services.financial_aid_repository import FinancialAidRepository
from api.services.lodging_cache_warm import current_season_year
from bunking.financial_aid.change_diff import changed_fields
from bunking.financial_aid.change_log import AidWrite, AidWriteConflictError, commit_aid_writes, race_conflict
from bunking.financial_aid.errors import FinancialAidError
from bunking.financial_aid.payer import NOT_AID, UNDECIDED, PayerIndex, Side
from bunking.pocketbase_batch import MAX_BATCH_REQUESTS, BatchRequestFailedError

# A bulk load is ONE atomic operation: each changed row is two batch requests
# (the record and its log row), all in one batch. A reviewed load is one finance
# decision, so it is never chunked: a load that would change more rows than one
# batch holds is refused whole, before anything is written, and the caller
# splits the file (each part its own reviewed operation).
MAX_ROWS_CHANGED_PER_LOAD = MAX_BATCH_REQUESTS // 2

LINK_FIELDS = ("year", "household_cm_id", "family_key", "source", "excluded", "note", "actor")
OVERRIDE_NUMBERS = ("transaction_cm_id", "year", "attributed_person_cm_id", "attributed_session_cm_id")
OVERRIDE_TEXT = ("program_family", "source_key_override", "source", "note")


def _payer_change(record: Any, payer: str, now: str) -> dict[str, Any]:
    """``payer`` and ``decided_at`` = ``now``, when ``payer`` differs from the one the line holds; ``{}`` when it does
    not: decided_at (what the "changed after it was decided" check reads) moves only with the payer."""
    if payer == str(getattr(record, "payer", "") or ""):
        return {}
    return {"payer": payer, "decided_at": now}


def _payer_side(payer: str, payers: PayerIndex, season: int) -> Side:
    """The side ``payer`` puts a line on in ``season``: a reserved value's own, else the fund's terms for the season.
    Not a fund in use (no such fund, archived, no terms by the season): FinancialAidValidationError."""
    if payer == UNDECIDED:
        return "undecided"
    if payer == NOT_AID:
        return "not_aid"
    fund = payers.funds().get(payer)
    if fund is None:
        raise FinancialAidValidationError(f"{payer!r} is no fund; pick a fund, Not aid, or leave it undecided")
    if fund.archived:
        raise FinancialAidValidationError(f"{fund.name} is archived; restore it first")
    terms = payers.fund_terms(payer, season)
    if terms is None:
        raise FinancialAidValidationError(f"{fund.name} has no settings for {season}")
    return terms.side


def _on_camp_side(payer: str, payers: PayerIndex, season: int) -> bool:
    """Whether the payer a line holds puts it on the camp's side in ``season``: a fund whose terms for the
    season are camp-side. An archived camp-side fund still counts (its lines still count as camp aid); a reserved
    value, a missing fund, or one with no terms by then does not."""
    fund = payers.funds().get(payer)
    if fund is None:
        return False
    terms = payers.fund_terms(payer, season)
    return terms is not None and terms.side == "camp"


class AidWriteForbiddenError(FinancialAidError):
    """The signed-in person's permission doesn't reach this choice (who-pays spec §9): 403, nothing written."""


def _payer_before(record: Any) -> dict[str, Any]:
    return {
        "payer": str(getattr(record, "payer", "") or ""),
        "decided_at": str(getattr(record, "decided_at", "") or ""),
    }


def _snapshot(record: Any, fields: tuple[str, ...]) -> dict[str, Any]:
    return {f: getattr(record, f, None) for f in fields}


def _typed_snapshot(record: Any, numbers: tuple[str, ...], text: tuple[str, ...]) -> dict[str, Any]:
    out: dict[str, Any] = {f: int(getattr(record, f, 0) or 0) for f in numbers}
    out.update({f: str(getattr(record, f, "") or "") for f in text})
    return out


def _unchanged(before: dict[str, Any], after: dict[str, Any]) -> bool:
    """The helper's own test for a no-op (it refuses to log one), applied first."""
    return changed_fields(before, after) == ({}, {})


def _refuse_oversized_load(result: BulkLoadResult) -> None:
    changed = result.created + result.updated
    if changed > MAX_ROWS_CHANGED_PER_LOAD:
        raise FinancialAidValidationError(
            f"this load would change {changed} rows; one load is one atomic operation of at most "
            f"{MAX_ROWS_CHANGED_PER_LOAD} changed rows, so split it into smaller loads"
        )


def _stage_upsert(
    *,
    writes: list[AidWrite],
    result: BulkLoadResult,
    collection: str,
    year: int,
    actor: str,
    payload: dict[str, Any],
    current: Any | None,
    numbers: tuple[str, ...],
    text: tuple[str, ...],
    reason: str | None,
) -> None:
    """Compare ``current`` (a repository row, or None) against the incoming
    ``payload``, skip a no-op via ``changed_fields``, and stage the create or
    update ``AidWrite``, recording it in ``result`` and ``writes``.

    Used by ``load_overrides``: it upserts a row by a key, logs only the
    placement (not who loaded it), and counts created/updated/unchanged.
    """
    if current is None:
        result.created += 1
        writes.append(
            AidWrite(
                collection=collection,
                action="create",
                year=year,
                data={**payload, "actor": actor},
                after=payload,
                reason=reason,
            )
        )
        return
    before = _typed_snapshot(current, numbers, text)
    if _unchanged(before, payload):
        result.unchanged += 1
        return
    result.updated += 1
    writes.append(
        AidWrite(
            collection=collection,
            action="update",
            year=year,
            record_id=str(current.id),
            before=before,
            data={**payload, "actor": actor},
            after=payload,
            reason=reason,
        )
    )


class FinancialAidWriteService:
    def __init__(self, repo: FinancialAidRepository, *, clock: Callable[[], datetime] | None = None) -> None:
        self.repo = repo
        self._clock = clock or (lambda: datetime.now(UTC))

    async def _commit_source(self, writes: list[AidWrite], *, actor: str, reason: str | None) -> None:
        """One aid_sources write (and its funds' season terms) with their log rows, as one operation. A batch that lost
        a race (the row someone removed first, a terms row someone created first) is G6's refusal,
        AidWriteConflictError (409): nothing was written. Any other refusal goes through as it is."""
        try:
            await asyncio.to_thread(
                commit_aid_writes, self.repo.pb, writes, actor=actor, reason=reason, require_reason=reason is not None
            )
        except BatchRequestFailedError as exc:
            if (conflict := race_conflict(exc)) is not None:
                raise conflict from exc
            raise

    async def set_payer(self, source_id: str, body: PayerIn, actor: str, *, rules: bool) -> AidSourceRow:
        """Who pays a CampMinder line (who-pays spec §5): a live fund, ``not_aid`` or undecided. ``decided_at`` moves
        only when the payer does. The note, optional, is the line's last change's reason: a payer change without one
        clears it, and a note alone is saved without moving ``decided_at``. A line's payer is not per season, so the
        write reaches every season's reading of it.

        ``rules`` (financial_aid.rules) may set any payer. Without it (financial_aid.grantors, spec §9) only an outside
        fund, judged by its terms in the CURRENT season, or ``not_aid``: never a camp-side fund, nor undecided, and
        never on a line a camp-side fund pays now (AidWriteForbiddenError, 403, nothing written). Read and committed under the current season's lock, as every
        other aid_sources writer is."""
        season = await current_season_year(self.repo.pb)  # aid_sources span seasons; log the current one
        async with season_lock(season):
            return await self._set_payer(source_id, body, actor, season, rules=rules)

    async def _set_payer(self, source_id: str, body: PayerIn, actor: str, season: int, *, rules: bool) -> AidSourceRow:
        current = await self.repo.get_source(source_id)
        if current is None:
            raise FinancialAidNotFoundError(f"aid source {source_id} not found")
        payers = await self.repo.fetch_payer_index()
        side = _payer_side(body.payer, payers, season)
        if not rules and side not in ("outside", "not_aid"):
            raise AidWriteForbiddenError(
                "Only finance decides that a line is the camp's own aid or leaves it undecided; "
                "pick an outside funder or Not aid"
            )
        if not rules and _on_camp_side(str(getattr(current, "payer", "") or ""), payers, season):
            raise AidWriteForbiddenError("Only finance moves a line off the camp's own aid")
        before = {**_payer_before(current), "note": str(getattr(current, "note", "") or "")}
        data = _payer_change(current, body.payer, pb_stamp(self._clock()))
        # The note is the last change's reason (spec §5): a payer change without one clears it; a note alone is saved.
        if (data or body.note) and body.note != before["note"]:
            data["note"] = body.note
        if not data:
            return source_row(current, payers.payer_meaning(body.payer, season))  # nothing to write or log
        write = AidWrite(
            collection=AID_SOURCES,
            action="update",
            year=season,
            record_id=source_id,
            before={k: before[k] for k in data},
            data=data,
            log_action="set_payer",
        )
        await self._commit_source([write], actor=actor, reason=body.note or None)
        return source_row(SimpleNamespace(**{**vars(current), **data}), payers.payer_meaning(body.payer, season))

    async def create_link(self, body: HouseholdLinkCreate, actor: str) -> HouseholdLinkRow:
        rows = await self.repo.fetch_links(body.year)
        same = [r for r in rows if int(r.household_cm_id) == body.household_cm_id and r.family_key == body.family_key]
        payload: dict[str, Any] = {
            "year": body.year,
            "household_cm_id": body.household_cm_id,
            "family_key": body.family_key,
            "source": "staff",
            "excluded": body.excluded,
            "note": body.note,
            "actor": actor,
        }
        if same:
            existing = same[0]
            if existing.source == "staff":
                raise FinancialAidValidationError("a staff link for this household and family key already exists")
            if not body.excluded:
                raise FinancialAidValidationError("this household is already linked to that family automatically")
            write = AidWrite(
                collection=AID_HOUSEHOLD_LINKS,
                action="update",
                year=body.year,
                record_id=str(existing.id),
                before=_snapshot(existing, LINK_FIELDS),
                data=payload,
            )
        else:
            if body.excluded:
                raise FinancialAidValidationError("nothing to exclude: no automatic link joins these")
            write = AidWrite(collection=AID_HOUSEHOLD_LINKS, action="create", year=body.year, data=payload)
        try:
            result = await asyncio.to_thread(
                commit_aid_writes,
                self.repo.pb,
                [write],
                actor=actor,
                reason=body.note,
                require_reason=True,
            )
        except BatchRequestFailedError as exc:
            # G6 (Ruling 2026-10-01): the aid_postings sync swept this automatic row after we read it, so the
            # in-place conversion found nothing (404). Refused whole, like every other G6 conflict: reload.
            if write.action == "update" and exc.status == 404:
                raise AidWriteConflictError(collection=AID_HOUSEHOLD_LINKS, record_id=str(write.record_id)) from exc
            # The mirror race: the sync created the automatic row after we read none, so the staff create hits the
            # (household, family key, year) unique index. Same refusal: reload.
            if (
                write.action == "create"
                and exc.index == 0
                and exc.status == 400
                and any("unique" in message.lower() for message in exc.field_errors.values())
            ):
                raise AidWriteConflictError(collection=AID_HOUSEHOLD_LINKS, record_id="") from exc
            raise
        return HouseholdLinkRow(id=result.record_ids[0], **payload)

    async def delete_link(self, link_id: str, actor: str, reason: str) -> None:
        current = await self.repo.get_link(link_id)
        if current is None:
            raise FinancialAidNotFoundError(f"household link {link_id} not found")
        if current.source != "staff":
            raise FinancialAidValidationError("automatic links are recomputed on every sync; add an exclusion instead")
        write = AidWrite(
            collection=AID_HOUSEHOLD_LINKS,
            action="delete",
            year=int(current.year),
            record_id=str(current.id),
            before=_snapshot(current, LINK_FIELDS),
        )
        await asyncio.to_thread(
            commit_aid_writes, self.repo.pb, [write], actor=actor, reason=reason, require_reason=True
        )

    def _source_target_problem(self, key: str, sources: dict[str, Any], payers: PayerIndex, year: int) -> str | None:
        """Why `key` can't be a Reclassify target: it must be a description who pays decides is aid in `year` (a fund
        pays it; who-pays spec §7), as To place's Reclassify checks it, never the description's old per-line fields."""
        if key not in sources:
            return f"source {key!r} is not in aid_sources"
        if not payers.meaning(key, year).counts_as_aid:
            return f"source {key!r} is not classified as aid"
        return None

    async def load_overrides(self, body: OverrideBulkLoad, actor: str) -> BulkLoadResult:
        """A reviewed load of whole override rows. Read and committed under the season's lock, with every other writer
        of those rows (To place's placements and reclassifications, Grants' placement), so a row another writer
        changed after this read is never written back as it was read."""
        async with season_lock(body.year):
            return await self._load_overrides(body, actor)

    async def _load_overrides(self, body: OverrideBulkLoad, actor: str) -> BulkLoadResult:
        postings = await self.repo.fetch_posting_transaction_ids(body.year)
        sessions = await self.repo.fetch_session_ids(body.year)
        sources = {str(s.description_key): s for s in await self.repo.fetch_sources()}
        payers = await self.repo.fetch_payer_index()
        existing = {int(o.transaction_cm_id): o for o in await self.repo.fetch_overrides(body.year)}
        result = BulkLoadResult(year=body.year, dry_run=body.dry_run)
        writes: list[AidWrite] = []
        for row in body.rows:
            if row.transaction_cm_id not in postings:
                result.rejected.append(
                    LoadRejection(
                        transaction_cm_id=row.transaction_cm_id,
                        reason=f"no aid posting with this transaction id in {body.year}",
                    )
                )
                continue
            if row.attributed_session_cm_id is not None and row.attributed_session_cm_id not in sessions:
                result.rejected.append(
                    LoadRejection(
                        transaction_cm_id=row.transaction_cm_id,
                        reason=f"session {row.attributed_session_cm_id} does not exist in {body.year}",
                    )
                )
                continue
            target = normalize_aid_label(row.source_key_override) if row.source_key_override else ""
            if target and (problem := self._source_target_problem(target, sources, payers, body.year)):
                result.rejected.append(LoadRejection(transaction_cm_id=row.transaction_cm_id, reason=problem))
                continue
            payload: dict[str, Any] = {
                "transaction_cm_id": row.transaction_cm_id,
                "year": body.year,
                "attributed_person_cm_id": row.attributed_person_cm_id or 0,
                "attributed_session_cm_id": row.attributed_session_cm_id or 0,
                "program_family": row.program_family or "",
                "source_key_override": target,
                "source": body.source,
                "note": row.note,
            }
            # The record also stores who loaded it; the log row's actor column says
            # that, so the logged diff is the placement alone (after=payload).
            _stage_upsert(
                writes=writes,
                result=result,
                collection=AID_ATTRIBUTION_OVERRIDES,
                year=body.year,
                actor=actor,
                payload=payload,
                current=existing.get(row.transaction_cm_id),
                numbers=OVERRIDE_NUMBERS,
                text=OVERRIDE_TEXT,
                reason=row.note or None,
            )
        _refuse_oversized_load(result)
        if writes and not body.dry_run:
            committed = await asyncio.to_thread(
                commit_aid_writes,
                self.repo.pb,
                writes,
                actor=actor,
                reason=body.reason,
                require_reason=True,
            )
            result.operation_id = committed.operation_id
        return result
