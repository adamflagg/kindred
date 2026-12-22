"""Day 1 registration counting service.

Counts the enrollments signed up for in the first 24 hours of each registration tier (owner, 2026-12-22): from
the opening date to 9am the next morning, by when the family signed up. CampMinder's ``effective_date`` alone
cannot say. It is a date with no time, and in 2023 and 2025 the office's bulk approvals overwrote it with the
following day. See ``_Tier.holds``.
"""

import asyncio
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from typing import Any

from api.schemas.day1 import (
    Day1Category,
    Day1CategoryCounts,
    Day1Response,
    Day1TierData,
    Day1YearData,
)
from api.services.camp_calendar import CAMP_TZ, REGISTRATION_TIERS, day1_window, get_camp_today
from api.services.metrics_repository import MetricsRepository
from api.services.reconstruction import ENROLLMENT_STATUSES, parse_date_only
from api.services.session_lineage_loader import load_session_pick
from api.utils.session_metrics import (
    SUMMER_TEEN_TYPES,
    SessionPick,
    get_session_from_expand,
    resolve_scope_ids,
)
from bunking.logging_config import get_logger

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
# A form answer belongs to an application dated up to this many days later. One saved further away (a month ahead,
# or corrected in the spring) says nothing about the day the family signed up.
_FORM_LOOKBACK = timedelta(days=4)
# The sync runs every hour, so what it first sees at 9:00 was signed up for before 9, and at midnight before midnight.
_SYNC_EVERY = timedelta(hours=1)


def _moment(value: object) -> datetime | None:
    """A stored timestamp as a Pacific time; None when it is blank or not one. A bare time is UTC."""
    if isinstance(value, str) and value:
        try:
            value = datetime.fromisoformat(value)
        except ValueError:
            return None
    if not isinstance(value, datetime):
        return None
    try:
        return (value if value.tzinfo else value.replace(tzinfo=UTC)).astimezone(CAMP_TZ)
    except OverflowError:  # .NET's empty date, 0001-01-01
        return None


def _midnight(day: date) -> datetime:
    return datetime.combine(day, time(), CAMP_TZ)


@dataclass(frozen=True)
class _Tier:
    """One registration tier of a season, and how to tell who signed up in its first 24 hours."""

    key: str
    label: str
    opens: date
    window: tuple[datetime, datetime]
    # The sync was already running when the tier opened, so when it first saw a camper is when they signed up.
    synced_live: bool

    def holds(self, attendee: Any, form_times: Sequence[str]) -> bool:
        """Whether this camper signed up in the 24 hours. The hours before 9am on the opening date count too."""
        start, end = _midnight(self.opens), self.window[1]
        if self.synced_live:
            first_seen = _moment(attendee.created)
            return first_seen is not None and start + _SYNC_EVERY <= first_seen < end + _SYNC_EVERY

        applied_on = parse_date_only(getattr(attendee, "effective_date", "") or "")
        if not applied_on:
            return False
        applied = date.fromisoformat(applied_on)
        if not self.opens <= applied <= self.opens + _APPROVAL:
            return False
        near = [
            moment
            for raw in form_times
            if (moment := _moment(raw)) is not None
            and _midnight(applied - _FORM_LOOKBACK) <= moment < _midnight(applied + timedelta(days=1))
        ]
        return start <= min(near) < end if near else applied == self.opens


class Day1Service:
    def __init__(self, repository: MetricsRepository) -> None:
        self.repository = repository

    async def get_day1(
        self,
        year: int,
        session_types: list[str] | None = None,
        session_cm_id: int | None = None,
        duration: str | None = None,
        today: date | None = None,
    ) -> Day1Response:
        """Get Day 1 registration counts for current year + 2 prior years.

        Args:
            year: The camp year to compute counts for.
            session_types: Optional list of session types to include
                (e.g. ``["main", "quest"]``). ``None`` preserves the existing
                summer behaviour (At Camp + Quest); teens (scit/tli) are counted
                whenever the request is scoped (``session_types``, a single
                session, or a duration).
            session_cm_id: Optional single session (with its AG cabins), picked from
                ``year``'s list. Prior years find it by its session lineage, so a
                renamed session lines up through its lineage row; no match counts 0.
            duration: Optional duration category ("1-week", ...).
            today: Override for the current camp date (for testing). Defaults to get_camp_today().

        Each tier lists only the categories in scope: a program outside it has no entry, because a 0
        there reads as "no sign-ups". One in scope with no sign-ups is listed at 0. The page draws one
        set of rows for every year, so the years share one list.
        """
        # The picker lists `year`'s sessions, so the pick is (year, session_cm_id).
        pick = await load_session_pick(self.repository, year, session_cm_id)

        current, prior_1, prior_2 = await asyncio.gather(
            self._count_year(year, session_types, pick, duration),
            self._count_year(year - 1, session_types, pick, duration),
            self._count_year(year - 2, session_types, pick, duration),
        )
        all_tiers = [*current, *prior_1, *prior_2]
        listed = {c.category for tier in all_tiers for c in tier.categories}
        for tier in all_tiers:
            count_of = {c.category: c.count for c in tier.categories}
            tier.categories = [
                Day1Category(category=category, label=label, count=count_of.get(category, 0))
                for category, label, _types in CATEGORIES
                if category in listed
            ]
        # Ruling 4 (owner, 2026-10-14): while a phase's Day 1 is still coming in, the page reads "updates
        # tomorrow" in place of the comparison. That is the opening date and the day after it, when the
        # office approves most of the sign-ups: they count once approved. Prior years are complete.
        camp_today = today or get_camp_today()
        for tier in current:
            tier.pending = timedelta(0) <= camp_today - date.fromisoformat(tier.date) <= _APPROVAL
        prior_years = [
            Day1YearData(year=year - 1, tiers=prior_1),
            Day1YearData(year=year - 2, tiers=prior_2),
        ]
        return Day1Response(year=year, tiers=current, prior_years=prior_years)

    async def _count_year(
        self,
        year: int,
        session_types: list[str] | None = None,
        pick: SessionPick | None = None,
        duration: str | None = None,
    ) -> list[Day1TierData]:
        """Count Day 1 registrations for a single year, listing the categories that year has in scope.

        Single-pass: iterates attendees once, bucketing each into the tiers whose first 24 hours hold it.
        """
        reg_dates = await self.repository.fetch_registration_dates(year)
        if not reg_dates:
            return []

        sessions = await self.repository.fetch_sessions(year)
        attendees = await self.repository.fetch_attendees_with_dates(year)

        # Before any narrowing: when syncing began is a fact about the season, not about the sessions picked.
        first_sync = min((seen for att in attendees if (seen := _moment(getattr(att, "created", None)))), default=None)

        # Build session type lookup
        session_type_map: dict[int, str] = {}
        for cm_id, session in sessions.items():
            session_type_map[cm_id] = session.session_type

        # Scope through the shared session resolver whenever the caller narrows
        # anything (types, one session, a duration): summer types only, teen types
        # gated to the summer window, a pick matched in THIS year and its AG cabins
        # folded in. The param-less path keeps the historical At Camp + Quest scope.
        # Teens count whenever the resolver scopes the request, because its scope
        # includes them: only the param-less path keeps teens out.
        scoped = session_types is not None or pick is not None or bool(duration)
        count_teens = scoped
        # What the request asks for is in scope even in a year that ran none of it. One session or a
        # length asks for less than its types say, so there the sessions it resolves to decide.
        in_scope = _categories_of(session_types) if session_types is not None else {"at_camp", "quest"}
        if scoped:
            scope = resolve_scope_ids(sessions, session_types, pick, duration, year=year)
            if pick is not None or duration:
                in_scope = _categories_of(session_type_map[cm_id] for cm_id in scope)
            attendees = [
                att
                for att in attendees
                if (sess := get_session_from_expand(att)) is not None and int(sess.cm_id) in scope
            ]

        tiers: list[_Tier] = []
        for tier_key, date_key, tier_label in REGISTRATION_TIERS:
            date_str = reg_dates.get(date_key)
            if not date_str:
                continue
            opens = date.fromisoformat(parse_date_only(date_str))
            window = day1_window(opens)
            # A first import during the 24 hours sees everyone already enrolled at once, so it can't be the clock.
            synced_live = first_sync is not None and first_sync < _midnight(opens)
            tiers.append(_Tier(tier_key, tier_label, opens, window, synced_live))

        if not tiers:
            return []

        form_times: dict[int, list[str]] = {}
        if not all(tier.synced_live for tier in tiers):
            form_times = await self.repository.fetch_application_times(year)

        # Per-tier counters: tier_key -> {at_camp, quest, teen}
        counts: dict[str, dict[str, int]] = {tier.key: {"at_camp": 0, "quest": 0, "teen": 0} for tier in tiers}
        approximate_flags: dict[str, bool] = {tier.key: False for tier in tiers}

        # Single pass over attendees
        for att in attendees:
            if att.status_id not in ENROLLMENT_STATUSES:
                continue

            session = get_session_from_expand(att)
            stype = session_type_map.get(int(session.cm_id) if session else 0, "")
            forms = form_times.get(att.person_id, [])

            for tier in tiers:
                if not tier.holds(att, forms):
                    continue
                if not tier.synced_live and not forms:
                    approximate_flags[tier.key] = True

                if stype in AT_CAMP_TYPES:
                    counts[tier.key]["at_camp"] += 1
                elif stype in QUEST_TYPES:
                    counts[tier.key]["quest"] += 1
                elif count_teens and stype in TEEN_TYPES:
                    counts[tier.key]["teen"] += 1

        # Build response
        result: list[Day1TierData] = []
        for tier in tiers:
            tier_counts = counts[tier.key]
            categories = [
                Day1Category(category=category, label=label, count=tier_counts[category])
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
                    total=Day1CategoryCounts(count=sum(tier_counts.values())),
                    approximate=approximate_flags[tier.key],
                )
            )

        return result
