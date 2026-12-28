"""A group of spellings keeps the name it is known by: staff's, then the list's, then last season's.

Each season is grouped on its own, so without this the plainest spelling typed that year names the group, and a
name staff saved a season ago no longer finds it.
"""

import pytest

from bunking.geo_normalizer.normalizer import (
    CITY_ALIASES,
    KnownName,
    KnownNameKind,
    _load_city_location,
    normalize_values,
)


def known(kind: KnownNameKind, *names: str, country: str = "") -> list[KnownName]:
    return [KnownName(name=name, kind=kind, country=country) for name in names]


def named(category: str, values: list[str], names: list[KnownName], state: str = "CA") -> dict[str, str]:
    items = [{"value": value, "state": state, "country": "US"} for value in values]
    return {value: result["canonical"] for value, result in normalize_values(category, items, names).items()}


SPELLINGS = ["Quillfeather Academy", "Quillfeather Academy School"]
KEPT = "The Quillfeather Academy School"


class TestAGroupKeepsItsName:
    @pytest.mark.parametrize("kind", ["approved", "saved", "last_season"])
    def test_the_known_name_beats_the_plainest_typed(self, kind: KnownNameKind) -> None:
        assert set(named("school", SPELLINGS, []).values()) == {"Quillfeather Academy"}
        assert set(named("school", SPELLINGS, known(kind, KEPT)).values()) == {KEPT}

    def test_synagogues_too(self) -> None:
        typed = ["Beth Quillfeather", "Congregation Beth Quillfeather"]
        assert set(named("congregation", typed, []).values()) == {"Beth Quillfeather"}
        kept = "Temple Beth Quillfeather"
        assert set(named("congregation", typed, known("last_season", kept)).values()) == {kept}

    def test_towns_too(self) -> None:
        typed = ["Quillfeather Hills", "Quillfeather Hill"]
        assert set(named("city", typed, []).values()) == {"Quillfeather Hill, CA"}
        kept = "Quillfeather Hills, CA"
        assert set(named("city", typed, known("last_season", kept)).values()) == {kept}

    def test_a_known_name_nobody_typed_like_is_not_in_the_answer(self) -> None:
        assert named("school", ["Thistledown Academy"], known("saved", KEPT)) == {
            "Thistledown Academy": "Thistledown Academy"
        }

    def test_nothing_typed_is_nothing_named(self) -> None:
        assert named("school", [], known("saved", KEPT)) == {}


class TestWhoWins:
    def test_staff_before_last_season(self) -> None:
        names = [*known("last_season", "Quillfeather Academy School"), *known("approved", KEPT)]
        assert set(named("school", SPELLINGS, names).values()) == {KEPT}

    def test_two_names_side_by_side_last_season_stay_two(self) -> None:
        names = known("approved", KEPT) + known("last_season", KEPT, "Quillfeather Academy")
        assert named("school", ["Quillfeather Academy", KEPT], names) == {
            "Quillfeather Academy": "Quillfeather Academy",
            KEPT: KEPT,
        }

    def test_two_saved_names_are_never_joined(self) -> None:
        assert named("school", SPELLINGS, known("approved", *SPELLINGS)) == {name: name for name in SPELLINGS}

    @pytest.mark.parametrize("kind", ["saved", "last_season"])
    def test_a_listed_name_before_a_misspelling_somebody_saved(self, kind: KnownNameKind) -> None:
        assert named("school", ["Berkeley High School", "Berkely High"], known(kind, "Berkely High")) == {
            "Berkeley High School": "Berkeley High",
            "Berkely High": "Berkeley High",
        }

    def test_an_approved_name_keeps_its_group_when_the_list_learns_it(self) -> None:
        typed = ["Berkeley High School", "Berkely High"]
        assert set(named("school", typed, known("approved", "Berkely High")).values()) == {"Berkely High"}

    def test_a_listed_name_gathers_nobody_else(self) -> None:
        """A school typed without its level is joined by the camper's town, not because the list has the longer name."""
        assert named("school", ["Rosa Parks"], known("last_season", "Rosa Parks Elementary")) == {
            "Rosa Parks": "Rosa Parks"
        }

    def test_schools_of_two_levels_stay_apart_under_a_name_without_one(self) -> None:
        typed = ["Quillfeather Middle", "Quillfeather High"]
        result = named("school", typed, known("last_season", "Quillfeather"))
        assert len(set(result.values())) == 2


class TestTowns:
    def test_a_real_place_before_a_name_last_season_had(self) -> None:
        assert named("city", ["Oaklnd"], known("last_season", "Oaklnd, CA")) == {"Oaklnd": "Oakland, CA"}

    def test_a_short_form_reads_as_a_place_on_the_list(self) -> None:
        assert [town for town in CITY_ALIASES.values() if town not in _load_city_location()] == []

    def test_a_town_never_takes_a_name_from_another_state(self) -> None:
        assert named("city", ["Quillfeather Hill"], known("last_season", "Quillfeather Hills, CO")) == {
            "Quillfeather Hill": "Quillfeather Hill, CA"
        }


class TestVentura:
    """The city's official name is San Buenaventura. Families, and so the list, call it Ventura."""

    TYPED = ("Ventura", "VENTURA", "ventura, ca", "Ventura CA", "San Buenaventura", "san buenaventura, CA")

    @pytest.mark.parametrize("state", ["CA", ""])
    def test_both_names_are_one_city(self, state: str) -> None:
        assert set(named("city", [*self.TYPED], [], state).values()) == {"Ventura, CA"}

    def test_it_is_a_listed_place(self) -> None:
        assert "Ventura, CA" in _load_city_location()
        assert "San Buenaventura, CA" not in _load_city_location()

    @pytest.mark.parametrize("kind", ["saved", "last_season"])
    def test_the_list_before_the_name_it_had_last_season(self, kind: KnownNameKind) -> None:
        names = known(kind, "San Buenaventura, CA", "Ventura, NM")
        assert set(named("city", [*self.TYPED], names).values()) == {"Ventura, CA"}

    def test_a_name_staff_approved_stays_theirs(self) -> None:
        names = known("approved", "San Buenaventura, CA")
        assert set(named("city", [*self.TYPED], names).values()) == {"San Buenaventura, CA"}

    @pytest.mark.parametrize("state", ["IA", "NM", "TX"])
    def test_either_name_in_another_state_stays_what_it_is(self, state: str) -> None:
        assert named("city", ["Ventura", "San Buenaventura"], [], state) == {
            "Ventura": f"Ventura, {state}",
            "San Buenaventura": f"San Buenaventura, {state}",
        }


class TestOneSpelling:
    """Fix gives one typed spelling another name. Its old group stays where it was."""

    def test_it_neither_joins_nor_names_the_group_it_was_taken_from(self) -> None:
        assert named("school", SPELLINGS, known("one_spelling", "quillfeather academy")) == {
            "Quillfeather Academy": "Quillfeather Academy",
            "Quillfeather Academy School": "Quillfeather Academy School",
        }

    def test_a_town_is_taken_out_as_it_was_typed(self) -> None:
        names = [KnownName("quillfeather hills", "one_spelling"), KnownName("Quillfeather Hill, CA", "last_season")]
        assert named("city", ["Quillfeather Hills", "Quillfeather Hil"], names) == {
            "Quillfeather Hills": "Quillfeather Hills, CA",
            "Quillfeather Hil": "Quillfeather Hill, CA",
        }

    def test_a_listed_school_still_reads_as_listed(self) -> None:
        assert named("school", ["Berkeley High School"], known("one_spelling", "berkeley high school")) == {
            "Berkeley High School": "Berkeley High"
        }


class TestOtherCountries:
    def test_a_school_abroad_names_no_group_here(self) -> None:
        names = known("last_season", KEPT, country="GB")
        assert set(named("school", SPELLINGS, names).values()) == {"Quillfeather Academy"}


class TestTownsAbroad:
    """Nothing lists them, so only a spelling that differs in capitals, spaces or hyphens is the same town."""

    @staticmethod
    def _named(typed: list[tuple[str, str]], names: list[KnownName] | None = None) -> dict[str, str]:
        items = [{"value": value, "state": "", "country": country} for value, country in typed]
        return {value: r["canonical"] for value, r in normalize_values("city", items, names or []).items()}

    def test_capitals_spaces_and_hyphens_are_one_town(self) -> None:
        typed = ["tel aviv", "Tel Aviv", "Tel-Aviv", "TELAVIV", "Tel  Aviv"]
        assert set(self._named([(value, "IL") for value in typed]).values()) == {"Tel Aviv"}

    @pytest.mark.parametrize("other", ["Tel Aviv-Yafo", "Tel Avi", "Tel Aviv North"])
    def test_any_other_difference_is_another_town(self, other: str) -> None:
        assert self._named([("Tel Aviv", "IL"), (other, "IL")]) == {"Tel Aviv": "Tel Aviv", other: other}

    def test_the_same_name_in_another_country_is_its_own(self) -> None:
        assert self._named([("san jose", "CR"), ("San Jose", "PH")]) == {"san jose": "san jose", "San Jose": "San Jose"}

    def test_one_spelling_stays_as_typed(self) -> None:
        assert self._named([("rio verde", "BR")]) == {"rio verde": "rio verde"}

    @pytest.mark.parametrize("kind", ["approved", "saved", "last_season"])
    def test_the_name_it_goes_by_holds(self, kind: KnownNameKind) -> None:
        typed = [("tel aviv", "IL"), ("Tel Aviv", "IL")]
        assert self._named(typed[:1], known(kind, "Tel Aviv", country="IL")) == {"tel aviv": "Tel Aviv"}
        assert set(self._named(typed, known(kind, "Tel-Aviv", country="IL")).values()) == {"Tel-Aviv"}
        assert self._named(typed[:1], known(kind, "Tel Aviv", country="JO")) == {"tel aviv": "tel aviv"}

    @pytest.mark.parametrize("kind", ["approved", "saved"])
    def test_a_name_saved_without_its_country_holds(self, kind: KnownNameKind) -> None:
        """A merge, a rename and a spot are saved with none. A merge finds the exact name only."""
        typed = [("tel aviv", "IL"), ("Tel Aviv", "IL")]
        names = [*known(kind, "tel aviv"), *known("last_season", "Tel Aviv", country="IL")]
        assert set(self._named(typed, names).values()) == {"tel aviv"}

    def test_staff_before_last_season(self) -> None:
        names = [*known("last_season", "tel aviv", country="IL"), *known("approved", "Tel-Aviv", country="IL")]
        assert self._named([("Tel Aviv", "IL")], names) == {"Tel Aviv": "Tel-Aviv"}

    def test_a_spelling_staff_took_out_stays_out(self) -> None:
        names = known("one_spelling", "tel aviv", country="IL")
        assert self._named([("Tel Aviv", "IL"), ("tel aviv", "IL")], names)["tel aviv"] == "tel aviv"
