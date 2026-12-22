"""Analytics Today (#3207 PR 8): Session fill and Recent sign-ups.

Session fill lists this year's sessions in session order (ruling 1, B) and nothing else (ruling #14: a
session last year ran that this year does not is not drawn). Each row's beds, cabin groups and waitlist
come from the Availability page's own read (``SessionAvailabilityService``), its goal from the budget
config (Forecast's), and its comparison from its own match last year (ruling #15), read at the same
registration day all year (decision 7; PM-8 A: Today never switches to finals, ``same_day_point``):

- a session matches by its session lineage (``match_prior_sessions``: a kept id, or a row in the lineage table
  for a renamed one; ``docs/reference/session-lineages.md``), with its all-gender cabins riding along; teen
  programs (SCIT, TLI) match by program;
- the figure is ``prior_figure_for_session``: the matched session's own count, plus ruling #15's "embedded
  add" (PR 8b): a prior-year embedded session with no match this year is added to the prior-year main
  session whose dates contain it (``fold_embedded_sessions``), and the figure carries its breakdown for the
  tooltip (#50). Today folds by default; Metrics never does, except Velocity's pace card when
  asked (PR 12, ruling #97, reusing ``fold_embedded_sessions``). With one session picked, the headline's prior counts
  that session's and the folded sessions' campers once each (#51, ``count_campers_once``), and Pace's
  prior curve covers the same sessions the fill total compares (``build_pace_prior``);
- a split (several sessions this year continue one of last year's) compares as one program, as Velocity,
  Cancellations and Waitlist count it (``lineage_row_map``): every part against that session, each camper once on
  both sides, on one part's row (``pair_split_sessions``). Each part keeps its own row, beds and waitlist;
- a merge (one session this year continues several of last year's) counts last year's campers once each across
  them too (``campers_once_per_row``), so a camper who held both halves is not a drop. Between rows Session fill
  still counts camper-sessions: a camper in two sessions no link joins counts in each, and in the total twice.

Recent sign-ups (decisions 37, 40): enrollments whose Enrolled on day (``enrollment_date`` as a camp-time
day) falls in the last 7 days, one line per camper per day, newest first, at most 6 lines. A last footer line
counts the campers who joined a waitlist in the same window (OQ-122): the day they joined
the waitlist, from status history (``detected_at``), read the same camp-time way. Waitlist joins are counted, not listed.
"""

from __future__ import annotations

import asyncio
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import TYPE_CHECKING, Any, Literal

from api.schemas.session_availability import SessionAvailabilityResponse
from api.schemas.today import (
    RecentSignupLine,
    RecentSignupsResponse,
    TodayLengthComparison,
    TodayPacePoint,
    TodayPriorPart,
    TodaySessionPart,
    TodaySessionRow,
    TodaySessionsResponse,
)
from api.services.camp_calendar import CAMP_TZ, SEASON_WEEKS, get_camp_today
from api.services.extractors import is_new_camper
from api.services.reconstruction import (
    attendees_at_cutoff,
    get_enrollment_date,
    parse_date_only,
    people_once,
    reconstruct_daily_multi,
    registered_day,
)
from api.services.same_point import registration_anchor, same_day_point
from api.services.session_availability_service import SessionAvailabilityService
from api.services.session_lineage_loader import load_session_lineages, load_session_pick
from api.utils.retired import is_retired
from api.utils.session_metrics import (
    DEFAULT_SUMMER_SESSION_TYPES,
    DISPLAY_SESSION_TYPES,
    SUMMER_TEEN_TYPES,
    SessionPick,
    get_person_from_expand,
    get_session_from_expand,
    lineage_row_map,
    match_lineage_in_year,
    resolve_cohort_session_ids,
    resolve_scope_ids,
    teen_config_key,
)
from bunking.logging_config import get_logger
from bunking.session_order import session_rank

if TYPE_CHECKING:
    from api.services.metrics_repository import MetricsRepository
    from bunking.session_lineage import SessionLineages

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

# The breakdown line that takes off campers who held more than one of the sessions it lists
REPEATS_NAME = "in more than one"

# A prior count's gender key: the two cabin genders, or "" for anyone else.
_GENDERS = {"F": "F", "M": "M"}


# ---------------------------------------------------------------------------
# Matching and the prior-year figure
# ---------------------------------------------------------------------------


def _is_row_session(session: Any) -> bool:
    """A session that is its own Session fill row: summer, not an AG cabin, not a teen program."""
    stype = getattr(session, "session_type", "")
    return stype in DISPLAY_SESSION_TYPES and stype != "ag" and stype not in SUMMER_TEEN_TYPES


def match_prior_sessions(
    current: Mapping[int, Any], prior_all: Mapping[int, Any], lineages: SessionLineages, year: int
) -> dict[int, tuple[int, ...]]:
    """This year's (``year``'s) row sessions → their sessions last year (ruling #15), by session lineage.

    ``match_lineage_in_year`` decides each match: usually one session, several when last year's ran as parts of
    one program (their figures add up). A row with nothing last year is absent. AG cabins ride with their
    parent and teens match by program, so neither is listed here.

    A last-year session sits on ONE row only, so it can never count twice in the fill total. When several
    rows this year match it (parts of one program), it goes to the row that kept its id, else to the row with
    the lowest id; the other rows drop it, and a row left with nothing is absent (``pair_split_sessions``
    then compares it with the row that has it).
    """
    matched: dict[int, tuple[int, ...]] = {}
    for sid, session in sorted(current.items()):
        if not _is_row_session(session):
            continue
        prior_ids = match_lineage_in_year(
            prior_all, SessionPick(year=year, cm_id=int(sid), lineages=lineages), year - 1
        )
        if prior_ids:
            matched[int(sid)] = tuple(sorted(prior_ids))

    owner: dict[int, int] = {}
    for sid, ids in matched.items():
        for prior_sid in ids:
            if prior_sid not in owner or sid == prior_sid:
                owner[prior_sid] = sid  # rows come in ascending id: the first claim is the lowest, a kept id wins
    one_row: dict[int, tuple[int, ...]] = {}
    for sid, ids in matched.items():
        kept = tuple(p for p in ids if owner[p] == sid)
        if kept:
            one_row[sid] = kept
    return one_row


def pair_split_sessions(
    current: Mapping[int, Any],
    shown: set[int],
    matched: Mapping[int, tuple[int, ...]],
    lineages: SessionLineages,
    year: int,
) -> tuple[dict[int, tuple[int, ...]], dict[int, tuple[int, ...]]]:
    """``matched`` with each split on one row, and those rows: the row's session → all the split's parts.

    The parts are the sessions ``lineage_row_map`` puts on one row, as Velocity, Cancellations and Waitlist read them,
    whatever the page's filters hide: half a session is never compared with the whole of last year's. The comparison
    sits on that map's row, or on the lowest id in view (``shown``) when that one is hidden. A split with no part in
    view, or nothing last year, is left alone, and so are parts that each have a match of their own (both ids kept
    from last year): those compare one by one and none reads as new.
    """
    rows = {int(sid): s for sid, s in current.items() if _is_row_session(s)}
    parts_of: dict[int, list[int]] = {}
    for sid, row in lineage_row_map(rows, lineages, year).items():
        parts_of.setdefault(row, [row]).append(sid)

    paired = dict(matched)
    splits: dict[int, tuple[int, ...]] = {}
    for row, parts in parts_of.items():
        prior_ids = tuple(sorted(p for sid in parts for p in matched.get(sid, ())))
        in_view = shown.intersection(parts)
        if not prior_ids or not in_view or all(sid in matched for sid in parts):
            continue
        for sid in parts:
            paired.pop(sid, None)
        lead = row if row in in_view else min(in_view)
        paired[lead] = prior_ids
        splits[lead] = tuple(sorted(parts))
    return paired, splits


def matched_prior_ids(matched: Mapping[int, Sequence[int]]) -> set[int]:
    """Every prior-year session some row matched."""
    return {prior_sid for prior_ids in matched.values() for prior_sid in prior_ids}


def _folded_into(prior_ids: Sequence[int], folds: Mapping[int, list[int]]) -> list[int]:
    return [sid for host in prior_ids for sid in folds.get(host, [])]


def _ag_children(sessions: Mapping[int, Any], parent_cm_id: int) -> list[int]:
    return [
        int(sid)
        for sid, s in sessions.items()
        if getattr(s, "session_type", "") == "ag" and _as_int(getattr(s, "parent_id", None)) == parent_cm_id
    ]


def _as_int(value: Any) -> int | None:
    try:
        return int(value) if value not in (None, "") else None
    except TypeError, ValueError:
        return None


def _count(counts: Mapping[tuple[int, str], int], sid: int, gender: str | None = None) -> int:
    if gender is not None:
        return counts.get((sid, gender), 0)
    return sum(n for (s, _g), n in counts.items() if s == sid)


def _session_day(session: Any, field: str) -> date | None:
    raw = str(getattr(session, field, "") or "").split("T")[0].split(" ")[0]
    try:
        return date.fromisoformat(raw) if raw else None
    except ValueError:
        return None


def fold_embedded_sessions(prior_sessions: Mapping[int, Any], matched_prior_ids: set[int]) -> dict[int, list[int]]:
    """Ruling #15's embedded add: prior main session → the unmatched prior embedded sessions it contains.

    An embedded session folds when nothing this year matched it and a main session's dates contain it: its
    start and end fall within the main's, a shared start or end included. Pure dates, read each time. When
    more than one main contains it, the shortest one does (the tightest fit). Each host's list is in date
    order. A session missing a date never folds.
    """
    mains: list[tuple[int, date, date]] = []
    for sid, session in prior_sessions.items():
        start, end = _session_day(session, "start_date"), _session_day(session, "end_date")
        if getattr(session, "session_type", "") == "main" and start is not None and end is not None:
            mains.append((int(sid), start, end))

    folds: dict[int, list[tuple[date, int]]] = {}
    for sid, session in prior_sessions.items():
        if getattr(session, "session_type", "") != "embedded" or int(sid) in matched_prior_ids:
            continue
        start, end = _session_day(session, "start_date"), _session_day(session, "end_date")
        if start is None or end is None:
            continue
        hosts = [(m_end - m_start, m_sid) for m_sid, m_start, m_end in mains if m_start <= start and end <= m_end]
        if hosts:
            folds.setdefault(min(hosts)[1], []).append((start, int(sid)))
    return {host: [sid for _start, sid in sorted(items)] for host, items in folds.items()}


def _own_figure(
    cm_id: int,
    prior_sessions: Mapping[int, Any],
    prior_counts: Mapping[tuple[int, str], int],
    part: Literal["F", "M", "AG"] | None,
) -> int:
    """One prior session's figure: its own campers (of one gender for a part) and, with no part, its AG cabins."""
    ag = _ag_children(prior_sessions, cm_id)
    if part == "AG":
        return sum(_count(prior_counts, a) for a in ag)
    if part is not None:
        return _count(prior_counts, cm_id, part)
    return _count(prior_counts, cm_id) + sum(_count(prior_counts, a) for a in ag)


def prior_figure_for_session(
    prior_cm_ids: Sequence[int],
    prior_sessions: Mapping[int, Any],
    prior_counts: Mapping[tuple[int, str], int],
    part: Literal["F", "M", "AG"] | None = None,
    folded: Sequence[int] = (),
) -> int | None:
    """Last year's figure for one row (ruling #15): its matched sessions' own enrolled plus their AG cabins
    (several when last year's ran in parts), plus the embedded sessions folded into them
    (``fold_embedded_sessions``), each with its own AG cabins.

    None when the row has no match last year. ``part`` reads one cabin group: "F" or "M" the
    campers of that gender, "AG" the all-gender cabins, in each matched session and each folded one.
    """
    if not prior_cm_ids:
        return None
    return sum(_own_figure(sid, prior_sessions, prior_counts, part) for sid in (*prior_cm_ids, *folded))


def prior_breakdown(
    prior_cm_ids: Sequence[int],
    folded: Sequence[int],
    prior_sessions: Mapping[int, Any],
    prior_counts: Mapping[tuple[int, str], int],
    part: Literal["F", "M", "AG"] | None = None,
    figure: int | None = None,
) -> list[TodayPriorPart] | None:
    """A figure's breakdown for its tooltip (#50): each matched session first, then each folded session
    that adds to it. None when the figure is one session's alone (one match, nothing folded adds anything),
    so it reads as a plain one. When ``figure`` counts each camper once and some held more than one of these
    sessions, a last line takes the repeats off, so the parts add up to it."""
    if not prior_cm_ids:
        return None
    own = [(sid, _own_figure(sid, prior_sessions, prior_counts, part)) for sid in prior_cm_ids]
    added = [(sid, n) for sid in folded if (n := _own_figure(sid, prior_sessions, prior_counts, part)) > 0]
    if len(own) + len(added) < 2:
        return None

    def name(sid: int) -> str:
        return str(getattr(prior_sessions.get(sid), "name", "") or "")

    parts = [
        *(TodayPriorPart(name=name(sid), prior=n, folded=False) for sid, n in own),
        *(TodayPriorPart(name=name(sid), prior=n, folded=True) for sid, n in added),
    ]
    repeats = 0 if figure is None else sum(p.prior for p in parts) - figure
    if repeats > 0:
        parts.append(TodayPriorPart(name=REPEATS_NAME, prior=-repeats, folded=False))
    return parts


def _with_ag(prior_sessions: Mapping[int, Any], ids: Iterable[int]) -> set[int]:
    out: set[int] = set()
    for sid in ids:
        out.add(sid)
        out.update(_ag_children(prior_sessions, sid))
    return out


def count_campers_once(attendees: Iterable[Any], session_ids: set[int]) -> int:
    """The campers enrolled in any of ``session_ids``, each counted once (#51's headline, a split's parts)."""
    people: set[int] = set()
    for att in attendees:
        session = get_session_from_expand(att)
        sid = _as_int(getattr(session, "cm_id", None)) if session is not None else None
        if sid is None:
            sid = _as_int(getattr(att, "session_cm_id", None))
        pid = _as_int(getattr(att, "person_id", None))
        if sid in session_ids and pid is not None:
            people.add(pid)
    return len(people)


def campers_once_per_row(attendees: Iterable[Any], row_of: Mapping[int, int]) -> list[Any]:
    """``attendees`` with one record per camper on each split's or merge's last-year sessions (``row_of``: session →
    the row's first one), as Velocity counts a program (``people_once``). Records on any other session are untouched."""
    linked: list[Any] = []
    rest: list[Any] = []
    for att in attendees:
        sid = _as_int(getattr(get_session_from_expand(att), "cm_id", None))
        (linked if sid in row_of else rest).append(att)
    return rest + people_once(linked, dict(row_of))


def _camper_on_row(att: Any, row_of: Mapping[int, int]) -> tuple[Any, int | None]:
    """(camper, the split's or merge's row their record sits on); None for a record on any other session."""
    sid = _as_int(getattr(get_session_from_expand(att), "cm_id", None))
    return getattr(att, "person_id", None), None if sid is None else row_of.get(sid)


def placed_that_day(once: Iterable[Any], each_session: Iterable[Any], row_of: Mapping[int, int]) -> list[Any]:
    """``once`` with each linked row's camper in a session they held that day (``each_session``), so a later move to
    another half does not put them in another cabin group. Someone between two sessions that day stays as they are."""
    held: dict[tuple[Any, int | None], list[Any]] = {}
    for att in each_session:
        held.setdefault(_camper_on_row(att, row_of), []).append(att)

    def place(att: Any) -> Any:
        key = _camper_on_row(att, row_of)
        records = held.get(key, []) if key[1] is not None else []
        now = get_session_from_expand(att)
        if not records or any(get_session_from_expand(r).cm_id == now.cm_id for r in records):
            return att
        return min(records, key=lambda r: get_enrollment_date(r) or "")

    return [place(att) for att in once]


def counted_by_itself(each_session: Sequence[Any], once: Sequence[Any], row_of: Mapping[int, int]) -> list[Any]:
    """The records each last-year session counts by itself, for a row's breakdown: ``each_session``, plus anyone
    ``once`` counts on a row though they were in none of its sessions that day (moving from one to another)."""
    held = {_camper_on_row(att, row_of) for att in each_session}
    new = [att for att in once if (key := _camper_on_row(att, row_of))[1] is not None and key not in held]
    return [*each_session, *new]


def build_pace_prior(attendees: Iterable[Any], anchor: date, session_ids: set[int]) -> list[TodayPacePoint]:
    """Last year's Pace curve over ``session_ids`` (the sessions the fill total compares).

    Velocity's rebuild (registered by the day and not cancelled by it), from a week before the anchor
    when anyone registered earlier, through the season's last day.
    """
    dated = [a for a in attendees if _as_int(getattr(get_session_from_expand(a), "cm_id", None)) in session_ids]
    week0 = any((day := registered_day(a)) is not None and day < anchor for a in dated)
    sessions = {sid: sid for sid in session_ids}
    daily, _per_session = reconstruct_daily_multi(
        attendees=dated,
        season_start=anchor,
        sessions=sessions,
        end_date=anchor + timedelta(days=SEASON_WEEKS * 7 - 1),
        week0=week0,
    )
    return [TodayPacePoint(day_offset=p.day_offset, enrolled=p.enrolled) for p in daily]


def _ran(sessions: Mapping[int, Any], scope: set[int], counts: Mapping[tuple[int, str], int]) -> dict[int, int]:
    """The sessions of ``scope`` a season ran, each with its campers, all-gender cabins in their session.

    An embedded session has a parent too, but is a session of its own. One CampMinder no longer returns, with nobody in
    it, did not run."""
    figures = {
        sid: _own_figure(sid, sessions, counts, None)
        for sid in sorted(scope)
        if getattr(sessions[sid], "session_type", "") != "ag"
        or _as_int(getattr(sessions[sid], "parent_id", None)) not in scope
    }
    return {sid: n for sid, n in figures.items() if n or not is_retired(sessions[sid])}


def compare_length(
    *,
    year: int,
    duration: str,
    current_sessions: Mapping[int, Any],
    current_scope: set[int],
    current_enrolled: int,
    prior_sessions: Mapping[int, Any],
    prior_scope: set[int],
    prior_enrolled: Iterable[Any],
) -> TodayLengthComparison:
    """The comparison with a session length picked: the scopes are each season's sessions of that length.

    ``prior_enrolled`` are last year's records at the same registration day. A camper in two of the sessions counts in
    each, as the rows count this year's (``current_enrolled``, their total). With no such session in either season there
    is nothing to compare.
    """
    ran = _ran(prior_sessions, prior_scope, count_prior_by_session(prior_enrolled))
    if not current_enrolled and not _ran(current_sessions, current_scope, {}):
        return TodayLengthComparison(duration=duration, prior=None, counted=[], missing_year=year)
    if not ran:
        return TodayLengthComparison(duration=duration, prior=None, counted=[], missing_year=year - 1)
    counted = [
        TodayPriorPart(name=str(getattr(prior_sessions[sid], "name", "") or ""), prior=n, folded=False)
        for sid, n in ran.items()
    ]
    counted.sort(key=lambda part: (-part.prior, part.name))
    prior = sum(part.prior for part in counted)
    return TodayLengthComparison(duration=duration, prior=prior, counted=counted, missing_year=None)


def prior_figure_for_program(
    teen_type: str,
    prior_sessions: Mapping[int, Any],
    prior_counts: Mapping[tuple[int, str], int],
) -> int | None:
    """Last year's figure for a teen program (SCIT, TLI), matched by program: every summer session of
    that type last year. None when last year ran none."""
    ids = resolve_cohort_session_ids(dict(prior_sessions), [teen_type])
    if not ids:
        return None
    return sum(_count(prior_counts, sid) for sid in ids)


def count_prior_by_session(attendees: Iterable[Any]) -> dict[tuple[int, str], int]:
    """Enrolled camper-sessions by (session CampMinder id, gender): "F", "M", or "" for anyone else."""
    counts: dict[tuple[int, str], int] = {}
    for att in attendees:
        session = get_session_from_expand(att)
        sid = _as_int(getattr(session, "cm_id", None)) if session is not None else None
        if sid is None:
            sid = _as_int(getattr(att, "session_cm_id", None))
        if sid is None:
            continue
        person = get_person_from_expand(att)
        gender = _GENDERS.get(str(getattr(person, "gender", "") or "").upper(), "") if person is not None else ""
        key = (sid, gender)
        counts[key] = counts.get(key, 0) + 1
    return counts


# ---------------------------------------------------------------------------
# Session fill rows
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class Split:
    """A split on the row that carries its comparison: its sessions this year, and their campers, each once."""

    parts: tuple[int, ...]
    enrolled: int
    part_hidden: bool = False
    """A page filter hides one of the parts."""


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
        parent_cm_id=_as_int(getattr(session, "parent_id", None)) or 0,
    )


def _sum_beds(*beds: int | None) -> int | None:
    known = [b for b in beds if b is not None]
    return sum(known) if known else None


def _goal(goals: Mapping[Any, Mapping[str, Any]], key: Any) -> int | None:
    value = (goals.get(key) or {}).get("participant_goal")
    return int(value) if value else None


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
        others = [p for p in splits[lead].parts if p != lead] if sid == lead else [lead]
        return {
            "compared_enrolled": splits[lead].enrolled if sid == lead else None,
            "part_hidden": sid == lead and splits[lead].part_hidden,
            "split_with": [str(getattr(current_sessions.get(p), "name", "") or "") for p in others],
        }

    def prior_of(prior_ids: Sequence[int], part: Literal["F", "M", "AG"] | None = None) -> dict[str, Any]:
        folded = _folded_into(prior_ids, folds)
        figure = prior_figure_for_session(prior_ids, prior_sessions, prior_counts, part, folded)
        return {
            "prior": figure,
            "prior_parts": prior_breakdown(
                prior_ids, folded, prior_sessions, prior_counts if own_counts is None else own_counts, part, figure
            ),
        }

    ag_by_parent: dict[int, list[Any]] = {}
    for ag in availability.ag_sessions:
        parent = _as_int(getattr(current_sessions.get(ag.session_cm_id), "parent_id", None))
        if parent is not None:
            ag_by_parent.setdefault(parent, []).append(ag)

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
                    beds=_sum_beds(s.girls.capacity, s.boys.capacity),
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
                    beds=s.girls.capacity,
                    **prior_of(group_prior_ids, "F"),
                ),
                TodaySessionPart(
                    label="Boys",
                    enrolled=s.boys.enrolled,
                    waitlisted=s.boys.waitlisted,
                    beds=s.boys.capacity,
                    **prior_of(group_prior_ids, "M"),
                ),
            ]
            if ags:
                parts.append(
                    TodaySessionPart(
                        label="AG",
                        enrolled=sum(a.enrolled for a in ags),
                        waitlisted=sum(a.waitlisted for a in ags),
                        beds=_sum_beds(*(a.capacity for a in ags)),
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
                    beds=_sum_beds(*(p.beds for p in parts)),
                    goal=_goal(goals, s.session_cm_id),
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
                    beds=teen.capacity,
                    goal=_goal(goals, teen_config_key(teen.session_type)),
                    prior=prior,
                    parts=[
                        TodaySessionPart(
                            label="",
                            enrolled=teen.enrolled,
                            waitlisted=teen.waitlisted,
                            beds=teen.capacity,
                            prior=prior,
                        )
                    ],
                ),
            )
        )

    rank = session_rank(order for order, _row in rows)
    return [row for order, row in sorted(rows, key=lambda pair: rank.get(pair[0].cm_id, len(rank)))]


def compared_prior_ids(
    availability: SessionAvailabilityResponse,
    prior_sessions: Mapping[int, Any],
    matched: Mapping[int, Sequence[int]],
    folds: Mapping[int, list[int]],
) -> set[int]:
    """The prior-year sessions the fill total compares: each row's match with its AG cabins and the
    embedded sessions folded into it, and each teen program's sessions. Pace's prior reads the same, but for a
    split with a part out of view, which the caller leaves out of ``matched``."""
    ids: set[int] = set()
    for s in availability.sessions:
        prior_ids = matched.get(s.session_cm_id, ())
        ids |= _with_ag(prior_sessions, [*prior_ids, *_folded_into(prior_ids, folds)])
    for teen in availability.teen_sessions:
        ids |= resolve_cohort_session_ids(dict(prior_sessions), [teen.session_type])
    return ids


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


def _camp_day(at: datetime) -> date:
    """The camp-time calendar day of an instant (the drill-down's Enrolled on reads the same)."""
    return at.astimezone(CAMP_TZ).date()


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
        session = get_session_from_expand(att)
        sid = _as_int(getattr(session, "cm_id", None)) if session is not None else None
        pid = _as_int(getattr(att, "person_id", None))
        if at is None or sid is None or pid is None:
            continue
        day = _camp_day(at)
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
    """Distinct campers who joined a waitlist in the last 7 camp days (the enrollment lines' window).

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
            at is not None
            and sid is not None
            and since <= _camp_day(at) <= today
            and (in_scope is None or sid in in_scope)
        )

    joined: set[int] = set()
    into_waitlist: set[tuple[int, int]] = set()
    earliest: dict[tuple[int, int], tuple[datetime, str]] = {}
    for row in history:
        session = get_session_from_expand(row)
        sid = _as_int(getattr(session, "cm_id", None)) if session is not None else None
        pid = _as_int(getattr(row, "person_id", None))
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
        sid = _as_int(getattr(session, "cm_id", None)) if session is not None else None
        pid = _as_int(getattr(att, "person_id", None))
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
        self, year: int, session_types: list[str] | None, session_cm_id: int | None, duration: str | None
    ) -> SessionAvailabilityResponse:
        return await SessionAvailabilityService(self.repo).calculate_availability(
            year=year, session_types=session_types, session_cm_id=session_cm_id, duration=duration
        )

    async def _availability_of_parts(
        self,
        year: int,
        session_types: list[str] | None,
        duration: str | None,
        parts: set[int],
        sessions: Mapping[int, Any],
    ) -> SessionAvailabilityResponse:
        """A picked session that runs in parts: every part's row, as the headline of the same pick counts them all."""
        full = await self._availability(year, session_types, None, duration)
        cabins = _with_ag(sessions, parts)
        return full.model_copy(
            update={
                "sessions": [s for s in full.sessions if s.session_cm_id in parts],
                "ag_sessions": [a for a in full.ag_sessions if a.session_cm_id in cabins],
                "teen_sessions": [],
            }
        )

    async def session_fill(
        self,
        year: int,
        session_types: list[str] | None,
        session_cm_id: int | None = None,
        duration: str | None = None,
        today: date | None = None,
    ) -> TodaySessionsResponse:
        prior_year = year - 1
        lineages, availability, current_sessions, prior_sessions, goals, point = await asyncio.gather(
            load_session_lineages(self.repo),
            self._availability(year, session_types, session_cm_id, duration),
            self.repo.fetch_sessions(year, None),
            self.repo.fetch_sessions(prior_year, None),
            self.repo.fetch_budget_config(year),
            same_day_point(self.repo, year, today),
        )
        picked_parts: list[str] | None = None
        picked: set[int] = set()
        if session_cm_id is not None:
            pick = SessionPick(year=year, cm_id=int(session_cm_id), lineages=lineages)
            scope = resolve_scope_ids(current_sessions, session_types, pick, duration, year=year)
            parts = [s for sid in scope if (s := current_sessions[sid]).session_type != "ag"]
            if len(parts) > 1:
                picked_parts = [str(s.name) for s in sorted(parts, key=lambda s: (str(s.start_date), int(s.cm_id)))]
            picked = {int(s.cm_id) for s in parts if _is_row_session(s)}
            if len(picked) > 1:
                availability = await self._availability_of_parts(
                    year, session_types, duration, picked, current_sessions
                )

        # PM-8 A: Today reads last year at the same registration day all year, never at its final. With
        # no anchor on either side there is no same day, so there is no comparison (PM-4 A: no substitute).
        anchor = await self._anchor(prior_year)
        cutoff = anchor + timedelta(days=point.prior_offset) if point is not None and anchor is not None else None
        if cutoff is None or anchor is None or point is None:
            return TodaySessionsResponse(
                year=year,
                prior_year=prior_year,
                rows=build_session_fill_rows(
                    availability=availability,
                    current_sessions=current_sessions,
                    goals=goals,
                    prior_sessions={},
                    prior_counts={},
                    matched={},
                ),
                limited_threshold=availability.limited_threshold,
                prior_unavailable_reason="no_registration_anchor",
                picked_parts=picked_parts,
            )

        dated = list(await self.repo.fetch_attendees_with_dates(prior_year, expand_person=True))
        if duration is not None:
            types = session_types if session_types is not None else list(DEFAULT_SUMMER_SESSION_TYPES)
            prior_scope = resolve_scope_ids(prior_sessions, types, duration=duration)
            rows = build_session_fill_rows(
                availability=availability,
                current_sessions=current_sessions,
                goals=goals,
                prior_sessions={},
                prior_counts={},
                matched={},
            )
            length = compare_length(
                year=year,
                duration=duration,
                current_sessions=current_sessions,
                current_scope=resolve_scope_ids(current_sessions, types, duration=duration),
                current_enrolled=sum(row.enrolled for row in rows),
                prior_sessions=prior_sessions,
                prior_scope=prior_scope,
                prior_enrolled=attendees_at_cutoff(dated, cutoff)[0],
            )
            return TodaySessionsResponse(
                year=year,
                prior_year=prior_year,
                rows=rows,
                limited_threshold=availability.limited_threshold,
                prior_basis="same_point",
                day_offset=point.day_offset,
                prior_day_offset=point.prior_offset,
                as_of_date=cutoff.isoformat(),
                pace_prior=build_pace_prior(dated, anchor, prior_scope) if length.missing_year is None else [],
                length=length,
            )
        shown = {s.session_cm_id for s in availability.sessions}
        matched, split_parts = pair_split_sessions(
            current_sessions,
            shown,
            match_prior_sessions(current_sessions, prior_sessions, lineages, year),
            lineages,
            year,
        )
        folds = fold_embedded_sessions(prior_sessions, matched_prior_ids(matched))
        splits: dict[int, Split] = {}
        if split_parts:
            enrolled = await self.repo.fetch_attendees_with_persons(year, status_filter="enrolled")
            splits = {
                lead: Split(
                    parts,
                    count_campers_once(enrolled, _with_ag(current_sessions, parts)),
                    part_hidden=not shown.issuperset(parts),
                )
                for lead, parts in split_parts.items()
            }
        # Last year's side of a split or a merge counts each camper once, on every session its row compares with.
        # Before the cutoff, so the row, the headline and Pace's curve all read a move between those sessions one way
        counted_once = splits.keys() | {sid for sid, ids in matched.items() if len(ids) > 1}
        each_session, _left = attendees_at_cutoff(dated, cutoff)
        prior_row_of = {
            sid: matched[row][0]
            for row in counted_once
            for sid in _with_ag(prior_sessions, [*matched[row], *_folded_into(matched[row], folds)])
        }
        dated = campers_once_per_row(dated, prior_row_of)
        prior_enrolled, _left = attendees_at_cutoff(dated, cutoff)
        prior_enrolled = placed_that_day(prior_enrolled, each_session, prior_row_of)

        rows = build_session_fill_rows(
            availability=availability,
            current_sessions=current_sessions,
            goals=goals,
            prior_sessions=prior_sessions,
            prior_counts=count_prior_by_session(prior_enrolled),
            matched=matched,
            splits=splits,
            own_counts=count_prior_by_session(counted_by_itself(each_session, prior_enrolled, prior_row_of)),
        )

        headline_prior: int | None = None
        # A pick counts every part: each one's match, a split's being on whichever part's row carries it
        lead_of = {sid: lead for lead, split in splits.items() for sid in split.parts}
        leads = {lead_of.get(sid, sid) for sid in picked}
        hosts = sorted({prior_sid for sid in leads for prior_sid in matched.get(sid, ())})
        folded = _folded_into(hosts, folds)
        if folded or leads & counted_once:
            # #51: the campers in the pick's sessions last year and those folded into them, once each
            headline_prior = count_campers_once(prior_enrolled, _with_ag(prior_sessions, [*hosts, *folded]))

        # This year's Pace line draws only the sessions in view, so a split with a part out of view stays out
        pace_matched = {sid: ids for sid, ids in matched.items() if sid not in splits or not splits[sid].part_hidden}
        pace_prior = build_pace_prior(
            dated, anchor, compared_prior_ids(availability, prior_sessions, pace_matched, folds)
        )
        return TodaySessionsResponse(
            year=year,
            prior_year=prior_year,
            rows=rows,
            limited_threshold=availability.limited_threshold,
            prior_basis="same_point",
            day_offset=point.day_offset,
            prior_day_offset=point.prior_offset,
            as_of_date=cutoff.isoformat(),
            headline_prior=headline_prior,
            picked_parts=picked_parts,
            pace_prior=pace_prior,
        )

    async def _anchor(self, year: int) -> date | None:
        try:
            return registration_anchor(await self.repo.fetch_registration_dates(year))
        except Exception:
            logger.warning("Failed to read the %d registration dates: no comparison", year, exc_info=True)
            return None

    async def recent_signups(
        self,
        year: int,
        session_types: list[str] | None,
        session_cm_id: int | None = None,
        duration: str | None = None,
        today: date | None = None,
    ) -> RecentSignupsResponse:
        camp_today = today if today is not None else get_camp_today()
        sessions, attendees, other_attendees, status_history = await asyncio.gather(
            self.repo.fetch_sessions(year, None),
            self.repo.fetch_attendees_with_persons(year, status_filter="enrolled"),
            self.repo.fetch_attendees_with_persons(year, status_filter=NOT_ENROLLED_STATUSES),
            self.repo.fetch_status_history(year),
        )
        # The pick is (year, session_cm_id): Today lists `year`'s sessions. Its lineage reaches every TLI part.
        pick = await load_session_pick(self.repo, year, session_cm_id)
        scope = resolve_scope_ids(sessions, session_types, pick, duration, year=year)
        summer = resolve_scope_ids(sessions, None)
        summer_attendees = [
            a for a in attendees if _as_int(getattr(get_session_from_expand(a), "cm_id", None)) in summer
        ]
        lines, enrollments = build_recent_lines(summer_attendees, sessions, camp_today, in_scope=scope)
        return RecentSignupsResponse(
            year=year,
            since=(camp_today - timedelta(days=RECENT_DAYS - 1)).isoformat(),
            today=camp_today.isoformat(),
            lines=lines,
            enrollments=enrollments,
            waitlist_joins=count_waitlist_joins(
                status_history, camp_today, attendees=[*attendees, *other_attendees], in_scope=scope
            ),
        )
