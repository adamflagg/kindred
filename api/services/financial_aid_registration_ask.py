"""The registration-ask rule (PR 4b; owner ruling #8 = 8a, 2026-10-16): a registration aid ask makes a request, 2027 on.

CampMinder keeps one "financial assistance" ask per camper per season (CA-FinancialAssistanceAmount), typed on the
registration form, with no session on it. PR 4a keeps our own dated copy of every value it held
(aid_registration_ask_history). This module ties each captured ask to the registration it was typed at, by date, and,
in a bucket the season's aid form FILED FOR THAT CAMPER (IN-BUCKETS; per camper, owner 2026-12-09), makes the request
the family asked for there: a TWR or another summer session beside the camper's OWN summer answer (a summer answer
reaches TWR only when it names it: financial_aid_session_resolver), a B*Mitzvah beside their own B*Mitzvah answer, a
second Family Camp session's family request beside the household's Family Camp filing. A sibling's form files nothing
for a camper ("each child needs their own form, basically"): the amount alone stays a signal (IN-FORM-ONLY). Pure:
intake's build reads the inputs, calls `registration_ask_additions`, and writes what it returns in its own one
operation; Form intake calls it to explain why a session got no request.

THE MATCH (design §3, reworked by OD-19, owner rulings 2026-12-08). The camper ask is ONE field on the registration
form shared by summer, B*Mitzvah and Family Camp ("that one 'summer/fc' form that is shared"); the adult-weekend ask
(WW-) is its own field and is not read here. Only ENROLLED (status 2) registrations count (ruling 2: "if they aren't
enrolled, they can't fill out the actual aid form, only the indicator they may ask for aid"). An AG or embedded
session and the main session it sits under (`parent_cm_id`) count as one registration. Then, per camper:
  - ALWAYS AMBIGUOUS (ruling 1 = b, "still conservative on the criteria guessing"): two or more of their enrolled
    registrations in FILED buckets (filed for the camper, or for Family Camp the household: `Filings`) that nothing
    CLEARLY holds (`_clear_holds`: a spec resolved to it this run, an active request on it, a live addition on it; for
    Family Camp, the FAMILY's own) make every ask of theirs ambiguous for every one of them, whatever the dates. A
    registration in a bucket nobody filed for them is never a target, so it does not count here (owner 2026-12-09):
    Noah's unfiled Family Camp 3 does not make his summer ask unclear. Any doubt about a hold counts the registration
    open: the guess always falls toward ambiguous, never toward a request.
  - otherwise each history row H with an ask above $0 and a time that parses is matched by date over ALL their
    enrolled registrations in those buckets, held or not, filed or not (an ask typed the day of an unfiled registration
    may have been for it, so which one it was for is still a guess): S(H) is those H was typed at. An ask counts from
    the day its registration was SUBMITTED, in West Coast days (owner 2026-12-22, "keep the [time] it was
    submitted/applied", "pacific"), so that is a registration whose day (`effective_date`) is within one day of H's
    Pacific day, or that sat half-finished when H was typed (`_submitted_later`: the sync saw it `incomplete`, first no
    later than an hour after H, and saw it sent in after H) with H still the amount when it was submitted, or whose
    status date (`enrollment_date`) is within 24 hours of H. One registration:
    H is ATTRIBUTED to it (of several rows, the latest wins). Two or more: H is AMBIGUOUS for every one. None: H belongs
    to no registration of those kinds.
The rule still never attributes one bucket's money to another (IN-BUCKETS, owner 2026-10-28).

FAMILY CAMP (ruling 1, "families request for FC"): a Family Camp request is the family's (person 0, household x
session), as a form-made one is, and intake prices it the same way (billed headcount). It is made from the asks of the
household's campers enrolled in that session: any of them ambiguous makes it ambiguous; the attributable asks must all
be ONE amount (never summed, never the largest), else it is ambiguous with `asks_differ`.

THE FIRING RULE (design §4.1). A camper's enrollment gets one addition when all hold:
  1. year >= REGISTRATION_ASK_RULE_FIRST_SEASON (2027);
  2. this season's aid form is filed FOR THE SESSION'S BUCKET (IN-BUCKETS; IB-1), for THIS camper (owner 2026-12-09):
     the camper's own form row answers the summer question for a summer session, the B*Mitzvah question for a
     B*Mitzvah; for Family Camp, some row of the household answers the Family Camp question (the family's request). A
     sibling's answer files nothing for them, a Family Camp or B*Mitzvah filing alone makes no summer request, and a
     summer filing makes no B*Mitzvah one;
  3. the enrollment is status 2, in a session the summer program can name (TWR's `teen` included), a B*Mitzvah or a
     Family Camp; never Hebrew school, school or other;
  4. the session is not HELD for the camper (below); a Family Camp session is not held by any family request of the
     household in any status but withdrawn, on it or with it among its candidates;
  5. an ask above $0 is attributed to it (Family Camp: every attributable ask is the same amount);
  6. NO aid_request_additions row of any source, live or retired, exists for (year, camper, session), or for Family
     Camp (year, household, person 0, session). This is what makes the rule idempotent and makes Remove permanent: a
     removed rule-made request is never made again.

HELD (design §4.2). A session is held for the camper when one of their specs this run resolved to it, when it is a
candidate of an unmatched spec or request of theirs, or when they have a request on it in any status but withdrawn.
There is no TWR exception any more (OD-19, owner 2026-12-08): from 2027 the resolver makes TWR a candidate of a summer
answer only when the answer names Teen Winter Retreat, so an in-training camper also in TWR has their summer request
resolved to the in-training session, and TWR is left open for its ask.

DURABLE (design §4.3). The addition is a stored input with its ask frozen at the attributed amount. A later amount,
a $0 or a new registration in CampMinder never touches it; staff Remove it (permanently) or Cancel it. A later amount
is SHOWN (OD-19 ruling 3, `ask_changes`): "Family's ask is now $X (changed <date>); this request was made at $Y", and
Form intake's Needs a look carries it until staff Mark Reviewed it. A camper who leaves the session keeps the request
with `not_enrolled` for staff (it is staff-resolved), and the next run can make the request on the session they are
now enrolled in.

The facts it returns beside the additions are the open enrollments the rule could NOT tie to an ask: AMBIGUOUS (the
ask's day registered more than one session) and UNATTRIBUTED (the camper has an ask, but none typed at this
registration; `predates` when every ask is older than it). Intake's report counts them and Form intake shows them as
a why-not."""

from __future__ import annotations

import re
from collections import defaultdict
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import UTC, date, datetime, timedelta
from typing import Any, Final

from api.constants.collections import AID_REQUEST_ADDITIONS
from api.services.camp_calendar import CAMP_TZ
from api.services.financial_aid_household import RequestSpec
from api.services.financial_aid_intake_types import (
    ADDITION_SOURCE_REGISTRATION_ASK,
    PROGRAM_BMITZVAH,
    PROGRAM_FAMILY_CAMP,
    PROGRAM_SUMMER,
    RESOLUTION_STAFF,
    STATUS_ACTIVE,
    STATUS_WITHDRAWN,
    AdditionRecord,
    FaRow,
    RequestRecord,
    SessionRow,
)
from api.services.financial_aid_intake_types import (
    # The rule's own gate, re-exported here; intake_types holds it because the resolver reads it too.
    REGISTRATION_ASK_RULE_FIRST_SEASON as REGISTRATION_ASK_RULE_FIRST_SEASON,
)
from api.services.financial_aid_session_resolver import PROGRAM_SESSION_TYPES
from bunking.financial_aid.change_log import AidWrite, new_record_id

REGISTRATION_ASK_ACTOR: Final = "system:registration_ask"
# CampMinder's custom-field DEFINITION id for CA-FinancialAssistanceAmount (configuration, not a person). PR 4a also
# records WW-FA Amount (209090), the adult-weekend slot; this rule reads only the camper ask.
REGISTRATION_ASK_FIELD_CM_ID: Final = 28906
ASK_HISTORY_COLLECTION: Final = "aid_registration_ask_history"

ENROLLED: Final = 2
_DAY_WINDOW: Final = timedelta(days=1)
_STATUS_WINDOW: Final = timedelta(hours=24)
# The enrollment sync is hourly, so a registration is first seen up to an hour after the family saved it.
_SEEN_WINDOW: Final = timedelta(hours=1, minutes=5)
_UNMATCHED_FLAG: Final = "unmatched_session"
# The buckets the rule can make a request in (target_program), each only for a household that filed that bucket
# (IN-BUCKETS). Family Camp's request is the FAMILY's (person 0, household x session; OD-19, owner 2026-12-08).
_TARGET_BUCKETS: Final = (PROGRAM_SUMMER, PROGRAM_BMITZVAH, PROGRAM_FAMILY_CAMP)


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
    """An open enrollment the rule could not tie to an ask (ambiguous or unattributed). `amount` is the camper's
    newest ask above $0; `predates` (unattributed only): every ask is older than this registration. A Family Camp fact
    is the FAMILY's (person 0); `asks_differ` (ambiguous only): its campers' attributable asks are not one amount."""

    household_cm_id: int
    person_cm_id: int
    session_cm_id: int
    amount: float
    predates: bool = False
    asks_differ: bool = False


@dataclass(frozen=True)
class RegistrationAskResult:
    additions: tuple[AdditionRecord, ...] = ()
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


def target_program(session: SessionRow | None) -> str | None:
    """The program a rule-made request names for this session (_TARGET_BUCKETS), else None."""
    program = ask_program(session)
    return program if program in _TARGET_BUCKETS else None


@dataclass(frozen=True)
class Filings:
    """Who filed this season's CampMinder aid form for which bucket (IN-BUCKETS, owner 2026-10-28), per the owner's
    2026-12-09 ruling ("each child needs their own form, basically ... summer and tbm be per camper, not family"):
    summer and B*Mitzvah per CAMPER, keyed (household, person), when that camper's OWN row answers the question;
    Family Camp per HOUSEHOLD, when any of its rows answers it (a Family Camp request is the family's). CampMinder's
    aid form covers no adult weekend; the adult aid Google Form files per PERSON
    (financial_aid_google_form.form_filed_programs), and Form intake adds it. The rule only runs from
    REGISTRATION_ASK_RULE_FIRST_SEASON (2027), so it needs no gate of its own for IB-2."""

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


def held_sessions(specs: Iterable[RequestSpec], requests: Iterable[RequestRecord]) -> dict[int, set[int]]:
    """Per camper, the sessions held this run (§4.2): resolved specs, candidates of unmatched specs and requests, and
    every request in any status but withdrawn."""
    held: dict[int, set[int]] = defaultdict(set)
    for spec in specs:
        if spec.person_cm_id <= 0:
            continue
        if spec.resolution.session_cm_id:
            held[spec.person_cm_id].add(spec.resolution.session_cm_id)
        else:
            held[spec.person_cm_id].update(spec.resolution.candidates)
    for request in requests:
        if request.person_cm_id <= 0 or request.status == STATUS_WITHDRAWN:
            continue
        if request.session_cm_id:
            held[request.person_cm_id].add(request.session_cm_id)
        else:
            held[request.person_cm_id].update(_request_candidates(request))
    return held


def _family_blocked(specs: Iterable[RequestSpec], requests: Iterable[RequestRecord]) -> dict[int, set[int]]:
    """Per household, the Family Camp sessions a family request (person 0) of ANY kind already stands on or may stand
    on: a spec's session, or every candidate of an unmatched one, and the same of a request in any status but
    withdrawn. The rule never makes a second family request beside one of these."""
    blocked: dict[int, set[int]] = defaultdict(set)
    for spec in specs:
        if spec.person_cm_id == 0 and spec.household_cm_id > 0:
            found = spec.resolution.session_cm_id
            blocked[spec.household_cm_id].update({found} if found else set(spec.resolution.candidates))
    for request in requests:
        if request.person_cm_id == 0 and request.household_cm_id > 0 and request.status != STATUS_WITHDRAWN:
            found = request.session_cm_id
            blocked[request.household_cm_id].update({found} if found else set(_request_candidates(request)))
    return blocked


def _clear_holds(
    specs: Sequence[RequestSpec] | None, requests: Sequence[RequestRecord], additions: Iterable[AdditionRecord]
) -> tuple[dict[int, set[int]], dict[int, set[int]]]:
    """The sessions CLEARLY held (OD-19, owner 2026-12-08 "still conservative on the criteria guessing"), per camper
    and, for Family Camp, per household (person 0): a spec this run resolved to it (a staff-resolved request of the
    same key keeps its own session instead), an ACTIVE request on it, a LIVE addition of any source on it. Inside a
    build (`specs` given) the requests are the state BEFORE the run, so only this run's specs and the live additions
    hold: a request the run withdraws or moves holds nothing after it, as Form intake (no specs) then reads. Anything
    less sure (an unmatched candidate, a withdrawn, duplicate or duplicate_pending request, a retired addition) holds
    nothing here, so the registration counts as open and the ask falls toward ambiguous, never toward a request."""
    camper: dict[int, set[int]] = defaultdict(set)
    family: dict[int, set[int]] = defaultdict(set)

    def hold(household: int, person: int, sid: int) -> None:
        if sid <= 0:
            return
        if person > 0:
            camper[person].add(sid)
        elif household > 0:
            family[household].add(sid)

    if specs is not None:
        staff_kept = {r.key: r.session_cm_id for r in requests if r.session_resolution == RESOLUTION_STAFF}
        for spec in specs:
            hold(spec.household_cm_id, spec.person_cm_id, staff_kept.get(spec.key) or spec.resolution.session_cm_id)
    else:
        for request in requests:
            if request.status == STATUS_ACTIVE:
                hold(request.household_cm_id, request.person_cm_id, request.session_cm_id)
    for addition in additions:
        if addition.live:
            hold(addition.household_cm_id, addition.person_cm_id, addition.session_cm_id)
    return camper, family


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


def _money(amount: float) -> str:
    return f"${amount:,.0f}" if float(amount).is_integer() else f"${amount:,.2f}"


def ask_reason(amount: float, typed_at: datetime, submitted: date | None = None) -> str:
    """The evidence in words, in West Coast days. `submitted`: the later day its registration was sent in."""
    typed = f"CampMinder registration ask {_money(amount)}, typed {_pacific_day(typed_at).isoformat()}"
    if submitted is not None:
        return f"{typed} and submitted {submitted.isoformat()} with this session's registration"
    return f"{typed} at this session's registration"


_TYPED_ON: Final = re.compile(r"CampMinder registration ask \$[\d,.]+, typed (\d{4}-\d{2}-\d{2})\b")


def asked_day(reason: str) -> str:
    """The day the amount was typed (YYYY-MM-DD), read back from the rule's own `ask_reason`; "" from any other text."""
    found = _TYPED_ON.match(reason)
    return found.group(1) if found is not None else ""


@dataclass(frozen=True)
class _Ask:
    at: datetime
    order: tuple[str, str]
    amount: float
    captured: str = ""
    submitted: date | None = None

    @property
    def rank(self) -> tuple[datetime, tuple[str, str]]:
        return (self.at, self.order)


@dataclass
class _FamilyOutcome:
    """One Family Camp session of one household: what each enrolled asker's ask said about it."""

    attributed: list[_Ask] = field(default_factory=list)
    unclear: list[_Ask] = field(default_factory=list)  # each unclear camper's newest ask
    unattributed: list[tuple[_Ask, bool]] = field(default_factory=list)  # (newest ask, predates)


def registration_ask_additions(
    year: int,
    *,
    fa_rows: Sequence[FaRow],
    sessions: Sequence[SessionRow],
    attendees: Sequence[AttendeeDates],
    history: Sequence[AskHistoryRow],
    additions: Sequence[AdditionRecord],
    requests: Sequence[RequestRecord],
    specs: Iterable[RequestSpec] | None = None,
) -> RegistrationAskResult:
    """The additions the rule makes this run, and the open enrollments it could not tie to an ask (module docstring).
    `specs` are intake's for this run (Form intake, reading after the run, passes None and reads the requests);
    `additions` are the season's, retired ones included. Nothing at all before the rule's first season."""
    if year < REGISTRATION_ASK_RULE_FIRST_SEASON:
        return RegistrationAskResult()
    run_specs = list(specs) if specs is not None else None
    by_id = {s.cm_id: s for s in sessions}
    filed = filings(fa_rows)
    held = held_sessions(run_specs or (), requests)
    blocked = _family_blocked(run_specs or (), requests)
    clear_camper, clear_family = _clear_holds(run_specs, requests, additions)
    # Any addition, live or retired, of any source: what makes the rule idempotent and Remove permanent.
    taken_camper = {(a.person_cm_id, a.session_cm_id) for a in additions if a.person_cm_id > 0}
    taken_family = {(a.household_cm_id, a.session_cm_id) for a in additions if a.person_cm_id == 0}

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

    made: list[AdditionRecord] = []
    ambiguous: list[AskFact] = []
    unattributed: list[AskFact] = []
    families: dict[tuple[int, int], _FamilyOutcome] = defaultdict(_FamilyOutcome)
    for person in sorted(asks):
        rows = enrolled_by_person.get(person, [])
        home = {r.session_cm_id: r.household_cm_id for r in rows}
        programs = {sid: ask_program(by_id.get(sid)) for sid in home}

        clear = {
            sid: sid in (clear_family.get(home[sid], set()) if family else clear_camper.get(person, set()))
            for sid, family in ((sid, programs[sid] == PROGRAM_FAMILY_CAMP) for sid in home)
        }
        closed = {
            sid: (
                sid in blocked.get(home[sid], set()) or (home[sid], sid) in taken_family
                if family
                else sid in held.get(person, set()) or (person, sid) in taken_camper
            )
            for sid, family in ((sid, programs[sid] == PROGRAM_FAMILY_CAMP) for sid in home)
        }
        # Per camper (owner 2026-12-09): summer and B*Mitzvah by the camper's own form row, Family Camp by the household.
        filed_here = {sid: filed.filed(home[sid], person, programs[sid]) for sid in home}
        targets = {
            sid: (home[sid], program)
            for sid, program in programs.items()
            if program in _TARGET_BUCKETS and filed_here[sid] and not closed[sid]
        }
        if not targets:
            continue
        units = _registrations(set(home), by_id)
        attributed: dict[int, _Ask] = {}
        unclear: set[int] = set()
        # Sessions of a registration an ask was tied to (one registration is one request), or that is clearly held:
        # no "unattributed" gap on them.
        covered: set[int] = set()
        # Only registrations in filed buckets count as open (owner 2026-12-09): an unfiled one is never a target.
        open_units = [
            unit for unit in units.values() if not any(clear[sid] for sid in unit) and any(filed_here[s] for s in unit)
        ]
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
                if len(matched) > 1:
                    unclear.update(sid for unit in matched.values() for sid in unit)
                    continue
                for unit in matched.values():
                    covered.update(unit)
                    target = 0 if any(closed[sid] for sid in unit) else _unit_target(unit, targets, by_id)
                    best = attributed.get(target) if target else None
                    if target and (best is None or found.rank > best.rank):
                        later = [
                            day for r in rows if r.session_cm_id in unit and (day := _submitted_later(found.at, r))
                        ]
                        attributed[target] = replace(found, submitted=max(later, default=None))
        newest = max(asks[person], key=lambda a: a.rank)
        for sid, (household, program) in sorted(targets.items()):
            chosen = attributed.get(sid)
            if chosen is None and sid in covered and sid not in unclear:
                continue
            predates = False
            if chosen is None and sid not in unclear:
                here = [r for r in rows if r.session_cm_id == sid]
                registered = min((d for r in here if (d := _day(r.effective_date)) is not None), default=None)
                # One typed on this registration while it sat half-finished, then replaced, was not for another session.
                predates = registered is not None and all(
                    _pacific_day(a.at) < registered - _DAY_WINDOW
                    and not any(_submitted_later(a.at, r) is not None for r in here)
                    for a in asks[person]
                )
            if program == PROGRAM_FAMILY_CAMP:
                outcome = families[(household, sid)]
                if chosen is not None:
                    outcome.attributed.append(chosen)
                elif sid in unclear:
                    outcome.unclear.append(newest)
                else:
                    outcome.unattributed.append((newest, predates))
            elif chosen is not None:
                made.append(_addition(year, household, person, program, sid, chosen))
            elif sid in unclear:
                ambiguous.append(AskFact(household, person, sid, newest.amount))
            else:
                unattributed.append(AskFact(household, person, sid, newest.amount, predates))
    for (household, sid), outcome in sorted(families.items()):
        _family_request(year, household, sid, outcome, made, ambiguous, unattributed)
    return RegistrationAskResult(tuple(made), tuple(ambiguous), tuple(unattributed))


def _addition(year: int, household: int, person: int, program: str, sid: int, chosen: _Ask) -> AdditionRecord:
    return AdditionRecord(
        id=new_record_id(),
        year=year,
        household_cm_id=household,
        person_cm_id=person,
        program_key=program,
        session_cm_id=sid,
        ask=round(chosen.amount, 2),
        source=ADDITION_SOURCE_REGISTRATION_ASK,
        reason=ask_reason(chosen.amount, chosen.at, chosen.submitted),
        actor=REGISTRATION_ASK_ACTOR,
    )


def _family_request(
    year: int,
    household: int,
    sid: int,
    outcome: _FamilyOutcome,
    made: list[AdditionRecord],
    ambiguous: list[AskFact],
    unattributed: list[AskFact],
) -> None:
    """A Family Camp session's FAMILY request (person 0; owner 2026-12-08 "families request for FC"), conservative on
    the amount: any asker whose ask is unclear makes it ambiguous; the attributable asks must all be ONE amount (never
    summed, never the largest), else it is ambiguous with `asks_differ`; with none attributable it is unattributed."""
    if outcome.unclear:
        newest = max(outcome.unclear, key=lambda a: a.rank)
        ambiguous.append(AskFact(household, 0, sid, newest.amount))
    elif outcome.attributed:
        newest = max(outcome.attributed, key=lambda a: a.rank)
        if len({round(a.amount, 2) for a in outcome.attributed}) > 1:
            ambiguous.append(AskFact(household, 0, sid, newest.amount, asks_differ=True))
        else:
            made.append(_addition(year, household, 0, PROGRAM_FAMILY_CAMP, sid, newest))
    elif outcome.unattributed:
        newest = max((a for a, _ in outcome.unattributed), key=lambda a: a.rank)
        predates = all(p for _, p in outcome.unattributed)
        unattributed.append(AskFact(household, 0, sid, newest.amount, predates))


def _unit_target(unit: set[int], open_targets: Mapping[int, object], sessions: Mapping[int, SessionRow]) -> int:
    """The session one registration's ask is for: its open target; of an AG (or embedded) session and its parent both
    open, the one under the parent. 0 when the registration has no open target."""
    found = sorted(sid for sid in unit if sid in open_targets)
    if len(found) > 1:
        under = [sid for sid in found if sessions[sid].parent_cm_id in unit]
        found = under or found
    return found[0] if found else 0


# -- OD-19 ruling 3: the family's ask changed after the rule froze a request --------------------------------------------


@dataclass(frozen=True)
class AskChange:
    """A live rule-made request whose family has since asked for a different amount. Shown, never applied: Remove stays
    permanent and the freeze stays. `reviewed`: staff Marked it Reviewed after Kindred captured the change."""

    amount: float
    changed_at: datetime
    made_at: float
    reviewed: bool

    @property
    def changed_on(self) -> str:
        """The day the family changed it, in camp time."""
        return _pacific_day(self.changed_at).isoformat()


def ask_changes(
    additions: Iterable[AdditionRecord], history: Sequence[AskHistoryRow], attendees: Sequence[AttendeeDates]
) -> dict[str, AskChange]:
    """Per live rule-made addition id, the change since it was frozen (OD-19 ruling 3), or none. For each camper the
    request reads (its own; a Family Camp request, the household's campers enrolled in its weekend) whose asks once
    held the frozen amount, ignoring an ask typed at ANOTHER of their registrations and not at this one (it was for
    that one, as the rule's own match reads it): their latest ask ($0 included), when it differs, dated by the first
    row of its run of that amount (CampMinder re-saving the same value is no new change). Of several changed campers
    the latest is shown; it counts as reviewed only when Mark Reviewed came after every one of them was captured.

    A Family Camp request also reads a camper whose asks never held the frozen amount (ruling 8, owner 2026-12-08: a
    sibling entering a different amount after the family's request was made is flagged like any changed amount), on
    the asks they typed after the request was made (the addition's `created`) only: the latest of those, above $0 and
    not the frozen amount, is a change, dated by the first row of its run. A camper's own request is unchanged."""
    rows: dict[int, list[_Ask]] = defaultdict(list)
    for row in history:
        at = parse_instant(row.source_changed_at)
        if row.person_cm_id > 0 and at is not None:
            captured = row.observed_at if parse_instant(row.observed_at) is not None else row.source_changed_at
            rows[row.person_cm_id].append(_Ask(at, (row.created, row.observed_at), float(row.amount), captured))
    registrations: dict[int, list[AttendeeDates]] = defaultdict(list)
    enrolled: dict[tuple[int, int], set[int]] = defaultdict(set)
    for a in attendees:
        registrations[a.person_cm_id].append(a)
        if a.status_id == ENROLLED:
            enrolled[(a.household_cm_id, a.session_cm_id)].add(a.person_cm_id)
    out: dict[str, AskChange] = {}
    for addition in additions:
        if not addition.live or addition.source != ADDITION_SOURCE_REGISTRATION_ASK:
            continue
        campers = (
            {addition.person_cm_id}
            if addition.person_cm_id > 0
            else enrolled.get((addition.household_cm_id, addition.session_cm_id), set())
        )
        changed = [
            found
            for person in sorted(campers)
            if (found := _camper_change(addition, rows.get(person, []), registrations.get(person, []))) is not None
        ]
        if not changed:
            continue
        shown = max(changed, key=lambda a: a.rank)
        reviewed_at = parse_instant(addition.reviewed_at)
        seen = [parse_instant(c.captured) for c in changed]
        out[addition.id] = AskChange(
            amount=shown.amount,
            changed_at=shown.at,
            made_at=addition.ask,
            reviewed=reviewed_at is not None and all(c is not None and reviewed_at >= c for c in seen),
        )
    return out


def _camper_change(
    addition: AdditionRecord, asks: Sequence[_Ask], registrations: Sequence[AttendeeDates]
) -> _Ask | None:
    """One camper's change to a frozen request (ask_changes), as the first row of the run of their latest amount."""
    frozen = round(addition.ask, 2)
    held = any(round(a.amount, 2) == frozen for a in asks)
    if not held:
        if addition.person_cm_id > 0:
            return None
        # Ruling 8: a sibling of a Family Camp request counts on what they typed after it was made, and only above $0.
        made = parse_instant(addition.created)
        asks = [a for a in asks if made is not None and a.at > made]
    own = [r for r in registrations if r.session_cm_id == addition.session_cm_id]
    others = [r for r in registrations if r.session_cm_id != addition.session_cm_id]

    def typed_at(found: _Ask, r: AttendeeDates) -> bool:
        # A registration's status date is where an ask could be typed only while it is enrolled (ruling 2): the day a
        # camper cancelled one session and signed up for another, the ask belongs to the new one (B3's dropped session).
        return _matches(found.at, r) if r.status_id == ENROLLED else _matches(found.at, replace(r, enrollment_date=""))

    def elsewhere(found: _Ask) -> bool:
        # Another registration's day alone: an amount typed while it sat half-finished may still be a change to this
        # request. A change is only shown, so a doubt shows it.
        return any(typed_at(found, replace(r, first_seen="")) for r in others) and not any(
            typed_at(found, r) for r in own
        )

    mine = sorted((a for a in asks if not elsewhere(a)), key=lambda a: a.rank)
    if not mine or round(mine[-1].amount, 2) == frozen or (not held and mine[-1].amount <= 0):
        return None
    latest = round(mine[-1].amount, 2)
    first = mine[-1]
    for found in reversed(mine):
        if round(found.amount, 2) != latest:
            break
        first = found
    return first


def addition_writes(year: int, additions: Sequence[AdditionRecord]) -> list[AidWrite]:
    """The rule's additions as writes in intake's one operation, each logged `add_request` with its evidence as the
    reason, as a staff add logs its addition (Season › History reads it as "Request added")."""
    return [
        AidWrite(
            collection=AID_REQUEST_ADDITIONS,
            action="create",
            year=year,
            record_id=a.id,
            data={
                "year": a.year,
                "household_cm_id": a.household_cm_id,
                "person_cm_id": a.person_cm_id,
                "program_key": a.program_key,
                "session_cm_id": a.session_cm_id,
                "ask": a.ask,
                "source": a.source,
                "reason": a.reason,
                "actor": a.actor,
            },
            log_action="add_request",
            reason=a.reason,
        )
        for a in additions
    ]
