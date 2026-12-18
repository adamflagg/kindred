"""A household's family name, from its children: ONE rule for every surface (kindred#3007).

Owner ruling 2026-12-17 (it supersedes 2026-12-11's "every child enrolled that season"): "the rule is enrolled IN THE
SESSION TOGETHER, not 'enrolled ever this year in any program'." Each surface names a household from the children in
the session or requests it shows, and hands them here; the frontend displays the label the API sends and never
recomputes it. Before this module the rule had four implementations (two TypeScript, two Python) that disagreed on
their inputs and tie-breaks.

The parts, each decided once:

* WHO. The caller's children, and only those:
  - a weekend family card: the party's children at that weekend session. A sibling enrolled elsewhere that season
    (summer, a staff-kids session) does not join it;
  - a Camperships household chip: the children on the household's aid requests that season, enrolled yet or not
    (owner 2026-12-17, "a, yes because its tied to what's shown"). The chip orders its campers itself, by the same
    rule (`financial_aid_household_page._oldest_first`, which also orders a camper-less household's adults), and
    joins them with `family_label`;
  - the household journey: each shown year's children at that year's weekend (owner 2026-12-17, "a").
* ORDER. Oldest first (`persons.age`; unknown sorts youngest), same-age children by CampMinder id, so the order never
  depends on the order the rows arrived in. A child listed twice counts once.
* ACROSS YEARS. The household journey spans seasons by design, so it joins each shown year's surnames, in the years'
  order (newest first) (`family_surnames_across_years`).
* THE LABEL. Every distinct surname, trimmed, blanks dropped, deduplicated case-insensitively with the first spelling
  kept, joined "A", "A & B", "A, B & C" and never truncated. A whole string is one surname: "Garcia-Lopez" and
  "Martinez Garcia" are each one name. Weekend surfaces wrap it ("The A & B Family"); the Camperships chip does not.

Out of scope (the issue's own): person-grain parties (an adult weekend guest keeps their own name), and any sort key.
"""

from __future__ import annotations

from collections.abc import Iterable
from typing import Any, Protocol


class FamilyChild(Protocol):
    """What the rule reads off a child: the weekend board's and the journey's `PartyChild`."""

    @property
    def person_cm_id(self) -> int: ...

    @property
    def last_name(self) -> str: ...

    @property
    def age(self) -> float | None: ...


def family_surnames(children: Iterable[FamilyChild]) -> list[str]:
    """The children's distinct surnames: each child once (by CampMinder id; the first listing wins), oldest first,
    same-age children by CampMinder id. A child with no CampMinder id (published as 0) is kept apart from every other,
    as the journey keeps one (`_child_identity`), never merged with them."""
    by_person: dict[int | tuple[str, int], FamilyChild] = {}
    for index, child in enumerate(children):
        by_person.setdefault(int(child.person_cm_id) or ("no-id", index), child)
    ordered = sorted(by_person.values(), key=lambda c: (-float(c.age or 0), int(c.person_cm_id)))
    return distinct_surnames(c.last_name for c in ordered)


def family_surnames_across_years(children_by_year: Iterable[Iterable[FamilyChild]]) -> list[str]:
    """The household journey's surnames: each shown year's children (`family_surnames`), joined in the years' order
    (the journey's, newest first)."""
    return distinct_surnames(surname for children in children_by_year for surname in family_surnames(children))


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


def household_display_name(household: Any | None, cm_id: int) -> str:
    """The household's own name, CampMinder's: its mailing title, else its greeting, else "Household {cm_id}"."""
    if household is not None:
        for field in ("mailing_title", "greeting"):
            value = str(getattr(household, field, "") or "").strip()
            if value:
                return value
    return f"Household {cm_id}"
