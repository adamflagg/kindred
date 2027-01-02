"""Historical service - business logic for historical trends metrics.

This service computes multi-year enrollment trends using attendees+persons
(not camper_history) with person_id deduplication to avoid double-counting
campers enrolled in multiple sessions.
"""

from __future__ import annotations

import asyncio
from typing import TYPE_CHECKING, Any

from api.schemas.metrics import (
    BesideLastSeason,
    GenderBreakdown,
    HistoricalTrendsResponse,
    NewVsReturning,
    YearMetrics,
)
from api.services.session_lineage_loader import load_session_lineages
from api.utils.session_metrics import (
    Picked,
    filter_attendees_by_session,
    lineage_row_map,
    newest_year_with_sessions,
)
from bunking.gender_identity import NOT_GIVEN, identity_sort_key
from bunking.logging_config import get_logger

from .breakdown_calculator import calculate_percentage, compute_registration_breakdown
from .camp_calendar import default_season_year
from .extractors import count_binary_fallbacks, extract_gender_identity, is_new_camper
from .reconstruction import who_left
from .season_pairing import cancelled_in_view, count_campers_once, scope_across_seasons, seasons_not_compared

if TYPE_CHECKING:
    from .metrics_repository import MetricsRepository

logger = get_logger(__name__)


class HistoricalService:
    """Business logic for historical trends - fully testable with mocked repository."""

    def __init__(self, repository: MetricsRepository) -> None:
        self.repo = repository

    async def calculate_historical_trends(
        self,
        years: list[int] | None = None,
        session_types: list[str] | None = None,
        picked: Picked = Picked(),
    ) -> HistoricalTrendsResponse:
        """Calculate historical trends across multiple years.

        Uses attendees+persons with person_id set deduplication (not camper_history).

        Args:
            years: List of years to analyze. Default: last 5 years from current year.
            session_types: Optional list of session types to filter.
            picked: The session or session length picked.
                The picker lists the newest season's sessions, so a session is read in
                the newest year holding the id, and found in every other year by its
                session lineage, plus the embedded sessions added to it (each year's
                ``added_in``); a year with no match reads 0.

        Returns:
            HistoricalTrendsResponse with trend data.
        """
        if years is None:
            current_year = default_season_year()
            years = list(range(current_year - 4, current_year + 1))

        # Every year's sessions, with no type filter: the summer window that gates
        # teen programs comes from that year's `main` sessions, so main must be
        # present even when only teens are requested (#3208 row 12).
        all_sessions = await asyncio.gather(*[self.repo.fetch_sessions(y) for y in years])

        # The pick is (the newest year holding its id, the id): the picker lists the viewed season, the last of
        # `years`. Every year finds "the same session" by its lineage, so a renamed session lines up (#3208 row 9).
        sessions_by_year = dict(zip(years, all_sessions, strict=True))
        lineages = await load_session_lineages(self.repo)
        if picked.sessions:
            picked = picked.made_in(newest_year_with_sessions(sessions_by_year, picked.sessions) or max(years))

        # Fetch enrolled attendees, persons and final-status cancellations for all years in parallel
        attendee_futures = [self.repo.fetch_attendees(y) for y in years]
        person_futures = [self.repo.fetch_persons(y) for y in years]
        cancelled_futures = [self._fetch_cancelled_attendees(y) for y in years]

        all_attendees = await asyncio.gather(*attendee_futures)
        all_persons = await asyncio.gather(*person_futures)
        all_cancelled = await asyncio.gather(*cancelled_futures)

        # Compute metrics for each year
        year_metrics_list: list[YearMetrics] = []

        for year, attendees, persons, cancelled in zip(years, all_attendees, all_persons, all_cancelled, strict=True):
            # One scope per year. A picked session's earlier years add the sessions that ran inside it, as Overview does.
            scope_ids, compared = scope_across_seasons(sessions_by_year, year, session_types, picked, lineages)
            filtered = filter_attendees_by_session(attendees, None, session_cm_ids=scope_ids)

            # Deduplicate by person_id
            person_ids = {pid for a in filtered if (pid := getattr(a, "person_id", None)) is not None}

            # Cancelled = each camper's FINAL status is cancelled, for every year, the
            # same count as Overview's Total Cancelled (decision 10, #3207). Status
            # history only reaches back to 2026, so a history-based count read 0 for
            # every earlier season; the Cancellations tab keeps the history for "status
            # before cancelling" and Re-enrolled. Same scope and distinct-person grain
            # as the enrolled denominator (#2434). A camper still enrolled on the same row only moved inside the session
            # and is not cancelled (`who_left`).
            #
            # `cancelled` is None when the fetch failed: that year is flagged
            # unmeasured rather than shown as a confident zero (#2443).
            row_of = lineage_row_map(
                {sid: s for sid, s in sessions_by_year[year].items() if sid in scope_ids}, lineages, year
            )
            filtered_cancelled = filter_attendees_by_session(
                who_left(cancelled or [], attendees, row_of), None, session_cm_ids=scope_ids
            )
            cancelled_person_ids = {
                pid for a in filtered_cancelled if (pid := getattr(a, "person_id", None)) is not None
            }

            year_metric = self._compute_year_metrics(
                year, person_ids, persons, len(cancelled_person_ids), has_cancellation_data=cancelled is not None
            )
            if compared is not None:
                year_metric.added_in = compared.named(sessions_by_year[year], filtered)
            view = (session_types, picked, lineages)
            year_metric.cancelled_in_view = cancelled_in_view(sessions_by_year, year, *view)
            if year - 1 in sessions_by_year:
                told = year_metric.not_compared = seasons_not_compared(sessions_by_year, year, year - 1, *view)
                if told.this_year or told.prior:
                    sides = ((year, year - 1), (year - 1, year))
                    year_metric.beside_last = BesideLastSeason.model_validate(
                        {
                            side: count_campers_once(
                                all_attendees[years.index(one)],
                                scope_across_seasons(sessions_by_year, one, *view, beside=other)[0],
                            )
                            for side, (one, other) in zip(("this_year", "last_year"), sides, strict=True)
                        }
                    )
            year_metrics_list.append(year_metric)

        return HistoricalTrendsResponse(years=year_metrics_list)

    async def _fetch_cancelled_attendees(self, year: int) -> list[Any] | None:
        """Attendee records whose final status is ``cancelled`` (Overview's source).

        Returns ``None`` (not ``[]``) on a repository failure, so the caller can
        tell "queried, zero rows" from "never queried" (#2443).
        """
        try:
            result: list[Any] = await self.repo.fetch_attendees(year, "cancelled")
            return result
        except Exception:
            # The repository does not log its own failures; without this the year
            # reads "—" in Trends with no trace of why.
            logger.warning("Cancelled attendee fetch failed; year=%s shows as unmeasured", year, exc_info=True)
            return None

    def _compute_year_metrics(
        self,
        year: int,
        person_ids: set[int],
        persons: dict[int, Any],
        total_cancelled: int = 0,
        has_cancellation_data: bool = True,
    ) -> YearMetrics:
        """Compute metrics for a single year from deduplicated person IDs.

        Args:
            year: The year.
            person_ids: Set of unique person IDs (already deduplicated).
            persons: Dict mapping person cm_id to person record.
            total_cancelled: Number of cancellations for this year.

        Returns:
            YearMetrics with all breakdowns.
        """
        total_enrolled = len(person_ids)

        # Gender breakdown from persons table
        gender_stats = compute_registration_breakdown(person_ids, persons, extract_gender_identity, missing=NOT_GIVEN)
        by_gender = [
            GenderBreakdown(gender=g, count=s.count, percentage=calculate_percentage(s.count, total_enrolled))
            for g, s in sorted(gender_stats.items(), key=lambda x: identity_sort_key(x[0]))
        ]

        # New vs returning from persons.years_at_camp
        new_count = sum(
            1 for pid in person_ids if persons.get(pid) and is_new_camper(getattr(persons[pid], "years_at_camp", None))
        )
        returning_count = total_enrolled - new_count

        new_vs_returning = NewVsReturning(
            new_count=new_count,
            returning_count=returning_count,
            new_percentage=calculate_percentage(new_count, total_enrolled),
            returning_percentage=calculate_percentage(returning_count, total_enrolled),
        )

        # Cancellation rate: cancelled / (enrolled + cancelled). A year with nobody enrolled has none
        # (camp did not run: 2020 would read 100%); the counts stay as ruled, only the rate is withheld.
        denominator = total_enrolled + total_cancelled
        cancellation_rate = round((total_cancelled / denominator) * 100, 2) if total_enrolled > 0 else None

        return YearMetrics(
            year=year,
            total_enrolled=total_enrolled,
            by_gender=by_gender,
            gender_fallback_count=count_binary_fallbacks(person_ids, persons),
            new_vs_returning=new_vs_returning,
            total_cancelled=total_cancelled,
            cancellation_rate=cancellation_rate,
            has_cancellation_data=has_cancellation_data,
        )
