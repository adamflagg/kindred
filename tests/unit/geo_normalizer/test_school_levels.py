"""A school typed with and without its level is one school only where one near the camper fits (ruling 132).

The rule runs on a made-up map: ten kilometres is about 0.09 degrees of latitude. The last class runs on the
real list, which is public.
"""

import pytest

from bunking.geo_normalizer.known_schools import ALSO_CALLED
from bunking.geo_normalizer.normalizer import _load_school_lookup, normalize_school_value
from bunking.geo_normalizer.school_levels import Place, SchoolMap, school_map, school_near

TOWNS = {
    "Ambervale, CA": (38.00, -122.00),
    "Bramblewick, CA": (38.07, -122.00),  # 8 km north of Ambervale
    "Coldwater Bend, CA": (38.40, -122.00),  # 44 km
    "Dunmarrow, OR": (44.00, -122.00),
}


def _at(name: str, town: str, north: float = 0.0) -> Place:
    lat, lng = TOWNS[f"{town}, CA"]
    return Place(name, town, (lat + north, lng))


def _near(places: list[Place], typed: str, town: str = "Ambervale, CA", name: str | None = None) -> str | None:
    return SchoolMap(places, TOWNS).name_near(typed, name or typed, town)


class TestOneSchoolFits:
    @pytest.mark.parametrize(
        ("listed", "typed"),
        [
            ("Juniper Flats Elementary", "Juniper Flats"),
            ("Juniper Flats Elementary", "juniper flats school"),
            ("Juniper Flats Elementary", "Juniperr Flats"),
            ("Pearmain Middle", "Pearmain"),
            ("Pearmain Intermediate", "Pearmain"),
            ("Umberland High School", "Umberland"),
            # The state writes some schools last name first.
            ("Vale (Thornbury) Elementary", "Thornbury Vale"),
        ],
    )
    def test_a_name_without_its_level_is_the_listed_school(self, listed: str, typed: str) -> None:
        assert _near([_at(listed, "Ambervale")], typed) == listed

    @pytest.mark.parametrize("typed", ["Foxhollow Elementary", "Foxhollow Elementary School", "Foxhollow Middle"])
    def test_a_level_the_list_leaves_out_is_the_same_school(self, typed: str) -> None:
        assert _near([_at("Foxhollow", "Ambervale")], typed) == "Foxhollow"

    def test_a_grade_after_the_name_is_not_part_of_it(self) -> None:
        places = [_at("Juniper Flats Elementary", "Ambervale")]
        assert _near(places, "Juniper Flats (3rd grade)", name="Juniper Flats") == "Juniper Flats Elementary"

    def test_the_spelling_of_the_group_counts_when_the_typed_one_has_a_slip(self) -> None:
        places = [_at("Juniper Flats Elementary", "Ambervale")]
        assert _near(places, "Junper Flts", name="Juniper Flats") == "Juniper Flats Elementary"

    def test_a_group_named_after_a_far_school_does_not_hide_the_near_one(self) -> None:
        places = [_at("Juniper Flats Elementary", "Ambervale"), _at("Juniper Flats Middle", "Coldwater Bend")]
        assert _near(places, "Juniper Flats", name="Juniper Flats Middle") == "Juniper Flats Elementary"

    def test_a_school_in_the_next_town_is_near(self) -> None:
        assert _near([_at("Pearmain Middle", "Bramblewick")], "Pearmain") == "Pearmain Middle"

    def test_same_named_schools_in_two_towns_each_get_their_own_families(self) -> None:
        places = [_at("Pearmain Middle", "Ambervale"), _at("Pearmain High", "Coldwater Bend")]
        assert _near(places, "Pearmain", "Ambervale, CA") == "Pearmain Middle"
        assert _near(places, "Pearmain", "Coldwater Bend, CA") == "Pearmain High"


class TestAnyDoubtLeavesTheAnswerAsItIs:
    def test_a_middle_and_a_high_school_of_the_name(self) -> None:
        places = [_at("Pearmain Middle", "Ambervale"), _at("Pearmain High", "Ambervale")]
        assert _near(places, "Pearmain") is None

    def test_two_elementary_schools_of_the_name(self) -> None:
        places = [_at("Pearmain Elementary", "Ambervale"), _at("Pearmain Elementary", "Bramblewick", 0.04)]
        assert _near(places, "Pearmain", "Bramblewick, CA") is None

    @pytest.mark.parametrize("other", ["Rosalind Pearmain High", "Pearmain Day School", "Pearmain Arts Elementary"])
    def test_another_near_school_with_the_name_in_it(self, other: str) -> None:
        assert _near([_at("Pearmain Middle", "Ambervale"), _at(other, "Ambervale")], "Pearmain") is None

    @pytest.mark.parametrize("town", ["Coldwater Bend, CA", "Dunmarrow, OR", "Nowhere, CA", "Larkmoor", ""])
    def test_a_family_from_elsewhere(self, town: str) -> None:
        assert _near([_at("Pearmain Middle", "Ambervale")], "Pearmain", town) is None

    def test_a_fit_in_the_next_town_needs_a_wider_look_around(self) -> None:
        """15 km away is outside a family's own town, but not outside reach when no school of the name is in it."""
        far = Place("Pearmain High", "Larkmoor", (37.865, -122.00))
        assert _near([_at("Pearmain Middle", "Ambervale"), far], "Pearmain") == "Pearmain Middle"
        assert _near([_at("Pearmain Middle", "Bramblewick"), far], "Pearmain") is None

    def test_a_large_town_is_measured_from_its_own_schools(self) -> None:
        """A family at the far end of a town is near what lies just past it."""
        edge = _at("Saltbox Middle", "Ambervale", -0.25)
        rival = Place("Pearmain High", "Eddystone Bay", (37.70, -122.00))
        places = [_at("Pearmain Middle", "Ambervale"), rival]
        assert _near(places, "Pearmain") == "Pearmain Middle"
        assert _near([*places, edge], "Pearmain") is None

    def test_a_school_the_list_puts_in_the_wrong_place_does_not_stretch_its_town(self) -> None:
        """The list has a San Francisco school at a spot in San Diego."""
        misplaced = _at("Saltbox Middle", "Ambervale", 5.0)
        far = Place("Pearmain High", "Yarrowdale", (43.00, -122.00))
        assert _near([_at("Pearmain Middle", "Ambervale"), misplaced, far], "Pearmain") == "Pearmain Middle"
        assert _near([misplaced, far], "Pearmain") is None

    def test_a_wrong_spot_in_the_county_does_not_make_a_far_school_near(self) -> None:
        """The list has a Redwood City school at a spot in San Francisco, 36 km off."""
        misplaced = _at("Saltbox Middle", "Ambervale", 0.32)
        assert _near([misplaced, Place("Pearmain High", "Yarrowdale", (38.32, -122.00))], "Pearmain") is None

    def test_a_large_town_reaches_from_school_to_school(self) -> None:
        schools = [_at(f"Saltbox {i} Middle", "Ambervale", north) for i, north in enumerate((0.20, 0.07, 0.14))]
        assert _near([*schools, Place("Pearmain High", "Yarrowdale", (38.27, -122.00))], "Pearmain") == "Pearmain High"

    def test_the_words_the_other_way_round(self) -> None:
        assert _near([_at("Vale Thornbury Elementary", "Ambervale")], "Thornbury Vale") is None

    @pytest.mark.parametrize("typed", ["Pearmain High", "Pearmain Day", "Pear", "School", "", "N/A"])
    def test_another_level_or_another_name(self, typed: str) -> None:
        assert _near([_at("Pearmain Middle", "Ambervale")], typed) is None

    def test_a_name_that_is_the_family_s_own_town(self) -> None:
        places = [_at("Ambervale Middle", "Ambervale")]
        assert _near(places, "Ambervale") is None
        assert _near(places, "Ambervale School") is None
        assert _near(places, "Ambervale", "Bramblewick, CA") == "Ambervale Middle"

    def test_a_name_that_starts_with_the_is_a_full_name(self) -> None:
        places = [_at("Pearmain Middle", "Ambervale")]
        assert _near(places, "The Pearmain School") is None
        assert _near(places, "The Pearmain School", name="Pearmain") is None

    def test_an_answer_that_already_fits_the_list_is_not_this_rule_s(self) -> None:
        assert _near([_at("Pearmain Middle", "Ambervale")], "Pearmain Middle School") is None
        assert _near([_at("Foxhollow", "Ambervale")], "Foxhollow School") is None


class TestAShorterNameThanTheList:
    """ "Pearmain" where the list has the "Rosalind B. Pearmain Middle" (question 165)."""

    LONG = "Rosalind B. Pearmain Middle"

    def _near(self, typed: str, *others: Place, town: str = "Ambervale, CA") -> str | None:
        places = [_at(self.LONG, "Ambervale"), *others]
        short = {self.LONG: ("Pearmain Middle", "Pearmain Junior High")}
        return SchoolMap(places, TOWNS, short).name_near(typed, typed, town)

    @pytest.mark.parametrize(
        "typed", ["Pearmain", "Pearmain Middle", "Pearmain Middle School", "pearmain ms", "Pearmain Junior High"]
    )
    def test_with_or_without_its_level_it_is_stored_under_the_listed_name(self, typed: str) -> None:
        assert self._near(typed) == self.LONG

    def test_not_without_the_hand_kept_line(self) -> None:
        assert _near([_at(self.LONG, "Ambervale")], "Pearmain") is None

    @pytest.mark.parametrize("typed", ["Pearmain Elementary", "Pearmain High", "Pearmain Day", "The Pearmain School"])
    def test_another_level_or_another_name(self, typed: str) -> None:
        assert self._near(typed) is None

    def test_a_family_from_elsewhere(self) -> None:
        assert self._near("Pearmain Middle", town="Coldwater Bend, CA") is None

    def test_another_school_of_the_name_near(self) -> None:
        assert self._near("Pearmain", _at("Pearmain High", "Bramblewick")) is None

    def test_a_near_school_of_another_level_is_not_meant_once_the_level_is_written(self) -> None:
        other = _at("Pearmain Elementary", "Bramblewick")
        assert self._near("Pearmain Middle", other) == self.LONG
        assert self._near("Pearmain", other) is None

    def test_a_far_school_that_has_the_short_name_itself(self) -> None:
        far = _at("Pearmain Middle", "Coldwater Bend")
        assert self._near("Pearmain Middle", far) == self.LONG
        assert self._near("Pearmain Middle", far, town="Coldwater Bend, CA") is None


class TestOnTheRealList:
    """The state's list, with every place of a name it repeats."""

    @pytest.mark.parametrize(
        ("typed", "town", "stored"),
        [
            ("Rosa Parks", "Sacramento, CA", "Rosa Parks Elementary"),
            # The list calls Berkeley's "Rosa Parks Environmental Science"; the hand-kept list knows better.
            ("Rosa Parks", "Berkeley, CA", "Rosa Parks Elementary"),
            ("Alvarado", "San Francisco, CA", "Alvarado Elementary"),
            ("Malcolm X", "Berkeley, CA", "Malcolm X Elementary"),
            # The list has an academy there and nothing else.
            ("Malcolm X", "San Francisco, CA", None),
            ("Rosa Parks", "Seattle, WA", None),
            # The list has these under a longer name.
            ("Bacich", "Kentfield, CA", "Anthony G. Bacich Elementary"),
            ("Bacich Elementary", "Kentfield, CA", "Anthony G. Bacich Elementary"),
            # The list of towns lacks this one.
            ("Bacich", "Greenbrae, CA", "Anthony G. Bacich Elementary"),
            ("Peabody Elementary", "San Francisco, CA", "Peabody (George) Elementary"),
            ("Peabody", "Santa Barbara, CA", None),
            ("Urban", "San Francisco, CA", "Urban School Of San Francisco"),
            ("Donald Rheem", "Moraga, CA", "Donald L. Rheem Elementary"),
            ("Rheem Elementary", "Moraga, CA", "Donald L. Rheem Elementary"),
            ("Wood", "Alameda, CA", "Will C. Wood Middle"),
            # Placentia has a "Melrose Elementary".
            ("Melrose Elementary", "Beverly Hills, CA", "Melrose Avenue Elementary"),
            # The one on the list goes to eighth grade, and Berkeley High has a program of the name too.
            ("Berkeley Independent Study", "Berkeley, CA", None),
            # Hand-kept as a school of its own, so it is no slip for the Fairmont Elementary next to Richmond.
            ("Fairmount", "Richmond, CA", None),
            # A slip for the one next to Richmond is not stored under the other one's name either.
            ("Fairmoun", "Richmond, CA", "Fairmont Elementary"),
            # San Francisco's, which one wrong spot on the list would make a Redwood City school.
            ("Lowell", "Redwood City, CA", None),
            ("Mill Valley School", "Mill Valley, CA", None),
            # The high school's words, and the college's.
            ("San Francisco University", "San Francisco, CA", None),
            # Stockton's is the only "Lincoln High" within a hundred miles that the list calls that.
            ("Lincoln High School", "San Francisco, CA", "Lincoln (Abraham) High"),
            ("Lincoln HS", "San Francisco, CA", "Lincoln (Abraham) High"),
            ("Abraham Lincoln High School", "San Francisco, CA", "Lincoln (Abraham) High"),
            ("Lincoln Middle School", "San Francisco, CA", None),
            ("Lincoln High", "Stockton, CA", None),
            ("Abraham Lincoln High", "San Jose, CA", None),
        ],
    )
    def test_school_near(self, typed: str, town: str, stored: str | None) -> None:
        assert school_near(typed, typed, town) == stored

    @pytest.mark.parametrize(("typed", "name"), [("Park Side School", "Parkside"), ("Park Side", "Park Side")])
    def test_the_near_school_before_a_far_one_that_reads_like_it(self, typed: str, name: str) -> None:
        """Sebastopol's Park Side Elementary, though the group's own spelling is a school in Pittsburg."""
        assert school_near(typed, name, "Sebastopol, CA") == "Park Side Elementary"

    @pytest.mark.parametrize(
        ("typed", "town"), [("Willard", "Santa Ana, CA"), ("Clark", "Clovis, CA"), ("La Paz", "Mission Viejo, CA")]
    )
    def test_a_level_the_state_calls_otherwise_is_one_row(self, typed: str, town: str) -> None:
        """The state says "Willard Intermediate", and "Willard Middle School" is stored as "Willard Middle"."""
        assert school_near(typed, typed, town) == normalize_school_value(f"{typed} Middle School") == f"{typed} Middle"

    def test_a_school_the_state_writes_last_name_first_keeps_the_row_families_write(self) -> None:
        """ "Chavez (Cesar) Elementary" there, and "Cesar Chavez Elementary" is what a full answer is stored under."""
        assert school_near("Cesar Chavez", "Cesar Chavez", "San Francisco, CA") == "Cesar Chavez Elementary"

    def test_every_school_with_a_shorter_name_is_on_the_list(self) -> None:
        lookup, _ = _load_school_lookup()
        assert {name for name in ALSO_CALLED if lookup.get(name.lower()) != name} == set()

    def test_the_far_namesake_a_long_name_used_to_resemble(self) -> None:
        """Main gives "Robert Louis Stevenson" to a school in another county, wherever the family lives."""
        far = "Robert Louis Stevenson Intermediate"
        stored = school_near("Robert Louis Stevenson", far, "San Francisco, CA")
        assert stored == "Stevenson (Robert Louis) Elementary"


def _town(place: Place | None) -> str | None:
    return place.town if place else None


class TestThePlaceNearestItsCampers:
    """One name, a school in each of several towns: which of them do these campers go to?"""

    PLACES = (_at("Pearmain Middle", "Coldwater Bend"), _at("Pearmain Middle", "Ambervale", 0.02))

    def _nearest(self, *towns: str, name: str = "Pearmain Middle") -> str | None:
        return _town(SchoolMap(self.PLACES, TOWNS).nearest_place(name, towns))

    def test_where_most_of_them_live(self) -> None:
        assert self._nearest("Ambervale, CA", "Bramblewick, CA", "Coldwater Bend, CA") == "Ambervale"
        assert self._nearest("Coldwater Bend, CA", "Coldwater Bend, CA", "Ambervale, CA") == "Coldwater Bend"

    def test_a_school_of_the_family_s_own_town_before_a_closer_one(self) -> None:
        places = [_at("Pearmain Middle", "Bramblewick", -0.06), _at("Pearmain Middle", "Ambervale", 0.05)]
        assert _town(SchoolMap(places, TOWNS).nearest_place("Pearmain Middle", ["Ambervale, CA"])) == "Ambervale"

    @pytest.mark.parametrize("towns", [(), ("Nowhere, CA",), ("",), ("Larkmoor",)])
    def test_no_town_to_measure_from_is_no_answer(self, towns: tuple[str, ...]) -> None:
        assert self._nearest(*towns) is None

    def test_a_camper_who_lives_near_none_of_them_has_no_say(self) -> None:
        """Theirs is a school the list lacks, or they moved: Oakland's "Preschool" is not the one in Lake Elsinore."""
        schools = SchoolMap(self.PLACES, TOWNS | {"Larkmoor, CA": (36.00, -122.00)})
        assert schools.nearest_place("Pearmain Middle", ["Larkmoor, CA"] * 2) is None
        towns = [*["Larkmoor, CA"] * 2, "Coldwater Bend, CA"]
        assert _town(schools.nearest_place("Pearmain Middle", towns)) == "Coldwater Bend"

    def test_a_name_with_one_place_or_none_is_no_question(self) -> None:
        assert self._nearest("Ambervale, CA", name="Umberland High") is None
        assert SchoolMap(self.PLACES[:1], TOWNS).nearest_place("Pearmain Middle", ["Ambervale, CA"]) is None

    def test_on_the_real_list(self) -> None:
        place = school_map().nearest_place("Piedmont Middle", ["Oakland, CA", "Piedmont, CA"])
        assert place == Place("Piedmont Middle", "Piedmont", (37.8226, -122.2345))

    def test_a_school_the_state_writes_last_name_first_is_one_of_them(self) -> None:
        """San Francisco's is "Parks (Rosa) Elementary" on the list."""
        assert _town(school_map().nearest_place("Rosa Parks Elementary", ["San Francisco, CA"])) == "San Francisco"

    @pytest.mark.parametrize("town", ["Dunmarrow, OR", "Ambervale, NY"])
    def test_a_town_in_another_state_has_no_say(self, town: str) -> None:
        assert self._nearest(town) is None
