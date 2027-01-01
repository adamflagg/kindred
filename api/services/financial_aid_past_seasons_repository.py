"""PocketBase reads behind a family's past seasons (kindred#3526). READ-ONLY.

Every read but the sessions' is filtered to the one family and covers all its seasons at once, so a page view costs a
handful of small reads, however many seasons it shows. A blank id is never asked for: a filter with nobody in it would
be the whole table.
"""

from __future__ import annotations

import asyncio
from collections.abc import Collection
from decimal import Decimal
from typing import Any, Final

from api.constants.collections import (
    AID_HOUSEHOLD_LINKS,
    AID_POSTINGS,
    AID_REPORTED_RECIPIENTS,
    ATTENDEES,
    CAMP_SESSIONS,
    FINANCIAL_AID_APPLICATIONS,
    FINANCIAL_TRANSACTIONS,
    PERSONS,
    SESSION_LINEAGES,
)
from api.constants.filters import ACTIVE_ENROLLED_FILTER
from api.services.financial_aid_past_fees import FeeLine
from api.services.financial_aid_past_seasons_service import (
    AskRow,
    FamilyRows,
    FeeRow,
    PersonRow,
    RegistrationRow,
    SessionsAndLineages,
)
from api.services.financial_aid_reported_recipients_repository import recipient_from_record
from api.services.financial_aid_repository import FinancialAidRepository, chunk_filter_terms
from api.services.lodging_repository import STABLE_SORT
from api.utils.cancelled import RUNNING_SIGN_UPS_FILTER
from api.utils.retired import LIVE_FILTER
from bunking.financial_aid.payer import PayerIndex
from bunking.households.family_name import called_name

_SESSION_FIELDS: Final = "id,year,cm_id,name,session_type,start_date,end_date,parent_id,retired_at,cancelled_at"
_CENT: Final = Decimal("0.01")


def _seasons(first: int, last: int) -> str:
    return f"year >= {int(first)} && year <= {int(last)}"


def _dollars(value: Any) -> Decimal:
    return Decimal(str(value or 0)).quantize(_CENT)


def _registration(row: Any) -> RegistrationRow | None:
    session = (getattr(row, "expand", None) or {}).get("session")
    if session is None:
        return None
    return RegistrationRow(int(row.year), int(row.person_id), int(session.cm_id))


def _fee(row: Any) -> FeeRow:
    return FeeRow(
        int(row.year),
        FeeLine(
            int(row.household_cm_id or 0),
            int(row.person_cm_id or 0),
            int(row.session_cm_id or 0),
            str(row.description or ""),
            _dollars(row.amount),
            float(row.quantity or 0),
        ),
    )


def _ask(row: Any) -> AskRow:
    return AskRow(
        int(row.year),
        int(row.person_id),
        summer=_dollars(row.summer_amount_requested),
        family_camp=_dollars(row.fc_amount_requested),
        bmitzvah=_dollars(row.tbm_amount_requested),
    )


def _person(row: Any) -> PersonRow:
    return PersonRow(
        int(row.year),
        int(row.cm_id),
        int(row.household_id or 0),
        called_name(row.first_name, row.preferred_name, row.last_name),
        str(row.last_name or "").strip(),
        str(row.birthdate or ""),
    )


class PastSeasonsRepository:
    def __init__(self, pb: Any) -> None:
        self._aid = FinancialAidRepository(pb)

    async def _of(
        self, collection: str, base: str, ids: list[tuple[str, Collection[int]]], extra: dict[str, Any] | None = None
    ) -> list[Any]:
        """The rows matching `base` with any of `ids` (a field and its CampMinder ids), each row once."""
        terms = [f"{field} = {int(i)}" for field, wanted in ids for i in sorted(set(wanted)) if int(i) > 0]
        rows = await asyncio.gather(
            *(
                self._aid._page(
                    collection, {"filter": f"{base} && ({' || '.join(chunk)})", "sort": STABLE_SORT, **(extra or {})}
                )
                for chunk in chunk_filter_terms(len(base), terms)
            )
        )
        return list({str(r.id): r for chunk in rows for r in chunk}.values())

    async def links(self, first: int, last: int) -> list[Any]:
        """Every family's: who is linked to whom isn't known until they are read."""
        fields = "id,year,household_cm_id,family_key,excluded"
        query = {"filter": _seasons(first, last), "fields": fields, "sort": STABLE_SORT}
        return await self._aid._page(AID_HOUSEHOLD_LINKS, query)

    async def payer_index(self) -> PayerIndex:
        return await self._aid.fetch_payer_index()

    async def postings(self, first: int, last: int, households: Collection[int]) -> list[Any]:
        base = f"{_seasons(first, last)} && is_reversed = false"
        return await self._of(AID_POSTINGS, base, [("household_cm_id", households)])

    async def people(
        self, first: int, last: int, households: Collection[int], persons: Collection[int]
    ) -> list[PersonRow]:
        fields = "id,year,cm_id,household_id,first_name,preferred_name,last_name,birthdate"
        ids = [("household_id", households), ("cm_id", persons)]
        return [_person(r) for r in await self._of(PERSONS, _seasons(first, last), ids, {"fields": fields})]

    async def family(self, first: int, last: int, households: Collection[int], persons: Collection[int]) -> FamilyRows:
        seasons = _seasons(first, last)
        registrations, fees, asks, sheet = await asyncio.gather(
            self._of(
                ATTENDEES,
                f"{seasons} && {ACTIVE_ENROLLED_FILTER} && {LIVE_FILTER} && {RUNNING_SIGN_UPS_FILTER}",
                [("person_id", persons)],
                {"expand": "session", "fields": "id,year,person_id,expand.session.cm_id"},
            ),
            self._of(
                FINANCIAL_TRANSACTIONS,
                f"{seasons} && is_reversed = false && amount > 0",
                [("household_cm_id", households), ("person_cm_id", persons)],
                {"fields": "id,year,household_cm_id,person_cm_id,session_cm_id,description,amount,quantity"},
            ),
            self._of(
                FINANCIAL_AID_APPLICATIONS,
                seasons,
                [("person_id", persons)],
                {"fields": "id,year,person_id,summer_amount_requested,fc_amount_requested,tbm_amount_requested"},
            ),
            self._of(AID_REPORTED_RECIPIENTS, seasons, [("person_cm_id", persons)]),
        )
        return FamilyRows(
            [found for r in registrations if (found := _registration(r)) is not None],
            [_fee(r) for r in fees],
            [_ask(r) for r in asks],
            [recipient_from_record(r).recipient for r in sheet],
        )

    async def sessions(self) -> SessionsAndLineages:
        """Every season's: the lineage rule walks back through earlier ones (session_lineage_loader)."""
        sessions, lineages = await asyncio.gather(
            self._aid._page(CAMP_SESSIONS, {"fields": _SESSION_FIELDS, "sort": STABLE_SORT}),
            self._aid._page(SESSION_LINEAGES, {"sort": STABLE_SORT}),
        )
        return SessionsAndLineages(sessions, lineages)
