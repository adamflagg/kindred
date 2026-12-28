"""Money › Funders' writes (who-pays spec §5, §9, §11): who pays each CampMinder line, the funds, and each fund's
terms for a season. Fictional data only.

The routes run their real services over an in-memory store; only PocketBase's batch transport is faked, so every
AidWrite goes through the real commit_aid_writes and what reaches PocketBase is what is asserted ("nothing written" =
no batch sent). Builds a bare FastAPI app (persona_client) rather than importing api.main, which poisons auth for
xdist."""

from __future__ import annotations

import asyncio
import re
from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi.testclient import TestClient

from api.routers import financial_aid
from api.schemas.financial_aid import PayerIn
from api.schemas.financial_aid_grants import FundIn, FundSave, FundStateIn
from api.services.financial_aid_development_service import Grouping
from api.services.financial_aid_fund_terms import FundTermsService, TermsChange, payer_index_from_records
from api.services.financial_aid_funds_service import FundsService
from api.services.financial_aid_intake_service import season_lock
from api.services.financial_aid_write_service import FinancialAidWriteService
from bunking.financial_aid.reports.development import DevGroup
from bunking.pocketbase_batch import BatchRequest, BatchRequestFailedError, BatchResult
from tests.unit.rbac.permission_personas import PERSONA_DEVELOPMENT, PERSONA_FINANCE, PERSONA_REGISTRAR, persona_client

CURRENT = 2026
NOW = datetime(2026, 12, 8, 9, 15, 0, tzinfo=UTC)
NOW_STAMP = "2026-12-08 09:15:00.000Z"
OLD_STAMP = "2024-03-01 12:00:00.000Z"

OWN_AID, FUND_A, FUND_B, ARCHIVED = "own_aid", "community_fund_a", "community_fund_b", "community_fund_c"
CAMP_LINE, GRANT_LINE, NEW_LINE = "src000000000001", "src000000000002", "src000000000003"
OPEN_REASON = "funds and who-pays decisions stay open in a done season (CSD-8)"


def _record_id(prefix: str, key: str) -> str:
    """A PocketBase-shaped id (15 of [a-z0-9]) for a fixture row."""
    return (prefix + key.replace("_", "")[-(15 - len(prefix)) :]).ljust(15, "0")


def _source(record_id: str, key: str, payer: str) -> SimpleNamespace:
    return SimpleNamespace(
        id=record_id,
        description_key=key,
        description=key.title(),
        source_name=key.title(),
        counts_as_aid=False,
        counts_toward_budget=False,
        grantor_key="",
        implied_program_families=[],
        classified_by="unclassified",
        note="",
        incentive=False,
        payer=payer,
        decided_at=OLD_STAMP,
    )


def _grantor(key: str, name: str, *, retired_at: str = "") -> SimpleNamespace:
    return SimpleNamespace(id=_record_id("gr", key), key=key, name=name, retired_at=retired_at, notes="", note="")


def _terms(key: str, year: int, side: str, families: list[str], **over: Any) -> SimpleNamespace:
    values: dict[str, Any] = {
        "id": _record_id(f"t{year}", key),
        "fund_key": key,
        "year": year,
        "side": side,
        "by_request": False,
        "program_families": families,
        "incentive": False,
        "pays_after_camp_aid": False,
        "aid_form_question": "",
        "changed_at": OLD_STAMP,
    }
    values.update(over)
    return SimpleNamespace(**values)


class Store:
    """aid_sources, aid_grantors, aid_fund_terms, the season's live postings and open commitments, in memory."""

    def __init__(self) -> None:
        self.pb = MagicMock()
        self.sources = [
            _source(CAMP_LINE, "camp fa", OWN_AID),
            _source(GRANT_LINE, "regional grant", FUND_A),
            _source(NEW_LINE, "new line", ""),
        ]
        self.grantors = [
            _grantor(OWN_AID, "Camp's own aid"),
            _grantor(FUND_A, "Community Fund A"),
            _grantor(FUND_B, "Community Fund B"),
            _grantor(ARCHIVED, "Community Fund C", retired_at="2025-05-01 00:00:00.000Z"),
        ]
        self.terms = [
            _terms(OWN_AID, 2017, "camp", [], by_request=True),
            _terms(FUND_A, 2017, "outside", ["summer"]),
            _terms(FUND_B, 2017, "outside", []),
            _terms(ARCHIVED, 2017, "outside", []),
        ]
        self.postings: list[SimpleNamespace] = []
        self.commitments: list[SimpleNamespace] = []
        self.reads: list[str] = []  # each line or fund looked up, in order: when a write first read its record

    async def get_source(self, source_id: str) -> Any | None:
        self.reads.append(source_id)
        return next((s for s in self.sources if s.id == source_id), None)

    async def fetch_sources(self) -> list[Any]:
        return list(self.sources)

    async def fetch_grantors(self) -> list[Any]:
        return list(self.grantors)

    async def get_grantor(self, key: str) -> Any | None:
        self.reads.append(key)
        return next((g for g in self.grantors if g.key == key), None)

    async def fetch_fund_terms(self) -> list[Any]:
        return list(self.terms)

    async def fetch_payer_index(self) -> Any:
        return payer_index_from_records(self.sources, self.grantors, self.terms)

    async def fetch_postings(
        self, year: int, household_ids: Any = None, *, include_reversed: bool = False
    ) -> list[Any]:
        return [p for p in self.postings if p.year == year]

    async def fetch_open_commitments_naming(self, grantor_key: str) -> list[Any]:
        return [c for c in self.commitments if c.grantor_key == grantor_key]


GROUPING = Grouping(
    groups=(DevGroup("summer_pool", "Summer", "summer"), DevGroup("family_pool", "Family programs", "families")),
    by_session={},
    by_family={"summer": "summer_pool", "quest": "summer_pool", "family_camp": "family_pool"},
)


class Sent:
    """Every PocketBase batch sent; each sub-request answered 200."""

    def __init__(self) -> None:
        self.batches: list[list[BatchRequest]] = []

    def __call__(self, pb: Any, requests: list[BatchRequest], *, max_requests: int) -> list[BatchResult]:
        self.batches.append(list(requests))
        return [BatchResult(status=200, body=dict(r.body) if r.body is not None else None) for r in requests]

    def to(self, collection: str) -> list[BatchRequest]:
        return [r for b in self.batches for r in b if f"/collections/{collection}/records" in r.url]

    def log_rows(self) -> list[dict[str, Any]]:
        return [dict(r.body or {}) for r in self.to("aid_change_log")]


@pytest.fixture
def store() -> Store:
    return Store()


@pytest.fixture
def sent(store: Store) -> Iterator[Sent]:
    transport = Sent()
    patch("bunking.financial_aid.change_log.send_batch", side_effect=transport).start()
    for module in ("financial_aid_write_service", "financial_aid_funds_service"):
        patch(f"api.services.{module}.current_season_year", AsyncMock(return_value=CURRENT)).start()
    grouping = AsyncMock(return_value=GROUPING)
    patch.object(
        financial_aid,
        "_writes",
        lambda: FinancialAidWriteService(store, clock=lambda: NOW),  # type: ignore[arg-type]
    ).start()
    patch.object(
        financial_aid,
        "_funds",
        lambda: FundsService(store, season_grouping=grouping, clock=lambda: NOW),  # type: ignore[arg-type]
    ).start()
    yield transport
    patch.stopall()


def _client(persona: str = PERSONA_FINANCE) -> TestClient:
    return persona_client(financial_aid.router, persona)


def _put_payer(persona: str, source_id: str, payer: str, **extra: Any) -> Any:
    return _client(persona).put(f"/api/financial-aid/sources/{source_id}/payer", json={"payer": payer, **extra})


# --- who pays a line -------------------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("source_id", "payer", "side"),
    [
        (NEW_LINE, OWN_AID, "camp"),
        (NEW_LINE, FUND_A, "outside"),
        (CAMP_LINE, "not_aid", "not_aid"),
        (GRANT_LINE, "", "undecided"),
    ],
)
def test_rules_can_set_any_payer(store: Store, sent: Sent, source_id: str, payer: str, side: str) -> None:
    response = _put_payer(PERSONA_FINANCE, source_id, payer, note="Board review")
    assert response.status_code == 200, response.text
    (write,) = sent.to("aid_sources")
    assert write.url.endswith(f"/records/{source_id}")
    assert write.body == {"payer": payer, "decided_at": NOW_STAMP, "note": "Board review"}
    body = response.json()
    assert (body["payer"], body["side"], body["decided_at"]) == (payer, side, NOW_STAMP)
    (log,) = sent.log_rows()
    assert log["reason"] == "Board review"


@pytest.mark.parametrize(("source_id", "payer"), [(NEW_LINE, OWN_AID), (GRANT_LINE, "")])
def test_grantors_permission_cannot_pick_a_camp_fund(store: Store, sent: Sent, source_id: str, payer: str) -> None:
    response = _put_payer(PERSONA_DEVELOPMENT, source_id, payer)
    assert response.status_code == 403, response.text
    assert sent.batches == []


@pytest.mark.parametrize("payer", [FUND_B, "not_aid"])
def test_grantors_can_pick_an_outside_fund_or_not_aid(store: Store, sent: Sent, payer: str) -> None:
    response = _put_payer(PERSONA_DEVELOPMENT, GRANT_LINE, payer)
    assert response.status_code == 200, response.text
    (write,) = sent.to("aid_sources")
    assert write.body == {"payer": payer, "decided_at": NOW_STAMP}


def test_a_funds_side_for_the_grantors_check_is_the_current_seasons(store: Store, sent: Sent) -> None:
    # Fund B was outside until finance moved it to the camp's side for the current season; Fund A went the other way.
    store.terms += [
        _terms(FUND_B, CURRENT, "camp", []),
        _terms(FUND_A, 2020, "camp", []),
        _terms(FUND_A, CURRENT - 1, "outside", []),
    ]
    assert _put_payer(PERSONA_DEVELOPMENT, NEW_LINE, FUND_B).status_code == 403
    assert sent.batches == []
    assert _put_payer(PERSONA_DEVELOPMENT, NEW_LINE, FUND_A).status_code == 200


def test_the_payer_route_needs_grantors_or_rules(store: Store, sent: Sent) -> None:
    assert _put_payer(PERSONA_REGISTRAR, GRANT_LINE, "not_aid").status_code == 403
    assert sent.batches == []


@pytest.mark.parametrize("payer", ["community_fund_z", ARCHIVED, "Not Aid"])
def test_payer_must_be_a_live_fund_or_reserved(store: Store, sent: Sent, payer: str) -> None:
    response = _put_payer(PERSONA_FINANCE, NEW_LINE, payer)
    assert response.status_code == 422, response.text
    assert sent.batches == []


def test_an_unknown_line_is_not_found(store: Store, sent: Sent) -> None:
    assert _put_payer(PERSONA_FINANCE, "src000000000099", FUND_A).status_code == 404


def test_note_is_optional(store: Store, sent: Sent) -> None:
    response = _put_payer(PERSONA_FINANCE, NEW_LINE, FUND_A)
    assert response.status_code == 200, response.text
    (write,) = sent.to("aid_sources")
    assert write.body == {"payer": FUND_A, "decided_at": NOW_STAMP}
    (log,) = sent.log_rows()
    assert not log.get("reason")


def test_the_same_payer_moves_no_decided_at(store: Store, sent: Sent) -> None:
    assert _put_payer(PERSONA_FINANCE, GRANT_LINE, FUND_A).status_code == 200
    assert sent.batches == []  # nothing changed, nothing written or logged
    response = _put_payer(PERSONA_FINANCE, GRANT_LINE, FUND_A, note="Checked the award letter")
    assert response.status_code == 200, response.text
    (write,) = sent.to("aid_sources")
    assert write.body == {"note": "Checked the award letter"}  # a note alone never moves decided_at
    assert response.json()["decided_at"] == OLD_STAMP


@pytest.mark.parametrize("payer", ["not_aid", FUND_B])
def test_grantors_permission_cannot_move_a_line_off_a_camp_fund(store: Store, sent: Sent, payer: str) -> None:
    # The camp line is paid by the camp's own aid: taking it off the camp's side is finance's call (spec §9).
    response = _put_payer(PERSONA_DEVELOPMENT, CAMP_LINE, payer)
    assert response.status_code == 403, response.text
    assert sent.batches == []
    response = _put_payer(PERSONA_FINANCE, CAMP_LINE, payer)
    assert response.status_code == 200, response.text
    (write,) = sent.to("aid_sources")
    assert write.body == {"payer": payer, "decided_at": NOW_STAMP}


def test_a_line_on_an_archived_camp_fund_is_still_held_on_the_camps_side(store: Store, sent: Sent) -> None:
    # Fund C is camp-side but archived: its lines still count as camp aid, so moving one is finance's call (spec §9).
    store.terms.append(_terms(ARCHIVED, CURRENT, "camp", []))
    store.sources[1].payer = ARCHIVED
    assert _put_payer(PERSONA_DEVELOPMENT, GRANT_LINE, "not_aid").status_code == 403
    assert sent.batches == []
    assert _put_payer(PERSONA_FINANCE, GRANT_LINE, "not_aid").status_code == 200


def test_a_line_on_a_missing_fund_is_not_held_on_the_camps_side(store: Store, sent: Sent) -> None:
    # "community_fund_z" names no fund, so the line is not held for finance.
    store.sources[2].payer = "community_fund_z"
    assert _put_payer(PERSONA_DEVELOPMENT, NEW_LINE, FUND_B).status_code == 200
    assert len(sent.to("aid_sources")) == 1


def test_the_current_payers_side_is_the_current_seasons(store: Store, sent: Sent) -> None:
    # Fund A was camp-side in 2020 and is outside again now: a line it pays is development's to move.
    store.terms.append(_terms(FUND_A, 2020, "camp", []))
    store.terms.append(_terms(FUND_A, CURRENT, "outside", ["summer"]))
    assert _put_payer(PERSONA_DEVELOPMENT, GRANT_LINE, FUND_B).status_code == 200
    # Fund B moved to the camp's side this season: a line it pays now is finance's.
    store.sources[2].payer = FUND_B
    store.terms.append(_terms(FUND_B, CURRENT, "camp", []))
    assert _put_payer(PERSONA_DEVELOPMENT, NEW_LINE, "not_aid").status_code == 403
    assert len(sent.to("aid_sources")) == 1


def test_a_payer_change_with_no_note_clears_the_last_changes_note(store: Store, sent: Sent) -> None:
    # The line's note is its LAST change's reason (spec §5): a change that gives none leaves none.
    store.sources[1].note = "Award letter, March"
    response = _put_payer(PERSONA_FINANCE, GRANT_LINE, FUND_B)
    assert response.status_code == 200, response.text
    (write,) = sent.to("aid_sources")
    assert write.body == {"payer": FUND_B, "decided_at": NOW_STAMP, "note": ""}
    assert response.json()["note"] == ""


def test_the_same_payer_with_no_note_keeps_the_note_and_writes_nothing(store: Store, sent: Sent) -> None:
    store.sources[1].note = "Award letter, March"
    response = _put_payer(PERSONA_FINANCE, GRANT_LINE, FUND_A)
    assert response.status_code == 200, response.text
    assert sent.batches == []
    assert response.json()["note"] == "Award letter, March"


@pytest.mark.asyncio
async def test_set_payer_waits_for_the_seasons_lock(store: Store, sent: Sent) -> None:
    """Who pays reads the line and every fund's terms, judges the side, and commits under the current season's lock,
    with every other writer of a line or a fund's terms: it reads nothing while another holds it."""
    service = FinancialAidWriteService(store, clock=lambda: NOW)  # type: ignore[arg-type]
    lock = season_lock(CURRENT)
    await lock.acquire()
    task = asyncio.create_task(service.set_payer(NEW_LINE, PayerIn(payer=FUND_A), "dev@example.com", rules=False))
    for _ in range(10):
        await asyncio.sleep(0)
    assert store.reads == []
    lock.release()
    await task
    assert len(sent.to("aid_sources")) == 1


# --- funds -----------------------------------------------------------------------------------------------------------


def _new_fund(name: str, side: str = "outside", **terms: Any) -> dict[str, Any]:
    return {"name": name, "side": side, "notes": "", "year": CURRENT, "terms": {"reporting_group": None, **terms}}


@pytest.mark.parametrize(
    "name",
    ["Not aid", "Own Aid", "Outside", "Summer", "Family Camp", "Bmitzvah", "Adult Weekend", "Other", "Undecided"],
)
def test_fund_key_not_aid_is_refused(store: Store, sent: Sent, name: str) -> None:
    response = _client().post("/api/financial-aid/funds", json=_new_fund(name))
    assert response.status_code == 422, response.text
    assert sent.batches == []


def test_a_fund_write_that_failed_for_another_reason_than_a_race_is_not_a_conflict(store: Store, sent: Sent) -> None:
    """_commit turns only a lost race into G6's 409; a validation refusal from PocketBase passes through as the fault
    it is (a 500 here), never reworded as "someone else saved first"."""

    def refuse(pb: Any, requests: list[BatchRequest], *, max_requests: int) -> list[BatchResult]:
        raise BatchRequestFailedError(
            index=0,
            total=len(requests),
            request=requests[0],
            status=400,
            message="Failed to create record.",
            field_errors={"name": "Must be at most 200 characters."},
            response=None,
        )

    patch("bunking.financial_aid.change_log.send_batch", side_effect=refuse).start()
    service = FundsService(store, season_grouping=AsyncMock(return_value=GROUPING), clock=lambda: NOW)  # type: ignore[arg-type]
    body = FundIn(**_new_fund("Valley Foundation"))
    with pytest.raises(BatchRequestFailedError):
        asyncio.run(service.create_fund(body, "fin@example.com", rules=True))


def test_a_fund_key_already_taken_is_refused(store: Store, sent: Sent) -> None:
    response = _client().post("/api/financial-aid/funds", json=_new_fund("Community Fund A"))
    assert response.status_code == 409, response.text
    assert sent.batches == []


def test_a_new_fund_gets_its_key_from_its_name_and_its_first_terms_at_the_base_year(store: Store, sent: Sent) -> None:
    body = _new_fund("Valley Foundation - 2nd Fund", reporting_group="summer_pool", incentive=True, pays_last=True)
    body["notes"] = "Pays after the camp's award"
    response = _client(PERSONA_DEVELOPMENT).post("/api/financial-aid/funds", json=body)
    assert response.status_code == 201, response.text
    (fund,) = sent.to("aid_grantors")
    assert fund.body is not None
    assert (fund.body["key"], fund.body["name"], fund.body["notes"]) == (
        "valley_foundation_2nd_fund",
        "Valley Foundation - 2nd Fund",
        "Pays after the camp's award",
    )
    (terms,) = sent.to("aid_fund_terms")
    assert terms.body is not None
    assert terms.body["year"] == 2017  # every season reads a fund's first row
    assert (terms.body["side"], terms.body["by_request"], terms.body["program_families"]) == (
        "outside",
        False,
        ["quest", "summer"],
    )
    assert (terms.body["incentive"], terms.body["pays_after_camp_aid"]) == (True, True)
    assert len(sent.batches) == 1  # one operation
    out = response.json()
    assert out["key"] == "valley_foundation_2nd_fund"
    assert out["terms"]["reporting_group"] == "summer_pool"


_MIGRATIONS = Path(__file__).resolve().parents[4] / "pocketbase" / "pb_migrations"


def _required_grantor_fields() -> set[str]:
    """aid_grantors' required fields as the migrations leave them: the create's required fields, plus any added
    required later, less any an up-migration removes. The unit store never enforces ``required``; PocketBase does, and
    one missing field fails the whole create."""
    required: set[str] = set()
    for path in sorted(_MIGRATIONS.glob("*.js")):
        text = path.read_text()
        if "aid_grantors" not in text:
            continue
        up = text.split("}, (app) =>", 1)[0]
        create = re.search(r'name: "aid_grantors",(.*?)indexes:', up, re.DOTALL)
        if create:
            required |= set(re.findall(r'name: "(\w+)", required: true', create.group(1)))
        if 'findCollectionByNameOrId("aid_grantors")' in up:
            required |= set(re.findall(r'grantors\.fields\.add\(new Field\(\{[^}]*name: "(\w+)", required: true', up))
            required -= set(re.findall(r'grantors\.fields\.removeByName\("(\w+)"\)', up))
    return required


def test_a_new_fund_sends_every_field_the_schema_requires(store: Store, sent: Sent) -> None:
    required = _required_grantor_fields()
    assert {"key", "name"} <= required  # the parse found the collection
    response = _client().post("/api/financial-aid/funds", json=_new_fund("Valley Foundation"))
    assert response.status_code == 201, response.text
    (fund,) = sent.to("aid_grantors")
    assert fund.body is not None
    missing = {field for field in required if fund.body.get(field) in (None, "")}
    assert missing == set()


def test_a_new_fund_writes_no_field_who_pays_dropped_from_the_grantor(store: Store, sent: Sent) -> None:
    """Pays-last lives on the fund's terms, and the old coverage, canteen, aliases, eligibility and contacts are gone
    (who-pays PR 4's migration): the grantor create names none of them, or PocketBase refuses the record."""
    response = _client().post("/api/financial-aid/funds", json=_new_fund("Valley Foundation", pays_last=True))
    assert response.status_code == 201, response.text
    (fund,) = sent.to("aid_grantors")
    assert fund.body is not None
    dropped = {"aliases", "full_coverage", "covers_canteen", "eligibility", "contacts", "pays_after_camp_aid"}
    assert dropped & set(fund.body) == set()


def test_only_rules_creates_a_camp_side_fund(store: Store, sent: Sent) -> None:
    assert (
        _client(PERSONA_DEVELOPMENT).post("/api/financial-aid/funds", json=_new_fund("Match Fund", "camp")).status_code
        == 403
    )
    assert sent.batches == []
    response = _client(PERSONA_FINANCE).post("/api/financial-aid/funds", json=_new_fund("Match Fund", "camp"))
    assert response.status_code == 201, response.text
    (terms,) = sent.to("aid_fund_terms")
    assert terms.body is not None
    assert (terms.body["side"], terms.body["by_request"]) == ("camp", False)


def test_a_new_fund_cannot_be_made_by_request(store: Store, sent: Sent) -> None:
    body = {**_new_fund("Match Fund", "camp"), "by_request": True}
    assert _client().post("/api/financial-aid/funds", json=body).status_code == 422
    assert sent.batches == []


def test_an_unknown_reporting_group_is_refused(store: Store, sent: Sent) -> None:
    response = _client().post("/api/financial-aid/funds", json=_new_fund("Valley Fund", reporting_group="teen_pool"))
    assert response.status_code == 422, response.text
    assert sent.batches == []


def test_a_fund_save_changes_its_name_and_notes(store: Store, sent: Sent) -> None:
    response = _client(PERSONA_DEVELOPMENT).put(
        f"/api/financial-aid/funds/{FUND_A}", json={"name": "Community Fund A (North)", "notes": "Call in March"}
    )
    assert response.status_code == 200, response.text
    (write,) = sent.to("aid_grantors")
    assert write.body == {"name": "Community Fund A (North)", "notes": "Call in March"}
    assert sent.to("aid_fund_terms") == []


def test_a_camp_side_fund_is_finances_to_change(store: Store, sent: Sent) -> None:
    development = _client(PERSONA_DEVELOPMENT)
    assert (
        development.put(f"/api/financial-aid/funds/{OWN_AID}", json={"name": "Our aid", "notes": ""}).status_code == 403
    )
    assert (
        development.put(f"/api/financial-aid/funds/{OWN_AID}/terms/{CURRENT}", json={"incentive": True}).status_code
        == 403
    )
    assert development.post(f"/api/financial-aid/funds/{OWN_AID}/archive", json={}).status_code == 403
    assert sent.batches == []


# --- a fund's terms for a season -------------------------------------------------------------------------------------


def test_terms_edit_changes_only_that_season(store: Store, sent: Sent) -> None:
    response = _client(PERSONA_DEVELOPMENT).put(
        f"/api/financial-aid/funds/{FUND_A}/terms/2024",
        json={"reporting_group": "family_pool", "incentive": False, "pays_last": False, "aid_form_question": ""},
    )
    assert response.status_code == 200, response.text
    rows = {r.body["year"]: r for r in sent.to("aid_fund_terms") if r.body is not None and "year" in r.body}
    assert sorted(rows) == [2024, 2025, 2026]  # 2025 and the current season pinned; 2017 untouched
    assert all(r.method == "POST" for r in rows.values())
    assert rows[2024].body is not None
    assert rows[2024].body["program_families"] == ["family_camp"]
    for year in (2025, 2026):
        pinned = rows[year].body
        assert pinned is not None
        assert (pinned["program_families"], pinned["changed_at"]) == (["summer"], OLD_STAMP)
    assert len(sent.batches) == 1
    out = response.json()
    assert (out["year"], out["reporting_group"], out["program_families"]) == (2024, "family_pool", ["family_camp"])


def test_no_reporting_group_clears_the_families(store: Store, sent: Sent) -> None:
    response = _client().put(f"/api/financial-aid/funds/{FUND_A}/terms/{CURRENT}", json={"reporting_group": None})
    assert response.status_code == 200, response.text
    (row,) = sent.to("aid_fund_terms")
    assert row.body is not None
    assert row.body["program_families"] == []
    assert response.json()["needs_group"] is True


def test_a_side_change_needs_rules(store: Store, sent: Sent) -> None:
    url = f"/api/financial-aid/funds/{FUND_A}/terms/{CURRENT}"
    body = {"reporting_group": "summer_pool", "side": "camp"}
    assert _client(PERSONA_DEVELOPMENT).put(url, json=body).status_code == 403
    assert sent.batches == []
    # The side as it is is no change: development may send it back.
    assert _client(PERSONA_DEVELOPMENT).put(url, json={**body, "side": "outside", "incentive": True}).status_code == 200
    response = _client(PERSONA_FINANCE).put(url, json=body)
    assert response.status_code == 200, response.text
    assert response.json()["side"] == "camp"


def test_a_by_request_fund_cannot_move_outside(store: Store, sent: Sent) -> None:
    response = _client().put(f"/api/financial-aid/funds/{OWN_AID}/terms/{CURRENT}", json={"side": "outside"})
    assert response.status_code == 422, response.text
    assert "request" in response.json()["detail"]
    assert sent.batches == []


def test_a_by_request_fund_takes_no_reporting_group(store: Store, sent: Sent) -> None:
    response = _client().put(
        f"/api/financial-aid/funds/{OWN_AID}/terms/{CURRENT}", json={"reporting_group": "summer_pool"}
    )
    assert response.status_code == 422, response.text
    assert sent.batches == []


@pytest.mark.parametrize("question", ["pj", "Synagogue", None])
def test_the_aid_form_question_is_one_of_the_forms_two(store: Store, sent: Sent, question: Any) -> None:
    url = f"/api/financial-aid/funds/{FUND_A}/terms/{CURRENT}"
    assert _client().put(url, json={"aid_form_question": question}).status_code == 422
    assert sent.batches == []


def test_terms_of_an_unknown_fund_are_not_found(store: Store, sent: Sent) -> None:
    assert _client().put(f"/api/financial-aid/funds/community_fund_z/terms/{CURRENT}", json={}).status_code == 404


def _terms_row(sent: Sent, year: int) -> dict[str, Any]:
    (row,) = [r for r in sent.to("aid_fund_terms") if r.body is not None and r.body.get("year", year) == year]
    assert row.body is not None
    return dict(row.body)


# Fund A's 2017 row pays for "summer" only: narrower than its pool, summer_pool, which funds "summer" and "quest".


def test_an_incentive_only_save_keeps_the_families_and_moves_no_changed_at(store: Store, sent: Sent) -> None:
    response = _client(PERSONA_DEVELOPMENT).put(
        f"/api/financial-aid/funds/{FUND_A}/terms/{CURRENT}", json={"incentive": True}
    )
    assert response.status_code == 200, response.text
    row = _terms_row(sent, CURRENT)
    assert (row["program_families"], row["incentive"], row["changed_at"]) == (["summer"], True, OLD_STAMP)
    assert response.json()["program_families"] == ["summer"]


def test_a_pays_last_only_save_keeps_the_families(store: Store, sent: Sent) -> None:
    response = _client().put(f"/api/financial-aid/funds/{FUND_A}/terms/{CURRENT}", json={"pays_last": True})
    assert response.status_code == 200, response.text
    row = _terms_row(sent, CURRENT)
    assert (row["program_families"], row["pays_after_camp_aid"]) == (["summer"], True)


def test_a_save_echoing_the_group_keeps_narrower_families(store: Store, sent: Sent) -> None:
    response = _client(PERSONA_DEVELOPMENT).put(
        f"/api/financial-aid/funds/{FUND_A}/terms/{CURRENT}",
        json={"reporting_group": "summer_pool", "incentive": True, "pays_last": False, "aid_form_question": ""},
    )
    assert response.status_code == 200, response.text
    row = _terms_row(sent, CURRENT)
    assert (row["program_families"], row["changed_at"]) == (["summer"], OLD_STAMP)


def test_a_save_echoing_no_group_keeps_families_that_span_several_pools(store: Store, sent: Sent) -> None:
    store.terms.append(_terms(FUND_B, CURRENT, "outside", ["family_camp", "summer"]))
    listed = _client().get(f"/api/financial-aid/funds?year={CURRENT}").json()
    (fund_b,) = [f for f in listed["funds"] if f["key"] == FUND_B]
    assert fund_b["terms"]["reporting_group"] is None  # several groups read back as none
    response = _client(PERSONA_DEVELOPMENT).put(
        f"/api/financial-aid/funds/{FUND_B}/terms/{CURRENT}", json={"reporting_group": None, "incentive": True}
    )
    assert response.status_code == 200, response.text
    (row,) = sent.to("aid_fund_terms")
    assert row.body == {"incentive": True}  # an update of the season's own row: only what changed
    assert response.json()["program_families"] == ["family_camp", "summer"]


def test_a_new_group_rewrites_the_families_and_moves_changed_at(store: Store, sent: Sent) -> None:
    response = _client(PERSONA_DEVELOPMENT).put(
        f"/api/financial-aid/funds/{FUND_A}/terms/{CURRENT}", json={"reporting_group": "family_pool"}
    )
    assert response.status_code == 200, response.text
    row = _terms_row(sent, CURRENT)
    assert (row["program_families"], row["changed_at"]) == (["family_camp"], NOW_STAMP)


def _own_current_row(**over: Any) -> SimpleNamespace:
    """Fund A's own row for the current season, every flag on, so a save that leaves a field out shows it kept."""
    values = {"incentive": True, "pays_after_camp_aid": True, "aid_form_question": "synagogue", **over}
    return _terms(FUND_A, CURRENT, "outside", ["summer"], **values)


def _put_terms(body: dict[str, Any]) -> Any:
    return _client(PERSONA_DEVELOPMENT).put(f"/api/financial-aid/funds/{FUND_A}/terms/{CURRENT}", json=body)


def test_an_incentive_only_save_keeps_pays_last_and_the_form_question(store: Store, sent: Sent) -> None:
    store.terms.append(_own_current_row(incentive=False))
    response = _put_terms({"incentive": True})
    assert response.status_code == 200, response.text
    (row,) = sent.to("aid_fund_terms")
    assert row.body == {"incentive": True}  # pays_last and the form question kept; changed_at not moved
    out = response.json()
    assert (out["pays_last"], out["aid_form_question"], out["changed_at"]) == (True, "synagogue", OLD_STAMP)


def test_a_pays_last_only_save_keeps_incentive(store: Store, sent: Sent) -> None:
    store.terms.append(_own_current_row(pays_after_camp_aid=False))
    response = _put_terms({"pays_last": True})
    assert response.status_code == 200, response.text
    (row,) = sent.to("aid_fund_terms")
    assert row.body == {"pays_after_camp_aid": True, "changed_at": NOW_STAMP}
    out = response.json()
    assert (out["incentive"], out["aid_form_question"]) == (True, "synagogue")


@pytest.mark.parametrize(
    ("body", "written"),
    [
        ({"pays_last": False}, {"pays_after_camp_aid": False, "changed_at": NOW_STAMP}),  # pays-last dates a change
        ({"incentive": False}, {"incentive": False}),  # incentive prices nothing: changed_at stays
        ({"aid_form_question": ""}, {"aid_form_question": ""}),
    ],
)
def test_an_explicit_off_still_turns_a_term_off(
    store: Store, sent: Sent, body: dict[str, Any], written: dict[str, Any]
) -> None:
    store.terms.append(_own_current_row())
    response = _put_terms(body)
    assert response.status_code == 200, response.text
    (row,) = sent.to("aid_fund_terms")
    assert row.body == written


@pytest.mark.parametrize("year", [2024, CURRENT])
def test_grantors_may_echo_the_inherited_outside_side_for_a_season_with_no_row(
    store: Store, sent: Sent, year: int
) -> None:
    # Fund A has only its 2017 row: the season's side is the one it inherits (terms_for), outside, so no change.
    response = _client(PERSONA_DEVELOPMENT).put(
        f"/api/financial-aid/funds/{FUND_A}/terms/{year}", json={"side": "outside", "incentive": True}
    )
    assert response.status_code == 200, response.text
    assert _terms_row(sent, year)["side"] == "outside"


@pytest.mark.asyncio
async def test_a_terms_writes_refuse_hook_runs_under_the_seasons_lock(store: Store, sent: Sent) -> None:
    """The side judged is the side the season reads once no other writer can change it: refuse runs under the lock."""
    seen: list[Any] = []
    lock = season_lock(CURRENT)
    await lock.acquire()
    task = asyncio.create_task(
        FundTermsService(store, clock=lambda: NOW).write(  # type: ignore[arg-type]
            FUND_A,
            CURRENT,
            TermsChange(incentive=True),
            reason=None,
            actor="dev@example.com",
            current_season=CURRENT,
            refuse=lambda terms: seen.append((terms, lock.locked())),
        )
    )
    for _ in range(10):
        await asyncio.sleep(0)
    assert seen == []
    lock.release()
    await task
    ((terms, locked),) = seen
    assert (terms.fund_key, terms.year, locked) == (FUND_A, 2017, True)


# --- archive and restore ---------------------------------------------------------------------------------------------


def _posting(n: int, key: str, amount: float, year: int = CURRENT) -> SimpleNamespace:
    return SimpleNamespace(
        transaction_cm_id=9000 + n, year=year, source_key=key, effective_source_key="", amount=amount
    )


def test_archive_refused_while_lines_have_money_this_season(store: Store, sent: Sent) -> None:
    store.postings = [
        _posting(1, "regional grant", -250.0),
        _posting(2, "regional grant", -100.0),
        _posting(3, "regional grant", -500.0, year=CURRENT - 1),  # last season's money doesn't hold it
        _posting(4, "camp fa", -900.0),  # another fund's
    ]
    response = _client(PERSONA_DEVELOPMENT).post(f"/api/financial-aid/funds/{FUND_A}/archive", json={"note": "Ended"})
    assert response.status_code == 409, response.text
    detail = response.json()["detail"]
    assert detail["lines"] == 2
    # The tab may be showing another season, whose own count it calls "this season": the refusal names the year.
    assert f"2 lines in {CURRENT} are paid by it" in detail["message"]
    assert "this season" not in detail["message"]
    assert sent.batches == []


def test_archive_refused_while_an_open_grant_names_the_fund_says_archive(store: Store, sent: Sent) -> None:
    # Money › Funders archives a funder: the refusal speaks the tab's words, not the old "retire a grantor".
    store.commitments = [SimpleNamespace(grantor_key=FUND_B)]
    response = _client(PERSONA_DEVELOPMENT).post(f"/api/financial-aid/funds/{FUND_B}/archive", json={})
    assert response.status_code == 409, response.text
    message = str(response.json()["detail"])
    assert "can't be archived yet" in message
    assert "another funder" in message
    assert "retire" not in message
    assert "grantor" not in message
    assert sent.batches == []


def test_a_line_reclassified_onto_the_fund_holds_it_too(store: Store, sent: Sent) -> None:
    store.postings = [
        SimpleNamespace(
            transaction_cm_id=9001,
            year=CURRENT,
            source_key="new line",
            effective_source_key="regional grant",
            amount=-50.0,
        )
    ]
    assert _client().post(f"/api/financial-aid/funds/{FUND_A}/archive", json={}).status_code == 409


def test_archive_and_restore(store: Store, sent: Sent) -> None:
    store.postings = [_posting(1, "regional grant", -500.0, year=CURRENT - 1)]
    response = _client(PERSONA_DEVELOPMENT).post(f"/api/financial-aid/funds/{FUND_A}/archive", json={"note": "Ended"})
    assert response.status_code == 200, response.text
    (write,) = sent.to("aid_grantors")
    assert write.body is not None
    assert write.body["retired_at"] == NOW_STAMP
    assert response.json()["retired_at"] == NOW_STAMP
    response = _client(PERSONA_DEVELOPMENT).post(f"/api/financial-aid/funds/{ARCHIVED}/restore", json={})
    assert response.status_code == 200, response.text
    assert sent.to("aid_grantors")[-1].body == {"retired_at": ""}


def test_restoring_a_camp_side_fund_is_finances(store: Store, sent: Sent) -> None:
    store.grantors.append(_grantor("camp_match", "Camp Match", retired_at="2025-05-01 00:00:00.000Z"))
    store.terms.append(_terms("camp_match", 2017, "camp", []))
    assert _client(PERSONA_DEVELOPMENT).post("/api/financial-aid/funds/camp_match/restore", json={}).status_code == 403
    assert sent.batches == []
    response = _client(PERSONA_FINANCE).post("/api/financial-aid/funds/camp_match/restore", json={})
    assert response.status_code == 200, response.text
    assert sent.to("aid_grantors")[-1].body == {"retired_at": ""}


@pytest.mark.asyncio
@pytest.mark.parametrize("write", ["archive", "restore", "save"])
async def test_a_fund_write_waits_for_the_seasons_lock(store: Store, sent: Sent, write: str) -> None:
    """Archive, restore and a fund save read the fund, judge its side (and archive its lines), and commit under the
    current season's lock, with every other writer of a fund or its terms: they read nothing while another holds it."""
    service = FundsService(store, season_grouping=AsyncMock(return_value=GROUPING), clock=lambda: NOW)  # type: ignore[arg-type]
    calls = {
        "archive": lambda: service.archive_fund(FUND_B, FundStateIn(), "dev@example.com", rules=False),
        "restore": lambda: service.restore_fund(ARCHIVED, FundStateIn(), "dev@example.com", rules=False),
        "save": lambda: service.save_fund(FUND_B, FundSave(name="Fund B (North)"), "dev@example.com", rules=False),
    }
    lock = season_lock(CURRENT)
    await lock.acquire()
    task = asyncio.create_task(calls[write]())
    for _ in range(10):
        await asyncio.sleep(0)
    assert store.reads == []
    lock.release()
    await task
    assert len(sent.to("aid_grantors")) == 1


def test_restoring_a_fund_in_use_is_refused(store: Store, sent: Sent) -> None:
    assert _client().post(f"/api/financial-aid/funds/{FUND_A}/restore", json={}).status_code == 409
    assert _client().post(f"/api/financial-aid/funds/{ARCHIVED}/archive", json={}).status_code == 409
    assert sent.batches == []


# --- the funds read --------------------------------------------------------------------------------------------------


def test_the_funds_read_gives_each_funds_terms_for_the_season(store: Store, sent: Sent) -> None:
    store.terms.append(_terms(FUND_B, 2025, "outside", ["family_camp"], incentive=True))
    response = _client(PERSONA_DEVELOPMENT).get(f"/api/financial-aid/funds?year={CURRENT}")
    assert response.status_code == 200, response.text
    funds = {f["key"]: f for f in response.json()["funds"]}
    assert set(funds) == {OWN_AID, FUND_A, FUND_B, ARCHIVED}  # the camp's own and archived funds included
    assert funds[FUND_B]["terms"]["from_year"] == 2025
    assert funds[FUND_B]["terms"]["reporting_group"] == "family_pool"
    assert funds[FUND_A]["terms"]["reporting_group_label"] == "Summer"
    assert funds[OWN_AID]["terms"]["by_request"] is True
    assert funds[ARCHIVED]["retired_at"]
    assert _client(PERSONA_REGISTRAR).get(f"/api/financial-aid/funds?year={CURRENT}").status_code == 200
    assert sent.batches == []


# --- closed seasons, and the routes this replaces --------------------------------------------------------------------

NEW_WRITES = [
    ("PUT", "/api/financial-aid/sources/{source_id}/payer"),
    ("POST", "/api/financial-aid/funds"),
    ("PUT", "/api/financial-aid/funds/{key}"),
    ("PUT", "/api/financial-aid/funds/{key}/terms/{year}"),
    ("POST", "/api/financial-aid/funds/{key}/archive"),
    ("POST", "/api/financial-aid/funds/{key}/restore"),
]


def test_writes_are_open_in_a_done_season(store: Store, sent: Sent) -> None:
    for key in NEW_WRITES:
        assert financial_aid.CLOSED_SEASON_OPEN_WRITES.get(key) == OPEN_REASON, key
    # 2019 is long done: correcting a fund's label for it still goes through, with no season gate asked.
    with patch("api.dependencies.dashboard_season", side_effect=AssertionError("gated")):
        response = _client().put(
            f"/api/financial-aid/funds/{FUND_A}/terms/2019", json={"reporting_group": "summer_pool", "incentive": True}
        )
    assert response.status_code == 200, response.text


@pytest.mark.parametrize(
    ("method", "url", "body"),
    [
        ("PATCH", f"/api/financial-aid/sources/{GRANT_LINE}", {"note": "x"}),
        ("PUT", f"/api/financial-aid/sources/{GRANT_LINE}/grantor", {"grantor_key": FUND_A, "note": "x"}),
        ("PUT", f"/api/financial-aid/reports/{CURRENT}/funding-sources/{GRANT_LINE}", {"group": None}),
        ("PUT", f"/api/financial-aid/reports/{CURRENT}/funding-sources/funders/{FUND_A}", {"group": None}),
    ],
)
def test_old_classify_routes_are_gone(store: Store, sent: Sent, method: str, url: str, body: dict[str, Any]) -> None:
    assert _client().request(method, url, json=body).status_code == 404
    assert sent.batches == []
