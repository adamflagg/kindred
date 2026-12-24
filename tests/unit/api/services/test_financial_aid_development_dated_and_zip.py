"""Development's dated columns and ZIP codes (Reports back end, Part C; clean spec §9.4; D67, D90), with real
pricing over the fictional season (decisions_fakes): Emma's Round 1 posted at 1,500 on March 9 2027; a regional
grant of 500 on her, posted February 10. The clock is April 1 2027. Fictional only."""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import replace
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

import pytest

from api.constants.collections import AID_REQUESTS
from api.schemas.financial_aid_reports import DatedColumn
from api.services.financial_aid_decisions_service import Season
from api.services.financial_aid_development_repository import PersonRecord
from api.services.financial_aid_development_service import FinancialAidDevelopmentService
from api.services.financial_aid_grants_register import RegisterRow
from api.services.financial_aid_reports_service import ReportsRefusedError
from bunking.financial_aid.reports.zips import NO_ZIP, HouseholdAddress
from tests.unit.api.services.decisions_fakes import (
    FakeDecisionsStore,
    FakeRules,
    approved,
    grant_row,
    log_seeded,
    log_update,
    seed_request,
)
from tests.unit.api.services.development_fakes import FakeDevelopmentStore, went
from tests.unit.api.services.financial_aid_fakes import YEAR, intake_rules
from tests.unit.api.services.reports_fakes import LIAM as LIAM_REQUEST
from tests.unit.api.services.reports_fakes import FakeReportsStore, posted, report_season
from tests.unit.bunking.financial_aid.fixtures import with_lever

pytestmark = pytest.mark.asyncio

NOW = datetime(2027, 4, 1, 17, 0, tzinfo=UTC)
EMMA, LIAM = 1000011, 1000021
MATCH_ONLY = "reqliammatch001"  # a request CampMinder's match line made, before Liam's form came
DEVELOPMENT = "development@example.com"


def _development(**change: Any) -> FakeDevelopmentStore:
    store = FakeDevelopmentStore(
        registrations=[went(EMMA, 1000001, registered_on=date(2026, 11, 20)), went(LIAM, 1000002)],
        people=[PersonRecord(EMMA, 1000001, None, "Girl/woman", ""), PersonRecord(LIAM, 1000002, None, "", "")],
        homes={1000001: HouseholdAddress("94000", "US"), 1000002: HouseholdAddress("", "US")},
    )
    for key, value in change.items():
        setattr(store, key, value)
    return store


def _service(
    development: FakeDevelopmentStore,
    store: FakeDecisionsStore | None = None,
    rules: Any = None,
    more_grants: Sequence[RegisterRow] = (),
) -> FinancialAidDevelopmentService:
    async def rows(year: int) -> Sequence[RegisterRow]:
        return [grant_row("reqemma00000001", "500"), *more_grants] if year == YEAR else []

    return FinancialAidDevelopmentService(
        store or report_season(),
        FakeRules(approved(rules or intake_rules())),
        rows,
        development,
        FakeReportsStore(),
        clock=lambda: NOW,
    )


def _values(out: Any, key: str, group: str | None = "camp_pool") -> list[float | None]:
    values: list[float | None] = next(r.values for r in out.rows if r.key == key and r.group == group)
    return values


async def test_a_dated_column_reads_the_season_as_it_stood_that_day() -> None:
    """§9.4: "a query over dated records, never a frozen copy". On March 5 only the February grant was money."""
    development = _development()
    out = await _service(development).development(YEAR, column=DatedColumn(season=YEAR, as_of=date(2027, 3, 5)))
    assert [(c.season, c.basis, c.as_of, c.label) for c in out.columns] == [
        (YEAR, "P", date(2027, 4, 1), "2027"),
        (YEAR, "P", date(2027, 3, 5), "2027 as of Mar 5"),
    ]
    assert _values(out, "total_awards") == [2000.0, 500.0]


async def test_a_dated_column_names_the_declined_line_it_cannot_rebuild_and_leaves_it_null() -> None:
    """Plan review Minor 5: a past read has no CampMinder cancellations, so "declined for insufficient aid" would
    read 0 on a dated column; it is null there and named, never a false zero."""
    development = _development()
    out = await _service(development).development(YEAR, column=DatedColumn(season=YEAR, as_of=date(2027, 3, 5)))
    assert out.columns[0].not_rebuilt == []
    assert out.columns[1].not_rebuilt[0] == "declined_insufficient"
    assert _values(out, "declined_insufficient")[1] is None
    assert _values(out, "declined_insufficient")[0] is not None
    assert _values(out, "cancelled_schedule")[1] is None


async def test_a_dated_column_leaves_out_campers_registered_after_its_day() -> None:
    development = _development(
        registrations=[went(EMMA, 1000001, registered_on=date(2027, 2, 15)), went(LIAM, 1000002)],
    )
    # Emma's ask at her session's 2,000 cost, so no ask is capped (Rule M) and only the day differs
    store = report_season()
    store.requests["reqemma00000001"] = replace(store.requests["reqemma00000001"], ask=2000.0)
    feb_1 = DatedColumn(season=YEAR, as_of=date(2027, 2, 1))
    out = await _service(development, store).development(YEAR, column=feb_1)
    assert _values(out, "total_requests") == [4000.0, 2000.0]  # Emma registered on Feb 15, after Feb 1


async def test_a_camper_cancelled_after_the_day_still_counts_on_it() -> None:
    development = _development(
        registrations=[went(EMMA, 1000001, status=32, changed_on=date(2027, 3, 25)), went(LIAM, 1000002)],
    )
    out = await _service(development).development(YEAR, column=DatedColumn(season=YEAR, as_of=date(2027, 3, 20)))
    assert _values(out, "recipients")[1] == 1.0  # attended on March 20; cancelled on March 25
    assert _values(out, "recipients")[0] == 0.0  # not today


async def test_a_dated_column_on_demand_saves_nothing() -> None:
    """Owner 10-08: dated columns ON DEMAND, not saved ("not saved · gone when you leave"). The read writes nothing."""
    development = _development()
    await _service(development).development(YEAR, column=DatedColumn(season=YEAR, as_of=date(2027, 3, 5)))
    assert development.operations == []


@pytest.mark.parametrize(
    ("column", "says"),
    [
        (DatedColumn(season=2026, as_of=date(2026, 4, 12)), "needs dated decisions"),
        (DatedColumn(season=YEAR, as_of=date(2027, 4, 1)), "pick a past day of the 2027 season"),  # today: not past yet
        (DatedColumn(season=YEAR, as_of=date(2025, 5, 1)), "pick a past day of the 2027 season"),
        (DatedColumn(season=YEAR + 1, as_of=date(2027, 3, 5)), "not a season of"),  # after the report's season
    ],
)
async def test_a_column_on_demand_kindred_cannot_date_is_refused(column: DatedColumn, says: str) -> None:
    """D67 and the report's own seasons: the same refusals a saved column had, plus a season the report lacks."""
    with pytest.raises(ReportsRefusedError, match=says):
        await _service(_development()).development(YEAR, column=column)


async def test_zip_tables_count_every_camper_and_put_all_their_money_on_their_households_zip() -> None:
    """D90: dollars and counts by ZIP; a ZIP with one family is a small group, never a family's row."""
    out = await _service(_development()).zip_codes(YEAR)
    assert (out.group, out.group_label) == ("camp_pool", "Camp")
    assert [(r.zip, r.campers, r.families) for r in out.every_camper.rows] == [("94000", 1, 1), (NO_ZIP, 1, 1)]
    assert out.with_aid is not None
    assert [(r.zip, r.campers, r.dollars) for r in out.with_aid.rows] == [("94000", 1, 2000.0)]
    assert out.not_built == []


async def test_a_season_without_decisions_has_no_aid_table_yet() -> None:
    """2026 until its decisions load (D67): every camper by ZIP works; the aid table waits, named."""
    store = FakeDecisionsStore()
    development = _development(registrations=[went(EMMA, 1000001, year=2026)])
    out = await _service(development, store).zip_codes(2026)
    assert out.with_aid is None
    assert [n.figure for n in out.not_built] == ["with_aid"]


async def test_a_grant_reversed_after_the_day_still_counts_on_it() -> None:
    """A dated column reads each line as it stood: posted by the day, and reversed (if ever) only after it."""
    reversed_later = replace(grant_row("reqemma00000001", "500"), is_reversed=True, reversal_date="2027-03-20")

    async def rows(year: int) -> Sequence[RegisterRow]:
        return [reversed_later] if year == YEAR else []

    development = _development()
    service = FinancialAidDevelopmentService(
        report_season(), FakeRules(approved(intake_rules())), rows, development, FakeReportsStore(), clock=lambda: NOW
    )
    out = await service.development(YEAR, column=DatedColumn(season=YEAR, as_of=date(2027, 3, 15)))
    assert _values(out, "outside_awards") == [0.0, 500.0]  # reversed today; live on March 15


QUEST_CLAIMED = 1000103  # a session the (summer-group) Quest program claims by id


async def test_the_zip_tables_count_only_attendees_of_aid_eligible_sessions() -> None:
    """Owner rule (item 28): a camper whose only session no open-to-aid program claims is in neither table. Liam
    attends the session the Quest program claims, which stops being aid-eligible when that program closes to aid."""
    development = _development(registrations=[went(EMMA, 1000001), went(LIAM, 1000002, QUEST_CLAIMED)])
    narrowed = with_lever(intake_rules(), "programs.quest.open_to_aid", False)
    out = await _service(development, rules=narrowed).zip_codes(YEAR)
    assert [(r.zip, r.campers, r.families) for r in out.every_camper.rows] == [("94000", 1, 1)]
    assert out.every_camper.total.campers == 1
    assert out.with_aid is not None
    assert [(r.zip, r.campers) for r in out.with_aid.rows] == [("94000", 1)]


async def test_the_zip_tables_count_a_camper_of_an_open_session_who_got_no_aid_only_in_the_first() -> None:
    """The recipient table is the subset of the every-camper table that got money."""
    out = await _service(_development()).zip_codes(YEAR)
    assert out.every_camper.total.campers == 2
    assert out.with_aid is not None
    assert out.with_aid.total.campers == 1


async def test_the_zip_tables_do_not_count_a_camper_who_cancelled() -> None:
    development = _development(registrations=[went(EMMA, 1000001, status=32), went(LIAM, 1000002)])
    out = await _service(development).zip_codes(YEAR)
    assert out.every_camper.total.campers == 1


_INTERNAL_ID = re.compile(r"\b(D\d{2,3}|RPT-\d+|O-\d+-\d+|item \d+)\b")


async def test_the_zip_tables_name_the_aid_table_gap_without_an_internal_id() -> None:
    """Owner 10-08 (visual true-up): the waiting aid table's reason is staff text, so no ruling number."""
    development = _development(registrations=[went(EMMA, 1000001, year=2026)])
    out = await _service(development, FakeDecisionsStore()).zip_codes(2026)
    assert [n.reason for n in out.not_built if _INTERNAL_ID.search(n.reason)] == []


@pytest.mark.parametrize(
    "column",
    [
        DatedColumn(season=2026, as_of=date(2026, 4, 12)),
        DatedColumn(season=YEAR, as_of=date(2027, 4, 1)),
        DatedColumn(season=YEAR + 1, as_of=date(2027, 3, 5)),
    ],
)
async def test_a_refused_column_says_why_without_an_internal_id(column: DatedColumn) -> None:
    """Pin. Owner 10-08 (visual true-up): a refusal is the sentence staff read (amber), so no ruling number."""
    with pytest.raises(ReportsRefusedError) as refused:
        await _service(_development()).development(YEAR, column=column)
    assert not _INTERNAL_ID.search(str(refused.value))


async def test_a_refused_day_is_never_echoed_as_a_raw_date() -> None:
    """Staff read the refusal in the toolbar: it says what to do, with no ISO date in it."""
    with pytest.raises(ReportsRefusedError) as refused:
        await _service(_development()).development(YEAR, column=DatedColumn(season=YEAR, as_of=date(2025, 5, 1)))
    assert str(refused.value) == "pick a past day of the 2027 season"


# --- awards a past day can't place (owner ruling 2026-12-23: the figure stands, with a note, as Statistics') --------


def _liam_posted_before_his_request() -> FakeDecisionsStore:
    """CampMinder posted Liam's 1,000 on March 5; the dashboard recorded his request, and the award, on March 12."""
    store = report_season()
    recorded = datetime(2027, 3, 12, 18, 0, tzinfo=UTC)
    store.change_log = [replace(r, created=recorded) if r.entity_id == LIAM_REQUEST else r for r in store.change_log]
    post = posted("ev0000000000002", LIAM_REQUEST, 1, "1000", 3, on=date(2027, 3, 5))
    store.events.append(replace(post, created=recorded))
    return store


async def test_a_dated_column_counts_the_awards_it_cannot_place_on_that_day() -> None:
    """On March 10 Emma's 1,500 stands and Liam's posted 1,000 has no request to sit on. The column keeps its figures
    and carries the count of requests left out, with no id (D66); the live column, which has both, carries none."""
    service = _service(_development(), _liam_posted_before_his_request())
    out = await service.development(YEAR, column=DatedColumn(season=YEAR, as_of=date(2027, 3, 10)))
    assert [c.awards_not_placed for c in out.columns] == [0, 1]
    assert _values(out, "camp_awards") == [2500.0, 1500.0]  # the figure stands, never blanked
    assert LIAM_REQUEST not in out.model_dump_json()


async def test_a_dated_column_that_places_every_award_carries_no_count() -> None:
    """Before CampMinder posted it, and once the dashboard has the request, nothing is left out."""
    for day in (date(2027, 3, 4), date(2027, 3, 12)):
        service = _service(_development(), _liam_posted_before_his_request())
        out = await service.development(YEAR, column=DatedColumn(season=YEAR, as_of=day))
        assert [c.awards_not_placed for c in out.columns] == [0, 0], day


async def test_a_zero_dollar_post_before_its_request_is_no_award_left_out() -> None:
    store = _liam_posted_before_his_request()
    store.events[-1] = replace(store.events[-1], amount=Decimal(0))
    out = await _service(_development(), store).development(
        YEAR, column=DatedColumn(season=YEAR, as_of=date(2027, 3, 10))
    )
    assert out.columns[1].awards_not_placed == 0


async def test_an_award_whose_reversal_cannot_be_replayed_is_counted_as_left_out(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A past read leaves out posted money whose clawback it can't replay (`Season.posted_unknown`): same note."""
    service = _service(_development())
    real = service._decisions.past_season

    async def unreplayable(year: int, day: date, axis: Any = "campminder") -> Season:
        return replace(await real(year, day, axis), posted_unknown=frozenset({"reqemma00000001"}))

    monkeypatch.setattr(service._decisions, "past_season", unreplayable)
    out = await service.development(YEAR, column=DatedColumn(season=YEAR, as_of=date(2027, 3, 10)))
    assert _values(out, "camp_awards")[1] == 0.0
    assert out.columns[1].awards_not_placed == 1


async def test_outside_money_a_dated_column_still_counts_is_not_called_left_out(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A round an outside funder pays in full keeps its money in the column when its clawback can't be replayed: only
    the camp's lock is blanked, so there is nothing of it to name."""
    store = report_season()
    store.events = [replace(e, snapshot={**(e.snapshot or {}), "counts_toward_budget": False}) for e in store.events]
    service = _service(_development(), store)
    real = service._decisions.past_season

    async def unreplayable(year: int, day: date, axis: Any = "campminder") -> Season:
        return replace(await real(year, day, axis), posted_unknown=frozenset({"reqemma00000001"}))

    monkeypatch.setattr(service._decisions, "past_season", unreplayable)
    out = await service.development(YEAR, column=DatedColumn(season=YEAR, as_of=date(2027, 3, 10)))
    assert out.columns[1].awards_not_placed == 0


def _match_only_request_replaced_by_a_form() -> FakeDecisionsStore:
    """CampMinder posted Liam's 500 match on March 5; the dashboard recorded a match-only request for it on March 12.
    His form came on March 18 and took it over on March 20 (N10): the match-only request closed as its duplicate, its
    Posted undone, and the form's request holds the 500 as a match lock dated March 5, with Round 1 not posted."""
    store = report_season()
    seed_request(store, MATCH_ONLY, household=1000002, person=LIAM, ask=0.0)
    recorded, form, taken_over = (datetime(2027, 3, day, 18, 0, tzinfo=UTC) for day in (12, 18, 20))
    earlier = list(store.change_log)
    log_seeded(store, recorded)
    match_only = [r for r in store.change_log[len(earlier) :] if r.entity_id.startswith(MATCH_ONLY)]
    store.change_log = [replace(r, created=form) if r.entity_id == LIAM_REQUEST else r for r in earlier] + match_only
    store.requests[MATCH_ONLY] = replace(store.requests[MATCH_ONLY], status="duplicate", duplicate_of=LIAM_REQUEST)
    log_update(
        store,
        AID_REQUESTS,
        MATCH_ONLY,
        {"status": "active", "duplicate_of": ""},
        {"status": "duplicate", "duplicate_of": LIAM_REQUEST},
        taken_over,
    )
    match = {"match": "500", "match_fund": "riverbend_match"}
    first = posted("ev0000000000002", MATCH_ONLY, 1, "500", 3, on=date(2027, 3, 5))
    first = replace(first, created=recorded, snapshot={"round": 1, "pool": "camp_pool", **match})
    moved = replace(first, id="ev0000000000004", request_id=LIAM_REQUEST, created=taken_over)
    store.events += [
        first,
        replace(first, id="ev0000000000003", kind="unpost", created=taken_over, amount=None, snapshot=None),
        replace(moved, snapshot={**match, "round": 1, "regular_open": True, "converted_from": MATCH_ONLY}),
    ]
    return store


@pytest.mark.parametrize(
    ("day", "camp_awards", "left_out"),
    [
        (4, 0.0, 0),  # before CampMinder posted it (Emma's 1,500 posts on March 9)
        (10, 1500.0, 1),  # posted, and neither request was recorded yet
        (15, 2000.0, 0),  # the match-only request holds it: the lock that moved later is not a second award
        (25, 2000.0, 0),  # the form's request holds it
    ],
)
async def test_a_match_a_form_took_over_is_counted_as_left_out_only_while_no_request_holds_it(
    day: int, camp_awards: float, left_out: int
) -> None:
    service = _service(_development(), _match_only_request_replaced_by_a_form())
    out = await service.development(YEAR, column=DatedColumn(season=YEAR, as_of=date(2027, 3, day)))
    assert (_values(out, "camp_awards")[1], out.columns[1].awards_not_placed) == (camp_awards, left_out)


async def test_an_outside_funders_round_is_not_called_left_out_when_its_grant_line_is_in_the_column() -> None:
    """An outside funder pays Liam's round in full. The grant line CampMinder posted for it is in March 10's outside
    grants though his request is not there yet, so nothing is left out; without such a line, the money is."""
    store = _liam_posted_before_his_request()
    paid = {"counts_toward_budget": False, "decision_round": 1, "decision_type": "regional_fund"}
    store.events[-1] = replace(store.events[-1], snapshot={**(store.events[-1].snapshot or {}), **paid})
    line = replace(
        grant_row(LIAM_REQUEST, "1000", transaction_cm_id=9002),
        household_cm_id=1000002,
        person_cm_id=LIAM,
        recorded_on="2027-03-05",
        recorded_at=datetime(2027, 3, 5, 18, 0, tzinfo=UTC),
    )
    day = DatedColumn(season=YEAR, as_of=date(2027, 3, 10))
    with_line = await _service(_development(), store, more_grants=[line]).development(YEAR, column=day)
    assert (_values(with_line, "outside_awards")[1], with_line.columns[1].awards_not_placed) == (1500.0, 0)
    without = await _service(_development(), store).development(YEAR, column=day)
    assert (_values(without, "outside_awards")[1], without.columns[1].awards_not_placed) == (500.0, 1)


@pytest.mark.parametrize(("amount", "left_out"), [("1500", 1), ("500", 0)])
async def test_a_forms_own_award_is_left_out_though_the_match_it_took_over_is_not(amount: str, left_out: int) -> None:
    """After his form took the 500 match over, Liam's Round 1 was ticked Posted, dated March 14. On March 15 the
    match-only request holds the 500, but the form's request wasn't recorded yet, so the 1,000 beyond it is missing."""
    store = _match_only_request_replaced_by_a_form()
    post = posted("ev0000000000005", LIAM_REQUEST, 1, amount, 3, on=date(2027, 3, 14))
    late = datetime(2027, 3, 22, 18, 0, tzinfo=UTC)
    snapshot = {**(post.snapshot or {}), "match": "500", "match_fund": "riverbend_match"}
    store.events.append(replace(post, created=late, snapshot=snapshot))
    out = await _service(_development(), store).development(
        YEAR, column=DatedColumn(season=YEAR, as_of=date(2027, 3, 15))
    )
    assert (_values(out, "camp_awards")[1], out.columns[1].awards_not_placed) == (2000.0, left_out)


async def test_an_award_of_a_camper_not_enrolled_that_day_is_not_called_left_out(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The column counts only campers enrolled that day, so with neither Liam nor Emma there it would leave their money
    out wherever the dashboard could place it: his request came later, her clawback can't be replayed."""
    later = date(2027, 3, 11)
    gone = [went(EMMA, 1000001, registered_on=later), went(LIAM, 1000002, registered_on=later)]
    service = _service(_development(registrations=gone), _liam_posted_before_his_request())
    real = service._decisions.past_season

    async def unreplayable(year: int, day: date, axis: Any = "campminder") -> Season:
        return replace(await real(year, day, axis), posted_unknown=frozenset({"reqemma00000001"}))

    monkeypatch.setattr(service._decisions, "past_season", unreplayable)
    out = await service.development(YEAR, column=DatedColumn(season=YEAR, as_of=date(2027, 3, 10)))
    assert out.columns[1].awards_not_placed == 0


@pytest.mark.parametrize(("reversed_on", "left_out"), [(10, 0), (11, 1)])
async def test_an_award_campminder_had_reversed_by_that_day_is_not_called_left_out(
    monkeypatch: pytest.MonkeyPatch, reversed_on: int, left_out: int
) -> None:
    service = _service(_development(), _liam_posted_before_his_request())
    real = service._decisions.season

    async def reversed_since(year: int) -> Season:
        return replace(await real(year), reversed_on={LIAM_REQUEST: date(2027, 3, reversed_on)})

    monkeypatch.setattr(service._decisions, "season", reversed_since)
    out = await service.development(YEAR, column=DatedColumn(season=YEAR, as_of=date(2027, 3, 10)))
    assert out.columns[1].awards_not_placed == left_out
