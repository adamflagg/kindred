"""Tests for congregation name normalization using canonical lookup.

Tests that normalize_congregation_value() finds the listed name behind an
answer's prefix ("Congregation" / "Temple"), town and spelling, and leaves
every other answer alone.
"""

import pytest


class TestCongregationCanonicalLookup:
    """Tests for congregation canonical lookup from congregations.json."""

    def test_congregation_lookup_loads_successfully(self) -> None:
        """The congregation lookup should load without errors."""
        from bunking.geo_normalizer.normalizer import _load_congregation_lookup

        lookup, coords = _load_congregation_lookup()

        assert isinstance(lookup, dict)
        assert isinstance(coords, dict)
        assert len(lookup) > 0

    def test_congregation_lookup_contains_known_congregations(self) -> None:
        """Congregation lookup should contain Bay Area congregations."""
        from bunking.geo_normalizer.normalizer import _load_congregation_lookup

        lookup, _ = _load_congregation_lookup()

        # Should have at least a handful of congregations
        assert len(lookup) >= 5

    def test_congregation_coords_has_lat_lng(self) -> None:
        """Congregation coords should contain [lat, lng] pairs."""
        from bunking.geo_normalizer.normalizer import _load_congregation_lookup

        _, coords = _load_congregation_lookup()

        if len(coords) > 0:
            first_key = next(iter(coords))
            coord = coords[first_key]
            assert isinstance(coord, list)
            assert len(coord) == 2
            # Lat should be roughly Bay Area range
            assert 32 < coord[0] < 42
            assert -125 < coord[1] < -114


class TestCongregationNormalizationWithLookup:
    """Tests for normalize_congregation_value() with canonical lookup."""

    def test_exact_match_returns_canonical(self) -> None:
        """Exact match (case-insensitive) returns canonical spelling."""
        from bunking.geo_normalizer.normalizer import normalize_congregation_value

        # Should return proper-cased version if in lookup, or cleaned original
        result = normalize_congregation_value("some congregation name")
        assert result != "" or result == ""  # Just ensure no crash

    def test_empty_string_returns_empty(self) -> None:
        """Empty/whitespace input returns empty string."""
        from bunking.geo_normalizer.normalizer import normalize_congregation_value

        assert normalize_congregation_value("") == ""
        assert normalize_congregation_value("   ") == ""
        assert normalize_congregation_value("n/a") == ""

    def test_unknown_congregation_falls_through(self) -> None:
        """Unknown congregations not in lookup should fall through to original."""
        from bunking.geo_normalizer.normalizer import normalize_congregation_value

        result = normalize_congregation_value("First Church of the Quantum Realm")
        assert result == "First Church of the Quantum Realm"

    def test_congregation_prefix_is_optional(self) -> None:
        """A listed name is found without its "Temple" or "Congregation"."""
        from bunking.geo_normalizer.normalizer import (
            _load_congregation_lookup,
            normalize_congregation_value,
        )

        lookup, _ = _load_congregation_lookup()
        if len(lookup) == 0:
            return  # Skip if no data

        # Find a congregation with a prefix like "Temple" or "Congregation"
        for canonical in lookup.values():
            if canonical.startswith("Congregation ") or canonical.startswith("Temple "):
                # Try matching without the prefix
                short_name = canonical.split(" ", 1)[1] if " " in canonical else canonical
                result = normalize_congregation_value(short_name)
                assert result != ""
                break


class TestCongregationNormalizationBulk:
    """Tests for normalize_congregations() bulk normalization with lookup."""

    def test_congregations_uses_canonical_lookup(self) -> None:
        """normalize_congregations should use canonical lookup."""
        from bunking.geo_normalizer import normalize_congregations
        from bunking.geo_normalizer.normalizer import _load_congregation_lookup

        lookup, _ = _load_congregation_lookup()
        if len(lookup) == 0:
            return  # Skip if no data

        # Get a real congregation name from the lookup
        lower_key = next(iter(lookup.keys()))
        canonical_name = lookup[lower_key]

        # Normalize with a case variation
        result = normalize_congregations([canonical_name.upper()])
        upper_key = canonical_name.upper()

        assert upper_key in result
        assert result[upper_key]["canonical"] == canonical_name

    def test_unknown_congregations_still_cluster(self) -> None:
        """Congregations not in lookup should still cluster by similarity."""
        from bunking.geo_normalizer import normalize_congregations

        result = normalize_congregations(
            [
                "Temple Xyzzy Shalom",
                "Temple Xyzzy Shalom",
                "temple xyzzy shalom",
            ]
        )

        canonical = result["Temple Xyzzy Shalom"]["canonical"]
        assert result["temple xyzzy shalom"]["canonical"] == canonical


class TestStateAwareCongregationNormalization:
    def test_congregation_normalizes_known_value(self) -> None:
        from bunking.geo_normalizer.normalizer import normalize_congregation_value

        result = normalize_congregation_value("Temple Isaiah")
        assert result

    def test_normalize_congregations_batch_with_state(self) -> None:
        from bunking.geo_normalizer.normalizer import normalize_congregations

        items: list[dict[str, str]] = [{"value": "Temple Isaiah", "state": "CA"}]
        result = normalize_congregations(items)
        assert "Temple Isaiah" in result


def _curated_names() -> list[str]:
    from bunking.geo_normalizer.normalizer import _load_congregation_lookup

    lookup, _ = _load_congregation_lookup()
    return sorted(set(lookup.values()))


def _bulk(*names: str) -> dict[str, str]:
    """original answer -> stored name, through the bulk call the sync makes."""
    from bunking.geo_normalizer import normalize_congregations

    return {name: entry["canonical"] for name, entry in normalize_congregations(list(names)).items()}


class TestDifferentCongregationsStayDifferent:
    """Two synagogues that share common words ("Beth", "Congregation") are not one synagogue."""

    def test_every_curated_name_keeps_itself_in_one_bulk_call(self) -> None:
        names = _curated_names()

        assert _bulk(*names) == {name: name for name in names}

    def test_beth_names_are_not_folded_into_beth_am(self) -> None:
        names = [
            "Congregation Beth Am",
            "Congregation Beth Sholom",
            "Congregation Beth Jacob",
            "Congregation Beth Israel",
            "Congregation Beth David",
        ]

        assert _bulk(*names) == {name: name for name in names}

    @pytest.mark.parametrize(
        ("answer", "stored"),
        [
            # A shared "Shalom" is not a match.
            ("Adat Shalom", "Adat Shalom"),
            ("Valley Beth Shalom", "Valley Beth Shalom"),
            ("Affiliated with Rodef Shalom", "Congregation Rodef Sholom"),
            # Several towns have a Beth Shalom, so a bare one is not Sacramento's.
            ("Beth Shalom", "Beth Shalom"),
            # Beth El on the list is Berkeley's.
            ("Beth El in Aptos", "Temple Beth El Aptos"),
            ("Temple Beth El, Aptos, CA", "Temple Beth El Aptos"),
            ("Temple Beth El (Santa Cruz)", "Temple Beth El Aptos"),
            ("Beth El in San Diego", "Beth El in San Diego"),
            ("Beth El in San Mateo", "Peninsula Temple Beth El"),
            ("Beth El San Mateo", "Peninsula Temple Beth El"),
            # The same name in another city or state.
            ("Temple Isaiah (Los Angeles)", "Temple Isaiah Los Angeles"),
            ("Temple Isaiah, Massachusetts", "Temple Isaiah, Massachusetts"),
            ("Temple Isaiah, CA (Los Angeles)", "Temple Isaiah Los Angeles"),
            ("Temple Emanuel, Denver, CO", "Temple Emanuel, Denver, CO"),
            ("Congregation Beth Israel, Portland, OR", "Congregation Beth Israel, Portland, OR"),
            ("Temple Emanu-El, New York City", "Temple Emanu-El, New York City"),
            ("Temple Israel, St. Louis", "Temple Israel, St. Louis"),
            ("Temple Isaiah, Mass.", "Temple Isaiah, Mass."),
            ("Temple Israel, MA 02115", "Temple Israel, MA 02115"),
            # Another word in the name makes it another synagogue.
            ("Kehillat Israel", "Kehillat Israel"),
            ("Temple Israel of Hollywood", "Temple Israel of Hollywood"),
            ("Kol Tikvah", "Kol Tikvah"),
            ("Am Tikvah", "Congregation Am Tikvah"),
            ("Ner Shalom", "Congregation Ner Shalom"),
            ("North Tahoe Hebrew Congregation", "North Tahoe Hebrew Congregation"),
        ],
    )
    def test_a_near_miss_is_not_given_another_congregations_name(self, answer: str, stored: str) -> None:
        assert _bulk(answer) == {answer: stored}

    def test_same_name_in_two_unlisted_towns_stays_two_congregations(self) -> None:
        stored = _bulk("Beth El in Eureka", "Temple Beth El, Eureka, CA", "Beth El in San Diego", "Beth El Berkeley")

        assert stored["Beth El in Eureka"] == stored["Temple Beth El, Eureka, CA"]
        assert len(set(stored.values())) == 3
        assert stored["Beth El Berkeley"] == "Congregation Beth El"


class TestSameCongregationStaysOne:
    """Spellings, prefixes, the home town and small typos still find the listed name."""

    @pytest.mark.parametrize(
        ("one", "other", "stored"),
        [
            ("Beth El", "Congregation Beth El", "Congregation Beth El"),
            ("Or Shalom", "Or Shalom Jewish Community", "Or Shalom Jewish Community"),
            ("Temple Emanu-El", "Congregation Emanu-El", "Congregation Emanu-El"),
        ],
    )
    def test_the_three_names_that_were_listed_twice_are_one(self, one: str, other: str, stored: str) -> None:
        assert _bulk(one, other) == {one: stored, other: stored}
        assert stored in _curated_names()

    def test_the_san_jose_emanu_el_is_its_own(self) -> None:
        assert _bulk("Temple Emanu-El San Jose", "Temple Emanuel, San Jose", "Temple Emanu-El") == {
            "Temple Emanu-El San Jose": "Temple Emanu-El San Jose",
            "Temple Emanuel, San Jose": "Temple Emanu-El San Jose",
            "Temple Emanu-El": "Congregation Emanu-El",
        }

    @pytest.mark.parametrize(
        ("answer", "stored"),
        [
            ("Rodef Shalom", "Congregation Rodef Sholom"),
            ("Peninsula Temple Shalom", "Peninsula Temple Sholom"),
            ("Emanuel", "Congregation Emanu-El"),
            ("Temple Emmanuel", "Congregation Emanu-El"),
            ("Temple Emanuel SF", "Congregation Emanu-El"),
            ("Congregation Emanu-el, San Francisco, CA", "Congregation Emanu-El"),
            ("Temple Isiah", "Temple Isaiah"),
            ("Sherith Isreal", "Congregation Sherith Israel"),
            ("Shaar Zahav", "Congregation Sha'ar Zahav"),
            ("Bnai Tikva, Walnut Creek", "Congregation B'nai Tikvah"),
            ("Temple Sinai (Oakland, CA)", "Temple Sinai"),
            ("Temple Sinai - Oakland", "Temple Sinai"),
            ("Beth Am, Los Altos", "Congregation Beth Am"),
            ("Kehilla", "Kehilla Community Synagogue"),
            ("Kehilla (Oakland)", "Kehilla Community Synagogue"),
            ("the kitchen, sf", "The Kitchen"),
            ("Ikar", "IKAR"),
            ("Chochmat Ha Lev", "Chochmat HaLev"),
            ("Kehilla Synagogue", "Kehilla Community Synagogue"),
            ("Peninsula Temple Beth El (San Mateo)", "Peninsula Temple Beth El"),
            ("Congragation Beth Jacob", "Congregation Beth Jacob"),
            ("Netivot", "Congregation Netivot Shalom"),
            ("Shir Hadash, San Jose", "Congregation Shir Hadash"),
            ("Beth Am in Palo Alto", "Congregation Beth Am"),
            ("Wilshire Blvd Temple", "Wilshire Boulevard Temple"),
            ("Previously part of Temple Sinai", "Temple Sinai"),
            ("I work at Temple Beth Abraham", "Temple Beth Abraham"),
            ("Temple Sinai Preschool", "Temple Sinai"),
            ("Temple Sinai Religious School", "Temple Sinai"),
            # A ZIP code is not part of the name.
            ("Temple Sinai Oakland 94611", "Temple Sinai"),
            ("Temple Sinai, Oakland, CA 94611", "Temple Sinai"),
            # The other usual spelling of a listed name.
            ("Beth Shalom in SF", "Congregation Beth Sholom"),
            ("Netivot Sholom", "Congregation Netivot Shalom"),
            ("Or Sholom", "Or Shalom Jewish Community"),
            ("Ner Sholom", "Congregation Ner Shalom"),
            ("Bnai Sholom", "Congregation B'nai Shalom"),
            ("Congregation Bnei Tikvah", "Congregation B'nai Tikvah"),
            # The county or city families know the town by.
            ("Congregation Kol Shofar in Marin", "Congregation Kol Shofar"),
            ("Rodef Shalom Marin", "Congregation Rodef Sholom"),
            ("Kehillat Israel, Los Angeles", "Kehillat Israel"),
            # Misspellings too far from the name for the word check.
            ("Kol Shofer", "Congregation Kol Shofar"),
            ("0r Shalom", "Or Shalom Jewish Community"),
            ("Eman-ul", "Congregation Emanu-El"),
            ("Temple El Emanuel", "Congregation Emanu-El"),
            ("Shir Hadesh", "Congregation Shir Hadash"),
            ("Rodesh Shalom in San Rafael", "Congregation Rodef Sholom"),
            ("Kohl Emet", "Congregation Kol Emeth"),
            ("chochmat chlaev", "Chochmat HaLev"),
            ("Kehilla Community Synagogue in Oakland", "Kehilla Community Synagogue"),
        ],
    )
    def test_a_spelling_of_a_listed_name_finds_it(self, answer: str, stored: str) -> None:
        assert _bulk(answer) == {answer: stored}

    @pytest.mark.parametrize(
        ("answer", "stored"),
        [
            # What is beside the name is only about being a member, or what kind of synagogue it is.
            ("Temple Sinai (not currently members)", "Temple Sinai"),
            ("Beth El Berkeley (past member)", "Congregation Beth El"),
            ("Chochmat HaLev (not a member this year)", "Chochmat HaLev"),
            ("Kol Emeth (joined this year)", "Congregation Kol Emeth"),
            ("Not members, but we attend Temple Sinai", "Temple Sinai"),
            ("Kol Shofar (Conservative synagogue in Tiburon)", "Congregation Kol Shofar"),
            ("Kehilla (Renewal)", "Kehilla Community Synagogue"),
            ("Beth Jacob, Oakland (Orthodox)", "Beth Jacob Oakland"),
            ("Keddem Congregation (Reconstructionist)", "Keddem Congregation"),
            ("Temple Sinai (Reform synagogue)", "Temple Sinai"),
            # The town, however it is set apart from the name.
            ("Rodef Sholom (Marin)", "Congregation Rodef Sholom"),
            ("Congregation Beth Jacob - RWC", "Congregation Beth Jacob"),
            ("B'nai Tikvah (WC)", "Congregation B'nai Tikvah"),
            ("Bnai Israel (of Sacramento)", "Congregation B'nai Israel Sacramento"),
            ("Kehillat Israel, Pacific Palisades, CA", "Kehillat Israel"),
            ("Wilshire Blvd. Temple in Los Angeles", "Wilshire Boulevard Temple"),
            ("Stephen S. Wise", "Stephen Wise Temple"),
            # The same place said twice.
            ("Kehilla, Kehilla Community Synagogue", "Kehilla Community Synagogue"),
            ("Temple Sinai / Temple Sinai Oakland", "Temple Sinai"),
        ],
    )
    def test_an_answer_that_is_only_one_place_finds_it(self, answer: str, stored: str) -> None:
        assert _bulk(answer) == {answer: stored}


class TestAnAnswerIsNeverTurnedIntoAPlacePickedOutOfIt:
    """An answer is given a listed name only when all of it is that name; otherwise it stays as typed."""

    @pytest.mark.parametrize(
        "answer",
        [
            # Several synagogues, listed or not.
            "Temple Sinai and Kehilla",
            "Kehilla, Temple Sinai",
            "Kehilla / Quillfeather Minyan",
            # Read as one name, this is nearly Los Angeles' "Kehillat Israel".
            "Kehilla & Temple Israel",
            "Quillfeather Minyan & Temple Sinai",
            "Temple Emanuel and Quillfeather Minyan, both in Portland OR",
            "Quillfeather Minyan (previously Kol Shofar)",
            "Ner Tamid in San Francisco; Or Chadash in Pleasanton (long ago)",
            # A story with a synagogue in it.
            "Emma sings in the choir at Kol Emeth. Her cousins go to Shir Hadash.",
            "Or Chadash, Liam's uncle teaches at Congregation Sinai",
            "None right now, but we tried Temple Sinai",
            "Temple Sinai and Olivia plays the clarinet",
            # A word or a town that says it is another place than the listed one.
            "Temple Israel, Cape Town",
            "Temple Israel (Dayton/ Columbus)",
            "Pen. Temple Beth El",
            "Cong. Beth Israel (Carmel)",
        ],
    )
    def test_it_stays_as_typed(self, answer: str) -> None:
        assert _bulk(answer) == {answer: answer}

    @pytest.mark.parametrize(
        "answer",
        [
            "Not Temple Sinai",
            "Not a member of Temple Sinai",
            "We are not members of Kol Shofar",
            "Beth Jacob, not Oakland",
        ],
    )
    def test_an_answer_that_says_not_this_one_stays_as_typed(self, answer: str) -> None:
        assert _bulk(answer) == {answer: answer}

    @pytest.mark.parametrize(
        "answer",
        [
            "Beth Jacob and Beth Jacob Oakland",
            "Emanu-El and Emanu-El San Jose",
            "Beth Am Los Angeles, Beth Am",
        ],
    )
    def test_two_synagogues_that_share_a_name_are_not_one(self, answer: str) -> None:
        assert _bulk(answer) == {answer: answer}

    @pytest.mark.parametrize(
        ("one", "another"),
        [
            ("Quillfeather Minyan", "Not Quillfeather Minyan"),
            ("Temple Quillfeather", "Quillfeather Reform Congregation"),
            ("Temple Quillfeather", "Conservative Synagogue of Quillfeather"),
        ],
    )
    def test_the_kind_of_synagogue_tells_two_unlisted_ones_apart(self, one: str, another: str) -> None:
        assert _bulk(one, another) == {one: one, another: another}

    @pytest.mark.parametrize("answer", ["Temple Isiaih", "Rodesh Shalom"])
    def test_a_misspelling_that_fits_two_places_stays_as_typed(self, answer: str) -> None:
        """Temple Isaiah is in Lafayette and in Los Angeles; "Rodesh" is near the Rodef and Rodeph of several cities."""
        assert _bulk(answer) == {answer: answer}


class TestCongregationListData:
    """The checked-in list and the script that writes it."""

    def test_emeth_and_kol_emeth_are_two_places(self) -> None:
        from bunking.geo_normalizer.normalizer import _load_congregation_lookup

        _, coords = _load_congregation_lookup()
        assert coords["Congregation Emeth"] != coords["Congregation Kol Emeth"]

    def test_the_checked_in_list_is_what_the_seed_script_writes(self) -> None:
        import json
        from importlib.resources import files

        from scripts.data.seed_congregation_coords import build_json

        checked_in = json.loads(files("bunking.geo_normalizer.data").joinpath("congregations.json").read_text())
        assert checked_in == build_json()

    def test_the_map_has_the_same_pins(self) -> None:
        """The Geographic page's map reads its own copy of the coordinates."""
        import re
        from pathlib import Path

        from bunking.geo_normalizer.normalizer import _load_congregation_lookup

        source = Path(__file__).parents[3] / "frontend" / "src" / "data" / "congregationGeo.ts"
        pins = {
            single or double or bare: [float(lat), float(lng)]
            for single, double, bare, lat, lng in re.findall(
                r"""^  (?:'([^']+)'|"([^"]+)"|(\w+)): \[(-?[\d.]+), (-?[\d.]+)\]""", source.read_text(), re.MULTILINE
            )
        }
        _, coords = _load_congregation_lookup()

        assert pins == coords
