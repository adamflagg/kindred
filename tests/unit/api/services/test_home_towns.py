"""A camper's town before the nightly Normalize Geo has named it: the name the nightly will give, at once."""

from types import SimpleNamespace
from typing import Any

import pytest

from api.services.extractors import abroad_towns, extract_city
from api.services.home_towns import HouseholdAddress, NamedTown, name_towns, set_countries


def _person(city: str, state: str = "", *, country: str = "US", named: str = "", id: str = "new") -> Any:
    return SimpleNamespace(
        id=id, address_city=city, address_state=state, address_country=country, normalized_city=named
    )


def _town_of(person: Any, season: list[NamedTown] | None = None, saves: list[Any] | None = None) -> str:
    name_towns([person], season or [], saves or [])
    return extract_city(person)


def _merge(name: str, into: str) -> Any:
    return SimpleNamespace(id=name, override_type="merge", raw_value="", canonical_name=name, merged_into=into)


def _mapping(typed: str, name: str) -> Any:
    return SimpleNamespace(id=typed, override_type="alias", raw_value=typed, canonical_name=name, merged_into="")


class TestNameTowns:
    @pytest.mark.parametrize(
        ("city", "state", "name"),
        [
            ("Denver", "CO", "Denver, CO"),
            ("denver ", "Colorado", "Denver, CO"),
            ("Berkeley", "CA", "Berkeley, CA"),
            ("Dublin", "CA", "Dublin, CA"),
            ("Dublin", "OH", "Dublin, OH"),
            # The town list lacks it: the state still belongs to it
            ("Quillfeather", "CO", "Quillfeather, CO"),
        ],
    )
    def test_a_us_town_has_its_state(self, city: str, state: str, name: str) -> None:
        assert _town_of(_person(city, state)) == name

    @pytest.mark.parametrize("country", ["", "US", "USA", "United States"])
    def test_every_way_an_address_says_the_us(self, country: str) -> None:
        assert _town_of(_person("Denver", "CO", country=country)) == "Denver, CO"

    @pytest.mark.parametrize("state", ["", "Leinster", "CA"])
    def test_a_town_abroad_stays_as_typed(self, state: str) -> None:
        assert _town_of(_person("Dublin", state, country="IE")) == "Dublin"

    @pytest.mark.parametrize("city", ["TBA", "", None])
    def test_no_town_stays_no_town(self, city: Any) -> None:
        assert _town_of(_person(city, "CO")) == ""

    def test_a_name_the_nightly_gave_is_never_touched(self) -> None:
        assert _town_of(_person("Denver", "CO", named="Lakewood, CO")) == "Lakewood, CO"

    def test_the_season_calls_the_same_address_something_else(self) -> None:
        """Staff merged it, or the family's spelling joined a group: the new camper joins the same row."""
        season = [NamedTown("Winnetka", "CA", "US", "Los Angeles, CA")]

        assert _town_of(_person(" winnetka", "CA"), season) == "Los Angeles, CA"

    def test_the_same_words_elsewhere_are_another_town(self) -> None:
        season = [NamedTown("Winnetka", "CA", "US", "Los Angeles, CA")]

        assert _town_of(_person("Winnetka", "IL"), season) == "Winnetka, IL"
        assert _town_of(_person("Winnetka", "", country="IE"), season) == "Winnetka"

    def test_a_new_spelling_joins_the_seasons_name(self) -> None:
        abroad = [NamedTown("Tel Aviv", "", "IL", "Tel Aviv")]
        here = [NamedTown("Quillfeather", "CO", "US", "Quillfeather, CO")]

        assert _town_of(_person("tel-aviv", "", country="IL"), abroad) == "Tel Aviv"
        assert _town_of(_person("Quilfeather", "CO"), here) == "Quillfeather, CO"

    def test_same_named_towns_of_two_new_campers_stay_apart(self) -> None:
        people = [_person("Dublin", "CA"), _person("Dublin", "OH"), _person("Dublin", country="IE")]
        name_towns(people, [], [])

        assert [extract_city(p) for p in people] == ["Dublin, CA", "Dublin, OH", "Dublin"]

    @pytest.mark.parametrize(("city", "state"), [("Denver", "Colorado"), ("Denver, CO", "CO"), ("Denverr", "CO")])
    def test_another_spelling_of_a_renamed_town_joins_its_row(self, city: str, state: str) -> None:
        season = [NamedTown("Denver", "CO", "US", "Greater Denver, CO")]

        assert _town_of(_person(city, state), season) == "Greater Denver, CO"

    def test_another_spelling_of_a_renamed_town_abroad_joins_its_row(self) -> None:
        season = [NamedTown("Tel Aviv", "", "IL", "Tel Aviv-Yafo")]

        assert _town_of(_person("tel-aviv", country="IL"), season) == "Tel Aviv-Yafo"
        assert _town_of(_person("tel-aviv", country="IE"), season) == "tel-aviv"

    def test_a_town_renamed_today_keeps_its_name_until_the_nightly(self) -> None:
        """The save moves the mappings at once, but the town's other campers only with Normalize Geo."""
        emma = _person("Denver", "CO", named="Denver, CO", id="emma")
        liam, olivia = _person("Denver", "CO", id="liam"), _person("Denverr", "CO", id="olivia")
        name_towns(
            [emma, liam, olivia],
            [NamedTown("Denver", "CO", "US", "Greater Denver, CO", "emma")],
            [_merge("Denver, CO", "Greater Denver, CO")],
        )

        assert [extract_city(p) for p in (emma, liam, olivia)] == ["Denver, CO"] * 3

    def test_a_camper_who_moved_today_does_not_give_the_new_town_the_old_name(self) -> None:
        moved = _person("London", country="GB", named="Berkeley, CA", id="emma")
        new = _person("London", country="GB", id="liam")
        name_towns([moved, new], [NamedTown("Berkeley", "CA", "US", "Berkeley, CA", "emma")], [])

        assert extract_city(new) == "London"

    def test_the_first_camper_of_the_season_follows_what_staff_saved(self) -> None:
        saves = [_merge("Winnetka, CA", "Los Angeles, CA"), _mapping("the valley", "Los Angeles, CA")]

        assert _town_of(_person("Winnetka", "CA"), saves=saves) == "Los Angeles, CA"
        assert _town_of(_person("The Valley", "CA"), saves=saves) == "Los Angeles, CA"
        assert _town_of(_person("Winnetka", "IL"), saves=saves) == "Winnetka, IL"


HOMES = {
    "home": HouseholdAddress("Dublin", "IE"),
    "childhood": HouseholdAddress("Dublin", "US"),
    "elsewhere": HouseholdAddress("Reno", "US"),
}


class TestSetCountries:
    """The household the address came from says the country, chosen as normalize_geographic.go chooses it."""

    def _country(self, age: float, childhood: str, own: str) -> Any:
        person = SimpleNamespace(
            address_city="Dublin", age=age, primary_childhood_household=childhood or None, household=own
        )
        set_countries([person], HOMES)
        return person.address_country

    def test_a_child_reads_the_childhood_household_first(self) -> None:
        assert self._country(12, "childhood", "home") == "US"

    def test_an_adult_reads_their_own_first(self) -> None:
        assert self._country(21, "childhood", "home") == "IE"

    def test_a_household_in_another_town_did_not_give_the_address(self) -> None:
        assert self._country(12, "elsewhere", "home") == "IE"

    def test_no_household_with_that_town_says_nothing(self) -> None:
        assert self._country(12, "elsewhere", "gone") == ""


class TestAbroadTowns:
    def test_a_town_where_every_camper_lives_abroad(self) -> None:
        persons = {
            1: _person("Dublin", country="IE"),
            2: _person("Dublin", "CA", named="Dublin, CA"),
            3: _person("Denver", "CO", country="", named="Denver, CO"),
        }

        assert abroad_towns({1, 2, 3}, persons) == {"Dublin"}

    def test_a_name_a_us_camper_shares_is_not_abroad(self) -> None:
        """Only a season never run through today's Normalize Geo holds a US town without its state."""
        persons = {1: _person("Dublin", country="IE"), 2: _person("Dublin", "CA", named="Dublin")}

        assert abroad_towns({1, 2}, persons) == set()

    def test_only_the_campers_asked_about_count(self) -> None:
        persons = {1: _person("Dublin", country="IE"), 2: _person("Dublin", "CA", named="Dublin")}

        assert abroad_towns({1, 9}, persons) == {"Dublin"}

    def test_a_camper_whose_country_nobody_read_is_not_abroad(self) -> None:
        assert abroad_towns({1}, {1: SimpleNamespace(address_city="London", normalized_city="")}) == set()

    def test_a_camper_who_moved_abroad_today_does_not_take_the_old_town_along(self) -> None:
        """The hourly sync brings the new address, the nightly the new name."""
        persons = {1: _person("London", country="GB", named="Berkeley, CA")}

        assert abroad_towns({1}, persons) == set()

    def test_a_camper_who_moved_to_the_us_today_does_not_bring_the_town_abroad_along(self) -> None:
        persons = {
            1: _person("Dublin", country="IE", named="Dublin"),
            2: _person("Boston", "MA", named="Dublin"),
        }

        assert abroad_towns({1, 2}, persons) == {"Dublin"}

    def test_a_town_abroad_typed_with_two_letters_after_it_is_abroad(self) -> None:
        """WA is Western Australia here."""
        persons = {1: _person("Perth, WA", country="AU", named="Perth, WA")}

        assert abroad_towns({1}, persons) == {"Perth, WA"}

    def test_a_town_abroad_that_staff_renamed_is_abroad(self) -> None:
        persons = {1: _person("tel-aviv", country="IL", named="Tel Aviv-Yafo")}

        assert abroad_towns({1}, persons) == {"Tel Aviv-Yafo"}
