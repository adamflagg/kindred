"""Auto-fill All looks up only places the map can't draw, and refuses an answer from somewhere else.

These run on the shipped city list. The geocoder is always faked: no test may call the real one.
"""

from collections.abc import Generator
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from api.schemas.geo import OverrideCreate
from api.services.geo_service import geocode_location
from tests.unit.api.test_geo_overrides_apply import EDITOR, FakePB, mapping, override, service

pytestmark = pytest.mark.asyncio

GEOCODER = "api.services.geo_service.httpx.AsyncClient"


def hit(lat: float, lng: float, region: str) -> dict[str, Any]:
    """One answer in the shape OpenStreetMap sends. `region` is its ISO code, "US-MA"."""
    country, _, _ = region.partition("-")
    address = {"ISO3166-2-lvl4": region, "state": STATE_NAMES[region], "country_code": country.lower()}
    return {"lat": str(lat), "lon": str(lng), "address": address}


STATE_NAMES = {
    "US-MA": "Massachusetts",
    "US-CA": "California",
    "US-WA": "Washington",
    "GB-ENG": "England",
    "AU-WA": "Western Australia",
    "CA-ON": "Ontario",
}
IN_ENGLAND = hit(52.2, 0.12, "GB-ENG")
IN_MASSACHUSETTS = hit(42.37, -71.1, "US-MA")


@pytest.fixture
def geocoder() -> Generator[AsyncMock]:
    """The geocoder's `get`. A test sets what it answers with `answers`."""
    client = AsyncMock()
    client.__aenter__.return_value = client
    client.__aexit__.return_value = False
    with patch(GEOCODER, return_value=client), patch("asyncio.sleep", AsyncMock()):
        answers(client.get)
        yield client.get


def answers(get: AsyncMock, *hits: dict[str, Any]) -> None:
    response = MagicMock()
    response.json.return_value = list(hits)
    get.return_value = response


def asked(get: AsyncMock) -> dict[str, Any]:
    params: dict[str, Any] = get.call_args.kwargs["params"]
    return params


def city_in_use(name: str) -> Any:
    return mapping(name.partition(",")[0], name, category="city")


class TestATownTheMapPlacesIsNotMissing:
    async def test_it_is_not_on_the_missing_list(self) -> None:
        gaps = await service(FakePB(mappings=[city_in_use("Cambridge, MA")])).get_gaps("city", 2026)

        assert gaps.total_gaps == 0

    async def test_the_list_of_names_says_it_has_a_spot(self) -> None:
        pb = FakePB(mappings=[city_in_use("Cambridge, MA")])

        found = await service(pb).search_canonicals("city", "Cambridge, MA", 2026)

        assert [entry.has_coords for entry in found.results] == [True]

    async def test_autofill_leaves_it_alone(self, geocoder: AsyncMock) -> None:
        pb = FakePB(mappings=[city_in_use("Cambridge, MA")])

        result = await service(pb).batch_resolve_coords("city", 2026)

        geocoder.assert_not_called()
        pb.overrides.create.assert_not_called()
        assert result["resolved"] == 0


class TestAutofillFindsAnApprovedPlaceThatIsNotListed:
    async def test_a_town_is_asked_for_by_its_own_name_and_state(self, geocoder: AsyncMock) -> None:
        pb = FakePB(
            [override("canonical", "Oakdale Springs, CA", category="city")], [city_in_use("Oakdale Springs, CA")]
        )
        answers(geocoder, hit(37.9, -122.3, "US-CA"))

        result = await service(pb).batch_resolve_coords("city", 2026)

        assert result["resolved"] == 1
        assert {k: asked(geocoder)[k] for k in ("city", "state", "country")} == {
            "city": "Oakdale Springs",
            "state": "CA",
            "country": "US",
        }
        saved = pb.overrides.create.call_args.args[0]
        assert (saved["canonical_name"], saved["lat"], saved["lng"]) == ("Oakdale Springs, CA", 37.9, -122.3)

    async def test_a_school_is_looked_for_in_the_city_and_state_it_was_approved_with(self, geocoder: AsyncMock) -> None:
        approved = override("canonical", "Hillcrest Academy", city="Oakdale", state="CA")
        answers(geocoder, hit(37.9, -122.3, "US-CA"))

        result = await service(FakePB([approved], [mapping("hillcrest", "Hillcrest Academy")])).batch_resolve_coords(
            "school", 2026
        )

        assert result["resolved"] == 1
        assert asked(geocoder)["q"] == "Hillcrest Academy Oakdale CA"

    async def test_a_place_abroad_is_held_to_its_country(self, geocoder: AsyncMock) -> None:
        approved = override("canonical", "Cambridge", category="city", address_country="GB")
        answers(geocoder, IN_MASSACHUSETTS, IN_ENGLAND)

        pb = FakePB([approved], [city_in_use("Cambridge")])
        await service(pb).batch_resolve_coords("city", 2026)

        saved = pb.overrides.create.call_args.args[0]
        assert (saved["lat"], saved["lng"]) == (52.2, 0.12)

    async def test_a_lookup_that_got_no_answer_is_tried_again_next_time(self, geocoder: AsyncMock) -> None:
        """A place marked as looked up is never asked for again, so only an answer may mark it."""
        pb = FakePB(
            [override("canonical", "Oakdale Springs, CA", category="city")], [city_in_use("Oakdale Springs, CA")]
        )
        geocoder.side_effect = TimeoutError

        result = await service(pb).batch_resolve_coords("city", 2026)

        assert result["skipped_names"] == ["Oakdale Springs, CA"]
        pb.overrides.create.assert_not_called()

    async def test_a_place_the_geocoder_does_not_know_is_asked_for_once(self, geocoder: AsyncMock) -> None:
        pb = FakePB(
            [override("canonical", "Oakdale Springs, CA", category="city")], [city_in_use("Oakdale Springs, CA")]
        )

        await service(pb).batch_resolve_coords("city", 2026)

        assert pb.overrides.create.call_args.args[0]["nominatim_status"] == "no_result"

    async def test_it_names_every_place_still_without_a_spot(self, geocoder: AsyncMock) -> None:
        """Also one it looked up before and never asks for again: staff read this to know what is left by hand."""
        rows = [
            override("canonical", "Oakdale Springs, CA", category="city", nominatim_status="no_result"),
            override("canonical", "Riverton, MA", category="city"),
        ]
        in_use = [city_in_use("Oakdale Springs, CA"), city_in_use("Riverton, MA")]
        answers(geocoder, IN_MASSACHUSETTS)

        result = await service(FakePB(rows, in_use)).batch_resolve_coords("city", 2026)

        assert (result["resolved"], result["not_placed"]) == (1, ["Oakdale Springs, CA"])

    async def test_a_place_it_just_failed_to_find_is_still_without_a_spot(self, geocoder: AsyncMock) -> None:
        pb = FakePB(
            [override("canonical", "Oakdale Springs, CA", category="city")], [city_in_use("Oakdale Springs, CA")]
        )

        result = await service(pb).batch_resolve_coords("city", 2026)

        assert (result["resolved"], result["not_placed"]) == (0, ["Oakdale Springs, CA"])

    async def test_it_tells_no_answer_from_not_found(self, geocoder: AsyncMock) -> None:
        """The next run asks again about the first; the second is for staff to add by hand."""
        rows = [
            override("canonical", "Oakdale Springs, CA", category="city"),
            override("canonical", "Riverton, MA", category="city"),
        ]
        in_use = [city_in_use("Oakdale Springs, CA"), city_in_use("Riverton, MA")]
        nothing_found = MagicMock()
        nothing_found.json.return_value = []

        def answer(*_args: Any, params: dict[str, Any], **_kwargs: Any) -> MagicMock:
            if params["state"] == "CA":
                raise TimeoutError
            return nothing_found

        geocoder.side_effect = answer

        result = await service(FakePB(rows, in_use)).batch_resolve_coords("city", 2026)

        assert (result["no_answer"], result["not_placed"]) == (
            ["Oakdale Springs, CA"],
            ["Oakdale Springs, CA", "Riverton, MA"],
        )

    @pytest.mark.parametrize("decision", ["merge", "rejected"])
    async def test_a_name_staff_gave_up_since_is_not_looked_up(self, geocoder: AsyncMock, decision: str) -> None:
        rows = [
            override("canonical", "Oakdale Springs, CA", category="city"),
            override(decision, "Oakdale Springs, CA", category="city"),
        ]

        await service(FakePB(rows, [city_in_use("Oakdale Springs, CA")])).batch_resolve_coords("city", 2026)

        geocoder.assert_not_called()


class TestAnAnswerFromElsewhereIsRefused:
    async def test_a_hit_outside_the_state_is_refused(self, geocoder: AsyncMock) -> None:
        answers(geocoder, IN_ENGLAND)

        assert await geocode_location("", "Cambridge", "MA") is None

    async def test_the_first_hit_inside_the_state_is_taken(self, geocoder: AsyncMock) -> None:
        answers(geocoder, IN_ENGLAND, IN_MASSACHUSETTS)

        assert await geocode_location("", "Cambridge", "MA") == (42.37, -71.1)

    async def test_a_us_state_is_not_the_same_letters_abroad(self, geocoder: AsyncMock) -> None:
        answers(geocoder, hit(-31.9, 115.8, "AU-WA"), hit(47.6, -122.3, "US-WA"))

        assert await geocode_location("", "Perth", "WA") == (47.6, -122.3)

    @pytest.mark.parametrize("state", ["Massachusetts", "ma"])
    async def test_a_state_may_be_typed_in_full_or_in_small_letters(self, geocoder: AsyncMock, state: str) -> None:
        answers(geocoder, IN_ENGLAND, IN_MASSACHUSETTS)

        assert await geocode_location("", "Cambridge", state) == (42.37, -71.1)

    async def test_a_province_counts_as_a_state(self, geocoder: AsyncMock) -> None:
        answers(geocoder, hit(43.65, -79.38, "CA-ON"))

        assert await geocode_location("", "Toronto", "ON") == (43.65, -79.38)

    async def test_an_answer_that_does_not_say_where_it_is_is_refused(self, geocoder: AsyncMock) -> None:
        answers(geocoder, {"lat": "42.37", "lon": "-71.1"})

        assert await geocode_location("", "Cambridge", "MA") is None

    @pytest.mark.parametrize("country", ["", "US"])
    async def test_without_a_state_nothing_is_asked(self, geocoder: AsyncMock, country: str) -> None:
        """No answer could be checked."""
        answers(geocoder, IN_MASSACHUSETTS)

        assert await geocode_location("", "Cambridge", "", country) is None
        geocoder.assert_not_called()

    async def test_creating_a_town_by_hand_asks_for_the_town(self, geocoder: AsyncMock) -> None:
        answers(geocoder, IN_ENGLAND, IN_MASSACHUSETTS)
        typed = OverrideCreate(
            category="city",
            override_type="canonical",
            canonical_name="Cambridge, MA",
            city="Cambridge",
            state="MA",
            year=2026,
        )

        saved = await service(FakePB()).create_override(typed, EDITOR)

        assert (saved.lat, saved.lng) == (42.37, -71.1)
        assert "q" not in asked(geocoder)

    @pytest.mark.parametrize("name", ["Oakdale Springs, CA", "Oakdale Springs"])
    async def test_a_town_created_by_hand_is_looked_up_by_its_name_not_its_neighbours(
        self, geocoder: AsyncMock, name: str
    ) -> None:
        """The City box may hold the larger town next door. The name says which town it is, as in Auto-fill All."""
        answers(geocoder, hit(37.9, -122.3, "US-CA"))
        typed = OverrideCreate(
            category="city",
            override_type="canonical",
            canonical_name=name,
            city="Riverside",
            state="CA",
            year=2026,
        )

        await service(FakePB()).create_override(typed, EDITOR)

        assert (asked(geocoder)["city"], asked(geocoder)["state"]) == ("Oakdale Springs", "CA")

    async def test_a_country_after_the_name_does_not_replace_the_state(self, geocoder: AsyncMock) -> None:
        answers(geocoder, IN_ENGLAND)
        typed = OverrideCreate(
            category="city",
            override_type="canonical",
            canonical_name="Cambridge, UK",
            city="Cambridge",
            state="England",
            year=2026,
        )

        saved = await service(FakePB()).create_override(typed, EDITOR)

        assert (saved.lat, saved.lng) == (52.2, 0.12)

    @pytest.mark.parametrize("country", ["USA", "United States", "us"])
    async def test_the_us_may_be_written_any_way(self, geocoder: AsyncMock, country: str) -> None:
        answers(geocoder, IN_MASSACHUSETTS)

        assert await geocode_location("", "Cambridge", "MA", country) == (42.37, -71.1)
        assert asked(geocoder)["countrycodes"] == "us"

    @pytest.mark.parametrize(("state", "country", "codes"), [("MA", "", "us"), ("", "GB", "gb")])
    async def test_only_that_country_is_searched(
        self, geocoder: AsyncMock, state: str, country: str, codes: str
    ) -> None:
        """Only the first five answers come back, so namesakes in other countries could crowd out the right one."""
        await geocode_location("Hillcrest Academy", "Cambridge", state, country)

        assert asked(geocoder)["countrycodes"] == codes
