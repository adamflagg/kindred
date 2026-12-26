"""Is "Rosa Parks" the "Rosa Parks Elementary" on the state's list?

Families often leave the level off, and the list has schools of one name all over
the state. So the answer is joined to a listed school only where exactly one school
of that name is near the camper's town. Anything less certain stays as it was typed:
two rows for one school is a smaller mistake than one row for two schools.

It works the other way too: "Hillcrest Elementary" is "Hillcrest" where the list has
that school without a level.
"""

import json
import math
import re
from collections import defaultdict
from collections.abc import Iterable, Mapping
from functools import cache
from importlib.resources import files
from typing import NamedTuple

from bunking.geo_normalizer.known_schools import CALLED, EITHER_OF_TWO
from bunking.geo_normalizer.names import is_same_school, is_same_word, split_school
from bunking.geo_normalizer.normalizer import (
    _load_school_lookup,
    _load_school_words,
    normalize_school_value,
    preprocess_value,
    strip_school_grade_annotation,
)

type Coords = tuple[float, float]

# How far from the camper's town a school is still near: 6 miles. The town reaches from its
# centre to every listed school in it, so a large one is near more than a small one. Of the
# campers whose school is known for certain, nine in ten live within this of it.
NEAR_KM = 10.0
# A school in another town could just as well be one a little further on, so there the name
# has to be the only one within this.
NEAR_ANOTHER_TOWN_KM = 20.0
# A listed school further than this from its town's centre has a wrong spot on the list.
TOWN_REACH_KM = 40.0

# The list's "Parks (Rosa) Elementary"
_LAST_NAME_FIRST = re.compile(r"^([^(]+) \(([^)]+)\)(.*)$")


class Place(NamedTuple):
    """One school on the list. A name the state uses in ten towns is ten of these."""

    name: str
    town: str
    at: Coords


def _km(a: Coords, b: Coords) -> float:
    lat_a, lng_a, lat_b, lng_b = map(math.radians, (*a, *b))
    chord = math.sin((lat_b - lat_a) / 2) ** 2 + math.cos(lat_a) * math.cos(lat_b) * math.sin((lng_b - lng_a) / 2) ** 2
    return 2 * 6371 * math.asin(math.sqrt(chord))


class SchoolMap:
    """The listed schools and where they are."""

    def __init__(self, places: Iterable[Place], towns: Mapping[str, Coords]) -> None:
        self._places = list(places)
        self._parts = [split_school(place.name) for place in self._places]
        self._towns = towns
        self._schools_in: dict[str, list[Coords]] = defaultdict(list)
        self._with_word: dict[str, set[int]] = defaultdict(set)
        self._run_together: dict[str, set[int]] = defaultdict(set)
        for i, (place, (words, _)) in enumerate(zip(self._places, self._parts, strict=True)):
            self._schools_in[place.town.lower()].append(place.at)
            self._run_together["".join(words)].add(i)
            for word in words:
                self._with_word[word].add(i)
        self._real_words = _load_school_words() | self._with_word.keys()

    def name_near(self, typed: str, name: str, town: str) -> str | None:
        """The listed school that `typed` is, for a camper in `town` ("City, ST"), or None when in doubt.

        `name` is what the answer is stored under without this: the plainest of its spellings.
        """
        answer = strip_school_grade_annotation(preprocess_value(typed))
        words, levels = split_school(answer)
        name_words, name_levels = split_school(name)
        if name_words and not levels and not name_levels:
            answer, words = name, name_words
        town_name, _, state = town.rpartition(", ")
        if (
            not words
            or town not in self._towns
            or answer in EITHER_OF_TWO
            or answer.lower() == town_name.lower()  # the town, and not the school named after it
            or preprocess_value(typed).lower().startswith("the ")  # a full name, so nothing was left off
        ):
            return None

        away = {i: self._km_from(town_name, self._towns[town], self._places[i].at) for i in self._carrying(words)}
        fits = [i for i, km in away.items() if km <= NEAR_KM and self._is_called(i, words)]
        if not fits:
            return None
        fit = fits[0]
        own_town = state == "CA" and self._places[fit].town.lower() == town_name.lower()
        if any(i != fit and km <= (NEAR_KM if own_town else NEAR_ANOTHER_TOWN_KM) for i, km in away.items()):
            return None

        listed, listed_levels = self._places[fit].name, self._parts[fit][1]
        if bool(levels) == bool(listed_levels):
            return None
        return _stored_name(listed, answer, listed_levels)

    def _carrying(self, words: list[str]) -> set[int]:
        """The schools whose name has every one of these words in it, and maybe more."""
        return set.intersection(*map(self._with, words)) | self._run_together.get("".join(words), set())

    @cache  # noqa: B019 -- one map for the life of the process
    def _with(self, word: str) -> set[int]:
        if word in self._real_words:
            return self._with_word.get(word, set())
        return {i for listed, schools in self._with_word.items() if is_same_word(word, listed) for i in schools}

    def _is_called(self, i: int, words: list[str]) -> bool:
        """The same words in the same order: "Park Century" is not "Century Park"."""
        name = self._places[i].name
        for spelling in (name, _LAST_NAME_FIRST.sub(r"\2 \1\3", name)):
            listed = split_school(spelling)[0]
            if "".join(listed) == "".join(words):
                return True
            if len(listed) == len(words) and all(
                is_same_word(a, b, self._real_words) for a, b in zip(words, listed, strict=True)
            ):
                return True
        return False

    def _km_from(self, town_name: str, centre: Coords, at: Coords) -> float:
        schools = self._schools_in.get(town_name.lower(), ())
        return min(_km(at, spot) for spot in (centre, *(at for at in schools if _km(centre, at) <= TOWN_REACH_KM)))


def _stored_name(listed: str, answer: str, levels: set[str]) -> str:
    """The name the school's other spellings are stored under, so that this one lands on the same row."""
    lookup, _ = _load_school_lookup()
    for level in sorted(levels):
        # What a family that did write the level gets
        stored = normalize_school_value(f"{answer} {level}")
        if stored.lower() in lookup and is_same_school(stored, listed):
            return stored
    return normalize_school_value(listed)


@cache
def _school_map() -> SchoolMap:
    data = files("bunking.geo_normalizer.data")
    schools = json.loads(data.joinpath("schools.json").read_text())
    towns = json.loads(data.joinpath("us_cities.json").read_text())["coords"]
    places = [
        Place(CALLED.get(name, name), place["city"], tuple(place["coords"]))
        for name, at in schools["coords"].items()
        for place in [
            {"city": schools["location"].get(name, {}).get("city", ""), "coords": at},
            *schools["more_places"].get(name, []),
        ]
    ]
    return SchoolMap(places, towns)


def school_near(typed: str, name: str, town: str) -> str | None:
    """SchoolMap.name_near on the state's list."""
    return _school_map().name_near(typed, name, town)
