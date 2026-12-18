"""The season's facts, read and written as config rows (#3236) and the season's camp_sessions prices (#3048).

The aid application deadline is a `config` row beside the three registration dates: category `registration`,
subcategory the year, value "YYYY-MM-DD". It is written as the superuser client; PocketBase's rules refuse every
other writer, so the API is the only path. This repository never checks the lock (the service does), so a
carry-over script can write a locked season on purpose.
"""

from __future__ import annotations

import asyncio
from collections.abc import Sequence
from dataclasses import replace
from datetime import date
from decimal import Decimal
from typing import Any, Final

from api.constants.collections import LODGING_SESSION_STATUS, SESSION_LINEAGES
from api.services.financial_aid_decisions_repository import FinancialAidDecisionsRepository
from api.services.pb_read import pb_read
from api.utils.pb_filters import pb_escape
from api.utils.session_metrics import SUMMER_TEEN_TYPES, get_summer_window, is_summer_teen_session
from bunking.financial_aid.decisions.rounds import fold_rounds
from bunking.financial_aid.rules.season_facts import SeasonFacts, SessionPrice
from bunking.financial_aid.rules.validation import SessionRef
from bunking.session_fees import ag_fee_parents, inherit_ag_fees
from bunking.session_lineage import ROLE_DUPLICATE, ROLE_PLACEHOLDER

DEADLINE_KEY: Final = "aid_application_deadline"
_CATEGORY: Final = "registration"


def _filter(year: int) -> str:
    return (
        f'category = "{pb_escape(_CATEGORY)}" && subcategory = "{pb_escape(str(year))}" '
        f'&& config_key = "{pb_escape(DEADLINE_KEY)}"'
    )


_PRICE_FIELDS: Final = ("price", "family_rate_standard", "family_rate_infant")


def _stored(value: object) -> Decimal | None:
    """A stored 0 (PocketBase's default for an empty number) is blank, never a price of 0."""
    if not value:
        return None
    return Decimal(str(value))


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


def inherited_prices(prices: Sequence[SessionPrice], refs: Sequence[SessionRef]) -> list[SessionPrice]:
    """`prices` (every row of the season) with each AG session's three prices its parent's (`inherit_ag_fees`), its
    own stored ones ignored; an AG session with no parent, or an unpriced one, is blank. Order is kept."""
    parents = ag_fee_parents((r.cm_id, r.session_type, r.parent_id) for r in refs)
    inherited = inherit_ag_fees({p.cm_id: p for p in prices}, parents)
    return [
        replace(inherited[p.cm_id], cm_id=p.cm_id) if p.cm_id in inherited else SessionPrice(p.cm_id, None, None, None)
        for p in prices
    ]


class SeasonFactsRepository:
    def __init__(self, pb: Any) -> None:
        self.pb = pb

    async def _rows(self, year: int) -> list[Any]:
        rows: list[Any] = await pb_read(
            self.pb.collection("config").get_full_list, query_params={"filter": _filter(year)}
        )
        return rows

    async def fetch(self, year: int) -> SeasonFacts:
        """The season's facts: its deadline (no row, or a blank value, is no deadline) and the price of every
        camp_sessions row of the year, retired ones included (a request on a retired session still prices).

        Every pricing read hydrates with these, so an AG session's prices here are its parent's (`inherit_ag_fees`,
        owner 2026-12-18), its own stored ones ignored; with no parent, or an unpriced one, it is blank."""
        rows, sessions = await asyncio.gather(self._rows(year), self._session_rows(year))
        prices = inherited_prices(_prices_of(sessions), _refs_of(sessions))
        return SeasonFacts(year=year, application_deadline=_deadline(year, rows), prices={p.cm_id: p for p in prices})

    async def round_one_posted(self, year: int) -> bool:
        """Whether some request of the season has Round 1 posted, as the season's decision events fold (an
        undone post does not count)."""
        rounds = fold_rounds(await FinancialAidDecisionsRepository(self.pb).fetch_round_one_posting_events(year))
        return any(states.get(1) is not None and states[1].posted for states in rounds.values())

    async def write_deadline(self, year: int, day: date | None) -> None:
        """Set the deadline, or delete its row when `day` is None."""
        rows = await self._rows(year)
        collection = self.pb.collection("config")
        if day is None:
            for row in rows:
                await asyncio.to_thread(collection.delete, row.id)
            return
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
        """Every camp_sessions row of the year, retired ones included, by cm_id, as STORED: an AG row's own (ignored)
        prices included. Pricing reads `fetch`, which gives an AG session its parent's."""
        return _prices_of(await self._session_rows(year))

    async def fetch_holder_cm_ids(self, year: int) -> frozenset[int]:
        """The year's holder sessions: they never take a price and Manage › Registration never lists them.

        A session is a holder in a season when the lineage file marks it `placeholder` or `duplicate` for that
        season, or, with no row of its own that season, when last season's session with the same CampMinder id and
        the same session type was a placeholder (owner, round 5 on #3549: "agreed w the carryforward"). It chains: a
        placeholder marked once stays one each season CampMinder keeps the id and type, until a row of its own says
        otherwise. A `duplicate` marks its own season only: it is a second copy that season, and CampMinder reuses
        the id for the real session the next, so carrying it would hide a running session.

        A failed read raises (the GET answers an error): a silent empty set would show every holder as a session
        that needs a price."""
        rows = await pb_read(
            self.pb.collection(SESSION_LINEAGES).get_full_list,
            query_params={"filter": f"year <= {int(year)}"},
        )
        own: dict[int, dict[int, str]] = {}
        for r in rows:
            own.setdefault(int(r.year), {})[int(r.session_cm_id)] = str(r.role)
        placeholders = {
            y: {cm_id for cm_id, role in by_id.items() if role == ROLE_PLACEHOLDER} for y, by_id in own.items()
        }
        first = min((y for y, ids in placeholders.items() if ids), default=year)
        types: dict[int, dict[int, str]] = {}
        if first < year:
            sessions = await pb_read(
                self.pb.collection("camp_sessions").get_full_list,
                query_params={"filter": f"year >= {int(first)} && year <= {int(year)}"},
            )
            for r in sessions:
                types.setdefault(int(r.year), {})[int(r.cm_id)] = str(getattr(r, "session_type", "") or "")
        carrying: set[int] = set()
        for y in range(first, year + 1):
            this_types = types.get(y, {})
            last_types = types.get(y - 1, {})
            carried = {
                cm_id
                for cm_id in carrying
                if cm_id not in own.get(y, {}) and cm_id in this_types and this_types[cm_id] == last_types.get(cm_id)
            }
            carrying = placeholders.get(y, set()) | carried
        duplicates = {cm_id for cm_id, role in own.get(year, {}).items() if role == ROLE_DUPLICATE}
        return frozenset(carrying | duplicates)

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
        """Each camp_sessions row's type, parent and retirement by cm_id: what `_check` reads for session types."""
        return _refs_of(await self._session_rows(year))

    async def write_prices(self, year: int, prices: Sequence[SessionPrice]) -> None:
        """Write only the three price fields on each named row (blank is stored as 0). Never checks the lock or
        the rows: the service does."""
        by_cm_id = {int(r.cm_id): r for r in await self._session_rows(year)}
        collection = self.pb.collection("camp_sessions")
        for row in prices:
            payload = {name: float(getattr(row, name) or 0) for name in _PRICE_FIELDS}
            await asyncio.to_thread(collection.update, by_cm_id[row.cm_id].id, payload)
