"""What staff saved about names on Geographic Data: the list, saving one, and what undoing one changes."""

from __future__ import annotations

import json
from collections.abc import Generator
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from pocketbase.errors import ClientResponseError
from pocketbase.models.record import Record

from api.schemas.geo import OverrideResponse, SavedNameItem, SourcesResponse
from api.services.geo_saved_names import NameRules, SavedNameChangedError, SavedNameGoneError, saves_for
from api.services.geo_service import GeoService
from api.services.season_facts_repository import Editor
from bunking.rbac.permissions import Permission
from tests.unit.rbac.permission_personas import (
    PERSONA_NONE,
    PERSONAS,
    assert_persona_access,
    assert_requires_permission,
    persona_client,
    persona_user,
)

CASES = json.loads((Path(__file__).parents[2] / "fixtures" / "geo_saved_name_cases.json").read_text())
LISTED = {"riverside elementary": "Riverside Elementary"}
GONE_BACK = None  # `after` of a name the undo leaves to the name matching


def row(override_type: str, canonical_name: str, **fields: Any) -> Record:
    """A `geo_overrides` row as PocketBase returns it: empty text is "", an empty number is 0."""
    return Record(
        {
            "id": "ov1",
            "collectionId": "x",
            "collectionName": "geo_overrides",
            "category": "school",
            "override_type": override_type,
            "raw_value": "",
            "canonical_name": canonical_name,
            "city": "",
            "state": "",
            "lat": 0,
            "lng": 0,
            "merged_into": "",
            "year": 2026,
            "updated": "2026-03-01 18:30:00.000Z",
            **fields,
        }
    )


def merge(name: str, to: str, **fields: Any) -> Record:
    return row("merge", name, merged_into=to, **fields)


def mapping(name: str, to: str, **fields: Any) -> Record:
    return row("alias", to, raw_value=name, **fields)


def rename(name: str, to: str, **fields: Any) -> Record:
    return row("canonical", to, raw_value=name, **fields)


def in_order(*rows: Record) -> list[Record]:
    """`rows` as the table returns them, oldest save first, each with its own id."""
    for i, record in enumerate(rows, start=1):
        record.id = f"ov{i}"
    return list(rows)


def approval(name: str, **fields: Any) -> Record:
    return row("canonical", name, **fields)


def rejection(name: str, **fields: Any) -> Record:
    return row("rejected", name, **fields)


def logged(record_id: str, name: str, email: str = "emma.johnson@example.com") -> Record:
    """The Audit Log's line for a save of this row."""
    return Record({"id": "log1", "collectionId": "y", "record_id": record_id, "actor_name": name, "actor_email": email})


async def saved_names(
    *rows: Record, year: int = 2026, synced: tuple[int, ...] = (2026, 2025), log: tuple[Record, ...] = ()
) -> list[SavedNameItem]:
    table: list[Any] = in_order(*rows)

    def read(batch: int, query_params: dict[str, str]) -> list[Record]:
        assert query_params["sort"] == "updated"
        up_to = int(query_params["filter"].rpartition("year <= ")[2])
        return [r for r in table if r.year <= up_to]

    def read_log(batch: int, query_params: dict[str, str]) -> list[Record]:
        assert query_params["filter"] == 'action = "geo_save"'
        assert query_params["sort"] == "created"
        return list(log)

    readers = {"geo_overrides": read, "admin_audit_log": read_log}
    pb = MagicMock()
    pb.collection.side_effect = lambda name: MagicMock(get_full_list=MagicMock(side_effect=readers[name]))
    with patch("api.services.geo_service.synced_season_years", AsyncMock(return_value=list(synced))):
        return await GeoService(pb).list_saved_names("school", year)


async def the_one(*rows: Record, of: str, **kwargs: Any) -> SavedNameItem:
    (item,) = [i for i in await saved_names(*rows, **kwargs) if i.id == of]
    return item


def moves(item: SavedNameItem) -> dict[tuple[int, ...], list[tuple[str, str, str | None]]]:
    return {tuple(c.seasons): [(m.name, m.now, m.after) for m in c.moves] for c in item.changes}


@pytest.fixture(autouse=True)
def _listed_places() -> Generator[None]:
    with (
        patch("api.services.geo_service._load_static_lookup", return_value=LISTED),
        patch("api.services.geo_service._load_static_coords", return_value={}),
    ):
        yield


@pytest.mark.parametrize("case", CASES, ids=lambda c: c["case"])
def test_saved_names_lead_where_the_sync_takes_them(case: dict[str, Any]) -> None:
    """pocketbase/sync/normalize_geographic_saved_names_test.go runs the same cases on the sync's own rules."""
    build = {"merge": merge, "mapping": mapping, "rename": rename}
    rows = in_order(*(build[r["kind"]](r["from"], r["to"], year=r.get("year", 2026)) for r in case["rows"]))
    rules = NameRules(saves_for(case.get("season", 2026), rows))

    assert {name: rules.lead(name) for name in case["leads"]} == case["leads"]


@pytest.mark.asyncio
class TestTheList:
    async def test_it_names_what_was_saved_and_what_it_became(self) -> None:
        items = await saved_names(
            merge("Oakwood Academy", "Oakwood Day School"),
            mapping("The Oaks", "Riverside Elementary"),
            rename("Rivrbank", "Riverbank Elementary", year=2025),
        )

        assert {(i.kind, i.name, i.becomes, i.year) for i in items} == {
            ("merge", "Oakwood Academy", "Oakwood Day School", 2026),
            ("mapping", "The Oaks", "Riverside Elementary", 2026),
            ("rename", "Rivrbank", "Riverbank Elementary", 2025),
        }

    async def test_an_approval_and_a_rejection_are_on_it(self) -> None:
        items = await saved_names(
            approval("Oakwood Academy"),
            rename("Riverbank", "Riverbank", lat=37.5, lng=-122.0),  # Create new, under the name it had
            rejection("The Oaks"),
        )

        assert {(i.kind, i.name, i.becomes) for i in items} == {
            ("approval", "Oakwood Academy", "Oakwood Academy"),
            ("approval", "Riverbank", "Riverbank"),
            ("rejection", "The Oaks", "The Oaks"),
        }

    async def test_a_spot_is_not_on_it(self) -> None:
        assert (
            await saved_names(
                row("canonical", "Oakwood Academy", lat=37.5, lng=-122.0),
                row("canonical", "The Oaks", nominatim_status="no_result"),
            )
            == []
        )

    async def test_it_says_who_saved_it_last_when_that_is_known(self) -> None:
        items = await saved_names(
            merge("Oakwood Academy", "Oakwood Day School"),
            mapping("The Oaks", "Riverside Elementary"),
            approval("Riverbank"),
            log=(logged("ov2", "Liam Garcia"), logged("ov2", "Emma Johnson"), logged("ov3", "")),
        )

        assert {i.kind: i.saved_by for i in items} == {
            "merge": None,  # saved before saves were logged
            "mapping": "Emma Johnson",
            "approval": "emma.johnson@example.com",
        }

    async def test_an_approval_of_a_name_merged_away_since_is_replaced(self) -> None:
        items = await saved_names(approval("Oakwood Academy"), merge("Oakwood Academy", "Oakwood Day School"))

        assert {i.kind: i.replaced for i in items} == {"approval": True, "merge": False}

    async def test_the_newest_save_comes_first_with_its_time(self) -> None:
        items = await saved_names(
            merge("Oakwood Academy", "Oakwood Day School", updated="2026-03-01 18:30:00.000Z"),
            mapping("The Oaks", "Riverside Elementary", updated="2026-03-02 06:05:00.000Z"),
        )

        assert [(i.name, i.saved_at) for i in items] == [
            ("The Oaks", "2026-03-02T06:05:00Z"),
            ("Oakwood Academy", "2026-03-01T18:30:00Z"),
        ]

    async def test_two_saves_in_one_second_are_newest_first_too(self) -> None:
        items = await saved_names(merge("Oakwood Academy", "Oakwood Day School"), mapping("The Oaks", "Riverbank"))

        assert [i.name for i in items] == ["The Oaks", "Oakwood Academy"]

    async def test_next_seasons_saves_are_on_the_list_because_they_count_here_too(self) -> None:
        rows = (
            merge("Oakwood Academy", "Oakwood Day School", year=2027),
            mapping("The Oaks", "Oakwood Day School", year=2026),
            mapping("Oaks", "Oakwood Day School", year=2025),
        )

        items = await saved_names(*rows, year=2025, synced=(2027, 2026))

        assert {i.name: (i.year, i.counts_from) for i in items} == {"The Oaks": (2026, 2025), "Oaks": (2025, 2024)}

    async def test_a_choice_next_seasons_newer_one_replaced_says_so(self) -> None:
        items = await saved_names(
            merge("Oakwood Academy", "Oakwood Day School"),
            mapping("Oakwood Academy", "Riverside Elementary", year=2027),
            synced=(2027, 2026),
        )

        assert {i.kind: i.replaced for i in items} == {"merge": True, "mapping": False}

    async def test_an_approval_next_seasons_merge_took_away_is_replaced(self) -> None:
        rows = (approval("Oakwood Academy"), merge("Oakwood Academy", "Oakwood Day School", year=2027))

        assert {i.kind: i.replaced for i in await saved_names(*rows, synced=(2027, 2026))} == {
            "approval": True,
            "merge": False,
        }

    async def test_a_choice_a_later_one_replaced_says_so(self) -> None:
        items = await saved_names(
            merge("Oakwood Academy", "Oakwood Day School"), mapping("Oakwood Academy", "Riverside Elementary")
        )

        assert {i.kind: i.replaced for i in items} == {"merge": True, "mapping": False}


@pytest.mark.asyncio
class TestWhatAnUndoChanges:
    async def test_the_name_goes_back_in_both_seasons_the_sync_redoes(self) -> None:
        item = await the_one(merge("Oakwood Academy", "Oakwood Day School", year=2025), of="ov1")

        assert moves(item) == {(2026, 2025): [("Oakwood Academy", "Oakwood Day School", GONE_BACK)]}
        assert item.unchanged_seasons == [2024]

    async def test_the_season_before_the_save_goes_back_too(self) -> None:
        item = await the_one(merge("Oakwood Academy", "Oakwood Day School"), of="ov1")

        assert moves(item) == {(2026, 2025): [("Oakwood Academy", "Oakwood Day School", GONE_BACK)]}

    async def test_a_season_two_before_the_save_is_not_named(self) -> None:
        item = await the_one(merge("Oakwood Academy", "Oakwood Day School", year=2027), of="ov1", year=2027)

        assert 2025 not in item.unchanged_seasons + [season for change in item.changes for season in change.seasons]

    async def test_a_season_before_the_save_that_is_closed_keeps_its_names(self) -> None:
        item = await the_one(merge("Oakwood Academy", "Oakwood Day School"), of="ov1", synced=(2027, 2026))

        assert list(moves(item)) == [(2027, 2026)]
        assert item.unchanged_seasons == [2025]

    async def test_closed_seasons_keep_the_name(self) -> None:
        item = await the_one(merge("Oakwood Academy", "Oakwood Day School", year=2023), of="ov1")

        assert list(moves(item)) == [(2026, 2025)]
        assert item.unchanged_seasons == [2022, 2023, 2024]

    async def test_a_save_for_a_season_the_sync_has_not_reached_changes_that_season_and_the_one_before(self) -> None:
        item = await the_one(merge("Oakwood Academy", "Oakwood Day School", year=2027), of="ov1", year=2027)

        assert list(moves(item)) == [(2027, 2026)]

    async def test_undoing_the_newer_of_two_choices_brings_the_older_back(self) -> None:
        item = await the_one(
            merge("Oakwood Academy", "Oakwood Day School"),
            mapping("Oakwood Academy", "Riverside Elementary"),
            of="ov2",
        )

        assert moves(item) == {(2026, 2025): [("Oakwood Academy", "Riverside Elementary", "Oakwood Day School")]}

    async def test_undoing_a_replaced_choice_moves_nobody(self) -> None:
        item = await the_one(
            merge("Oakwood Academy", "Oakwood Day School"),
            mapping("Oakwood Academy", "Riverside Elementary"),
            of="ov1",
        )

        assert moves(item) == {(2026, 2025): []}

    async def test_undoing_a_choice_an_older_one_already_made_moves_nobody(self) -> None:
        """Nothing newer replaced it, so the page may not blame a later choice."""
        item = await the_one(
            merge("Oakwood Academy", "Oakwood Day School", year=2025),
            mapping("Oakwood Academy", "Oakwood Day School", year=2026),
            of="ov2",
        )

        assert moves(item) == {(2026, 2025): []}
        assert not item.replaced

    async def test_a_choice_this_seasons_newer_one_replaced_stops_counting_last_season_too(self) -> None:
        item = await the_one(
            merge("Oakwood Academy", "Oakwood Day School", year=2025),
            mapping("Oakwood Academy", "Riverside Elementary", year=2026),
            of="ov1",
        )

        assert moves(item) == {(2026, 2025): []}

    async def test_a_newer_choice_for_last_season_still_counts_there(self) -> None:
        """The registrar changed only last season's name, after a save for this season."""
        item = await the_one(
            mapping("Oakwood Academy", "Riverside Elementary", year=2026),
            merge("Oakwood Academy", "Oakwood Day School", year=2025),
            of="ov2",
        )

        assert moves(item) == {
            (2026,): [],
            (2025,): [("Oakwood Academy", "Oakwood Day School", "Riverside Elementary")],
        }

    async def test_names_that_reached_it_through_the_undone_choice_stop_one_step_earlier(self) -> None:
        item = await the_one(
            mapping("The Oaks", "Oakwood Academy"), merge("Oakwood Academy", "Oakwood Day School"), of="ov2"
        )

        assert moves(item) == {
            (2026, 2025): [
                ("Oakwood Academy", "Oakwood Day School", GONE_BACK),
                ("The Oaks", "Oakwood Day School", "Oakwood Academy"),
            ]
        }

    async def test_a_name_with_its_own_choice_stays(self) -> None:
        item = await the_one(
            merge("Oakwood Academy", "Oakwood Day School"), mapping("The Oaks", "Oakwood Day School"), of="ov1"
        )

        assert item.stays == ["The Oaks"]

    async def test_a_name_the_undo_moves_is_not_said_to_stay(self) -> None:
        item = await the_one(
            merge("Oakwood Day School", "Oakwood Academy"), merge("Oakwood Academy", "Oakwood Day School"), of="ov2"
        )

        assert moves(item) == {
            (2026, 2025): [
                ("Oakwood Academy", "Oakwood Day School", GONE_BACK),
                ("Oakwood Day School", "Oakwood Day School", "Oakwood Academy"),
            ]
        }
        assert item.stays == []

    async def test_a_save_newer_than_the_viewed_season_counts_too(self) -> None:
        """Seen from 2025, where the mapping saved for 2026 already decides."""
        item = await the_one(
            merge("Oakwood Academy", "Oakwood Day School", year=2025),
            mapping("Oakwood Academy", "Riverside Elementary", year=2026),
            of="ov1",
            year=2025,
        )

        assert moves(item) == {(2026, 2025): []}
        assert item.replaced


@pytest.mark.asyncio
class TestAPlaceTheRenameMade:
    async def test_undoing_it_takes_the_name_and_its_spot_away(self) -> None:
        item = await the_one(rename("Rivrbank", "Riverbank Elementary", lat=37.5, lng=-122.0), of="ov1")

        assert (item.drops_name, item.drops_spot) == (True, True)

    async def test_a_listed_name_stays_listed(self) -> None:
        item = await the_one(rename("Rivrside", "Riverside Elementary"), of="ov1")

        assert (item.drops_name, item.drops_spot) == (False, False)

    async def test_a_name_and_spot_saved_again_since_stay(self) -> None:
        item = await the_one(
            rename("Rivrbank", "Riverbank Elementary", lat=37.5, lng=-122.0),
            row("canonical", "Riverbank Elementary", lat=37.6, lng=-122.1),
            of="ov1",
        )

        assert (item.drops_name, item.drops_spot) == (False, False)

    async def test_a_merge_makes_no_place(self) -> None:
        item = await the_one(merge("Oakwood Academy", "Riverbank Elementary"), of="ov1")

        assert (item.drops_name, item.drops_spot) == (False, False)


@pytest.mark.asyncio
class TestUndoingAnApprovalOrARejection:
    async def test_it_moves_nobody_to_another_name(self) -> None:
        for made in (approval, rejection):
            item = await the_one(made("Oakwood Academy", year=2025), of="ov1")

            assert moves(item) == {(2026, 2025): []}
            assert (item.kept_from, item.counts_from) == (None, 2024)

    async def test_an_undone_approval_takes_the_name_and_its_spots(self) -> None:
        spot = row("canonical", "Oakwood Academy", lat=37.5, lng=-122.0, year=2027)
        item = await the_one(approval("Oakwood Academy"), spot, of="ov1", synced=(2027, 2026))
        assert (item.drops_name, item.drops_spot) == (True, True)

        item = await the_one(approval("Oakwood Academy"), of="ov1")
        assert (item.drops_name, item.drops_spot) == (True, False)

    @pytest.mark.parametrize(
        "other", [approval("Oakwood Academy", year=2025), rename("The Oaks", "Oakwood Academy", year=2025)]
    )
    async def test_a_name_another_choice_makes_stays_with_its_spots(self, other: Record) -> None:
        spot = row("canonical", "Oakwood Academy", lat=37.5, lng=-122.0)
        item = await the_one(other, approval("Oakwood Academy"), spot, of="ov2")

        assert (item.kept_from, item.drops_name, item.drops_spot) == (2024, False, False)

    async def test_an_approval_of_a_later_season_keeps_the_name_only_from_there(self) -> None:
        item = await the_one(
            approval("Oakwood Academy"), approval("Oakwood Academy", year=2027), of="ov1", synced=(2027, 2026)
        )

        assert (item.kept_from, item.counts_from, item.drops_name) == (2026, 2025, True)

    async def test_a_spot_that_stays_keeps_the_name_from_its_own_season(self) -> None:
        """The spots stay while another approval holds, and a place with a spot is a known one."""
        spot = row("canonical", "Oakwood Academy", lat=37.5, lng=-122.0)
        later = approval("Oakwood Academy", year=2027)
        item = await the_one(approval("Oakwood Academy"), spot, later, of="ov1", synced=(2027, 2026))

        assert (item.kept_from, item.drops_name, item.drops_spot) == (2025, False, False)

    async def test_a_spot_on_the_approval_itself_goes_even_when_the_name_stays(self) -> None:
        created = rename("Oakwood Academy", "Oakwood Academy", lat=37.5, lng=-122.0)
        item = await the_one(approval("Oakwood Academy", year=2025), created, of="ov2")

        assert (item.kept_from, item.drops_name, item.drops_spot) == (2024, False, True)

    async def test_a_name_rejected_twice_stays_rejected(self) -> None:
        item = await the_one(rejection("Oakwood Academy", year=2025), rejection("oakwood academy"), of="ov2")

        assert item.kept_from == 2024
        assert moves(item) == {(2026, 2025): []}

    async def test_a_name_rejected_again_for_a_later_season_is_back_only_before_it(self) -> None:
        later = rejection("Oakwood Academy", year=2027)
        item = await the_one(rejection("Oakwood Academy", year=2025), later, of="ov1", synced=(2027, 2026, 2025))

        assert item.kept_from == 2026
        assert [change.seasons for change in item.changes] == [[2027, 2026], [2025]]


EDITOR = Editor(email="emma.johnson@example.com", ip="203.0.113.7")


@pytest.mark.asyncio
class TestTheUndo:
    async def test_pocketbase_takes_the_row_and_names_the_person(self) -> None:
        pb = MagicMock()

        await GeoService(pb).undo_saved_name("ov1", "Oakwood Day School", EDITOR)

        pb.send.assert_called_once_with(
            "/api/custom/geo/undo-saved-name",
            {
                "method": "POST",
                "body": {"id": "ov1", "becomes": "Oakwood Day School", "by": "emma.johnson@example.com"},
                "headers": {"X-Real-IP": "203.0.113.7"},
            },
        )

    @pytest.mark.parametrize(("status", "error"), [(404, SavedNameGoneError), (409, SavedNameChangedError)])
    async def test_a_choice_that_moved_on_is_its_own_error(self, status: int, error: type[Exception]) -> None:
        pb = MagicMock()
        pb.send.side_effect = ClientResponseError("no", status=status)

        with pytest.raises(error):
            await GeoService(pb).undo_saved_name("ov1", "Oakwood Day School", EDITOR)

    async def test_any_other_refusal_is_not_swallowed(self) -> None:
        pb = MagicMock()
        pb.send.side_effect = ClientResponseError("no", status=500)

        with pytest.raises(ClientResponseError):
            await GeoService(pb).undo_saved_name("ov1", "Oakwood Day School", EDITOR)


ID = "abcdefghijklmno"
UNDO = f"/api/geo/saved-names/{ID}/undo"
SCHOOL_2026 = {"category": "school", "year": 2026}
SLASHED = "Oakwood%20%2F%20Riverbank"  # as the page sends "Oakwood / Riverbank"
BODY = {"becomes": "Oakwood Day School"}


class TestTheRoutes:
    @pytest.fixture
    def service(self) -> Generator[MagicMock]:
        with patch("api.routers.geo._get_service") as factory:
            factory.return_value.list_saved_names = AsyncMock(return_value=[])
            factory.return_value.undo_saved_name = AsyncMock(return_value=None)
            yield factory.return_value

    def test_both_need_the_permission_a_save_needs(self) -> None:
        from api.routers.geo import list_saved_names, undo_saved_name

        assert_requires_permission(list_saved_names, Permission.METRICS_GEO)
        assert_requires_permission(undo_saved_name, Permission.METRICS_GEO)

    def test_who_gets_in(self, service: MagicMock) -> None:
        from api.routers.geo import router

        allowed = {p for p, perms in PERSONAS.items() if Permission.METRICS_GEO in perms}
        assert PERSONA_NONE not in allowed
        assert_persona_access(router, "GET", "/api/geo/saved-names?category=school&year=2026", allowed=allowed)
        assert_persona_access(router, "POST", UNDO, allowed=allowed, json=BODY)

    @staticmethod
    def _holder() -> str:
        return next(p for p, perms in PERSONAS.items() if Permission.METRICS_GEO in perms)

    def test_the_undo_is_logged_as_the_person_signed_in(self, service: MagicMock) -> None:
        from api.routers.geo import router

        who = self._holder()
        response = persona_client(router, who).post(UNDO, json=BODY)

        assert response.status_code == 204
        record_id, becomes, editor = service.undo_saved_name.await_args.args
        assert (record_id, becomes, editor.email) == (ID, "Oakwood Day School", persona_user(who).email)

    @pytest.mark.parametrize(("error", "status"), [(SavedNameGoneError, 404), (SavedNameChangedError, 409)])
    def test_a_choice_that_moved_on_is_refused(self, service: MagicMock, error: type[Exception], status: int) -> None:
        from api.routers.geo import router

        service.undo_saved_name.side_effect = error()

        assert persona_client(router, self._holder()).post(UNDO, json=BODY).status_code == status

    @pytest.mark.parametrize(
        ("path", "body", "method"),
        [
            ("overrides", {**SCHOOL_2026, "override_type": "alias", "canonical_name": "The Oaks"}, "create_override"),
            ("canonicals/Oakwood/merge", {**SCHOOL_2026, "target": "The Oaks"}, "merge_canonical"),
            ("canonicals/Oakwood/approve", SCHOOL_2026, "approve_suggested"),
            ("canonicals/Oakwood/reject", SCHOOL_2026, "reject_suggested"),
        ],
    )
    def test_a_save_is_logged_as_the_person_signed_in(
        self, service: MagicMock, path: str, body: dict[str, Any], method: str
    ) -> None:
        from api.routers.geo import router

        answers = {
            "create_override": OverrideResponse(id=ID, override_type="alias", canonical_name="The Oaks", **SCHOOL_2026)
        }
        setattr(service, method, AsyncMock(return_value=answers.get(method, 1)))
        who = self._holder()

        response = persona_client(router, who).post(f"/api/geo/{path}", json=body)

        assert response.status_code in (200, 201)
        call = getattr(service, method).await_args
        assert [a.email for a in call.args if isinstance(a, Editor)] == [persona_user(who).email]

    def test_a_name_with_a_slash_can_be_opened(self, service: MagicMock) -> None:
        from api.routers.geo import router

        service.get_sources = AsyncMock(return_value=SourcesResponse(canonical_name="Oakwood / Riverbank", sources=[]))
        response = persona_client(router, self._holder()).get(
            f"/api/geo/canonicals/{SLASHED}/sources?category=school&year=2026"
        )

        assert response.status_code == 200
        assert service.get_sources.await_args.args[1] == "Oakwood / Riverbank"

    @pytest.mark.parametrize(
        ("action", "method"),
        [("merge", "merge_canonical"), ("approve", "approve_suggested"), ("reject", "reject_suggested")],
    )
    def test_a_name_with_a_slash_can_be_decided(self, service: MagicMock, action: str, method: str) -> None:
        from api.routers.geo import router

        setattr(service, method, AsyncMock(return_value=1))
        response = persona_client(router, self._holder()).post(
            f"/api/geo/canonicals/{SLASHED}/{action}", json={**SCHOOL_2026, "target": "The Oaks"}
        )

        assert response.status_code == 200
        assert getattr(service, method).await_args.args[0] == "Oakwood / Riverbank"

    def test_a_saved_name_is_taken_back_only_by_the_undo(self) -> None:
        """A plain delete would leave no Audit Log line."""
        from api.routers.geo import router

        assert persona_client(router, self._holder()).delete(f"/api/geo/overrides/{ID}").status_code == 405


def refusal(message: str = "", **fields: str) -> ClientResponseError:
    """A 400 from PocketBase, with its own words for each field it did not take."""
    wrong = {name: {"code": code, "message": "Must be no more than 50 character(s)."} for name, code in fields.items()}
    data = {"message": message, "data": wrong}
    return ClientResponseError("Response error", url="http://pb/api/custom/geo/save-name", status=400, data=data)


TOO_LONG = "validation_max_text_constraint"
SAME_NAME = "The name would stay as it is, so there is nothing to save."
SAVES: list[tuple[str, str, dict[str, Any], str]] = [
    ("POST", "overrides", {**SCHOOL_2026, "override_type": "alias", "canonical_name": "The Oaks"}, "create_override"),
    ("PATCH", f"overrides/{ID}", {"lat": 999}, "update_override"),
    ("POST", "canonicals/Oakwood/merge", {**SCHOOL_2026, "target": "Oakwood"}, "merge_canonical"),
    ("POST", "canonicals/Oakwood/approve", SCHOOL_2026, "approve_suggested"),
    ("POST", "canonicals/Oakwood/reject", SCHOOL_2026, "reject_suggested"),
    ("POST", f"saved-names/{ID}/undo", BODY, "undo_saved_name"),
    ("POST", "batch-resolve-coords?category=school&year=2026", {}, "batch_resolve_coords"),
]


class TestARefusedSaveSaysWhy:
    """It answered 500 for every refusal, so the page said "Try again in a minute" about a save that never could work."""

    @staticmethod
    def answer(save: tuple[str, str, dict[str, Any], str], error: Exception) -> Any:
        from api.routers.geo import router

        method, path, body, call = save
        with patch("api.routers.geo._get_service") as factory:
            setattr(factory.return_value, call, AsyncMock(side_effect=error))
            who = next(p for p, perms in PERSONAS.items() if Permission.METRICS_GEO in perms)
            return persona_client(router, who).request(method, f"/api/geo/{path}", json=body)

    @pytest.mark.parametrize("save", SAVES, ids=lambda save: save[3])
    def test_every_save_passes_the_reason_on(self, save: tuple[str, str, dict[str, Any], str]) -> None:
        response = self.answer(save, refusal(SAME_NAME))

        assert (response.status_code, response.json()["detail"]) == (400, SAME_NAME)

    @pytest.mark.parametrize(
        ("field", "words"),
        [
            ("lat", "A latitude is a number from -90 to 90."),
            ("lng", "A longitude is a number from -180 to 180."),
            ("state", "The state is too long."),
            ("city", "The city is too long."),
            ("canonical_name", "The name is empty or too long."),
            ("raw_value", "The name is empty or too long."),
            ("year", "It can't be saved as it is."),
        ],
    )
    def test_a_field_pocketbase_does_not_take_is_named(self, field: str, words: str) -> None:
        response = self.answer(SAVES[0], refusal("Failed to create record.", **{field: TOO_LONG}))

        assert (response.status_code, response.json()["detail"]) == (400, words)

    def test_pocketbases_own_wording_stays_out(self) -> None:
        """A spot is stored by PocketBase's general route, whose messages are for developers."""
        url = "http://pb/api/collections/geo_overrides/records"
        error = ClientResponseError("no", url=url, status=400, data={"message": "Failed to create record.", "data": {}})

        assert self.answer(SAVES[0], error).json()["detail"] == "It can't be saved as it is."

    @pytest.mark.parametrize(("status", "answered"), [(401, 403), (403, 403), (404, 404), (500, 502), (0, 502)])
    def test_the_others_keep_their_kind(self, status: int, answered: int) -> None:
        response = self.answer(SAVES[0], ClientResponseError("no", status=status))

        assert response.status_code == answered
