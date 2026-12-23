"""DevelopmentRepository's parsers (Reports back end, Part B): PocketBase records (expanded attendees, persons,
sources) to plain types. Fictional records only."""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from types import SimpleNamespace

import pytest

from api.services.financial_aid_development_repository import (
    DevelopmentRepository,
    SourceRecord,
    attendance_record,
    counted_source_lines,
    person_record,
    source_record,
)
from bunking.financial_aid.payer import Fund, FundTerms, PayerIndex


def test_an_attendee_reads_its_expanded_session_and_household() -> None:
    record = SimpleNamespace(
        person_id=1000011,
        status_id=2,
        enrollment_date="2026-11-20 08:00:00.000Z",
        year=2027,
        expand={
            "person": SimpleNamespace(household_id=1000001),
            "session": SimpleNamespace(cm_id=1000101, session_type="main", start_date="2027-06-20 00:00:00.000Z"),
        },
    )
    out = attendance_record(record)
    assert (out.person_cm_id, out.household_cm_id, out.session_cm_id, out.session_type) == (
        1000011,
        1000001,
        1000101,
        "main",
    )
    assert (out.start, out.status_id, out.changed_on, out.year) == (date(2027, 6, 20), 2, None, 2027)


def test_a_cancelled_attendee_keeps_its_cancellation_day() -> None:
    """The cancellations module's rule: a cancelled row's enrollment_date is CampMinder's PostDate."""
    record = SimpleNamespace(
        person_id=1000011, status_id=32, enrollment_date="2027-05-02 19:00:00.000Z", year=2027, expand={}
    )
    out = attendance_record(record)
    assert (out.status_id, out.changed_on, out.household_cm_id, out.session_cm_id) == (32, date(2027, 5, 2), 0, 0)


def test_an_evening_cancellation_is_dated_its_west_coast_day() -> None:
    """PostDate is a UTC instant: 6pm Pacific on May 2 is already May 3 in UTC."""
    record = SimpleNamespace(
        person_id=1000011,
        status_id=32,
        enrollment_date="2027-05-03 01:00:00.000Z",
        effective_date="2027-01-05 00:00:00.000Z",
        year=2027,
        expand={},
    )
    out = attendance_record(record)
    assert out.changed_on == date(2027, 5, 2)
    assert out.registered_on == date(2027, 1, 5)  # a plain day: never shifted


def test_a_person_without_a_birthdate_or_gender_reads_blank() -> None:
    out = person_record(SimpleNamespace(cm_id=1000011, household_id=1000001, birthdate="", gender_identity_name=""))
    assert (out.birthdate, out.gender_identity_name, out.gender_identity_write_in) == (None, "", "")


def test_a_source_record_reads_none_of_the_old_classification() -> None:
    """Who-pays PR 3: who pays a description, and its fund's label and families, are the rule's; the record reads only
    the description and its name, so PR 4 can drop the old columns (the name falls back to the description)."""
    out = source_record(
        SimpleNamespace(
            id="src000000000001",
            description_key="regional grant",
            source_name="",
            description="Regional Grant",
            incentive=True,
            grantor_key="regional_fund",
            implied_program_families=["summer"],
        )
    )
    assert out == SourceRecord("src000000000001", "regional grant", "Regional Grant")


def test_a_person_record_reads_the_gender_write_in_field() -> None:
    """D94: a write-in is the camper's own words; the record must carry the `gender_identity_write_in` field."""
    record = SimpleNamespace(
        cm_id=1000021,
        household_id=1000002,
        birthdate="2012-01-01",
        gender_identity_name="",
        gender_identity_write_in="their own words",
    )
    out = person_record(record)
    assert (out.gender_identity_name, out.gender_identity_write_in) == ("", "their own words")
    assert (out.person_cm_id, out.household_cm_id, out.birthdate) == (1000021, 1000002, date(2012, 1, 1))


def test_an_attendee_reads_the_day_it_registered() -> None:
    """A dated column leaves out campers who registered after its day (attendees.effective_date)."""
    record = SimpleNamespace(
        person_id=1000011,
        status_id=2,
        enrollment_date="",
        effective_date="2026-11-20 08:00:00.000Z",
        year=2027,
        expand={},
    )
    assert attendance_record(record).registered_on == date(2026, 11, 20)
    assert attendance_record(SimpleNamespace(person_id=1, status_id=2, year=2027, expand={})).registered_on is None


class _Postings:
    def __init__(self, rows: list[SimpleNamespace]) -> None:
        self.rows = rows

    def collection(self, name: str) -> _Postings:
        return self

    def get_full_list(self, batch: int, query_params: dict[str, object]) -> list[SimpleNamespace]:
        return self.rows


def _posting(txn: int, funder_type: str, amount: float, **kw: object) -> SimpleNamespace:
    base: dict[str, object] = {
        "transaction_cm_id": txn,
        "household_cm_id": 1000002,
        "person_cm_id": 0,
        "attributed_person_cm_id": 1000021,
        "attribution_level": "person",
        "source_key": "valley youth summer",
        "effective_source_key": "",
        "program_family": "summer",
        "funder_type": funder_type,
        "amount": amount,
        "is_reversed": False,
    }
    base.update(kw)
    return SimpleNamespace(**base)


def _payers() -> PayerIndex:
    """Who pays each description (fictional funds): an outside fund, the camp's own aid, never aid, and undecided."""
    terms = {
        ("community_fund_a", 2017): FundTerms(
            "community_fund_a", 2017, "outside", False, frozenset(), False, False, "", ""
        ),
        ("own_aid", 2017): FundTerms("own_aid", 2017, "camp", True, frozenset(), False, False, "", ""),
    }
    return PayerIndex(
        {
            "valley youth summer": "community_fund_a",
            "family incentive": "community_fund_a",
            "camp aid": "own_aid",
            "gift card": "not_aid",
            "mystery": "",
        },
        {
            "community_fund_a": Fund("community_fund_a", "Community Fund A", False, ""),
            "own_aid": Fund("own_aid", "Camp's own aid", False, ""),
        },
        terms,
    )


@pytest.mark.asyncio
async def test_outside_credits_by_who_pays() -> None:
    """#55: a credit is negative in CampMinder's sign. Which lines are outside credits is who pays each one's
    effective description (who-pays spec §5), never the sync's stamped funder type: the camp's own aid, a line decided
    never aid and an undecided one aren't outside, whatever they are stamped."""
    pb = _Postings(
        [
            _posting(1, "camp", -300.0),  # stamped camp, an outside fund pays it
            _posting(2, "camp", -100.0, source_key="camp aid", effective_source_key="family incentive"),
            _posting(3, "outside", 300.0),  # a charge, not a credit
            _posting(4, "outside", -900.0, source_key="camp aid"),
            _posting(5, "outside", -50.0, source_key="gift card"),
            _posting(6, "outside", -60.0, source_key="mystery"),
            _posting(7, "outside", -70.0, effective_source_key="camp aid"),  # reclassified onto the camp's own
        ]
    )
    credits = await DevelopmentRepository(pb).outside_credits(2025, _payers())
    assert [(c.source_key, c.attributed_person_cm_id, c.attribution_level) for c in credits] == [
        ("valley youth summer", 1000021, "person"),
        ("family incentive", 1000021, "person"),
    ]


def test_source_lines_count_no_line_decided_never_aid() -> None:
    """Funding sources' per-description lines: a line decided never aid is counted on no description (the sync now
    syncs it), an undecided one on its own, each by its effective description."""
    rows = [
        _posting(1, "outside", -300.0),
        _posting(2, "camp", -50.0, source_key="gift card"),
        _posting(3, "camp", -20.0, source_key="camp aid", effective_source_key="gift card"),
        _posting(4, "unknown", -60.0, source_key="mystery"),
    ]
    assert counted_source_lines(rows, _payers(), 2025) == {
        "valley youth summer": (1, Decimal(300)),
        "mystery": (1, Decimal(60)),
    }
