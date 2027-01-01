"""A household's family name, from its children, else its adults: ONE rule for every surface (kindred#3007).

Owner ruling 2026-12-17 (it supersedes 2026-12-11's "every child enrolled that season"): "the rule is enrolled IN THE
SESSION TOGETHER, not 'enrolled ever this year in any program'." Each surface names a household from the children in
the session or requests it shows, and hands them here; the frontend displays the label the API sends and never
recomputes it. Owner ruling 2026-12-17, same day, for a household with no child at the weekend: "use the kids at the
weekend, and if there's none, use the adults at the weekend. B."

Before this module the rule had four implementations (two TypeScript, two Python) that disagreed on their inputs and
tie-breaks.

The parts, each decided once:

* WHO. The caller's children; and only when they name nobody (there are none, or none carries a surname), the
  caller's adults at that same weekend or year, never both. A mother with a different surname does not join a
  household that has children there. Never the mailing title (`household_display_name`), which is a salutation:
  - ADULTS are the ones the weekend card counts as attending (a named, non-placeholder adult), including an Adult Reg
    adult who joined the card, and an Adult Reg own household's members. The family form has no structured surname
    (`family_camp_adults.last_name` is empty on every 2026 row), so an adult's surname is the structured column when
    the caller has one (an Adult Reg person) and otherwise the trailing word of the name they typed, never a lone
    word (`adult_surname`). Person-grain parties keep their own name and never come here;
  - a weekend family card: the party's children at that weekend session. A sibling enrolled elsewhere that season
    (summer, a staff-kids session) does not join it;
  - a Camperships household chip: the children on the household's aid requests that season, enrolled yet or not
    (owner 2026-12-17, "a, yes because its tied to what's shown"). The chip orders its campers itself, by the same
    rule (`financial_aid_household_page._oldest_first`, which also orders a camper-less household's adults), and
    joins them with `family_label`;
  - the household journey: each shown year's children at that year's weekend (owner 2026-12-17, "a").
* ORDER. Oldest first (the age each person carries; unknown sorts youngest), same-age people by CampMinder id, so the
  order never depends on the order the rows arrived in. A child listed twice counts once. Adults use the same order,
  and adults with neither an age nor an id (the family form's typed slots) keep slot order, because the sort is stable.
* ACROSS YEARS. The household journey spans seasons by design, so it names each shown year on its own (that year's
  children, else that year's adults) and joins the years' surnames, in the years' order (newest first)
  (`family_surnames_across_years`).
* THE LABEL. Every distinct surname, trimmed, blanks dropped, deduplicated case-insensitively with the first spelling
  kept, joined "A", "A & B", "A, B & C" and never truncated. A whole string is one surname: "Garcia-Lopez" and
  "Martinez Garcia" are each one name. Weekend surfaces wrap it ("The A & B Family"); the Camperships chip does not.

Out of scope (the issue's own): person-grain parties (an adult weekend guest keeps their own name), and any sort key.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Sequence
from typing import Any, Protocol


class FamilyChild(Protocol):
    """What the rule reads off a child: the weekend board's and the journey's `PartyChild`."""

    @property
    def person_cm_id(self) -> int: ...

    @property
    def last_name(self) -> str: ...

    @property
    def age(self) -> float | None: ...


_NAME_SUFFIXES = frozenset({"jr", "sr", "ii", "iii", "iv"})


class FamilyAdult(Protocol):
    """What the rule reads off an adult at the weekend: the roster's and the journey's `PartyAdult`."""

    @property
    def display_name(self) -> str: ...

    @property
    def last_name(self) -> str: ...

    @property
    def age(self) -> float | None: ...

    @property
    def person_cm_id(self) -> int: ...


def adult_surname(adult: FamilyAdult) -> str:
    """An adult's surname: the structured column when there is one, else the trailing word of a typed name.

    The trailing word is a guess (the family form is free text), so a one-word name names nobody: "Jordan" is a first
    name as likely as a surname, and "The Jordan Family" would be invented."""
    structured = (adult.last_name or "").strip()
    if structured:
        return structured
    typed = re.sub(r"\([^)]*\)", " ", adult.display_name or "")
    # "Smith, Mary" and "Pat Smith and Chris Lee" are not one person's "First Last".
    if "," in typed or "&" in typed or re.search(r"\band\b", typed, re.IGNORECASE):
        return ""
    words = typed.split()
    while len(words) > 2 and words[-1].rstrip(".").casefold() in _NAME_SUFFIXES:
        words.pop()
    return words[-1] if len(words) >= 2 else ""


def family_surnames(children: Iterable[FamilyChild], adults: Iterable[FamilyAdult] = ()) -> list[str]:
    """The household's surnames at one weekend (or one journey year): its children's, else its adults'.

    Children: each child once (by CampMinder id; the first listing wins), oldest first, same-age children by CampMinder
    id. A child with no CampMinder id (published as 0) is kept apart from every other, as the journey keeps one
    (`_child_identity`), never merged with them. When no child carries a surname, the adults (already filtered to the
    attending ones by the caller) name the household, oldest first, same-age by CampMinder id, then slot order."""
    by_person: dict[int | tuple[str, int], FamilyChild] = {}
    for index, child in enumerate(children):
        by_person.setdefault(int(child.person_cm_id) or ("no-id", index), child)
    ordered = sorted(by_person.values(), key=lambda c: (-float(c.age or 0), int(c.person_cm_id)))
    from_children = distinct_surnames(c.last_name for c in ordered)
    if from_children:
        return from_children
    grown = sorted(adults, key=lambda a: (-float(a.age or 0), int(a.person_cm_id or 0)))
    return distinct_surnames(adult_surname(a) for a in grown)


def family_surnames_across_years(
    children_by_year: Iterable[Iterable[FamilyChild]],
    adults_by_year: Sequence[Iterable[FamilyAdult]] | None = None,
) -> list[str]:
    """The household journey's surnames: each shown year named on its own (`family_surnames`: that year's children,
    else that year's adults), joined in the years' order (the journey's, newest first). `adults_by_year` is parallel to
    `children_by_year`."""
    years = list(children_by_year)
    adults = list(adults_by_year) if adults_by_year is not None else [()] * len(years)
    return distinct_surnames(
        surname
        for children, year_adults in zip(years, adults, strict=True)
        for surname in family_surnames(children, year_adults)
    )


def distinct_surnames(values: Iterable[str]) -> list[str]:
    """Trim, drop the blanks, and keep the first spelling of each surname (case-insensitive), in arrival order."""
    seen: set[str] = set()
    out: list[str] = []
    for value in values:
        surname = (value or "").strip()
        key = surname.casefold()
        if surname and key not in seen:
            seen.add(key)
            out.append(surname)
    return out


def family_label(surnames: Iterable[str], *, wrapper: bool) -> str:
    """ "Johnson" / "Johnson & Garcia" / "Johnson, Garcia & Chen", or with `wrapper` "The Johnson & Garcia Family".
    Empty for no surname: "The Family" names nobody, so callers fall back."""
    distinct = distinct_surnames(surnames)
    if not distinct:
        return ""
    joined = distinct[0] if len(distinct) == 1 else f"{', '.join(distinct[:-1])} & {distinct[-1]}"
    return f"The {joined} Family" if wrapper else joined


_OUTER_QUOTES = " \t\n\"“”'"


def _same_name_key(name: str) -> str:
    """ "Anna Lise", "anna lise" and "AnnaLise" are one name."""
    return "".join(name.split()).casefold()


def distinct_nickname(first_name: str, nickname: str, last_name: str) -> str:
    """The nickname to print, without quotes round it, or "" when it is only the first name or the whole name again.

    The twin of the frontend's `distinctNickname` (`utils/nickname.ts`) and of Go's `rosterCamperName`. Every caller
    writes the last name itself, so one typed after the nickname too is taken off ("Teddy Winterbourne" is "Teddy").
    Only whole words count: "Brook" stays "Brook" for a Rook. A nickname that is the last name and nothing else is
    kept: staff would not know to call him Rook if the card just said Bruno Rook (owner, 2026-12-28)."""
    words, last = nickname.strip(_OUTER_QUOTES).split(), last_name.casefold().split()
    if len(words) > len(last) > 0 and [word.casefold() for word in words[-len(last) :]] == last:
        words = words[: -len(last)]
    shown = " ".join(words).strip(_OUTER_QUOTES)
    repeats = {_same_name_key(first_name), _same_name_key(first_name + last_name)}
    return "" if _same_name_key(shown) in repeats else shown


def called_name(first_name: str | None, nickname: str | None, last_name: str | None) -> str:
    """What somebody is called, where one name has to do: the nickname when it says something new, else the first name.
    The twin of the frontend's `calledName`."""
    return distinct_nickname(first_name or "", nickname or "", last_name or "") or (first_name or "").strip()


def called_full_name(first_name: str | None, nickname: str | None, last_name: str | None) -> str:
    """`Teddy Winterbourne`: what somebody is called, with the last name. The twin of `calledFullName`."""
    return f"{called_name(first_name, nickname, last_name)} {(last_name or '').strip()}".strip()


def household_display_name(household: Any | None, cm_id: int) -> str:
    """The household's own name, CampMinder's: its mailing title, else its greeting, else "Household {cm_id}"."""
    if household is not None:
        for field in ("mailing_title", "greeting"):
            value = str(getattr(household, field, "") or "").strip()
            if value:
                return value
    return f"Household {cm_id}"
