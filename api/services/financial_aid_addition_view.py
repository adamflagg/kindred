"""What a request's addition says about it (PR 3): who added it, why, whether a rule-made one is reviewed, and which
of its rounds are posted. One builder for Form intake's Became, the household page's request card and the Requests
grid's mark (origin_view), so they agree.
Pure: callers pass the season's additions and folded rounds."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import replace
from datetime import date

from api.schemas.financial_aid_form_intake import AskChangedOut, RequestAdditionOut
from api.schemas.financial_aid_intake import RequestOriginOut
from api.services.financial_aid_intake_types import (
    ADDITION_SOURCE_REGISTRATION_ASK,
    ORIGIN_FORM,
    STATUS_ACTIVE,
    STATUS_DUPLICATE_PENDING,
    STATUS_UNMATCHED,
    STATUS_WITHDRAWN,
    AdditionRecord,
    RequestKey,
    RequestRecord,
    request_origin,
)
from api.services.financial_aid_registration_ask import AskChange, asked_day
from bunking.camp_time import pacific_day
from bunking.financial_aid.decisions.rounds import RoundState

_IN_PLAY = frozenset({STATUS_ACTIVE, STATUS_UNMATCHED, STATUS_DUPLICATE_PENDING})


def additions_by_request_key(additions: Iterable[AdditionRecord]) -> dict[RequestKey, AdditionRecord]:
    """Each request key's addition: the live one when there is one, else the latest retired one (a retired addition's
    request keeps its key, and a re-add revives it)."""
    ordered = sorted(additions, key=lambda a: (a.live, a.created, a.id))
    return {a.request_key: a for a in ordered}


def additions_on(additions: Iterable[AdditionRecord], day: date) -> list[AdditionRecord]:
    """The additions as they stood at the end of `day` (at camp), for a past read: one made after it is left out, one
    removed after it is still live, and one reviewed after it is not yet reviewed."""

    def later(stamp: str) -> bool:
        on = pacific_day(stamp)
        return on is not None and on > day

    out: list[AdditionRecord] = []
    for a in additions:
        if later(a.created):
            continue
        if later(a.retired_at):
            a = replace(a, retired_at="", retired_by="", retire_reason="")
        if later(a.reviewed_at):
            a = replace(a, reviewed_at="", reviewed_by="")
        out.append(a)
    return out


def posted_rounds(rounds: Mapping[int, RoundState]) -> list[int]:
    return sorted(n for n, state in rounds.items() if state.posted)


def _addition_of(request: RequestRecord, by_key: Mapping[RequestKey, AdditionRecord]) -> AdditionRecord | None:
    """The addition that made the request; None for a request the aid form made (or one whose addition is not read)."""
    return by_key.get(request.key) if request_origin(request.program_option_key) != ORIGIN_FORM else None


def _form_elsewhere(request: RequestRecord, requests: Iterable[RequestRecord]) -> bool:
    """Whether the aid form's own request of the same subject and program stands on another session."""
    return any(
        r.key[:3] == request.key[:3]
        and r.session_cm_id not in (0, request.session_cm_id)
        and r.status != STATUS_WITHDRAWN
        and request_origin(r.program_option_key) == ORIGIN_FORM
        for r in requests
    )


def _origin(request: RequestRecord, addition: AdditionRecord, requests: Iterable[RequestRecord]) -> RequestOriginOut:
    rule_made = addition.source == ADDITION_SOURCE_REGISTRATION_ASK
    return RequestOriginOut(
        origin=request_origin(request.program_option_key),
        added_by=addition.actor,
        added_at=addition.created,
        added_reason=addition.reason,
        reviewed=addition.reviewed if rule_made else None,
        reviewed_by=addition.reviewed_by,
        reviewed_at=addition.reviewed_at,
        asked=float(addition.ask) if rule_made else None,
        asked_on=asked_day(addition.reason) if rule_made else "",
        form_elsewhere=rule_made and _form_elsewhere(request, requests),
    )


def origin_view(
    request: RequestRecord, by_key: Mapping[RequestKey, AdditionRecord], requests: Iterable[RequestRecord] = ()
) -> RequestOriginOut | None:
    """What the request's origin mark and its one-line reason say on the Requests grid, as the household card says them
    (addition_view). `requests`: the season's, for whether the aid form names another session."""
    addition = _addition_of(request, by_key)
    return None if addition is None else _origin(request, addition, requests)


def addition_view(
    request: RequestRecord,
    by_key: Mapping[RequestKey, AdditionRecord],
    rounds: Mapping[int, RoundState],
    *,
    cancelled: bool = False,
    out_of_play: bool = False,
    ask_changes: Mapping[str, AskChange] | None = None,
    current_ask: float | None = None,
    requests: Iterable[RequestRecord] = (),
) -> RequestAdditionOut | None:
    """The request's addition, or None for a request the aid form made (or one whose addition is not read).
    `cancelled`: the request is cancelled in Kindred, so Remove… is refused until Reopen… (casework's retire).
    `out_of_play`: cancelled by anyone, CampMinder included; with `cancelled` it hides the changed-ask note.
    `ask_changes`: the season's (financial_aid_registration_ask.ask_changes), by addition id (OD-19 ruling 3).
    `current_ask`: the request's ask now, a correction included (ruling 7), shown beside the change; a request that
    already holds the changed amount has nothing left to decide, so it carries no changed ask.
    `requests`: as origin_view's."""
    addition = _addition_of(request, by_key)
    if addition is None:
        return None
    return RequestAdditionOut(
        **_origin(request, addition, requests).model_dump(),
        addition_id=addition.id,
        posted_rounds=posted_rounds(rounds),
        cancelled=cancelled,
        live=addition.live,
        retired_by=addition.retired_by,
        retired_at=addition.retired_at,
        retire_reason=addition.retire_reason,
        # Only on a request still in play: a cancelled, duplicate or withdrawn one has nothing for staff to decide.
        ask_changed=ask_changed_out((ask_changes or {}).get(addition.id), current_ask)
        if request.status in _IN_PLAY and not cancelled and not out_of_play
        else None,
    )


def ask_changed_out(change: AskChange | None, current_ask: float | None = None) -> AskChangedOut | None:
    if change is None or (current_ask is not None and round(current_ask, 2) == round(change.amount, 2)):
        return None
    return AskChangedOut(
        amount=change.amount,
        changed_on=change.changed_on,
        made_at=change.made_at,
        reviewed=change.reviewed,
        request_ask=current_ask,
    )
