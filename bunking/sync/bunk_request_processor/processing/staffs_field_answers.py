"""What becomes of staff's "not bunk with" answer when the AI does not read it as a request.

Each enrolled camper the answer names in full and the AI left out gets a request of her own. When there is no such name
and no request either, staff's own words are the name on it. These requests are matched as usual and always wait for
staff, whatever other answers say of the same camper (owner, 2027-01-01).
"""

from collections.abc import Mapping, Sequence
from functools import lru_cache

from ..core.models import ParsedRequest, ParseRequest, RequestType
from ..shared.constants import KEPT_FOR_STAFF, WHOLE_ANSWER, asks_for_nothing
from ..shared.name_utils import spellings

_spelled = lru_cache(maxsize=8192)(spellings)


def names_in_full(text: str, names: Mapping[int, Sequence[str]]) -> list[str]:
    """The names that stand in the text in full, in its order. `names`: each camper's, as first and last name.

    The longest first, so that "Quiana Voss-Huckaby" does not name a Quiana Voss as well.
    """
    whole = spellings(text)
    rest = list(whole)
    found: dict[str, int] = {}
    named: set[int] = set()
    for camper, name in sorted(
        ((camper, name) for camper, hers in names.items() for name in hers), key=lambda one: -len(one[1])
    ):
        if camper in named:
            continue
        for i, spelled in enumerate(_spelled(name)):
            if spelled in rest[i]:
                named.add(camper)
                found.setdefault(name, whole[i].find(spelled))
                rest = [left.replace(also, " | ") for left, also in zip(rest, _spelled(name), strict=True)]
                break
    return sorted(found, key=lambda name: found[name])


def names_left_out(text: str, asked: Sequence[str], names: Mapping[int, Sequence[str]]) -> list[str]:
    """The names in the text that none of the names `asked` for stands for. A first or last name stands for one."""
    left = names_in_full(text, names)
    in_part: list[set[str]] = []
    for target in asked:
        if in_full := names_in_full(target, names):
            left = [name for name in left if name not in in_full]
        else:
            in_part.append({*_spelled(target)[0].split()} - {"|"})
    for words in in_part:
        meant = next((name for name in left if words and words <= {*_spelled(name)[0].split()}), None)
        left = [name for name in left if name != meant]
    return left


def requests_for_staff(
    answer: ParseRequest, asked: Sequence[ParsedRequest], names: Mapping[int, Sequence[str]]
) -> list[ParsedRequest]:
    """The requests to add to those the AI made of this answer. `names`: of the other enrolled campers."""
    text = answer.request_text
    if asks_for_nothing(text):
        return []
    left = names_left_out(text, [request.target_name or "" for request in asked], names)
    kept = {name: name for name in left} if left or asked else {text: WHOLE_ANSWER}
    return [
        ParsedRequest(
            raw_text=text,
            request_type=RequestType.NOT_BUNK_WITH,
            target_name=name,
            age_preference=None,
            source_field=answer.field_name,
            confidence=0.0,
            csv_position=position,
            metadata={"source_fragment": name, KEPT_FOR_STAFF: stands_for},
        )
        for position, (name, stands_for) in enumerate(kept.items(), start=len(asked) + 1)
    ]


def same_name(one: str, other: str) -> bool:
    return bool({*_spelled(one)} & {*_spelled(other)})
