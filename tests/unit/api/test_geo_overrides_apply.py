"""What staff save on Geographic Data has to hold: coordinates, approvals, renames and corrections.

The rows are the SDK's own `Record`, built with the zeros PocketBase really sends for an empty number field.
A `Mock` with `lat=None` hid the bug these tests are about: an override saved without coordinates read back as
0,0, a point in the Atlantic.
"""

from __future__ import annotations

from collections.abc import Generator
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi.testclient import TestClient
from pocketbase.models.record import Record

from api.schemas.geo import OverrideCreate
from api.services.geo_service import GeoService
from api.services.season_facts_repository import Editor

pytestmark = pytest.mark.asyncio

EDITOR = Editor(email="emma.johnson@example.com", ip="203.0.113.7")

LISTED = {"riverside elementary": "Riverside Elementary"}


def override(override_type: str, canonical_name: str, **fields: Any) -> Record:
    """A `geo_overrides` row as PocketBase returns it: empty text is "", an empty number is 0."""
    row = {
        "id": "ov1",
        "collectionId": "x",
        "collectionName": "geo_overrides",
        "category": "school",
        "override_type": override_type,
        "raw_value": "",
        "canonical_name": canonical_name,
        "city": "",
        "state": "",
        "address_country": "",
        "lat": 0,
        "lng": 0,
        "merged_into": "",
        "notes": "",
        "year": 2026,
        "nominatim_status": "",
    }
    return Record({**row, **fields})


def mapping(original: str, normalized: str, **fields: Any) -> Record:
    row = {
        "id": "m1",
        "collectionId": "y",
        "collectionName": "normalized_mappings",
        "category": "school",
        "original_value": original,
        "normalized_value": normalized,
        "confidence": 1,
        "person": "p1",
        "year": 2026,
        "address_city": "",
        "address_state": "",
        "address_country": "",
    }
    return Record({**row, **fields})


class FakePB:
    """One mock per collection, so a test can read what was asked of and written to each. A choice about a name goes to
    PocketBase's own route instead (`saves`)."""

    def __init__(self, overrides: list[Record] | None = None, mappings: list[Record] | None = None) -> None:
        self.overrides = MagicMock()
        self.overrides.get_full_list.return_value = overrides or []
        self.overrides.create.side_effect = lambda body: override(**body)
        self.overrides.update.side_effect = lambda row_id, body: override(**body, id=row_id)
        self.mappings = MagicMock()
        self.mappings.get_full_list.return_value = mappings or []
        self.saves = MagicMock(side_effect=self._save)

    @staticmethod
    def _save(row: dict[str, Any]) -> dict[str, Any]:
        """What the route answers: the stored row, without the person."""
        kept = {field: value for field, value in row.items() if field != "by"}
        return {**vars(override("canonical", "")), **kept}

    def send(self, path: str, request: dict[str, Any]) -> dict[str, Any]:
        assert (path, request["method"]) == ("/api/custom/geo/save-name", "POST")
        assert request["headers"] == {"X-Real-IP": EDITOR.ip}
        answer: dict[str, Any] = self.saves(request["body"])
        return answer

    def collection(self, name: str) -> MagicMock:
        return {"geo_overrides": self.overrides, "normalized_mappings": self.mappings}[name]


@pytest.fixture(autouse=True)
def _listed_places() -> Generator[None]:
    """One listed school, with no coordinates of its own. The tests save for 2026, and 2025 is closed."""
    with (
        patch("api.services.geo_service._load_static_lookup", return_value=LISTED),
        patch("api.services.geo_service._load_static_coords", return_value={}),
        patch("api.services.geo_service._load_static_location", return_value={}),
        patch("api.services.geo_service.geocode_location", AsyncMock(return_value=None)),
        patch("api.services.geo_service.synced_season_years", AsyncMock(return_value=[2027, 2026])),
    ):
        yield


def service(pb: FakePB) -> GeoService:
    return GeoService(pb)  # type: ignore[arg-type]


class TestZeroZeroIsNoCoordinates:
    async def test_an_override_saved_without_coordinates_reads_as_having_none(self) -> None:
        pb = FakePB(
            [
                override("canonical", "Riverside Elementary", lat=37.5, lng=-122.0),
                override("alias", "Riverside Elementary", raw_value="riverside elem"),
            ]
        )

        located, alias = await service(pb).list_overrides("school", 2026)

        assert (located.lat, located.lng) == (37.5, -122.0)
        assert (alias.lat, alias.lng) == (None, None)

    async def test_a_place_the_lookup_could_not_find_stays_on_the_missing_list(self) -> None:
        pb = FakePB(
            [override("canonical", "Riverside Elementary", nominatim_status="no_result")],
            [mapping("riverside elem", "Riverside Elementary")],
        )

        gaps = await service(pb).get_gaps("school", 2026)

        assert [gap.name for gap in gaps.canonical_no_coords] == ["Riverside Elementary"]

    async def test_the_canonical_list_does_not_call_that_place_located(self) -> None:
        pb = FakePB(
            [override("canonical", "Riverside Elementary", nominatim_status="no_result")],
            [mapping("riverside elem", "Riverside Elementary")],
        )

        found = await service(pb).search_canonicals("school", "riverside", 2026)

        assert [entry.has_coords for entry in found.results] == [False]

    async def test_autofill_still_looks_up_a_place_that_only_has_a_name_mapped_to_it(self) -> None:
        pb = FakePB(
            [override("alias", "Riverside Elementary", raw_value="riverside elem")],
            [mapping("riverside elem", "Riverside Elementary")],
        )

        with (
            patch("api.services.geo_service.geocode_location", AsyncMock(return_value=(37.5, -122.0))),
            patch("asyncio.sleep", AsyncMock()),
        ):
            result = await service(pb).batch_resolve_coords("school", 2026)

        assert result["resolved"] == 1


class TestAnApprovedNameIsKnown:
    """Approve and Create new save a name without coordinates. It then lacks a spot, not a decision."""

    async def test_an_approved_name_moves_from_unresolved_to_missing_coordinates(self) -> None:
        pb = FakePB(
            [override("canonical", "Oakwood Academy")],
            [mapping("oakwood", "Oakwood Academy"), mapping("Oakwood Acad", "Oakwood Academy")],
        )

        gaps = await service(pb).get_gaps("school", 2026)

        assert [gap.name for gap in gaps.canonical_no_coords] == ["Oakwood Academy"]
        assert gaps.non_canonical_grouped == []
        assert gaps.non_canonical_ungrouped == []

    async def test_only_the_newest_decision_about_a_name_counts(self) -> None:
        pb = FakePB(
            [override("canonical", "Oakwood Academy", year=2025), override("rejected", "Oakwood Academy")],
            [mapping("oakwood", "Oakwood Academy")],
        )

        gaps = await service(pb).get_gaps("school", 2026)

        assert gaps.canonical_no_coords == []
        assert [gap.name for gap in gaps.non_canonical_ungrouped] == ["Oakwood Academy"]

    async def test_mapping_another_name_to_it_does_not_undo_the_approval(self) -> None:
        pb = FakePB(
            [
                override("canonical", "Oakwood Academy"),
                override("alias", "Oakwood Academy", raw_value="the oaks"),
            ],
            [mapping("oakwood", "Oakwood Academy")],
        )

        gaps = await service(pb).get_gaps("school", 2026)

        assert [gap.name for gap in gaps.canonical_no_coords] == ["Oakwood Academy"]


class TestTheNewestSaveWins:
    """Two rows about one place can both hold coordinates, and one name can be mapped twice."""

    @pytest.mark.parametrize("read", ["get_gaps", "search_canonicals", "batch_resolve_coords"])
    async def test_overrides_are_read_oldest_first(self, read: str) -> None:
        pb = FakePB()
        geo = service(pb)

        if read == "search_canonicals":
            await geo.search_canonicals("school", "", 2026)
        else:
            await getattr(geo, read)("school", 2026)

        assert pb.overrides.get_full_list.call_args.kwargs["query_params"]["sort"] == "updated"


class TestASaveCountsForTheSeasonBeforeToo:
    """Else a comparison of the two seasons says a place is gone that only has a new name."""

    async def test_a_name_approved_for_next_season_is_known_in_this_one(self) -> None:
        pb = FakePB([override("canonical", "Oakwood Academy", year=2027)], [mapping("oakwood", "Oakwood Academy")])

        gaps = await service(pb).get_gaps("school", 2026)

        assert [gap.name for gap in gaps.canonical_no_coords] == ["Oakwood Academy"]
        assert "year <= 2027" in pb.overrides.get_full_list.call_args.kwargs["query_params"]["filter"]

    async def test_this_seasons_newer_save_wins_over_next_seasons(self) -> None:
        pb = FakePB(
            [override("rejected", "Oakwood Academy", year=2027), override("canonical", "Oakwood Academy")],
            [mapping("oakwood", "Oakwood Academy")],
        )

        gaps = await service(pb).get_gaps("school", 2026)

        assert [gap.name for gap in gaps.canonical_no_coords] == ["Oakwood Academy"]

    async def test_a_save_moves_last_seasons_campers_while_it_is_still_synced(self) -> None:
        for save in ("merge", "map", "reject"):
            pb = FakePB(mappings=[mapping("oaks", "The Oaks", id="m27", year=2027), mapping("oaks", "The Oaks")])
            geo = service(pb)

            if save == "merge":
                await geo.merge_canonical("The Oaks", "Oakwood Academy", "school", 2027, EDITOR)
            elif save == "map":
                body = resolve("alias", "The Oaks", "Oakwood Academy").model_copy(update={"year": 2027})
                await geo.create_override(body, EDITOR)
            else:
                await geo.reject_suggested("The Oaks", "school", 2027, EDITOR)

            query = pb.mappings.get_full_list.call_args.kwargs["query_params"]["filter"]
            assert "(year = 2027 || year = 2026)" in query
            changed = pb.mappings.delete if save == "reject" else pb.mappings.update
            assert [call.args[0] for call in changed.call_args_list] == ["m27", "m1"]

    async def test_a_closed_season_is_left_as_it_is(self) -> None:
        pb = FakePB()

        await service(pb).merge_canonical("The Oaks", "Oakwood Academy", "school", 2026, EDITOR)

        query = pb.mappings.get_full_list.call_args.kwargs["query_params"]["filter"]
        assert "year = 2026" in query
        assert "2025" not in query

    @pytest.mark.parametrize("kind", ["merge", "rejected"])
    async def test_a_closed_season_still_lists_a_name_its_campers_have(self, kind: str) -> None:
        """Its sign-ups keep the old name until Normalize Geo is run for it, so off the list nobody could find them."""
        pb = FakePB(
            [override(kind, "The Oaks", merged_into="Oakwood Academy" if kind == "merge" else "")],
            [mapping("oaks", "The Oaks", year=2025)],
        )

        found = await service(pb).search_canonicals("school", "Oaks", 2025)

        assert [(entry.canonical_name, entry.camper_count) for entry in found.results] == [("The Oaks", 1)]


class TestTheMapsOwnRead:
    async def test_a_spot_saved_last_season_is_on_this_seasons_map(self) -> None:
        pb = FakePB([override("canonical", "Oakwood Academy", lat=37.5, lng=-122.0, year=2025)])

        places = await service(pb).place_coords(2026)

        assert [place.model_dump() for place in places] == [
            {"category": "school", "name": "Oakwood Academy", "lat": 37.5, "lng": -122.0}
        ]
        assert "year <= 2027" in pb.overrides.get_full_list.call_args.kwargs["query_params"]["filter"]

    async def test_a_corrected_spot_replaces_the_older_one(self) -> None:
        pb = FakePB(
            [
                override("canonical", "Oakwood Academy", lat=37.5, lng=-122.0, year=2025),
                override("canonical", "Oakwood Academy", lat=38.1, lng=-121.4),
            ]
        )

        places = await service(pb).place_coords(2026)

        assert [(place.lat, place.lng) for place in places] == [(38.1, -121.4)]
        assert pb.overrides.get_full_list.call_args.kwargs["query_params"]["sort"] == "updated"

    async def test_a_later_row_without_coordinates_does_not_move_or_hide_the_place(self) -> None:
        pb = FakePB(
            [
                override("canonical", "Oakwood Academy", lat=37.5, lng=-122.0),
                override("alias", "Oakwood Academy", raw_value="oakwood"),
                override("canonical", "Oakwood Academy", nominatim_status="no_result"),
            ]
        )

        places = await service(pb).place_coords(2026)

        assert [(place.lat, place.lng) for place in places] == [(37.5, -122.0)]

    async def test_one_name_in_two_categories_is_two_places(self) -> None:
        pb = FakePB(
            [
                override("canonical", "Springfield", lat=37.5, lng=-122.0),
                override("canonical", "Springfield", category="city", lat=38.1, lng=-121.4),
            ]
        )

        places = await service(pb).place_coords(2026)

        assert [(place.category, place.lat) for place in places] == [("school", 37.5), ("city", 38.1)]


class TestWhoMayReadWhat:
    @pytest.fixture
    def viewer(self) -> Generator[TestClient]:
        """Someone signed in with no permissions at all."""
        from api.main import create_app
        from bunking.auth_middleware import AuthUser, get_current_user

        user = AuthUser(username="viewer", email="viewer@example.com", display_name="Viewer", groups=[], is_admin=False)
        user.permissions = set()
        pb = FakePB([override("canonical", "Oakwood Academy", lat=37.5, lng=-122.0, notes="moved in spring")])
        app = create_app()
        app.dependency_overrides[get_current_user] = lambda: user
        with patch("api.routers.geo.pb", pb):
            yield TestClient(app)

    async def test_a_viewer_reads_names_and_coordinates_and_nothing_else(self, viewer: TestClient) -> None:
        response = viewer.get("/api/geo/place-coords?year=2026")

        assert response.status_code == 200
        assert response.json() == [{"category": "school", "name": "Oakwood Academy", "lat": 37.5, "lng": -122.0}]

    async def test_the_full_list_stays_behind_its_permission(self, viewer: TestClient) -> None:
        assert viewer.get("/api/geo/overrides?category=school&year=2026").status_code == 403


def resolve(override_type: Any, raw_value: str, canonical_name: str) -> OverrideCreate:
    """What the Resolve box sends: `alias` to map to an entry, `canonical` to create one."""
    return OverrideCreate(
        category="school",
        override_type=override_type,
        raw_value=raw_value,
        canonical_name=canonical_name,
        year=2026,
    )


class TestResolvingAName:
    @pytest.mark.parametrize("override_type", ["alias", "canonical"])
    async def test_the_campers_move_to_the_new_name_on_save(self, override_type: str) -> None:
        pb = FakePB(
            mappings=[mapping("oakwod", "Oakwod Academy", id="m1"), mapping("Oakwod Acad", "Oakwod Academy", id="m2")]
        )

        await service(pb).create_override(resolve(override_type, "Oakwod Academy", "Oakwood Academy"), EDITOR)

        query = pb.mappings.get_full_list.call_args.kwargs["query_params"]["filter"]
        assert 'category = "school" && year = 2026' in query
        assert 'normalized_value = "Oakwod Academy"' in query
        assert [call.args for call in pb.mappings.update.call_args_list] == [
            ("m1", {"normalized_value": "Oakwood Academy"}),
            ("m2", {"normalized_value": "Oakwood Academy"}),
        ]

    async def test_fixing_one_typed_spelling_moves_the_campers_who_typed_it(self) -> None:
        """ "Fix" on a source variant sends the spelling itself, not the name it is listed under."""
        pb = FakePB(mappings=[mapping("oakwod", "Riverside Elementary")])

        await service(pb).create_override(resolve("alias", "oakwod", "Oakwood Academy"), EDITOR)

        assert 'original_value = "oakwod"' in pb.mappings.get_full_list.call_args.kwargs["query_params"]["filter"]
        assert pb.mappings.update.call_count == 1

    async def test_creating_an_entry_under_its_own_name_moves_nobody(self) -> None:
        pb = FakePB(mappings=[mapping("oakwood", "Oakwood Academy")])

        await service(pb).create_override(resolve("canonical", "Oakwood Academy", "Oakwood Academy"), EDITOR)

        pb.mappings.update.assert_not_called()

    async def test_saving_coordinates_moves_nobody(self) -> None:
        pb = FakePB(mappings=[mapping("oakwood", "Oakwood Academy")])

        await service(pb).create_override(
            OverrideCreate(
                category="school", override_type="canonical", canonical_name="Oakwood Academy", lat=1, lng=2, year=2026
            ),
            EDITOR,
        )

        pb.mappings.update.assert_not_called()

    @pytest.mark.parametrize("override_type", ["alias", "canonical"])
    async def test_pocketbase_saves_it_with_the_person_who_chose_it(self, override_type: str) -> None:
        """Its route writes the row and the Audit Log line together. Resolving a name again rewrites its row there."""
        pb = FakePB()

        saved = await service(pb).create_override(resolve(override_type, "oakwod", "Oakwood Academy"), EDITOR)

        (row,), _ = pb.saves.call_args
        assert row == {
            "category": "school",
            "override_type": override_type,
            "raw_value": "oakwod",
            "canonical_name": "Oakwood Academy",
            "city": "",
            "state": "",
            "merged_into": "",
            "notes": "",
            "year": 2026,
            "by": "emma.johnson@example.com",
        }
        assert (saved.id, saved.canonical_name) == ("ov1", "Oakwood Academy")
        pb.overrides.create.assert_not_called()

    async def test_a_typed_spot_chooses_no_name_so_it_is_stored_as_before(self) -> None:
        pb = FakePB()
        spot = OverrideCreate(
            category="school", override_type="canonical", canonical_name="Oakwood Academy", lat=1, lng=2, year=2026
        )

        await service(pb).create_override(spot, EDITOR)

        pb.saves.assert_not_called()
        assert pb.overrides.create.call_args.args[0]["lat"] == 1


class TestKeepingAName:
    """Approve, and picking the name itself in the Resolve box, save the same way: "this name is right"."""

    @staticmethod
    async def keep(pb: FakePB, name: str, category: str, spot: tuple[float, float] | None, **place: str) -> AsyncMock:
        with patch("api.services.geo_service.geocode_location", AsyncMock(return_value=spot)) as lookup:
            await service(pb).approve_suggested(name, category, 2026, EDITOR, **place)
        return lookup

    async def test_a_town_gets_its_spot_with_the_approval(self) -> None:
        pb = FakePB()

        lookup = await self.keep(pb, "Oakdale Springs, CA", "city", (37.9, -122.3), city="oakdale", state="CA")

        lookup.assert_awaited_once_with("", "Oakdale Springs", "CA", "")
        row = pb.saves.call_args.args[0]
        assert (row["lat"], row["lng"]) == (37.9, -122.3)
        # PocketBase reads a row with a spot and no raw_value as a spot alone, not as an approval.
        assert (row["override_type"], row["raw_value"], row["canonical_name"]) == (
            "canonical",
            "Oakdale Springs, CA",
            "Oakdale Springs, CA",
        )
        pb.overrides.create.assert_not_called()

    async def test_a_town_abroad_is_looked_up_in_its_country(self) -> None:
        lookup = await self.keep(FakePB(), "Haifa", "city", None, city="haifa", country="IL")

        lookup.assert_awaited_once_with("", "Haifa", "", "IL")

    async def test_a_town_the_lookup_does_not_find_is_approved_without_a_spot(self) -> None:
        pb = FakePB()

        await self.keep(pb, "Bramblewick, CA", "city", None, city="Bramblewick", state="CA")

        row = pb.saves.call_args.args[0]
        assert row["canonical_name"] == "Bramblewick, CA"
        assert "lat" not in row

    @pytest.mark.parametrize("category", ["school", "congregation"])
    async def test_only_a_town_is_looked_up(self, category: str) -> None:
        """The town beside a school is where its campers live. "Fill them all in" looks for it when staff ask."""
        lookup = await self.keep(FakePB(), "Oakwood Academy", category, (1.0, 2.0), city="Oakdale", state="CA")

        lookup.assert_not_called()


class TestASavedDecisionIsNotReportedAsLost:
    """The decision is one row; moving the page's own campers comes after it, and the next sync does that anyway.

    An error there used to answer 500, so the page said "That wasn't saved" about a merge that would still happen.
    """

    @pytest.mark.parametrize("save", ["a mapping", "a merge", "a rejection"])
    async def test_a_failure_after_the_row_is_saved_does_not_fail_the_save(self, save: str) -> None:
        pb = FakePB(mappings=[mapping("oakwod", "Oakwod Academy", id="m1"), mapping("Oakwod Acad", "Oakwod Academy")])
        pb.mappings.update.side_effect = pb.mappings.delete.side_effect = [None, TimeoutError("PocketBase is busy")]
        geo = service(pb)

        if save == "a mapping":
            await geo.create_override(resolve("alias", "Oakwod Academy", "Riverside Elementary"), EDITOR)
        elif save == "a merge":
            assert await geo.merge_canonical("Oakwod Academy", "Riverside Elementary", "school", 2026, EDITOR) == 1
        else:
            assert await geo.reject_suggested("Oakwod Academy", "school", 2026, EDITOR) == 1

        pb.saves.assert_called_once()

    async def test_a_refused_row_still_fails_the_save_and_moves_nobody(self) -> None:
        pb = FakePB(mappings=[mapping("oakwod", "Oakwod Academy")])
        pb.saves.side_effect = RuntimeError("refused")

        with pytest.raises(RuntimeError):
            await service(pb).merge_canonical("Oakwod Academy", "Riverside Elementary", "school", 2026, EDITOR)

        pb.mappings.update.assert_not_called()
