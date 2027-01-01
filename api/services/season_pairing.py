"""What a session this year compares with in an earlier season: the one rule Analytics Today and Forecast share.

A session's figure in an earlier season (``prior_figure_for_session``) is:

- its match by session lineage (``match_prior_sessions``: a kept id, or a row in the lineage table for a renamed one;
  ``docs/reference/session-lineages.md``), with its all-gender cabins. Teen programs (SCIT, TLI) match by program;
- plus ruling #15's "embedded add": an embedded session of that season with no match this year is added to the main
  session whose dates contain it (``fold_embedded_sessions``), with its own cabins. The figure carries its breakdown
  (``prior_breakdown``, #50).

A split (several sessions this year continue one) compares as one program on one part's row
(``pair_split_sessions``), and a camper in two sessions a split or a merge links counts once on that row
(``campers_once_per_row``). ``pair_season`` and ``read_season`` put these together for one earlier season: Today reads
last season with them, Forecast the last two. Velocity and Trends > Cancellations read their session rows from the same
pairing.

What a page has picked is one value (``Picked``), and the sessions it counts are worked out here alone. A picked session
reads the same sessions of an earlier season, as one count (``pick_in_season``). ``scope_across_seasons`` gives any
season's sessions by the pick's lineage. The pages that list the picked session itself read ``picked_in_its_season`` for
its own season (``read_picked_sessions`` is Overview's, Geo's and their lists' reading, for any season).

A session cancelled in one season leaves the other one's match in no comparison (``left_out``): out of last year's figure,
and this year's out of the change. ``pair_season`` and ``scope_across_seasons`` apply it, and nothing else decides it.

With a session length instead (``compare_length``, and Forecast's length table), every session of that length counts
under its own length, whatever its lineage: nothing is matched and nothing is added to another session.
"""

from __future__ import annotations

from collections.abc import Callable, Collection, Container, Iterable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import date
from functools import partial
from typing import Any, Literal

from api.schemas.not_compared import ApartSession, SeasonsNotCompared
from api.schemas.today import AddedInPart, TodayLengthComparison, TodayPriorPart
from api.services.reconstruction import get_enrollment_date, people_once
from api.services.session_lineage_loader import load_lineages_if_picked
from api.utils.cancelled import is_cancelled
from api.utils.retired import is_retired
from api.utils.session_metrics import (
    DISPLAY_SESSION_TYPES,
    SUMMER_TEEN_TYPES,
    Picked,
    SessionLength,
    SessionPick,
    get_person_from_expand,
    get_session_from_expand,
    lineage_row_map,
    match_lineage_in_year,
    resolve_cohort_session_ids,
    resolve_scope_ids,
    session_length,
    teen_display_name,
    teen_sessions_as_long_as,
)
from bunking.session_lineage import FOLD_TYPES, TYPED_PROGRAMS, SessionLineages

# The breakdown line that takes off campers who held more than one of the sessions it lists
REPEATS_NAME = "in more than one"

# A prior count's gender key: the two cabin genders, or "" for anyone else.
_GENDERS = {"F": "F", "M": "M"}


def is_row_session(session: Any) -> bool:
    """A session that is its own Session fill row: summer, not an AG cabin, not a teen program."""
    stype = getattr(session, "session_type", "")
    return stype in DISPLAY_SESSION_TYPES and stype != "ag" and stype not in SUMMER_TEEN_TYPES


def match_prior_sessions(
    current: Mapping[int, Any],
    prior_all: Mapping[int, Any],
    lineages: SessionLineages,
    year: int,
    prior_year: int | None = None,
) -> dict[int, tuple[int, ...]]:
    """This year's (``year``'s) row sessions → their sessions last year (ruling #15), by session lineage.
    ``prior_year`` reads another earlier season the same way (Forecast's "2yr Prior").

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
        if not is_row_session(session):
            continue
        prior_ids = match_lineage_in_year(
            prior_all,
            SessionPick(year=year, cm_id=int(sid), lineages=lineages),
            year - 1 if prior_year is None else prior_year,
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
    rows = {int(sid): s for sid, s in current.items() if is_row_session(s)}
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


def split_partners(splits: Mapping[int, Sequence[int]], sid: int, sessions: Mapping[int, Any]) -> list[str] | None:
    """The names a part of a split shows: the other parts on the row that carries the comparison (``splits``' key), and
    that row's own on the rest. None for any other session."""
    for lead, parts in splits.items():
        if sid in parts:
            others = [p for p in parts if p != lead] if sid == lead else [lead]
            return [str(getattr(sessions.get(p), "name", "") or "") for p in others]
    return None


def split_lead_length(splits: Mapping[int, Sequence[int]], sid: int, sessions: Mapping[int, Any]) -> str | None:
    """For a part of a split compared on another row: the length of that row's session, which a length pick can leave
    out of view. None for any other session, and where that session has no dates to read."""
    lead = next((lead for lead, parts in splits.items() if sid in parts and sid != lead), None)
    session = sessions.get(lead) if lead is not None else None
    length = None if session is None else session_length(session)
    return None if length == "unknown" else length


def matched_prior_ids(matched: Mapping[int, Sequence[int]]) -> set[int]:
    """Every prior-year session some row matched."""
    return {prior_sid for prior_ids in matched.values() for prior_sid in prior_ids}


def folded_into(prior_ids: Sequence[int], folds: Mapping[int, list[int]]) -> list[int]:
    return [sid for host in prior_ids for sid in folds.get(host, [])]


def ag_children(sessions: Mapping[int, Any], parent_cm_id: int) -> list[int]:
    return [
        int(sid)
        for sid, s in sessions.items()
        if getattr(s, "session_type", "") == "ag" and as_int(getattr(s, "parent_id", None)) == parent_cm_id
    ]


def as_int(value: Any) -> int | None:
    try:
        return int(value) if value not in (None, "") else None
    except TypeError, ValueError:
        return None


def own_count(counts: Mapping[tuple[int, str], int], sid: int, gender: str | None = None) -> int:
    """One session's own campers in ``count_prior_by_session``'s counts."""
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


def _filed_program(program: str, year: int, lineages: SessionLineages) -> list[Any]:
    """A program matched by its type (SCIT, TLI, Hebrew) in ``year``, cancelled sessions included."""
    filed = _filed(year, lineages)
    return [filed[sid] for sid in resolve_cohort_session_ids(filed, [program])]


def match_in(year: int, sid: int, session: Any, other_year: int, lineages: SessionLineages) -> list[Any]:
    """What a session of ``year`` is in ``other_year``, cancelled or not: by its lineage's own season, so a winter filed
    a year late finds the right one, or by program."""
    kind = getattr(session, "session_type", "")
    if kind in SUMMER_TEEN_TYPES or kind in TYPED_PROGRAMS:
        return _filed_program(kind, other_year, lineages)
    lineage = lineages.lineage_of(year, sid)
    return [] if lineage is None else lineages.same_session_in(year, sid, lineage.position + other_year - year)


def left_out(season: Mapping[int, Any], year: int, other_year: int, lineages: SessionLineages) -> dict[int, int]:
    """THE rule for a cancelled session's match: the sessions of ``season`` (the whole of ``year``, which holds no
    cancelled one itself) that are not compared with ``other_year``, because every match they have there was cancelled.
    Each one → the session it goes with, itself for the match's own.

    Each takes its all-gender cabins or its Adult Registration along. In the earlier season, so does an embedded session
    that is added in to one (``fold_embedded_sessions``). A session with no match at all, new or not offered any more,
    was not cancelled: it is compared as ever.
    """
    if not any(is_cancelled(s) for filed in (-1, 0, 1) for s in lineages.filed_in(other_year + filed)):
        return {}
    matches = {
        int(sid): match_in(year, int(sid), session, other_year, lineages)
        for sid, session in season.items()
        if getattr(session, "session_type", "") not in FOLD_TYPES
    }
    out = {sid: sid for sid, found in matches.items() if found and all(map(is_cancelled, found))}
    if year < other_year:
        folds = fold_embedded_sessions(season, {sid for sid, found in matches.items() if found})
        out |= {sid: host for host in tuple(out) for sid in folds.get(host, ())}
    parents = {
        int(sid): as_int(getattr(session, "parent_id", None))
        for sid, session in season.items()
        if getattr(session, "session_type", "") in FOLD_TYPES
    }
    return out | {sid: out[parent] for sid, parent in parents.items() if parent in out}


def apart_sessions(
    gone: Mapping[int, int], sessions: Mapping[int, Any], campers: Callable[[int], int] | None = None
) -> list[ApartSession]:
    """``left_out``'s sessions as a page names them, in date order: cabins and a session added in with their session, a
    teen program and Hebrew once. ``campers`` counts one session by itself."""
    found: dict[int | str, ApartSession] = {}
    for sid in sorted(gone, key=lambda sid: (sid != gone[sid], str(_session_day(sessions[sid], "start_date")), sid)):
        lead = sessions[gone[sid]]
        kind = str(getattr(lead, "session_type", ""))
        one_program = kind in SUMMER_TEEN_TYPES or kind in TYPED_PROGRAMS
        name = teen_display_name(kind) if kind in SUMMER_TEEN_TYPES else str(getattr(lead, "name", "") or "")
        apart = found.setdefault(
            kind if one_program else gone[sid],
            ApartSession(
                cm_id=gone[sid],
                name="Hebrew" if kind == "hebrew" else name,
                session_type=kind,
                campers=None if campers is None else 0,
            ),
        )
        if campers is not None:
            apart.campers = (apart.campers or 0) + campers(sid)
    return list(found.values())


def own_figure(
    cm_id: int,
    prior_sessions: Mapping[int, Any],
    prior_counts: Mapping[tuple[int, str], int],
    part: Literal["F", "M", "AG"] | None,
) -> int:
    """One prior session's figure: its own campers (of one gender for a part) and, with no part, its AG cabins."""
    ag = ag_children(prior_sessions, cm_id)
    if part == "AG":
        return sum(own_count(prior_counts, a) for a in ag)
    if part is not None:
        return own_count(prior_counts, cm_id, part)
    return own_count(prior_counts, cm_id) + sum(own_count(prior_counts, a) for a in ag)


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
    return sum(own_figure(sid, prior_sessions, prior_counts, part) for sid in (*prior_cm_ids, *folded))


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
    own = [(sid, own_figure(sid, prior_sessions, prior_counts, part)) for sid in prior_cm_ids]
    added = [(sid, n) for sid in folded if (n := own_figure(sid, prior_sessions, prior_counts, part)) > 0]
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


def types_by_name(*seasons: Mapping[int, Any], only: Container[str] | None = None) -> dict[str, str]:
    """Each session's type by its name, a later season's where two use one name: what a list of bare names needs."""
    return {
        str(s.name): str(s.session_type)
        for season in seasons
        for s in season.values()
        if only is None or s.session_type in only
    }


def with_ag(prior_sessions: Mapping[int, Any], ids: Iterable[int]) -> set[int]:
    out: set[int] = set()
    for sid in ids:
        out.add(sid)
        out.update(ag_children(prior_sessions, sid))
    return out


def count_campers_once(attendees: Iterable[Any], session_ids: set[int]) -> int:
    """The campers enrolled in any of ``session_ids``, each counted once (#51's headline, a split's parts)."""
    people: set[int] = set()
    for att in attendees:
        session = get_session_from_expand(att)
        sid = as_int(getattr(session, "cm_id", None)) if session is not None else None
        if sid is None:
            sid = as_int(getattr(att, "session_cm_id", None))
        pid = as_int(getattr(att, "person_id", None))
        if sid in session_ids and pid is not None:
            people.add(pid)
    return len(people)


def campers_once_per_row(attendees: Iterable[Any], row_of: Mapping[int, int]) -> list[Any]:
    """``attendees`` with one record per camper on each split's or merge's last-year sessions (``row_of``: session →
    the row's first one), as Velocity counts a program (``people_once``). Records on any other session are untouched."""
    linked: list[Any] = []
    rest: list[Any] = []
    for att in attendees:
        sid = as_int(getattr(get_session_from_expand(att), "cm_id", None))
        (linked if sid in row_of else rest).append(att)
    return rest + people_once(linked, dict(row_of))


def _camper_on_row(att: Any, row_of: Mapping[int, int]) -> tuple[Any, int | None]:
    """(camper, the split's or merge's row their record sits on); None for a record on any other session."""
    sid = as_int(getattr(get_session_from_expand(att), "cm_id", None))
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


def sessions_that_ran(
    sessions: Mapping[int, Any], scope: set[int], counts: Mapping[tuple[int, str], int]
) -> dict[int, int]:
    """The sessions of ``scope`` a season ran, each with its campers, all-gender cabins in their session.

    An embedded session has a parent too, but is a session of its own. One CampMinder no longer returns, with nobody in
    it, did not run."""
    figures = {
        sid: own_figure(sid, sessions, counts, None)
        for sid in sorted(scope)
        if getattr(sessions[sid], "session_type", "") != "ag"
        or as_int(getattr(sessions[sid], "parent_id", None)) not in scope
    }
    return {sid: n for sid, n in figures.items() if n or not is_retired(sessions[sid])}


def season_ran_length(sessions: Mapping[int, Any], scope: set[int], enrolled: Iterable[Any]) -> bool:
    """Whether a season ran a session length: some session in ``scope`` (its sessions of that length) has campers in
    it or is still listed in CampMinder. ``compare_length``'s rule, for the pages that read one season at a time."""
    return bool(sessions_that_ran(sessions, scope, count_prior_by_session(enrolled)))


def season_ran_teens_of_length(sessions: Mapping[int, Any], lengths: Collection[str]) -> bool:
    """Whether a season ran a teen program (SCIT, TLI) as long as one of ``lengths``, which no length counts: a teen program
    can change length from one season to the next. ``sessions`` are all the season's sessions, which define the teen
    summer window. One CampMinder no longer returns did not run."""
    return any(not is_retired(sessions[sid]) for sid in teen_sessions_as_long_as(sessions, lengths))


def compare_length(
    *,
    year: int,
    lengths: Sequence[SessionLength],
    current_sessions: Mapping[int, Any],
    current_scope: set[int],
    current_enrolled: int,
    prior_sessions: Mapping[int, Any],
    prior_scope: set[int],
    prior_enrolled: Iterable[Any],
    prior_year: int | None = None,
    alone: Collection[int] = (),
) -> TodayLengthComparison:
    """The comparison with session lengths picked, one total: the scopes are each season's sessions of those lengths.

    ``prior_enrolled`` are last year's records at the same registration day. A camper in two of the sessions counts in
    each, as the rows count this year's (``current_enrolled``, their total). With no such session in either season there
    is nothing to compare. A picked length last year did not run, beside one it did, is named (``not_run``), unless
    it was to run it and cancelled it (``alone``: this year's sessions that are not compared, ``left_out``).
    """
    ran = sessions_that_ran(prior_sessions, prior_scope, count_prior_by_session(prior_enrolled))
    if not current_enrolled and not sessions_that_ran(current_sessions, current_scope, {}):
        return TodayLengthComparison(
            durations=list(lengths),
            prior=None,
            counted=[],
            missing_year=year,
            teens_only=season_ran_teens_of_length(current_sessions, lengths),
        )
    if not ran:
        return TodayLengthComparison(
            durations=list(lengths),
            prior=None,
            counted=[],
            missing_year=year - 1 if prior_year is None else prior_year,
            teens_only=season_ran_teens_of_length(prior_sessions, lengths),
        )
    counted = [
        TodayPriorPart(name=str(getattr(prior_sessions[sid], "name", "") or ""), prior=n, folded=False)
        for sid, n in ran.items()
    ]
    counted.sort(key=lambda part: (-part.prior, part.name))
    prior = sum(part.prior for part in counted)
    ran_at = {session_length(prior_sessions[sid], prior_sessions) for sid in ran}
    ran_at |= {session_length(current_sessions[sid], current_sessions) for sid in alone}
    not_run = [length for length in lengths if length not in ran_at]
    return TodayLengthComparison(
        durations=list(lengths), prior=prior, counted=counted, missing_year=None, not_run=not_run
    )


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
    return sum(own_count(prior_counts, sid) for sid in ids)


def count_prior_by_session(attendees: Iterable[Any]) -> dict[tuple[int, str], int]:
    """Enrolled camper-sessions by (session CampMinder id, gender): "F", "M", or "" for anyone else."""
    counts: dict[tuple[int, str], int] = {}
    for att in attendees:
        session = get_session_from_expand(att)
        sid = as_int(getattr(session, "cm_id", None)) if session is not None else None
        if sid is None:
            sid = as_int(getattr(att, "session_cm_id", None))
        if sid is None:
            continue
        person = get_person_from_expand(att)
        gender = _GENDERS.get(str(getattr(person, "gender", "") or "").upper(), "") if person is not None else ""
        key = (sid, gender)
        counts[key] = counts.get(key, 0) + 1
    return counts


@dataclass(frozen=True)
class Split:
    """A split on the row that carries its comparison: its sessions this year, and their campers, each once."""

    parts: tuple[int, ...]
    enrolled: int
    part_hidden: bool = False
    """A page filter hides one of the parts."""


@dataclass(frozen=True)
class SeasonPairing:
    """What each of this year's rows compares with in one earlier season."""

    matched: dict[int, tuple[int, ...]]
    """A row's session → its sessions that season; a split's are on one of its rows."""
    splits: dict[int, tuple[int, ...]]
    """The row that carries a split's comparison → every part of the split this year."""
    folds: dict[int, list[int]]
    """A main session of that season → the embedded sessions added to it."""
    off: dict[int, int] = field(default_factory=dict)
    """That season's sessions in no comparison, all-gender cabins too: their match this year was cancelled
    (``left_out``). They are in none of its figures."""
    alone: dict[int, int] = field(default_factory=dict)
    """This year's the same way: in this year's figures, and in no change."""

    @property
    def counted_once(self) -> set[int]:
        """The rows that count a camper once across several sessions: a split's or a merge's."""
        return set(self.splits) | {sid for sid, ids in self.matched.items() if len(ids) > 1}

    @property
    def lead_of(self) -> dict[int, int]:
        """Each part of a split → the row that carries its comparison."""
        return {sid: lead for lead, parts in self.splits.items() for sid in parts}

    def folded(self, row: int) -> list[int]:
        return folded_into(self.matched.get(row, ()), self.folds)


def pair_season(
    current: Mapping[int, Any],
    shown: set[int],
    prior_sessions: Mapping[int, Any],
    lineages: SessionLineages,
    year: int,
    prior_year: int,
) -> SeasonPairing:
    """Pair ``year``'s rows with ``prior_year``'s sessions. Both session maps are the WHOLE season, whatever the page's
    filters show (``shown``): an embedded session whose match is out of view still has one, so it is not added elsewhere.
    """
    matched, splits = pair_split_sessions(
        current,
        shown,
        match_prior_sessions(current, prior_sessions, lineages, year, prior_year),
        lineages,
        year,
    )
    off = left_out(prior_sessions, prior_year, year, lineages)
    folds = fold_embedded_sessions(prior_sessions, matched_prior_ids(matched) | off.keys())
    return SeasonPairing(
        matched,
        splits,
        {host: added for host, added in folds.items() if host not in off},
        off,
        left_out(current, year, prior_year, lineages),
    )


@dataclass(frozen=True)
class PickedSessions:
    """The sessions a picked session counts in a season: in its own, itself; in another, what it compares with there."""

    ids: set[int]
    """All of them, each with its all-gender cabins. Empty when that season did not run it."""
    added_in: tuple[int, ...] = ()
    """The embedded sessions added to its match in another season; none in its own."""
    row_of: dict[int, int] = field(default_factory=dict)
    """Each session added in, and its cabins → the matched session it is added to."""
    added_to: dict[int, int] = field(default_factory=dict)
    """Each session added in → the picked session whose match it is added to."""

    def named(self, sessions: Mapping[int, Any], records: Iterable[Any]) -> list[AddedInPart]:
        """What was added in, each with its own campers among ``records``: one in it and in its all-gender cabin once,
        as every figure on the page counts them. One with nobody is left out, as Today does."""
        held = list(records)
        return [
            AddedInPart(
                name=str(getattr(sessions[sid], "name", "") or ""), prior=n, folded=True, added_to=self.added_to[sid]
            )
            for sid in self.added_in
            if (n := count_campers_once(held, with_ag(sessions, [sid]))) > 0
        ]


def pick_in_season(
    pick: SessionPick, picked_season: Mapping[int, Any], other_season: Mapping[int, Any], other_year: int
) -> PickedSessions:
    """The sessions of ``other_year`` that a session picked in its own season (``pick``) compares with: its match by
    session lineage, plus the embedded sessions added to it (``fold_embedded_sessions``).

    ``picked_season`` (every session of ``pick.year``) and ``other_season`` are WHOLE seasons, as in ``pair_season``.
    What to count over these sessions, each camper once or every place, is the page's own question.
    """
    matched = sorted(match_lineage_in_year(other_season, pick, other_year))
    folds = pair_season(picked_season, {pick.cm_id}, other_season, pick.lineages, pick.year, other_year).folds
    added_in = folded_into(matched, folds)
    row_of = {sid: host for host in matched for sid in with_ag(other_season, folds.get(host, []))}
    return PickedSessions(
        with_ag(other_season, [*matched, *added_in]), tuple(added_in), row_of, dict.fromkeys(added_in, pick.cm_id)
    )


def _picks_in_season(
    picks: Sequence[SessionPick], picked_season: Mapping[int, Any], other_season: Mapping[int, Any], other_year: int
) -> PickedSessions:
    """What several sessions picked together compare with in ``other_year``: what each does by itself
    (``pick_in_season``), put together. A session two of them reach (a split's parts) is in it once."""
    each = [pick_in_season(pick, picked_season, other_season, other_year) for pick in picks]
    return PickedSessions(
        ids=set().union(*(one.ids for one in each)),
        added_in=tuple(dict.fromkeys(sid for one in each for sid in one.added_in)),
        row_of={sid: host for one in each for sid, host in one.row_of.items()},
        added_to={sid: pick for one in reversed(each) for sid, pick in one.added_to.items()},
    )


def _whole_kinds(season: Mapping[int, Any], picked: Picked) -> set[int]:
    """Every session of the kinds picked whole beside the sessions, one the other season does not run included."""
    return resolve_scope_ids(season, picked.kinds)


def scope_across_seasons(
    sessions_by_year: Mapping[int, Mapping[int, Any]],
    year: int,
    session_types: Sequence[str] | None,
    picked: Picked,
    lineages: SessionLineages | None,
    *,
    beside: int | None = None,
) -> tuple[set[int], PickedSessions | None]:
    """The sessions ``year`` counts for ``picked``, and what sessions picked in another season compare with there.

    The season the pick was made in (``year`` when it does not say) reads each session by its lineage: every part of its
    program, and nothing for a session no lineage reaches. Any other reads ``pick_in_season``: what Registration >
    Overview reads for that season. A kind picked whole counts every session it ran in either. ``sessions_by_year``
    holds whole seasons, the pick's own included. ``lineages`` is needed only with a session picked or with ``beside``.

    ``beside`` is the season ``year`` is set against: the sessions whose match there was cancelled are in neither answer
    (``left_out``). A page that compares gives it for BOTH seasons, or one of them alone counts such a session.
    """
    sessions = sessions_by_year[year]
    picked = picked.made_in(year)
    in_view = resolve_scope_ids(sessions, session_types, lengths=picked.lengths)
    gone: set[int] = set()
    if beside is not None:
        if lineages is None:
            raise ValueError("A season is read beside another one with the session lineages")
        gone = set(left_out(sessions, year, beside, lineages))
    in_view -= gone
    if not picked.sessions:
        return in_view, None
    picks, whole = picked.each_session(lineages), _whole_kinds(sessions, picked) - gone
    picked_season = None if picked.picked_in == year else sessions_by_year.get(picked.picked_in or year)
    if picked_season is None:
        each = (resolve_scope_ids(sessions, session_types, pick, year=year) for pick in picks)
        return in_view & whole.union(*each), None
    compared = _picks_in_season(picks, picked_season, sessions, year)
    compared = replace(compared, ids=compared.ids | whole)
    return in_view & compared.ids, compared


def picked_in_its_season(
    season: Mapping[int, Any],
    year: int,
    session_types: Sequence[str] | None,
    picked: Picked,
    lineages: SessionLineages | None = None,
) -> set[int] | None:
    """The picked sessions themselves in their own season (``year``), with their all-gender cabins, and every session of
    a kind picked whole beside them; None when no session is picked.

    With ``lineages``, every other part of each one's program too. For the pages that list the sessions: unlike
    ``scope_across_seasons``, one that no lineage reaches (a duplicate row) still counts its own campers.
    """
    if not picked.sessions:
        return None
    ids = with_ag(season, picked.sessions) | _whole_kinds(season, picked)
    if lineages is not None:
        ids |= scope_across_seasons({year: season}, year, session_types, picked, lineages)[0]
    return ids


def _filed(year: int, lineages: SessionLineages) -> dict[int, Any]:
    return {int(s.cm_id): s for s in lineages.filed_in(year)}


def season_cancelled(year: int, lineages: SessionLineages | None) -> bool:
    """Whether camp cancelled every summer session of ``year``."""
    filed = {} if lineages is None else _filed(year, lineages)
    summer = resolve_scope_ids(filed, None)
    return bool(summer) and all(is_cancelled(filed[sid]) for sid in summer)


def cancelled_in_view(
    sessions_by_year: Mapping[int, Mapping[int, Any]],
    year: int,
    session_types: Sequence[str] | None,
    picked: Picked,
    lineages: SessionLineages,
) -> bool:
    """Whether a page's view of ``year`` holds no session because camp cancelled what was in it."""
    if scope_across_seasons(sessions_by_year, year, session_types, picked, lineages)[0]:
        return False
    if not picked.sessions:
        filed = _filed(year, lineages)
        kinds = resolve_scope_ids(filed, session_types, lengths=picked.lengths)
        return any(is_cancelled(filed[sid]) for sid in kinds)
    made_in = picked.made_in(year).picked_in or year
    season = sessions_by_year.get(made_in, {})
    found = [match_in(made_in, sid, season[sid], year, lineages) for sid in picked.sessions if sid in season]
    return any(match and all(map(is_cancelled, match)) for match in found)


def seasons_not_compared(
    sessions_by_year: Mapping[int, Mapping[int, Any]],
    year: int,
    other_year: int,
    session_types: Sequence[str] | None,
    picked: Picked,
    lineages: SessionLineages,
    campers: Callable[[int, int], int] | None = None,
) -> SeasonsNotCompared:
    """What ``year`` beside ``other_year`` leaves out of a page's view (its types, and what is picked), as the page's note
    says it. ``campers`` counts one session (its season, its id) the way the page does."""

    def in_view(season: int, beside: int) -> tuple[dict[int, int], bool]:
        """(the sessions in view that are left out, whether a cancellation leaves no session in view)."""
        sessions = sessions_by_year[season]
        scope = scope_across_seasons(sessions_by_year, season, session_types, picked, lineages)[0]
        gone = {sid: lead for sid, lead in left_out(sessions, season, beside, lineages).items() if sid in scope}
        if scope:
            return gone, len(gone) == len(scope)
        return gone, cancelled_in_view(sessions_by_year, season, session_types, picked, lineages)

    (mine, none_here), (theirs, none_there) = in_view(year, other_year), in_view(other_year, year)
    return SeasonsNotCompared(
        this_year=apart_sessions(mine, sessions_by_year[year], campers and partial(campers, year)),
        prior=apart_sessions(theirs, sessions_by_year[other_year], campers and partial(campers, other_year)),
        cancelled_seasons=[y for y in (year, other_year) if season_cancelled(y, lineages)],
        nothing_left=none_here or none_there,
    )


async def read_picked_sessions(
    repo: Any,
    year: int,
    season: Mapping[int, Any],
    session_types: Sequence[str] | None,
    picked: Picked,
    lineages: SessionLineages | None = None,
) -> PickedSessions | None:
    """The sessions of ``year`` the picked sessions count on Overview, Today's headline and Geo, and in the lists behind
    them; None when no session is picked.

    Picked in another season, they are what they compare with here (``scope_across_seasons``). In their own, they are the
    sessions themselves, and every part of their programs when the page asks for them (``all_parts``). ``season`` is all
    of ``year``; ``lineages`` are read when they are needed and not given.
    """
    if picked.picked_in is not None and picked.from_another_season(year):
        if lineages is None:
            lineages = await load_lineages_if_picked(repo, picked)
        seasons = {year: season, picked.picked_in: await repo.fetch_sessions(picked.picked_in, None)}
        return scope_across_seasons(seasons, year, None, picked, lineages)[1]
    if not picked.all_parts:
        lineages = None
    elif lineages is None:
        lineages = await load_lineages_if_picked(repo, picked)
    ids = picked_in_its_season(season, year, session_types, picked, lineages)
    return None if ids is None else PickedSessions(ids)


@dataclass(frozen=True)
class SeasonCampers:
    """One earlier season's records, as its rows and its sessions count them."""

    linked_once: list[Any]
    """Every record of any day, with one per camper on each split's or merge's sessions."""
    enrolled: list[Any]
    """``linked_once`` on the day read: what a row's figure counts."""
    each_session: list[Any]
    """The records on the day read as they stand: what a length, and a season's total, count."""
    by_itself: list[Any]
    """What each session of a row's breakdown counts."""


def read_season(
    records: Sequence[Any],
    pairing: SeasonPairing,
    prior_sessions: Mapping[int, Any],
    on_the_day: Callable[[list[Any]], list[Any]],
) -> SeasonCampers:
    """``records`` counted for ``pairing``. ``on_the_day`` keeps the ones enrolled on the day the season is read at.

    A split's or a merge's campers become one record each BEFORE that day is read, so a move between those sessions
    reads one way in every figure built from them.
    """
    row_of = {
        sid: pairing.matched[row][0]
        for row in pairing.counted_once
        for sid in with_ag(prior_sessions, [*pairing.matched[row], *pairing.folded(row)])
    }
    each_session = on_the_day(list(records))
    linked_once = campers_once_per_row(records, row_of)
    enrolled = placed_that_day(on_the_day(linked_once), each_session, row_of)
    return SeasonCampers(linked_once, enrolled, each_session, counted_by_itself(each_session, enrolled, row_of))
