"""Where a school name stands when the state has several schools of it: near the campers who go there.

These run on the real list, which is public.
"""

from __future__ import annotations

import pytest
from pocketbase.models.record import Record

from tests.unit.api.test_geo_overrides_apply import FakePB, mapping, override, service

pytestmark = pytest.mark.asyncio


class TestASchoolNameSeveralTownsHave:
    """The list has one spot for the name and the others beside it. The one nearest its campers is drawn and named."""

    @staticmethod
    def _from(*towns: str, name: str = "Piedmont Middle", state: str = "CA") -> list[Record]:
        return [
            mapping(name, name, person=f"p{i}", address_city=town, address_state=state) for i, town in enumerate(towns)
        ]

    async def test_the_dot_stands_near_its_campers(self) -> None:
        pb = FakePB(mappings=self._from("Oakland", "piedmont", "Fresno"))

        places = await service(pb).place_coords(2026)

        assert [place.model_dump() for place in places] == [
            {"category": "school", "name": "Piedmont Middle", "lat": 37.8226, "lng": -122.2345}
        ]
        assert (
            'category = "school" && year = 2026' in pb.mappings.get_full_list.call_args.kwargs["query_params"]["filter"]
        )

    async def test_a_camper_in_two_sessions_counts_once(self) -> None:
        twice = self._from("San Jose")
        pb = FakePB(mappings=[*twice, *twice, *twice, *self._from("", "Oakland", "Oakland")])

        places = await service(pb).place_coords(2026)

        assert [(place.lat, place.lng) for place in places] == [(37.8226, -122.2345)]

    async def test_a_spot_staff_saved_wins(self) -> None:
        saved = override("canonical", "Piedmont Middle", lat=37.5, lng=-122.0)
        pb = FakePB([saved], self._from("Oakland"))

        places = await service(pb).place_coords(2026)

        assert [(place.lat, place.lng) for place in places] == [(37.5, -122.0)]

    @pytest.mark.parametrize("rows", [("", "Nowhere At All"), ()])
    async def test_without_a_town_the_map_keeps_its_own_spot(self, rows: tuple[str, ...]) -> None:
        assert await service(FakePB(mappings=self._from(*rows))).place_coords(2026) == []

    async def test_a_name_one_town_has_is_not_moved(self) -> None:
        pb = FakePB(mappings=self._from("Oakland", name="Park Side Elementary"))
        assert await service(pb).place_coords(2026) == []

    async def test_geo_data_names_the_same_town(self) -> None:
        geo = service(FakePB(mappings=self._from("Oakland")))

        found = (await geo.search_canonicals("school", "Piedmont Middle", 2026)).results
        sources = await geo.get_sources("school", "Piedmont Middle", 2026)

        assert [(entry.canonical_name, entry.city, entry.state) for entry in found] == [
            ("Piedmont Middle", "Piedmont", "CA")
        ]
        assert (sources.city, sources.state) == ("Piedmont", "CA")

    async def test_geo_data_finds_it_by_that_town(self) -> None:
        geo = service(FakePB(mappings=self._from("Oakland")))
        found = (await geo.search_canonicals("school", "San Jose", 2026, in_use_only=True)).results
        assert found == []
