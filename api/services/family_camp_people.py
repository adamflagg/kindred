"""How many people a Family Camp weekend has: real people, never families times a family size (owner, 2026-12-22, #3696).

- The children enrolled on it.
- The adults each of their families says are coming (``Total Adults-FC``, asked once per child). Siblings' forms can
  differ: only those of the children on the weekend are read and a 0 says nothing. When they still differ, the family's
  named adults on file count (owner, 2026-12-26). A family that gave no number uses its adults on file, then its adults
  who began an Adult Reg sign-up of their own for the weekend, whatever became of it. Only a family that hasn't filled in
  its form is left with none; it is counted, so a page can say so.
- The adults who signed up on their own.

An adult who has a place of their own while their children are enrolled too is one of the adults their family gives, not
one more: the office sets such a sign-up aside. So is a relative or friend with a household of their own when the family's
form or list names them (owner, 2026-12-26).

An infant is one of the children, under 2 on the weekend's first day (Camperships' settled rule, ``is_infant``); with no
birthdate, CampMinder's bill says.

Pure: no I/O, no clock.
"""

from __future__ import annotations

import re
import unicodedata
from collections import defaultdict
from collections.abc import Collection, Iterable, Mapping, Sequence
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


def _words(text: str) -> str:
    """Lower case, one space between words, no accents and nothing in brackets. A new line or ";" is a comma, "&" an "and"."""
    plain = "".join(c for c in unicodedata.normalize("NFKD", text) if not unicodedata.combining(c)).casefold()
    plain = re.sub(r"\([^)]*\)", " ", plain).replace("'", "").replace("’", "")
    plain = re.sub(r"[\n;]", ",", re.sub(r"[&+/]", " and ", plain))
    return re.sub(r"[\s,]*,[\s,]*", ", ", re.sub(r"\s+", " ", re.sub(r"[^\w,]", " ", plain))).strip()


def is_named(names: Iterable[tuple[str, str]], text: str) -> bool:
    """Whether a typed answer names someone who goes by any of these (first, last) names. "Bianca and Tariq Quesada" names
    two Quesadas; "Bianca Lomax and Tariq Quesada" names one. One middle name or initial is passed over."""
    said = _words(text)
    return any(
        re.search(rf"\b{re.escape(first)}(?: (?!and\b)\w+|(?:(?:,? and|,) \w+)*) {re.escape(last)}\b", said)
        for first, last in ((_words(first), _words(last)) for first, last in names)
        if first and last
    )


@dataclass(frozen=True)
class SeasonFamilies:
    """What one season's records say about its families, by CampMinder id."""

    household_of: Mapping[int, int]
    born: Mapping[int, date]
    given: Mapping[int, Mapping[int, int]]
    """Household → child → the adults that child's form gives. A form that gave no number is absent."""
    on_file: Mapping[int, Sequence[str]]
    """Household → its named adults on file."""
    billed_infants: Collection[int] = field(default_factory=frozenset)
    more: Mapping[int, str] = field(default_factory=dict)
    """Child → the adults their form names besides the parents, as typed."""
    called: Mapping[int, Collection[tuple[str, str]]] = field(default_factory=dict)
    """Person → the (first, last) names they go by."""

    def given_for(self, household: int, on_weekend: Collection[int]) -> int:
        """The adults a family says are coming to a weekend; 0 when nothing says."""
        forms = self.given.get(household, {})
        numbers = {forms[child] for child in on_weekend if forms.get(child)}
        listed = len(self.on_file.get(household, ()))
        return numbers.pop() if len(numbers) == 1 else listed or max(numbers, default=0)

    def without(self, said: int, household: int, on_weekend: Collection[int], own_place: Iterable[int]) -> int:
        """A family's ``said`` adults less the ones it names who have a place of their own. A number can leave those out
        already ("2" from two parents who also name a grandmother), so its other named adults always stay."""
        listed = self.on_file.get(household, ())
        texts = {*listed, *(self.more.get(child, "") for child in on_weekend)}
        own = [self.called.get(person, ()) for person in own_place]
        named = [names for names in own if any(is_named(names, text) for text in texts)]
        others = sum(not any(is_named(names, adult) for names in named) for adult in listed)
        return min(said, max(said - len(named), others))

    def household(self, person: int) -> int:
        """Someone with no household on file is a family of their own."""
        return self.household_of.get(person) or -person


def families_of(
    persons: Mapping[int, tuple[int | None, date | None]],
    answers: Mapping[int, str],
    names: Mapping[int, Iterable[str]],
    billed_infants: Collection[int],
    more: Mapping[int, str] | None = None,
    called: Mapping[int, Collection[tuple[str, str]]] | None = None,
) -> SeasonFamilies:
    """``persons``: person → (household, birthdate). ``answers``: person → ``Total Adults-FC`` as typed. ``names``:
    household → its adults on file. ``more`` and ``called``: as ``SeasonFamilies`` has them."""
    household_of = {pid: household for pid, (household, _born) in persons.items() if household}
    given: dict[int, dict[int, int]] = defaultdict(dict)
    for pid, answer in answers.items():
        number = adults_given(answer)
        if number is not None:
            given[household_of.get(pid) or -pid][pid] = number
    on_file = {household: list(filter(is_attending_adult_name, listed)) for household, listed in names.items()}
    return SeasonFamilies(
        household_of=household_of,
        born={pid: born for pid, (_household, born) in persons.items() if born},
        given=given,
        on_file={household: adults for household, adults in on_file.items() if adults},
        billed_infants=billed_infants,
        more=more or {},
        called=called or {},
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
    placed: Collection[int] = frozenset(),
) -> WeekendPeople:
    """The people on one weekend. ``enrolled``: on the weekend itself. ``alone``: by its Adult Reg. ``began``: everyone who
    ever began an Adult Reg for it.

    ``already_in`` are households with someone on the weekend, for counting who waits: a sibling on the waitlist brings no
    adult to it, and an adult waits only by their own sign-up. ``placed`` are the adults with a place by its Adult Reg: a
    waiting family that names one waits for the rest.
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
    coming = by_household(enrolled)
    for household in coming.keys() | own_place.keys():
        themselves = len(own_place.get(household, ()))
        if household in already_in:
            adults += themselves
            continue
        said = 0
        if household in coming:
            if said := families.given_for(household, coming[household]):
                others = {p for home, people in own_place.items() if home != household for p in people} | set(placed)
                said = families.without(said, household, coming[household], others)
            else:
                said = len(sign_ups.get(household, ()))
                answered = coming[household] & families.given.get(household, {}).keys()
                without_adults += not (answered or said or themselves)
        adults += max(said, themselves)

    def infant(person: int) -> bool:
        known = is_infant(families.born.get(person), first_day)
        return person in families.billed_infants if known is None else known

    return WeekendPeople(len(children), adults, sum(map(infant, children)), without_adults)
