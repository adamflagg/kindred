"""What Kindred calls each session of a season: a short name for most pages, a tiny one for a cell with no room.

Staff type them on Manage > Registration, and they are stored on the session's own `camp_sessions` row. This module
holds the rules and does no I/O: what each box holds (`session_boxes`), what a save may hold (`checked_names`), what a new season's session starts with
(`carried_names`), and the one-time fill of the seasons the old rule named (`filled_names`).

What a page prints from them: `bunking/session_name.py`. An Adult Reg session has no names of its own: it reads as its
weekend plus "Adults".
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass, replace
from typing import Any, Final

from bunking.session_lineage import SCOPE_TYPES, SessionLineages
from bunking.session_name import shown_name
from bunking.session_name_rule import LAST_RULE_SEASON, Form, rule_name, without_year

SHORT_MAX: Final = 28
TINY_MAX: Final = 12
ADULT_REG_TYPE: Final = "family_adult"


@dataclass(frozen=True)
class NamedSession:
    """One `camp_sessions` row, as far as its names go. `names_given_for` is the CampMinder name the two names were
    given for; blank means nobody has named the session yet, and set with both names blank means staff cleared them."""

    year: int
    cm_id: int
    name: str
    session_type: str
    parent_id: int = 0
    short_name: str = ""
    tiny_name: str = ""
    names_given_for: str = ""
    retired: bool = False
    # What the lineage resolver reads
    start_date: str = ""
    end_date: str = ""

    @property
    def retired_at(self) -> str:
        return "retired" if self.retired else ""


@dataclass(frozen=True)
class Names:
    short: str
    tiny: str


NO_NAMES: Final = Names("", "")


class SessionNamesError(ValueError):
    """A save that can't be made, in the words staff read. Nothing was written."""


def sessions_from_records(records: Iterable[Any]) -> list[NamedSession]:
    """`camp_sessions` records (PocketBase leaves a blank text or date as "", an unset number as 0)."""
    return [
        NamedSession(
            year=int(r.year),
            cm_id=int(r.cm_id),
            name=str(r.name or ""),
            session_type=str(getattr(r, "session_type", "") or ""),
            parent_id=int(getattr(r, "parent_id", 0) or 0),
            short_name=str(getattr(r, "short_name", "") or ""),
            tiny_name=str(getattr(r, "tiny_name", "") or ""),
            names_given_for=str(getattr(r, "names_given_for", "") or ""),
            retired=bool(str(getattr(r, "retired_at", "") or "").strip()),
            start_date=str(getattr(r, "start_date", "") or ""),
            end_date=str(getattr(r, "end_date", "") or ""),
        )
        for r in records
    ]


def _tidy(text: str) -> str:
    return " ".join(text.split())


def _same(text: str) -> str:
    return _tidy(text).casefold()


def _has_box(session: NamedSession, holders: Collection[int]) -> bool:
    """Whether staff can name the session: not one CampMinder stopped returning, a holder or an Adult Reg."""
    return not session.retired and session.cm_id not in holders and session.session_type != ADULT_REG_TYPE


def _shown(session: NamedSession, names: Names, form: Form) -> str:
    return shown_name(
        session.year, session.name, session.session_type, form, short_name=names.short, tiny_name=names.tiny
    )


def _stored(session: NamedSession) -> Names:
    return Names(session.short_name, session.tiny_name)


# -- the boxes ---------------------------------------------------------------------------------------------------------


@dataclass(frozen=True)
class SessionBox:
    """One session staff can name. A blank short name is a missing one. `named_as` is what CampMinder called the session
    when its names were given, where it has since renamed it; blank otherwise."""

    session: NamedSession
    names: Names
    named_as: str


def session_boxes(season: Sequence[NamedSession], holders: Collection[int]) -> list[SessionBox]:
    """A season's boxes, in date order. Up to `LAST_RULE_SEASON` one with no short name holds what the one-time fill would
    store, which is what its pages show, so it is not listed as missing before the fill has run or once it is cleared."""
    boxes = sorted((s for s in season if _has_box(s, holders)), key=lambda s: (s.start_date, s.cm_id))
    ruled: dict[int, Names] = {}
    if boxes and boxes[0].year <= LAST_RULE_SEASON:
        cleared = [s if s.short_name else replace(s, tiny_name="", names_given_for="") for s in boxes]
        # Without who signed up, which only tells one season's unused copies apart.
        filled = filled_names(cleared, {s.cm_id for s in boxes}, holders)
        ruled = {f.session.cm_id: f.names for f in filled}

    def box(s: NamedSession) -> SessionBox:
        rule = ruled.get(s.cm_id, NO_NAMES)
        renamed = _stored(s) != NO_NAMES and s.names_given_for != s.name
        return SessionBox(
            s, Names(s.short_name or rule.short, s.tiny_name or rule.tiny), s.names_given_for if renamed else ""
        )

    return [box(s) for s in boxes]


# -- a save --------------------------------------------------------------------------------------------------------------


def checked_names(
    season: Sequence[NamedSession], asked: Mapping[int, Names], holders: Collection[int]
) -> dict[int, Names]:
    """The names to write for each CampMinder id in `asked`, tidied; raises `SessionNamesError` when one can't stand.

    Every name is checked against the season as it will be after the save, so two sessions may swap theirs.
    """
    boxes = {s.cm_id: s for s in season if _has_box(s, holders)}
    if unknown := sorted(set(asked) - set(boxes)):
        raise SessionNamesError(f"Session {unknown[0]} takes no short name this season.")
    new = {cm_id: Names(_tidy(n.short), _tidy(n.tiny)) for cm_id, n in asked.items()}
    after = {cm_id: new.get(cm_id, _stored(s)) for cm_id, s in boxes.items()}
    # What somebody typed first: that is what they can put right
    for check in (_problem, _blank_problem):
        for cm_id, names in new.items():
            problem = check(cm_id, names, boxes, after)
            if problem is not None:
                raise SessionNamesError(f"{boxes[cm_id].name}: {problem}")
    return new


def _problem(cm_id: int, names: Names, boxes: Mapping[int, NamedSession], after: Mapping[int, Names]) -> str | None:
    if len(names.short) > SHORT_MAX:
        return f"the short name has {len(names.short)} characters. {SHORT_MAX} fit."
    if len(names.tiny) > TINY_MAX:
        return f"the tiny name has {len(names.tiny)} characters. {TINY_MAX} fit."
    others = [(s, after[other]) for other, s in boxes.items() if other != cm_id]
    if names.short and _same(names.short) in {_same(_shown(s, n, "short")) for s, n in others}:
        return f'another session is already "{names.short}".'
    if names.tiny and _same(names.tiny) in {_same(_shown(s, n, "tiny")) for s, n in others}:
        return f'another session\'s tiny name is already "{names.tiny}".'
    return None


def _blank_problem(
    cm_id: int, names: Names, boxes: Mapping[int, NamedSession], after: Mapping[int, Names]
) -> str | None:
    """A box left blank shows the next longer name. A page can't tell that from a name staff gave another session, as
    neither has a longer one to move to."""
    instead = names.short or boxes[cm_id].name
    others = [n for other, n in after.items() if other != cm_id]
    if not names.short and _same(instead) in {_same(n.short) for n in others}:
        return f'with no short name it shows "{instead}", and that is another session\'s.'
    if not names.tiny and _same(instead) in {_same(n.tiny) for n in others}:
        return f'with no tiny name it shows "{instead}", and that is another session\'s tiny name.'
    return None


# -- a new season --------------------------------------------------------------------------------------------------------


@dataclass(frozen=True)
class CarriedNames:
    short: str
    tiny: str
    # The CampMinder name they were given for, last season's: when this season's differs, staff are asked to look.
    given_for: str


def carried_names(
    year: int, sessions: Sequence[NamedSession], lineages: SessionLineages, holders: Collection[int]
) -> dict[int, CarriedNames]:
    """The names each session of `year` that nobody has named yet takes from the session it continues.

    `sessions` is every session of every season. A session with no forerunner takes none, nor does one that several
    sessions became, or that several became: whose names it should have is for staff to say. A name that another
    session of the season shows is not taken either.
    """
    season = [s for s in sessions if s.year == year and _has_box(s, holders)]
    source = {s.cm_id: before for s in season if (before := _forerunner(s, sessions, lineages)) is not None}
    # Counted over the whole season: a half of a split that staff named or cleared is still a half.
    continued = Counter((before.year, before.cm_id) for before in source.values())
    after = {s.cm_id: _stored(s) for s in season}
    boxes = {s.cm_id: s for s in season}
    carried: dict[int, CarriedNames] = {}
    for cm_id, before in source.items():
        if boxes[cm_id].names_given_for or after[cm_id] != NO_NAMES or continued[(before.year, before.cm_id)] > 1:
            continue
        names = _free(cm_id, _stored(before), boxes, after)
        if names != NO_NAMES:
            after[cm_id] = names
            carried[cm_id] = CarriedNames(names.short, names.tiny, before.names_given_for or before.name)
    return carried


def _forerunner(
    session: NamedSession, sessions: Sequence[NamedSession], lineages: SessionLineages
) -> NamedSession | None:
    """The one session this one continues, in the newest earlier season that has it."""
    by_ref = {(s.year, s.cm_id): s for s in sessions}
    for season in range(session.year - 1, min(s.year for s in sessions) - 1, -1):
        if session.session_type in SCOPE_TYPES:
            found = lineages.same_session_in(session.year, session.cm_id, season)
            earlier = [by_ref[(int(s.year), int(s.cm_id))] for s in found if int(s.year) < session.year]
        else:
            same = by_ref.get((season, session.cm_id))
            earlier = [same] if same is not None and same.session_type == session.session_type else []
        if earlier:
            return earlier[0] if len(earlier) == 1 else None
    return None


def _free(cm_id: int, names: Names, boxes: Mapping[int, NamedSession], after: Mapping[int, Names]) -> Names:
    """`names` without the ones that can't stand. A tiny name never comes over alone."""
    if not names.short or _problem(cm_id, Names(names.short, ""), boxes, after) is not None:
        return NO_NAMES
    return names if _problem(cm_id, names, boxes, after) is None else Names(names.short, "")


# -- the one-time fill ---------------------------------------------------------------------------------------------------


@dataclass(frozen=True)
class FilledNames:
    """What the fill stores for one session (both blank: nothing), and why a name was left out."""

    session: NamedSession
    names: Names
    note: str


def filled_names(
    season: Sequence[NamedSession], signed_up: Collection[int], holders: Collection[int]
) -> list[FilledNames]:
    """One season's sessions that nobody has named, each with the names its pages print today.

    The year in front of a weekend's name goes ("2021 Family Camp 2"). `signed_up` is the sessions somebody ever signed
    up for: one nobody did gives way to one of the same name, since one season holds an unused second copy of every
    weekend. A name over the limit, or one that two sessions print, is left out: the page goes on printing what it does.
    """
    if any(s.year > LAST_RULE_SEASON for s in season):
        raise ValueError(f"The fill names seasons up to {LAST_RULE_SEASON} only")
    boxes = {s.cm_id: s for s in season if s.session_type != ADULT_REG_TYPE and s.cm_id not in holders}
    unnamed = [s for s in boxes.values() if not s.names_given_for and _stored(s) == NO_NAMES]
    rule = {s.cm_id: _rule_names(s) for s in unnamed}
    used = {_same(rule[s.cm_id].short) for s in unnamed if s.cm_id in signed_up}
    spare = {s.cm_id for s in unnamed if s.cm_id not in signed_up and _same(rule[s.cm_id].short) in used}
    # Only names that are, or will be, stored can be in the way.
    after = {s.cm_id: _stored(s) for s in boxes.values() if _stored(s) != NO_NAMES}
    after |= {cm_id: names for cm_id, names in rule.items() if cm_id not in spare}
    return [
        FilledNames(s, NO_NAMES, "no name: nobody signed up, and another session has its name")
        if s.cm_id in spare
        else _filled(s, rule[s.cm_id], boxes, after)
        for s in unnamed
    ]


def _rule_names(session: NamedSession) -> Names:
    name = without_year(session.name) if session.session_type == "family" else session.name
    short, tiny = (_tidy(rule_name(name, session.session_type, form)) for form in ("short", "tiny"))
    return Names(short, "" if tiny == short else tiny)


def _filled(
    s: NamedSession, names: Names, boxes: Mapping[int, NamedSession], after: Mapping[int, Names]
) -> FilledNames:
    others = {cm_id: boxes[cm_id] for cm_id in after}
    if problem := _problem(s.cm_id, Names(names.short, ""), others, after):
        return FilledNames(s, NO_NAMES, f"no name: {problem}")
    if problem := _problem(s.cm_id, names, others, after):
        return FilledNames(s, Names(names.short, ""), f"no tiny name: {problem}")
    return FilledNames(s, names, "" if names.tiny else "no tiny name: the short one shows")
