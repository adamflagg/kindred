"""Session metrics utilities for summer program calculations.

This module provides shared constants and functions for computing
summer enrollment metrics across registration and retention services.
"""

from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import datetime
from typing import Any, Literal, get_args

from bunking.session_lineage import TARGET_ROLES, SessionLineages

# Session types for UI display: session dropdowns, session breakdown charts
# These are sessions that appear in user-facing session selection.
#
# Includes:
# - main: Standard sessions (Session 1, 2, 3, 4)
# - embedded: Standalone partial sessions (2a, 2b, 3a, etc.)
# - ag: All-Gender sessions (displayed merged into parent main session)
# - quest: Quest adventure programs (child-oriented, shown in metrics/camper views)
# - scit: SCIT teen program — display-eligible for breakdown rows
# - tli: Teen Leadership Initiative — display-eligible for breakdown rows
#
# Note: teens (scit/tli) are always summer-window-gated at filter time via
# resolve_cohort_session_ids, which runs the SUMMER_TEEN_TYPES branch BEFORE
# the DISPLAY membership check — so adding teens here does NOT bypass the gate.
#
# Excludes:
# - family: Family Camp — a separate program, never part of summer metrics in either
#   direction (#2435 reverted by #2455). Not "adult-focused": its enrollment rows are
#   overwhelmingly children; the separation is about program, not age.
DISPLAY_SESSION_TYPES = ("main", "embedded", "ag", "quest", "scit", "tli")

# Default cohort for endpoints that scope to summer when the client sends no
# session_types (param-less / direct API calls). The UI always sends an explicit
# set, so teens are reached via the picker, not this default.
DEFAULT_SUMMER_SESSION_TYPES = ("main", "embedded", "ag", "quest")

# Session types that have cabin/bunk assignments relevant to the heatmap.
# Used for filtering _build_session_bunk_breakdown to prevent family camp,
# quest, scit, and tli sessions from appearing in the bunk heatmap.
#
# Includes:
# - main: Standard sessions (Session 1, 2, 3, 4) with B-*/G-* bunks
# - embedded: Standalone partial sessions (2a, 2b, 3a, etc.)
# - ag: All-Gender sessions with AG-* bunks
#
# Excludes:
# - quest: Adventure program (no traditional cabin bunking)
# - family: Family Camp (same bunk names, but a separate program)
# - scit: SCIT teen program (different program)
# - tli: Teen Leadership Initiative
BUNK_SESSION_TYPES = ("main", "embedded", "ag")

# The session types a session length counts, on every page and in every season (owner, 2026-12-22): At Camp's. Quests and
# teen programs have no length. The rule may change later: change it here and in LENGTH_SESSION_TYPES in
# frontend/src/utils/sessionTypePredicates.ts, which a test holds equal, and every length follows.
LENGTH_SESSION_TYPES = ("main", "embedded", "ag")

# The session lengths, shortest first (get_session_length_category has the days). The `duration` filter of every summer
# metrics endpoint takes one or several. Kept matched with DURATION_CATEGORIES in frontend/src/utils/sessionUtils.ts by a test.
SessionLength = Literal["1-week", "2-week", "2.5-week", "3-week", "4-week+"]
DURATION_DESCRIPTION = f"Filter by session length ({', '.join(get_args(SessionLength))}); repeat it for several"
WHOLE_TYPES_DESCRIPTION = (
    "Beside session_cm_id: comma-separated session types picked whole, each with every session it ran in either season"
)

# Canonical sort order for session length categories.
# Used wherever length categories need consistent ordering.
SESSION_LENGTH_ORDER: dict[str, int] = {length: i for i, length in enumerate((*get_args(SessionLength), "unknown"))}

# Non-teen summer types that count UNCONDITIONALLY toward a camper's First Summer
# Year (computed from history). Quest is included to match CampMinder's
# years_at_camp, which "Summers at Camp" reads directly (decision 36).
#
# Includes:
# - main: Standard sessions (Session 1, 2, 3, 4)
# - embedded: Standalone partial sessions (2a, 2b, 3a, etc.)
# - ag: All-Gender sessions
# - quest: Quest adventure programs (child-oriented, counts toward years at camp)
#
# Excludes:
# - family: Family Camp (a separate program, not summer) — never counts
# NOTE: SCIT/TLI are intentionally NOT in this tuple, but they DO count toward
# the First Summer Year when within the summer window — admitted separately (with
# a window gate the tuple can't express) in compute_first_summer_years(), per
# #1599. CampMinder's years_at_camp counts teen years, and this mirrors it.
SUMMER_PROGRAM_SESSION_TYPES = ("main", "embedded", "ag", "quest")

# Summer teen programs: SCIT (CIT+SIT) and TLI. NOT a default-included cohort —
# surfaced only when explicitly selected, and always summer-window-gated to
# exclude off-season noise (fall Family-Camp CIT, Aug->May Teen Interns, Feb city trip).
SUMMER_TEEN_TYPES = ("scit", "tli")

# Kindred's attendance history starts with the 2017 summer. First Summer Year's
# earliest bucket therefore means "2017 or earlier" (epic #3207 decision 36b),
# and compute_first_summer_years() folds any earlier year into it.
FIRST_HISTORY_SUMMER = 2017

# The camper journey's curated session types: summer + teen + family + adult
# (kindred#2776 moved the journey merge server-side). The client's
# `CAMPER_JOURNEY_TYPES` (`frontend/src/utils/sessionTypePredicates.ts`) is the
# same set, still read by the Siblings panel; a test holds the two equal. Family
# joined in #2113 -- hiding it hid nearly half of enrolled attendance -- adult
# programs in 2026-09, and family_adult (Adult Reg, kindred#3213) with the 2027
# season. bmitzvah/hebrew/school/teen/other stay out.
CAMPER_JOURNEY_SESSION_TYPES = ("main", "embedded", "ag", "quest", "scit", "tli", "family", "family_adult", "adult")

# Display labels for the merged teen rows (one row per teen session_type),
# shared by the forecast and availability services.
TEEN_DISPLAY_NAMES: dict[str, str] = {"scit": "SCIT", "tli": "TLI"}

# Per-teen-type config rows are STORED with config_key "type_<name>" (underscore)
# but looked up in-memory under "type:<name>" (colon). Keep both encodings here so
# the storage<->lookup translation lives in one place across services/repos.
TEEN_CONFIG_KEY_DB_PREFIX = "type_"


def teen_display_name(teen_type: str) -> str:
    """Display label for a teen row, falling back to the upper-cased type."""
    return TEEN_DISPLAY_NAMES.get(teen_type, teen_type.upper())


def teen_config_key(teen_type: str) -> str:
    """In-memory config-dict key for a teen type (e.g. 'scit' -> 'type:scit')."""
    return f"type:{teen_type}"


def parse_teen_config_key(db_config_key: str) -> str | None:
    """Map a stored 'type_<name>' config_key to its in-memory 'type:<name>' form.

    Returns None when the key is not a teen-type config key (or carries no name),
    so callers can fall through to their other key-shape handling.
    """
    if not db_config_key.startswith(TEEN_CONFIG_KEY_DB_PREFIX):
        return None
    name = db_config_key[len(TEEN_CONFIG_KEY_DB_PREFIX) :]
    return teen_config_key(name) if name else None


def get_summer_window(sessions: dict[int, Any]) -> tuple[str, str] | None:
    """Return (earliest main start_date, latest main end_date) as YYYY-MM-DD, or None.

    Defines the per-year "summer" span from the main camp sessions, used to gate
    which scit/tli sessions count as summer teen programs. Every main session on file
    dates it, a cancelled one included (``season_sessions.running_sessions``).
    """
    for s in sessions.values():
        if isinstance(window := getattr(s, "summer_window", None), tuple):
            return window
    starts: list[str] = []
    ends: list[str] = []
    for s in sessions.values():
        if getattr(s, "session_type", None) != "main":
            continue
        start = getattr(s, "start_date", None)
        end = getattr(s, "end_date", None)
        if start and end:
            starts.append(str(start)[:10])
            ends.append(str(end)[:10])
    if not starts or not ends:
        return None
    return (min(starts), max(ends))


def is_summer_teen_session(session: Any, window: tuple[str, str] | None) -> bool:
    """True iff session is a teen type (scit/tli) AND its dates overlap the summer window."""
    if getattr(session, "session_type", None) not in SUMMER_TEEN_TYPES:
        return False
    if window is None:
        return False
    start = getattr(session, "start_date", None)
    end = getattr(session, "end_date", None)
    if not start or not end:
        return False
    win_start, win_end = window
    s_start, s_end = str(start)[:10], str(end)[:10]
    # Overlap: session starts on/before window end AND ends on/after window start.
    return s_start <= win_end and s_end >= win_start


def resolve_cohort_session_ids(sessions: dict[int, Any], requested_types: list[str] | None) -> set[int]:
    """Resolve requested session types to valid session cm_ids for a year.

    Non-teen types pass on type membership alone. Teen types (scit/tli) are
    additionally summer-window-gated via is_summer_teen_session so off-season
    rows (fall Family-Camp CIT, year-long Teen Interns, Feb city trip) are excluded.
    requested_types=None means "all summer cohorts" (non-teen displayable + gated teens).
    """
    window = get_summer_window(sessions)
    result: set[int] = set()
    for cm_id, s in sessions.items():
        stype = getattr(s, "session_type", None)
        if requested_types is not None and stype not in requested_types:
            continue
        if stype in SUMMER_TEEN_TYPES:
            if not is_summer_teen_session(s, window):
                continue
        elif requested_types is None and stype not in DISPLAY_SESSION_TYPES:
            # "all summer" only spans displayable summer types + gated teens
            continue
        result.add(int(cm_id))
    return result


# Session types a session pick can resolve to across years. AG is never a target:
# an AG cabin is reached through its parent (the AG fold), and its name carries a
# grade band that changes from year to year.
_MATCHABLE_SESSION_TYPES = tuple(t for t in DISPLAY_SESSION_TYPES if t != "ag")


@dataclass(frozen=True)
class SessionPick:
    """A session picked on a summer metrics page: the season whose list it was picked from, and its cm_id.

    CampMinder reuses ids across seasons, so a bare id is ambiguous: ``(year, cm_id)`` names one session. The
    lineage resolver answers "the same session" in every other season (``docs/reference/session-lineages.md``).
    A page's own pick is a ``Picked``; its ``each_session`` gives these.
    """

    year: int
    cm_id: int
    lineages: SessionLineages


@dataclass(frozen=True, init=False)
class Picked:
    """What is picked on an Analytics page: sessions, session lengths, or nothing (every session in view).

    Several at once are one total, each camper counted once. Every Analytics answer takes this one value, read from its
    address by ``api.utils.validators.read_picked``. Which sessions it counts in a season is worked out in
    ``api/services/season_pairing.py`` alone (``scope_across_seasons``, ``picked_in_its_season``). Each part is kept in
    one order and once, so the order of ticking makes no other answer.
    """

    sessions: tuple[int, ...]
    lengths: tuple[SessionLength, ...]
    """Never together with ``sessions``."""
    picked_in: int | None
    """The season whose list ``sessions`` were picked from. None: the season the page shows (``made_in``)."""
    all_parts: bool
    """Overview, Today and Geo: a picked session that runs in parts counts every part, not itself alone."""
    kinds: tuple[str, ...]
    """The session types picked whole beside ``sessions``: every session of theirs, in every season. A teen program
    (SCIT, TLI) is one. With no session picked, the page's own session types already say it."""

    def __init__(
        self,
        sessions: int | Iterable[int] | None = None,
        lengths: SessionLength | Iterable[SessionLength] | None = None,
        picked_in: int | None = None,
        all_parts: bool = False,
        kinds: Iterable[str] = (),
    ) -> None:
        def keep(field: str, value: object) -> None:
            object.__setattr__(self, field, value)

        keep("sessions", tuple(sorted({sessions} if isinstance(sessions, int) else set(sessions or ()))))
        names = {lengths} if isinstance(lengths, str) else set(lengths or ())
        keep(
            "lengths", tuple(sorted(names, key=lambda name: SESSION_LENGTH_ORDER.get(name, len(SESSION_LENGTH_ORDER))))
        )
        keep("picked_in", picked_in)
        keep("all_parts", all_parts)
        keep("kinds", tuple(sorted(set(kinds))))

    @property
    def one_session(self) -> bool:
        """One session and nothing beside it."""
        return len(self.sessions) == 1 and not self.kinds

    def made_in(self, year: int) -> Picked:
        """The same pick, made in ``year`` unless the page said another season."""
        if not self.sessions or self.picked_in is not None:
            return self
        return replace(self, picked_in=year)

    def from_another_season(self, year: int) -> bool:
        """Sessions picked in another season than ``year``: their ids mean nothing there, only what they compare with."""
        return bool(self.sessions) and self.picked_in is not None and self.picked_in != year

    def each_session(self, lineages: SessionLineages | None) -> list[SessionPick]:
        """The picked sessions, each with the resolver that finds it in other seasons; none when no session is picked."""
        if not self.sessions:
            return []
        if self.picked_in is None or lineages is None:
            raise ValueError("Picked sessions are read with their season (made_in) and the session lineages")
        return [SessionPick(year=self.picked_in, cm_id=cm_id, lineages=lineages) for cm_id in self.sessions]


def match_lineage_in_year(sessions: Mapping[int, Any], pick: SessionPick, year: int) -> set[int]:
    """The cm_ids in ``year``'s ``sessions`` that are the picked session; empty when there is none.

    ``same_session_in`` gives every member/part of the pick's lineage at position ``year``, so a pick of one part (or
    of a season's single session) reaches every part at that position: "TLI is one program" (2026-10-14 ruling).
    A placeholder or duplicate pick, and a pick that is not a live session of its own season, match nothing. Only the
    summer types a pick can match are kept (AG rides with its parent, see ``resolve_scope_ids``).

    Summer metrics count by CampMinder season, so a match is kept only when it is FILED in ``year``. The resolver
    returns sessions by lineage position, which differs from the filed year only through ``lineage_season``, and
    that is used for the winter retreat alone (type ``teen``, which is not a summer type and cannot be picked on
    these pages). The check keeps a neighbouring season's session out even if that ever changes.
    """
    matched: set[int] = set()
    for session in pick.lineages.same_session_in(pick.year, pick.cm_id, year):
        cm_id = int(session.cm_id)
        if int(session.year) != year:
            continue
        target = sessions.get(cm_id)
        if target is not None and getattr(target, "session_type", None) in _MATCHABLE_SESSION_TYPES:
            matched.add(cm_id)
    return matched


def match_with_cabins(sessions: Mapping[int, Any], pick: SessionPick, year: int) -> set[int]:
    """The picked session in ``year`` (:func:`match_lineage_in_year`) and each match's all-gender cabins.

    An all-gender cabin is part of its session. An embedded session is a session of its own, so it stays out.
    """
    matched = match_lineage_in_year(sessions, pick, year)
    return matched.union(*(find_ag_sessions_for_parent(dict(sessions), cm_id) for cm_id in matched))


def resolve_scope_ids(
    sessions: Mapping[int, Any],
    session_types: Sequence[str] | None,
    pick: SessionPick | None = None,
    lengths: Collection[str] = (),
    *,
    year: int | None = None,
) -> set[int]:
    """The session cm_ids a summer metric counts for one year: the one session resolver.

    Every summer metrics service scopes through this, so one session reads the
    same on every page (#3208):

    1. Type membership, restricted to ``DISPLAY_SESSION_TYPES`` (Family Camp and
       other non-summer programs never enter), with the teen summer window
       applied to SCIT/TLI (``resolve_cohort_session_ids``).
    2. The session lengths, when given.
    3. A picked session, when given: "the same session" in this year by its
       lineage, plus each match's AG cabins (:func:`match_with_cabins`). No
       match means an empty scope, never the whole year.

    Args:
        sessions: ALL of the year's sessions keyed by cm_id. Must include the
            ``main`` sessions, which define the teen summer window.
        session_types: Requested types; None means all summer.
        pick: Optional picked session (its own season and cm_id, with the resolver).
        lengths: Session lengths ("1-week", ...) to keep; none keeps every session.
        year: The season ``sessions`` belong to. Required with ``pick``.
    """
    if session_types is None:
        scope = resolve_cohort_session_ids(dict(sessions), None)
    else:
        summer_types = [t for t in session_types if t in DISPLAY_SESSION_TYPES]
        if not summer_types:
            return set()
        scope = resolve_cohort_session_ids(dict(sessions), summer_types)

    if lengths:
        scope &= resolve_duration_sessions(dict(sessions), lengths)

    if pick is not None:
        if year is None:
            raise ValueError("resolve_scope_ids needs the year it reads when a session is picked")
        scope &= match_with_cabins(sessions, pick, year)

    return scope


def newest_year_with_sessions(sessions_by_year: Mapping[int, Mapping[int, Any]], cm_ids: Collection[int]) -> int | None:
    """The newest season in ``sessions_by_year`` that holds most of ``cm_ids``, None when none holds any.

    For an endpoint that reads a span of seasons ending at the viewed one (Trends, Retention trends): the picker lists
    the viewed season, so the newest season holding the ids is the one they were picked in.
    """
    held = {year: sum(cm_id in sessions for cm_id in cm_ids) for year, sessions in sessions_by_year.items()}
    return max((year for year in held if held[year]), key=lambda year: (held[year], year), default=None)


async def fetch_summer_windows(repo: Any, years: Iterable[int]) -> dict[int, tuple[str, str] | None]:
    """Each year's summer window, for compute_first_summer_years. The teen sessions are read along: in a year whose
    every main session was cancelled, only they can say when its summer was (``season_sessions.running_sessions``)."""
    windows: dict[int, tuple[str, str] | None] = {}
    for year in sorted(set(years)):
        windows[year] = get_summer_window(await repo.fetch_sessions(year, ["main", *SUMMER_TEEN_TYPES]))
    return windows


def get_session_from_expand(record: Any) -> Any:
    """Extract session from a record's PocketBase expand dict.

    Handles both dict-style and object-style expand attributes.

    Args:
        record: A PocketBase record with an expand attribute.

    Returns:
        The session object, or None if not found.
    """
    expand = getattr(record, "expand", {}) or {}
    if isinstance(expand, dict):
        return expand.get("session")
    return getattr(expand, "session", None)


def get_person_from_expand(record: Any) -> Any:
    """Extract person from a record's PocketBase expand dict.

    Handles both dict-style and object-style expand attributes.

    Args:
        record: A PocketBase record with an expand attribute.

    Returns:
        The person object, or None if not found.
    """
    expand = getattr(record, "expand", {}) or {}
    if isinstance(expand, dict):
        return expand.get("person")
    return getattr(expand, "person", None)


def get_bunk_from_expand(record: Any) -> Any:
    """Extract bunk from a record's PocketBase expand dict.

    Symmetric to get_person_from_expand — handles both dict-style and
    object-style expand attributes.

    Args:
        record: A PocketBase record with an expand attribute.

    Returns:
        The bunk object, or None if not found.
    """
    expand = getattr(record, "expand", {}) or {}
    if isinstance(expand, dict):
        return expand.get("bunk")
    return getattr(expand, "bunk", None)


def build_ag_parent_map(sessions: dict[int, Any]) -> dict[int, int]:
    """Build mapping from AG session cm_ids to their parent main session cm_ids.

    Args:
        sessions: Dictionary mapping session cm_id to session record.

    Returns:
        Dictionary mapping AG session cm_id to parent session cm_id.
    """
    ag_parent_map: dict[int, int] = {}
    for sid, session in sessions.items():
        if getattr(session, "session_type", None) == "ag":
            parent_id = getattr(session, "parent_id", None)
            if parent_id:
                ag_parent_map[int(sid)] = int(parent_id)
    return ag_parent_map


def lineage_row_map(sessions: Mapping[int, Any], lineages: SessionLineages | None, year: int) -> dict[int, int]:
    """Session cm_id -> the cm_id of the by-session row it counts on, for ``year``'s in-scope ``sessions``.

    A by-session breakdown counts each person once per row, and a row is one program: the parts of a program
    (``year``'s sessions of one lineage at one position, "TLI is one program", 2026-10-14) share a row, and an AG
    cabin sits on its parent's row. So a person cancelled from two parts, or from an AG cabin and its parent, is one
    person on that row. The row keeps the id of the part the program carries into the season before or after, else
    the lowest id. Only ids that move are listed, as in :func:`build_ag_parent_map`; with no ``lineages`` only AG
    cabins move.
    """
    row_of: dict[int, int] = {}
    if lineages is not None:
        for sid in sorted(sessions):
            if sid in row_of or getattr(sessions[sid], "session_type", None) == "ag":
                continue
            lineage = lineages.lineage_of(year, int(sid))
            if lineage is None or lineage.role not in TARGET_ROLES:
                continue
            group = {
                int(s.cm_id)
                for s in lineages.same_session_in(year, int(sid), lineage.position)
                if int(s.year) == year and int(s.cm_id) in sessions
            } | {int(sid)}
            if len(group) < 2:
                continue

            def carried_on(cm_id: int, key: str = lineage.key) -> bool:
                for season in (year - 1, year + 1):
                    other = lineages.lineage_of(season, cm_id)
                    if other is not None and other.key == key and other.role in TARGET_ROLES:
                        return True
                return False

            kept = [cm_id for cm_id in group if carried_on(cm_id)]
            row = min(kept) if kept else min(group)
            for cm_id in group:
                row_of[cm_id] = row
    moved = {sid: row for sid, row in row_of.items() if sid != row}
    for ag_sid, parent in build_ag_parent_map(dict(sessions)).items():
        moved[ag_sid] = moved.get(parent, parent)
    return moved


def find_ag_sessions_for_parent(sessions: dict[int, Any], session_cm_id: int | None) -> set[int]:
    """Find AG sessions that belong to a parent session.

    Args:
        sessions: Dictionary of sessions by cm_id.
        session_cm_id: The parent session cm_id to find AG children for.

    Returns:
        Set of AG session cm_ids that have the given parent.
    """
    if session_cm_id is None:
        return set()

    ag_session_ids: set[int] = set()
    for sid, session in sessions.items():
        if getattr(session, "session_type", None) == "ag":
            parent_id = getattr(session, "parent_id", None)
            if parent_id == session_cm_id:
                ag_session_ids.add(sid)
    return ag_session_ids


def filter_attendees_by_session(
    attendees: list[Any],
    session_types: list[str] | None,
    session_cm_id: int | None = None,
    ag_session_ids: set[int] | None = None,
    session_cm_ids: set[int] | None = None,
) -> list[Any]:
    """Filter attendees by session type and/or session cm_id.

    Args:
        attendees: List of attendee records with session expand.
        session_types: Session types to include (None = all).
        session_cm_id: Specific session to filter to (None = all).
        ag_session_ids: AG sessions that belong to the parent session.
        session_cm_ids: Optional set of session cm_ids to restrict to. Carries
            whatever gate the caller computed -- the summer-window cohort from
            resolve_cohort_session_ids, a duration filter from
            resolve_duration_sessions, or their intersection. AG children of
            matching sessions are also allowed through.

    Returns:
        Filtered list of attendees.
    """
    if ag_session_ids is None:
        ag_session_ids = set()

    filtered = []
    for a in attendees:
        session = get_session_from_expand(a)
        if not session:
            continue

        session_type = getattr(session, "session_type", None)
        attendee_session_cm_id = getattr(session, "cm_id", None)

        # Apply session type filter
        if session_types and session_type not in session_types:
            continue

        # Apply session_cm_id filter if specified
        if session_cm_id is not None:
            if attendee_session_cm_id != session_cm_id and attendee_session_cm_id not in ag_session_ids:
                continue

        # Apply multi-session filter (duration groups) — allow AG children through
        if session_cm_ids is not None:
            if attendee_session_cm_id not in session_cm_ids and attendee_session_cm_id not in ag_session_ids:
                continue

        filtered.append(a)
    return filtered


def get_session_length_category(start_date: str, end_date: str) -> str:
    """Calculate session length category from actual dates.

    Categories:
    - 1-week: 1-7 days
    - 2-week: 8-14 days
    - 2.5-week: 15-18 days
    - 3-week: 19-21 days
    - 4-week+: 22+ days
    - unknown: missing or invalid dates
    """
    from api.services.reconstruction import (  # noqa: PLC0415 - circular: reconstruction imports session_metrics at top-level
        parse_date_only,
    )

    if not start_date or not end_date:
        return "unknown"

    try:
        start_str = parse_date_only(start_date)
        end_str = parse_date_only(end_date)

        start = datetime.strptime(start_str, "%Y-%m-%d")
        end = datetime.strptime(end_str, "%Y-%m-%d")
        days = (end - start).days + 1

        if days <= 7:
            return "1-week"
        elif days <= 14:
            return "2-week"
        elif days <= 18:
            return "2.5-week"
        elif days <= 21:
            return "3-week"
        else:
            return "4-week+"
    except ValueError, AttributeError:
        return "unknown"


def session_length(session: Any, sessions: Mapping[int, Any] | None = None) -> str | None:
    """The length a session counts under; None for a type that has no length (``LENGTH_SESSION_TYPES``).

    With ``sessions``, an all-gender cabin has its session's length, whatever its own dates.
    """
    if sessions is not None and getattr(session, "session_type", None) == "ag":
        parent_id = getattr(session, "parent_id", None)
        session = sessions.get(int(parent_id), session) if parent_id else session
    if getattr(session, "session_type", None) not in LENGTH_SESSION_TYPES:
        return None
    return _length_by_dates(session)


def _length_by_dates(session: Any) -> str:
    return get_session_length_category(
        str(getattr(session, "start_date", "") or ""), str(getattr(session, "end_date", "") or "")
    )


def teen_sessions_as_long_as(sessions: Mapping[int, Any], lengths: Collection[str]) -> set[int]:
    """The summer teen sessions that run as long as one of ``lengths``, which no length counts, so a page can say so."""
    teens = resolve_cohort_session_ids(dict(sessions), list(SUMMER_TEEN_TYPES))
    return {sid for sid in teens if _length_by_dates(sessions[sid]) in lengths}


def resolve_duration_sessions(sessions: Mapping[int, Any], lengths: Collection[str]) -> set[int]:
    """The cm_ids of the sessions as long as one of ``lengths``: camp sessions only (``session_length``)."""
    return {int(sid) for sid, session in sessions.items() if session_length(session) in lengths}


def _summer_record_year(record: Any, session: Any | None) -> int | None:
    """Year a record belongs to: the record's ``year`` if set, else the session's start year."""
    record_year = getattr(record, "year", None)
    if record_year:
        return int(record_year)
    if session is not None:
        start_date = getattr(session, "start_date", None)
        if start_date:
            try:
                return int(str(start_date).split("-")[0])
            except ValueError, IndexError:
                return None
    return None


def compute_first_summer_years(
    enrollment_history: list[Any],
    person_ids: set[int],
    *,
    summer_windows: Mapping[int, tuple[str, str] | None] | None = None,
) -> dict[int, int]:
    """Each person's First Summer Year, read from enrolled attendance history.

    Shared by registration, retention, trends and the drill-downs. "Summers at
    Camp" is NOT computed here: it is CampMinder's ``persons.years_at_camp`` for
    the viewed season (epic #3207 decision 36), because history starts in
    ``FIRST_HISTORY_SUMMER`` and undercounts anyone who came before it.

    The first year is the earliest year with a summer enrollment. Non-teen summer
    types (``SUMMER_PROGRAM_SESSION_TYPES``) always count; SCIT/TLI count too,
    but only when the session falls inside that year's summer window (#1599) — so
    off-season teen sessions (fall Family-Camp CIT, Feb city trip) never set it.
    Each year's window is derived from that year's ``main`` sessions present in
    the history; if a year's window can't be derived, its teen sessions are
    conservatively excluded.

    A first year before ``FIRST_HISTORY_SUMMER`` folds into it, so the earliest
    bucket means "2017 or earlier" (decision 36b) whatever older rows a sync
    brings in.

    Pass ``summer_windows`` (from :func:`fetch_summer_windows`) wherever the
    cohort can be teen-only. A teen's history holds no ``main`` rows in the years
    they attended only SCIT/TLI, so a window derived from the history alone is
    missing for exactly those years (#3208 row 8). A year present in
    ``summer_windows`` always uses the supplied window; other years fall back to
    the history-derived one.

    Args:
        enrollment_history: List of attendee records with session expansion.
        person_ids: Set of person IDs to compute it for.
        summer_windows: Optional year -> (start, end) summer window, taken from
            each year's ``main`` sessions.

    Returns:
        person_id -> first summer year, for every person with a summer enrollment.
    """
    # Pass 1: derive each year's summer window from that year's main sessions.
    main_sessions_by_year: dict[int, dict[int, Any]] = {}
    for record in enrollment_history:
        session = get_session_from_expand(record)
        if not session or getattr(session, "session_type", None) != "main":
            continue
        year = _summer_record_year(record, session)
        if year is None:
            continue
        cm_id = getattr(session, "cm_id", None)
        key = int(cm_id) if cm_id is not None else id(session)
        main_sessions_by_year.setdefault(year, {})[key] = session
    summer_window_by_year: dict[int, tuple[str, str] | None] = {
        year: get_summer_window(sessions) for year, sessions in main_sessions_by_year.items()
    }
    if summer_windows:
        summer_window_by_year.update(summer_windows)

    # Pass 2: group qualifying records by person. Non-teen summer types count
    # unconditionally; teen types (SCIT/TLI) are summer-window-gated.
    by_person: dict[int, list[Any]] = {}
    for record in enrollment_history:
        pid = getattr(record, "person_id", None)
        if pid is None or pid not in person_ids:
            continue

        session = get_session_from_expand(record)
        if not session:
            continue

        session_type = getattr(session, "session_type", None)
        if session_type in SUMMER_PROGRAM_SESSION_TYPES:
            pass
        elif session_type in SUMMER_TEEN_TYPES:
            year = _summer_record_year(record, session)
            window = summer_window_by_year.get(year) if year is not None else None
            if not is_summer_teen_session(session, window):
                continue
        else:
            continue

        by_person.setdefault(pid, []).append(record)

    first_year_by_person: dict[int, int] = {}
    for pid, records in by_person.items():
        years = {y for r in records if (y := _summer_record_year(r, get_session_from_expand(r))) is not None}
        if years:
            first_year_by_person[pid] = max(min(years), FIRST_HISTORY_SUMMER)
    return first_year_by_person
