"""Campership ledger writes (sub-project 4): source classifications, staff
household links and reviewed attribution overrides.

Every write goes through sub-project 4a's commit_aid_writes, which sends the
record write and its aid_change_log row in ONE PocketBase batch: they commit
together or not at all. Nothing here writes through the repository (it is
read-only) and nothing logs afterwards. Each method is one staff action, so it
makes one commit_aid_writes call and every row it writes shares one
operation_id. actor is the real signed-in person (AuthUser.email), recorded
on every write.

A reason is required on every write (spec §14.4: overrides and exceptions; a
classification and a delete already require one at the API).

Classifications, links and overrides take effect on the next aid_postings run
(POST /api/custom/sync/aid-postings?year= runs it on demand). The Go sync never comes here: spec §14.4 does not
log the CampMinder sync.
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from dataclasses import replace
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
    AidSourceUpdate,
    BulkLoadResult,
    HouseholdLinkCreate,
    HouseholdLinkRow,
    LoadRejection,
    OverrideBulkLoad,
    SourceGrantorIn,
)
from api.services.financial_aid_fund_terms import FundLine, fund_line_from_record, line_terms_writes, pb_stamp
from api.services.financial_aid_grants_service import refuse_retired_grantor
from api.services.financial_aid_intake_service import season_lock
from api.services.financial_aid_ledger_service import (
    GRANT_FUNDER_TYPES,
    FinancialAidNotFoundError,
    FinancialAidValidationError,
    normalize_aid_label,
    source_row,
)
from api.services.financial_aid_repository import FinancialAidRepository
from api.services.lodging_cache_warm import current_season_year
from bunking.financial_aid.change_diff import changed_fields
from bunking.financial_aid.change_log import AidWrite, AidWriteConflictError, commit_aid_writes, race_conflict
from bunking.financial_aid.payer import NOT_AID, OWN_AID_KEY, UNDECIDED, PayerIndex, payer_from_legacy
from bunking.pocketbase_batch import MAX_BATCH_REQUESTS, BatchRequestFailedError

# A bulk load is ONE atomic operation: each changed row is two batch requests
# (the record and its log row), all in one batch. A reviewed load is one finance
# decision, so it is never chunked: a load that would change more rows than one
# batch holds is refused whole, before anything is written, and the caller
# splits the file (each part its own reviewed operation).
MAX_ROWS_CHANGED_PER_LOAD = MAX_BATCH_REQUESTS // 2

SOURCE_FIELDS = (
    "source_name",
    "source_family",
    "funder_type",
    "counts_as_aid",
    "counts_toward_budget",
    "implied_program_families",
    "classified_by",
    "note",
)
LINK_FIELDS = ("year", "household_cm_id", "family_key", "source", "excluded", "note", "actor")
OVERRIDE_NUMBERS = ("transaction_cm_id", "year", "attributed_person_cm_id", "attributed_session_cm_id")
OVERRIDE_TEXT = ("program_family", "source_key_override", "source", "note")


def _payer_change(record: Any, funder_type: str, counts_as_aid: bool, grantor_key: str, now: str) -> dict[str, Any]:
    """Who-pays PR 1's dual write: the ``payer`` the backfill's rule gives a line with these old fields, and
    ``decided_at`` = ``now``, when that payer differs from the one the line holds; ``{}`` when it does not (decided_at
    moves only with the payer). A line the rule cannot decide (a counted outside line that names no grantor: where the
    backfill STOPs) is left undecided rather than failing the staff write, as a line the sync just created is."""
    payer = payer_from_legacy(funder_type, counts_as_aid, grantor_key)
    if payer is None:
        payer = UNDECIDED
    if payer == str(getattr(record, "payer", "") or ""):
        return {}
    return {"payer": payer, "decided_at": now}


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

    async def _commit_source(self, writes: list[AidWrite], *, actor: str, reason: str) -> None:
        """One aid_sources write (and its funds' season terms) with their log rows, as one operation. A batch that lost
        a race (the row someone removed first, a terms row someone created first) is G6's refusal,
        AidWriteConflictError (409): nothing was written. Any other refusal goes through as it is."""
        try:
            await asyncio.to_thread(
                commit_aid_writes, self.repo.pb, writes, actor=actor, reason=reason, require_reason=True
            )
        except BatchRequestFailedError as exc:
            if (conflict := race_conflict(exc)) is not None:
                raise conflict from exc
            raise

    async def classify_source(self, source_id: str, body: AidSourceUpdate, actor: str) -> AidSourceRow:
        season = await current_season_year(self.repo.pb)  # aid_sources span seasons; log the current one
        # The line, its fund's other lines and the fund's terms are read, derived and committed under the season's
        # lock: an edit that read the lines before another committed would write the fund's terms without that
        # edit's families (aid_fund_terms has no revision guard).
        async with season_lock(season):
            return await self._classify_source(source_id, body, actor, season)

    async def _classify_source(self, source_id: str, body: AidSourceUpdate, actor: str, season: int) -> AidSourceRow:
        current = await self.repo.get_source(source_id)
        if current is None:
            raise FinancialAidNotFoundError(f"aid source {source_id} not found")
        patch = body.model_dump()
        patch["implied_program_families"] = sorted(set(body.implied_program_families))
        patch["classified_by"] = "staff"
        current_grantor_key = str(getattr(current, "grantor_key", "") or "")
        # A grantor is named only by an outside grant or incentive description (D58): reclassifying
        # one as the camp's own aid (or back to unknown) drops its grantor in the same write.
        if current_grantor_key and body.funder_type not in GRANT_FUNDER_TYPES:
            patch["grantor_key"] = ""
        before = _snapshot(current, SOURCE_FIELDS)
        before["incentive"] = bool(getattr(current, "incentive", False))
        # Classifying TO funder type "incentive" flags the source (the sync creates it unclassified, so its money
        # would otherwise read as need-based). Classifying AWAY leaves the flag alone: staff own it on Funding sources.
        if body.funder_type == "incentive" and str(current.funder_type) != "incentive":
            patch["incentive"] = True
        # An unset json field reads back as None; [] is the same classification, not a change to log.
        before["implied_program_families"] = list(before["implied_program_families"] or [])
        before["grantor_key"] = current_grantor_key
        grantor_after = str(patch.get("grantor_key", current_grantor_key))
        if payer := _payer_change(
            current, body.funder_type, body.counts_as_aid, grantor_after, pb_stamp(self._clock())
        ):
            before.update(_payer_before(current))
            patch.update(payer)
        after = {**before, **patch}
        if _unchanged(before, after):
            return await self._source_row(current, season)  # nothing to write, nothing to log
        write = AidWrite(
            collection=AID_SOURCES, action="update", year=season, record_id=source_id, before=before, data=patch
        )
        line = FundLine(
            id=source_id,
            funder_type=str(after["funder_type"]),
            counts_as_aid=bool(after["counts_as_aid"]),
            grantor_key=str(after["grantor_key"]),
            incentive=bool(after["incentive"]),
            program_families=frozenset(after["implied_program_families"]),
            source_family=str(after["source_family"] or ""),
        )
        terms = await self._line_terms(current, line, season)
        await self._commit_source([write, *terms], actor=actor, reason=body.note)
        return await self._source_row(
            SimpleNamespace(
                id=source_id, description_key=current.description_key, description=current.description, **after
            ),
            season,
        )

    async def map_source_grantor(self, source_id: str, body: SourceGrantorIn, actor: str) -> AidSourceRow:
        """Names (or clears) the grantor a CampMinder description belongs to (spec §8.2, D58).
        Writes grantor_key (and, when the legacy rule's payer moves with it, payer and decided_at), plus the season
        terms of the funds the line pays through before and after, in one operation. A mapping is not a classification,
        so classified_by stays as it was (Decision 9). The file never rewrites a row that exists (D105), so nothing else
        touches it.
        Serialised with every other writer of the season's fund terms, as classify_source is."""
        season = await current_season_year(self.repo.pb)
        async with season_lock(season):
            return await self._map_source_grantor(source_id, body, actor, season)

    async def _map_source_grantor(self, source_id: str, body: SourceGrantorIn, actor: str, season: int) -> AidSourceRow:
        current = await self.repo.get_source(source_id)
        if current is None:
            raise FinancialAidNotFoundError(f"aid source {source_id} not found")
        key = body.grantor_key or ""
        if key in (NOT_AID, OWN_AID_KEY):
            # The backfill STOPs on an outside line naming either (who-pays spec §6): not_aid is no fund, and the
            # camp's own fund pays no outside grant. A live mapping must not create that case.
            raise FinancialAidValidationError(f"{key!r} is a reserved fund key; an outside line cannot name it")
        if key:
            if str(current.funder_type) not in GRANT_FUNDER_TYPES:
                raise FinancialAidValidationError(
                    "only an outside grant or incentive description names a grantor; classify it first"
                )
            grantor = await self.repo.get_grantor(key)
            if grantor is None:
                raise FinancialAidNotFoundError(f"grantor {key!r} not found")
            refuse_retired_grantor(grantor)
        fields = {f: getattr(current, f, None) for f in SOURCE_FIELDS}
        before = {"grantor_key": str(getattr(current, "grantor_key", "") or "")}
        row = SimpleNamespace(
            id=source_id,
            description_key=current.description_key,
            description=current.description,
            incentive=bool(getattr(current, "incentive", False)),
            **fields,
        )
        if before["grantor_key"] == key:
            # nothing to write, nothing to log
            return await self._source_row(SimpleNamespace(**vars(row), grantor_key=key), season)
        data: dict[str, Any] = {"grantor_key": key}
        if payer := _payer_change(
            current, str(current.funder_type), bool(current.counts_as_aid), key, pb_stamp(self._clock())
        ):
            before.update(_payer_before(current))
            data.update(payer)
        write = AidWrite(
            collection=AID_SOURCES,
            action="update",
            year=season,
            record_id=source_id,
            before=before,
            data=data,
            log_action="map_grantor",
        )
        line = replace(fund_line_from_record(current), grantor_key=key)
        terms = await self._line_terms(current, line, season)
        await self._commit_source([write, *terms], actor=actor, reason=body.note)
        return await self._source_row(SimpleNamespace(**vars(row), grantor_key=key), season)

    async def _source_row(self, row: Any, season: int) -> AidSourceRow:
        """The echoed row, its who paid and needs-a-group read from who pays it now (after the write) in `season`."""
        payers = await self.repo.fetch_payer_index()
        return source_row(row, payers.meaning(str(row.description_key), season))

    async def _line_terms(self, current: Any, line: FundLine, season: int) -> list[AidWrite]:
        """Who-pays PR 1's dual write (spec §6): the current season's terms of every fund the line paid through before
        the write or pays through after it (a remap affects both), re-derived from all lines as the backfill derived
        them (``line_terms_writes``, the rule Set a Group shares), to go in the line write's own operation. Only the
        terms the edit changed move: a rename re-derives nothing."""
        before = fund_line_from_record(current)
        affected = {
            payer_from_legacy(before.funder_type, before.counts_as_aid, before.grantor_key),
            payer_from_legacy(line.funder_type, line.counts_as_aid, line.grantor_key),
        }
        funds = {key for key in affected if key}
        if not funds:
            return []
        sources, records = await asyncio.gather(self.repo.fetch_sources(), self.repo.fetch_fund_terms())
        lines = {line_.id: line_ for line_ in map(fund_line_from_record, sources)}
        lines[line.id] = line
        return line_terms_writes(
            records, funds, lines.values(), {line.id: before}, year=season, current_season=season, now=self._clock()
        )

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
