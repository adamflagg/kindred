"""A synagogue name that several towns have is a listed synagogue only for a family near it (question 152).

Runs on the real list of synagogues, which is public.
"""

import pytest

from bunking.geo_normalizer.names import congregation_words
from bunking.geo_normalizer.normalizer import _load_congregation_entries, normalize_congregation_value
from bunking.geo_normalizer.shared_congregations import SHARED_NAMES, _places_of, congregation_near, where_else


def _near(typed: str, town: str, name: str | None = None) -> str | None:
    """`name` is what the answer is stored under without this."""
    return congregation_near(typed, name or normalize_congregation_value(typed), town)


class TestTheOneNearTheFamily:
    @pytest.mark.parametrize(
        ("typed", "town", "listed"),
        [
            ("Temple Isaiah", "Los Angeles, CA", "Temple Isaiah Los Angeles"),
            ("temple isiah", "Culver City, CA", "Temple Isaiah Los Angeles"),
            ("B'nai Israel", "Sacramento, CA", "Congregation B'nai Israel Sacramento"),
            ("Bnai Israel", "West Sacramento, CA", "Congregation B'nai Israel Sacramento"),
            ("Temple Beth El", "Santa Cruz, CA", "Temple Beth El Aptos"),
            ("Beth El", "San Mateo, CA", "Peninsula Temple Beth El"),
            ("Temple Emanuel", "San Jose, CA", "Temple Emanu-El San Jose"),
            ("Beth Jacob", "Oakland, CA", "Beth Jacob Oakland"),
            ("Temple Beth Sholom", "San Francisco, CA", "Congregation Beth Sholom"),
            ("Temple Sinai", "San Jose, CA", "Congregation Sinai"),
            # Not listed without its town, because the name is Sacramento's too.
            ("Beth Shalom", "San Francisco, CA", "Congregation Beth Sholom"),
            ("Congregation Beth Shalom (member)", "Sacramento, CA", "Congregation Beth Shalom Sacramento"),
            ("Beth Shalom", "Citrus Heights, CA", "Congregation Beth Shalom Sacramento"),
        ],
    )
    def test_the_listed_one_near_the_family(self, typed: str, town: str, listed: str) -> None:
        assert _near(typed, town) == listed

    @pytest.mark.parametrize(
        ("typed", "town"),
        [
            ("Temple Isaiah", "Lafayette, CA"),
            ("Temple Isaiah", "Walnut Creek, CA"),
            ("Emanu-El", "Daly City, CA"),
            ("Beth El", "Berkeley, CA"),
            ("Temple Sinai", "Oakland, CA"),
            ("Beth Am", "Palo Alto, CA"),
            ("Congregation Beth Sholom", "San Francisco, CA"),
            # Near the building, which is not in the middle of its town.
            ("Temple Beth Am", "Beverly Hills, CA"),
            ("Beth Jacob", "San Carlos, CA"),
            ("Congregation Sinai", "Los Gatos, CA"),
            ("Congregation Beth David", "Mountain View, CA"),
        ],
    )
    def test_the_one_it_has_already(self, typed: str, town: str) -> None:
        assert _near(typed, town) is None


class TestAFamilyFromElsewhere:
    @pytest.mark.parametrize(
        ("typed", "town", "stored"),
        [
            ("B'nai Israel", "Petaluma, CA", "B'nai Israel (Petaluma, CA)"),
            ("Congregation Bnai Israel", "Petaluma, CA", "B'nai Israel (Petaluma, CA)"),
            # Near is 6 miles, as for a school, and these are 7 to 12 from the listed one.
            ("Temple Isaiah", "Danville, CA", "Temple Isaiah (Danville, CA)"),
            ("Emanu-El", "Mill Valley, CA", "Emanu-El (Mill Valley, CA)"),
            ("Emanu-El", "Greenbrae, CA", "Emanu-El (Greenbrae, CA)"),  # the list of towns lacks it
            ("Beth El", "San Francisco, CA", "Beth El (San Francisco, CA)"),  # Berkeley's is just over 6 miles away
            # The list has no spot for these towns, but it has schools in them.
            ("Temple Beth El", "La Jolla, CA", "Beth El (La Jolla, CA)"),
            ("Temple Beth Hillel", "Valley Village, CA", "Beth Hillel (Valley Village, CA)"),
            ("Temple Isaiah", "Concord, MA", "Temple Isaiah (Concord, MA)"),
            ("Temple Sinai", "Reno, NV", "Temple Sinai (Reno, NV)"),
            ("Temple Emanuel", "Melbourne", "Emanu-El (Melbourne)"),
        ],
    )
    def test_the_words_stay_with_the_family_s_town(self, typed: str, town: str, stored: str) -> None:
        """Without the town, "Temple Isaiah" would still be the listed one's row."""
        assert _near(typed, town) == stored

    def test_one_the_list_lacks_is_near_too(self) -> None:
        """San Leandro's Beth Sholom is the only one near Alameda, and it is not on the list."""
        assert _near("Temple Beth Sholom", "Alameda, CA") == "Beth Sholom (Alameda, CA)"

    def test_two_near(self, monkeypatch: pytest.MonkeyPatch) -> None:
        """No town has two of one name near it today, so this puts another Beth El beside Berkeley's."""
        monkeypatch.setitem(SHARED_NAMES, "Beth El", ("Emeryville",))
        _places_of.cache_clear()
        try:
            assert _near("Beth El", "Berkeley, CA") == "Beth El (Berkeley, CA)"
        finally:
            _places_of.cache_clear()

    def test_an_answer_that_matched_nothing_stays_as_it_is(self) -> None:
        assert _near("Beth Shalom", "Napa, CA") is None
        assert _near("Beth Shalom", "Denver, CO") is None


class TestLeftAlone:
    @pytest.mark.parametrize(
        ("typed", "town"),
        [
            # The answer says which one.
            ("Temple Isaiah, Lafayette", "Los Angeles, CA"),
            ("Temple Isaiah Los Angeles", "Berkeley, CA"),
            ("Beth El Santa Cruz", "Berkeley, CA"),
            ("Beth Am Palo Alto", "Los Angeles, CA"),
            ("Emanu-El SF", "Denver, CO"),
            ("PTBE", "Los Angeles, CA"),
            # No other town in California has one.
            ("Kehilla", "Portland, OR"),
            ("Rodef Sholom", "Petaluma, CA"),
            ("The Kitchen", "Los Angeles, CA"),
            # More than one synagogue, or none.
            ("Temple Sinai and Kehilla", "Los Angeles, CA"),
            ("Not Temple Sinai", "Los Angeles, CA"),
            ("Beth El in San Diego", "San Diego, CA"),
            ("Hillel at Stanford", "Los Angeles, CA"),
            ("", "Los Angeles, CA"),
            # No telling where the family lives.
            ("Temple Isaiah", ""),
            ("Emanu-El", "Nowhere, CA"),
        ],
    )
    def test_stored_as_without_this(self, typed: str, town: str) -> None:
        assert _near(typed, town) is None


class TestTheHandKeptNames:
    def test_every_name_the_list_has_in_two_towns_is_one(self) -> None:
        towns: dict[str, set[str]] = {}
        for name, _, town, own_words, _ in _load_congregation_entries():
            if name.startswith(("congregation ", "temple ")):
                towns.setdefault("".join(own_words), set()).add(" ".join(sorted(town)))
        kept = {"".join(congregation_words(name)) for name in SHARED_NAMES}
        assert {name for name, in_towns in towns.items() if len(in_towns) > 1} <= kept

    @pytest.mark.parametrize("town", sorted({town for towns in SHARED_NAMES.values() for town in towns}))
    def test_the_map_knows_every_town(self, town: str) -> None:
        assert where_else(town)
