"""What a request's addition says about it (PR 3): who added it, why, whether a rule-made one is reviewed, and which
of its rounds are posted. One builder for Form intake's Became and the household page's request card, so the two agree.
Pure: callers pass the season's additions and folded rounds."""

from __future__ import annotations

from collections.abc import Iterable, Mapping

from api.schemas.financial_aid_form_intake import AskChangedOut, RequestAdditionOut
from api.services.financial_aid_intake_types import (
    ADDITION_SOURCE_REGISTRATION_ASK,
    ORIGIN_FORM,
    STATUS_ACTIVE,
    STATUS_DUPLICATE_PENDING,
    STATUS_UNMATCHED,
    AdditionRecord,
    RequestKey,
    RequestRecord,
    request_origin,
)
from api.services.financial_aid_registration_ask import AskChange
from bunking.financial_aid.decisions.rounds import RoundState

_IN_PLAY = frozenset({STATUS_ACTIVE, STATUS_UNMATCHED, STATUS_DUPLICATE_PENDING})


def additions_by_request_key(additions: Iterable[AdditionRecord]) -> dict[RequestKey, AdditionRecord]:
    """Each request key's addition: the live one when there is one, else the latest retired one (a retired addition's
    request keeps its key, and a re-add revives it)."""
    ordered = sorted(additions, key=lambda a: (a.live, a.created, a.id))
    return {a.request_key: a for a in ordered}


def posted_rounds(rounds: Mapping[int, RoundState]) -> list[int]:
    return sorted(n for n, state in rounds.items() if state.posted)


def addition_view(
    request: RequestRecord,
    by_key: Mapping[RequestKey, AdditionRecord],
    rounds: Mapping[int, RoundState],
    *,
    cancelled: bool = False,
    out_of_play: bool = False,
    ask_changes: Mapping[str, AskChange] | None = None,
    current_ask: float | None = None,
) -> RequestAdditionOut | None:
    """The request's addition, or None for a request the aid form made (or one whose addition is not read).
    `cancelled`: the request is cancelled in Kindred, so Remove… is refused until Reopen… (casework's retire).
    `out_of_play`: cancelled by anyone, CampMinder included; with `cancelled` it hides the changed-ask note.
    `ask_changes`: the season's (financial_aid_registration_ask.ask_changes), by addition id (OD-19 ruling 3).
    `current_ask`: the request's ask now, a correction included (ruling 7), shown beside the change; a request that
    already holds the changed amount has nothing left to decide, so it carries no changed ask."""
    origin = request_origin(request.program_option_key)
    addition = by_key.get(request.key) if origin != ORIGIN_FORM else None
    if addition is None:
        return None
    rule_made = addition.source == ADDITION_SOURCE_REGISTRATION_ASK
    return RequestAdditionOut(
        addition_id=addition.id,
        origin=origin,
        added_by=addition.actor,
        added_at=addition.created,
        added_reason=addition.reason,
        reviewed=addition.reviewed if rule_made else None,
        reviewed_by=addition.reviewed_by,
        reviewed_at=addition.reviewed_at,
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
