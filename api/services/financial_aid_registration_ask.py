"""What a family typed at registration: a signal Form intake shows, never a request.

NO REQUEST COMES FROM IT, in any program from 2027 (owner 2026-12-25: "we do not create requests based solely on the
intent to apply for aid at the registration form"). A request comes from that program's own aid form, from staff (Add a
Request...) or from a match CampMinder posted. Until that ruling a rule here made one (PR 4b, #3270, reworked by OD-19);
nothing makes them any more, and one it left stored reads and works as an added request
(financial_aid_intake_types.request_origin). Before 2027 only an adult weekend's request may still rest on the amount
(financial_aid_household.ADULT_WEEKEND_FORM_ONLY_FIRST_SEASON).

CampMinder keeps one "financial assistance" ask per camper per season (CA-FinancialAssistanceAmount), typed on the
registration form, with no session on it. PR 4a keeps our own dated copy of every value it held
(aid_registration_ask_history). This module ties each captured ask to the registration it was typed at, by date, so Form
intake can say, on an enrolled session no request holds, whether the amount could be for it. Pure: Form intake reads the
inputs and calls `registration_ask_facts`; intake never does.

THE MATCH (design §3, reworked by OD-19, owner rulings 2026-12-08). The camper ask is ONE field on the registration
form shared by summer, B*Mitzvah and Family Camp ("that one 'summer/fc' form that is shared"); the adult-weekend ask
(WW-) is its own field and is not read here. Only ENROLLED (status 2) registrations count (ruling 2: "if they aren't
enrolled, they can't fill out the actual aid form, only the indicator they may ask for aid"). An AG or embedded
session and the main session it sits under (`parent_cm_id`) count as one registration. Then, per camper:
  - ALWAYS AMBIGUOUS (ruling 1 = b, "still conservative on the criteria guessing"): two or more of their enrolled
    registrations in FILED buckets (filed for the camper, or for Family Camp the household: `Filings`) that no active
    request holds make every ask of theirs ambiguous for every one of them, whatever the dates. A registration in a
    bucket nobody filed for them does not count here (owner 2026-12-09): Noah's unfiled Family Camp 3 does not make his
    summer ask unclear. Anything less sure than an active request (an unmatched candidate, a duplicate) holds nothing.
  - otherwise each history row H with an ask above $0 and a time that parses is matched by date over ALL their
    enrolled registrations in those buckets, held or not, filed or not (an ask typed the day of an unfiled registration
    may have been for it, so which one it was for is still a guess): S(H) is those H was typed at. An ask counts from
    the day its registration was SUBMITTED, in West Coast days (owner 2026-12-22, "keep the [time] it was
    submitted/applied", "pacific"), so that is a registration whose day (`effective_date`) is within one day of H's
    Pacific day, or that sat half-finished when H was typed (`_submitted_later`: the sync saw it `incomplete`, first no
    later than an hour after H, and saw it sent in after H) with H still the amount when it was submitted, or whose
    status date (`enrollment_date`) is within 24 hours of H. One registration: H is TIED to it. Two or more: H is
    AMBIGUOUS for every one. None: H belongs to no registration of those kinds.
One bucket's money is never tied to another (IN-BUCKETS, owner 2026-10-28).

THE FACTS are about sessions in a bucket this season's aid form is filed for, for THIS camper (owner 2026-12-09: "each
child needs their own form, basically"; Family Camp by the household), on which no request stands or may stand (HELD: a
request in any status but withdrawn, or the candidates of an unmatched one):
  - AMBIGUOUS: the ask could be for another open registration too;
  - UNATTRIBUTED: the camper has an ask, but none typed at this registration; `predates` when every ask is older.
A session whose ask is tied to it has no fact: nothing is unclear about the amount, the aid form just doesn't list the
session. In a bucket nobody filed the amount is Registration ask only, which Form intake says without this module.

FAMILY CAMP is the family's (person 0, household x session): any camper's ask unclear makes it ambiguous, tied asks that
are not ONE amount make it ambiguous with `asks_differ` (never summed, never the largest), and with none tied it is
unattributed."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from typing import Any, Final

from api.services.camp_calendar import CAMP_TZ
from api.services.financial_aid_intake_types import (
    PROGRAM_BMITZVAH,
    PROGRAM_FAMILY_CAMP,
    PROGRAM_SUMMER,
    STATUS_ACTIVE,
    STATUS_WITHDRAWN,
    FaRow,
    RequestRecord,
    SessionRow,
)
from api.services.financial_aid_session_resolver import PROGRAM_SESSION_TYPES

# The first season Form intake reads the dated amounts for; 2026, the tie-off season, reads as it did.
ASK_DATES_FIRST_SEASON: Final = 2027
# CampMinder's custom-field DEFINITION id for CA-FinancialAssistanceAmount (configuration, not a person). PR 4a also
# records WW-FA Amount (209090), the adult-weekend slot; this module reads only the camper ask.
REGISTRATION_ASK_FIELD_CM_ID: Final = 28906
ASK_HISTORY_COLLECTION: Final = "aid_registration_ask_history"

ENROLLED: Final = 2
_DAY_WINDOW: Final = timedelta(days=1)
_STATUS_WINDOW: Final = timedelta(hours=24)
# The enrollment sync is hourly, so a registration is first seen up to an hour after the family saved it.
_SEEN_WINDOW: Final = timedelta(hours=1, minutes=5)
_UNMATCHED_FLAG: Final = "unmatched_session"


@dataclass(frozen=True)
class AskHistoryRow:
    """One aid_registration_ask_history row for the camper ask (field 28906): the value CampMinder held from
    `source_changed_at` (its last_updated, verbatim text). `created` orders rows of one instant (the table's
    autodate)."""

    person_cm_id: int
    amount: float
    source_changed_at: str
    observed_at: str = ""
    created: str = ""


@dataclass(frozen=True)
class AttendeeDates:
    """One attendees row of the season, ANY status, with its two dates (PocketBase strings, "" when unknown):
    `effective_date` the registration day (CampMinder's EffectiveDate: a status change keeps it, a CampMinder bulk
    action can re-date it), `enrollment_date` the date the status last changed (PostDate). `first_seen` is when the
    sync first saw the row, half-finished (`incomplete`) registrations included; `finished` when it first saw a
    half-finished one sent in, "" for a registration it never saw half-finished."""

    person_cm_id: int
    household_cm_id: int
    session_cm_id: int
    status_id: int
    effective_date: str
    enrollment_date: str
    first_seen: str = ""
    finished: str = ""


@dataclass(frozen=True)
class AskFact:
    """An enrolled session no request holds, that no ask can be tied to (ambiguous or unattributed). `amount` is the
    camper's newest ask above $0; `predates` (unattributed only): every ask is older than this registration. A Family Camp fact
    is the FAMILY's (person 0); `asks_differ` (ambiguous only): its campers' tied asks are not one amount."""

    household_cm_id: int
    person_cm_id: int
    session_cm_id: int
    amount: float
    predates: bool = False
    asks_differ: bool = False


@dataclass(frozen=True)
class RegistrationAskFacts:
    ambiguous: tuple[AskFact, ...] = ()
    unattributed: tuple[AskFact, ...] = ()


def parse_instant(text: Any) -> datetime | None:
    """A time as CampMinder or PocketBase writes it ("2027-10-01T17:02:11.000+00:00", "2027-10-01 17:02:11.000Z",
    "2027-10-01"), in UTC; a naive one is UTC. None when blank, unparseable or CampMinder's empty date (year 1, which
    has no Pacific day): such a row is never matched."""
    if isinstance(text, datetime):
        at = text
    else:
        value = str(text or "").strip()
        if not value:
            return None
        try:
            at = datetime.fromisoformat(value)
        except ValueError:
            return None
    try:
        at = at.replace(tzinfo=UTC) if at.tzinfo is None else at.astimezone(UTC)
        at.astimezone(CAMP_TZ)
    except OverflowError:
        return None
    return at


def _day(text: str) -> date | None:
    at = parse_instant(text)
    return at.date() if at is not None else None


def _pacific_day(at: datetime) -> date:
    return at.astimezone(CAMP_TZ).date()


def ask_program(session: SessionRow | None) -> str | None:
    """The bucket of a session whose registration shares the camper ask: summer (TWR's `teen` and the in-training
    types included), B*Mitzvah or Family Camp. None for adult weekends (their own ask, WW-), Hebrew school, school,
    other."""
    if session is None:
        return None
    for program in (PROGRAM_BMITZVAH, PROGRAM_SUMMER, PROGRAM_FAMILY_CAMP):
        if session.session_type in PROGRAM_SESSION_TYPES[program]:
            return program
    return None


@dataclass(frozen=True)
class Filings:
    """Who filed this season's CampMinder aid form for which bucket (IN-BUCKETS, owner 2026-10-28), per the owner's
    2026-12-09 ruling ("each child needs their own form, basically ... summer and tbm be per camper, not family"):
    summer and B*Mitzvah per CAMPER, keyed (household, person), when that camper's OWN row answers the question;
    Family Camp per HOUSEHOLD, when any of its rows answers it (a Family Camp request is the family's). CampMinder's
    aid form covers no adult weekend; the adult aid Google Form files per PERSON
    (financial_aid_google_form.form_filed_programs), and Form intake adds it. Only seasons from
    ASK_DATES_FIRST_SEASON (2027) read it, so it needs no gate of its own for IB-2."""

    camper: Mapping[tuple[int, int], frozenset[str]] = field(default_factory=dict)
    family: frozenset[int] = frozenset()

    def programs(self, household: int, person: int) -> frozenset[str]:
        """The buckets filed for this subject: a camper's own summer / B*Mitzvah answers and their household's Family
        Camp filing; a household row (person 0) has only Family Camp."""
        own = self.camper.get((household, person), frozenset()) if person > 0 else frozenset()
        return (own | {PROGRAM_FAMILY_CAMP}) if household in self.family else own

    def filed(self, household: int, person: int, program: str | None) -> bool:
        return program is not None and program in self.programs(household, person)


def filings(fa_rows: Iterable[FaRow]) -> Filings:
    """The season's filings (Filings) from the FA mirror. A row with no household files nothing."""
    camper: dict[tuple[int, int], set[str]] = defaultdict(set)
    family: set[int] = set()
    for r in fa_rows:
        if r.household_cm_id <= 0:
            continue
        for program, answer in ((PROGRAM_SUMMER, r.summer_program), (PROGRAM_BMITZVAH, r.tbm_program)):
            if answer.strip() and r.person_cm_id > 0:
                camper[(r.household_cm_id, r.person_cm_id)].add(program)
        if r.fc_program.strip():
            family.add(r.household_cm_id)
    return Filings({key: frozenset(programs) for key, programs in camper.items()}, frozenset(family))


def _request_candidates(request: RequestRecord) -> list[int]:
    for flag in request.flags:
        if flag.get("code") == _UNMATCHED_FLAG:
            return [int(c) for c in (flag.get("detail") or {}).get("candidates", [])]
    return []


def _held(requests: Iterable[RequestRecord]) -> tuple[defaultdict[int, set[int]], defaultdict[int, set[int]]]:
    """The sessions a request stands on, or may stand on (every candidate of an unmatched one), in any status but
    withdrawn: per camper, and per household for its Family Camp requests (person 0)."""
    camper: defaultdict[int, set[int]] = defaultdict(set)
    family: defaultdict[int, set[int]] = defaultdict(set)
    for request in requests:
        if request.status == STATUS_WITHDRAWN:
            continue
        sids = {request.session_cm_id} if request.session_cm_id else set(_request_candidates(request))
        if request.person_cm_id > 0:
            camper[request.person_cm_id].update(sids)
        elif request.household_cm_id > 0:
            family[request.household_cm_id].update(sids)
    return camper, family


def _clearly_held(requests: Iterable[RequestRecord]) -> tuple[defaultdict[int, set[int]], defaultdict[int, set[int]]]:
    """The sessions CLEARLY held (OD-19, owner 2026-12-08 "still conservative on the criteria guessing"): the ACTIVE
    requests' own, as `_held` keys them. Any other registration counts as open, so a doubt reads ambiguous."""
    return _held(r for r in requests if r.status == STATUS_ACTIVE and r.session_cm_id > 0)


def _submitted_later(ask_at: datetime, row: AttendeeDates) -> date | None:
    """The day this registration was submitted, when the ask was typed on an earlier day while it sat half-finished.
    `finished` is the proof that it did: a CampMinder bulk approval re-dates a registration sent in long before."""
    submitted, seen, finished = _day(row.effective_date), parse_instant(row.first_seen), parse_instant(row.finished)
    if submitted is None or seen is None or finished is None or not seen - _SEEN_WINDOW <= ask_at <= finished:
        return None
    return submitted if _pacific_day(ask_at) < submitted else None


def _matches(ask_at: datetime, row: AttendeeDates, entered: Iterable[datetime] = ()) -> bool:
    """Whether the ask was typed at this registration. `entered`: when each of the camper's amounts, $0 included, was
    entered. One replaced by the day a half-finished registration was submitted was not submitted with it."""
    registered = _day(row.effective_date)
    if registered is not None and abs(_pacific_day(ask_at) - registered) <= _DAY_WINDOW:
        return True
    submitted = _submitted_later(ask_at, row)
    if submitted is not None and not any(ask_at < at and _pacific_day(at) <= submitted for at in entered):
        return True
    status_at = parse_instant(row.enrollment_date)
    return status_at is not None and abs(ask_at - status_at) <= _STATUS_WINDOW


def _registrations(matched: set[int], sessions: Mapping[int, SessionRow]) -> dict[int, set[int]]:
    """The matched sessions as registrations: an AG or embedded session and its parent main session, both matched,
    are one registration, keyed by the parent."""
    units: dict[int, set[int]] = defaultdict(set)
    for sid in matched:
        parent = sessions[sid].parent_cm_id if sid in sessions else 0
        units[parent if parent > 0 and parent in matched else sid].add(sid)
    return units


@dataclass(frozen=True)
class _Ask:
    at: datetime
    order: tuple[str, str]
    amount: float

    @property
    def rank(self) -> tuple[datetime, tuple[str, str]]:
        return (self.at, self.order)


@dataclass
class _FamilyOutcome:
    """One Family Camp session of one household: what each enrolled asker's ask said about it."""

    tied: list[_Ask] = field(default_factory=list)
    unclear: list[_Ask] = field(default_factory=list)  # each unclear camper's newest ask
    unattributed: list[tuple[_Ask, bool]] = field(default_factory=list)  # (newest ask, predates)


def registration_ask_facts(
    year: int,
    *,
    fa_rows: Sequence[FaRow],
    sessions: Sequence[SessionRow],
    attendees: Sequence[AttendeeDates],
    history: Sequence[AskHistoryRow],
    requests: Sequence[RequestRecord],
) -> RegistrationAskFacts:
    """What can't be told about the amounts typed at registration (module docstring). Nothing before
    ASK_DATES_FIRST_SEASON."""
    if year < ASK_DATES_FIRST_SEASON:
        return RegistrationAskFacts()
    by_id = {s.cm_id: s for s in sessions}
    filed = filings(fa_rows)
    held_camper, held_family = _held(requests)
    clear_camper, clear_family = _clearly_held(requests)

    asks: dict[int, list[_Ask]] = defaultdict(list)
    entered: dict[int, list[datetime]] = defaultdict(list)
    for row in history:
        at = parse_instant(row.source_changed_at)
        if row.person_cm_id <= 0 or at is None:
            continue
        entered[row.person_cm_id].append(at)
        if row.amount > 0:
            asks[row.person_cm_id].append(_Ask(at, (row.created, row.observed_at), float(row.amount)))
    # Ruling 2 (OD-19): only an ENROLLED registration counts. "If they aren't enrolled, they can't fill out the actual
    # aid form, only the indicator they may ask for aid."
    enrolled_by_person: dict[int, list[AttendeeDates]] = defaultdict(list)
    for a in attendees:
        if a.status_id == ENROLLED and ask_program(by_id.get(a.session_cm_id)) is not None:
            enrolled_by_person[a.person_cm_id].append(a)

    ambiguous: list[AskFact] = []
    unattributed: list[AskFact] = []
    families: dict[tuple[int, int], _FamilyOutcome] = defaultdict(_FamilyOutcome)
    for person in sorted(asks):
        rows = enrolled_by_person.get(person, [])
        home = {r.session_cm_id: r.household_cm_id for r in rows}
        programs = {sid: ask_program(by_id.get(sid)) for sid in home}

        # A Family Camp session's requests are the household's; any other's, the camper's.
        kin = {sid: home[sid] for sid, program in programs.items() if program == PROGRAM_FAMILY_CAMP}
        held = {sid for sid in home if sid in (held_family[kin[sid]] if sid in kin else held_camper[person])}
        clear = {sid for sid in home if sid in (clear_family[kin[sid]] if sid in kin else clear_camper[person])}
        # Per camper (owner 2026-12-09): summer and B*Mitzvah by the camper's own form row, Family Camp by the household.
        filed_here = {sid: filed.filed(home[sid], person, programs[sid]) for sid in home}
        open_sessions = [sid for sid in sorted(home) if filed_here[sid] and sid not in held]
        if not open_sessions:
            continue
        units = _registrations(set(home), by_id)
        tied: dict[int, _Ask] = {}
        unclear: set[int] = set()
        # The other sessions of a clearly held registration (one registration is one request): no fact on them.
        covered: set[int] = set()
        # Only registrations in filed buckets count as open (owner 2026-12-09).
        open_units = [unit for unit in units.values() if clear.isdisjoint(unit) and any(filed_here[s] for s in unit)]
        if len(open_units) > 1:
            # OD-19 ruling 1 (b): two or more enrolled registrations no request clearly holds share one ask field, so
            # the ask cannot be split between them, whatever its dates.
            unclear.update(sid for unit in open_units for sid in unit)
            covered.update(sid for unit in units.values() if unit not in open_units for sid in unit)
        else:
            for found in asks[person]:
                # Matched over EVERY enrolled registration, held or not (conservative: a held one the same day still
                # leaves which registration the ask was for a guess).
                matched = _registrations(
                    {r.session_cm_id for r in rows if _matches(found.at, r, entered[person])}, by_id
                )
                for sid in (sid for unit in matched.values() for sid in unit):
                    if len(matched) > 1:
                        unclear.add(sid)
                    elif sid not in tied or found.rank > tied[sid].rank:
                        tied[sid] = found
        newest = max(asks[person], key=lambda a: a.rank)
        for sid in open_sessions:
            household, family = home[sid], sid in kin
            chosen = tied.get(sid)
            if chosen is not None:
                if family:
                    families[(household, sid)].tied.append(chosen)
            elif sid in unclear:
                if family:
                    families[(household, sid)].unclear.append(newest)
                else:
                    ambiguous.append(AskFact(household, person, sid, newest.amount))
            elif sid not in covered:
                predates = _predates(asks[person], [r for r in rows if r.session_cm_id == sid])
                if family:
                    families[(household, sid)].unattributed.append((newest, predates))
                else:
                    unattributed.append(AskFact(household, person, sid, newest.amount, predates))
    for (household, sid), outcome in sorted(families.items()):
        _family_facts(household, sid, outcome, ambiguous, unattributed)
    return RegistrationAskFacts(tuple(ambiguous), tuple(unattributed))


def _predates(asks: Sequence[_Ask], here: Sequence[AttendeeDates]) -> bool:
    """Every ask is older than this registration. One typed on it while it sat half-finished, then replaced, was not for
    another session."""
    registered = min((d for r in here if (d := _day(r.effective_date)) is not None), default=None)
    return registered is not None and all(
        _pacific_day(a.at) < registered - _DAY_WINDOW and not any(_submitted_later(a.at, r) is not None for r in here)
        for a in asks
    )


def _family_facts(
    household: int, sid: int, outcome: _FamilyOutcome, ambiguous: list[AskFact], unattributed: list[AskFact]
) -> None:
    """A Family Camp weekend's fact, the FAMILY's (person 0; module docstring)."""
    if outcome.unclear:
        newest = max(outcome.unclear, key=lambda a: a.rank)
        ambiguous.append(AskFact(household, 0, sid, newest.amount))
    elif outcome.tied:
        newest = max(outcome.tied, key=lambda a: a.rank)
        if len({round(a.amount, 2) for a in outcome.tied}) > 1:
            ambiguous.append(AskFact(household, 0, sid, newest.amount, asks_differ=True))
    elif outcome.unattributed:
        newest = max((a for a, _ in outcome.unattributed), key=lambda a: a.rank)
        predates = all(p for _, p in outcome.unattributed)
        unattributed.append(AskFact(household, 0, sid, newest.amount, predates))
