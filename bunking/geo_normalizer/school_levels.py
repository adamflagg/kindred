"""Is "Rosa Parks" the "Rosa Parks Elementary" on the state's list?

Families often leave the level off, and the list has schools of one name all over
the state. So the answer is joined to a listed school only where exactly one school
of that name is near the camper's town. Anything less certain stays as it was typed:
two rows for one school is a smaller mistake than one row for two schools.

It works the other way too: "Hillcrest Elementary" is "Hillcrest" where the list has
that school without a level. And some listed names are longer than what anybody writes
("Anthony G. Bacich Elementary"): those have their short name in ALSO_CALLED.
"""

import json
import math
import re
from collections import Counter, defaultdict
from collections.abc import Collection, Iterable, Mapping
from functools import cache
from importlib.resources import files
from statistics import median
from typing import NamedTuple

from bunking.geo_normalizer.known_schools import ALSO_CALLED, CALLED, EITHER_OF_TWO
from bunking.geo_normalizer.names import is_other_level, is_same_name, is_same_word, split_school
from bunking.geo_normalizer.normalizer import (
    _load_school_lookup,
    _load_school_words,
    normalize_school_value,
    preprocess_value,
    strip_school_grade_annotation,
)

type Coords = tuple[float, float]

# How far from the camper's town a school or a synagogue is still near: 6 miles. The town
# reaches from its centre to every listed school in it, so a large one is near more than a
# small one. Most campers whose school is known for certain live within this of it.
NEAR_KM = 10.0
# A school in another town could just as well be one a little further on, so there the name
# has to be the only one within this.
NEAR_ANOTHER_TOWN_KM = 20.0
# A listed school further than this from its town's centre has a wrong spot on the list.
TOWN_REACH_KM = 40.0
# A wrong spot can be closer than that, but it stands alone: a large town reaches from its centre
# to its edge in steps no longer than this, from one school to the next.
TOWN_STEP_KM = 8.0

# Towns that families live in and the list of towns lacks, with no school to tell where they are.
MORE_TOWNS: dict[str, Coords] = {
    "Belvedere Tiburon, CA": (37.8735, -122.4566),
    "Greenbrae, CA": (37.9485, -122.5247),
}

# The list's "Parks (Rosa) Elementary"
_LAST_NAME_FIRST = re.compile(r"^([^(]+) \(([^)]+)\)(.*)$")


class Place(NamedTuple):
    """One school on the list. A name the state uses in ten towns is ten of these."""

    name: str
    town: str
    at: Coords


def km_between(a: Coords, b: Coords) -> float:
    lat_a, lng_a, lat_b, lng_b = map(math.radians, (*a, *b))
    chord = math.sin((lat_b - lat_a) / 2) ** 2 + math.cos(lat_a) * math.cos(lat_b) * math.sin((lng_b - lng_a) / 2) ** 2
    return 2 * 6371 * math.asin(math.sqrt(chord))


class SchoolMap:
    """The listed schools and where they are."""

    def __init__(
        self, places: Iterable[Place], towns: Mapping[str, Coords], also_called: Mapping[str, tuple[str, ...]] = {}
    ) -> None:
        self._places = list(places)
        self._also_called = {name: [split_school(short) for short in shorts] for name, shorts in also_called.items()}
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
        self._called: dict[str, set[Place]] = defaultdict(set)
        for place in self._places:
            for name in {place.name, _first_name_first(place.name)}:
                self._called[name].add(place)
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
            # The town ("Mill Valley School"), and not the one school named after it
            or (not levels and words == split_school(town_name)[0])
            or preprocess_value(typed).lower().startswith("the ")  # a full name, so nothing was left off
        ):
            return None

        away = {i: self._km_from(town_name, self._towns[town], self._places[i].at) for i in self._carrying(words)}
        fits = [
            i
            for i, km in away.items()
            if km <= NEAR_KM
            and (self._is_called(i, words) or self._is_short_for(i, words))
            and self._is_surely_near(town, i)
        ]
        if not fits:
            return None
        fit = fits[0]
        own_town = state == "CA" and self._places[fit].town.lower() == town_name.lower()
        short_name = self._is_short_for(fit, words)
        if any(
            i != fit
            and km <= (NEAR_KM if own_town else NEAR_ANOTHER_TOWN_KM)
            # "Lincoln High" is no reason to think of Oakland's Lincoln Elementary
            and not (short_name and levels and self._parts[i][1] and levels.isdisjoint(self._parts[i][1]))
            for i, km in away.items()
        ):
            return None

        listed, listed_levels = self._places[fit].name, self._parts[fit][1]
        if short_name:
            return listed if self._is_short_for(fit, words, levels) else None
        if bool(levels) == bool(listed_levels):
            return None
        return _stored_name(listed, answer, listed_levels)

    def has_several(self, name: str) -> bool:
        """Schools in more than one spot are called `name`."""
        return len({place.at for place in self._called.get(name, ())}) > 1

    def nearest_place(self, name: str, towns: Iterable[str]) -> Place | None:
        """Of several schools called `name`, the one that most of the campers from these towns ("City, ST") live nearest.

        None when the name has one place, or no camper lives near one: there is nothing to choose, or to choose by.
        """
        if not self.has_several(name):
            return None
        places = self._called[name]
        campers: dict[Place, int] = defaultdict(int)
        away: dict[Place, float] = defaultdict(float)
        for town, count in Counter(towns).items():
            town_name, _, state = town.rpartition(", ")
            centre = self.spot_of(town)
            if state != "CA" or centre is None:  # the list is California's
                continue
            # A school in the campers' own town comes before one just over its border
            elsewhere, _, nearest = min(
                (place.town.lower() != town_name.lower(), km_between(centre, place.at), place) for place in places
            )
            if elsewhere and self.km_from(town, nearest.at) > NEAR_ANOTHER_TOWN_KM:
                continue  # theirs is one the list lacks, or they moved
            campers[nearest] += count
            for place in places:
                away[place] += count * km_between(centre, place.at)
        return max(sorted(campers), key=lambda place: (campers[place], -away[place]), default=None)

    def spot_of(self, town: str) -> Coords | None:
        """The centre of "City, ST", or the middle of its listed schools when the towns lack it."""
        if town in self._towns:
            return self._towns[town]
        town_name, _, state = town.rpartition(", ")
        schools = self._schools_in.get(town_name.lower())
        if state != "CA" or not schools:
            return None
        return median(lat for lat, _ in schools), median(lng for _, lng in schools)

    def km_from(self, town: str, at: Coords) -> float:
        """How far a place is from "City, ST", measured like a school. Far, when the town is on no list."""
        spots = self._sure_spots(town) if town in self._towns else [self.spot_of(town)]
        return min((km_between(at, spot) for spot in spots if spot), default=math.inf)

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
        for spelling in (name, _first_name_first(name)):
            listed = split_school(spelling)[0]
            if "".join(listed) == "".join(words):
                return True
            if len(listed) == len(words) and all(
                is_same_word(a, b, self._real_words) for a, b in zip(words, listed, strict=True)
            ):
                return True
        return False

    def _is_short_for(self, i: int, words: list[str], levels: Collection[str] = ()) -> bool:
        """These words, with one of these levels if there are any, are a short name of the school."""
        return any(
            is_same_name(words, short, self._real_words) and (not levels or not short_levels.isdisjoint(levels))
            for short, short_levels in self._also_called.get(self._places[i].name, ())
        )

    def _km_from(self, town_name: str, centre: Coords, at: Coords) -> float:
        schools = self._schools_in.get(town_name.lower(), ())
        return min(
            km_between(at, spot)
            for spot in (centre, *(at for at in schools if km_between(centre, at) <= TOWN_REACH_KM))
        )

    def _is_surely_near(self, town: str, i: int) -> bool:
        """In the town, or near it without counting a school of the town that may have a wrong spot.

        Only for the school that fits. Another one of the name is a reason for doubt from any spot.
        """
        place = self._places[i]
        return place.town.lower() == town.rpartition(", ")[0].lower() or any(
            km_between(place.at, spot) <= NEAR_KM for spot in self._sure_spots(town)
        )

    @cache  # noqa: B019 -- one map for the life of the process
    def _sure_spots(self, town: str) -> list[Coords]:
        centre = self._towns[town]
        schools = self._schools_in.get(town.rpartition(", ")[0].lower(), ())
        spots, rest = [centre], [at for at in schools if km_between(centre, at) <= TOWN_REACH_KM]
        for spot in spots:  # grows as it goes
            spots += [at for at in rest if km_between(spot, at) <= TOWN_STEP_KM]
            rest = [at for at in rest if km_between(spot, at) > TOWN_STEP_KM]
        return spots


def _first_name_first(name: str) -> str:
    return _LAST_NAME_FIRST.sub(r"\2 \1\3", name)


def _stored_name(listed: str, answer: str, levels: set[str]) -> str:
    """The name the school's other spellings are stored under, so that this one lands on the same row."""
    lookup, _ = _load_school_lookup()
    words = sorted(split_school(listed)[0])
    for level in sorted(levels):
        # What a family that did write the level gets
        stored = normalize_school_value(f"{answer} {level}")
        # Spelled another way it is a far school that reads like this one: Parkside, not Park Side
        if stored.lower() in lookup and sorted(split_school(stored)[0]) == words and not is_other_level(stored, listed):
            return stored
    return normalize_school_value(listed)


@cache
def school_map() -> SchoolMap:
    data = files("bunking.geo_normalizer.data")
    schools = json.loads(data.joinpath("schools.json").read_text())
    towns = json.loads(data.joinpath("us_cities.json").read_text())["coords"] | MORE_TOWNS
    places = [
        Place(CALLED.get(name, name), place["city"], tuple(place["coords"]))
        for name, at in schools["coords"].items()
        for place in [
            {"city": schools["location"].get(name, {}).get("city", ""), "coords": at},
            *schools["more_places"].get(name, []),
        ]
    ]
    return SchoolMap(places, towns, ALSO_CALLED)


def school_near(typed: str, name: str, town: str) -> str | None:
    """SchoolMap.name_near on the state's list."""
    return school_map().name_near(typed, name, town)
