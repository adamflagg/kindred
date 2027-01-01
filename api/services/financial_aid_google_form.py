"""The adult aid Google Form's requests (adult-aid form design PR 2; owner and registrar answers 2026-10-29).

From 2027 adult-only Family Camp attendees (an "Adult Reg: Family Camp N" registration) and adult-weekend guests ask
for aid on a Google Form. PR 1's Go job `aid_google_form_responses` mirrors each response into aid_form_responses and
matches it to a 2027 person. This module is the pure part of reading that mirror:

  - `form_response_specs`: intake's request specs from the matched, live responses, a spec source BESIDE the
    CampMinder rows and staff's additions, never merged into the household's rows;
  - `form_filed_programs`: the buckets each person filed this form for, so Form intake reads the response as the
    aid form for its bucket (IN-FORM-ONLY).

The rulings it carries:

  - GF-3 = B (owner: "can be the same shape as an adult attending an adult session eg: women's weekend"): each
    response is its own PERSON-level request on the adult's own household (the mirror's household_cm_id, the
    person's own 2027 household), Family Camp included. Two adults of one household at one weekend are two requests.
  - GF-2 = B (owner: "the additional adult may not be the same household, or may be individually employed, not a
    parent, etc."; registrar: "yes, separate payment, separate FA application"): the response's own figures price
    the request. They ride on the spec as `own` answers (aid_requests.answers), in the household answers' shape and
    with its unknown-never-0 rule (choose_household_answers over the one response), and never reach
    choose_household_answers with the household's CampMinder rows, so a household that filed both forms has no
    cross-form income_conflict.
  - The key is "gform:<weekend session id>" (the weekend, not the label, so a relabelled choice is the same
    request), "gform:<normalised choice>" only while the choice maps to no one weekend. request_origin reads it as a
    form answer; form_source as google_form.
  - The session follows registration, as every request's does (`response_session`): the person's ENROLLED sessions in
    the response's weekend set (the weekend and its Adult Reg sessions; counted_enrollments counts an Adult Reg
    enrolment as its weekend). Enrolled for none of those (staff Link…ed someone registered for another weekend, or the
    adult switched), it is their one enrolled weekend of the program; two or more are recorded as the choices for
    staff's Settle Session…, never guessed. A DECIDED request is never carried to another weekend: it stays where it
    was decided while the adult is enrolled there. Once they leave, it holds no session and their other weekends are
    only offered as choices (with none, a weekend CampMinder cancelled is kept, so the request reads as cancelled);
    when they come back to the weekend it was decided at, it has that weekend again (`last_sessions` reads which one
    from the request's own history).
  - Two forms of one adult that land on one weekend: the one that chose it holds it, and a form that only followed the
    registration there waits as a possible duplicate (RequestSpec.gives_way), unless it is decided or staff settled it.
  - IN-FORM-ONLY / IN-BUCKETS (registrar: "only enrolled can apply or be processed"): aid is judged per bucket from
    that bucket's form plus enrolment. A linked adult enrolled in nothing of the response's bucket (applied,
    waitlisted, incomplete, or another bucket only) gets NO request, never a Session-unclear one: a request with no
    enrolment is an intake bug, not a hold. The response is left linked and counted (FormSpecs.not_enrolled, the
    intake report's form_responses_not_enrolled); every build reads every linked response afresh, so the build
    after they enrol makes the request. Only creation waits on enrolment: a request already made keeps its spec
    when the adult leaves, as a CampMinder answer's does when a camper leaves a session.
  - Several responses: the newest (last_submitted_at, then responseId) of a person's live linked responses for one
    weekend makes the request; PR 1 marks the job's own older ones superseded, and a staff link it never touches.
  - GF-4 = C (owner: "Staff own it from the first link: edits and deletes are only shown, never applied"; the form
    is "now uneditedable"; Q6: a second response after a decision is flagged, not applied). Before any decision on
    the request, an edit or a newer response re-applies (DESIGN §3.4 newest-wins, left in place by Q6). A response
    deleted in Google is never applied, before a decision or after: the request keeps the figures, ask and response
    it has and is flagged `form_response_deleted`. Before a decision, staff's own Ignore… or a re-link to someone
    else still withdraws it: that is staff acting, not a silent change. Once a decision exists (any aid_decisions
    event but a family's ask), no change is applied: the request keeps what it was decided on, and is flagged
    `form_changed_after_decision` or `form_response_deleted` ("deleted" there is any response no longer live and
    linked, staff's Ignore and re-link included). A flag stays until staff Mark Reviewed that change
    (aid_requests.form_change_reviewed holds its fingerprint) or a different one arrives.

2026 is frozen: nothing here runs before GOOGLE_FORM_FIRST_SEASON.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from types import MappingProxyType
from typing import Any, Final, Literal

from api.constants.filters import ACTIVE_ENROLLED_STATUS_ID
from api.services.financial_aid_household import (
    OwnAnswers,
    RequestSpec,
    _ask,
    _ask_flags,
    _option_text,
    choose_household_answers,
)
from api.services.financial_aid_intake_types import (
    ANSWERS_SOURCE_GOOGLE_FORM,
    GOOGLE_FORM_KEY_PREFIX,
    PROGRAM_ADULT_WEEKEND,
    PROGRAM_FAMILY_CAMP,
    RESOLUTION_UNMATCHED,
    STATUS_ACTIVE,
    STATUS_DUPLICATE,
    STATUS_WITHDRAWN,
    AttendeeRow,
    FaRow,
    Flag,
    RequestRecord,
    SessionResolution,
    SessionRow,
)
from api.services.financial_aid_session_resolver import (
    FAMILY_ADULT,
    counted_enrollments,
    normalize_option_text,
    resolve_session,
    signed_up_for,
)

# IB-2-style year gate, as ADULT_WEEKEND_FORM_ONLY_FIRST_SEASON and IN_BUCKETS_FIRST_SEASON: the adult aid Google
# Form exists from 2027. Every read of the mirror is behind it, so 2026 (the tie-off season) is untouched.
GOOGLE_FORM_FIRST_SEASON: Final = 2027

# aid_form_responses.match_status (PR 1's migration 1500000255): the job's own outcomes, then staff's two and the
# job's supersession. Only a confirmed (auto) or staff-linked response makes a request.
MATCH_AUTO: Final = "auto"
MATCH_STAFF: Final = "staff"
MATCH_IGNORED: Final = "ignored"
MATCH_SUPERSEDED: Final = "superseded"
LINKED_STATUSES: Final = frozenset({MATCH_AUTO, MATCH_STAFF})
# Form intake's "Responses to link": what staff Link… or Ignore….
TO_LINK_STATUSES: Final = frozenset({"suggested", "registered_elsewhere", "not_registered", "unmatched"})
FORM_LIVE: Final = "live"
FORM_DELETED: Final = "deleted"
FORM_PROGRAMS: Final = frozenset({PROGRAM_FAMILY_CAMP, PROGRAM_ADULT_WEEKEND})

# GF-4: a change to a decided request's response, not applied. Information for staff and a Form intake look, never
# a hold: the request is priced on the figures it was decided on.
FLAG_FORM_CHANGED_AFTER_DECISION: Final = "form_changed_after_decision"
FLAG_FORM_RESPONSE_DELETED: Final = "form_response_deleted"
FORM_CHANGE_FLAGS: Final = frozenset({FLAG_FORM_CHANGED_AFTER_DECISION, FLAG_FORM_RESPONSE_DELETED})
# aid_decisions events that are not a decision: a family's Round 2/3 ask is keyed before anything is decided.
_NOT_A_DECISION: Final = frozenset({"ask"})


@dataclass(frozen=True)
class FormResponseRow:
    """One aid_form_responses record, as intake and Form intake read it: never the respondent email, POC,
    race/ethnicity or gender identity (FORM_RESPONSE_READ_FIELDS). `answers` holds the figures under
    financial_aid_applications' column names; an unread figure is 0 with a parse_notes entry whose `read` is null."""

    id: str
    year: int
    response_id: str
    form_status: str
    match_status: str
    person_cm_id: int
    household_cm_id: int
    program_key: str
    weekend_session_cm_id: int
    program_choice: str
    ask: float
    answers: Mapping[str, Any]
    reported_income_fields: frozenset[str] = frozenset()
    parse_notes: Mapping[str, Any] = field(default_factory=dict)
    created_at_google: str = ""
    last_submitted_at: str = ""
    superseded_by: str = ""
    registered_session_cm_id: int = 0
    match_tier: int = 0
    match_candidates: tuple[Mapping[str, Any], ...] = ()
    linked_by: str = ""
    linked_at: str = ""
    ignored_reason: str = ""
    ignored_kind: str = ""  # test | duplicate | not_asking | other ("" until ignored)
    ignored_by: str = ""
    ignored_at: str = ""
    name_typed: str = ""
    county: str = ""
    signature_typed: str = ""
    agreement_date: str = ""

    @property
    def linked(self) -> bool:
        """Live, attached to a person, and confirmed or staff-linked: a response that makes a request."""
        return (
            self.form_status == FORM_LIVE
            and self.match_status in LINKED_STATUSES
            and self.person_cm_id > 0
            and self.program_key in FORM_PROGRAMS
        )

    @property
    def to_link(self) -> bool:
        return self.form_status == FORM_LIVE and self.match_status in TO_LINK_STATUSES

    @property
    def option_key(self) -> str:
        return form_option_key(self.weekend_session_cm_id, self.program_choice)


def form_option_key(weekend_session_cm_id: int, program_choice: str) -> str:
    """The request key of a response: its weekend's id, or its normalised choice while the weekend is unclear."""
    if weekend_session_cm_id > 0:
        return f"{GOOGLE_FORM_KEY_PREFIX}:{int(weekend_session_cm_id)}"
    return f"{GOOGLE_FORM_KEY_PREFIX}:{normalize_option_text(program_choice)}"


def is_form_request(request: RequestRecord) -> bool:
    return request.program_option_key.partition(":")[0] == GOOGLE_FORM_KEY_PREFIX and ":" in request.program_option_key


def decided_request_ids(events: Iterable[Any]) -> frozenset[str]:
    """The requests with a decision: any aid_decisions event but a family's ask (an award, approval, refusal, the
    Posted or Accepted tick, or their undo: staff acted on it)."""
    return frozenset(str(e.request_id) for e in events if str(getattr(e, "kind", "")) not in _NOT_A_DECISION)


def last_sessions(log: Iterable[Any]) -> dict[str, int]:
    """The last session each request held, by request id, from aid_change_log rows of aid_requests in recorded order.
    A decided request that lost its session never takes another by itself, so this is the weekend it was decided at."""
    found: dict[str, int] = {}
    for row in log:
        for side in (row.before, row.after):
            session = int((side or {}).get("session_cm_id") or 0)
            if session > 0:
                found[str(row.entity_id)] = session
    return found


def lost_sessions(requests: Iterable[RequestRecord], decided: Collection[str]) -> list[str]:
    """The decided form requests that hold no session: the ones whose weekend is read from their history."""
    return sorted(
        r.id
        for r in requests
        if r.id in decided and is_form_request(r) and r.status != STATUS_WITHDRAWN and r.session_cm_id <= 0
    )


def own_answers(row: FormResponseRow) -> dict[str, Any]:
    """The response's figures in the household answers' shape, read exactly as a household's one CampMinder row
    would be (choose_household_answers): an income answer counts only when non-zero or reported, so an unread figure
    stays unknown (None), never 0."""
    as_row = FaRow(
        person_cm_id=row.person_cm_id,
        household_cm_id=row.household_cm_id,
        answers=row.answers,
        summer_program="",
        summer_amount_requested=0.0,
        fc_program="",
        fc_amount_requested=0.0,
        tbm_program="",
        tbm_amount_requested=0.0,
        interest_expressed=False,
        registration_ask=0.0,
        reported_income_fields=row.reported_income_fields,
    )
    answers, _ = choose_household_answers([as_row])
    return answers


def _newest(rows: Iterable[FormResponseRow]) -> FormResponseRow:
    return max(rows, key=lambda r: (r.last_submitted_at, r.response_id))


def linked_by_key(responses: Iterable[FormResponseRow]) -> dict[tuple[int, str, str], FormResponseRow]:
    """Per (person, program, key), the newest live linked response: the one that makes (or would make) the request."""
    groups: dict[tuple[int, str, str], list[FormResponseRow]] = defaultdict(list)
    for row in responses:
        if row.linked:
            groups[(row.person_cm_id, row.program_key, row.option_key)].append(row)
    return {key: _newest(rows) for key, rows in groups.items()}


def weekend_set(weekend_session_cm_id: int, sessions: Sequence[SessionRow]) -> frozenset[int]:
    """The weekend and the Adult Reg sessions paired with it (parent_id)."""
    return frozenset(
        {weekend_session_cm_id}
        | {s.cm_id for s in sessions if s.session_type == FAMILY_ADULT and s.parent_cm_id == weekend_session_cm_id}
    )


@dataclass(frozen=True)
class FormSpecs:
    by_household: Mapping[int, tuple[RequestSpec, ...]] = field(default_factory=dict)
    without_household: int = 0
    # Linked responses whose adult is enrolled in nothing of the response's bucket: no request yet (IN-BUCKETS).
    not_enrolled: int = 0


def _flag(code: str, fingerprint: str, reviewed: str, **detail: Any) -> list[Flag]:
    """A GF-4 flag, unless staff Marked Reviewed this very change."""
    if reviewed == fingerprint:
        return []
    return [Flag(code, {**detail, "fingerprint": fingerprint})]


def form_response_specs(
    year: int,
    responses: Sequence[FormResponseRow],
    sessions: Sequence[SessionRow],
    attendees: Sequence[AttendeeRow],
    requests: Sequence[RequestRecord] = (),
    decided: Collection[str] = frozenset(),
    held: Mapping[str, int] = MappingProxyType({}),
    cancelled: Sequence[AttendeeRow] = (),
) -> FormSpecs:
    """Intake's request specs from the adult aid form, by household (module docstring). `requests` are the season's
    (the decided ones keep what they were decided on); `decided` the request ids with a decision;
    `held` the last session of each decided request that holds none now (last_sessions of lost_sessions);
    `cancelled` the registrations CampMinder cancelled or withdrew (each spec's cancelled_session_ids)."""
    if year < GOOGLE_FORM_FIRST_SEASON:
        return FormSpecs()
    enrolled: dict[int, set[int]] = defaultdict(set)
    for a in attendees:
        if a.status_id == ACTIVE_ENROLLED_STATUS_ID:
            enrolled[a.person_cm_id].add(a.session_cm_id)
    gone: dict[int, set[int]] = defaultdict(set)
    for a in cancelled:
        gone[a.person_cm_id].add(a.session_cm_id)
    chosen = linked_by_key(responses)
    live_by_id = {r.response_id: r for r in responses if r.linked}
    deleted_in_google = {
        (r.response_id, r.person_cm_id)
        for r in responses
        if r.form_status == FORM_DELETED and r.match_status in LINKED_STATUSES and r.person_cm_id > 0
    }
    frozen: dict[tuple[int, str, str], RequestSpec] = {}
    # A decided request's key -> its session, held or last held (0: it never had one).
    decided_on: dict[tuple[int, str, str], int] = {}
    held_back: set[str] = set()  # responses a decided request did not apply: they make no request of their own
    made: set[tuple[int, str, str]] = set()  # keys a request already holds (not withdrawn)
    for request in sorted(requests, key=lambda r: r.id):
        if not is_form_request(request) or request.status == STATUS_WITHDRAWN:
            continue
        key = (request.person_cm_id, request.program_key, request.program_option_key)
        made.add(key)
        if request.id in decided:
            decided_on[key] = request.session_cm_id or held.get(request.id, 0)
        if not request.form_response_id:
            continue
        current = chosen.get(key)
        if request.id not in decided:
            # Before a decision only a delete in Google is held back (GF-4 = C): an edit or a newer response
            # re-applies, and staff's own Ignore or re-link withdraws, both through the usual build below.
            if (request.form_response_id, request.person_cm_id) not in deleted_in_google:
                continue
            if current is not None and (current.last_submitted_at, current.response_id) > (
                request.form_submitted_at,
                request.form_response_id,
            ):
                continue
            # The pull skips a deleted row when it groups, so an older response it had superseded comes back
            # linked: falling back to it would apply the delete. Held, flagged as the delete it is.
            current = None
        elif current is not None and (current.response_id, current.last_submitted_at) == (
            request.form_response_id,
            request.form_submitted_at,
        ):
            continue  # the response it was decided on, unchanged: built as usual
        elif (
            current is not None
            and current.match_status != MATCH_STAFF
            and (current.last_submitted_at, current.response_id) < (request.form_submitted_at, request.form_response_id)
        ):
            # Sent before the one it was decided on, which had replaced it: the job linked it again because that one was
            # ignored, re-linked or deleted. Not a second response, so the flag is what happened to the decided one. One
            # staff linked themselves was never replaced: it is news to the request, and flagged as any other is.
            current = None
        # Its own response, only while it is still this person's: staff may have linked it to someone else, whose
        # request it then makes.
        own = live_by_id.get(request.form_response_id)
        changed = current or (own if own is not None and own.person_cm_id == request.person_cm_id else None)
        if changed is not None:
            held_back.add(changed.response_id)
            flags = _flag(
                FLAG_FORM_CHANGED_AFTER_DECISION,
                f"{FLAG_FORM_CHANGED_AFTER_DECISION}:{changed.response_id}@{changed.last_submitted_at}",
                request.form_change_reviewed,
                response_id=changed.response_id,
                submitted_at=changed.last_submitted_at,
            )
        else:
            flags = _flag(
                FLAG_FORM_RESPONSE_DELETED,
                f"{FLAG_FORM_RESPONSE_DELETED}:{request.form_response_id}",
                request.form_change_reviewed,
                response_id=request.form_response_id,
            )
        frozen[key] = _spec(
            year,
            request.household_cm_id,
            request.person_cm_id,
            request.program_key,
            request.program_option_key,
            request.program_option_text,
            _weekend_of(request.program_option_key),
            request.ask,
            OwnAnswers(
                dict(request.answers or {}),
                request.answers_source or ANSWERS_SOURCE_GOOGLE_FORM,
                request.form_response_id,
                request.form_submitted_at,
            ),
            sessions,
            frozenset(enrolled.get(request.person_cm_id, set())),
            frozenset(gone.get(request.person_cm_id, set())),
            flags,
            decided_on.get(key),
        )
    by_household: dict[int, list[RequestSpec]] = defaultdict(list)
    without_household = 0
    not_enrolled = 0
    for key, row in sorted(chosen.items()):
        if key in frozen or row.response_id in held_back:
            continue
        if row.household_cm_id <= 0:
            without_household += 1
            continue
        person_enrolled = frozenset(enrolled.get(row.person_cm_id, set()))
        if key not in made and not _enrolled_in_bucket(row, sessions, person_enrolled):
            not_enrolled += 1  # IN-BUCKETS: no request until they enrol; the response stays linked
            continue
        by_household[row.household_cm_id].append(
            _spec(
                year,
                row.household_cm_id,
                row.person_cm_id,
                row.program_key,
                row.option_key,
                row.program_choice,
                row.weekend_session_cm_id,
                row.ask,
                OwnAnswers(own_answers(row), ANSWERS_SOURCE_GOOGLE_FORM, row.response_id, row.last_submitted_at),
                sessions,
                person_enrolled,
                frozenset(gone.get(row.person_cm_id, set())),
                [],
                decided_on.get(key),
            )
        )
    for spec in frozen.values():
        by_household[spec.household_cm_id].append(spec)
    return FormSpecs({h: tuple(specs) for h, specs in sorted(by_household.items())}, without_household, not_enrolled)


def _enrolled_in_bucket(row: FormResponseRow, sessions: Sequence[SessionRow], person_enrolled: frozenset[int]) -> bool:
    """The adult is enrolled (status 2) in the response's bucket: in its weekend set, or in any session of its program
    (an Adult Reg enrolment counting as its Family Camp weekend). Another weekend of the same bucket counts: the
    request is made on it (response_session), as Form intake's own enrolled_in reads the bucket."""
    if row.weekend_session_cm_id > 0 and person_enrolled & weekend_set(row.weekend_session_cm_id, sessions):
        return True
    return signed_up_for(row.program_key, sessions, person_enrolled)


def response_session(
    year: int,
    program_key: str,
    option_text: str,
    weekend: int,
    sessions: Sequence[SessionRow],
    person_enrolled: frozenset[int],
    decided_on: int | None = None,
) -> SessionResolution:
    """Where a response's request goes (module docstring): within the weekend set when the choice names one weekend and
    the adult is enrolled there, else among all their enrolled weekends of the program. The choice's text breaks a tie
    only when it names no one weekend: once the adult is enrolled for none of the weekend it does name, it says nothing
    about the others. `decided_on` is a decided request's session, held or last held (0: it never had one), None before a
    decision."""
    if decided_on is not None:
        if decided_on in counted_enrollments(program_key, sessions, person_enrolled):
            return SessionResolution(decided_on, "enrollment", (decided_on,))
        # Even when one weekend is left, and even the one the form chose: moving a decision is staff's.
        waiting = resolve_session("", program_key, sessions, person_enrolled, year=year)
        return SessionResolution(0, RESOLUTION_UNMATCHED, waiting.candidates)
    if weekend <= 0:
        return resolve_session(option_text, program_key, sessions, person_enrolled, year=year)
    chosen = person_enrolled & weekend_set(weekend, sessions)
    if chosen and not any(s.cm_id == weekend and s.cancelled for s in sessions):
        return resolve_session(option_text, program_key, sessions, chosen, year=year)
    return resolve_session("", program_key, sessions, person_enrolled, year=year)


def _weekend_of(option_key: str) -> int:
    rest = option_key.partition(":")[2]
    return int(rest) if rest.isdigit() else 0


def _spec(
    year: int,
    household_cm_id: int,
    person_cm_id: int,
    program_key: str,
    option_key: str,
    option_text: str,
    weekend: int,
    ask_value: float,
    own: OwnAnswers,
    sessions: Sequence[SessionRow],
    person_enrolled: frozenset[int],
    person_cancelled: frozenset[int],
    extra: list[Flag],
    decided_on: int | None,
) -> RequestSpec:
    """One person-level request: registration decides its session (response_session)."""
    text = _option_text(option_text)
    ask = _ask(ask_value)
    resolution = response_session(year, program_key, text, weekend, sessions, person_enrolled, decided_on)
    decided = decided_on is not None
    counted = counted_enrollments(program_key, sessions, person_enrolled)
    return RequestSpec(
        household_cm_id,
        person_cm_id,
        program_key,
        text,
        option_key,
        ask,
        resolution,
        counted,
        (*_ask_flags(ask), *extra),
        weekend,
        own,
        cancelled_session_ids=counted_enrollments(program_key, sessions, person_cancelled) - counted,
        decided=decided,
        gives_way=not decided and weekend > 0 and resolution.session_cm_id not in (0, weekend),
    )


# What becomes of a linked response's request when staff Ignore… the response or link it to someone else.
IfUnlinked = Literal["withdrawn", "repriced", "kept", "unchanged"]


def if_unlinked(
    year: int,
    responses: Sequence[FormResponseRow],
    requests: Iterable[RequestRecord],
    decided: Collection[str],
    sessions: Sequence[SessionRow],
    attendees: Iterable[AttendeeRow],
) -> dict[str, tuple[RequestRecord, IfUnlinked]]:
    """Per linked response (by response id), its person's request and what taking the response off them does to it,
    by form_response_specs' own rules, so Form intake can say it before staff do it:

      - "withdrawn": no decision yet, and no other form of theirs for the weekend can make it again;
      - "repriced": no decision yet, and an older form of theirs for the weekend makes it again. One the response had
        replaced is linked again only after the write's own rebuild withdrew the request, so it needs them enrolled;
      - "kept": it was decided on this response, so it stays as decided and is flagged (GF-4);
      - "unchanged": it is priced on another form of theirs (the one it was decided on, or a newer one).

    A response with no live request is left out: there is nothing to say of one."""
    theirs: dict[int, list[RequestRecord]] = defaultdict(list)
    for request in requests:
        if is_form_request(request) and request.status != STATUS_WITHDRAWN:
            theirs[request.person_cm_id].append(request)
    enrolled: dict[int, set[int]] = defaultdict(set)
    for a in attendees:
        if a.status_id == ACTIVE_ENROLLED_STATUS_ID:
            enrolled[a.person_cm_id].add(a.session_cm_id)
    out: dict[str, tuple[RequestRecord, IfUnlinked]] = {}
    for row in responses:
        if row.match_status not in LINKED_STATUSES or row.person_cm_id <= 0:
            continue
        mine = theirs.get(row.person_cm_id, [])
        priced = next((r for r in mine if r.form_response_id == row.response_id), None)
        if priced is None:
            other = next(
                (r for r in mine if (r.program_key, r.program_option_key) == (row.program_key, row.option_key)), None
            )
            if other is not None:
                out[row.response_id] = (other, "unchanged")
        elif priced.id in decided:
            out[row.response_id] = (priced, "kept")
        else:
            spare = any(
                r.response_id != row.response_id
                and r.person_cm_id == row.person_cm_id
                and r.form_status == FORM_LIVE
                and (r.program_key, r.option_key) == (priced.program_key, priced.program_option_key)
                and (
                    r.match_status in LINKED_STATUSES
                    or (
                        r.match_status == MATCH_SUPERSEDED
                        and _enrolled_in_bucket(r, sessions, frozenset(enrolled.get(r.person_cm_id, set())))
                    )
                )
                for r in responses
            )
            out[row.response_id] = (priced, "repriced" if spare else "withdrawn")
    return out


# What linking a response does to a request its new person already has.
IfLinked = Literal["repriced", "kept", "unchanged", "second"]


def if_linked(
    row: FormResponseRow,
    person_cm_id: int,
    household_cm_id: int,
    responses: Iterable[FormResponseRow],
    requests: Iterable[RequestRecord],
    decided: Collection[str],
    sessions: Sequence[SessionRow],
    attendees: Iterable[AttendeeRow],
) -> tuple[RequestRecord, IfLinked] | None:
    """The request the person already has that linking the response to them touches, and what it does to it, read off
    form_response_specs with the response linked, so Link… can say it before staff save:

      - "repriced": no decision yet, and the response becomes the one that makes the request;
      - "kept": it is decided, so it stays as decided and is flagged as having a second response (GF-4);
      - "unchanged": a newer form of theirs makes it, or the one it makes was closed as a duplicate of this one;
      - "second": the response chose another weekend but lands on the session a request of theirs holds, so there are
        two and intake makes one wait as a possible duplicate.

    None when it touches none: the response makes their first request there, or none yet."""
    linked = replace(row, match_status=MATCH_STAFF, person_cm_id=person_cm_id, household_cm_id=household_cm_id)
    theirs = [r for r in requests if r.person_cm_id == person_cm_id and r.status != STATUS_WITHDRAWN]
    specs = form_response_specs(
        row.year,
        [linked, *(r for r in responses if r.id != row.id and r.person_cm_id == person_cm_id)],
        sessions,
        [a for a in attendees if a.person_cm_id == person_cm_id],
        theirs,
        decided,
    )
    key = (row.program_key, row.option_key)
    spec = next(
        (s for found in specs.by_household.values() for s in found if (s.program_key, s.program_option_key) == key),
        None,
    )
    if spec is None:
        return None
    mine = next((r for r in theirs if (r.program_key, r.program_option_key) == key), None)
    if mine is not None:
        if mine.status == STATUS_DUPLICATE:  # the response feeds a closed request: the one kept instead stays as it is
            kept = next((r for r in theirs if r.id == mine.duplicate_of and r.status == STATUS_ACTIVE), None)
            if kept is not None:
                return kept, "unchanged"
        if mine.id in decided:
            flagged = any(f.detail.get("response_id") == row.response_id for f in spec.flags)
            return mine, "kept" if flagged else "unchanged"
        makes_it = spec.own is not None and spec.own.response_id == row.response_id
        return mine, "repriced" if makes_it else "unchanged"
    session = spec.resolution.session_cm_id
    holder = next((r for r in theirs if session and r.session_cm_id == session and r.status == STATUS_ACTIVE), None)
    return None if holder is None else (holder, "second")


def form_filed_programs(responses: Iterable[FormResponseRow]) -> dict[int, frozenset[str]]:
    """Per person, the buckets a live linked response of theirs files the aid form for (IN-FORM-ONLY: a matched
    response IS the form for its bucket, for that person)."""
    found: dict[int, set[str]] = defaultdict(set)
    for row in responses:
        if row.linked:
            found[row.person_cm_id].add(row.program_key)
    return {person: frozenset(programs) for person, programs in found.items()}
