"""The town of a camper the nightly Normalize Geo hasn't named yet.

The hourly sync brings a new camper's town as the family typed it ("Denver"). The nightly stores its name in
`persons.normalized_city` ("Denver, CO"). Read in between, that camper stood in a row of their own, and a US town
without its state reads as one abroad. So both metrics repositories name those campers here as they read a season: as
this season's campers in the same town are named, else as the nightly would: its own normalizer, then what staff saved
on Geographic Data. Nothing is saved here.
"""

from collections import Counter, defaultdict
from collections.abc import Iterable, Mapping, Sequence
from typing import Any, NamedTuple

from api.services.geo_saved_names import NameRules
from bunking.geo_normalizer.normalizer import KnownName, clean_state, is_us, normalize_values

# From this age on CampMinder's address is the person's own household's (adultAgeCutoff in pocketbase/sync/persons.go)
_ADULT_AGE = 21


class HouseholdAddress(NamedTuple):
    city: str
    country: str


class NamedTown(NamedTuple):
    """An address the nightly has seen this season, the name it gave the town (a normalized_mappings row), and whose."""

    typed: str
    state: str
    country: str
    name: str
    person: str = ""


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
    """One address however its state is written. Abroad the state box says nothing (as for the nightly)."""
    here = is_us(country)
    return " ".join(typed.split()), clean_state(state) if here else "", "" if here else country.strip().upper()


def name_towns(persons: Iterable[Any], season: Sequence[NamedTown], saves: Sequence[Any]) -> None:
    """Set `normalized_city` on each person who has none yet, so that they stand in the row of the others there.

    `season` is what the nightly saw this season, `saves` the geo_overrides rows that count in it (`saves_for`).

    A name staff save today moves the mappings at once and the town's other campers only tonight, so a town goes by the
    name its campers have now. The mapping still says which address that was, for one whose family moved since.
    """
    people = list(persons)
    new = [
        (person, _address(person.address_city, _text(person, "address_state"), _text(person, "address_country")))
        for person in people
        if has_no_name_yet(person)
    ]
    now = {person.id: _text(person, "normalized_city") for person in people}
    named: dict[tuple[str, str, str], Counter[str]] = defaultdict(Counter)
    for row in season:
        if name := now.get(row.person) or row.name:
            named[_address(row.typed, row.state, row.country)][name] += 1

    # One state at a time, because an answer comes back under the bare town. The season's own towns are read too: a
    # new spelling the normalizer reads as one of them joins it, whatever it's called now.
    typed: dict[tuple[str, str], set[str]] = defaultdict(set)
    for town_typed, state, country in [*named, *(address for _, address in new)]:
        typed[state, country].add(town_typed)
    known = sorted(
        {KnownName(name, "last_season", country) for (_, _, country), names in named.items() for name in names}
    )
    read: dict[tuple[str, str, str], str] = {}
    for (state, country), towns in typed.items():
        items = [{"value": town, "state": state, "country": country} for town in sorted(towns)]
        for town, result in normalize_values("city", items, known).items():  # leaves out "TBA" and the like
            read[town, state, country] = result["canonical"]
    alike: dict[tuple[str, str], Counter[str]] = defaultdict(Counter)
    for address, names in named.items():
        if address in read:
            alike[read[address], address[2]] += names

    rules = NameRules(saves)
    for person, address in new:
        if address not in read:
            continue
        person.normalized_city = (
            _most(named.get(address))
            or rules.mapped(address[0])
            or _most(alike.get((read[address], address[2])))
            or rules.lead(read[address])
        )


def _most(names: Counter[str] | None) -> str:
    """The name most of them have, "" when nobody does."""
    return min(names, key=lambda name: (-names[name], name)) if names else ""
