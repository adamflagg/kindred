"""Owner ruling OD-08 = (a), "the mix": a record CampMinder stopped returning is kept and stamped `retired_at`, and it is
MARKED where staff read what happened -- detail pages, history, past-season lists -- with "Not in CM since
<date>". The API passes `retired_at` through as stored ('' while live); the screens write the words. No count moves.

Fictional only (tests/CLAUDE.md). The household page reuses that page's own fakes: the Johnson family (1000001) applied
for Emma (1000011); the Garcia household (1000002) pays half of Emma's request; the Chen household (1000004) is linked
into the Johnsons' family."""

from __future__ import annotations

from collections.abc import Collection
from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any

import pytest

from api.schemas.financial_aid_household_page import HouseholdPageResponse
from api.schemas.metrics import DrilldownAttendee, DrilldownSession
from api.services.drilldown_service import DrilldownService
from api.services.financial_aid_household_page import HouseholdPageService
from tests.unit.api.services.decisions_fakes import T0, FakeRules, approved
from tests.unit.api.services.financial_aid_fakes import YEAR
from tests.unit.api.services.test_drilldown_lists_pr6 import MAIN, Person, _att, _repo
from tests.unit.api.services.test_financial_aid_household_page import (
    EMMA,
    GARCIA,
    JOHNSON,
    LINKED,
    _Casework,
    _family,
    _Grants,
    _History,
    _Ledger,
    _today_is_after_the_fictional_dates,  # noqa: F401 - the page's autouse fixture: its dates read as past
)

HOUSEHOLD_GONE = "2027-11-03 02:00:00.000Z"
PERSON_GONE = "2027-11-04 02:00:00.000Z"
EMMA_CM, ADULT_CM = 1000011, 1000015


def _retire(row: Any, when: str) -> Any:
    return SimpleNamespace(**{**vars(row), "retired_at": when})


class _RetiredLedger(_Ledger):
    """The Johnson household and its Adult 1 (Pat, 1000015) retired, Emma retired, the linked Chens retired; the
    Garcias live. Every other row is the page's own fixture, read with no `retired_at` at all (a live row)."""

    def __init__(self, *, johnson: str = HOUSEHOLD_GONE, emma: str = PERSON_GONE) -> None:
        super().__init__()
        self.johnson, self.emma = johnson, emma

    async def fetch_households(self, year: int, cm_ids: Collection[int], *, adults: bool = False) -> list[Any]:
        out = []
        for row in await super().fetch_households(year, cm_ids, adults=adults):
            if row.cm_id == JOHNSON:
                row = _retire(row, self.johnson)
                row.aid_adults = [{"cm_id": ADULT_CM, "first": "Pat", "last": "Johnson", "role": 1}]
            elif row.cm_id == LINKED:
                row = _retire(row, HOUSEHOLD_GONE)
            out.append(row)
        return out

    async def fetch_persons(self, year: int, cm_ids: Collection[int]) -> list[Any]:
        people = [_retire(p, self.emma) for p in await super().fetch_persons(year, cm_ids)]
        adult = SimpleNamespace(
            cm_id=ADULT_CM, first_name="Pat", preferred_name="", last_name="Johnson", household_id=JOHNSON,
            retired_at=PERSON_GONE,
        )  # fmt: skip
        return [*people, *([adult] if ADULT_CM in cm_ids else [])]


def _grants() -> _Grants:
    grants = _Grants()
    first, *rest = grants.read_out.grants
    named = first.model_copy(update={"person_cm_id": EMMA_CM, "camper_name": "Emma Johnson"})
    grants.read_out = grants.read_out.model_copy(update={"grants": [named, *rest]})
    return grants


async def _page(ledger: _Ledger) -> HouseholdPageResponse:
    store = _family()
    return await HouseholdPageService(
        store=store,
        pricing=FakeRules(approved()),
        grants=_grants(),
        casework=_Casework(store),
        ledger=ledger,
        history=_History(),
        clock=lambda: T0,
    ).read(YEAR, JOHNSON)


# --- the Camperships household page --------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_each_household_card_carries_its_households_retired_at() -> None:
    page = await _page(_RetiredLedger())
    assert {c.household_cm_id: c.retired_at for c in page.households} == {JOHNSON: HOUSEHOLD_GONE, GARCIA: ""}


@pytest.mark.asyncio
async def test_each_linked_household_row_carries_its_households_retired_at() -> None:
    page = await _page(_RetiredLedger())
    assert {ln.household_cm_id: ln.retired_at for ln in page.links} == {JOHNSON: HOUSEHOLD_GONE, LINKED: HOUSEHOLD_GONE}


@pytest.mark.asyncio
async def test_a_request_card_carries_its_campers_retired_at() -> None:
    page = await _page(_RetiredLedger())
    by_request = {r.row.request_id: r.camper_retired_at for r in page.requests}
    assert by_request[EMMA] == PERSON_GONE
    assert set(by_request.values()) <= {PERSON_GONE, ""}


@pytest.mark.asyncio
async def test_an_adult_campminder_names_carries_their_retired_at() -> None:
    page = await _page(_RetiredLedger())
    (johnson,) = [c for c in page.households if c.household_cm_id == JOHNSON]
    assert [(a.cm_id, a.retired_at) for a in johnson.adults_by_role] == [(ADULT_CM, PERSON_GONE)]


@pytest.mark.asyncio
async def test_a_form_owner_carries_their_retired_at() -> None:
    page = await _page(_RetiredLedger())
    owners = {p.person_cm_id: p.retired_at for i in page.incomes for p in i.form_people}
    assert owners[EMMA_CM] == PERSON_GONE


@pytest.mark.asyncio
async def test_a_grant_row_naming_a_camper_carries_the_campers_retired_at() -> None:
    page = await _page(_RetiredLedger())
    assert [(g.person_cm_id, g.camper_retired_at) for g in page.grants] == [(EMMA_CM, PERSON_GONE)]


@pytest.mark.asyncio
async def test_live_records_read_blank() -> None:
    page = await _page(_RetiredLedger(johnson="", emma=""))
    assert {c.retired_at for c in page.households} == {""}
    assert {r.camper_retired_at for r in page.requests} == {""}


@pytest.mark.asyncio
async def test_the_history_ends_with_the_night_the_household_went_missing() -> None:
    """The mock's last, italic system line: "Household no longer in CampMinder · Nov 3, 2027"."""
    page = await _page(_RetiredLedger())
    *earlier, last = page.history
    assert (last.at, last.action, last.entity, last.entity_id, last.actor, last.request_id) == (
        datetime(2027, 11, 3, 2, tzinfo=UTC),
        "retired",
        "households",
        str(JOHNSON),
        "system:campminder",
        None,
    )
    assert (last.before, last.after, last.reason) == (None, None, "")
    assert len(earlier) == len((await _page(_RetiredLedger(johnson=""))).history)


@pytest.mark.asyncio
async def test_the_retired_line_sits_in_time_order_among_the_logs_lines() -> None:
    page = await _page(_RetiredLedger(johnson="2027-01-06 00:00:00.000Z"))
    assert [h.at for h in page.history] == sorted(h.at for h in page.history)
    assert [h.entity for h in page.history].index("households") == 2  # after Jan 5's two intake lines


@pytest.mark.asyncio
async def test_a_live_household_has_no_retired_line() -> None:
    page = await _page(_RetiredLedger(johnson=""))
    assert all(h.actor != "system:campminder" for h in page.history)


# --- Analytics drill-downs ------------------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_a_drilldown_row_carries_its_persons_retired_at_and_the_count_does_not_move() -> None:
    gone, live = Person(1), Person(2)
    gone.retired_at = PERSON_GONE  # type: ignore[attr-defined]
    service = DrilldownService(_repo({"enrolled": [_att(1, MAIN), _att(2, MAIN)]}, {1: gone, 2: live}))
    rows = await service.get_attendees_for_breakdown(YEAR, "status", "enrolled", status_filter=["enrolled"])
    assert sorted((r.person_id, r.retired_at) for r in rows) == [(1, PERSON_GONE), (2, "")]


def test_a_drilldown_session_has_no_retired_stamp() -> None:
    """The drill-down rows wear no chip (owner, 2026-12-08: "i dont think we need the chip on ... the drilldown
    modal"), so a session entry carries no `retired_at`. The person's stays: the CSV's "No longer in CampMinder since"
    column is data, not a chip."""
    assert "retired_at" not in DrilldownSession.model_fields
    assert "retired_at" in DrilldownAttendee.model_fields


def _log_line(at: datetime, entity: str, operation_id: str) -> Any:
    from api.schemas.financial_aid_household_page import HistoryEntryOut

    return HistoryEntryOut(
        at=at,
        action="correct",
        entity=entity,
        entity_id="x",
        request_id="r1",
        actor="staff",
        reason="",
        operation_id=operation_id,
        before=None,
        after=None,
    )


def test_the_retired_line_never_splits_one_operations_rows() -> None:
    """The screen reads adjacent rows of one operation as ONE line. A retired line inserted between two of them would
    print that operation twice, so it waits until the operation's rows end."""
    from api.services.financial_aid_household_page import with_retired_lines

    first = _log_line(datetime(2027, 11, 3, 1, tzinfo=UTC), "aid_payer_shares", "op-1")
    second = _log_line(datetime(2027, 11, 3, 3, tzinfo=UTC), "aid_payer_shares", "op-1")
    later = _log_line(datetime(2027, 11, 4, tzinfo=UTC), "aid_payer_shares", "op-2")
    household = SimpleNamespace(cm_id=JOHNSON, retired_at="2027-11-03 02:00:00.000Z")

    out = with_retired_lines([first, second, later], [household])

    assert [e.entity if e.action != "retired" else "retired" for e in out] == [
        "aid_payer_shares",
        "aid_payer_shares",
        "retired",
        "aid_payer_shares",
    ]


@pytest.mark.parametrize("scope_order", ["earlier_first", "later_first"])
def test_two_retired_lines_behind_one_operation_keep_their_time_order(scope_order: str) -> None:
    """Two households retiring inside one operation's span both wait for its rows to end, and still read in the order
    they retired, whatever order the page's scope lists the households in."""
    from api.services.financial_aid_household_page import with_retired_lines

    first = _log_line(datetime(2027, 11, 3, 1, tzinfo=UTC), "aid_payer_shares", "op-1")
    second = _log_line(datetime(2027, 11, 3, 4, tzinfo=UTC), "aid_payer_shares", "op-1")
    earlier = SimpleNamespace(cm_id=JOHNSON, retired_at="2027-11-03 02:00:00.000Z")
    later = SimpleNamespace(cm_id=GARCIA, retired_at="2027-11-03 03:00:00.000Z")
    households = [earlier, later] if scope_order == "earlier_first" else [later, earlier]

    out = with_retired_lines([first, second], households)

    assert [(e.action, e.entity_id) for e in out] == [
        ("correct", "x"),
        ("correct", "x"),
        ("retired", str(JOHNSON)),
        ("retired", str(GARCIA)),
    ]
