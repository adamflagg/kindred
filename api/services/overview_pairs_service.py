"""Registration › Overview: the sessions Today counts together with last year's (splits and merges).

Overview pairs each of this year's sessions with one of last year's, one to one, in the browser. For a session that
a split or a merge links to several, "each camper once" needs people, not a sum of session counts, so the server
gives those figures. So does a session that last year's embedded sessions are added to (ruling #15, owner 2026-12-22:
Overview folds as Today does). Everything comes from ``season_pairing.pair_season`` and ``read_season`` and the
figure and breakdown functions Today's rows use, so the two pages cannot disagree about a link, a fold or a
figure. Last year is read the way Overview's own comparison reads it: at the same registration day while the season
is live, at its final after it.

Any season Compare picks is paired this way (owner, 2026-12-22), each straight with this year: a season between them
plays no part. One with no usable registration dates gets no pairs, and the page keeps its own one-to-one pairing.
"Last year" below is the season compared with.
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import TYPE_CHECKING, Any

from api.schemas.overview_pairs import OverviewPair, OverviewPairsResponse
from api.services.day_enrolled import enrolled_on, fetch_by_day_enrolled
from api.services.same_point import read_live_same_point, registration_anchor
from api.services.season_pairing import (
    count_campers_once,
    count_prior_by_session,
    pair_season,
    prior_breakdown,
    prior_figure_for_session,
    read_season,
    with_ag,
)
from api.services.session_lineage_loader import load_session_lineages
from bunking.config.errors import DatabaseUnavailableError

if TYPE_CHECKING:
    from api.services.metrics_repository import MetricsRepository


async def overview_pairs(
    repo: MetricsRepository, year: int, compare_year: int, today: date | None = None
) -> OverviewPairsResponse:
    prior_year = compare_year
    none = OverviewPairsResponse(year=year, prior_year=prior_year, pairs=[])
    if prior_year == year:
        return none
    live = await read_live_same_point(repo, year, today)
    if live.unavailable == "season_dates_unreadable":
        # Not "no pairs", which the browser and the server would keep: the read failed, so it is asked again
        raise DatabaseUnavailableError(f"The {year} registration dates could not be read")
    if live.unavailable is not None:
        return none
    cutoff: date | None = None
    if live.point is not None:
        anchor = registration_anchor(await repo.fetch_registration_dates(prior_year))
        if anchor is None:
            return none
        cutoff = anchor + timedelta(days=live.point.day_offset)

    lineages = await load_session_lineages(repo)
    current_sessions = await repo.fetch_sessions(year, None)
    prior_sessions = await repo.fetch_sessions(prior_year, None)
    pairing = pair_season(current_sessions, set(current_sessions), prior_sessions, lineages, year, prior_year)
    matched = pairing.matched
    linked = pairing.counted_once | {row for row in matched if pairing.folded(row)}
    basis = "same_point" if cutoff is not None else "final"
    if not linked:
        return OverviewPairsResponse(year=year, prior_year=prior_year, pairs=[], prior_basis=basis)

    if cutoff is not None:
        records = await fetch_by_day_enrolled(repo, prior_year, expand_person=True)

        def on_the_day(rows: list[Any]) -> list[Any]:
            return enrolled_on(rows, cutoff)[0]
    else:
        records = list(await repo.fetch_attendees_with_persons(prior_year, status_filter="enrolled"))

        def on_the_day(rows: list[Any]) -> list[Any]:
            return rows

    # As Today reads it: last year's side of a split or a merge counts each camper once, a move across the day included
    campers = read_season(records, pairing, prior_sessions, on_the_day)
    prior_counts = count_prior_by_session(campers.enrolled)
    own_counts = count_prior_by_session(campers.by_itself)
    enrolled = list(await repo.fetch_attendees_with_persons(year, status_filter="enrolled"))

    def name(sid: int) -> str:
        return str(getattr(current_sessions.get(sid), "name", "") or "")

    def last_year(row: int) -> dict[str, Any]:
        folded = pairing.folded(row)
        figure = prior_figure_for_session(matched[row], prior_sessions, prior_counts, None, folded)
        return {
            "prior": figure,
            "prior_parts": prior_breakdown(matched[row], folded, prior_sessions, own_counts, None, figure),
            "folded_session_cm_ids": folded,
        }

    pairs: list[OverviewPair] = []
    for lead, parts in sorted(pairing.splits.items()):
        pairs.append(
            OverviewPair(
                session_cm_id=lead,
                compared_enrolled=count_campers_once(enrolled, with_ag(current_sessions, parts)),
                split_with=[name(p) for p in parts if p != lead],
                **last_year(lead),
            )
        )
        pairs.extend(
            OverviewPair(session_cm_id=p, prior=None, lead_session_cm_id=lead, split_with=[name(lead)])
            for p in parts
            if p != lead
        )
    pairs.extend(OverviewPair(session_cm_id=row, **last_year(row)) for row in sorted(linked - pairing.splits.keys()))
    return OverviewPairsResponse(year=year, prior_year=prior_year, pairs=pairs, prior_basis=basis)
