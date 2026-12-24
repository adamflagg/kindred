"""How many people a Family Camp weekend has: real people, never families times a family size (owner, 2026-12-22, #3696).

- The children enrolled on it.
- The adults each of their families says are coming (``Total Adults-FC``, asked once per child). A family that gave no
  number uses its adults on file, then its adults who began an Adult Reg sign-up of their own for the weekend, whatever
  became of it. Only a family that hasn't filled in its form is left with none; it is counted, so a page can say so.
- The adults who signed up on their own.

An adult who has a place of their own while their children are enrolled too is one of the adults their family gives, not
one more: the office sets such a sign-up aside.

An infant is one of the children, under 2 on the weekend's first day (Camperships' settled rule, ``is_infant``); with no
birthdate, CampMinder's bill says.

Pure: no I/O, no clock.
"""

from __future__ import annotations

import re
from collections import defaultdict
from collections.abc import Collection, Iterable, Mapping
from dataclasses import dataclass, field
from datetime import date
from typing import Final

from api.constants.lodging import is_attending_adult_name
from bunking.financial_aid.headcount import is_infant, months_old

# An adult enrolled on the weekend itself, as adults were before Adult Reg. Not 18: an 18-year-old a family enrolls is
# its child, and is not in the number of adults it gives.
_GROWN_UP_MONTHS: Final = 21 * 12

_WORDS: Final = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6}
# Not a weekend's own number ("for Family Camp 5")
_NUMBER: Final = re.compile(rf"(?<!camp )(?<!fc )\b(\d{{1,2}}|{'|'.join(_WORDS)})\b", re.IGNORECASE)
_MOST_ADULTS: Final = 12  # a larger number is an age or a date


def adults_given(answer: str) -> int | None:
    """The first number in a typed answer ("2 (maybe 3)" is 2); None when it holds none."""
    for found in _NUMBER.findall(answer):
        number = _WORDS.get(found.lower()) or int(found)
        if number <= _MOST_ADULTS:
            return number
    return None


@dataclass(frozen=True)
class SeasonFamilies:
    """What one season's records say about its families, by CampMinder id."""

    household_of: Mapping[int, int]
    born: Mapping[int, date]
    given: Mapping[int, int]
    """Household → the adults its form gives. A household that gave no number is absent."""
    on_file: Mapping[int, int]
    """Household → its named adults on file."""
    billed_infants: Collection[int] = field(default_factory=frozenset)

    def household(self, person: int) -> int:
        """Someone with no household on file is a family of their own."""
        return self.household_of.get(person) or -person


def families_of(
    persons: Mapping[int, tuple[int | None, date | None]],
    answers: Mapping[int, str],
    names: Mapping[int, Iterable[str]],
    billed_infants: Collection[int],
) -> SeasonFamilies:
    """``persons``: person → (household, birthdate). ``answers``: person → ``Total Adults-FC`` as typed. ``names``:
    household → its adults on file.

    Siblings' answers often differ (the number on the first child's form, 0 on the rest), so a family's is the largest.
    """
    household_of = {pid: household for pid, (household, _born) in persons.items() if household}
    given: dict[int, int] = {}
    for pid, answer in answers.items():
        number = adults_given(answer)
        if number is not None:
            household = household_of.get(pid) or -pid
            given[household] = max(given.get(household, 0), number)
    on_file = {household: sum(map(is_attending_adult_name, listed)) for household, listed in names.items()}
    return SeasonFamilies(
        household_of=household_of,
        born={pid: born for pid, (_household, born) in persons.items() if born},
        given=given,
        on_file={household: adults for household, adults in on_file.items() if adults},
        billed_infants=billed_infants,
    )


@dataclass(frozen=True)
class WeekendPeople:
    children: int
    adults: int
    infants: int
    """Among the children."""
    without_adults: int
    """Families whose adults nothing on file can count."""

    @property
    def total(self) -> int:
        return self.children + self.adults


def weekend_people(
    enrolled: set[int],
    alone: set[int],
    *,
    first_day: date | None,
    families: SeasonFamilies,
    began: Collection[int] = frozenset(),
    already_in: Collection[int] = frozenset(),
) -> WeekendPeople:
    """The people on one weekend. ``enrolled``: on the weekend itself. ``alone``: by its Adult Reg. ``began``: everyone who
    ever began an Adult Reg for it.

    ``already_in`` are households with someone on the weekend, for counting who waits: a sibling on the waitlist brings no
    adult to it, and an adult waits only by their own sign-up.
    """

    def grown_up(person: int) -> bool:
        born = families.born.get(person)
        return born is not None and first_day is not None and months_old(born, first_day) >= _GROWN_UP_MONTHS

    def by_household(people: Iterable[int]) -> dict[int, set[int]]:
        found: dict[int, set[int]] = defaultdict(set)
        for person in people:
            found[families.household(person)].add(person)
        return found

    children = {person for person in enrolled if not grown_up(person)}
    own_place = by_household((enrolled - children) | alone)
    sign_ups = by_household(began)

    adults = without_adults = 0
    coming = {families.household(person) for person in enrolled}
    for household in coming | own_place.keys():
        themselves = len(own_place.get(household, ()))
        if household in already_in:
            adults += themselves
            continue
        said = 0
        if household in coming:
            given = families.given.get(household)
            said = given or families.on_file.get(household, 0) or len(sign_ups.get(household, ()))
            without_adults += given is None and not said and not themselves
        adults += max(said, themselves)

    def infant(person: int) -> bool:
        known = is_infant(families.born.get(person), first_day)
        return person in families.billed_infants if known is None else known

    return WeekendPeople(len(children), adults, sum(map(infant, children)), without_adults)
