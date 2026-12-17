"""A household's family name, from its children: ONE rule for every surface (kindred#3007).

Owner ruling 2026-12-11: a family's name is the surnames of ALL of the household's children enrolled THAT SEASON, on
every surface, so a family has one name everywhere. The weekend roster, the household journey and the Camperships
household chip all derive it here; the frontend displays the label the API sends and never recomputes it. Before this
module the rule had four implementations (two TypeScript, two Python) that disagreed on their inputs and tie-breaks.

The parts, each decided once:

* WHO. A child of the household is a person whose own household is it -- `persons.household_id`, except on the
  weekend board, which keys a party by the `persons.household` relation and files the season's rows under it so a
  sibling lands with the party it is grouped with -- with an ENROLLED (`status_id = 2`) attendee row that season in any program except the adult ones (`ADULT_PROGRAM_SESSION_TYPES`):
  an adult weekend or an Adult Reg session enrols the grown-ups themselves, not a child. A summer-only sibling counts
  toward the family-camp household's name, and a family-camp child toward the Camperships chip.
* ORDER. Oldest first (`persons.age`), same-age children by CampMinder id, so the order never depends on the order the
  rows arrived in. A child enrolled in two sessions counts once.
* WHICH SEASON. A single-season surface reads that season only. The household journey spans seasons by design, so it
  takes the union across the years it shows, newest first (`family_surnames_across_years`).
* THE LABEL. Every distinct surname, trimmed, blanks dropped, deduplicated case-insensitively with the first spelling
  kept, joined "A", "A & B", "A, B & C" and never truncated. A whole string is one surname: "Garcia-Lopez" and
  "Martinez Garcia" are each one name. Weekend surfaces wrap it ("The A & B Family"); the Camperships chip does not.

Out of scope (the issue's own): person-grain parties (an adult weekend guest keeps their own name), and any sort key.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from typing import Any, Final

from api.constants.filters import ACTIVE_ENROLLED_STATUS_ID

# Programs that enrol adults directly: Men's and Women's Weekend and the other adult retreats ("adult"), and Family
# Camp's "Adult Reg: ..." sessions ("family_adult", docs/architecture/session-types.md). An enrollment in one of these
# is a grown-up's own, never a child's, so it never names the family.
ADULT_PROGRAM_SESSION_TYPES: Final[frozenset[str]] = frozenset({"adult", "family_adult"})


@dataclass(frozen=True)
class Enrollment:
    """One attendee row as the rule reads it: whose household, who, their surname and age that season, the session's
    program, the row's status and its season. Each surface's reads adapt their rows to this.

    `household_pb_id` is the person's `persons.household` relation, when the read carries it. The rule itself never
    reads it: the weekend board keys a household party by that relation, not by `household_id`, and the two can
    differ, so the board re-files each row under its party's key before naming (`_name_families`)."""

    household_cm_id: int
    person_cm_id: int
    last_name: str
    age: float
    session_type: str
    status_id: int
    year: int
    household_pb_id: str = ""


def filing_household_cm_id(household_id: int, relation_cm_id: int) -> int:
    """The household a child is filed under, ONE rule for the weekend board and the Camperships chip (kindred#3516):
    the `persons.household` relation's cm_id when the relation is set and resolves, else the legacy `household_id`
    column. The column is a fallback for a person with NO relation only; callers must not use it for a relation that
    is set but unresolved (the weekend board omits such a row)."""
    return relation_cm_id if relation_cm_id > 0 else household_id


def _counts(row: Enrollment) -> bool:
    return (
        row.household_cm_id > 0
        and row.status_id == ACTIVE_ENROLLED_STATUS_ID
        and row.session_type not in ADULT_PROGRAM_SESSION_TYPES
    )


def _children_oldest_first(rows: Iterable[Enrollment]) -> list[Enrollment]:
    """Each child once (by CampMinder id; the first row seen wins), oldest first, ties by CampMinder id."""
    by_person: dict[int, Enrollment] = {}
    for row in rows:
        by_person.setdefault(row.person_cm_id, row)
    return sorted(by_person.values(), key=lambda r: (-r.age, r.person_cm_id))


def family_surnames_by_household(enrollments: Iterable[Enrollment], year: int) -> dict[int, list[str]]:
    """Each household's season surnames in `year`: its enrolled children's, oldest first, distinct. A household with
    no enrolled child that season is absent."""
    children: defaultdict[int, list[Enrollment]] = defaultdict(list)
    for row in enrollments:
        if row.year == year and _counts(row):
            children[row.household_cm_id].append(row)
    out: dict[int, list[str]] = {}
    for household, rows in children.items():
        surnames = distinct_surnames(r.last_name for r in _children_oldest_first(rows))
        if surnames:
            out[household] = surnames
    return out


def family_surnames_across_years(enrollments: Iterable[Enrollment], years: Sequence[int]) -> list[str]:
    """One household's surnames across `years`, in that order (the journey's, newest first): each year's season
    surnames, unioned. `enrollments` are that one household's rows."""
    rows = list(enrollments)
    union: list[str] = []
    for year in years:
        for surnames in family_surnames_by_household(rows, year).values():
            union.extend(surnames)
    return distinct_surnames(union)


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
