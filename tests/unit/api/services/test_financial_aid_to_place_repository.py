"""The repository reads To place adds (campership SP11-rest): each line's description and flags, the
overrides in full, the lines left at family level, and the source registry. Fictional only."""

from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock

import pytest

from api.services.financial_aid_decisions_repository import FinancialAidDecisionsRepository
from api.services.financial_aid_reconciliation import SplitPart
from api.services.financial_aid_to_place import (
    GrantLineRow,
    LeftLine,
    LineDetail,
    LinkRow,
    OverrideRow,
    SeasonLine,
    SinceCorrection,
    SinceLog,
    SinceRecords,
    Synced,
    SyncRemoval,
)
from tests.unit.api.services.decisions_fakes import FUND_A, OWN_AID, who_pays_tables

YEAR = 2027


def _repo(rows: list[Any]) -> tuple[FinancialAidDecisionsRepository, MagicMock]:
    pb = MagicMock()
    pb.collection.return_value.get_full_list.return_value = rows
    return FinancialAidDecisionsRepository(pb), pb


@pytest.mark.asyncio
async def test_line_details_are_the_camp_aid_lines_descriptions_and_flags() -> None:
    postings = [
        SimpleNamespace(transaction_cm_id=9001, effective_source_key="camp fa", flags=["implied_program_mismatch"]),
        SimpleNamespace(transaction_cm_id=9002, effective_source_key="camp fa", flags='["positive_amount"]'),
        SimpleNamespace(
            transaction_cm_id=9003, effective_source_key="camp fa", flags=None, transaction_note="full-ride program"
        ),
        SimpleNamespace(transaction_cm_id=9001, effective_source_key="camp fa", flags=["positive_amount"]),
        # An outside grant's line: who pays it is a fund on the outside side, so it is no camp line (who-pays spec §7).
        SimpleNamespace(transaction_cm_id=9004, effective_source_key="summer program grant", flags=["positive_amount"]),
    ]
    tables = {"aid_postings": postings, **who_pays_tables()}
    recorder = MagicMock(return_value=postings)
    pb = MagicMock()
    pb.collection.side_effect = lambda name: MagicMock(
        get_full_list=recorder if name == "aid_postings" else MagicMock(return_value=tables.get(name, []))
    )
    assert await FinancialAidDecisionsRepository(pb).fetch_line_details(YEAR) == {
        9001: LineDetail(9001, "camp fa", ("implied_program_mismatch", "positive_amount")),  # every row's flags
        9002: LineDetail(9002, "camp fa", ("positive_amount",)),
        9003: LineDetail(9003, "camp fa", (), "full-ride program"),  # the posting's note, for the opened row
    }
    query = recorder.call_args.kwargs["query_params"]
    assert query["filter"] == f"year = {YEAR}"  # every line of the season; the rule picks the camp side's
    assert set(query["fields"].split(",")) == {
        "transaction_cm_id",
        "effective_source_key",
        "source_key",
        "flags",
        "transaction_note",
    }


@pytest.mark.asyncio
async def test_override_rows_are_read_whole_with_their_split() -> None:
    repo, pb = _repo(
        [
            SimpleNamespace(
                id="ovr000000009001",
                transaction_cm_id=9001,
                attributed_person_cm_id=0,
                attributed_session_cm_id=0,
                program_family="",
                source_key_override="",
                source="staff",
                note="Two campers",
                split=[{"person_cm_id": 1000011, "session_cm_id": 1000101, "program_family": "summer", "amount": "10"}],
            )
        ]
    )
    assert await repo.fetch_override_rows(YEAR) == {
        9001: OverrideRow(
            id="ovr000000009001",
            transaction_cm_id=9001,
            attributed_person_cm_id=0,
            attributed_session_cm_id=0,
            program_family="",
            source_key_override="",
            source="staff",
            note="Two campers",
            split=(SplitPart(1000011, 1000101, "summer", Decimal(10)),),
        )
    }
    pb.collection.assert_called_with("aid_attribution_overrides")


@pytest.mark.asyncio
async def test_only_to_place_dispositions_are_lines_left_at_family_level() -> None:
    repo, _ = _repo(
        [
            SimpleNamespace(
                id="dsp000000000001",
                transaction_cm_id=9001,
                flag="to_place",
                disposition="accepted_let_stand",
                note="Pays it in June",
            ),
            SimpleNamespace(
                id="dsp000000000002",
                transaction_cm_id=9002,
                flag="positive_amount",
                disposition="accepted_let_stand",
                note="Let stand",
            ),
            SimpleNamespace(
                id="dsp000000000003",
                transaction_cm_id=9003,
                flag="to_place",
                disposition="accepted_other",
                note="Not a left line",
            ),
        ]
    )
    assert await repo.fetch_left_lines(YEAR) == {9001: LeftLine("dsp000000000001", 9001, "Pays it in June")}


@pytest.mark.asyncio
async def test_source_rows_say_who_pays_each_description_by_the_rule() -> None:
    """Who-pays spec §7: To place names a description and Reclassify checks its target by who pays it this season
    (the who-pays rule over aid_sources' payer, the funds and the season's fund terms), never the old copies. A payer
    naming a fund with no terms by the season reads as undecided, as everywhere else."""
    tables = who_pays_tables(
        {"camp fa": OWN_AID, "regional grant": FUND_A, "refer a friend": "not_aid", "new description": ""}
    )
    tables["aid_sources"].append(
        SimpleNamespace(id="so0000000000009", description_key="lost fund line", description="", payer="lost_fund")
    )
    repo, _ = _by_collection(tables)
    rows = await repo.fetch_source_rows(YEAR)
    assert {key: (row.description, row.side) for key, row in rows.items()} == {
        "camp fa": ("Camp Fa", "camp"),
        "regional grant": ("Regional Grant", "outside"),
        "refer a friend": ("Refer A Friend", "not_aid"),
        "new description": ("New Description", "undecided"),
        "lost fund line": ("lost fund line", "undecided"),
    }
    assert [key for key, row in rows.items() if row.counts_as_aid] == ["camp fa", "regional grant"]


# --- D16b: what changed since a posting day -------------------------------------------------------------------

FLOOR = datetime(2027, 3, 9, 7, 59, 59, 999999, tzinfo=UTC)  # the end of Mar 8, camp time
LATER = "2027-03-09 17:00:00.000Z"
EARLIER = "2027-02-01 17:00:00.000Z"


def _by_collection(
    rows: dict[str, list[Any]],
) -> tuple[FinancialAidDecisionsRepository, dict[str, list[dict[str, Any]]]]:
    """A PocketBase whose every collection answers its own rows, recording each read's query."""
    queries: dict[str, list[dict[str, Any]]] = {}
    pb = MagicMock()

    def collection(name: str) -> MagicMock:
        handle = MagicMock()

        def get_full_list(*args: Any, query_params: dict[str, Any], **kwargs: Any) -> list[Any]:
            queries.setdefault(name, []).append(query_params)
            return rows.get(name, [])

        handle.get_full_list.side_effect = get_full_list
        return handle

    pb.collection.side_effect = collection
    return FinancialAidDecisionsRepository(pb), queries


def _row(**fields: Any) -> SimpleNamespace:
    return SimpleNamespace(**fields)


@pytest.mark.asyncio
async def test_what_changed_since_is_read_once_per_collection_year_scoped_and_after_the_floor() -> None:
    repo, queries = _by_collection(
        {
            "aid_change_log": [
                _row(entity="aid_requests", entity_id="reqemma00000001", action="update", created=LATER),
            ],
            "aid_application_corrections": [_row(application="app000001000001", request="", created=LATER)],
            "attendees": [
                _row(
                    person_id=1000011,
                    created=EARLIER,
                    updated=LATER,
                    expand={"person": _row(household_id=1000001), "session": _row(cm_id=1000101)},
                )
            ],
            "person_custom_values": [_row(created=LATER, updated=LATER, expand={"person": _row(cm_id=1000011)})],
            "camp_sessions": [_row(cm_id=1000101, created=EARLIER, updated=LATER)],
            "aid_postings": [
                _row(
                    transaction_cm_id=7001,
                    household_cm_id=1000001,
                    person_cm_id=1000011,
                    attributed_person_cm_id=0,
                    effective_source_key="regional grant",
                    created=EARLIER,
                    updated=LATER,
                )
            ],
            # Who pays the description was decided after the floor (decided_at, not the record's `updated`).
            "aid_sources": [_row(description_key="regional grant", decided_at=LATER, created=EARLIER, updated=LATER)],
            "aid_household_links": [
                _row(household_cm_id=1000001, family_key="fam-a", excluded=False, created=EARLIER, updated=EARLIER)
            ],
            "sync_runs": [_row(service="persons", ended=LATER)],
        }
    )
    records = await repo.fetch_changed_since(YEAR, FLOOR, persons=False)
    at = datetime(2027, 3, 9, 17, 0, tzinfo=UTC)
    before = datetime(2027, 2, 1, 17, 0, tzinfo=UTC)
    assert records == SinceRecords(
        log=(SinceLog("aid_requests", "reqemma00000001", "update", at),)
        * 2,  # the plain read and the before/after read
        corrections=(SinceCorrection("app000001000001", "", at),),
        synced=(
            Synced("attendees", at, person_cm_id=1000011, household_cm_id=1000001, session_cm_id=1000101),
            Synced("person_custom_values", at, person_cm_id=1000011),
            Synced("camp_sessions", at, session_cm_id=1000101),
            Synced("aid_sources", at, key="regional grant"),
        ),
        grant_lines=(GrantLineRow(7001, 1000001, 1000011, 0, "regional grant", before, at),),
        links=(LinkRow(1000001, "fam-a", False, before),),
        removals=(SyncRemoval("persons", at),),
        lines=(SeasonLine(7001, 1000001, 1000011, 0, "regional grant", ""),),  # the source row names no payer
    )
    assert "persons" not in queries  # the rules read no person field: persons' daily churn is not read at all
    since = "'2027-03-09 07:59:59.999Z'"
    for name, reads in queries.items():
        for query in reads:
            assert len(query.get("filter", "")) < 3500, name
            if name == "aid_sources":  # every payer, unfiltered: the shared read (payers span seasons)
                assert "filter" not in query
                continue
            if name not in ("aid_fund_terms", "sync_runs"):  # payers span seasons; terms inherit
                assert f"year = {YEAR}" in query["filter"], name
            # Every link is read (the family is today's), every payer (the build's shared read) and every line of
            # the season (scan fix 1: a grant that left the register untouched still names its payer's moments).
            if name not in ("aid_household_links", "aid_fund_terms", "aid_postings"):
                assert since in query["filter"], name
    assert "field_definition.cm_id" in queries["person_custom_values"][0]["filter"]  # equity fields only
    # Every funder type: a grant line Go moved into camp aid after the posting day is a grant that moved (review fix 1)
    assert "funder_type" not in queries["aid_postings"][0]["filter"]
    runs = queries["sync_runs"][0]["filter"]
    assert "deleted_count > 0" in runs
    assert "dry_run = false" in runs  # a dry run's would-be deletions removed nothing
    for service in (
        "attendees",
        "persons",
        "person_custom_values",
        "person_custom_values_family_camp",
        "sessions",
        "aid_postings",
    ):
        assert f"service = '{service}'" in runs
    logs = [q["filter"] for q in queries["aid_change_log"]]
    assert all("aid_rules" not in f for f in logs)
    assert sorted("before" in q["fields"] for q in queries["aid_change_log"]) == [False, True]


@pytest.mark.asyncio
async def test_a_correction_since_the_floor_is_read_with_its_field() -> None:
    """changed_since skips a legacy include_override row by its field, so the trimmed read must fetch `field`:
    PocketBase returns only the fields asked for, and a missing one reads as "" here."""
    repo, queries = _by_collection(
        {
            "aid_application_corrections": [
                _row(application="app000001000001", request="reqemma00000001", field="include_override", created=LATER)
            ]
        }
    )
    records = await repo.fetch_changed_since(YEAR, FLOOR, persons=False)
    (query,) = queries["aid_application_corrections"]
    assert "field" in query["fields"].split(",")
    at = datetime(2027, 3, 9, 17, 0, tzinfo=UTC)
    assert records.corrections == (SinceCorrection("app000001000001", "reqemma00000001", at, "include_override"),)


@pytest.mark.asyncio
async def test_every_line_of_the_season_is_read_once_with_its_payer() -> None:
    """Scan fix 1 (#3436): D16b reads every aid_postings line of the season, touched or not, with who pays its
    description now, from ONE season-wide postings read (the grant lines touched since the floor are taken from the
    same rows) and the payers' shared aid_sources read. A line whose grant was ruled not aid after the posting day is
    in no register and was never touched, and it must still be seen."""
    repo, queries = _by_collection(
        {
            "aid_postings": [
                _row(
                    transaction_cm_id=7001,
                    household_cm_id=1000001,
                    person_cm_id=1000011,
                    attributed_person_cm_id=0,
                    effective_source_key="regional grant",
                    created=EARLIER,
                    updated=EARLIER,
                ),
                _row(
                    transaction_cm_id=7002,
                    household_cm_id=1000001,
                    person_cm_id=0,
                    attributed_person_cm_id=1000011,
                    effective_source_key="",
                    source_key="camp fa",
                    created=EARLIER,
                    updated=LATER,
                ),
            ],
            "aid_sources": [
                _row(description_key="regional grant", payer="not_aid", decided_at=LATER),
                _row(description_key="camp fa", payer="own_aid", decided_at=EARLIER),
            ],
        }
    )
    records = await repo.fetch_changed_since(YEAR, FLOOR, persons=False)
    assert records.lines == (
        SeasonLine(7001, 1000001, 1000011, 0, "regional grant", "not_aid"),
        SeasonLine(7002, 1000001, 0, 1000011, "camp fa", "own_aid"),
    )
    at = datetime(2027, 3, 9, 17, 0, tzinfo=UTC)
    before = datetime(2027, 2, 1, 17, 0, tzinfo=UTC)
    assert records.grant_lines == (GrantLineRow(7002, 1000001, 0, 1000011, "camp fa", before, at),)  # touched only
    assert [s for s in records.synced if s.collection == "aid_sources"] == [
        Synced("aid_sources", at, key="regional grant")
    ]
    (postings,) = queries["aid_postings"]  # one read of the season's postings, not one per household
    assert postings["filter"] == f"year = {YEAR}"
    assert len(queries["aid_sources"]) == 1


@pytest.mark.asyncio
async def test_fund_terms_are_read_as_the_season_reads_them() -> None:
    """Who-pays spec §5: D16b reads when a fund's terms last changed (changed_at) in the season the posting is in: the
    row the season reads, its own else the latest earlier one, never a later season's. Every terms row up to the
    season is read (a few dozen), so an earlier row this season no longer reads is told apart. The grantor record's
    own `updated` is no longer read: a fund's name or notes price nothing."""
    repo, queries = _by_collection(
        {
            "aid_fund_terms": [
                _row(fund_key="regional_fund", year=2017, changed_at=LATER),  # this season has its own row now
                _row(fund_key="regional_fund", year=YEAR, changed_at=LATER),
                _row(fund_key="regional_fund", year=YEAR + 1, changed_at=LATER),  # a later season: not this one's
                _row(fund_key="quiet_fund", year=2017, changed_at=EARLIER),
            ]
        }
    )
    records = await repo.fetch_changed_since(YEAR, FLOOR, persons=False)
    at = datetime(2027, 3, 9, 17, 0, tzinfo=UTC)
    assert [s for s in records.synced if s.collection == "aid_fund_terms"] == [
        Synced("aid_fund_terms", at, key="regional_fund")
    ]
    (query,) = queries["aid_fund_terms"]
    assert query["filter"] == f"year <= {YEAR}"
    assert "aid_grantors" not in queries


@pytest.mark.asyncio
async def test_persons_are_read_only_when_the_rules_read_a_person_field() -> None:
    repo, queries = _by_collection(
        {"persons": [_row(cm_id=1000011, household_id=1000001, created=EARLIER, updated=LATER)]}
    )
    records = await repo.fetch_changed_since(YEAR, FLOOR, persons=True)
    at = datetime(2027, 3, 9, 17, 0, tzinfo=UTC)
    assert records.synced == (Synced("persons", at, person_cm_id=1000011, household_cm_id=1000001),)
    assert len(queries["persons"]) == 1


@pytest.mark.asyncio
async def test_a_record_with_no_created_or_updated_time_is_a_named_error_not_a_bare_max_failure() -> None:
    repo, _ = _by_collection({"camp_sessions": [_row(cm_id=1000101, created=None, updated="")]})
    with pytest.raises(ValueError, match="no created or updated time"):
        await repo.fetch_changed_since(YEAR, FLOOR, persons=False)
