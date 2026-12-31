"""The nightly finds the spot of a town abroad by itself, and finding it approves nothing.

The geocoder is always faked: no test may call the real one.
"""

from collections.abc import Generator
from datetime import UTC, datetime, timedelta
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from api.services.geo_service import NO_ANSWER_YET, TOWNS_A_NIGHT, geocode_location
from tests.unit.api.test_geo_autofill import GEOCODER, answers, asked
from tests.unit.api.test_geo_overrides_apply import FakePB, mapping, override, service

pytestmark = pytest.mark.asyncio

NOW = datetime.now(UTC)
LAST_NIGHT = NOW - timedelta(hours=24)
LONDON = (51.507, -0.128)


def town(name: str, country: str, **fields: Any) -> Any:
    return mapping(name, name, category="city", address_country=country, **fields)


def saved(override_type: str, name: str, **fields: Any) -> Any:
    fields = {"category": "city", "updated": LAST_NIGHT, "created": LAST_NIGHT, **fields}
    times = {field: f"{fields[field]:%Y-%m-%d %H:%M:%S.000Z}" for field in ("created", "updated")}
    return override(override_type, name, **fields | times)


def found(name: str = "London", **fields: Any) -> Any:
    """What the nightly keeps of a town it found."""
    return saved(
        "canonical",
        name,
        **{"address_country": "GB", "lat": LONDON[0], "lng": LONDON[1], "nominatim_status": "resolved", **fields},
    )


def place(lat: float, lng: float, country: str, importance: float, kind: str = "city") -> dict[str, Any]:
    """One answer in the shape OpenStreetMap sends."""
    return {
        "lat": str(lat),
        "lon": str(lng),
        "importance": importance,
        "addresstype": kind,
        "address": {"country_code": country},
    }


@pytest.fixture
def geocoder() -> Generator[AsyncMock]:
    client = AsyncMock()
    client.__aenter__.return_value = client
    client.__aexit__.return_value = False
    with patch(GEOCODER, return_value=client):
        answers(client.get, place(*LONDON, "gb", 0.89))
        yield client.get


@pytest.fixture(autouse=True)
def pause() -> Generator[AsyncMock]:
    with patch("asyncio.sleep", AsyncMock()) as sleep:
        yield sleep


def kept(pb: FakePB) -> list[dict[str, Any]]:
    return [call.args[0] for call in pb.overrides.create.call_args_list]


class TestATownAbroadGetsItsSpot:
    async def test_it_is_asked_for_with_its_country_and_kept(self, geocoder: AsyncMock) -> None:
        pb = FakePB(mappings=[town("London", "GB"), town("London", "gb")])

        done = await service(pb).find_towns_abroad(2026)

        assert (done.asked, done.found) == (1, 1)
        assert kept(pb) == [
            {
                "category": "city",
                "override_type": "canonical",
                "canonical_name": "London",
                "address_country": "GB",
                "year": 2026,
                "lat": LONDON[0],
                "lng": LONDON[1],
                "nominatim_status": "resolved",
                "notes": "",
            }
        ]

    async def test_only_the_town_and_the_country_go_out(self, geocoder: AsyncMock) -> None:
        in_use = town("London", "GB", original_value="london", address_state="England", address_city="london")

        await service(FakePB(mappings=[in_use])).find_towns_abroad(2026)

        sent = asked(geocoder)
        assert {k: v for k, v in sent.items() if k not in ("format", "addressdetails", "limit")} == {
            "city": "London",
            "country": "GB",
            "countrycodes": "gb",
        }

    @pytest.mark.parametrize(
        "typed",
        [
            "12 Oak Road",
            "London N1 9GU",
            "Flat B, London",
            "Oakdale Road",
            "Rue Oakdale",
            "Oakdale Close",
            "Oakdale Crescent",
            "Oakdale Way",
            "Oakdale Court",
            "Oakdale Gardens",
            "Oakdale Terrace",
            "Oakdale Boulevard",
            "Oakdaler Straße",
            "Oakdalestrasse",
            "Rua Oakdale",
            "Chemin Oakdale",
            "c/o Emma Johnson",
            "London (Johnson)",
            "emma@example.com",
        ],
    )
    async def test_what_may_be_more_than_a_town_is_never_sent(self, geocoder: AsyncMock, typed: str) -> None:
        pb = FakePB(mappings=[town(typed, "GB")])

        await service(pb).find_towns_abroad(2026)

        geocoder.assert_not_called()
        assert kept(pb) == []

    @pytest.mark.parametrize(
        "name", ["Tel-Aviv", "San José", "St. Gallen", "L'Aquila", "Chester-le-Street", "Ashby Magna", "תל אביב"]
    )
    async def test_a_town_may_be_spelled_as_towns_are(self, geocoder: AsyncMock, name: str) -> None:
        await service(FakePB(mappings=[town(name, "GB")])).find_towns_abroad(2026)

        assert asked(geocoder)["city"] == name

    @pytest.mark.parametrize("countries", [("US",), ("",), ("GB", "US"), ("GB", ""), ("GB", "CA"), ("England",)])
    async def test_a_town_not_surely_in_one_country_abroad_is_not_asked_for(
        self, geocoder: AsyncMock, countries: tuple[str, ...]
    ) -> None:
        await service(FakePB(mappings=[town("London", country) for country in countries])).find_towns_abroad(2026)

        geocoder.assert_not_called()


class TestADoubtfulAnswerGivesNoDot:
    async def test_two_towns_of_that_name_far_apart(self, geocoder: AsyncMock) -> None:
        """Windsor in Ontario, or the one in Nova Scotia?"""
        answers(geocoder, place(42.32, -83.04, "ca", 0.60), place(44.99, -64.14, "ca", 0.45, "town"))
        pb = FakePB(mappings=[town("Windsor", "CA")])

        done = await service(pb).find_towns_abroad(2026)

        assert (done.asked, done.found) == (1, 0)
        assert [(row["nominatim_status"], row.get("lat")) for row in kept(pb)] == [("no_result", None)]

    async def test_a_hamlet_of_that_name_is_no_doubt(self, geocoder: AsyncMock) -> None:
        answers(geocoder, place(*LONDON, "gb", 0.89), place(55.0, -3.0, "gb", 0.25, "hamlet"))

        assert await geocode_location("", "London", "", "GB", sure=True) == LONDON

    async def test_the_same_town_twice_is_no_doubt(self, geocoder: AsyncMock) -> None:
        """London is Greater London and the City of London, two miles apart."""
        answers(geocoder, place(*LONDON, "gb", 0.89), place(51.516, -0.092, "gb", 0.70))

        assert await geocode_location("", "London", "", "GB", sure=True) == LONDON

    async def test_a_whole_state_is_not_a_town(self, geocoder: AsyncMock) -> None:
        answers(geocoder, place(19.35, -99.6, "mx", 0.7, "state"))

        assert await geocode_location("", "Oakdale", "", "MX", sure=True) is None

    async def test_approving_a_name_takes_the_first_answer_as_before(self, geocoder: AsyncMock) -> None:
        answers(geocoder, place(42.32, -83.04, "ca", 0.60), place(44.99, -64.14, "ca", 0.45, "town"))

        assert await geocode_location("", "Windsor", "", "CA") == (42.32, -83.04)


class TestEachTownIsAskedForOnce:
    @pytest.mark.parametrize("row", [found(), found(nominatim_status="no_result", lat=0, lng=0)])
    async def test_one_with_an_answer_is_left_alone(self, geocoder: AsyncMock, row: Any) -> None:
        pb = FakePB([row], [town("London", "GB")])

        await service(pb).find_towns_abroad(2026)

        geocoder.assert_not_called()

    @pytest.mark.parametrize(
        "row",
        [
            saved("canonical", "London"),
            saved("canonical", "London", raw_value="London"),
            saved("canonical", "London", raw_value="Londen"),
            saved("canonical", "London", lat=51.5, lng=-0.1),
            saved("merge", "London", merged_into="Greater London"),
            saved("rejected", "london"),
        ],
        ids=["approved", "approved with a lookup", "renamed to", "spot typed", "merged away", "rejected"],
    )
    async def test_one_that_staff_decided_about_is_never_touched(self, geocoder: AsyncMock, row: Any) -> None:
        pb = FakePB([row], [town("London", "GB")])

        await service(pb).find_towns_abroad(2026)

        geocoder.assert_not_called()
        assert (kept(pb), pb.overrides.update.call_args) == ([], None)


class TestATownOfAnotherCountry:
    """The same name in another country is another town, so what was found for the one says nothing about the other."""

    async def test_it_is_asked_for_and_kept_beside_the_first(self, geocoder: AsyncMock) -> None:
        ontario = (42.98, -81.25)
        answers(geocoder, place(*ontario, "ca", 0.60))
        pb = FakePB([found(year=2025)], [town("London", "CA")])

        await service(pb).find_towns_abroad(2026)

        assert [(row["address_country"], row["lat"]) for row in kept(pb)] == [("CA", ontario[0])]
        pb.overrides.update.assert_not_called()

    async def test_each_is_asked_for_once(self, geocoder: AsyncMock) -> None:
        rows = [found(), found(address_country="CA", lat=42.98, lng=-81.25)]
        for country in ("GB", "CA"):
            await service(FakePB(rows, [town("London", country)])).find_towns_abroad(2026)

        geocoder.assert_not_called()

    async def test_the_first_still_counts_toward_the_nights_cap(self, geocoder: AsyncMock) -> None:
        rows = [found(f"Oak{'a' * n}", updated=NOW) for n in range(1, TOWNS_A_NIGHT + 1)]
        in_use = [town("Oaka", "CA")]

        done = await service(FakePB(rows, in_use)).find_towns_abroad(2026)

        assert (done.asked, done.waiting) == (0, 1)

    @pytest.mark.parametrize("countries", [("CA",), ("GB", "CA")], ids=["only there", "in both"])
    async def test_the_map_does_not_draw_its_campers_in_the_first(self, countries: tuple[str, ...]) -> None:
        pb = FakePB([found()], [town("London", country) for country in countries])

        assert await service(pb).place_coords(2026) == []

    async def test_the_map_draws_each_season_in_its_own_country(self) -> None:
        rows = [found(), found(address_country="CA", lat=42.98, lng=-81.25)]

        for country, lat in (("gb", LONDON[0]), ("CA", 42.98)):
            places = await service(FakePB(rows, [town("London", country)])).place_coords(2026)
            assert [p.lat for p in places] == [lat]

    async def test_geo_data_does_not_call_it_located(self) -> None:
        pb = FakePB([found(), saved("canonical", "London", address_country="CA")], [town("London", "CA")])

        gaps = await service(pb).get_gaps("city", 2026)
        listed = await service(pb).search_canonicals("city", "london", 2026)

        assert [gap.name for gap in gaps.canonical_no_coords] == ["London"]
        assert [e.has_coords for e in listed.results if e.canonical_name == "London"] == [False]

    async def test_fill_them_all_in_looks_it_up(self, geocoder: AsyncMock) -> None:
        answers(geocoder, place(42.98, -81.25, "ca", 0.60))
        pb = FakePB([found(), saved("canonical", "London", address_country="CA")], [town("London", "CA")])

        assert (await service(pb).batch_resolve_coords("city", 2026))["resolved"] == 1


class TestNoAnswerIsTriedAgain:
    async def test_it_is_marked_and_not_called_looked_up(self, geocoder: AsyncMock) -> None:
        geocoder.side_effect = TimeoutError
        pb = FakePB(mappings=[town("London", "GB")])

        done = await service(pb).find_towns_abroad(2026)

        assert (done.asked, done.no_answer) == (1, 1)
        assert [(row["nominatim_status"], row["notes"]) for row in kept(pb)] == [("no_result", NO_ANSWER_YET)]

    async def test_the_next_night_asks_again_and_keeps_the_spot_in_the_same_row(self, geocoder: AsyncMock) -> None:
        waiting = found(id="w1", lat=0, lng=0, nominatim_status="no_result", notes=NO_ANSWER_YET)
        pb = FakePB([waiting], [town("London", "GB")])

        await service(pb).find_towns_abroad(2026)

        row_id, body = pb.overrides.update.call_args.args
        assert (row_id, body["lat"], body["nominatim_status"], body["notes"]) == ("w1", LONDON[0], "resolved", "")
        assert kept(pb) == []

    async def test_the_other_season_of_the_same_night_does_not(self, geocoder: AsyncMock) -> None:
        waiting = found(lat=0, lng=0, nominatim_status="no_result", notes=NO_ANSWER_YET, updated=NOW)

        await service(FakePB([waiting], [town("London", "GB")])).find_towns_abroad(2026)

        geocoder.assert_not_called()

    async def test_it_gives_up_after_a_week(self, geocoder: AsyncMock) -> None:
        waiting = found(
            lat=0, lng=0, nominatim_status="no_result", notes=NO_ANSWER_YET, created=NOW - timedelta(days=8)
        )

        await service(FakePB([waiting], [town("London", "GB")])).find_towns_abroad(2026)

        geocoder.assert_not_called()

    async def test_a_name_approved_while_it_waits_is_still_looked_up_by_fill_them_all_in(
        self, geocoder: AsyncMock
    ) -> None:
        rows = [
            found(lat=0, lng=0, nominatim_status="no_result", notes=NO_ANSWER_YET),
            saved("canonical", "London", address_country="GB"),
        ]

        result = await service(FakePB(rows, [town("London", "GB")])).batch_resolve_coords("city", 2026)

        assert result["resolved"] == 1


class TestTheServiceIsNotOverused:
    async def test_it_waits_a_second_after_each_town(self, geocoder: AsyncMock, pause: AsyncMock) -> None:
        await service(FakePB(mappings=[town("London", "GB"), town("Leeds", "GB")])).find_towns_abroad(2026)

        assert [call.args for call in pause.call_args_list] == [(1.0,), (1.0,)]

    async def test_a_night_has_a_cap_that_both_seasons_share(self, geocoder: AsyncMock) -> None:
        earlier = [found(f"Leeds {'x' * n}", updated=NOW) for n in range(1, 6)]
        in_use = [town("Oak" + "a" * n, "GB") for n in range(1, TOWNS_A_NIGHT + 1)]

        done = await service(FakePB(earlier, in_use)).find_towns_abroad(2026)

        assert geocoder.call_count == TOWNS_A_NIGHT - 5
        assert done.waiting == 5

    async def test_it_stops_when_nobody_answers(self, geocoder: AsyncMock) -> None:
        geocoder.side_effect = TimeoutError
        in_use = [town("Oak" + "a" * n, "GB") for n in range(1, 11)]

        done = await service(FakePB(mappings=in_use)).find_towns_abroad(2026)

        assert (geocoder.call_count, done.waiting) == (3, 7)


class TestASpotApprovesNothing:
    async def test_the_name_still_waits_for_staff(self) -> None:
        gaps = await service(FakePB([found()], [town("London", "GB")])).get_gaps("city", 2026)

        assert [gap.name for gap in gaps.non_canonical_ungrouped] == ["London"]
        assert gaps.canonical_no_coords == []

    async def test_a_town_not_found_shows_as_today(self) -> None:
        looked_up = found(lat=0, lng=0, nominatim_status="no_result")

        gaps = await service(FakePB([looked_up], [town("London", "GB")])).get_gaps("city", 2026)

        assert [gap.name for gap in gaps.non_canonical_ungrouped] == ["London"]

    async def test_the_list_still_offers_approve_and_knows_the_country(self) -> None:
        listed = await service(FakePB([found()], [town("London", "GB")])).search_canonicals("city", "london", 2026)

        (entry,) = [e for e in listed.results if e.canonical_name == "London"]
        assert (entry.source, entry.country, entry.has_coords) == ("suggested", "GB", True)

    async def test_a_town_nobody_lives_in_any_more_is_not_listed_for_its_spot(self) -> None:
        listed = await service(FakePB([found("Leeds")])).search_canonicals("city", "leeds", 2026)

        assert "Leeds" not in [e.canonical_name for e in listed.results]

    async def test_a_name_approved_after_it_is_approved_with_its_spot(self) -> None:
        rows = [found(), saved("canonical", "London", address_country="GB")]
        pb = FakePB(rows, [town("London", "GB")])

        gaps = await service(pb).get_gaps("city", 2026)
        listed = await service(pb).search_canonicals("city", "london", 2026)

        assert (gaps.total_gaps, gaps.matched) == (0, 1)
        assert [(e.source, e.has_coords) for e in listed.results if e.canonical_name == "London"] == [("manual", True)]

    async def test_a_later_seasons_lookup_leaves_what_staff_saved_in_the_list(self) -> None:
        approved = saved("canonical", "London", city="London", state="England", year=2025)

        listed = await service(FakePB([approved, found()], [town("London", "GB")])).search_canonicals("city", "", 2026)

        (entry,) = [e for e in listed.results if e.canonical_name == "London"]
        assert (entry.source, entry.city, entry.state, entry.has_coords) == ("verified", "London", "England", True)

    async def test_a_rejected_name_is_not_offered_for_its_later_lookup(self) -> None:
        rows = [saved("canonical", "London", year=2025), saved("rejected", "London", year=2025), found()]

        listed = await service(FakePB(rows)).search_canonicals("city", "london", 2026)

        assert "London" not in [e.canonical_name for e in listed.results]

    async def test_the_map_draws_it(self) -> None:
        places = await service(FakePB([found()])).place_coords(2026)

        assert [(p.category, p.name, p.lat, p.lng) for p in places] == [("city", "London", *LONDON)]

    async def test_a_spot_staff_typed_beats_a_later_seasons_lookup(self) -> None:
        typed = saved("canonical", "London", lat=51.6, lng=-0.2, year=2026)

        places = await service(FakePB([typed, found(year=2027)])).place_coords(2026)

        assert [(p.lat, p.lng) for p in places] == [(51.6, -0.2)]


async def saved_names(*rows: Any) -> list[Any]:
    """Saved Name Changes, as the page lists them."""
    log = MagicMock()
    log.get_full_list.return_value = []
    pb = FakePB(list(rows))
    with (
        patch.object(pb, "collection", lambda name: pb.overrides if name == "geo_overrides" else log),
        patch("api.services.geo_service.synced_season_years", AsyncMock(return_value=[2026, 2025])),
    ):
        return await service(pb).list_saved_names("city", 2026)


async def test_undo_says_a_name_is_dropped_though_its_spot_was_looked_up() -> None:
    """Only a rename still makes it a name, from 2026 on. The lookup of the season before doesn't."""
    items = await saved_names(
        found(id="s1", year=2025),
        saved("canonical", "London", id="a1", raw_value="London", year=2025),
        saved("canonical", "London", id="r1", raw_value="Londen", year=2026),
    )

    (approval,) = [item for item in items if item.kind == "approval"]
    assert (approval.kept_from, approval.drops_name, approval.drops_spot) == (2025, True, False)


async def test_an_approval_rejected_since_reads_as_replaced_though_its_spot_was_looked_up_later() -> None:
    items = await saved_names(
        saved("canonical", "London", id="a1", raw_value="London", year=2025),
        saved("rejected", "London", id="x1", year=2025),
        found(id="s1", year=2026),
    )

    assert [item.replaced for item in items if item.kind == "approval"] == [True]
