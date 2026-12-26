"""Which "Temple Isaiah" does the family mean?

Several towns have a synagogue of that name, so without a town in the answer it is
the listed one only for a family near it. The words of a family from elsewhere are
left to the registrar, with their town beside them: alone, they would often be the
listed name again.

A name with one place in California ("Kehilla") needs no check: a family far away
that writes it has moved, or drives.
"""

from functools import cache
from typing import NamedTuple

from bunking.geo_normalizer.names import CONGREGATION_KINDS, congregation_words, is_same_word
from bunking.geo_normalizer.normalizer import (
    _load_congregation_entries,
    _load_congregation_lookup,
    _load_congregation_places,
    congregations_named,
    preprocess_value,
)
from bunking.geo_normalizer.school_levels import NEAR_KM, Coords, school_map

# How far from the family's town a synagogue is still near: 12 miles. It is measured like a
# school's distance, but twice as far: families drive further to a synagogue, and here doubt
# takes away a match that is right most of the time, where a school just stays as it is.
SYNAGOGUE_NEAR_KM = 20.0

# The names that more than one town in California has, kept by hand, with the towns of those
# that are not on the list. A family near one of these may mean that one.
SHARED_NAMES: dict[str, tuple[str, ...]] = {
    "B'nai Israel": ("Petaluma", "Tustin", "Vallejo"),
    "B'nai Tikvah": ("Los Angeles",),
    "Beth Am": ("San Diego",),
    "Beth Ami": ("Santa Clarita",),
    "Beth David": ("San Luis Obispo",),
    "Beth El": ("Eureka", "San Diego"),
    "Beth Hillel": ("Valley Village",),
    "Beth Israel": ("Carmel Valley Village", "Chico", "Fresno", "Redding", "San Diego"),
    "Beth Jacob": ("Beverly Hills", "Irvine", "San Diego"),
    "Beth Sholom": ("Modesto", "Napa", "San Leandro"),
    "Emanu-El": (),
    "Etz Chayim": ("Thousand Oaks",),
    "Ner Tamid": ("Rancho Palos Verdes",),
    "Shomrei Torah": ("West Hills",),
    "Temple Isaiah": ("Palm Springs",),
    "Temple Israel": ("Long Beach", "Stockton"),
    "Temple Sinai": ("Glendale",),
}


class _Place(NamedTuple):
    town: str
    at: Coords
    listed: str | None  # its name on the list


def _joined(words: list[str]) -> str:
    """One word, in the one spelling of "Shalom" that the list doesn't always use."""
    return "".join(words).replace("shalom", "sholom")


def where_else(town: str) -> Coords | None:
    """Where a town of SHARED_NAMES is."""
    return school_map().spot_of(f"{town}, CA")


@cache
def _places_of(shared: str) -> list[_Place]:
    """Every synagogue of a shared name, on the list or not."""
    coords, location = _load_congregation_places()
    key = _joined(congregation_words(shared))
    listed = {canonical for _, canonical, _, own_words, _ in _load_congregation_entries() if _joined(own_words) == key}
    return [
        *(_Place(location[name]["city"], (coords[name][0], coords[name][1]), name) for name in sorted(listed)),
        *(_Place(town, at, None) for town in SHARED_NAMES[shared] if (at := where_else(town))),
    ]


def congregation_near(typed: str, name: str, town: str) -> str | None:
    """What `typed` is stored under for a family in `town` ("City, ST"), or None when that is `name` still.

    `name` is what the answer is stored under without this.
    """
    answer = preprocess_value(typed)
    named = congregations_named(answer, town_known=True)
    if not town or not named or any(match.says_town for match in named.values()):
        return None
    words = _joined([word for word in congregation_words(answer) if word not in CONGREGATION_KINDS])
    shared = next(
        (
            shared
            for shared in SHARED_NAMES
            if is_same_word(words, _joined(congregation_words(shared)))
            and any(place.listed in named for place in _places_of(shared))
        ),
        None,
    )
    if shared is None:
        return None

    near: list[_Place] = []
    if town.endswith(", CA"):  # every listed synagogue is in California
        if school_map().spot_of(town) is None:
            return None  # no telling where that town is
        near = _near(town, _places_of(shared))
    if len({place.town for place in near}) == 1:
        listed = [place.listed for place in near if place.listed]
        if listed:
            # Los Angeles has two of one name on the list
            best = max(listed, key=lambda one: named[one].score if one in named else 0.0)
            return best if best != name else None
    if name not in _load_congregation_lookup()[0].values():
        return None
    return f"{shared} ({town})"


def _near(town: str, places: list[_Place]) -> list[_Place]:
    """The ones a family in `town` may mean. With one in the town itself, another has to be as near as a school."""
    in_town = [place for place in places if f"{place.town}, CA".lower() == town.lower()]
    reach = NEAR_KM if in_town else SYNAGOGUE_NEAR_KM
    return in_town + [
        place for place in places if place not in in_town and school_map().km_from(town, place.at) <= reach
    ]
