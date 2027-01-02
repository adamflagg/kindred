"""Forecast's comparisons: each session's row, what the totals count beyond the rows, and the same season by length.

Two ways to compare, one under the other (owner, 2026-12-22):

- By session: a row's Prior Yr pairs the session as Today does, and 2yr Prior reads the season before it by the same
  rule (``season_pairing.py``). An all-gender cabin counts inside its session and is listed under it. While a season is
  live the two pages still count that day apart: here it is who was enrolled (``day_enrolled.py``), there who had applied.
- By program length: every camp session of a length counts under its own length, whatever its lineage, with its
  all-gender cabins. An embedded session is never added to the session it ran inside.

Both add up to the section's own totals, which count places (a camper in two sessions counts in each). A row says what
the session rows leave out of them: last year's sessions nothing continues, and the second place of a camper whom a
split's or a merge's row counts once. Pure: the reads are in ``forecast_service.py``.

A length pick is a plain filter (owner, 2026-12-23): everything is worked out for the whole season, then cut to the rows
of that length (``of_length``), so no row's figure moves. The session rows then add up to a total of their own, and the
length's row, compared with every session of that length, can end on a different change.
"""

from __future__ import annotations

from collections.abc import Callable, Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass
from functools import cached_property
from typing import Any

from api.schemas.forecast import (
    ForecastLengthRow,
    ForecastLengthTable,
    LengthOwnComparison,
    LengthSession,
    SessionForecast,
)
from api.schemas.not_compared import ApartSession, NotCompared
from api.schemas.today import ForecastOutsideRow, TodayPriorPart
from api.services.season_pairing import (
    SeasonCampers,
    SeasonPairing,
    ag_children,
    apart_sessions,
    as_int,
    count_prior_by_session,
    own_figure,
    prior_breakdown,
    prior_figure_for_session,
    sessions_that_ran,
    split_lead_length,
    split_partners,
    with_ag,
)
from api.services.session_goals import goal_with_cabins
from api.services.session_max import SessionConfigs, session_max
from api.utils.retired import is_retired
from api.utils.session_metrics import (
    SESSION_LENGTH_ORDER,
    SUMMER_TEEN_TYPES,
    session_length,
)

# Session type -> the forecast section it belongs to.
SECTION_BY_TYPE: dict[str, str] = {
    "main": "camp",
    "embedded": "camp",
    "ag": "camp",
    "quest": "quest",
    "scit": "teen",
    "tli": "teen",
}


def _type(session: Any) -> str:
    return str(getattr(session, "session_type", "") or "")


def _name(session: Any) -> str:
    return str(getattr(session, "name", "") or "")


def _total(values: Iterable[int | float | None]) -> Any:
    """The sum, or None when any value is missing (or there is none): never a partial total."""
    known = list(values)
    return None if not known or any(v is None for v in known) else sum(v for v in known if v is not None)


def _sum_known(values: Iterable[int | None]) -> int | None:
    known = [v for v in values if v is not None]
    return sum(known) if known else None


@dataclass(frozen=True)
class PriorSeason:
    """One earlier season on the day it is read at."""

    sessions: Mapping[int, Any]
    """The whole season's summer sessions."""
    scope: set[int]
    """The ones the page's scope counts (its types and length; a picked session does not narrow it)."""
    campers: SeasonCampers
    pairing: SeasonPairing | None
    """None when nothing pairs: a length is picked, or the lineage table could not be read."""
    configs: SessionConfigs
    """The season's typed Maxes (``session_max``); empty when the page shows none."""

    @cached_property
    def places(self) -> dict[tuple[int, str], int]:
        """Campers by session, each counted in every session they held: what the totals and the lengths add up."""
        return count_prior_by_session(self.campers.each_session)

    @cached_property
    def row_counts(self) -> dict[tuple[int, str], int]:
        return count_prior_by_session(self.campers.enrolled)

    @cached_property
    def own_counts(self) -> dict[tuple[int, str], int]:
        return count_prior_by_session(self.campers.by_itself)

    def places_in(self, sids: Iterable[int]) -> int:
        wanted = set(sids)
        return sum(n for (sid, _gender), n in self.places.items() if sid in wanted)

    def compared(self, row: int) -> tuple[list[int], list[int]]:
        """The row's matched sessions, and the embedded ones added to them."""
        if self.pairing is None:
            return [], []
        return list(self.pairing.matched.get(row, ())), [s for s in self.pairing.folded(row) if s in self.scope]

    def apart(self, row: SessionForecast, sessions: Mapping[int, Any]) -> bool:
        """Whether this year's row is in no comparison with this season, which cancelled the same session. A teen
        program's row is every session of it."""
        alone = self.pairing.alone if self.pairing is not None else {}
        if row.session_type in SUMMER_TEEN_TYPES:
            return any(_type(sessions[sid]) == row.session_type for sid in alone)
        return row.session_cm_id in alone

    def figure(self, row: int) -> tuple[int | None, list[TodayPriorPart] | None]:
        """The row's figure and its breakdown, the way Today reads them."""
        matched, folded = self.compared(row)
        figure = prior_figure_for_session(matched, self.sessions, self.row_counts, None, folded)
        return figure, prior_breakdown(matched, folded, self.sessions, self.own_counts, None, figure)

    def _ran(self, scope: Iterable[int]) -> list[int]:
        """A session CampMinder no longer returns, with nobody in it, did not run (as ``sessions_that_ran``)."""
        return [sid for sid in scope if self.places_in([sid]) or not is_retired(self.sessions[sid])]

    def by_section(self, scope: Iterable[int]) -> dict[str, int]:
        """The scope's places by section. A section that ran no session is absent; one with nobody in it is 0."""
        out: dict[str, int] = {}
        for sid in self._ran(scope):
            section = SECTION_BY_TYPE.get(_type(self.sessions[sid]))
            if section is not None:
                out[section] = out.get(section, 0) + self.places_in([sid])
        return out

    def by_type(self) -> dict[str, int]:
        out: dict[str, int] = {}
        for sid in self._ran(self.scope):
            stype = _type(self.sessions[sid])
            out[stype] = out.get(stype, 0) + self.places_in([sid])
        return out


def cabin_figures(
    sessions: Mapping[int, Any], season: PriorSeason, page_order: Callable[[int], Any]
) -> tuple[dict[int, int | None], set[int]]:
    """Each all-gender cabin's own figure, and the earlier cabins counted by cabins whose session is out of scope.

    ``sessions`` are the ones with a row: an empty retired cabin has none, and must not take another cabin's figure.

    Cabins change grade band, and so name and id, most years, so they resolve per session (decision 43): a lone cabin
    takes all of the matched session's; several each keep the one with their id, or their exact name, and what is left
    goes to the first unmatched one in the order the page lists them. So a session's cabins never show more than its
    figure counts. A split's have none: its parts compare together.
    """
    figures: dict[int, int | None] = {}
    alone: set[int] = set()
    if season.pairing is None:
        return figures, alone
    by_parent: dict[int | None, list[int]] = {}
    for sid, session in sessions.items():
        if _type(session) == "ag":
            by_parent.setdefault(as_int(getattr(session, "parent_id", None)), []).append(sid)

    def count(cabins: Iterable[int]) -> int:
        wanted = set(cabins)
        return sum(n for (sid, _gender), n in season.row_counts.items() if sid in wanted)

    for parent, unordered in by_parent.items():
        siblings = sorted(unordered, key=page_order)
        known = parent is not None and parent in sessions
        if known and parent in season.pairing.lead_of:
            continue
        cabins = (
            [c for host in season.pairing.matched.get(parent or 0, ()) for c in ag_children(season.sessions, host)]
            if known
            else [sid for sid in season.scope if _type(season.sessions[sid]) == "ag"]
        )
        if known and cabins and len(siblings) == 1:
            figures[siblings[0]] = count(cabins)
            continue
        taken: set[int] = set()
        for sid in siblings:
            own = [c for c in cabins if c == sid] or [
                c for c in cabins if _name(season.sessions[c]) == _name(sessions[sid]) != ""
            ]
            figures[sid] = count(own) if own else None
            taken.update(own)
        if not known:
            alone |= taken
            continue
        unmatched = [sid for sid in siblings if figures[sid] is None]
        left = count(set(cabins) - taken)
        if unmatched and left > 0:
            figures[unmatched[0]] = left
    return figures, alone


def _with_cabins(own: SessionForecast, cabins: Sequence[SessionForecast]) -> SessionForecast:
    """A session's row with its all-gender cabins counted in it: every column the sum, a blank one never partial."""
    if not cabins:
        return own
    parts = [own, *cabins]
    enrolled = sum(p.enrolled for p in parts)
    goal, missing = goal_with_cabins((p.session_name, p.participant_goal) for p in parts)
    budget = _total(p.budget_revenue for p in parts)
    actual = _total(p.actual_revenue for p in parts)
    return own.model_copy(
        update={
            "enrolled": enrolled,
            "waitlisted": _total(p.waitlisted for p in parts),
            "enrolled_boys": _sum_known(p.enrolled_boys for p in parts),
            "enrolled_girls": _sum_known(p.enrolled_girls for p in parts),
            "participant_goal": goal,
            "goal_missing": missing,
            "pct_of_goal": round(enrolled / goal * 100, 1) if goal else None,
            "participants_vs_budget": None if goal is None else enrolled - goal,
            "budget_revenue": budget,
            "actual_revenue": actual,
            "revenue_delta": None if budget is None or actual is None else actual - budget,
            "revenue_pct": round(actual / budget * 100, 1) if budget and actual is not None else None,
        }
    )


def session_rows(
    own_rows: Mapping[int, SessionForecast],
    sessions: Mapping[int, Any],
    prior: PriorSeason | None,
    two_year: PriorSeason | None,
    split_enrolled: Mapping[int, int],
    page_order: Callable[[int], Any],
) -> list[SessionForecast]:
    """The rows as the page lists them: each session with its cabins counted in it, and the cabins under it.

    ``own_rows`` are each session by itself, with no comparison. ``split_enrolled``: a split's row → this year's
    campers in all its parts, each once.
    """
    shown = {sid: s for sid, s in sessions.items() if sid in own_rows}
    prior_cabins = cabin_figures(shown, prior, page_order)[0] if prior else {}
    two_year_cabins = cabin_figures(shown, two_year, page_order)[0] if two_year else {}

    def partners(season: PriorSeason | None, sid: int) -> list[str] | None:
        pairing = season.pairing if season else None
        return split_partners(pairing.splits, sid, sessions) if pairing else None

    def lead_length(season: PriorSeason | None, sid: int) -> str | None:
        pairing = season.pairing if season else None
        return split_lead_length(pairing.splits, sid, sessions) if pairing else None

    def not_offered(sid: int, cabins: Sequence[SessionForecast]) -> int | None:
        if prior is None or prior.pairing is None or sid in prior.pairing.lead_of:
            return None
        held = sum(own_figure(host, prior.sessions, prior.row_counts, "AG") for host in prior.compared(sid)[0])
        return (held - sum(c.prior_year_count or 0 for c in cabins)) or None

    out: list[SessionForecast] = []
    for sid, own in own_rows.items():
        parent = as_int(getattr(sessions[sid], "parent_id", None)) if own.session_type == "ag" else None
        if parent is not None and parent in own_rows:
            continue
        cabins = [
            _compared(
                own_rows[c],
                {
                    "parent_cm_id": sid,
                    "prior_year_count": prior_cabins.get(c),
                    "two_year_prior_count": two_year_cabins.get(c),
                },
            )
            for c in sorted((c for c in ag_children(sessions, sid) if c in own_rows), key=page_order)
        ]
        row = _with_cabins(own, cabins)
        if own.session_type == "ag":
            out.append(
                _compared(
                    row,
                    {"prior_year_count": prior_cabins.get(sid), "two_year_prior_count": two_year_cabins.get(sid)},
                )
            )
            continue
        figure, parts = prior.figure(sid) if prior else (None, None)
        older, older_parts = two_year.figure(sid) if two_year else (None, None)
        out.append(
            _compared(
                row,
                {
                    "prior_year_count": figure,
                    "prior_parts": parts,
                    "two_year_prior_count": older,
                    "two_year_parts": older_parts,
                    "prior_cabins_not_offered": not_offered(sid, cabins),
                    "compared_enrolled": split_enrolled.get(sid),
                    "split_with": partners(prior, sid),
                    "split_length": lead_length(prior, sid),
                    "two_year_split_with": partners(two_year, sid),
                    "two_year_split_length": lead_length(two_year, sid),
                },
            )
        )
        out.extend(cabins)
    return out


def _compared(row: SessionForecast, update: dict[str, Any]) -> SessionForecast:
    """``row`` with its comparison, and the change it makes."""
    out = row.model_copy(update=update)
    if out.prior_year_count is not None:
        now = out.enrolled if out.compared_enrolled is None else out.compared_enrolled
        out.participants_vs_prior_year = now - out.prior_year_count
    return out


def of_lengths(
    rows: Iterable[SessionForecast], sessions: Mapping[int, Any], lengths: Collection[str]
) -> list[SessionForecast]:
    """The rows of these lengths, an all-gender cabin's with its session. A teen program's row is not one session, and no
    length counts it."""
    return [
        r
        for r in rows
        if (session := sessions.get(r.session_cm_id)) is not None and session_length(session, sessions) in lengths
    ]


def counted_by_rows(rows: Iterable[SessionForecast], sessions: Mapping[int, Any], season: PriorSeason) -> set[int]:
    """The earlier sessions some row counts, all-gender cabins and added sessions included."""
    rows = list(rows)
    shown = {r.session_cm_id: sessions[r.session_cm_id] for r in rows if r.session_cm_id in sessions}
    ids: set[int] = set(cabin_figures(shown, season, lambda sid: sid)[1])
    for row in rows:
        matched, folded = season.compared(row.session_cm_id)
        ids |= with_ag(season.sessions, [*matched, *folded])
    return ids & season.scope


def _in_section(rows: Iterable[SessionForecast], section: str) -> list[SessionForecast]:
    """The section's rows that count on their own: a cabin is in its session's."""
    return [r for r in rows if r.parent_cm_id is None and SECTION_BY_TYPE.get(r.session_type) == section]


def not_offered(
    rows: Iterable[SessionForecast],
    sessions: Mapping[int, Any],
    season: PriorSeason,
    section: str,
    lengths: Collection[str] = (),
) -> set[int]:
    """The section's earlier sessions that none of its ``rows`` (every one, whatever length is picked) counts; with
    ``lengths``, those that ran that long."""
    rest = season.scope - counted_by_rows(_in_section(rows, section), sessions, season)
    return {
        sid
        for sid in rest
        if SECTION_BY_TYPE.get(_type(season.sessions[sid])) == section
        and (not lengths or session_length(season.sessions[sid], season.sessions) in lengths)
    }


def total_priors(
    rows: Sequence[SessionForecast],
    sessions: Mapping[int, Any],
    season: PriorSeason | None,
    *,
    whole: Collection[str] | None,
    lengths: Collection[str] = (),
) -> dict[str, int]:
    """By section, what a total compares with, on Forecast and on Today's Session fill: that season's whole scope. With
    sessions picked, what their rows compare with and every session of the kinds picked ``whole`` beside them (none:
    an empty ``whole``); with ``lengths``, what the rows compare with and the lengths' sessions not offered any more.
    ``rows`` are the whole scope's. Where no row could be matched, only the whole scope compares."""
    if season is None or (season.pairing is None and (lengths or whole is not None)):
        return {}
    if whole is None and not lengths:
        return season.by_section(season.scope)
    ids = counted_by_rows(of_lengths(rows, sessions, lengths) if lengths else rows, sessions, season)
    if whole is None:
        ids |= not_offered(rows, sessions, season, "camp", lengths)
    else:
        ids |= {sid for sid in season.scope if _type(season.sessions[sid]) in whole}
    return season.by_section(ids)


def apart_enrolled(rows: Iterable[SessionForecast], sessions: Mapping[int, Any], prior: PriorSeason | None) -> int:
    """This year's campers in the rows no change counts (``PriorSeason.apart``)."""
    if prior is None:
        return 0
    return sum(r.enrolled for r in rows if r.parent_cm_id is None and prior.apart(r, sessions))


def nothing_compared(rows: Iterable[SessionForecast], sessions: Mapping[int, Any], prior: PriorSeason | None) -> bool:
    """Whether last year cancelled every session of these ``rows``. Then a total of theirs has no change: what last
    year ran and nobody offers now is no loss either, with nothing to compare it with (``nothing_left``, for one view).
    A session CampMinder no longer returns, with nobody in it, did not run."""
    here = [r for r in rows if r.parent_cm_id is None and (r.enrolled or not is_retired(sessions.get(r.session_cm_id)))]
    return prior is not None and bool(here) and all(prior.apart(r, sessions) for r in here)


def not_compared(
    rows: Sequence[SessionForecast],
    sessions: Mapping[int, Any],
    prior: PriorSeason | None,
    two_year: PriorSeason | None,
    sections: Iterable[str],
    types: Collection[str],
    *,
    whole: Collection[str] | None,
    lengths: Collection[str] = (),
) -> dict[str, NotCompared]:
    """By section, the sessions in no comparison: the ``rows`` on screen last year cancelled, and the earlier sessions
    this year cancelled that a total here would count. ``whole`` and ``lengths`` as in ``total_priors``."""

    def off(season: PriorSeason | None, section: str) -> list[ApartSession]:
        gone = season.pairing.off if season is not None and season.pairing is not None else {}
        if season is None or not gone:
            return []
        here = {
            sid: lead
            for sid, lead in gone.items()
            if SECTION_BY_TYPE.get(kind := _type(season.sessions[lead])) == section
            and kind in types
            and (whole is None or kind in whole)
            and (not lengths or session_length(season.sessions[lead], season.sessions) in lengths)
        }
        return apart_sessions(here, season.sessions, lambda sid: season.places_in([sid]))

    out: dict[str, NotCompared] = {}
    for section in sections:
        found = NotCompared(
            this_year=[
                ApartSession(
                    cm_id=r.session_cm_id, name=r.session_name, session_type=r.session_type, campers=r.enrolled
                )
                for r in _in_section(rows, section)
                if prior is not None and prior.apart(r, sessions)
            ],
            prior=off(prior, section),
            two_year=off(two_year, section),
        )
        if found.this_year or found.prior or found.two_year:
            out[section] = found
    return out


def compared_with_partners(rows: Sequence[SessionForecast], prior: PriorSeason | None) -> int:
    """This year's side of the total of the picked lengths' ``rows``: their enrolled, unless a split runs in two lengths. Its
    parts compare together on one row, so that row brings the parts out of view, and a part shown without it none."""
    enrolled = sum(r.enrolled for r in rows if r.parent_cm_id is None)
    by_id = {r.session_cm_id: r for r in rows}
    for lead, parts in (prior.pairing.splits if prior and prior.pairing else {}).items():
        here = [by_id[sid] for sid in parts if sid in by_id]
        if here and len(here) < len(parts):
            enrolled -= sum(r.enrolled for r in here)
            enrolled += (by_id[lead].compared_enrolled or 0) if lead in by_id else 0
    return enrolled


def outside_rows(
    rows: Sequence[SessionForecast],
    sessions: Mapping[int, Any],
    prior: PriorSeason | None,
    two_year: PriorSeason | None,
    section_priors: Mapping[str, tuple[int | None, int | None]],
    teen_name: Callable[[str], str],
    *,
    whole: Collection[str] | None,
    lengths: Collection[str] = (),
) -> dict[str, list[ForecastOutsideRow]]:
    """By section, what its comparison counts beyond ``rows``, so that the rows on screen add up to its totals.
    ``rows`` are the whole scope's; with ``lengths``, only their own are on screen. ``whole`` as in ``total_priors``."""
    shown_rows = of_lengths(rows, sessions, lengths) if lengths else rows
    tops = [r for r in shown_rows if r.parent_cm_id is None]
    found: dict[str, dict[str, dict[str, Any]]] = {}
    for season, at, count_field, parts_field, total_at in (
        (prior, "prior_year_count", "prior_year_count", "prior_parts", 0),
        (two_year, "two_year_prior_count", "two_year_prior_count", "two_year_parts", 1),
    ):
        if season is None or season.pairing is None:
            continue
        for section, totals in section_priors.items():
            if totals[total_at] is None:
                continue
            here = _in_section(tops, section)
            if section == "teen":
                shown = {r.session_type for r in here}
                gone = {
                    teen_name(t): n
                    for t, n in season.by_type().items()
                    if t in SUMMER_TEEN_TYPES and t not in shown and (whole is None or t in whole)
                }
            else:
                ids = not_offered(rows, sessions, season, section, lengths)
                if whole is not None:
                    ids = {sid for sid in ids if _type(season.sessions[sid]) in whole}
                ran = sessions_that_ran(season.sessions, ids, season.places)
                gone = {_name(season.sessions[sid]): 0 for sid in ran}
                for sid, n in ran.items():
                    gone[_name(season.sessions[sid])] += n
            left_out = sum(gone.values())
            if left_out:
                parts = [TodayPriorPart(name=k, prior=n, folded=False) for k, n in _largest_first(gone) if n]
                found.setdefault(section, {}).setdefault("not_offered", {}).update(
                    {count_field: left_out, parts_field: parts}
                )
            repeats = 0
            for r in here:
                matched, folded = season.compared(r.session_cm_id)
                if matched:
                    repeats += season.places_in(with_ag(season.sessions, [*matched, *folded])) - (getattr(r, at) or 0)
            if repeats:
                found.setdefault(section, {}).setdefault("repeats", {})[count_field] = repeats
    for section, (prior_total, _) in section_priors.items():
        split = [r for r in _in_section(tops, section) if r.split_with]
        if lengths and prior is not None and prior.pairing is not None:
            # A split with a part in another length has no second place here (``compared_with_partners``)
            shown_ids = {r.session_cm_id for r in tops}
            all_here = {sid for parts in prior.pairing.splits.values() if shown_ids.issuperset(parts) for sid in parts}
            split = [r for r in split if r.session_cm_id in all_here]
        twice_now = sum(r.enrolled - (r.compared_enrolled or 0) for r in split)
        if prior_total is not None and twice_now:
            found.setdefault(section, {}).setdefault("repeats", {})["enrolled"] = twice_now
    return {
        section: [ForecastOutsideRow(kind=kind, **kinds[kind]) for kind in ("not_offered", "repeats") if kind in kinds]
        for section, kinds in found.items()
    }


def _largest_first(counts: Mapping[str, int]) -> list[tuple[str, int]]:
    return sorted(counts.items(), key=lambda item: (-item[1], item[0]))


# ---------------------------------------------------------------------------
# New campers and boys
# ---------------------------------------------------------------------------

# ---------------------------------------------------------------------------
# By program length
# ---------------------------------------------------------------------------


def _earlier_by_length(season: PriorSeason | None) -> dict[str, list[int]]:
    """length → the season's camp sessions that ran at it."""
    if season is None:
        return {}
    camp = {sid for sid in season.scope if session_length(season.sessions[sid])}
    out: dict[str, list[int]] = {}
    for sid in sessions_that_ran(season.sessions, camp, season.places):
        if length := session_length(season.sessions[sid]):
            out.setdefault(length, []).append(sid)
    return out


def _named(season: PriorSeason | None, sids: Sequence[int]) -> list[LengthSession]:
    if season is None:
        return []
    pairs = [(_name(season.sessions[s]), own_figure(s, season.sessions, season.places, None)) for s in sids]
    return [LengthSession(name=n, count=c) for n, c in sorted(pairs, key=lambda p: (-p[1], p[0]))]


def length_table(
    rows: Sequence[SessionForecast],
    sessions: Mapping[int, Any],
    prior: PriorSeason | None,
    two_year: PriorSeason | None,
    camp: SessionForecast,
    picked: Collection[str] = (),
) -> ForecastLengthTable:
    """At Camp by program length. ``rows`` are the session table's and ``camp`` its total, which this table repeats.
    With lengths ``picked``, their rows alone, each as it is among the others: one has no total, and several have the
    total of those rows, every session of the lengths beside every earlier one."""
    now: dict[str, list[SessionForecast]] = {}
    for row in rows:
        session = sessions.get(row.session_cm_id)  # a teen program's row is not one session
        length = session_length(session) if session is not None and row.parent_cm_id is None else None
        if length and (row.enrolled or not is_retired(session)):
            now.setdefault(length, []).append(row)
    then, older = _earlier_by_length(prior), _earlier_by_length(two_year)

    def max_then(sids: Iterable[int]) -> int | None:
        if prior is None:
            return None
        total: int | None = _total(
            session_max(s, prior.sessions, prior.configs, lambda c: prior.places_in([c]))[0] for s in sids
        )
        return total

    def by_itself(row: SessionForecast) -> LengthOwnComparison:
        matched, folded = prior.compared(row.session_cm_id) if prior else ([], [])
        ids = [*matched, *folded]
        return LengthOwnComparison(
            session_name=row.session_name,
            enrolled=row.enrolled if row.compared_enrolled is None else row.compared_enrolled,
            prior_year_count=row.prior_year_count,
            prior_sessions=[_name(prior.sessions[s]) for s in ids] if prior else [],
            prior_max=max_then(ids),
            split_with=row.split_with,
            split_length=row.split_length,
        )

    out: list[ForecastLengthRow] = []
    for length in sorted({*now, *then, *older}, key=lambda name: SESSION_LENGTH_ORDER[name]):
        here, before = now.get(length, []), then.get(length, [])
        enrolled = sum(r.enrolled for r in here)
        prior_sessions, two_year_sessions = _named(prior, before), _named(two_year, older.get(length, []))
        prior_count = sum(s.count for s in prior_sessions) if before else None
        apart = [r for r in here if prior is not None and prior.apart(r, sessions)]
        vs_prior = None if prior_count is None else enrolled - sum(r.enrolled for r in apart) - prior_count
        goal: int | None = _total(r.participant_goal for r in here)
        limit: int | None = _total(r.max for r in here)
        out.append(
            ForecastLengthRow.model_validate(
                {
                    "length": length,
                    "sessions": [
                        LengthSession(name=r.session_name, count=r.enrolled)
                        for r in sorted(here, key=lambda r: (-r.enrolled, r.session_name))
                    ],
                    "prior_sessions": prior_sessions,
                    "two_year_sessions": two_year_sessions,
                    "enrolled": enrolled,
                    "prior_year_count": prior_count,
                    "participants_vs_prior_year": vs_prior if len(here) > len(apart) else None,
                    "two_year_prior_count": sum(s.count for s in two_year_sessions) if two_year_sessions else None,
                    "participant_goal": goal,
                    "pct_of_goal": round(enrolled / goal * 100, 1) if goal else None,
                    "max": limit,
                    "prior_max": max_then(before),
                    "by_session": [by_itself(r) for r in here if r not in apart]
                    if prior and prior.pairing and not before and len(here) > len(apart)
                    else None,
                    "not_compared": [LengthSession(name=r.session_name, count=r.enrolled) for r in apart],
                }
            )
        )
    if picked:
        out = [r for r in out if r.length in picked]
        then, older = ({k: v for k, v in season.items() if k in picked} for season in (then, older))
        nothing = nothing_compared((r for length in picked for r in now.get(length, ())), sessions, prior)
        camp = _compared(
            camp,
            {
                "compared_enrolled": camp.enrolled - sum(s.count for r in out for s in r.not_compared),
                "prior_year_count": _sum_known(r.prior_year_count for r in out),
                "participants_vs_prior_year": None,
                "two_year_prior_count": _sum_known(r.two_year_prior_count for r in out),
            },
        )
        if nothing:
            camp.participants_vs_prior_year = None
    return ForecastLengthTable(
        rows=out,
        total=None
        if len(picked) == 1
        else ForecastLengthRow(
            length=None,
            sessions=[],
            prior_sessions=[],
            two_year_sessions=[],
            enrolled=camp.enrolled,
            prior_year_count=camp.prior_year_count,
            participants_vs_prior_year=camp.participants_vs_prior_year,
            two_year_prior_count=camp.two_year_prior_count,
            participant_goal=camp.participant_goal,
            goal_enrolled=camp.goal_enrolled,
            pct_of_goal=camp.pct_of_goal,
            max=camp.max,
            max_enrolled=camp.max_enrolled,
            prior_max=max_then(s for before in then.values() for s in before),
        ),
    )
