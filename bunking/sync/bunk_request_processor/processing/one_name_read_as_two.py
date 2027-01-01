"""One child's full name that the AI read as two first names.

A family writes "Quiana Voss". Many last names are first names too, so the AI sometimes gives back "Quiana" and "Voss",
and "Voss" then becomes a request nobody made. The two are one request again when they stand side by side in the text and
are the full name of exactly one child enrolled that season (owner, 2027-01-01). With two children of that name, or any
doubt about which words belong together, the answer stays as the AI read it.
"""

from collections.abc import Callable
from dataclasses import replace

from ..core.models import ParsedRequest, Person, RequestType
from ..shared.name_utils import parse_name, stand_side_by_side
from ..shared.nickname_groups import find_nickname_variations


def find_only_child(
    first: str, last: str, find_by_name: Callable[[str, str], list[Person]], counts: Callable[[Person], bool]
) -> Person | None:
    """The one child of that full name who `counts`, or None when there is none or more than one.

    In the order of the name steps: the name as written (first or preferred), then what it is short for.
    """
    for names in ([first], find_nickname_variations(first)):
        found = {p.cm_id: p for name in names for p in find_by_name(name.title(), last.title()) if counts(p)}
        if found:
            return next(iter(found.values())) if len(found) == 1 else None
    return None


def join_names_read_as_two(
    requests: list[ParsedRequest], text: str, only_child: Callable[[str, str], Person | None]
) -> list[ParsedRequest]:
    """The requests of one answer, with each such pair as one. `only_child` looks a first and a last name up."""
    single = [
        (i, name.first)
        for i, request in enumerate(requests)
        if request.request_type in (RequestType.BUNK_WITH, RequestType.NOT_BUNK_WITH)
        and (name := parse_name(request.target_name or "")).first
        and not name.is_complete
    ]
    pairs = [
        (i, j)
        for i, first in single
        for j, last in single
        if i != j
        and requests[i].request_type == requests[j].request_type
        and stand_side_by_side(first, last, text)
        and only_child(first, last)
    ]
    joined = dict(enumerate(requests))
    gone: list[int] = []  # positions in the answer that no longer hold a name of their own
    for i, j in pairs:
        if sum(1 for other in pairs if {i, j} & {*other}) > 1:
            continue  # "Quiana Voss Castellanos" can be read as two children
        one, two = joined[i], joined.pop(j)
        whole = f"{parse_name(one.target_name or '').first} {parse_name(two.target_name or '').first}"
        joined[i] = replace(
            one,
            target_name=whole,
            csv_position=min(one.csv_position, two.csv_position),
            metadata={**one.metadata, "source_fragment": whole},
        )
        if one.csv_position != two.csv_position:
            gone.append(max(one.csv_position, two.csv_position))
    return [replace(r, csv_position=r.csv_position - sum(p < r.csv_position for p in gone)) for r in joined.values()]
