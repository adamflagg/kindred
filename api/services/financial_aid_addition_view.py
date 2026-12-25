"""What a request's addition says about it (PR 3): who added it, when and why, and which of its rounds are posted. One
builder for Form intake's Became, the household page's request card and the Requests grid's mark (origin_view), so they
agree.
Pure: callers pass the season's additions and folded rounds."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import replace
from datetime import date

from api.schemas.financial_aid_form_intake import RequestAdditionOut
from api.schemas.financial_aid_intake import RequestOriginOut
from api.services.financial_aid_intake_types import (
    ORIGIN_FORM,
    AdditionRecord,
    RequestKey,
    RequestRecord,
    request_origin,
)
from bunking.camp_time import pacific_day
from bunking.financial_aid.decisions.rounds import RoundState


def additions_by_request_key(additions: Iterable[AdditionRecord]) -> dict[RequestKey, AdditionRecord]:
    """Each request key's addition: the live one when there is one, else the latest retired one (a retired addition's
    request keeps its key, and a re-add revives it)."""
    ordered = sorted(additions, key=lambda a: (a.live, a.created, a.id))
    return {a.request_key: a for a in ordered}


def additions_on(additions: Iterable[AdditionRecord], day: date) -> list[AdditionRecord]:
    """The additions as they stood at the end of `day` (at camp), for a past read: one made after it is left out, and
    one removed after it is still live."""

    def later(stamp: str) -> bool:
        on = pacific_day(stamp)
        return on is not None and on > day

    out: list[AdditionRecord] = []
    for a in additions:
        if later(a.created):
            continue
        if later(a.retired_at):
            a = replace(a, retired_at="", retired_by="", retire_reason="")
        out.append(a)
    return out


def posted_rounds(rounds: Mapping[int, RoundState]) -> list[int]:
    return sorted(n for n, state in rounds.items() if state.posted)


def _addition_of(request: RequestRecord, by_key: Mapping[RequestKey, AdditionRecord]) -> AdditionRecord | None:
    """The addition that made the request; None for a request the aid form made (or one whose addition is not read)."""
    return by_key.get(request.key) if request_origin(request.program_option_key) != ORIGIN_FORM else None


def _origin(request: RequestRecord, addition: AdditionRecord) -> RequestOriginOut:
    return RequestOriginOut(
        origin=request_origin(request.program_option_key),
        added_by=addition.actor,
        added_at=addition.created,
        added_reason=addition.reason,
    )


def origin_view(request: RequestRecord, by_key: Mapping[RequestKey, AdditionRecord]) -> RequestOriginOut | None:
    """What the request's origin mark and its one-line reason say on the Requests grid, as the household card says them
    (addition_view)."""
    addition = _addition_of(request, by_key)
    return None if addition is None else _origin(request, addition)


def addition_view(
    request: RequestRecord,
    by_key: Mapping[RequestKey, AdditionRecord],
    rounds: Mapping[int, RoundState],
    *,
    cancelled: bool = False,
) -> RequestAdditionOut | None:
    """The request's addition, or None for a request the aid form made (or one whose addition is not read).
    `cancelled`: the request is cancelled in Kindred, so Remove… is refused until Reopen… (casework's retire)."""
    addition = _addition_of(request, by_key)
    if addition is None:
        return None
    return RequestAdditionOut(
        **_origin(request, addition).model_dump(),
        addition_id=addition.id,
        posted_rounds=posted_rounds(rounds),
        cancelled=cancelled,
        live=addition.live,
        retired_by=addition.retired_by,
        retired_at=addition.retired_at,
        retire_reason=addition.retire_reason,
    )
