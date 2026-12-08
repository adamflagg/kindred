"""Money > Ledger's line read (campership slice 3, ask 1): every aid_postings line, every funder. Fictional only."""

from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from api.services.financial_aid_decisions_repository import FinancialAidDecisionsRepository, ledger_line
from api.services.financial_aid_to_place import MISMATCH_FLAG, LineDetail
from tests.unit.api.services.decisions_fakes import FUND_A, OWN_AID, seed_line, who_pays_index, who_pays_tables
from tests.unit.api.services.financial_aid_fakes import YEAR
from tests.unit.api.services.to_place_fakes import QUEST_KEY, FakeToPlaceStore, seed_grant_line

RECORD = SimpleNamespace(
    transaction_cm_id=9101,
    household_cm_id=1000001,
    person_cm_id=0,
    amount=-250,
    post_date="2027-03-08 18:00:00.000Z",
    is_reversed=False,
    reversal_date="",
    attributed_person_cm_id=0,
    attributed_session_cm_id=0,
    program_family="summer",
    effective_source_key="summer program grant",
    funder_type="outside",
    source_family="other_outside",
    flags=[MISMATCH_FLAG],
    created="2027-03-09 06:00:00.000Z",
    updated="2027-03-09 06:00:00.000Z",
)


def test_any_aid_postings_record_becomes_a_ledger_line_with_who_pays_it() -> None:
    """Who pays a line is the rule's (who-pays spec §5): its side and fund come from the meaning, never the sync's
    stamped funder_type. The stamped source family stays, for the old Source filter, until PR 4."""
    index = who_pays_index()
    line = ledger_line(RECORD, index.meaning("summer program grant", YEAR))
    assert (line.side, line.fund_key, line.source_key, line.source_family, line.flags) == (
        "outside",
        FUND_A,
        "summer program grant",
        "other_outside",
        (MISMATCH_FLAG,),
    )
    assert (line.line.amount, line.line.recorded_at) == (Decimal(250), datetime(2027, 3, 9, 6, 0, tzinfo=UTC))
    blank = ledger_line(
        SimpleNamespace(**{**vars(RECORD), "funder_type": "", "source_family": "", "flags": None}),
        index.meaning("new description", YEAR),
    )
    assert (blank.side, blank.fund_key, blank.source_family, blank.flags) == ("undecided", "", "unclassified", ())
    # A blank effective description reads as the line's own, for its key as for who pays it.
    own = ledger_line(
        SimpleNamespace(**{**vars(RECORD), "effective_source_key": "", "source_key": "camp fa"}),
        index.meaning("camp fa", YEAR),
    )
    assert own.source_key == "camp fa"
    # Stamped outside, but the camp's own fund pays its description: a camp-aid line.
    camp = ledger_line(RECORD, index.meaning("camp fa", YEAR))
    assert (camp.side, camp.fund_key) == ("camp", OWN_AID)


def _stamped(txn: int, key: str, funder_type: str) -> SimpleNamespace:
    return SimpleNamespace(
        **{
            **vars(RECORD),
            "transaction_cm_id": txn,
            "effective_source_key": key,
            "source_key": key,
            "funder_type": funder_type,
        }
    )


@pytest.mark.asyncio
async def test_the_read_asks_for_every_line_live_and_reversed_and_drops_what_is_never_aid() -> None:
    """Every line of the season, read once; a line decided never aid is in no column (it was never in the Ledger before
    the sync synced such lines), and an undecided one stays, in the Outside grants column as before."""
    postings = [
        _stamped(9101, "summer program grant", "outside"),
        _stamped(9102, "refer a friend", "camp"),
        _stamped(9103, "new description", "unknown"),
        _stamped(9104, "camp fa", "camp"),
    ]
    tables = {"aid_postings": postings, **who_pays_tables()}
    recorder = MagicMock(return_value=postings)
    pb = MagicMock()
    pb.collection.side_effect = lambda name: MagicMock(
        get_full_list=recorder if name == "aid_postings" else MagicMock(return_value=tables.get(name, []))
    )
    lines = await FinancialAidDecisionsRepository(pb).fetch_ledger_lines(YEAR)
    assert [(ln.line.transaction_cm_id, ln.side, ln.fund_key) for ln in lines] == [
        (9101, "outside", FUND_A),
        (9103, "undecided", ""),
        (9104, "camp", OWN_AID),
    ]
    recorder.assert_called_once()
    query = recorder.call_args.kwargs["query_params"]
    assert query["filter"] == f"year = {YEAR}"  # every line, live and reversed
    assert query["sort"] == "transaction_cm_id,id"
    assert {"source_family", "flags", "created", "updated", "effective_source_key", "source_key"} <= set(
        query["fields"].split(",")
    )


@pytest.mark.asyncio
async def test_the_fake_reads_its_camp_lines_with_their_flags_then_the_other_funders() -> None:
    store = FakeToPlaceStore()
    seed_line(store, 9001, "1500")
    store.details[9001] = LineDetail(9001, QUEST_KEY, (MISMATCH_FLAG,))
    seed_grant_line(store, 9101, "250", household=1000004)
    lines = await store.fetch_ledger_lines(YEAR)
    assert [(ln.line.transaction_cm_id, ln.side, ln.source_key, ln.flags) for ln in lines] == [
        (9001, "camp", QUEST_KEY, (MISMATCH_FLAG,)),
        (9101, "outside", "summer program grant", ()),
    ]
    assert (lines[1].line.household_cm_id, lines[1].line.amount) == (1000004, Decimal(250))
