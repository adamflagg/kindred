"""The town of a camper the nightly Normalize Geo hasn't named yet.

The hourly sync brings a new camper's town as the family typed it ("Denver"). The nightly stores its name in
`persons.normalized_city` ("Denver, CO"). Read in between, that camper stood in a row of their own, and a US town
without its state reads as one abroad. So both metrics repositories name those campers here as they read a season: as
this season's campers with the same address are named, else as the nightly's own normalizer reads it. Nothing is saved.
"""

from collections import defaultdict
from collections.abc import Iterable, Mapping, Sequence
from typing import Any, NamedTuple

from bunking.geo_normalizer.normalizer import KnownName, is_us, normalize_values

# From this age on CampMinder's address is the person's own household's (adultAgeCutoff in pocketbase/sync/persons.go)
_ADULT_AGE = 21


class HouseholdAddress(NamedTuple):
    city: str
    country: str


class NamedTown(NamedTuple):
    """An address the nightly has seen this season, and the name it gave the town (a normalized_mappings row)."""

    typed: str
    state: str
    country: str
    name: str


def _text(record: Any, field: str) -> str:
    value = getattr(record, field, None)
    return value if isinstance(value, str) else ""


def set_countries(persons: Iterable[Any], households: Mapping[str, HouseholdAddress]) -> None:
    """Give each person `address_country`, "" when no household says.

    It's no persons column. The household that gave the address is found as pocketbase/sync/normalize_geographic.go
    finds it: the first with the same town, in the order persons.go read them in. Change both together.
    """
    for person in persons:
        order = ("primary_childhood_household", "household")
        if (getattr(person, "age", None) or 0) >= _ADULT_AGE:
            order = ("household", "primary_childhood_household")
        homes = (households.get(_text(person, field)) for field in order)
        city = _text(person, "address_city")
        person.address_country = next((home.country for home in homes if city and home and home.city == city), "")


def has_no_name_yet(person: Any) -> bool:
    return bool(_text(person, "address_city").strip()) and not _text(person, "normalized_city")


def _address(typed: str, state: str, country: str) -> tuple[str, str, str]:
    """One address however it's spaced and capitalised. Abroad the state box says nothing (as for the nightly)."""
    here = is_us(country)
    return " ".join(typed.split()).lower(), state.strip().lower() if here else "", "" if here else country.upper()


def name_towns(persons: Iterable[Any], season: Sequence[NamedTown]) -> None:
    """Set `normalized_city` on each person who has none yet. `season` is what the nightly named so far this season."""
    named = {_address(town.typed, town.state, town.country): town.name for town in season if town.name}
    unseen: dict[tuple[str, str], list[Any]] = defaultdict(list)
    for person in persons:
        if not has_no_name_yet(person):
            continue
        state, country = _text(person, "address_state"), _text(person, "address_country")
        if name := named.get(_address(person.address_city, state, country)):
            person.normalized_city = name
        else:
            # One state at a time, because an answer comes back under the bare town
            unseen[state if is_us(country) else "", country].append(person)

    names = [KnownName(name, "last_season", country) for name, country in {(t.name, t.country) for t in season}]
    for (state, country), people in unseen.items():
        typed = sorted({person.address_city for person in people})
        read = normalize_values("city", [{"value": t, "state": state, "country": country} for t in typed], names)
        for person in people:
            if result := read.get(person.address_city):  # none for "TBA" and the like
                person.normalized_city = result["canonical"]
