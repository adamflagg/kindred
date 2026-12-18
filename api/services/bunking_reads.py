"""PocketBase reads for the summer bunking routes, narrowed to the campers asked about (kindred#3198).

Check Bunking (`api/routers/validation.py`) and the scenario score
(`api/routers/scenarios.py`) used to page a whole year -- every prior-year bunk
assignment, every person -- to answer for one session. These read only the
campers the route needs, and keep the answer identical: see each docstring for
why the narrowed read returns what the year-wide one did.
"""

from __future__ import annotations

import asyncio
from collections.abc import Iterable
from itertools import batched
from typing import Any

from api.constants.collections import BUNK_ASSIGNMENTS, PERSONS
from api.utils.pb_filters import pb_escape
from api.utils.session_metrics import get_person_from_expand, get_session_from_expand
from bunking.bunking_validator import HistoricalBunkingRecord
from bunking.session_lineage import SessionLineages

# Ids per read in `fetch_prior_year_bunking`. 100 `person = "<15-char id>"`
# terms come to about 3,000 characters, under PocketBase's 3,500-character
# filter limit; `cm_id = N` terms are shorter.
_PRIOR_YEAR_ID_CHUNK = 100
_PRIOR_YEAR_BATCH = 1000


async def fetch_prior_year_bunking(
    pb_client: Any, person_cm_ids: Iterable[int], prior_year: int
) -> list[HistoricalBunkingRecord]:
    """Last year's bunk assignments of these campers, for the level-regression check.

    kindred#3198: this used to page the WHOLE prior year (23 pages of 100 on
    the bench) on every Check Bunking click; the check only looks at the
    session's own campers.

    Persons are year-scoped records, so a prior-year assignment points at the
    camper's prior-year person row: those ids are resolved first (by CampMinder
    id and year), and the assignments are read by id, with no relation filter.

    Sorted `person,session,bunk`, the order the year-wide read returned (it
    walked the (year, person, session, bunk) unique index). That order matters:
    `_validate_level_progression` keeps a camper's LAST row in the same
    session, so a camper with two such rows must be compared against the same
    one as before (Check Bunking re-orders a lineage's parts to the resolver's
    order on top of it).
    """
    cm_ids = sorted({int(cm_id) for cm_id in person_cm_ids if cm_id})
    if not cm_ids:
        return []

    async def read(collection: str, terms: list[str], params: dict[str, Any]) -> list[Any]:
        rows: list[Any] = await asyncio.to_thread(
            pb_client.collection(collection).get_full_list,
            batch=_PRIOR_YEAR_BATCH,
            query_params={"filter": f"({' || '.join(terms)}) && year = {prior_year}", **params},
        )
        return rows

    person_reads = await asyncio.gather(
        *[
            read(PERSONS, [f"cm_id = {cm_id}" for cm_id in chunk], {"fields": "id"})
            for chunk in batched(cm_ids, _PRIOR_YEAR_ID_CHUNK, strict=False)
        ]
    )
    person_ids = sorted({str(person.id) for rows in person_reads for person in rows})
    if not person_ids:
        return []

    assignment_reads = await asyncio.gather(
        *[
            read(
                BUNK_ASSIGNMENTS,
                [f'person = "{pb_escape(person_id)}"' for person_id in chunk],
                {"expand": "bunk,person,session", "sort": "person,session,bunk"},
            )
            for chunk in batched(person_ids, _PRIOR_YEAR_ID_CHUNK, strict=False)
        ]
    )

    historical_bunking: list[HistoricalBunkingRecord] = []
    for hist in (row for rows in assignment_reads for row in rows):
        expand = getattr(hist, "expand", {}) or {}
        person_data = get_person_from_expand(hist)
        bunk_data = expand.get("bunk") if isinstance(expand, dict) else getattr(expand, "bunk", None)
        session_data = get_session_from_expand(hist)

        person_cm_id = person_data.cm_id if person_data and hasattr(person_data, "cm_id") else None
        bunk_name = bunk_data.name if bunk_data and hasattr(bunk_data, "name") else None
        session_cm_id = session_data.cm_id if session_data and hasattr(session_data, "cm_id") else None

        if person_cm_id and bunk_name:
            historical_bunking.append(
                HistoricalBunkingRecord(
                    person_cm_id=person_cm_id,
                    bunk_name=bunk_name,
                    year=prior_year,
                    session_cm_id=session_cm_id,
                )
            )
    return historical_bunking


# Up to 100 `cm_id = N` terms per read: about 2,000 characters, under
# PocketBase's 3,500-character filter limit.
_SCORE_PERSON_CHUNK = 100
_SCORE_PERSON_BATCH = 1000


async def fetch_score_persons(pb_client: Any, year: int, person_cm_ids: Iterable[int]) -> list[Any]:
    """The `year` person rows of the campers the score is evaluated for.

    kindred#3198: the score used to page every person of the year (27 pages
    of 100 on the bench). `evaluate_objective` only reads people who have an
    assignment (`_calculate_age_grade_flow` keeps `p.cm_id in assignments`),
    so their rows are all it needs; `test_people_without_an_assignment_do_not_move_the_score`
    pins that. Their order does not matter: the flow sorts them by grade and age.
    """
    cm_ids = sorted({int(cm_id) for cm_id in person_cm_ids if cm_id})
    reads = await asyncio.gather(
        *[
            asyncio.to_thread(
                pb_client.collection(PERSONS).get_full_list,
                batch=_SCORE_PERSON_BATCH,
                query_params={"filter": f"({' || '.join(f'cm_id = {cm_id}' for cm_id in chunk)}) && year = {year}"},
            )
            for chunk in batched(cm_ids, _SCORE_PERSON_CHUNK, strict=False)
        ]
    )
    return [row for rows in reads for row in rows]


def lineage_prior_sessions(
    lineages: SessionLineages, year: int, session_cm_ids: Iterable[int]
) -> dict[int, frozenset[tuple[int, int]]]:
    """For each of `year`'s sessions that is a lineage: the `(cm_id, year)` of the same session last season.

    Check Bunking's level-regression check compares a camper's bunk with last year's only within "the same session".
    That is the session lineage's answer (`SessionLineages.prior`), the one the solver's prior-year read uses, not the
    bare id: a renamed session has a new id, and CampMinder reuses an id for another program. Each prior keeps its own
    year (a retreat filed a season late), and several priors are parts of one program, each of them the same session.
    A placeholder or duplicate maps to nothing. A session that is not a lineage (a fold type such as `ag`, an
    out-of-scope type, one the resolver does not know) is left out, so the check compares it by bare id as before.
    """
    return {
        cm_id: frozenset((int(s.cm_id), int(s.year)) for s in lineages.prior(year, cm_id))
        for cm_id in sorted({int(c) for c in session_cm_ids})
        if lineages.lineage_of(year, cm_id) is not None
    }
