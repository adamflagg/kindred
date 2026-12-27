"""The season's facts, read and written as config rows (#3236) and the season's camp_sessions prices (#3048).

The aid application deadline is a `config` row beside the three registration dates: category `registration`,
subcategory the year, value "YYYY-MM-DD". PocketBase's rules refuse every person's own write, so the API is the only
path. This repository never checks the lock (the service does), so a carry-over script can write a locked season on
purpose.

A person's save goes through PocketBase's own route (`pocketbase/seasonfacts`), which writes it and its Audit Log row
in one transaction. A script names no `Editor` and writes the records directly, logged as nobody's.
"""

from __future__ import annotations

import asyncio
from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import date
from decimal import Decimal
from typing import Any, Final

from api.constants.collections import LODGING_SESSION_STATUS, SESSION_LINEAGES
from api.services.financial_aid_decisions_repository import FinancialAidDecisionsRepository
from api.services.pb_read import pb_read
from api.utils.pb_filters import pb_escape
from api.utils.session_metrics import SUMMER_TEEN_TYPES, get_summer_window, is_summer_teen_session
from bunking.financial_aid.decisions.rounds import fold_rounds, only_a_match
from bunking.financial_aid.rules.season_facts import SeasonFacts, SessionPrice
from bunking.financial_aid.rules.validation import SessionRef
from bunking.session_fees import (
    FeeSession,
    adult_reg_weekends,
    ag_fee_parents,
    inherit_ag_fees,
    inherit_weekend_fees,
)
from bunking.session_lineage import ROLE_PLACEHOLDER
from bunking.session_lineage_edits import holder_ids

DEADLINE_KEY: Final = "aid_application_deadline"
_CATEGORY: Final = "registration"


def _filter(year: int) -> str:
    return (
        f'category = "{pb_escape(_CATEGORY)}" && subcategory = "{pb_escape(str(year))}" '
        f'&& config_key = "{pb_escape(DEADLINE_KEY)}"'
    )


# PocketBase's routes for a person's save, open to Kindred's service account only.
_DEADLINE_ROUTE: Final = "/api/custom/season-facts/aid-deadline"
_PRICES_ROUTE: Final = "/api/custom/season-facts/session-prices"

_PRICE_FIELDS: Final = ("price", "family_rate_standard", "family_rate_infant")


def _stored(value: object) -> Decimal | None:
    """A stored 0 (PocketBase's default for an empty number) is blank, never a price of 0."""
    if not value:
        return None
    return Decimal(str(value))


def dollars(value: Decimal | None) -> float | None:
    return None if value is None else float(value)


class SeasonFactsCorruptError(Exception):
    """The stored deadline is not a YYYY-MM-DD string. Never read as "no deadline": that would price against nothing."""

    def __init__(self, year: int, raw: object) -> None:
        super().__init__(
            f"The {DEADLINE_KEY} stored for {year} is {raw!r}, not a YYYY-MM-DD date; fix or delete the config row"
        )
        self.year = year
        self.raw = raw


def _deadline(year: int, rows: list[Any]) -> date | None:
    value = getattr(rows[0], "value", None) if rows else None
    if not value:
        return None
    try:
        if not isinstance(value, str):
            raise TypeError(type(value).__name__)
        return date.fromisoformat(value)
    except (TypeError, ValueError) as exc:
        raise SeasonFactsCorruptError(year, value) from exc


def _prices_of(rows: list[Any]) -> list[SessionPrice]:
    return [
        SessionPrice(
            cm_id=int(r.cm_id),
            price=_stored(getattr(r, "price", 0)),
            family_rate_standard=_stored(getattr(r, "family_rate_standard", 0)),
            family_rate_infant=_stored(getattr(r, "family_rate_infant", 0)),
        )
        for r in sorted(rows, key=lambda r: int(r.cm_id))
    ]


def _refs_of(rows: list[Any]) -> list[SessionRef]:
    return [
        SessionRef(
            cm_id=int(r.cm_id),
            session_type=str(getattr(r, "session_type", "") or "") or None,
            name=str(getattr(r, "name", "") or "") or None,
            parent_id=int(getattr(r, "parent_id", 0) or 0) or None,
            retired_at=str(getattr(r, "retired_at", "") or "") or None,
        )
        for r in sorted(rows, key=lambda r: int(r.cm_id))
    ]


def paired_adult_regs(refs: Sequence[SessionRef], holders: Collection[int] = ()) -> dict[int, int]:
    """Each Adult Reg that pays its Family Camp weekend's fee, and that weekend (`adult_reg_weekends`)."""
    return adult_reg_weekends(
        (FeeSession(r.cm_id, r.session_type, r.parent_id, retired=bool(r.retired_at)) for r in refs), holders
    )


def inherited_prices(
    prices: Sequence[SessionPrice], refs: Sequence[SessionRef], adult_regs: Mapping[int, int]
) -> list[SessionPrice]:
    """`prices` (every row of the season) with the fees that are another session's (`bunking.session_fees`) in place of
    the ones stored. An AG session holds its parent's three prices; with no parent, or an unpriced one, it is blank. An
    Adult Reg in `adult_regs` (`paired_adult_regs`) holds one price, its weekend's fee per adult, or is blank. Order is
    kept."""
    stored = {p.cm_id: p for p in prices}
    per_adult = {
        p.cm_id: SessionPrice(p.cm_id, p.family_rate_standard, None, None)
        for p in prices
        if p.family_rate_standard is not None
    }
    parents = ag_fee_parents((r.cm_id, r.session_type, r.parent_id) for r in refs)
    inherited = inherit_weekend_fees(inherit_ag_fees(stored, parents), adult_regs, per_adult)
    return [
        replace(inherited[p.cm_id], cm_id=p.cm_id) if p.cm_id in inherited else SessionPrice(p.cm_id, None, None, None)
        for p in prices
    ]


@dataclass(frozen=True)
class Editor:
    """The person saving a season fact, as the Audit Log names them. `email` is the account's own: an admin previewing
    as another role is still the admin."""

    email: str
    ip: str


class SeasonFactsRepository:
    def __init__(self, pb: Any, editor: Editor | None = None) -> None:
        self.pb = pb
        self._editor = editor

    async def _save_as(self, editor: Editor, route: str, year: int, facts: dict[str, Any]) -> None:
        request = {
            "method": "POST",
            "body": {"year": year, "by": editor.email} | facts,
            "headers": {"X-Real-IP": editor.ip},  # what PocketBase logs as the address, as Caddy sends it
        }
        await asyncio.to_thread(self.pb.send, route, request)

    async def _rows(self, year: int) -> list[Any]:
        rows: list[Any] = await pb_read(
            self.pb.collection("config").get_full_list, query_params={"filter": _filter(year)}
        )
        return rows

    async def fetch(self, year: int) -> SeasonFacts:
        """The season's facts: its deadline (no row, or a blank value, is no deadline) and the price of every
        camp_sessions row of the year, retired ones included (a request on a retired session still prices).

        Every pricing read hydrates with these, so an AG session's prices here are its parent's (owner 2026-12-18) and
        an Adult Reg's its weekend's (2026-12-23), their own stored ones ignored (`inherited_prices`)."""
        rows, sessions = await asyncio.gather(self._rows(year), self._session_rows(year))
        refs = _refs_of(sessions)
        prices = inherited_prices(_prices_of(sessions), refs, await self._paired_adult_regs(year, refs))
        return SeasonFacts(year=year, application_deadline=_deadline(year, rows), prices={p.cm_id: p for p in prices})

    async def _paired_adult_regs(self, year: int, refs: Sequence[SessionRef]) -> dict[int, int]:
        """`paired_adult_regs`, reading the season's holders only when there is a pair for one to break."""
        if not paired_adult_regs(refs):
            return {}
        return paired_adult_regs(refs, await self.fetch_holder_cm_ids(year))

    async def fetch_inheriting_cm_ids(self, year: int) -> frozenset[int]:
        """The sessions whose fee is another's, so none is ever written on them: the AG ones and the paired Adult Regs."""
        refs = await self.fetch_session_refs(year)
        ag = ag_fee_parents((r.cm_id, r.session_type, r.parent_id) for r in refs)
        return frozenset(ag) | frozenset(await self._paired_adult_regs(year, refs))

    async def round_one_posted(self, year: int) -> bool:
        """Whether the camp's own Round 1 has posted for some request of the season, as its decision events fold (an
        undone post does not count). A Round 1 that is only the camp's match on an outside grant does not count: grants
        reach CampMinder months before the camp's aid does (owner, 2026-12-23)."""
        rounds = fold_rounds(await FinancialAidDecisionsRepository(self.pb).fetch_round_one_posting_events(year))
        return any(
            first.posted and not only_a_match(first)
            for states in rounds.values()
            if (first := states.get(1)) is not None
        )

    async def write_deadline(self, year: int, day: date | None) -> None:
        """Set the deadline, or delete its row when `day` is None."""
        if self._editor is not None:
            await self._save_as(
                self._editor, _DEADLINE_ROUTE, year, {"deadline": None if day is None else day.isoformat()}
            )
            return
        rows = await self._rows(year)
        collection = self.pb.collection("config")
        if day is None:
            for row in rows:
                await asyncio.to_thread(collection.delete, row.id)
            return
        # pocketbase/seasonfacts builds the same row for a person's first deadline; change both together.
        payload = {
            "category": _CATEGORY,
            "subcategory": str(year),
            "config_key": DEADLINE_KEY,
            "value": day.isoformat(),
            "metadata": {
                "business_category": _CATEGORY,
                "component_type": "date",
                "friendly_name": "Aid Application Deadline",
                "source": "default_config",
            },
            "description": "Last day a family may apply for aid",
        }
        if rows:
            await asyncio.to_thread(collection.update, rows[0].id, payload)
        else:
            await asyncio.to_thread(collection.create, payload)

    async def _session_rows(self, year: int) -> list[Any]:
        rows: list[Any] = await pb_read(
            self.pb.collection("camp_sessions").get_full_list, query_params={"filter": f"year = {int(year)}"}
        )
        return rows

    async def fetch_prices(self, year: int) -> list[SessionPrice]:
        """Every camp_sessions row of the year, retired ones included, by cm_id, as STORED: the ignored prices of
        an AG row and of a paired Adult Reg included. Pricing reads `fetch`, which gives each the fee it pays."""
        return _prices_of(await self._session_rows(year))

    async def fetch_holder_cm_ids(self, year: int) -> frozenset[int]:
        """The year's holder sessions: they never take a price and Manage › Registration never lists them.

        The rule, carry-forward included, is `holder_ids`. This reads what it needs.

        A failed read raises (the GET answers an error): a silent empty set would show every holder as a session
        that needs a price."""
        rows = await pb_read(
            self.pb.collection(SESSION_LINEAGES).get_full_list,
            query_params={"filter": f"year <= {int(year)}"},
        )
        first = min((int(r.year) for r in rows if str(r.role) == ROLE_PLACEHOLDER), default=year)
        sessions: list[Any] = []
        if first < year:
            sessions = await pb_read(
                self.pb.collection("camp_sessions").get_full_list,
                query_params={"filter": f"year >= {int(first)} && year <= {int(year)}"},
            )
        return holder_ids(rows, sessions, year)

    async def fetch_cancelled_cm_ids(self, year: int) -> frozenset[int]:
        """The year's sessions the lodging board marked cancelled (`lodging_session_status`; no row means running).

        A failed read raises (the GET answers an error): a silent empty set would offer a cancelled weekend's fees."""
        rows = await pb_read(
            self.pb.collection(LODGING_SESSION_STATUS).get_full_list,
            query_params={"filter": f'year = {int(year)} && status = "cancelled"'},
        )
        return frozenset(int(r.session_cm_id) for r in rows)

    async def fetch_session_types(self, year: int) -> dict[int, str]:
        """Each camp_sessions row's session_type by cm_id (the carry-over expands a teen program's fee over these).

        A teen session outside the summer window (a fall Family Camp CIT, say) is left out: the budget's teen
        program is the summer one, gated on the main-camp window as the forecast and Manage › Registration gate it."""
        rows = await self._session_rows(year)
        window = get_summer_window({int(r.cm_id): r for r in rows})
        return {
            int(r.cm_id): str(getattr(r, "session_type", "") or "")
            for r in rows
            if getattr(r, "session_type", None) not in SUMMER_TEEN_TYPES or is_summer_teen_session(r, window)
        }

    async def fetch_session_refs(self, year: int) -> list[SessionRef]:
        """Each camp_sessions row's type, parent and retirement by cm_id: what `_check` and the inherited fees read."""
        return _refs_of(await self._session_rows(year))

    async def write_prices(self, year: int, prices: Sequence[SessionPrice]) -> None:
        """Write only the three price fields on each named row (blank is stored as 0). Never checks the lock or
        the rows: the service does."""
        if self._editor is not None:
            rows = [{"cm_id": p.cm_id} | {name: dollars(getattr(p, name)) for name in _PRICE_FIELDS} for p in prices]
            await self._save_as(self._editor, _PRICES_ROUTE, year, {"prices": rows})
            return
        by_cm_id = {int(r.cm_id): r for r in await self._session_rows(year)}
        collection = self.pb.collection("camp_sessions")
        for row in prices:
            payload = {name: float(getattr(row, name) or 0) for name in _PRICE_FIELDS}
            await asyncio.to_thread(collection.update, by_cm_id[row.cm_id].id, payload)
