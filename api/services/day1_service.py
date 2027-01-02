"""Day 1 registration counting service.

Counts the campers who applied in the first 24 hours of each registration tier (owner, 2026-12-22): from the
opening date to 9am the next morning, by when the family signed up. Everyone who applied counts, once each,
whatever happened next. ``applications.py`` says who that is and when they signed up.
"""

import asyncio
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Any

from api.schemas.day1 import (
    Day1Category,
    Day1CategoryCounts,
    Day1Response,
    Day1TierData,
    Day1YearData,
)
from api.services.applications import is_applicant, midnight, signed_up_at, synced_live
from api.services.camp_calendar import REGISTRATION_TIERS, day1_window
from api.services.metrics_repository import MetricsRepository
from api.services.reconstruction import parse_date_only
from api.services.season_pairing import left_out, scope_across_seasons, seasons_not_compared
from api.services.session_lineage_loader import load_session_lineages
from api.utils.session_metrics import (
    SUMMER_TEEN_TYPES,
    Picked,
    get_session_from_expand,
)
from bunking.logging_config import get_logger
from bunking.session_lineage import SessionLineages

logger = get_logger(__name__)

AT_CAMP_TYPES = {"main", "embedded", "ag"}
QUEST_TYPES = {"quest"}
TEEN_TYPES = set(SUMMER_TEEN_TYPES)

# (category, label, session types), in the order the page lists them.
CATEGORIES: list[tuple[str, str, set[str]]] = [
    ("at_camp", "At Camp", AT_CAMP_TYPES),
    ("quest", "Quest", QUEST_TYPES),
    ("teen", "Teens", TEEN_TYPES),
]


def _categories_of(session_types: Iterable[str]) -> set[str]:
    """The Day 1 categories these session types fall in; a non-summer type falls in none."""
    types = set(session_types)
    return {category for category, _label, category_types in CATEGORIES if types & category_types}


# The office approves most opening-day sign-ups the next day, and a bulk approval dates the application then.
_APPROVAL = timedelta(days=1)


@dataclass(frozen=True)
class _Tier:
    """One registration tier of a season, and how to tell who signed up in its first 24 hours."""

    key: str
    label: str
    opens: date
    window: tuple[datetime, datetime]
    # The sync was already running when the tier opened, so when it first saw an application sent in is when they
    # signed up.
    synced_live: bool

    def holds(self, attendee: Any, form_times: Sequence[str], sent_in: str | None) -> bool:
        """Whether this camper signed up in the 24 hours. The hours before 9am on the opening date count too."""
        start, end = midnight(self.opens), self.window[1]
        signed_up = signed_up_at(attendee, live=self.synced_live, form_times=form_times, sent_in=sent_in)
        if self.synced_live:
            return signed_up is not None and start <= signed_up < end

        applied_on = parse_date_only(getattr(attendee, "effective_date", "") or "")
        if not applied_on:
            return False
        applied = date.fromisoformat(applied_on)
        if not self.opens <= applied <= self.opens + _APPROVAL:
            return False
        return start <= signed_up < end if signed_up else applied == self.opens


class Day1Service:
    def __init__(self, repository: MetricsRepository) -> None:
        self.repository = repository

    async def get_day1(
        self,
        year: int,
        session_types: list[str] | None = None,
        picked: Picked = Picked(),
    ) -> Day1Response:
        """Get Day 1 registration counts for current year + 2 prior years.

        Args:
            year: The camp year to compute counts for.
            session_types: Optional list of session types to include
                (e.g. ``["main", "quest"]``). ``None`` preserves the existing
                summer behaviour (At Camp + Quest); teens (scit/tli) are counted
                whenever the request is scoped (``session_types``, a single
                session, or a duration).
            picked: The session length picked, or the single session (with its AG cabins),
                from ``year``'s list. Prior years count what every page compares it with
                (``scope_across_seasons``): its match by session lineage, plus that year's
                embedded sessions added to it, named in ``added_in``; no match counts 0.

        Each tier lists only the categories in scope: a program outside it has no entry, because a 0
        there reads as "no sign-ups". One in scope with no sign-ups is listed at 0. The page draws one
        set of rows for every year, so the years share one list.
        """
        # The picker lists `year`'s sessions, so that is the season the pick was made in.
        picked = picked.made_in(year)
        lineages = await load_session_lineages(self.repository)
        years = (year, year - 1, year - 2)
        seasons = dict(zip(years, await asyncio.gather(*map(self.repository.fetch_sessions, years)), strict=True))

        current, *priors = await asyncio.gather(
            *(self._count_year(y, session_types, picked, lineages, seasons, None if y == year else year) for y in years)
        )
        for prior in priors:
            if not prior.tiers:
                continue
            prior.not_compared = seasons_not_compared(
                seasons, year, prior.year, session_types or [*AT_CAMP_TYPES, *QUEST_TYPES], picked, lineages
            )
            if prior.not_compared.this_year:  # this year's line keeps them; the change against that season does not
                beside = await self._count_year(year, session_types, picked, lineages, seasons, prior.year)
                prior.this_year = beside.tiers
        listed_in = [tier for season in (current, *priors) for tier in season.tiers]
        all_tiers = [*listed_in, *(tier for prior in priors for tier in prior.this_year or [])]
        listed = {c.category for tier in listed_in for c in tier.categories}
        for tier in all_tiers:
            count_of = {c.category: c.count for c in tier.categories}
            tier.categories = [
                Day1Category(category=category, label=label, count=count_of.get(category, 0))
                for category, label, _types in CATEGORIES
                if category in listed
            ]
        return Day1Response(year=year, tiers=current.tiers, prior_years=priors)

    async def _count_year(
        self,
        year: int,
        session_types: list[str] | None = None,
        picked: Picked = Picked(),
        lineages: SessionLineages | None = None,
        seasons: Mapping[int, Mapping[int, Any]] | None = None,
        beside: int | None = None,
    ) -> Day1YearData:
        """Count Day 1 registrations for a single year, listing the categories that year has in scope.

        Single-pass: iterates attendees once, bucketing each into the tiers whose first 24 hours hold it.
        ``seasons`` holds every session of each season, and ``lineages`` finds a ``picked`` one in this one. A session
        cancelled in the season ``beside`` this one is not counted (``left_out``).
        """
        reg_dates = await self.repository.fetch_registration_dates(year)
        if not reg_dates:
            return Day1YearData(year=year, tiers=[])

        seasons = seasons or {year: await self.repository.fetch_sessions(year)}
        sessions = seasons[year]
        attendees = await self.repository.fetch_attendees_with_dates(year)

        season = attendees  # before any narrowing: see `synced_live`

        # Build session type lookup
        session_type_map: dict[int, str] = {}
        for cm_id, session in sessions.items():
            session_type_map[cm_id] = session.session_type

        # Scope through the shared session resolver whenever the caller narrows
        # anything (types, one session, a duration): summer types only, teen types
        # gated to the summer window, a pick matched in THIS year with its AG cabins
        # and the sessions added to it. The param-less path keeps the historical At Camp + Quest scope.
        # Teens count whenever the resolver scopes the request, because its scope
        # includes them: only the param-less path keeps teens out.
        sessions_or_lengths = bool(picked.sessions or picked.lengths)
        scoped = session_types is not None or sessions_or_lengths
        count_teens = scoped
        # What the request asks for is in scope even in a year that ran none of it. Picked sessions or a length
        # ask for less than their types say, so there the sessions they resolve to decide, and a kind picked whole.
        in_scope = _categories_of(session_types) if session_types is not None else {"at_camp", "quest"}
        compared = None
        if scoped:
            scope, compared = scope_across_seasons(seasons, year, session_types, picked, lineages, beside=beside)
            if sessions_or_lengths:
                in_scope = _categories_of([*(session_type_map[cm_id] for cm_id in scope), *picked.kinds])
            attendees = [
                att
                for att in attendees
                if (sess := get_session_from_expand(att)) is not None and int(sess.cm_id) in scope
            ]

        elif beside is not None and lineages is not None:
            gone = left_out(sessions, year, beside, lineages)
            attendees = [a for a in attendees if (s := get_session_from_expand(a)) is None or int(s.cm_id) not in gone]

        tiers: list[_Tier] = []
        for tier_key, date_key, tier_label in REGISTRATION_TIERS:
            date_str = reg_dates.get(date_key)
            if not date_str:
                continue
            opens = date.fromisoformat(parse_date_only(date_str))
            window = day1_window(opens)
            tiers.append(_Tier(tier_key, tier_label, opens, window, synced_live(season, opens)))

        if not tiers:
            return Day1YearData(year=year, tiers=[])

        form_times: dict[int, list[str]] = {}
        if not all(tier.synced_live for tier in tiers):
            form_times = await self.repository.fetch_application_times(year)
        sent_in: dict[tuple[int, int], str] = {}
        cleared: set[tuple[int, int]] = set()
        if any(tier.synced_live for tier in tiers):
            sent_in, cleared = await asyncio.gather(
                self.repository.fetch_sent_in_times(year), self.repository.fetch_cleared_forms(year)
            )

        # Per tier and category, the campers who applied: a camper with two applications is one of them
        campers: dict[str, dict[str, set[int]]] = {
            tier.key: {category: set() for category, _label, _types in CATEGORIES} for tier in tiers
        }
        approximate_flags: dict[str, bool] = {tier.key: False for tier in tiers}
        counted: list[Any] = []

        # Single pass over attendees
        for att in attendees:
            session = get_session_from_expand(att)
            session_cm_id = int(session.cm_id) if session else 0
            place = (att.person_id, session_cm_id)
            if not is_applicant(att, form_cleared=place in cleared):
                continue

            stype = session_type_map.get(session_cm_id, "")
            forms = form_times.get(att.person_id, [])
            sent = sent_in.get(place)

            holding = [tier for tier in tiers if tier.holds(att, forms, sent)]
            if holding:
                counted.append(att)
            for tier in holding:
                if not tier.synced_live and not forms:
                    approximate_flags[tier.key] = True

                if stype in AT_CAMP_TYPES:
                    campers[tier.key]["at_camp"].add(att.person_id)
                elif stype in QUEST_TYPES:
                    campers[tier.key]["quest"].add(att.person_id)
                elif count_teens and stype in TEEN_TYPES:
                    campers[tier.key]["teen"].add(att.person_id)

        # Build response
        result: list[Day1TierData] = []
        for tier in tiers:
            applied = campers[tier.key]
            categories = [
                Day1Category(category=category, label=label, count=len(applied[category]))
                for category, label, _types in CATEGORIES
                if category in in_scope
            ]
            result.append(
                Day1TierData(
                    tier=tier.key,
                    tier_label=tier.label,
                    date=tier.opens.isoformat(),
                    window_start=tier.window[0].isoformat(),
                    window_end=tier.window[1].isoformat(),
                    categories=categories,
                    total=Day1CategoryCounts(count=len(set().union(*applied.values()))),
                    approximate=approximate_flags[tier.key],
                )
            )

        added_in = compared.named(sessions, counted) if compared else []
        return Day1YearData(year=year, tiers=result, added_in=added_in)
