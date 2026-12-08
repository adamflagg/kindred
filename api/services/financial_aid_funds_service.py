"""Money › Funders' funds (who-pays spec §5, §9): make a fund, rename it, archive and restore it, and set what it is
in a season (its terms).

A fund is an ``aid_grantors`` row; what it is in a season is its ``aid_fund_terms`` row for that season, else the
latest earlier season's. A terms edit goes through ``FundTermsService.write``, which pins the later seasons that were
inheriting, so editing one season never changes another. Staff pick a reporting group (one of the season's budget
pools); only the program families that pool funds under that season's rules are stored (``pool_families``), and the
group shown is read back from them (``group_of``).

Permissions (spec §9): every write here is financial_aid.grantors or financial_aid.rules at the route. A camp-side fund
is finance's: creating one, changing a fund's side, and any write to a fund on the camp's side need ``rules``
(AidWriteForbiddenError, 403, nothing written). The camp's own fund is the only by-request fund: none is made here,
and it never moves to the outside.

Every write is one commit_aid_writes operation, logged under the current season (funds span seasons; a terms row
carries its own year). A note is optional on each.
"""

from __future__ import annotations

import asyncio
import re
import unicodedata
from collections.abc import Awaitable, Callable, Iterable
from datetime import UTC, datetime
from typing import Any

from api.constants.collections import AID_GRANTORS
from api.schemas.financial_aid_grants import (
    FundIn,
    FundOut,
    FundSave,
    FundsResponse,
    FundStateIn,
    FundTermsIn,
    FundTermsOut,
)
from api.services.financial_aid_development_service import Grouping, group_of, pool_families
from api.services.financial_aid_fund_terms import (
    FundTermsService,
    TermsChange,
    fund_terms_from_record,
    pb_stamp,
    plan_terms_writes,
)
from api.services.financial_aid_grants_repository import GrantsRepository
from api.services.financial_aid_grants_service import (
    RESERVED_FUND_KEYS,
    GrantorInUseError,
    GrantorKeyTakenError,
    GrantorStateError,
    grantor_retired_at,
)
from api.services.financial_aid_intake_service import season_lock
from api.services.financial_aid_ledger_service import (
    FinancialAidNotFoundError,
    FinancialAidValidationError,
    aid_dollars,
    effective_source_key,
)
from api.services.financial_aid_reports_service import ReportsRefusedError
from api.services.financial_aid_write_service import AidWriteForbiddenError
from api.services.lodging_cache_warm import current_season_year
from bunking.financial_aid.change_log import AidWrite, commit_aid_writes, race_conflict
from bunking.financial_aid.payer import FundTerms, terms_for
from bunking.pocketbase_batch import BatchRequestFailedError

_KEY_LIMIT = 60  # aid_grantors.key's max length, and GrantorKey's


def fund_key_from_name(name: str) -> str:
    """A new fund's key: its name in lower-case ASCII, runs of anything else as one ``_``, starting with a letter
    (``fund_`` is put in front of a leading digit), at most 60 characters. A name with no letter or digit makes none."""
    ascii_name = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    key = re.sub(r"[^a-z0-9]+", "_", ascii_name.lower()).strip("_")
    if not key:
        raise FinancialAidValidationError("A fund's name needs a Latin letter or a digit to make its key")
    if not key[0].isalpha():
        key = f"fund_{key}"
    return key[:_KEY_LIMIT].rstrip("_")


class FundInUseError(FinancialAidValidationError):
    """A fund whose lines carry money in the current season can't be archived (409): the count says how many."""

    def __init__(self, name: str, *, lines: int) -> None:
        self.lines = lines
        counted = f"{lines} line{'' if lines == 1 else 's'} this season {'is' if lines == 1 else 'are'}"
        super().__init__(
            f"{name} can't be archived yet: {counted} paid by it. Give {'it' if lines == 1 else 'them'} another "
            "funder first, or archive it once the season is over."
        )


def _terms_out(terms: FundTerms, year: int, found: Grouping) -> FundTermsOut:
    families = sorted(terms.program_families) if not terms.by_request else []
    group, label = group_of(families, found)
    return FundTermsOut(
        fund_key=terms.fund_key,
        year=year,
        from_year=terms.year,
        side=terms.side,
        by_request=terms.by_request,
        program_families=families,
        reporting_group=group,
        reporting_group_label=label,
        needs_group=terms.side == "outside" and not families,
        incentive=terms.incentive,
        pays_last=terms.pays_last,
        aid_form_question=terms.aid_form_question,
        changed_at=terms.changed_at,
    )


def _fund_out(record: Any, terms: FundTermsOut | None = None, **over: str) -> FundOut:
    values = {
        "key": str(record.key),
        "name": str(record.name or ""),
        "notes": str(getattr(record, "notes", "") or ""),
        "retired_at": grantor_retired_at(record),
    }
    values.update(over)
    return FundOut(**values, terms=terms)


def _season_terms(records: Iterable[Any], fund_key: str, year: int) -> FundTerms | None:
    own = [fund_terms_from_record(r) for r in records if str(r.fund_key) == fund_key]
    return terms_for({(t.fund_key, t.year): t for t in own}, fund_key, year)


def _families(year: int, pool: str | None, found: Grouping) -> frozenset[str]:
    try:
        return pool_families(year, pool, found)
    except ReportsRefusedError as exc:
        raise FinancialAidValidationError(str(exc)) from exc


_CAMP_SIDE = "A fund on the camp's side is finance's to change"


class FundsService:
    def __init__(
        self,
        repo: GrantsRepository,
        *,
        season_grouping: Callable[[int], Awaitable[Grouping]],
        clock: Callable[[], datetime] | None = None,
    ) -> None:
        self.repo = repo
        self._grouping = season_grouping
        self._clock = clock or (lambda: datetime.now(UTC))

    async def _commit(self, writes: list[AidWrite], *, actor: str, reason: str) -> None:
        """One operation. A batch that lost a race (a key or a terms row someone created first, a record someone
        removed) is G6's AidWriteConflictError, 409: nothing was written."""
        try:
            await asyncio.to_thread(
                commit_aid_writes, self.repo.pb, writes, actor=actor, reason=reason or None, require_reason=False
            )
        except BatchRequestFailedError as exc:
            if (conflict := race_conflict(exc)) is not None:
                raise conflict from exc
            raise

    async def _fund(self, key: str) -> Any:
        record = await self.repo.get_grantor(key)
        if record is None:
            raise FinancialAidNotFoundError(f"No fund {key!r}")
        return record

    async def _refuse_camp_side(self, key: str, season: int, *, rules: bool) -> None:
        """Without financial_aid.rules, a fund on the camp's side in ``season`` takes no write (spec §9)."""
        if rules:
            return
        terms = _season_terms(await self.repo.fetch_fund_terms(), key, season)
        if terms is not None and terms.side == "camp":
            raise AidWriteForbiddenError(_CAMP_SIDE)

    # --- the read ----------------------------------------------------------------------------------------------------

    async def list_funds(self, year: int) -> FundsResponse:
        """Every fund, the camp's own and archived ones included (the tab shows them in their sections), each with its
        terms for ``year``; a fund with none by then has ``terms`` None."""
        grantors, records, found = await asyncio.gather(
            self.repo.fetch_grantors(), self.repo.fetch_fund_terms(), self._grouping(year)
        )
        funds = []
        for record in grantors:
            terms = _season_terms(records, str(record.key), year)
            funds.append(_fund_out(record, _terms_out(terms, year, found) if terms is not None else None))
        return FundsResponse(year=year, funds=sorted(funds, key=lambda f: (f.name.lower(), f.key)))

    # --- writes ------------------------------------------------------------------------------------------------------

    async def create_fund(self, body: FundIn, actor: str, *, rules: bool) -> FundOut:
        """A new fund: its key made from its name (a reserved key is refused, a taken one is a 409), and its first terms
        row at the base season, so every season reads it (``plan_terms_writes``), in one operation. A camp-side fund
        needs ``rules``, and is never by request."""
        if body.side == "camp" and not rules:
            raise AidWriteForbiddenError("Only finance makes a fund on the camp's side")
        key = fund_key_from_name(body.name)
        if key in RESERVED_FUND_KEYS:
            raise FinancialAidValidationError(f"{key!r} is a reserved fund key; choose another name")
        found = await self._grouping(body.year)
        families = _families(body.year, body.terms.reporting_group, found)
        season = await current_season_year(self.repo.pb)  # funds span seasons; log the current one
        async with season_lock(season):  # with every other writer of a fund's terms
            existing = await self.repo.get_grantor(key)
            if existing is not None:
                archived = " (archived; restore it instead)" if grantor_retired_at(existing) else ""
                raise GrantorKeyTakenError(f"A fund with key {key!r} already exists{archived}")
            fund = {"key": key, "name": body.name, "notes": body.notes, "pays_after_camp_aid": body.terms.pays_last}
            write = AidWrite(
                collection=AID_GRANTORS,
                action="create",
                year=season,
                # covers_canteen is still a required select until PR 4's migration drops it; "unknown" is its old
                # neutral value, so a new fund can be saved on today's schema. Not a fund fact, so not in `after`.
                data={**fund, "covers_canteen": "unknown", **({"note": body.note} if body.note else {})},
                after=fund,
                entity_id=key,
            )
            terms_writes, terms = plan_terms_writes(
                await self.repo.fetch_fund_terms(),
                key,
                body.year,
                TermsChange(
                    side=body.side,
                    by_request=False,
                    program_families=families,
                    incentive=body.terms.incentive,
                    pays_last=body.terms.pays_last,
                    aid_form_question=body.terms.aid_form_question,
                ),
                current_season=season,
                now=self._clock(),
            )
            await self._commit([write, *terms_writes], actor=actor, reason=body.note)
        return FundOut(
            key=key, name=body.name, notes=body.notes, retired_at="", terms=_terms_out(terms, body.year, found)
        )

    async def save_fund(self, key: str, body: FundSave, actor: str, *, rules: bool) -> FundOut:
        """A fund's name and notes, for every season. Only what changed is written; nothing changed, nothing written.
        Read, judged and committed under the current season's lock, with every other writer of a fund."""
        season = await current_season_year(self.repo.pb)
        async with season_lock(season):
            return await self._save_fund(key, body, actor, season, rules=rules)

    async def _save_fund(self, key: str, body: FundSave, actor: str, season: int, *, rules: bool) -> FundOut:
        current = await self._fund(key)
        await self._refuse_camp_side(key, season, rules=rules)
        before = {"name": str(current.name or ""), "notes": str(getattr(current, "notes", "") or "")}
        after = {"name": body.name, "notes": body.notes}
        changed = {k: v for k, v in after.items() if before[k] != v}
        if not changed:
            return _fund_out(current)
        write = AidWrite(
            collection=AID_GRANTORS,
            action="update",
            year=season,
            record_id=str(current.id),
            before={k: before[k] for k in changed},
            data={**changed, **({"note": body.note} if body.note else {})},
            entity_id=key,
        )
        await self._commit([write], actor=actor, reason=body.note)
        return _fund_out(current, name=body.name, notes=body.notes)

    async def save_terms(self, key: str, year: int, body: FundTermsIn, actor: str, *, rules: bool) -> FundTermsOut:
        """What the fund is in ``year`` (spec §5): its reporting group, stored as the program families that pool funds
        under ``year``'s rules, its label, pays-last, aid form question and (``rules`` only) its side. Only ``year``
        changes: ``FundTermsService.write`` pins the later seasons that were inheriting. Done seasons stay editable
        (CSD-8). Refused under the lock, on the terms the season reads then: a camp-side fund without ``rules``, a side
        change without ``rules`` (403), and a by-request fund moved outside or given a group (422).

        A partial save changes only what it sends: a term absent from the body (side, incentive, pays-last, the aid
        form question) keeps the season's stored value, so it never flips a flag or moves ``changed_at``. Only a real
        group change rewrites the families. A body that leaves ``reporting_group`` out, or echoes the group
        the season's families read back as (``group_of``; None for families spanning several pools), keeps the stored
        families, however much narrower than the pool they are, and so moves no ``changed_at``. Judged under the lock,
        on the families the season holds then."""
        await self._fund(key)
        found = await self._grouping(year)
        sent = body.model_fields_set  # a term the body leaves out keeps what the season holds (None in TermsChange)
        regroup = "reporting_group" in sent
        families = _families(year, body.reporting_group, found) if regroup else None
        season = await current_season_year(self.repo.pb)

        def refuse(terms: FundTerms | None) -> None:
            side = terms.side if terms is not None else None
            if not rules and side == "camp":
                raise AidWriteForbiddenError(_CAMP_SIDE)
            if not rules and body.side is not None and body.side != side:
                raise AidWriteForbiddenError("Only finance changes which side a fund is on")
            if terms is not None and terms.by_request:
                if body.side == "outside":
                    raise FinancialAidValidationError(
                        "This fund pays for each request's own program, which only the camp's own aid does: "
                        "it stays on the camp's side"
                    )
                if body.reporting_group is not None:
                    raise FinancialAidValidationError(
                        "This fund pays for each request's own program: it has no reporting group"
                    )

        def change(terms: FundTerms | None) -> TermsChange:
            echoed = terms is not None and group_of(terms.program_families, found)[0] == body.reporting_group
            return TermsChange(
                side=body.side,
                program_families=None if echoed else families,
                incentive=body.incentive if "incentive" in sent else None,
                pays_last=body.pays_last if "pays_last" in sent else None,
                aid_form_question=body.aid_form_question if "aid_form_question" in sent else None,
            )

        terms = await FundTermsService(self.repo, clock=self._clock).write(
            key,
            year,
            change,
            reason=body.note or None,
            actor=actor,
            current_season=season,
            refuse=refuse,
        )
        return _terms_out(terms, year, found)

    async def archive_fund(self, key: str, body: FundStateIn, actor: str, *, rules: bool) -> FundOut:
        """Archive a fund: hidden from pickers, kept for history. Refused (409, nothing written) while any line it pays
        has money in the current season (FundInUseError counts them: live, non-zero postings whose description, after
        any reclassification, it pays), or while an open grant names it (GrantorInUseError, as before). Read, checked
        and committed under the current season's lock, so no line moves onto the fund between the count and the write
        from this process."""
        season = await current_season_year(self.repo.pb)
        async with season_lock(season):
            return await self._archive_fund(key, body, actor, season, rules=rules)

    async def _archive_fund(self, key: str, body: FundStateIn, actor: str, season: int, *, rules: bool) -> FundOut:
        current = await self._fund(key)
        if grantor_retired_at(current):
            raise GrantorStateError(f"{current.name} is already archived")
        await self._refuse_camp_side(key, season, rules=rules)
        sources, postings, open_grants = await asyncio.gather(
            self.repo.fetch_sources(),
            self.repo.fetch_postings(season),
            self.repo.fetch_open_commitments_naming(key),
        )
        payer_of = {str(s.description_key): str(getattr(s, "payer", "") or "") for s in sources}
        lines = sum(1 for p in postings if payer_of.get(effective_source_key(p)) == key and aid_dollars(p.amount))
        if lines:
            raise FundInUseError(str(current.name), lines=lines)
        if open_grants:
            raise GrantorInUseError(str(current.name), grants=len(open_grants))
        stamp = pb_stamp(self._clock())
        await self._set_retired_at(current, key, stamp, "archive", body.note, actor, season)
        return _fund_out(current, retired_at=stamp)

    async def restore_fund(self, key: str, body: FundStateIn, actor: str, *, rules: bool) -> FundOut:
        """Put an archived fund back in the pickers. Refused (409) when it isn't archived. Under the current season's
        lock, as archive is."""
        season = await current_season_year(self.repo.pb)
        async with season_lock(season):
            return await self._restore_fund(key, body, actor, season, rules=rules)

    async def _restore_fund(self, key: str, body: FundStateIn, actor: str, season: int, *, rules: bool) -> FundOut:
        current = await self._fund(key)
        if not grantor_retired_at(current):
            raise GrantorStateError(f"{current.name} isn't archived")
        await self._refuse_camp_side(key, season, rules=rules)
        await self._set_retired_at(current, key, "", "restore", body.note, actor, season)
        return _fund_out(current, retired_at="")

    async def _set_retired_at(
        self, current: Any, key: str, retired_at: str, log_action: str, note: str, actor: str, season: int
    ) -> None:
        write = AidWrite(
            collection=AID_GRANTORS,
            action="update",
            year=season,
            record_id=str(current.id),
            before={"retired_at": grantor_retired_at(current)},
            data={"retired_at": retired_at, **({"note": note} if note else {})},
            after={"retired_at": retired_at},
            log_action=log_action,
            entity_id=key,
        )
        await self._commit([write], actor=actor, reason=note)
