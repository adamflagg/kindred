"""Registration › Overview: the sessions Today counts together with last year's (splits and merges).

Overview pairs each of this year's sessions with one of last year's, one to one, in the browser. For a session that
a split or a merge links to several, "each camper once" needs people, not a sum of session counts, so the server
gives those figures. It uses Today's own functions, shared in ``season_pairing`` (``match_prior_sessions``, ``pair_split_sessions``,
``count_campers_once``), so the two pages cannot disagree about a link, and reads last year the way Overview's own
comparison does: at the same registration day while the season is live, at its final after it.

Only last season is paired: Today's matching reads ``year - 1``. Any other comparison season, and a season with no
usable registration dates, gets no pairs and the page keeps its own one-to-one pairing. Embedded sessions are not
folded into a parent here, as Overview never does.
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import TYPE_CHECKING

from api.schemas.overview_pairs import OverviewPair, OverviewPairsResponse
from api.services.reconstruction import attendees_at_cutoff
from api.services.same_point import read_live_same_point, registration_anchor
from api.services.season_pairing import (
    campers_once_per_row,
    count_campers_once,
    match_prior_sessions,
    pair_split_sessions,
    with_ag,
)
from api.services.session_lineage_loader import load_session_lineages

if TYPE_CHECKING:
    from api.services.metrics_repository import MetricsRepository


async def overview_pairs(
    repo: MetricsRepository, year: int, compare_year: int, today: date | None = None
) -> OverviewPairsResponse:
    prior_year = year - 1
    none = OverviewPairsResponse(year=year, prior_year=prior_year, pairs=[])
    if compare_year != prior_year:
        return none
    live = await read_live_same_point(repo, year, today)
    if live.unavailable is not None:
        return none
    cutoff: date | None = None
    if live.point is not None:
        anchor = registration_anchor(await repo.fetch_registration_dates(prior_year))
        if anchor is None:
            return none
        cutoff = anchor + timedelta(days=live.point.prior_offset)

    lineages = await load_session_lineages(repo)
    current_sessions = await repo.fetch_sessions(year, None)
    prior_sessions = await repo.fetch_sessions(prior_year, None)
    matched, split_parts = pair_split_sessions(
        current_sessions,
        set(current_sessions),
        match_prior_sessions(current_sessions, prior_sessions, lineages, year),
        lineages,
        year,
    )
    merges = {sid: ids for sid, ids in matched.items() if len(ids) > 1}
    linked = merges.keys() | split_parts.keys()
    basis = "same_point" if cutoff is not None else "final"
    if not linked:
        return OverviewPairsResponse(year=year, prior_year=prior_year, pairs=[], prior_basis=basis)

    if cutoff is not None:
        # As Today reads it: a camper who moved between a split's or merge's sessions last year is one stretch on the
        # row, read before the cutoff, so a move across the day reads the same way on both pages
        prior_row_of = {sid: matched[row][0] for row in linked for sid in with_ag(prior_sessions, matched[row])}
        dated = campers_once_per_row(
            await repo.fetch_attendees_with_dates(prior_year, expand_person=True), prior_row_of
        )
        prior_enrolled, _left = attendees_at_cutoff(dated, cutoff)
    else:
        prior_enrolled = list(await repo.fetch_attendees_with_persons(prior_year, status_filter="enrolled"))
    enrolled = list(await repo.fetch_attendees_with_persons(year, status_filter="enrolled"))

    def name(sid: int) -> str:
        return str(getattr(current_sessions.get(sid), "name", "") or "")

    pairs: list[OverviewPair] = []
    for lead, parts in sorted(split_parts.items()):
        prior_ids = matched[lead]
        pairs.append(
            OverviewPair(
                session_cm_id=lead,
                prior=count_campers_once(prior_enrolled, with_ag(prior_sessions, prior_ids)),
                compared_enrolled=count_campers_once(enrolled, with_ag(current_sessions, parts)),
                split_with=[name(p) for p in parts if p != lead],
            )
        )
        pairs.extend(
            OverviewPair(session_cm_id=p, prior=None, lead_session_cm_id=lead, split_with=[name(lead)])
            for p in parts
            if p != lead
        )
    for sid, prior_ids in sorted(merges.items()):
        if sid in split_parts:
            continue
        pairs.append(
            OverviewPair(
                session_cm_id=sid,
                prior=count_campers_once(prior_enrolled, with_ag(prior_sessions, prior_ids)),
            )
        )
    return OverviewPairsResponse(year=year, prior_year=prior_year, pairs=pairs, prior_basis=basis)
