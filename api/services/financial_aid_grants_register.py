"""The grants register (sub-project 6-core) as pure functions over records the service read.

D55: every outside-grant line in the CampMinder ledger IS a grant. aid_postings holds them already, and who pays a
line is read when the register is built (the who-pays rule, bunking.financial_aid.payer): a line whose fund is on the
outside side is a grant; a line nobody has decided waits in Needs attention and counts nowhere; the camp's own aid and
a line decided as never aid are not grants at all. So the register is DERIVED here at read time, never copied.
Kindred stores only what the ledger lacks:

* the camper for a household-level line: an aid_attribution_overrides placement, the one
  placement home (Decision 2). Go's attribution rules only SUGGEST a camper (D16); until a
  person confirms, the line counts toward nothing (Decision 3). A household that never applied
  is not worked by hand (D126): its line ties itself to the household's one camper the grant can
  pay for, by rule (D142; never a line whose own program is not a camper program), and otherwise stays at household
  level. CS-30 D4 (owner 2026-12-17) widened the tie to families who applied, guarded: no other child in the family registered this season in a camper program;
* a grant committed but not yet posted: an aid_grants commitment (Decision 4). It counts until
  a line fulfils it by rule (owner rulings 2026-09-29, see _fulfilments); then the line counts
  instead, never both. Anything short of the rule -- a reversed line, an unmapped description, a
  sibling's line -- never closes a commitment on its own: the commitment keeps counting and waits
  in Needs attention with that line as evidence, for a person to withdraw it or map the
  description (D16).

The target follows the program (owner ruling 2026-09-29): Family Camp aid requests belong to the
household (person 0), so a Family Camp grant needs no camper and sits on the household's request. From 2027 an adult can
file their own (person > 0): a grant on that adult sits on their own request there first, else the household's, and never
on another adult's. An Adult Reg guest registers in their own session and their request is on its Family Camp weekend, so
every comparison of sessions here reads the weekend (RegisterInputs.weekends); a row keeps the session it names.

Expected grants (D56) are never grants: nothing here feeds them to the calculator.
grant_inputs_by_request() is the calculator bridge SP10 wires in (Decision 5). It leaves out a
grant whose fund pays after the camp's award (D143, a last-dollar funder); the register still lists it. A fund's
incentive label (Development's) never keeps a grant out (who-pays spec §8: the old "incentive" funder type is gone).
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import date, datetime
from decimal import ROUND_DOWN, Decimal
from typing import Final, Literal

from api.constants.filters import ACTIVE_ENROLLED_STATUS_ID
from api.services.camp_calendar import CAMP_TZ
from api.services.financial_aid_intake_types import PROGRAM_FAMILY_CAMP, STATUS_ACTIVE, STATUS_UNMATCHED
from api.services.financial_aid_ledger_service import parse_pb_datetime
from bunking.financial_aid.calculator import GrantInput
from bunking.financial_aid.payer import FundTerms, LineMeaning, Side

# Go's aidCancelledStatusIDs (pocketbase/sync/aid_attribution.go): 32 cancelled, 256 withdrawn.
CANCELLED_STATUS_IDS: Final = frozenset({32, 256})
# The aid requests a grant can sit on: intake's live statuses (a duplicate or withdrawn one can't).
LIVE_REQUEST_STATUSES: Final = frozenset({STATUS_ACTIVE, STATUS_UNMATCHED})
# Python twin of Go's sessionTypeProgramFamily (pocketbase/sync/aid_program_family.go); the
# register's tests parse the Go literal and fail on any drift.
PROGRAM_FAMILY_BY_SESSION_TYPE: Final[Mapping[str, str]] = {
    "main": "summer",
    "embedded": "summer",
    "ag": "summer",
    "quest": "quest",
    "scit": "teen",
    "tli": "teen",
    "teen": "teen",
    "bmitzvah": "bmitzvah",
    "hebrew": "bmitzvah",
    "family": "family_camp",
    "family_adult": "family_camp",  # an Adult Reg session: adult-only Family Camp guests (kindred#3213)
    "adult": "adult_weekend",
    "school": "family_school",
}
_CENT: Final = Decimal("0.01")
# Programs whose aid requests are the household's, not a person's (intake: Family Camp is one
# request per household). A grant for one of these needs no camper.
HOUSEHOLD_PROGRAM_FAMILIES: Final = frozenset({PROGRAM_FAMILY_CAMP})
# The programs an outside grant can pay for (D95): camper programs, never Family Camp or an adult
# program. A source's reporting group (D100) narrows it further.
CAMPER_PROGRAM_FAMILIES: Final = frozenset({"summer", "quest", "teen", "bmitzvah"})

# "sole_camper": tied by rule, not by a person (D142) -- the family's one camper the grant can pay for (in a family that
# applied, only past CS-30 D4's guard). "placed" stays a staff (or 2026 sheet) placement.
CamperBasis = Literal["ledger", "placed", "sole_camper", "commitment", "household", "none"]


def camp_day(stamp: str) -> str:
    """A posting's day as YYYY-MM-DD on the camp's calendar (Pacific). post_date and reversal_date are true UTC
    (main spec §6.2), so the first ten characters read an evening posting a day late. A value with no time (a bare
    date) is already a day; one that doesn't parse keeps its first ten characters."""
    text = str(stamp or "").strip()
    if len(text) <= 10:
        return text
    try:
        moment = parse_pb_datetime(text)
    except ValueError:
        return text[:10]
    return moment.astimezone(CAMP_TZ).date().isoformat() if moment is not None else ""


def program_family_for_session_type(session_type: str) -> str:
    return PROGRAM_FAMILY_BY_SESSION_TYPE.get(session_type.strip().lower(), "other")


# --- inputs -------------------------------------------------------------------------------


@dataclass(frozen=True)
class GrantLine:
    """One aid_postings row the who-pays rule reads as a grant (an outside fund pays it) or as undecided.
    ``meaning`` is the rule's reading of the EFFECTIVE description in the line's season."""

    transaction_cm_id: int
    household_cm_id: int
    person_cm_id: int  # CampMinder's posted person; 0 when posted to the household
    amount: Decimal  # aid dollars, positive
    source_key: str  # the EFFECTIVE description key, after any reclassification
    post_date: str
    is_reversed: bool
    reversal_date: str
    attribution_method: str  # Go's inference, shown as the suggestion's evidence
    attributed_person_cm_id: int
    attributed_session_cm_id: int
    program_family: str
    meaning: LineMeaning


@dataclass(frozen=True)
class Placement:
    """An aid_attribution_overrides row that names a person or a session: a staff (or 2026 sheet) placement."""

    transaction_cm_id: int
    person_cm_id: int
    session_cm_id: int
    program_family: str


@dataclass(frozen=True)
class Commitment:
    id: str
    grantor_key: str
    household_cm_id: int
    person_cm_id: int
    session_cm_id: int
    program_family: str
    amount: Decimal
    committed_on: date
    created: datetime | None  # when Kindred recorded it
    status: str  # open | withdrawn
    note: str = ""  # the stored note (slice 3 ask 9: the Register row carries it for the edit form)


@dataclass(frozen=True)
class Enrollment:
    person_cm_id: int
    session_cm_id: int
    program_family: str
    status_id: int


@dataclass(frozen=True)
class RequestRef:
    id: str
    household_cm_id: int
    person_cm_id: int
    session_cm_id: int
    status: str


# CS-30 is "2027 on" (lead ruling): the widened tie for families who applied moves no closed season. A family that
# never applied keeps D142's tie in every year, except for a line naming a non-camper program (B3's skip, all years).
APPLIED_TIE_FROM_YEAR = 2027


@dataclass(frozen=True)
class RegisterInputs:
    # The season's lines the who-pays rule reads as outside (grants) or undecided (Needs attention); the service
    # leaves out the camp's own aid and lines decided as never aid. Only outside lines become register rows.
    lines: Sequence[GrantLine]
    placements: Mapping[int, Placement]  # by transaction id; only overrides that name a person
    commitments: Sequence[Commitment]
    enrollments: Sequence[Enrollment]
    requests: Sequence[RequestRef]
    year: int  # the season; CS-30 D4's widened tie starts at APPLIED_TIE_FROM_YEAR
    # fund key -> that fund's terms this season (its own row, else the latest earlier one). A commitment names a
    # fund, so its side, incentive label and pays-last (D143) are read here; Expected reads the question it answers.
    fund_terms: Mapping[str, FundTerms] = field(default_factory=dict)
    # household -> the people in its family of households, own OR childhood household (Go's
    # attribution rule, the service's _family_members). D142 ties a never-applied line only within it.
    household_people: Mapping[int, frozenset[int]] = field(default_factory=dict)
    # household -> its aid family (aid_household_links, family_household_set). D126 asks whether the
    # FAMILY applied, as the ledger's "requested aid" does; a household missing here is its own family.
    family_households: Mapping[int, frozenset[int]] = field(default_factory=dict)
    # Adult Reg session -> the Family Camp weekend its guests' requests are on (counted_session).
    weekends: Mapping[int, int] = field(default_factory=dict)


# --- outputs ------------------------------------------------------------------------------


@dataclass(frozen=True)
class RequestShare:
    request_id: str
    amount: Decimal


@dataclass(frozen=True)
class RegisterRow:
    kind: Literal["ledger", "commitment"]
    transaction_cm_id: int  # 0 for a commitment
    commitment_id: str  # "" for a ledger line
    household_cm_id: int
    person_cm_id: int  # 0 while a ledger line needs a camper, or when it sits on the household
    camper_basis: CamperBasis
    session_cm_id: int
    program_family: str
    grantor_key: str  # the outside fund that pays it (who pays the line, or the fund the commitment names)
    source_key: str  # "" for a commitment
    amount: Decimal
    recorded_on: str  # YYYY-MM-DD: the post date, or the commitment's committed_on
    recorded_at: datetime | None  # when the grant became known (Decision 5)
    is_reversed: bool
    reversal_date: str
    cancelled: bool
    counts: bool
    fulfils_commitment_id: str
    requests: tuple[RequestShare, ...]  # the aid requests it sits on; () = none matches it
    pays_after_camp_aid: bool = False  # D143: its fund pays what the camp's award leaves ("Pays last")
    # A ledger line's own CampMinder post instant (recorded_at can be an earlier commitment's); None for a
    # commitment, or a line with no post date. To place's D16b check reads it.
    posted_at: datetime | None = None
    # Who pays, by the who-pays rule: "outside" for a grant line; a commitment's fund's side this season. The
    # default is for a row logged before the register carried it (the placement log, a scenario snapshot): every
    # row the register could log then was an outside or incentive line or a commitment, all outside money now.
    side: Side = "outside"
    incentive: bool = False  # its fund's Development label this season; it never decides an offset (spec §8)
    # The aid form question its fund answers this season ("one_happy_camper", "synagogue", ""): N12 reads it, so a
    # camper's outside One Happy Camper grant and the camp's match are never both offset. "" for an older logged row.
    aid_form_question: str = ""
    # A ledger line's own program (its session's program family), whoever it sits on; "" for a commitment or an older
    # logged row. The grant hold reads it (CS-30 B3): a line for a non-camper program holds no camper request.
    line_program_family: str = ""
    # On a ledger line that sits on no camper: the family's one camper, once they cancelled, and the session they left
    # (0 when they left several). The sole-camper tie reads enrolled campers only, so it lets go of a line the day its
    # camper cancels; the refund to-do still needs to know whose it was. No figure reads these.
    left_person_cm_id: int = 0
    left_session_cm_id: int = 0


@dataclass(frozen=True)
class _Camper:
    person_cm_id: int
    session_cm_id: int
    program_family: str
    basis: CamperBasis


def split_equally(amount: Decimal, request_ids: Sequence[str]) -> tuple[RequestShare, ...]:
    """Main spec §2 item 18: equal shares in whole cents; the remainder cent goes to the first."""
    if not request_ids:
        return ()
    each = (amount / len(request_ids)).quantize(_CENT, rounding=ROUND_DOWN)
    first = amount - each * (len(request_ids) - 1)
    return tuple(RequestShare(rid, first if i == 0 else each) for i, rid in enumerate(request_ids))


def _line_camper(line: GrantLine, placement: Placement | None, enrolled: frozenset[int]) -> _Camper:
    """Decision 3: a placement (staff, or the owner-approved 2026 sheet load) wins; otherwise the
    line names its camper when CampMinder posted it to a person enrolled this season. Anything
    Go inferred is only a suggestion."""
    if placement is not None:
        return _Camper(placement.person_cm_id, placement.session_cm_id, placement.program_family, "placed")
    if line.person_cm_id > 0 and line.person_cm_id in enrolled:
        on_person = line.attributed_person_cm_id == line.person_cm_id
        return _Camper(
            line.person_cm_id,
            line.attributed_session_cm_id if on_person else 0,
            line.program_family if on_person else "",
            "ledger",
        )
    return _Camper(0, 0, "", "none")


def applied_households(
    requests: Iterable[RequestRef], family_households: Mapping[int, Collection[int]]
) -> frozenset[int]:
    """The households whose family has a live aid request (Decision 10): the ones worked in the aid
    part (D126). A household counts when it, or a household linked to it, applied."""
    live = frozenset(r.household_cm_id for r in requests if r.status in LIVE_REQUEST_STATUSES)
    return live | frozenset(h for h, family in family_households.items() if live.intersection(family))


def _sole_camper(
    line: GrantLine, inputs: RegisterInputs, by_person: Mapping[int, Sequence[Enrollment]]
) -> _Camper | None:
    """D142: the one person in the line's family of households enrolled (status 2) this season in a
    program the grant can pay for -- a camper program (D95), within the source's reporting group
    when it names one (D100), read from the line's fund's season terms. None when there are none or several:
    Kindred never guesses."""
    group = line.meaning.program_families
    pays_for = group & CAMPER_PROGRAM_FAMILIES if group else CAMPER_PROGRAM_FAMILIES
    eligible = [
        e
        for person in inputs.household_people.get(line.household_cm_id, frozenset())
        for e in by_person.get(person, ())
        if e.status_id == ACTIVE_ENROLLED_STATUS_ID and e.program_family in pays_for
    ]
    if len({e.person_cm_id for e in eligible}) != 1:
        return None
    families = {e.program_family for e in eligible}
    if len(families) == 1:
        family = families.pop()
    else:
        # Owner ruling 2026-09-29, as for a staff placement: a camper active in two programs names no
        # single family, so the line's own program wins when the camper is actively enrolled in it.
        family = line.program_family if line.program_family in families else ""
    return _Camper(
        eligible[0].person_cm_id,
        eligible[0].session_cm_id if len(eligible) == 1 else 0,
        family,
        "sole_camper",
    )


def _others_registered(
    line: GrantLine, person: int, by_person: Mapping[int, Sequence[Enrollment]], inputs: RegisterInputs
) -> bool:
    """CS-30 D4's guard: another person in the line's family of households has any registration this season in a
    camper program, in any status (enrolled, waitlisted, pending, cancelled). Such a child might be the grant's
    camper, so Kindred does not guess."""
    return any(
        e.program_family in CAMPER_PROGRAM_FAMILIES
        for other in inputs.household_people.get(line.household_cm_id, frozenset())
        if other != person
        for e in by_person.get(other, ())
    )


def _names_non_camper_program(line: GrantLine) -> bool:
    """The line's own program (the session's program family, as the ledger read gives it) is known and is not a camper
    program: an adult weekend, Family Camp, a school. "" and "other" name none, so the line keeps the tie."""
    return line.program_family not in ("", "other") and line.program_family not in CAMPER_PROGRAM_FAMILIES


def _tie(
    line: GrantLine, inputs: RegisterInputs, by_person: Mapping[int, Sequence[Enrollment]], *, applied: bool
) -> _Camper:
    """Where a line no one placed sits by rule. D142: the family's sole camper the grant can pay for (_sole_camper).
    CS-30 D4 (owner 2026-12-17, "go with rule a with the guard"; D5: the same rule for a line that arrives after the
    offer, which the read-time register gives by itself): in a family that applied, only when no other child in the
    family has a camper-program registration this season (_others_registered). A family that never applied keeps
    D142 with no registration guard and in every year, but a line whose own program is a known non-camper program
    (_names_non_camper_program) is never tied, applied or not (owner 2026-12-18). The basis stays "sole_camper" either way: the
    placement log records it, and the screens word it, as they always have."""
    unplaced = _Camper(0, 0, "", "none")
    if applied and inputs.year < APPLIED_TIE_FROM_YEAR:
        return unplaced  # a closed season: the widened tie starts in 2027
    if _names_non_camper_program(line):
        # CS-30 B3 (owner 2026-12-17, "skip it"): staff place it; it never lowers a camper's Round 1. Owner 2026-12-18
        # ("b3 should skip yes"): the same for a family that never applied, in every year (buckets never cross).
        return unplaced
    sole = _sole_camper(line, inputs, by_person)
    if sole is None:
        return unplaced
    if applied and _others_registered(line, sole.person_cm_id, by_person, inputs):
        return unplaced
    return sole


def _left(line: GrantLine, inputs: RegisterInputs, by_person: Mapping[int, Sequence[Enrollment]]) -> tuple[int, int]:
    """The camper an unplaced line was for when they have cancelled, and the session they left (0 for several): the one
    person in the family registered in a camper program this season, in any status, whose registrations the grant can
    pay for are cancelled. (0, 0) when there is none, or another child is registered: Kindred never guesses."""
    if _names_non_camper_program(line):
        return 0, 0
    group = line.meaning.program_families
    pays_for = group & CAMPER_PROGRAM_FAMILIES if group else CAMPER_PROGRAM_FAMILIES
    registered = {
        person: mine
        for person in inputs.household_people.get(line.household_cm_id, frozenset())
        if (mine := [e for e in by_person.get(person, ()) if e.program_family in CAMPER_PROGRAM_FAMILIES])
    }
    if len(registered) != 1:
        return 0, 0
    ((person, mine),) = registered.items()
    paid = [e for e in mine if e.program_family in pays_for]
    if not registrations_cancelled(e.status_id for e in paid):
        return 0, 0
    sessions = {e.session_cm_id for e in paid if e.status_id in CANCELLED_STATUS_IDS}
    return person, sessions.pop() if len(sessions) == 1 else 0


def _counted(session: int, weekends: Mapping[int, int]) -> int:
    """The session a grant counts on: an Adult Reg session as its Family Camp weekend, any other as itself."""
    return weekends.get(session, session)


def _requests_there(
    requests: Sequence[RequestRef], session: int, family: str, session_families: Mapping[int, str]
) -> list[RequestRef]:
    """The live requests a household program's grant can sit on: `session`'s (the weekend it counts on), else every
    one in the program."""
    return [
        r
        for r in requests
        if r.status in LIVE_REQUEST_STATUSES
        and r.session_cm_id > 0
        and (r.session_cm_id == session if session else session_families.get(r.session_cm_id) == family)
    ]


def _fulfilments(
    inputs: RegisterInputs,
    campers: Sequence[_Camper],
    household_lines: frozenset[int],
    requests_by_person: Mapping[int, Sequence[RequestRef]],
    session_families: Mapping[int, str],
) -> dict[int, Commitment]:
    """Decision 4 as the owner ruled it on 2026-09-29. Each open commitment, oldest first, is
    fulfilled by at most one line that is:

    * live -- a reversed line never fulfils (item A): CampMinder corrects a posting by reversing it
      and reposting, so only the repost may close the commitment;
    * outside-funded -- only a line an outside fund pays is a grant (who pays, read by the rule), so an undecided
      line never closes a commitment;
    * confirmed on the commitment's camper -- by a placement, by CampMinder naming them, or by
      D142's sole-camper tie (a never-applied family's line is confirmed no other way) -- or, for a
      household program (Family Camp), where the target is the household, a household-program line
      in the commitment's household; a line and a commitment on opposite sides of that divide never
      pair. Where each names a different person and either filed their own request there, the target is
      that person, not the household, so they are two grants and never pair;
    * paid by the commitment's own fund -- never an undecided one (item B);
    * not in a different session, when both name one (item D2); an Adult Reg session is its weekend;
    * posted on or after the commitment's committed_on (item D6): a commitment is for a grant not
      yet posted (D55), so an earlier line is a different grant.

    Candidates rank the same session first, then the earliest post, then an equal amount (item
    D1: a later line can never take a commitment from an earlier one), then the transaction id."""
    taken: dict[int, Commitment] = {}
    # A household program's line sits on Go's attributed session when no camper names one
    # (build_register), so that is the session it pairs by.
    lines = [
        (
            line,
            camper
            if camper.session_cm_id or line.transaction_cm_id not in household_lines
            else replace(camper, session_cm_id=line.attributed_session_cm_id),
        )
        for line, camper in zip(inputs.lines, campers, strict=True)
    ]

    def another_adults(camper: _Camper, commitment: Commitment) -> bool:
        if camper.person_cm_id in (0, commitment.person_cm_id):
            return False
        session = _counted(commitment.session_cm_id or camper.session_cm_id, inputs.weekends)
        return any(
            _requests_there(requests_by_person.get(p, ()), session, commitment.program_family, session_families)
            for p in (camper.person_cm_id, commitment.person_cm_id)
        )

    pending = sorted((c for c in inputs.commitments if c.status == "open"), key=lambda c: (c.committed_on, c.id))
    for commitment in pending:
        committed_on = commitment.committed_on.isoformat()
        wanted = _counted(commitment.session_cm_id, inputs.weekends)
        candidates = [
            (line, camper)
            for line, camper in lines
            if line.transaction_cm_id not in taken
            and not line.is_reversed
            and line.meaning.side == "outside"
            and (line.transaction_cm_id in household_lines) == (commitment.program_family in HOUSEHOLD_PROGRAM_FAMILIES)
            and (
                (camper.person_cm_id > 0 and camper.person_cm_id == commitment.person_cm_id)
                or (
                    line.transaction_cm_id in household_lines
                    and line.household_cm_id == commitment.household_cm_id
                    and not another_adults(camper, commitment)
                )
            )
            and line.meaning.grantor_key == commitment.grantor_key
            and not (wanted and camper.session_cm_id and _counted(camper.session_cm_id, inputs.weekends) != wanted)
            and camp_day(line.post_date) >= committed_on
        ]
        if candidates:
            best, _ = min(
                candidates,
                key=lambda pair: (
                    bool(wanted) and _counted(pair[1].session_cm_id, inputs.weekends) != wanted,
                    pair[0].post_date,
                    pair[0].amount != commitment.amount,
                    pair[0].transaction_cm_id,
                ),
            )
            taken[best.transaction_cm_id] = commitment
    return taken


def _family(person: int, session: int, fallback: str, families: Mapping[tuple[int, int], str]) -> str:
    return families.get((person, session), fallback) if person and session else fallback


def registrations_cancelled(status_ids: Iterable[int]) -> bool:
    """The ONE definition of "CampMinder cancelled it" (main spec §5; shared with the decisions'
    cancellations, SP10b-2): the registrations in scope include a cancelled (32) or withdrawn (256) one
    and no enrolled (2) one. Applied (4) and waitlisted (8) keep nothing on (owner ruling 2026-09-30,
    from the data: aid is never carried for a waitlisted-only camper). Each caller picks its scope."""
    statuses = set(status_ids)
    return bool(statuses & CANCELLED_STATUS_IDS) and ACTIVE_ENROLLED_STATUS_ID not in statuses


def _cancelled(
    person: int,
    session: int,
    family: str,
    by_person: Mapping[int, Sequence[Enrollment]],
    weekends: Mapping[int, int],
) -> bool:
    """Derived from enrollment, never typed (main spec §5): the enrollments this grant covers (its
    session, a weekend with its Adult Reg session; else its program family; else all) include a cancelled one and no
    active one."""
    if person <= 0:
        return False
    counted = _counted(session, weekends)
    mine = [
        e
        for e in by_person.get(person, ())
        if (_counted(e.session_cm_id, weekends) == counted if session else (not family or e.program_family == family))
    ]
    return registrations_cancelled(e.status_id for e in mine)


def _request_shares(
    person: int,
    session: int,
    family: str,
    amount: Decimal,
    requests_by_person: Mapping[int, Sequence[RequestRef]],
    families: Mapping[tuple[int, int], str],
) -> tuple[RequestShare, ...]:
    """Ruling (item 4): split only across requests with a resolved session; an unmatched request
    (session_cm_id 0 -- name resolution never found it a session) takes no share, even when the
    grant itself carries no session or family to narrow the split by."""
    mine = [r for r in requests_by_person.get(person, ()) if r.status in LIVE_REQUEST_STATUSES and r.session_cm_id > 0]
    if session:
        mine = [r for r in mine if r.session_cm_id == session]
    elif family:
        mine = [r for r in mine if families.get((person, r.session_cm_id)) == family]
    return split_equally(amount, [r.id for r in sorted(mine, key=lambda r: (r.session_cm_id, r.id))])


def _household_shares(
    household: int,
    person: int,
    session: int,
    family: str,
    amount: Decimal,
    requests_by_person: Mapping[int, Sequence[RequestRef]],
    requests_by_household: Mapping[int, Sequence[RequestRef]],
    session_families: Mapping[int, str],
) -> tuple[RequestShare, ...]:
    """The target follows the program: a household program's grant sits on the requests its person filed themselves
    (an adult's own aid form, 2027 on), else on the household's own (person 0) -- that session's (`session`, the
    weekend it counts on), else every one in the program -- split like any grant."""
    own = _requests_there(requests_by_person.get(person, ()), session, family, session_families)
    mine = own or _requests_there(requests_by_household.get(household, ()), session, family, session_families)
    return split_equally(amount, [r.id for r in sorted(mine, key=lambda r: (r.session_cm_id, r.id))])


def _grants_only(inputs: RegisterInputs) -> RegisterInputs:
    """The inputs with only the lines an outside fund pays: the register's grants (who-pays spec §5)."""
    return replace(inputs, lines=tuple(ln for ln in inputs.lines if ln.meaning.side == "outside"))


def _commitment_terms(c: Commitment, inputs: RegisterInputs) -> tuple[Side, bool, bool, str]:
    """A commitment's side, incentive label, pays-last and aid form question: its fund's terms this season. A fund
    with no terms by the season reads as undecided, as the who-pays rule reads a line paid by it (so it lowers
    nothing)."""
    terms = inputs.fund_terms.get(c.grantor_key)
    if terms is None:
        return "undecided", False, False, ""
    return terms.side, terms.incentive, terms.pays_last, terms.aid_form_question


def build_register(inputs: RegisterInputs) -> list[RegisterRow]:
    """Every grant line this season (live and reversed), then every open commitment no line has
    fulfilled. A withdrawn commitment is history (the change log), not a register row. A line the
    who-pays rule doesn't read as outside (undecided, not aid, the camp's own) is never a row."""
    inputs = _grants_only(inputs)
    by_person: dict[int, list[Enrollment]] = defaultdict(list)
    for e in inputs.enrollments:
        by_person[e.person_cm_id].append(e)
    families = {(e.person_cm_id, e.session_cm_id): e.program_family for e in inputs.enrollments}
    session_families = {e.session_cm_id: e.program_family for e in inputs.enrollments}
    # A family can be on a weekend through Adult Reg alone, with no registration on the weekend itself.
    for adult_reg, weekend in inputs.weekends.items():
        if adult_reg in session_families:
            session_families.setdefault(weekend, session_families[adult_reg])
    requests_by_person: dict[int, list[RequestRef]] = defaultdict(list)
    requests_by_household: dict[int, list[RequestRef]] = defaultdict(list)
    for r in inputs.requests:
        if r.person_cm_id > 0:
            requests_by_person[r.person_cm_id].append(r)
        else:
            requests_by_household[r.household_cm_id].append(r)
    enrolled = frozenset(by_person)
    campers = [_line_camper(ln, inputs.placements.get(ln.transaction_cm_id), enrolled) for ln in inputs.lines]
    # D142: a line no one placed ties itself to the family's sole camper the grant can pay for; a household program's
    # line (Family Camp) needs no camper. CS-30 D4 widened it to families who applied from 2027, with a guard (_tie).
    applied = applied_households(inputs.requests, inputs.family_households)
    campers = [
        _tie(line, inputs, by_person, applied=line.household_cm_id in applied)
        if camper.basis == "none" and line.program_family not in HOUSEHOLD_PROGRAM_FAMILIES
        else camper
        for line, camper in zip(inputs.lines, campers, strict=True)
    ]
    household_lines = frozenset(
        line.transaction_cm_id
        for line, camper in zip(inputs.lines, campers, strict=True)
        if (_family(camper.person_cm_id, camper.session_cm_id, camper.program_family, families) or line.program_family)
        in HOUSEHOLD_PROGRAM_FAMILIES
    )
    fulfilled = _fulfilments(inputs, campers, household_lines, requests_by_person, session_families)

    rows: list[RegisterRow] = []
    for line, camper in zip(inputs.lines, campers, strict=True):
        commitment = fulfilled.get(line.transaction_cm_id)
        if commitment is not None and not camper.session_cm_id and commitment.session_cm_id:
            # Item D2: the commitment knows the session the line doesn't name.
            camper = replace(camper, session_cm_id=commitment.session_cm_id, program_family=commitment.program_family)
        family = _family(camper.person_cm_id, camper.session_cm_id, camper.program_family, families)
        household_target = (family or line.program_family) in HOUSEHOLD_PROGRAM_FAMILIES
        if household_target:
            family = family or line.program_family
            session = camper.session_cm_id or line.attributed_session_cm_id
            basis: CamperBasis = camper.basis if camper.basis != "none" else "household"
            camper = replace(camper, session_cm_id=session, basis=basis)
        counts = not line.is_reversed and (camper.person_cm_id > 0 or household_target)
        on_no_one = camper.person_cm_id <= 0 and not household_target
        left_person, left_session = _left(line, inputs, by_person) if on_no_one else (0, 0)
        recorded_at = parse_pb_datetime(line.post_date)
        if commitment is not None and commitment.created is not None:
            if recorded_at is None or commitment.created < recorded_at:
                recorded_at = commitment.created
        rows.append(
            RegisterRow(
                kind="ledger",
                transaction_cm_id=line.transaction_cm_id,
                commitment_id="",
                household_cm_id=line.household_cm_id,
                person_cm_id=camper.person_cm_id,
                camper_basis=camper.basis,
                session_cm_id=camper.session_cm_id,
                program_family=family,
                line_program_family=line.program_family,
                left_person_cm_id=left_person,
                left_session_cm_id=left_session,
                grantor_key=line.meaning.grantor_key,
                source_key=line.source_key,
                side=line.meaning.side,
                amount=line.amount,
                recorded_on=camp_day(line.post_date),
                recorded_at=recorded_at,
                is_reversed=line.is_reversed,
                reversal_date=line.reversal_date,
                cancelled=_cancelled(camper.person_cm_id, camper.session_cm_id, family, by_person, inputs.weekends),
                counts=counts,
                fulfils_commitment_id=commitment.id if commitment is not None else "",
                requests=(
                    ()
                    if not counts
                    else _household_shares(
                        line.household_cm_id,
                        # As with the session (item D2): the commitment knows the person the line doesn't name.
                        camper.person_cm_id or (commitment.person_cm_id if commitment is not None else 0),
                        _counted(camper.session_cm_id, inputs.weekends),
                        family,
                        line.amount,
                        requests_by_person,
                        requests_by_household,
                        session_families,
                    )
                    if household_target
                    else _request_shares(
                        camper.person_cm_id, camper.session_cm_id, family, line.amount, requests_by_person, families
                    )
                ),
                pays_after_camp_aid=line.meaning.pays_last,
                posted_at=parse_pb_datetime(line.post_date),
                incentive=line.meaning.incentive,
                aid_form_question=line.meaning.aid_form_question,
            )
        )
    fulfilled_ids = {c.id for c in fulfilled.values()}
    for c in inputs.commitments:
        if c.status != "open" or c.id in fulfilled_ids:
            continue
        family = _family(c.person_cm_id, c.session_cm_id, c.program_family, families)
        # Item D5: cancelled is derived from enrollment (a rule, not an inference), so a commitment
        # stops counting while every enrollment it covers is cancelled, as CampMinder reverses a
        # posted grant; it waits for staff to withdraw it, and counts again on re-enrolment.
        cancelled = _cancelled(c.person_cm_id, c.session_cm_id, family, by_person, inputs.weekends)
        side, incentive, pays_last, question = _commitment_terms(c, inputs)
        # A commitment is an outside grant not yet posted (D55): one whose fund isn't outside this season counts
        # nowhere, as the who-pays rule reads a line that fund pays.
        counts = not cancelled and side == "outside"
        rows.append(
            RegisterRow(
                kind="commitment",
                transaction_cm_id=0,
                commitment_id=c.id,
                household_cm_id=c.household_cm_id,
                person_cm_id=c.person_cm_id,
                camper_basis="commitment",
                session_cm_id=c.session_cm_id,
                program_family=family,
                grantor_key=c.grantor_key,
                source_key="",
                side=side,
                amount=c.amount,
                recorded_on=c.committed_on.isoformat(),
                recorded_at=c.created,
                is_reversed=False,
                reversal_date="",
                cancelled=cancelled,
                counts=counts,
                fulfils_commitment_id="",
                requests=(
                    ()
                    if not counts
                    else _household_shares(
                        c.household_cm_id,
                        c.person_cm_id,
                        _counted(c.session_cm_id, inputs.weekends),
                        family,
                        c.amount,
                        requests_by_person,
                        requests_by_household,
                        session_families,
                    )
                    if family in HOUSEHOLD_PROGRAM_FAMILIES
                    else _request_shares(
                        c.person_cm_id, c.session_cm_id, family, c.amount, requests_by_person, families
                    )
                ),
                pays_after_camp_aid=pays_last,
                incentive=incentive,
                aid_form_question=question,
            )
        )
    return rows


OHC_QUESTION: Final = "one_happy_camper"  # the aid form question an outside One Happy Camper fund answers (D56)


def ohc_grant_requests(rows: Iterable[RegisterRow]) -> frozenset[str]:
    """N12: the requests an outside One Happy Camper grant offsets (it reaches the calculator). Where such a request
    also carries the camp's match, the match is priced and the grant's offset is left out (`without_ohc_offsets`), so
    the two are never both offset."""
    return frozenset(
        share.request_id
        for row in rows
        if reaches_calculator(row) and row.aid_form_question == OHC_QUESTION
        for share in row.requests
    )


def without_ohc_offsets(rows: Iterable[RegisterRow], requests: Collection[str]) -> list[RegisterRow]:
    """The rows pricing reads (the bridge), with an outside One Happy Camper grant's share on each of `requests` left out
    (N12). Only the offset: the register itself, Money › Grants and the household page keep the row as it is."""
    out: list[RegisterRow] = []
    for row in rows:
        if requests and reaches_calculator(row) and row.aid_form_question == OHC_QUESTION:
            row = replace(row, requests=tuple(s for s in row.requests if s.request_id not in requests))
        out.append(row)
    return out


def attached(row: RegisterRow) -> bool:
    """Whether a grant sits somewhere (CS-30 D3, owner 2026-12-17: "attached ... to a camper, an adult, or the family"):
    on a person -- a camper, or an adult in an adult program -- or on the household, as a household program's line
    (Family Camp) or one placed on a family member's Family Camp enrolment does. A ledger line that is not attached is
    exactly one Grants lists as needing a camper, in an applied family (`needs_attention`)."""
    return row.person_cm_id > 0 or row.camper_basis == "household"


def reaches_calculator(row: RegisterRow) -> bool:
    """Whether pricing feeds this row's shares to the calculator: an OUTSIDE grant that counts, from a fund that
    doesn't pay after the camp's award (D143). A fund's incentive label decides nothing here (who-pays spec §8: the old
    "incentive" funder type is gone). The bridge and the Register's offsets (slice 3 ask 10) both read this, so they
    can't disagree about which grants lower an award."""
    return row.counts and row.side == "outside" and not row.pays_after_camp_aid


def bridge_input(row: RegisterRow, share: RequestShare) -> GrantInput:
    """One share as the calculator sees it (Decision 5): committed (receipts are parked, D55), known when the register
    says it became known (a commitment's entry or the line's post, whichever came first, D116)."""
    return GrantInput(amount=share.amount, state="committed", recorded_at=row.recorded_at)


def grant_inputs_by_request(rows: Iterable[RegisterRow]) -> dict[str, list[GrantInput]]:
    """SP10's calculator input: the OUTSIDE grants that count, per request, each at its share
    (Decision 5). Expected is left out (D56). So is a grant from a fund that pays after the camp's award (D143, a
    last-dollar funder):
    it pays whatever the award leaves, and its first line is posted at the full price, so feeding
    it here would cut the award to $0. state is always "committed": receipts are parked (D55)."""
    out: dict[str, list[GrantInput]] = defaultdict(list)
    for row in rows:
        if not reaches_calculator(row):
            continue
        for share in row.requests:
            out[share.request_id].append(bridge_input(row, share))
    return dict(out)


def counts_as_outside(counts: bool, side: Side) -> bool:
    """The one test of whether a grant is outside money that counts: the band's rule (D77), shared by the
    per-request sum below, the budget's off-request sum and the household page's per-grant in_band flag so they
    cannot disagree. `side` is who pays, read by the who-pays rule."""
    return counts and side == "outside"


def outside_grants_by_request(rows: Iterable[RegisterRow]) -> dict[str, Decimal]:
    """The OUTSIDE grants that count, per request, summed: the budget's below-the-line money. Unlike
    the calculator bridge it keeps a pays-after-camp-aid grant (D143): that is still outside money
    (D125), it just never lowers the award."""
    out: dict[str, Decimal] = defaultdict(Decimal)
    for row in rows:
        if counts_as_outside(row.counts, row.side):
            for share in row.requests:
                out[share.request_id] += share.amount
    return dict(out)


# --- needs attention (spec §8.2) -------------------------------------------------------------


@dataclass(frozen=True)
class CamperSuggestion:
    """D16: Kindred's suggestion with its evidence; a person confirms (Task 7's placements).
    method is Go's attribution_method for an attribution suggestion ("" for a commitment); the
    screen turns it into words (slice 3's copy)."""

    person_cm_id: int
    session_cm_id: int
    program_family: str
    basis: Literal["commitment", "attribution"]
    method: str
    commitment_id: str
    amount_matches: bool


@dataclass(frozen=True)
class NeedsCamper:
    row: RegisterRow
    household_applied: bool  # the household has a live aid request (Decision 10); always true since D126
    suggestion: CamperSuggestion | None
    candidates: tuple[int, ...]  # people enrolled this season in the line's family of households


@dataclass(frozen=True)
class UnmappedDescription:
    source_key: str
    lines: int
    amount: Decimal


WaitingReason = Literal["not_posted", "posted_then_reversed", "possible_match", "camper_cancelled"]


@dataclass(frozen=True)
class WaitingCommitment:
    """A commitment still counting on its own, with why (owner ruling 2026-09-29, item A): the
    evidence line is transaction_cm_id (0 when there is none)."""

    row: RegisterRow
    days_waiting: int
    reason: WaitingReason
    transaction_cm_id: int


@dataclass(frozen=True)
class NeedsAttention:
    needs_camper: tuple[NeedsCamper, ...]
    unmapped: tuple[UnmappedDescription, ...]
    waiting: tuple[WaitingCommitment, ...]


def _suggest(line: GrantLine, commitment: Commitment | None) -> CamperSuggestion | None:
    """The commitment assigned to this line is the strongest evidence; otherwise Go's attribution,
    when it placed the line on a person."""
    if commitment is not None:
        return CamperSuggestion(
            commitment.person_cm_id,
            commitment.session_cm_id,
            commitment.program_family,
            "commitment",
            "",
            commitment.id,
            commitment.amount == line.amount,
        )
    if line.attributed_person_cm_id > 0:
        return CamperSuggestion(
            line.attributed_person_cm_id,
            line.attributed_session_cm_id,
            line.program_family,
            "attribution",
            line.attribution_method,
            "",
            False,
        )
    return None


def _suggested_commitments(
    rows: Sequence[RegisterRow], lines: Mapping[int, GrantLine], open_commitments: Sequence[Commitment]
) -> dict[int, Commitment]:
    """Item D3: each open commitment is offered to one line only -- its best line needing a camper
    from the same grantor in the same household (an equal amount, then the earliest post) -- so a
    single grant can't be confirmed twice. It is offered only to a line that, once confirmed, could
    fulfil it (_fulfilments): an outside line posted on or after committed_on. A household
    program's commitment is never offered: its lines need no camper."""
    assigned: dict[int, Commitment] = {}
    for c in sorted(open_commitments, key=lambda c: (c.committed_on, c.id)):
        if c.program_family in HOUSEHOLD_PROGRAM_FAMILIES:
            continue
        committed_on = c.committed_on.isoformat()
        same = [
            lines[r.transaction_cm_id]
            for r in rows
            if r.transaction_cm_id not in assigned
            and r.side == "outside"
            and r.grantor_key
            and r.grantor_key == c.grantor_key
            and r.household_cm_id == c.household_cm_id
            and r.recorded_on >= committed_on
        ]
        if same:
            best = min(same, key=lambda ln: (ln.amount != c.amount, ln.post_date, ln.transaction_cm_id))
            assigned[best.transaction_cm_id] = c
    return assigned


@dataclass(frozen=True)
class _Undecided:
    """A live line nobody has decided, as Waiting's evidence (item B): not a grant, so not a register row."""

    transaction_cm_id: int
    household_cm_id: int
    person_cm_id: int  # its camper as a placement or CampMinder names one (Decision 3); 0 when none does
    program_family: str
    recorded_on: str


def _undecided_evidence(inputs: RegisterInputs) -> tuple[_Undecided, ...]:
    """Each live undecided line, its camper and program read as build_register reads a line's: a placement's session
    decides the program (the enrollment's family), else the family CampMinder's attribution stamped."""
    enrolled = frozenset(e.person_cm_id for e in inputs.enrollments)
    families = {(e.person_cm_id, e.session_cm_id): e.program_family for e in inputs.enrollments}
    evidence: list[_Undecided] = []
    for ln in inputs.lines:
        if ln.meaning.side != "undecided" or ln.is_reversed:
            continue
        camper = _line_camper(ln, inputs.placements.get(ln.transaction_cm_id), enrolled)
        family = _family(camper.person_cm_id, camper.session_cm_id, camper.program_family, families)
        evidence.append(
            _Undecided(
                ln.transaction_cm_id,
                ln.household_cm_id,
                camper.person_cm_id,
                family or ln.program_family,
                camp_day(ln.post_date),
            )
        )
    return tuple(evidence)


def _waiting_reason(
    commitment: Commitment, row: RegisterRow, ledger_rows: Sequence[RegisterRow], undecided: Sequence[_Undecided]
) -> tuple[WaitingReason, int]:
    """Why a commitment still counts on its own (item A), with the line that shows it. A household
    program's commitment is matched to the household's lines in that program, which name no
    camper; any other commitment to its camper's lines. A line nobody has decided on the target is a possible
    match too (item B): it never fulfils, so a person decides it or withdraws the commitment."""
    if row.cancelled:
        return "camper_cancelled", 0
    if row.program_family in HOUSEHOLD_PROGRAM_FAMILIES:

        def on_target(r: RegisterRow | _Undecided) -> bool:
            return r.household_cm_id == commitment.household_cm_id and r.program_family in HOUSEHOLD_PROGRAM_FAMILIES
    else:

        def on_target(r: RegisterRow | _Undecided) -> bool:
            return r.person_cm_id == commitment.person_cm_id

    created = commitment.created
    reversed_after = [
        r
        for r in ledger_rows
        if r.is_reversed
        and on_target(r)
        and r.grantor_key == commitment.grantor_key
        and created is not None
        and (reversal := parse_pb_datetime(r.reversal_date)) is not None
        and reversal >= created
    ]
    if reversed_after:
        return "posted_then_reversed", min(reversed_after, key=lambda r: r.transaction_cm_id).transaction_cm_id
    possible = [
        (r.recorded_on, r.transaction_cm_id)
        for r in ledger_rows
        if not r.is_reversed
        and r.side == "outside"
        and not r.fulfils_commitment_id
        and r.grantor_key == commitment.grantor_key
        and (on_target(r) or r.household_cm_id == commitment.household_cm_id)
    ] + [(u.recorded_on, u.transaction_cm_id) for u in undecided if on_target(u)]
    if possible:
        return "possible_match", min(possible)[1]
    return "not_posted", 0


def needs_attention(
    rows: Sequence[RegisterRow],
    inputs: RegisterInputs,
    *,
    candidates: Mapping[int, Sequence[int]],
    today: date,
) -> NeedsAttention:
    """Grants › Needs attention's three groups (spec §8.2): needs a camper, a description nobody has decided who
    pays (the "unmapped" group: its lines count nowhere until someone does, who-pays spec §5), a commitment still
    not in CampMinder. The late-grant "contact the family" line is Today's and needs SP10's lock, so it isn't here."""
    lines = {ln.transaction_cm_id: ln for ln in inputs.lines}
    applied = applied_households(inputs.requests, inputs.family_households)
    fulfilled = {r.fulfils_commitment_id for r in rows if r.fulfils_commitment_id}
    open_commitments = [c for c in inputs.commitments if c.status == "open" and c.id not in fulfilled]

    # A household program's line (Family Camp) needs no camper: it sits on the household's request.
    # D126: nor does a line in a household that never applied -- it isn't worked in the aid part, so
    # it stays at household level unless D142 tied it to a sole camper (build_register).
    need_rows = [
        row
        for row in rows
        if row.kind == "ledger" and not row.is_reversed and not attached(row) and row.household_cm_id in applied
    ]
    suggested = _suggested_commitments(need_rows, lines, open_commitments)
    needs = [
        NeedsCamper(
            row=row,
            household_applied=row.household_cm_id in applied,
            suggestion=_suggest(lines[row.transaction_cm_id], suggested.get(row.transaction_cm_id)),
            candidates=tuple(candidates.get(row.household_cm_id, ())),
        )
        for row in need_rows
    ]
    needs.sort(key=lambda n: (-n.row.amount, n.row.transaction_cm_id))

    unmapped_lines: dict[str, list[Decimal]] = defaultdict(list)
    for line in inputs.lines:
        if line.meaning.side == "undecided" and not line.is_reversed:
            unmapped_lines[line.source_key].append(line.amount)
    unmapped = sorted(
        (UnmappedDescription(key, len(amounts), sum(amounts, Decimal(0))) for key, amounts in unmapped_lines.items()),
        key=lambda u: (-u.amount, u.source_key),
    )

    commitments = {c.id: c for c in inputs.commitments}
    ledger_rows = [r for r in rows if r.kind == "ledger"]
    undecided = _undecided_evidence(inputs)
    waiting = sorted(
        (
            # Ruling (item 5): never negative -- a future committed_on (a pre-dated pledge) waits 0.
            WaitingCommitment(
                row,
                max(0, (today - date.fromisoformat(row.recorded_on)).days),
                *_waiting_reason(commitments[row.commitment_id], row, ledger_rows, undecided),
            )
            for row in rows
            if row.kind == "commitment"
        ),
        key=lambda w: (-w.days_waiting, w.row.commitment_id),
    )
    return NeedsAttention(tuple(needs), tuple(unmapped), tuple(waiting))


# --- Expected (D56) -----------------------------------------------------------------------------

# The aid form's two "applied or planning to apply" questions; a fund's season terms say which one it answers
# (aid_fund_terms.aid_form_question, who-pays spec §5), and these are those keys.
ExpectedKind = Literal["one_happy_camper", "synagogue"]
EXPECTED_KINDS: Final[tuple[ExpectedKind, ...]] = ("one_happy_camper", "synagogue")


def expected_display_names(fund_questions: Mapping[str, str], fund_names: Mapping[str, str]) -> dict[ExpectedKind, str]:
    """An Expected kind's display name (slice 1 read 10): the one active fund whose season terms answer the kind's
    aid form question. A kind several funds share (a synagogue campership), or none answers, has no name, and the
    screen keeps its generic words. `fund_names` holds active funds only. The name is the directory's data, never
    code's."""
    out: dict[ExpectedKind, str] = {}
    for kind in EXPECTED_KINDS:
        keys = sorted(k for k, question in fund_questions.items() if question == kind and k in fund_names)
        if len(keys) == 1:
            out[kind] = fund_names[keys[0]]
    return out


@dataclass(frozen=True)
class FormAnswer:
    """One FA mirror row's grant answers: "applied or planning to apply" (never "received")."""

    person_cm_id: int
    household_cm_id: int
    one_happy_camper: bool
    synagogue: bool


@dataclass(frozen=True)
class ExpectedGrant:
    household_cm_id: int
    kind: ExpectedKind
    person_cm_ids: tuple[int, ...]


def expected_grants(
    answers: Iterable[FormAnswer],
    rows: Iterable[RegisterRow],
    fund_questions: Mapping[str, str],
    matched: Collection[tuple[int, int]] = (),
) -> list[ExpectedGrant]:
    """D56: the aid form says the family applied, or plans to apply, for One Happy Camper or a
    synagogue campership, and no grant of that kind is in the household yet: no grant line or open commitment
    from a fund whose season terms answer that question (a reversed line too: either way the application was
    answered). `fund_questions` is each fund's aid form question this season. Never a grant: it clears itself
    when one arrives, and the calculator never reads it. `matched` is the (household, person) pairs whose request holds a
    recorded camp match: that answers the One Happy Camper item for that camper (the match is the camp's own money, so
    it never shows in `rows`)."""
    arrived = {(row.household_cm_id, question) for row in rows if (question := fund_questions.get(row.grantor_key, ""))}
    people: dict[tuple[int, ExpectedKind], set[int]] = defaultdict(set)
    for a in answers:
        if a.household_cm_id <= 0:
            continue
        if a.one_happy_camper and (a.household_cm_id, a.person_cm_id) not in matched:
            people[(a.household_cm_id, "one_happy_camper")].add(a.person_cm_id)
        if a.synagogue:
            people[(a.household_cm_id, "synagogue")].add(a.person_cm_id)
    return [
        ExpectedGrant(household, kind, tuple(sorted(persons)))
        for (household, kind), persons in sorted(people.items())
        if (household, kind) not in arrived
    ]
