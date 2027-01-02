"""Analytics Today (#3207 PR 8): Session fill and Recent sign-ups.

Session fill lists this year's sessions in session order (ruling 1, B). Its total is Forecast's: every session
this year against every one last year (owner, 2026-12-23; ``build_total``), with Forecast's grey rows for what no
session's row counts. Each row's Max, cabin groups and waitlist
come from the Availability page's own read (``SessionAvailabilityService``), its goal from the budget
config with its all-gender cabins' added, as Forecast adds them (``session_goals.py``), and its
comparison from its own match last year (ruling #15), read at the same registration day all year
(decision 7; PM-8 A: Today never switches to finals, ``read_same_day_point``):

- the figure is ``prior_figure_for_session``, the one rule Today and Forecast share (``season_pairing.py``: the
  session's lineage match, plus last year's embedded sessions with no match that it contains). With one session
  picked, the headline's prior counts that session's and the folded sessions' campers once each (#51,
  ``count_campers_once``);
- a split (several sessions this year continue one of last year's) compares as one program, as Velocity,
  Cancellations and Waitlist count it (``lineage_row_map``): every part against that session, each camper once on
  both sides, on one part's row (``pair_split_sessions``). Each part keeps its own row, Max and waitlist;
- a merge (one session this year continues several of last year's) counts last year's campers once each across
  them too (``campers_once_per_row``), so a camper who held both halves is not a drop. Between rows Session fill
  still counts camper-sessions: a camper in two sessions no link joins counts in each, and in the total twice.

By program length (owner, 2026-12-22): the camp sessions again, each under its own length in its own season, so a
length compares with every session of that length last year. It shows with no session picked.

A length picked is a plain filter (owner, 2026-12-23): the rows of that length, and its row by program length, each as it
is with none picked. The headline and Pace compare the whole length (``compare_length``).

Recent sign-ups (decisions 37, 40): enrollments whose Enrolled on day (``enrollment_date`` as a camp-time
day) falls in the last 7 days, one line per camper per day, newest first, at most 6 lines. "Today" here is the calendar
day (``pacific_today``), as each line's day is; Session fill's comparison keeps the 9am camp day. A last footer line
counts the campers who joined a waitlist in the same window (OQ-122): the day they joined
the waitlist, from status history (``detected_at``), read the same camp-time way. Waitlist joins are counted, not listed.
"""

from __future__ import annotations

import asyncio
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import UTC, date, datetime, timedelta
from typing import TYPE_CHECKING, Any, Literal

from api.schemas.forecast import SessionForecast
from api.schemas.session_availability import SessionAvailability, SessionAvailabilityResponse
from api.schemas.today import (
    RecentSignupLine,
    RecentSignupsResponse,
    TodayLengthRow,
    TodayLengths,
    TodayPriorPart,
    TodaySessionPart,
    TodaySessionRow,
    TodaySessionsResponse,
    TodayTotal,
)
from api.services.camp_calendar import pacific_day
from api.services.day_enrolled import enrolled_on, fetch_by_day_enrolled
from api.services.extractors import is_new_camper
from api.services.forecast_comparison import (
    PriorSeason,
    apart_enrolled,
    compared_with_partners,
    nothing_compared,
    of_lengths,
    outside_rows,
    total_priors,
)
from api.services.reconstruction import parse_date_only
from api.services.same_point import read_same_day_point, registration_anchor
from api.services.season_pairing import (
    Split,
    ag_children,
    as_int,
    compare_length,
    count_campers_once,
    count_prior_by_session,
    fold_embedded_sessions,
    folded_into,
    is_row_session,
    matched_prior_ids,
    own_count,
    pair_season,
    picked_in_its_season,
    prior_breakdown,
    prior_figure_for_program,
    prior_figure_for_session,
    read_season,
    scope_across_seasons,
    season_ran_teens_of_length,
    seasons_not_compared,
    sessions_that_ran,
    split_lead_length,
    split_partners,
    types_by_name,
    with_ag,
)
from api.services.session_availability_service import SessionAvailabilityService
from api.services.session_goals import goal_with_cabins, never_ran
from api.services.session_lineage_loader import load_lineages_if_picked, load_session_lineages
from api.utils.retired import is_retired
from api.utils.session_metrics import (
    DEFAULT_SUMMER_SESSION_TYPES,
    DISPLAY_SESSION_TYPES,
    LENGTH_SESSION_TYPES,
    SESSION_LENGTH_ORDER,
    SUMMER_TEEN_TYPES,
    Picked,
    get_person_from_expand,
    get_session_from_expand,
    resolve_scope_ids,
    session_length,
    teen_config_key,
    teen_display_name,
)
from bunking.camp_time import pacific_today
from bunking.logging_config import get_logger
from bunking.session_order import session_rank

if TYPE_CHECKING:
    from api.services.metrics_repository import MetricsRepository

logger = get_logger(__name__)

RECENT_DAYS = 7
# Every status an attendee can hold after a waitlist (the enrolled ones are read separately): all the
# attendees.status values but "enrolled", so a camper who has since left early is still read.
NOT_ENROLLED_STATUSES = [
    "waitlisted",
    "cancelled",
    "withdrawn",
    "dismissed",
    "applied",
    "none",
    "left_early",
    "inquiry",
    "incomplete",
    "unknown",
]
RECENT_LINES = 6


# ---------------------------------------------------------------------------
# Session fill rows
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class _Orderable:
    """What ``bunking.session_order`` reads, for a session or a teen program row."""

    cm_id: int
    name: str
    session_type: str
    start_date: str
    end_date: str
    parent_cm_id: int


def _orderable(session: Any) -> _Orderable:
    return _Orderable(
        cm_id=int(getattr(session, "cm_id", 0) or 0),
        name=str(getattr(session, "name", "") or ""),
        session_type=str(getattr(session, "session_type", "") or ""),
        start_date=str(getattr(session, "start_date", "") or ""),
        end_date=str(getattr(session, "end_date", "") or ""),
        parent_cm_id=as_int(getattr(session, "parent_id", None)) or 0,
    )


def _set_goal(goals: Mapping[Any, Mapping[str, Any]], key: Any) -> int | None:
    value = (goals.get(key) or {}).get("participant_goal")
    return None if value is None or value == "" else int(value)


def build_session_fill_rows(
    *,
    availability: SessionAvailabilityResponse,
    current_sessions: Mapping[int, Any],
    goals: Mapping[Any, Mapping[str, Any]],
    prior_sessions: Mapping[int, Any],
    prior_counts: Mapping[tuple[int, str], int],
    matched: Mapping[int, Sequence[int]],
    splits: Mapping[int, Split] | None = None,
    own_counts: Mapping[tuple[int, str], int] | None = None,
) -> list[TodaySessionRow]:
    """This year's Session fill rows, in session order, each with its own match last year (``matched``, from
    ``match_prior_sessions``) and the unmatched embedded sessions folded into it (#15). ``splits`` are the rows that
    carry a split's comparison (``pair_split_sessions``). ``own_counts`` are last year's sessions each counted by
    itself, for the breakdowns, where ``prior_counts`` counts a camper once across a split's or merge's."""
    folds = fold_embedded_sessions(prior_sessions, matched_prior_ids(matched))
    splits = splits or {}
    lead_of = {sid: lead for lead, split in splits.items() for sid in split.parts}

    def split_fields(sid: int) -> dict[str, Any]:
        lead = lead_of.get(sid)
        if lead is None:
            return {}
        parts = {k: s.parts for k, s in splits.items()}
        return {
            "compared_enrolled": splits[lead].enrolled if sid == lead else None,
            "split_with": split_partners(parts, sid, current_sessions),
            "split_length": split_lead_length(parts, sid, current_sessions),
        }

    def prior_of(prior_ids: Sequence[int], part: Literal["F", "M", "AG"] | None = None) -> dict[str, Any]:
        folded = folded_into(prior_ids, folds)
        figure = prior_figure_for_session(prior_ids, prior_sessions, prior_counts, part, folded)
        return {
            "prior": figure,
            "prior_parts": prior_breakdown(
                prior_ids, folded, prior_sessions, prior_counts if own_counts is None else own_counts, part, figure
            ),
        }

    ag_by_parent: dict[int, list[Any]] = {}
    for ag in availability.ag_sessions:
        parent = as_int(getattr(current_sessions.get(ag.session_cm_id), "parent_id", None))
        if parent is not None:
            ag_by_parent.setdefault(parent, []).append(ag)

    held_by_cabin = {a.session_cm_id: a.enrolled + a.waitlisted for a in availability.ag_sessions}

    def goal_of(row: SessionAvailability) -> dict[str, Any]:
        cabins = [
            (str(cabin.name), _set_goal(goals, sid))
            for sid in ag_children(current_sessions, row.session_cm_id)
            if not never_ran(cabin := current_sessions[sid], _set_goal(goals, sid), held_by_cabin.get(sid, 0))
        ]
        goal, missing = goal_with_cabins([(row.session_name, _set_goal(goals, row.session_cm_id)), *cabins])
        return {"goal": goal or None, "goal_missing": missing}

    rows: list[tuple[_Orderable, TodaySessionRow]] = []
    for s in availability.sessions:
        prior_ids = matched.get(s.session_cm_id, ())
        # A split's comparison is its parts' together, so no cabin group of one part has its own
        group_prior_ids = () if s.session_cm_id in lead_of else prior_ids
        session = current_sessions.get(s.session_cm_id)
        if s.session_type == "quest":
            parts = [
                TodaySessionPart(
                    label="",
                    enrolled=s.girls.enrolled + s.boys.enrolled,
                    waitlisted=s.girls.waitlisted + s.boys.waitlisted,
                    **prior_of(group_prior_ids),
                )
            ]
        else:
            ags = ag_by_parent.get(s.session_cm_id, [])
            parts = [
                TodaySessionPart(
                    label="Girls",
                    enrolled=s.girls.enrolled,
                    waitlisted=s.girls.waitlisted,
                    **prior_of(group_prior_ids, "F"),
                ),
                TodaySessionPart(
                    label="Boys",
                    enrolled=s.boys.enrolled,
                    waitlisted=s.boys.waitlisted,
                    **prior_of(group_prior_ids, "M"),
                ),
            ]
            if ags:
                parts.append(
                    TodaySessionPart(
                        label="AG",
                        enrolled=sum(a.enrolled for a in ags),
                        waitlisted=sum(a.waitlisted for a in ags),
                        **prior_of(group_prior_ids, "AG"),
                    )
                )
        order = (
            _orderable(session)
            if session is not None
            else _Orderable(s.session_cm_id, s.session_name, s.session_type, "", "", 0)
        )
        rows.append(
            (
                order,
                TodaySessionRow(
                    session_cm_id=s.session_cm_id,
                    session_name=s.session_name,
                    session_type=s.session_type,
                    enrolled=sum(p.enrolled for p in parts),
                    waitlisted=sum(p.waitlisted for p in parts),
                    max=s.max,
                    max_missing=s.max_missing,
                    **goal_of(s),
                    **prior_of(prior_ids),
                    merged=len(prior_ids) > 1,
                    **split_fields(s.session_cm_id),
                    parts=parts,
                ),
            )
        )

    for i, teen in enumerate(availability.teen_sessions):
        prior = prior_figure_for_program(teen.session_type, prior_sessions, prior_counts)
        starts = sorted(
            str(getattr(x, "start_date", "") or "")
            for x in current_sessions.values()
            if getattr(x, "session_type", "") == teen.session_type
        )
        order = _Orderable(-(i + 1), teen.session_name, teen.session_type, starts[0] if starts else "", "", 0)
        rows.append(
            (
                order,
                TodaySessionRow(
                    session_cm_id=0,
                    session_name=teen.session_name,
                    session_type=teen.session_type,
                    enrolled=teen.enrolled,
                    waitlisted=teen.waitlisted,
                    max=teen.max,
                    goal=_set_goal(goals, teen_config_key(teen.session_type)) or None,
                    prior=prior,
                    parts=[
                        TodaySessionPart(
                            label="",
                            enrolled=teen.enrolled,
                            waitlisted=teen.waitlisted,
                            prior=prior,
                        )
                    ],
                ),
            )
        )

    rank = session_rank(order for order, _row in rows)
    return [row for order, row in sorted(rows, key=lambda pair: rank.get(pair[0].cm_id, len(rank)))]


def _length_of(row: TodaySessionRow, sessions: Mapping[int, Any]) -> str | None:
    """The length a row counts under. None for a quest, and for a teen program: its row is not one session."""
    session = sessions.get(row.session_cm_id)
    return None if session is None else session_length(session)


def build_lengths(
    *,
    rows: Sequence[TodaySessionRow],
    current_sessions: Mapping[int, Any],
    prior_sessions: Mapping[int, Any],
    prior_scope: set[int],
    prior_enrolled: Iterable[Any],
) -> TodayLengths | None:
    """Session fill's camp ``rows`` by program length, each beside every session of that length last year.

    ``prior_scope`` are last year's camp sessions and ``prior_enrolled`` its records at the same registration day, each
    counted in every session held (as ``compare_length``); both empty when there is no day to read. In either season, a
    session CampMinder no longer returns, with nobody in it, did not run (as ``sessions_that_ran``).
    """
    now: dict[str, list[int]] = {}
    for row in rows:
        length = _length_of(row, current_sessions)
        if length and (row.enrolled or not is_retired(current_sessions[row.session_cm_id])):
            now.setdefault(length, []).append(row.session_cm_id)
    if not now:
        return None
    ran = sessions_that_ran(prior_sessions, prior_scope, count_prior_by_session(prior_enrolled))

    def named(sids: Iterable[int]) -> list[TodayPriorPart]:
        in_order = sorted(sids, key=lambda sid: (str(getattr(prior_sessions[sid], "start_date", "") or ""), sid))
        return [
            TodayPriorPart(name=str(getattr(prior_sessions[sid], "name", "") or ""), prior=ran[sid], folded=False)
            for sid in in_order
        ]

    then: dict[str, list[int]] = {}
    for sid in ran:
        if length := session_length(prior_sessions[sid], prior_sessions):
            then.setdefault(length, []).append(sid)
    return TodayLengths(
        rows=[
            TodayLengthRow(
                length=length,
                session_cm_ids=now.get(length, []),
                prior=sum(ran[sid] for sid in then[length]) if length in then else None,
                prior_sessions=named(then.get(length, [])),
            )
            for length in sorted({*now, *then}, key=lambda name: SESSION_LENGTH_ORDER[name])
        ],
    )


def build_total(
    rows: Sequence[TodaySessionRow],
    sessions: Mapping[int, Any],
    prior: PriorSeason,
    lengths: Collection[str],
    whole: Collection[str] | None = None,
) -> TodayTotal:
    """What Session fill's total compares: Forecast's rule and its grey rows (``whole`` too). ``rows`` are the whole
    scope's."""
    every = [SessionForecast.model_validate(r.model_dump() | {"prior_year_count": r.prior}) for r in rows]
    priors = total_priors(every, sessions, prior, whole=whole, lengths=lengths)
    shown = of_lengths(every, sessions, lengths) if lengths else every
    return TodayTotal(
        prior=sum(priors.values()) if priors else None,
        compared_enrolled=None
        if nothing_compared(shown, sessions, prior)
        else compared_with_partners(shown, prior) - apart_enrolled(shown, sessions, prior),
        outside_rows=outside_rows(
            every,
            sessions,
            prior,
            None,
            {section: (count, None) for section, count in priors.items()},
            teen_display_name,
            whole=whole,
            lengths=lengths,
        ),
    )


# ---------------------------------------------------------------------------
# Recent sign-ups
# ---------------------------------------------------------------------------


def _parse_instant(raw: str) -> datetime | None:
    text = (raw or "").strip()
    if not text:
        return None
    try:
        at = datetime.fromisoformat(text.replace(" ", "T"))
    except ValueError:
        return None
    return at if at.tzinfo is not None else at.replace(tzinfo=UTC)


def build_recent_lines(
    attendees: Iterable[Any],
    sessions: Mapping[int, Any],
    today: date,
    *,
    in_scope: set[int] | None = None,
) -> tuple[list[RecentSignupLine], int]:
    """Recent sign-ups' lines (at most 6, newest first) and the window's enrollment count.

    ``attendees`` are this season's enrolled summer records (every scope, so "2nd" can see a camper's
    earlier sessions); ``in_scope`` limits what is listed and counted to the page's scope.
    """
    since = today - timedelta(days=RECENT_DAYS - 1)
    rank = session_rank(_orderable(s) for s in sessions.values())
    earliest_day: dict[int, date] = {}
    groups: dict[tuple[int, date], list[tuple[datetime, Any, Any]]] = {}
    enrollments = 0
    for att in attendees:
        at = _parse_instant(str(getattr(att, "enrollment_date", "") or ""))
        day = pacific_day(at)
        session = get_session_from_expand(att)
        sid = as_int(getattr(session, "cm_id", None)) if session is not None else None
        pid = as_int(getattr(att, "person_id", None))
        if at is None or day is None or sid is None or pid is None:
            continue
        if pid not in earliest_day or day < earliest_day[pid]:
            earliest_day[pid] = day
        if day < since or day > today or (in_scope is not None and sid not in in_scope):
            continue
        enrollments += 1
        groups.setdefault((pid, day), []).append((at, att, sessions.get(sid, session)))

    lines: list[tuple[datetime, str, RecentSignupLine]] = []
    for (pid, day), items in groups.items():
        items.sort(key=lambda item: rank.get(int(getattr(item[2], "cm_id", 0) or 0), len(rank)))
        person = get_person_from_expand(items[0][1])
        first = str(getattr(person, "first_name", "") or "") if person is not None else ""
        last = str(getattr(person, "last_name", "") or "") if person is not None else ""
        preferred = getattr(person, "preferred_name", None) if person is not None else None
        latest = max(item[0] for item in items)
        lines.append(
            (
                latest,
                f"{last} {first}".lower(),
                RecentSignupLine(
                    person_id=pid,
                    first_name=first,
                    last_name=last,
                    preferred_name=str(preferred) if preferred else None,
                    day=day.isoformat(),
                    sessions=[str(getattr(item[2], "name", "") or "") for item in items],
                    is_new=bool(person is not None and is_new_camper(getattr(person, "years_at_camp", None))),
                    is_second=earliest_day.get(pid, day) < day,
                ),
            )
        )
    # Newest first; a tie reads in name order (last name, then first).
    lines.sort(key=lambda entry: entry[1])
    lines.sort(key=lambda entry: entry[0], reverse=True)
    return [line for _at, _name, line in lines[:RECENT_LINES]], enrollments


def count_waitlist_joins(
    history: Iterable[Any],
    today: date,
    *,
    attendees: Iterable[Any] = (),
    in_scope: set[int] | None = None,
) -> int:
    """Distinct campers who joined a waitlist in the last 7 days (the enrollment lines' window).

    A join is the day the sync first saw them waitlisted, or their registration day when they were waitlisted
    before the first sync saw them. Two kinds of evidence, either of which counts a camper once:

    (a) a ``attendee_status_history`` row whose ``new_status`` is waitlisted, dated by ``detected_at`` as a
        camp-time day, so a camper promoted, cancelled or withdrawn since still counts;
    (b) a camper first seen as waitlisted for that session: no history row into waitlisted for the
        (person, session), and either the attendee is waitlisted now (dated by ``enrollment_date``, the
        status date) or the earliest history row for the session has ``old_status`` waitlisted (promoted,
        cancelled or withdrawn since; dated by ``effective_date``, the registration day). The sync writes a
        history row only for an attendee it already knows, so a camper registered and waitlisted between two
        syncs has no row into waitlisted.

    ``history`` is every status-history row of the year; ``attendees`` are the year's live attendee records of
    any status (a retired record never counts as first seen; history rows are not tied to retirement). History starts Feb 2026 and, like the waitlist service, this does
    not fall back to current waitlisted rows beyond (b): before the history began nothing is counted.
    """
    since = today - timedelta(days=RECENT_DAYS - 1)

    def in_window(at: datetime | None, sid: int | None) -> bool:
        return (
            (day := pacific_day(at)) is not None
            and sid is not None
            and since <= day <= today
            and (in_scope is None or sid in in_scope)
        )

    joined: set[int] = set()
    into_waitlist: set[tuple[int, int]] = set()
    earliest: dict[tuple[int, int], tuple[datetime, str]] = {}
    for row in history:
        session = get_session_from_expand(row)
        sid = as_int(getattr(session, "cm_id", None)) if session is not None else None
        pid = as_int(getattr(row, "person_id", None))
        at = _parse_instant(str(getattr(row, "detected_at", "") or ""))
        if sid is None or pid is None:
            continue
        old = str(getattr(row, "old_status", "") or "")
        if at is not None and ((pid, sid) not in earliest or at < earliest[(pid, sid)][0]):
            earliest[(pid, sid)] = (at, old)
        if getattr(row, "new_status", "") != "waitlisted":
            continue
        into_waitlist.add((pid, sid))
        if in_window(at, sid):
            joined.add(pid)

    for att in attendees:
        if is_retired(att):
            continue
        session = get_session_from_expand(att)
        sid = as_int(getattr(session, "cm_id", None)) if session is not None else None
        pid = as_int(getattr(att, "person_id", None))
        if sid is None or pid is None or (pid, sid) in into_waitlist:
            continue
        if getattr(att, "status", "") == "waitlisted":
            if in_window(_parse_instant(str(getattr(att, "enrollment_date", "") or "")), sid):
                joined.add(pid)
        elif (pid, sid) in earliest and earliest[(pid, sid)][1] == "waitlisted":
            # effective_date is a calendar date (stored as midnight UTC), not an instant: no camp-time shift.
            raw = parse_date_only(str(getattr(att, "effective_date", "") or ""))
            try:
                day = date.fromisoformat(raw)
            except ValueError:
                continue
            if since <= day <= today and (in_scope is None or sid in in_scope):
                joined.add(pid)
    return len(joined)


# ---------------------------------------------------------------------------
# The service
# ---------------------------------------------------------------------------


class TodayService:
    def __init__(self, repository: MetricsRepository) -> None:
        self.repo = repository

    async def _availability(
        self, year: int, session_types: list[str] | None, picked: Picked
    ) -> SessionAvailabilityResponse:
        return await SessionAvailabilityService(self.repo).calculate_availability(
            year=year, session_types=session_types, picked=picked
        )

    async def _availability_of_parts(
        self,
        year: int,
        session_types: list[str] | None,
        parts: set[int],
        kinds: Collection[str],
        sessions: Mapping[int, Any],
    ) -> SessionAvailabilityResponse:
        """Every picked session's row, and every part's of one that runs in parts, as the headline of the same pick
        counts them all; of the teen programs, those picked beside them (``kinds``)."""
        full = await self._availability(year, session_types, Picked())
        cabins = with_ag(sessions, parts)
        return full.model_copy(
            update={
                "sessions": [s for s in full.sessions if s.session_cm_id in parts],
                "ag_sessions": [a for a in full.ag_sessions if a.session_cm_id in cabins],
                "teen_sessions": [t for t in full.teen_sessions if t.session_type in kinds],
            }
        )

    async def session_fill(
        self,
        year: int,
        session_types: list[str] | None,
        picked: Picked = Picked(),
        today: date | None = None,
    ) -> TodaySessionsResponse:
        prior_year = year - 1
        lineages, availability, current_sessions, prior_sessions, goals, point = await asyncio.gather(
            load_session_lineages(self.repo),
            # A length only chooses among the rows below, each as it is with none picked
            self._availability(year, session_types, replace(picked, lengths=())),
            self.repo.fetch_sessions(year, None),
            self.repo.fetch_sessions(prior_year, None),
            self.repo.fetch_budget_config(year),
            read_same_day_point(self.repo, year, today),
        )
        # Summer's goals (Forecast's weekend and Bay Area programs keep theirs in the same config), never the pick's: Today
        # opens on Max only when there is none at all
        summers = {sid for sid, s in current_sessions.items() if s.session_type in DISPLAY_SESSION_TYPES}
        named_types = types_by_name(prior_sessions, current_sessions, only=DISPLAY_SESSION_TYPES)
        season_has_goals = any(_set_goal(goals, key) for key in [*summers, *map(teen_config_key, SUMMER_TEEN_TYPES)])
        picked_parts: list[str] | None = None
        picked_rows: set[int] = set()
        scope = resolve_scope_ids(current_sessions, session_types)
        if picked_ids := picked_in_its_season(current_sessions, year, session_types, picked, lineages):
            scope &= picked_ids
            parts = [s for sid in scope if (s := current_sessions[sid]).session_type != "ag"]
            if len(parts) > 1 and picked.one_session:
                picked_parts = [str(s.name) for s in sorted(parts, key=lambda s: (str(s.start_date), int(s.cm_id)))]
            picked_rows = {int(s.cm_id) for s in parts if is_row_session(s)}
            if len(picked_rows) > 1:
                availability = await self._availability_of_parts(
                    year, session_types, picked_rows, picked.kinds, current_sessions
                )

        def cut(
            rows: list[TodaySessionRow], lengths: TodayLengths | None
        ) -> tuple[list[TodaySessionRow], TodayLengths | None]:
            """The answer's rows and by-length table. Lengths picked (owner, 2026-12-23) keep their own of each, as they
            are with none picked. The table reads every session of a length, so sessions picked have none, unless At
            Camp is picked whole beside them."""
            if picked.sessions and not set(LENGTH_SESSION_TYPES) <= set(picked.kinds):
                lengths = None
            if not picked.lengths:
                return rows, lengths
            its_own = [r for r in lengths.rows if r.length in picked.lengths] if lengths else []
            return (
                [r for r in rows if _length_of(r, current_sessions) in picked.lengths],
                TodayLengths(rows=its_own) if its_own else None,
            )

        # PM-8 A: Today reads last year at the same registration day all year, never at its final. With
        # no anchor on either side there is no same day, so there is no comparison (PM-4 A: no substitute).
        anchor = None if isinstance(point, str) else await self._anchor(prior_year)
        if isinstance(point, str) or anchor is None or isinstance(anchor, str):
            every_row = build_session_fill_rows(
                availability=availability,
                current_sessions=current_sessions,
                goals=goals,
                prior_sessions={},
                prior_counts={},
                matched={},
            )
            rows, lengths = cut(
                every_row,
                build_lengths(
                    rows=every_row,
                    current_sessions=current_sessions,
                    prior_sessions={},
                    prior_scope=set(),
                    prior_enrolled=[],
                ),
            )
            return TodaySessionsResponse(
                year=year,
                prior_year=prior_year,
                session_types=named_types,
                rows=rows,
                limited_threshold=availability.limited_threshold,
                season_has_goals=season_has_goals,
                prior_unavailable_reason=point if isinstance(point, str) else anchor or "no_registration_anchor",
                picked_parts=picked_parts,
                lengths=lengths,
                durations=list(picked.lengths),
                length_teens_only=not rows and season_ran_teens_of_length(current_sessions, picked.lengths),
            )

        cutoff = anchor + timedelta(days=point.day_offset)
        dated = await fetch_by_day_enrolled(self.repo, prior_year, expand_person=True)
        shown = {s.session_cm_id for s in availability.sessions}
        pairing = pair_season(current_sessions, shown, prior_sessions, lineages, year, prior_year)
        matched, folds = pairing.matched, pairing.folds
        splits: dict[int, Split] = {}
        if pairing.splits:
            enrolled = await self.repo.fetch_attendees_with_persons(year, status_filter="enrolled")
            splits = {
                lead: Split(
                    parts,
                    count_campers_once(enrolled, with_ag(current_sessions, parts)),
                )
                for lead, parts in pairing.splits.items()
            }
        # The row and the headline both count last year's side of a split or a merge the same way
        campers = read_season(dated, pairing, prior_sessions, lambda records: enrolled_on(records, cutoff)[0])

        every_row = build_session_fill_rows(
            availability=availability,
            current_sessions=current_sessions,
            goals=goals,
            prior_sessions=prior_sessions,
            prior_counts=count_prior_by_session(campers.enrolled),
            matched=matched,
            splits=splits,
            own_counts=count_prior_by_session(campers.by_itself),
        )

        headline_prior: int | None = None
        # A pick counts every part: each one's match, a split's being on whichever part's row carries it
        lead_of = pairing.lead_of
        leads = {lead_of.get(sid, sid) for sid in picked_rows}
        # Of this year's sessions in view, the ones last year cancelled are in the headline and in no change
        alone = scope.intersection(pairing.alone) & (
            scope if not picked.lengths else resolve_scope_ids(current_sessions, None, lengths=picked.lengths)
        )
        now = await self.repo.fetch_attendees(year) if alone else []
        here_now, here_then = count_prior_by_session(now), count_prior_by_session(campers.each_session)
        hosts = sorted({prior_sid for sid in leads for prior_sid in matched.get(sid, ())})
        folded = folded_into(hosts, folds)
        types = session_types if session_types is not None else list(DEFAULT_SUMMER_SESSION_TYPES)
        prior_in_view = resolve_scope_ids(prior_sessions, types) - pairing.off.keys()
        prior_whole = {sid for sid in prior_in_view if prior_sessions[sid].session_type in picked.kinds}
        prior_whole -= pairing.off.keys()
        if folded or leads & pairing.counted_once:
            # #51: the campers in the pick's sessions last year and those folded into them, once each
            headline_prior = count_campers_once(
                campers.enrolled, with_ag(prior_sessions, [*hosts, *folded]) | prior_whole
            )

        rows, lengths = cut(
            every_row,
            build_lengths(
                rows=every_row,
                current_sessions=current_sessions,
                prior_sessions=prior_sessions,
                prior_scope=resolve_scope_ids(prior_sessions, [t for t in types if t in LENGTH_SESSION_TYPES])
                - pairing.off.keys(),
                prior_enrolled=campers.each_session,
            ),
        )
        total = None
        if not picked.one_session:
            last_year = PriorSeason(prior_sessions, prior_in_view, campers, pairing, {})
            whole = picked.kinds if picked.sessions else None
            total = build_total(every_row, current_sessions, last_year, picked.lengths, whole)
        return TodaySessionsResponse(
            year=year,
            prior_year=prior_year,
            session_types=named_types,
            rows=rows,
            total=total,
            limited_threshold=availability.limited_threshold,
            season_has_goals=season_has_goals,
            prior_basis="same_point",
            day_offset=point.day_offset,
            as_of_date=cutoff.isoformat(),
            headline_prior=headline_prior,
            headline_compared=None
            if not alone
            # A length counts a camper in each of its sessions, as its rows do; anything else counts each camper once
            else sum(r.enrolled for r in rows if r.session_cm_id not in alone)
            if picked.lengths
            else count_campers_once(now, scope - alone),
            not_compared=seasons_not_compared(
                {year: current_sessions, prior_year: prior_sessions},
                year,
                prior_year,
                types,
                picked,
                lineages,
                lambda season, sid: own_count(here_now if season == year else here_then, sid),
            ),
            picked_parts=picked_parts,
            length=None
            if not picked.lengths
            else compare_length(
                year=year,
                lengths=picked.lengths,
                current_sessions=current_sessions,
                current_scope=resolve_scope_ids(current_sessions, types, lengths=picked.lengths),
                current_enrolled=sum(row.enrolled for row in rows),
                prior_sessions=prior_sessions,
                prior_scope=resolve_scope_ids(prior_sessions, types, lengths=picked.lengths) - pairing.off.keys(),
                prior_enrolled=campers.each_session,
                alone=alone,
            ),
            lengths=lengths,
            durations=list(picked.lengths),
            length_teens_only=not rows and season_ran_teens_of_length(current_sessions, picked.lengths),
        )

    async def _anchor(self, year: int) -> date | Literal["registration_dates_unreadable"] | None:
        """Last year's registration anchor; None when unset. Its rows are left without a comparison when it cannot be
        read, and the page says why."""
        try:
            return registration_anchor(await self.repo.fetch_registration_dates(year))
        except Exception:
            logger.warning("Failed to read the %d registration dates: no comparison", year, exc_info=True)
            return "registration_dates_unreadable"

    async def recent_signups(
        self,
        year: int,
        session_types: list[str] | None,
        picked: Picked = Picked(),
        today: date | None = None,
    ) -> RecentSignupsResponse:
        today = today if today is not None else pacific_today()
        sessions, attendees, other_attendees, status_history = await asyncio.gather(
            self.repo.fetch_sessions(year, None),
            self.repo.fetch_attendees_with_persons(year, status_filter="enrolled"),
            self.repo.fetch_attendees_with_persons(year, status_filter=NOT_ENROLLED_STATUSES),
            self.repo.fetch_status_history(year),
        )
        # Today lists `year`'s sessions, so that is the season the pick was made in. Its lineage reaches every TLI part.
        lineages = await load_lineages_if_picked(self.repo, picked)
        scope, _ = scope_across_seasons({year: sessions}, year, session_types, picked, lineages)
        summer = resolve_scope_ids(sessions, None)
        summer_attendees = [
            a for a in attendees if as_int(getattr(get_session_from_expand(a), "cm_id", None)) in summer
        ]
        lines, enrollments = build_recent_lines(summer_attendees, sessions, today, in_scope=scope)
        return RecentSignupsResponse(
            year=year,
            since=(today - timedelta(days=RECENT_DAYS - 1)).isoformat(),
            today=today.isoformat(),
            session_types=types_by_name({sid: sessions[sid] for sid in summer if sid in sessions}),
            lines=lines,
            enrollments=enrollments,
            waitlist_joins=count_waitlist_joins(
                status_history, today, attendees=[*attendees, *other_attendees], in_scope=scope
            ),
        )
