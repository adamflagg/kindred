"""Whom a camper can't be put with on a Bunk With, because one of the two is in an all-gender cabin.

An all-gender cabin's campers are enrolled in a CampMinder session of their own under the main one, and the nightly
sync declines a Bunk With whose two campers share no session. The verdict here is the sync's own function
(`compute_target_reconcile_actions`) on requests nobody saved yet, so the two can't drift.

It does not read the requests already stored. Where the two campers share another session, the sync moves the request
there unless the same one is already filed in it, and then declines this copy. That one case gets no warning.
"""

import asyncio
from typing import Any

from api.services.lodging_cache_warm import synced_season_years
from api.utils.retired import LIVE_FILTER
from bunking.sync.bunk_request_processor.orchestrator.target_enrollment_reconcile import (
    attendee_session_field,
    compute_target_reconcile_actions,
    read_enrollments,
)
from bunking.sync.bunk_request_processor.shared.constants import ENROLLED_STATUS_ID


async def bunk_with_declines(pb: Any, requester_cm_id: int, session_cm_id: int, year: int) -> dict[int, str]:
    """Each camper of the session, all-gender cabins included, and what staff read before they ask for them.

    `session_cm_id` is the session the request is filed in. Empty when the requester isn't enrolled there: another job
    declines whatever they ask for in it.
    """
    if year not in await synced_season_years(pb):
        return {}  # the nightly sync leaves older seasons alone

    own = await _enrolled(pb, year, f"person_id = {requester_cm_id}")
    filed = next((a for a in own if attendee_session_field(a, "cm_id") == session_cm_id), None)
    if filed is None:
        return {}
    main_cm_id = session_cm_id
    if attendee_session_field(filed, "session_type") == "ag":
        main_cm_id = attendee_session_field(filed, "parent_id") or session_cm_id

    # The session's campers, and everybody in another one of the requester's: a request moves to one the two share.
    shared = {main_cm_id} | {int(attendee_session_field(a, "cm_id")) for a in own}
    places = [f"session.cm_id = {cm_id}" for cm_id in sorted(shared)]
    places.append(f'(session.parent_id = {main_cm_id} && session.session_type = "ag")')
    attendees = await _enrolled(pb, year, f"({' || '.join(places)})")

    names: dict[int, tuple[str, str]] = {}
    all_gender: dict[int, bool] = {}
    for a in attendees:
        is_ag = attendee_session_field(a, "session_type") == "ag"
        if attendee_session_field(a, "parent_id" if is_ag else "cm_id") != main_cm_id:
            continue
        # In both kinds of cabin is not in an all-gender cabin only.
        all_gender[a.person_id] = all_gender.get(a.person_id, True) and is_ag
        names[a.person_id] = _name(a)

    enrolled = read_enrollments(attendees)
    actions = compute_target_reconcile_actions(
        [
            {
                "id": str(person_id),
                "requester_id": requester_cm_id,
                "requestee_id": person_id,
                "session_id": session_cm_id,
                "request_type": "bunk_with",
                "status": "resolved",
            }
            for person_id in names
            if person_id != requester_cm_id
        ],
        enrolled.sessions_by_cm_id,
        enrolled.bunking_session_ids,
        enrolled.sessions_over,
    )
    declined = [int(a.bunk_request_id) for a in actions if a.action == "decline"]
    return {
        person_id: _words(
            (names[requester_cm_id], all_gender[requester_cm_id]),
            (names[person_id], all_gender[person_id]),
        )
        for person_id in declined
        if all_gender[requester_cm_id] or all_gender[person_id]
    }


def _words(requester: tuple[tuple[str, str], bool], requestee: tuple[tuple[str, str], bool]) -> str:
    (asking, asking_ag), (asked, asked_ag) = requester, requestee
    same = asking[0] == asked[0]
    a, b = (" ".join(name) if same else name[0] for name in (asking, asked))
    if asking_ag and asked_ag:
        return f"The nightly sync will decline this: {a} and {b} are in different all-gender cabins."
    inside, outside = (a, b) if asking_ag else (b, a)
    return f"The nightly sync will decline this: {inside} is in an all-gender cabin and {outside} is not."


async def _enrolled(pb: Any, year: int, who: str) -> list[Any]:
    rows: list[Any] = await asyncio.to_thread(
        pb.collection("attendees").get_full_list,
        query_params={
            "filter": f"year = {year} && {LIVE_FILTER} && status_id = {ENROLLED_STATUS_ID} && {who}",
            "expand": "session,person",
        },
    )
    return rows


def _name(attendee: Any) -> tuple[str, str]:
    expand = attendee.expand or {}
    person = expand.get("person")
    first, last = (
        (person.get(field) if isinstance(person, dict) else getattr(person, field, None)) or ""
        for field in ("first_name", "last_name")
    )
    return first, last
