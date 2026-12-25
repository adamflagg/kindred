"""Requests › Form intake (PR 3; spec 71 §2.4): every aid form answer and registration ask, the request it became or
why not, and CampMinder's camp aid on the family. Read-only shapes; the writes are the additions routes'."""

from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, Field

from api.schemas.financial_aid_intake import FormSource, RequestOrigin

# Why a row has no request, or a session no request holds. Computed at read time from intake's own inputs (no table).
WhyNot = Literal[
    "no_household",
    "registration_only",
    "adult_not_registered",
    "enrolled_no_request",
    "not_enrolled",
    "answer_edited",
    # The registration-ask rule (PR 4b, 2027 on) made no request for an enrolled session: the ask's day also registered
    # another session, so it can't tell which the ask was for; or no ask was typed at this registration.
    "registration_ask_ambiguous",
    "registration_ask_unattributed",
    # IN-BUCKETS (2027 on), in place of adult_not_registered: a registration ask in a household that filed for the
    # ask's bucket, from someone registered for no session the ask could be for, or registered but not enrolled.
    "registration_ask_not_registered",
    "registration_ask_not_enrolled",
]
# More about a why-not: registration_ask_unattributed's ask is older than this registration (design 96 §3.2);
# registration_ask_ambiguous on a Family Camp family row: its campers' asks are not one amount (OD-19).
WhyNotDetail = Literal["ask_predates_registration", "family_asks_differ"]
# Why a row is in Needs a look (owner Q3-A: a registration-only row only through campminder_aid).
LookReason = Literal[
    "campminder_aid",
    "enrolled_no_request",
    "session_unclear",
    "registration_ask_unreviewed",
    # OD-19 ruling 3: the family's registration ask changed after the rule froze its request; Mark Reviewed clears it
    # until the next change.
    "registration_ask_changed",
    # B3 (owner 2026-12-08): a live request still stands on a session the row left (no registration, dismissed, any
    # status CampMinder did not cancel): staff cancel or move the request. A waitlisted registration is no left session.
    "request_left_session",
    # B3: CampMinder cancelled the request's registration and the cancellation still needs its reason (D164, 2027 on).
    "cancelled_no_reason",
    # The adult aid Google Form (adult-aid form design PR 2), 2027 on. GF-4: a decided request's response changed or
    # was deleted in Google, and the change was not applied (Mark Reviewed clears it until the next different one).
    "form_changed_after_decision",
    "form_response_deleted",
    # The same flag when staff Ignored the response or linked it to someone else: "response no longer linked".
    "form_response_unlinked",
    # The response's program choice maps to no one 2027 weekend (§6); a refused pull is the season's (§3.4).
    "form_choice_unclear",
    "form_pull_refused",
]
# Why staff ignored a response (aid_form_responses.ignored_kind).
IgnoreKind = Literal["test", "duplicate", "not_asking", "other"]
# aid_form_responses.match_status (PR 1's vocabulary).
FormMatchStatus = Literal[
    "auto", "suggested", "staff", "unmatched", "registered_elsewhere", "not_registered", "ignored", "superseded"
]
# "closed": CLOSED-SEASONS-DONE (CSD-1), a done season's request that was still waiting with no round (Session unclear,
# Duplicate pending). Display only: the request's own status is unchanged.
BecameStatus = Literal[
    "active", "session_unclear", "duplicate_pending", "duplicate", "withdrawn", "cancelled", "closed"
]
# Why one request is not (or no longer) on a session: the form no longer produces it, no enrolled candidate, or staff
# removed an added request.
BecameWhy = Literal["answer_edited", "not_enrolled", "removed"]


class FormAnswerOut(BaseModel):
    """One program answer on the aid form: the option text as the family wrote it and its ask."""

    program_key: str
    option_text: str
    ask: float
    named_session_cm_id: int = 0  # the one session the text names on its own; 0 when none or several
    # Which form: left out of the JSON for CampMinder's (so a 2026 row serializes exactly as before); "google_form"
    # for an adult aid form response (PR 2), whose named session is its weekend.
    form_source: FormSource = Field(default="campminder", exclude_if=lambda v: v == "campminder")


class RegistrationAskOut(BaseModel):
    """The registration form's "financial assistance" ask. `on` is its date once PR 4 mirrors it; None until then."""

    amount: float
    on: str | None = None


class AskChangedOut(BaseModel):
    """OD-19 ruling 3: "Family's ask is now $amount (changed changed_on); this request was made at $made_at". Shown,
    never applied. `reviewed`: staff Marked it Reviewed after the change arrived (it then leaves Needs a look)."""

    amount: float
    changed_on: str  # camp time
    made_at: float
    reviewed: bool
    # Ruling 7: the request's CURRENT ask ("This request is $X"): its latest request-scoped ask correction, else the ask
    # it was made with. None when the caller did not read it (or the ask is blank).
    request_ask: float | None = None


class RequestAdditionOut(BaseModel):
    """The addition behind an added or rule-made request (Form intake's Became and the household request card share
    it): who added it, when and why; a rule-made one's Mark Reviewed; and the rounds posted on its request, so Remove…
    can say "Round N is posted: undo Posted first" before it is refused, and whether it is cancelled in Kindred (Remove…
    is refused then too: Reopen… it first)."""

    addition_id: str
    origin: RequestOrigin
    added_by: str
    added_at: str
    added_reason: str
    reviewed: bool | None  # rule-made (registration_ask) only; None for a staff addition
    reviewed_by: str = ""
    reviewed_at: str = ""
    posted_rounds: list[int] = Field(default_factory=list)
    # Cancelled in Kindred (Cancel Request…): Remove… is refused until Reopen…, or the cancellation would stay on it.
    cancelled: bool = False
    live: bool = True  # False once Remove… retired it
    # Who removed it, when and why ("Removed by …" on the household card); blank while it is live.
    retired_by: str = ""
    retired_at: str = ""
    retire_reason: str = ""
    # OD-19 ruling 3 (live rule-made only): the family's ask changed after this request was frozen.
    ask_changed: AskChangedOut | None = None


# Why a decided request's response is no longer live and linked (kind "deleted"): the mirror row reads deleted in
# Google, or staff Ignored it or linked it to someone else.
FormChangeCause = Literal["deleted_in_google", "unlinked"]


class FormChangeOut(BaseModel):
    """A change to a decided request's adult aid form that was not applied (GF-4)."""

    kind: Literal["deleted", "changed_after_decision"]
    # kind "deleted" only: "response deleted in Google" or "response no longer linked". Left out of the JSON otherwise.
    cause: FormChangeCause | None = Field(default=None, exclude_if=lambda v: v is None)
    at: str = ""  # the newer response's submitted time; for a reviewed one, when it was reviewed
    # The response the request was decided on (and still prices it): the row opens onto it, however many came after.
    decided_response_id: str = ""
    reviewed: bool = False
    reviewed_by: str = ""


class BecameOut(BaseModel):
    request_id: str
    program_key: str
    session_cm_id: int  # 0 while the session is unclear
    candidate_session_cm_ids: list[int] = Field(default_factory=list)
    status: BecameStatus
    origin: RequestOrigin
    ask: float  # the amount the request was made with
    # Ruling 7 / B4 review: the request's ask now, its latest ask correction included (Update Amount…); None when blank.
    current_ask: float | None = None
    why: BecameWhy | None = None
    addition_id: str = ""  # the aid_request_additions row behind an added or rule-made request (Remove…, Mark Reviewed)
    added_by: str = ""
    added_at: str = ""
    added_reason: str = ""
    reviewed: bool | None = None  # rule-made requests only: False is "from registration · review"
    reviewed_by: str = ""
    reviewed_at: str = ""
    # The rounds posted on it (Remove… is refused while any is: "Round N is posted: undo Posted first"), and Round 1's
    # posted amount (Add a Request…'s recorded CampMinder money included).
    posted_rounds: list[int] = Field(default_factory=list)
    round1_posted: float | None = None
    # "google_form" for a request the adult aid form made (PR 2); left out of the JSON otherwise.
    form_source: FormSource | None = Field(default=None, exclude_if=lambda v: v is None)
    # GF-4 (PR 2): the request's adult aid form changed or was deleted after a decision, not applied; Mark Reviewed
    # sets reviewed. Left out of the JSON when there is none.
    form_change: FormChangeOut | None = Field(default=None, exclude_if=lambda v: v is None)
    # OD-19 ruling 3: a live rule-made request whose family's ask changed since; left out of the JSON when none.
    ask_changed: AskChangedOut | None = Field(default=None, exclude_if=lambda v: v is None)
    # From 2027 (PR 2): the rules give its session no price yet (no tuition, no family rate): "no fee yet" on screen. Left
    # out of the JSON before 2027, for a request with no session, and for one that is not live.
    price_missing: bool | None = Field(default=None, exclude_if=lambda v: v is None)


class CampMinderAidOut(BaseModel):
    """Live camp aid CampMinder posted on this family x session. on_request False: no request holds it (D170's money:
    shown, never counted). session_cm_id 0: CampMinder's lines name no session the dashboard can tell."""

    session_cm_id: int
    amount: float
    posted_on: str | None = None  # the latest line's day, camp time
    on_request: bool


class GapSessionOut(BaseModel):
    """A session Add a Request… may add: enrolled, held by no live request, nameable by a program."""

    session_cm_id: int
    program_key: str
    # This row's own CampMinder money on no request in this session (the camper's: d170_person; a household row's
    # household x session): the Round 1 Add a Request… offers to record (Q5-A).
    campminder_amount: float | None = None
    # OD-19 gap rows: staff marked this gap reviewed (no request needed) and its facts have not changed since, so it is
    # not in Needs a look or Today's count. Add a Request… still works on it. Who and when stamped it ("" / None if not).
    reviewed: bool = False
    reviewed_by: str = ""
    reviewed_at: str | None = None
    # From 2027, per camper (owner 2026-12-09): False on a gap in a bucket no aid form of the row's own covers. It needs
    # no look (its registration amount is only a signal), so What to do, the amber chip and Mark Reviewed leave it be;
    # Add a Request… still offers it. Left out of the JSON when True, so a 2026 gap serializes exactly as before.
    needs_look: bool = Field(default=True, exclude_if=lambda v: v)


# A session's CampMinder registration status, in words, for one a request still stands on that its camper (or a household
# row's household) is no longer enrolled in. "other" is any status the words don't name (none, applied, incomplete, a
# status read with no word), "not_registered" no registration at all: the season read has none for it. "waitlisted" is
# never sent any more (ruling 2: a waitlisted registration is no left session); kept so the vocabulary stays stable.
LeftStatus = Literal["waitlisted", "cancelled", "withdrawn", "dismissed", "other", "not_registered"]


class LeftSessionOut(BaseModel):
    """B3 (owner 2026-12-08): a session a live request still stands on, where the camper is no longer enrolled: "Liam
    cancelled S3 (Mar 2) but its request is still open". `on` is the day its status last changed, camp time; None when
    the season's read has no date (before 2027, or no registration)."""

    session_cm_id: int
    status: LeftStatus
    on: str | None = None
    # The live request standing on the session (the first, in the row's order, when more than one does).
    request_id: str = ""
    # CampMinder cancelled the request's registration (cancellations_by_request, as the household page reads it): it is
    # listed only while the cancellation still needs a reason, and `on` is the cancellation's day.
    campminder_cancelled: bool = False


class FamilyAsksOut(BaseModel):
    """B3: a Family Camp household row's campers' registration amounts (above $0) for one weekend they are enrolled in,
    newest per camper: "both kids entered $1,200", "the kids entered different amounts ($1,200 and $800)"."""

    session_cm_id: int
    amounts: list[float]


class FormIntakeRowOut(BaseModel):
    key: str  # "<household>:<person>"
    household_cm_id: int  # 0: CampMinder links the camper to no household
    household_label: str = ""
    household_tiebreak: str = ""
    person_cm_id: int  # 0: a household (Family Camp) row
    camper_name: str = ""
    filed: bool  # the household filed the aid form (a program answer or income)
    # A registration ask on this row and no aid form for its bucket: the household filed none, or (from 2027,
    # IN-BUCKETS) no form of the person's own files a bucket the ask is for (summer and B*Mitzvah the camper's own row,
    # Family Camp the household's, owner 2026-12-09), and (PR 2) the person has no matched adult aid form response for it.
    registration_only: bool
    # From 2027 (IN-BUCKETS): the buckets (program keys) the row's ask is registration-ask-only for, so a household
    # that filed for another bucket reads "no aid form for <program>". Left out of the JSON when empty, so a 2026 row
    # serializes exactly as before.
    registration_only_programs: list[str] = Field(default_factory=list, exclude_if=lambda v: not v)
    # From 2027, "Not on the form" per bucket (owner 2026-12-09, "each child needs their own form"): the buckets
    # (program keys) the row is enrolled in that no aid form of its own covers. Summer and B*Mitzvah by the camper's own
    # row, Family Camp by the household (a household row's only bucket), adult weekends by the adult's own adult aid
    # form. Left out of the JSON when empty, so a 2026 row serializes exactly as before.
    not_on_form_programs: list[str] = Field(default_factory=list, exclude_if=lambda v: not v)
    # From 2027, "On the family's form" (owner 2026-12-09, "reword the family's form piece"): a camper row enrolled in a
    # Family Camp weekend whose household filed the Family Camp form. Family Camp is the family's, so the cell says so
    # instead of "Not on the form". Left out of the JSON when False, so every other row serializes as before.
    on_family_form: bool = Field(default=False, exclude_if=lambda v: not v)
    answers: list[FormAnswerOut] = Field(default_factory=list)
    registration_ask: RegistrationAskOut | None = None
    enrolled_session_cm_ids: list[int] = Field(default_factory=list)
    # A Family Camp weekend above (or in left_sessions) this adult is registered for only through its Adult Reg session:
    # the weekend -> that session, whose name the line shows ("FC2 Adults"). Left out of the JSON when empty.
    adult_reg_session_cm_ids: dict[int, int] = Field(default_factory=dict, exclude_if=lambda v: not v)
    became: list[BecameOut] = Field(default_factory=list)
    campminder_aid: list[CampMinderAidOut] = Field(default_factory=list)
    why_not: WhyNot | None = None
    why_not_detail: WhyNotDetail | None = None
    gap_sessions: list[GapSessionOut] = Field(default_factory=list)
    can_add: bool = False
    needs_look: bool = False
    look_reasons: list[LookReason] = Field(default_factory=list)
    # B3 (2027 on in practice): left out of the JSON when empty, so a row serializes exactly as before.
    left_sessions: list[LeftSessionOut] = Field(default_factory=list, exclude_if=lambda v: not v)
    family_asks: list[FamilyAsksOut] = Field(default_factory=list, exclude_if=lambda v: not v)
    # Ruling 6: on a camper row, the sessions it is enrolled in that the household's live Family Camp request (person 0)
    # stands on. Empty (and left out of the JSON) on a household row.
    family_request_session_cm_ids: list[int] = Field(default_factory=list, exclude_if=lambda v: not v)


class FormIntakeCountsOut(BaseModel):
    needs_look: int
    registration_only: int
    all: int
    # Adult aid form responses waiting for staff to Link… or Ignore… (PR 2): suggested, registered elsewhere, not
    # registered, unmatched. 0 before 2027.
    to_link: int = 0


# -- The adult aid Google Form (adult-aid form design PR 2) ----------------------------------------------------------


class FormFigureOut(BaseModel):
    """One figure as the response gave it: `value` None when Kindred could not read it (unknown, never 0), with what
    was typed and the note staff see; a clean read has no note."""

    field: str
    value: float | None
    typed: str = ""
    note: str = ""


class FormYesNoOut(BaseModel):
    field: str
    value: bool | None
    note: str = ""


class FormCandidateOut(BaseModel):
    """A person the response could be, with the evidence (PR 1's match_candidates: CampMinder ids and signals)."""

    person_cm_id: int
    household_cm_id: int
    signals: list[str] = Field(default_factory=list)
    session_cm_ids: list[int] = Field(default_factory=list)
    elsewhere: bool = False  # registered for another weekend than the response chose
    # Named, so the Responses to link row says who it may be (PR 3): their name, household and best registration in
    # the sessions the evidence names. Never their birthdate or email: only Link…'s own read carries those.
    camper_name: str = ""
    household_label: str = ""
    registration_status: Literal["", "enrolled", "applied", "waitlisted", "incomplete"] = ""


class LinkCandidateOut(FormCandidateOut):
    """A candidate on Link…'s dialog: as the list names them, plus their CampMinder birthdate and email beside the
    response's own (this read only; the Form intake list never carries them). Someone the "Someone else" search found
    has neither: only their `signals` say what matched."""

    birthdate: str = ""
    email: str = ""
    # Where intake would put the request once linked: one session, two or more staff must choose between (Settle
    # Session…), or none while they are enrolled for no weekend of the response's kind (no request until they are).
    request_session_cm_ids: list[int] = Field(default_factory=list)


class SupersededOut(BaseModel):
    """An earlier response from the same person for the same weekend, replaced by this one (information)."""

    response_id: str
    submitted_at: str
    ask: float | None = None
    total_gross_income: float | None = None
    replaced_at: str = ""  # when the newer response was submitted


class FormResponseRequestOut(BaseModel):
    """The request of a linked response's person that it makes (or would, had another form of theirs not made it), and
    what becomes of it if staff Ignore… the response or link it to someone else (financial_aid_google_form.if_unlinked):
    withdrawn or repriced on an older form of theirs before a decision, kept and flagged after one, unchanged when it
    is priced on another form."""

    request_id: str
    session_cm_id: int  # 0 while the session is unclear
    if_unlinked: Literal["withdrawn", "repriced", "kept", "unchanged"]


class FormResponseOut(BaseModel):
    """One adult aid form response, as the opened Form intake row shows it. Never the respondent email (the
    link-candidates read has it), the typed birthdate, POC, race/ethnicity or gender identity."""

    id: str  # the aid_form_responses record id (Link…, Ignore…)
    response_id: str
    # "<household>:<person>" once linked to a person, and for a deleted response that had one (its row keeps it); ""
    # otherwise.
    row_key: str = ""
    form_source: FormSource = "google_form"
    match_status: FormMatchStatus
    form_status: Literal["live", "deleted"]
    to_link: bool = False
    program_key: str = ""  # family_camp | adult_weekend; "" when the choice is unknown
    program_choice: str = ""
    weekend_session_cm_id: int = 0  # 0: the choice maps to no one weekend
    person_cm_id: int = 0
    household_cm_id: int = 0
    submitted_at: str = ""
    created_at: str = ""
    ask: float | None = None
    figures: list[FormFigureOut] = Field(default_factory=list)
    yes_no: list[FormYesNoOut] = Field(default_factory=list)
    unemployment: bool | None = None
    num_children: int | None = None
    county: str = ""
    special_circumstances: str = ""
    name_typed: str = ""
    signature_typed: str = ""
    agreement_date: str = ""
    match_tier: int = 0
    candidates: list[FormCandidateOut] = Field(default_factory=list)
    superseded_by: str = ""
    superseded: list[SupersededOut] = Field(default_factory=list)
    linked_by: str = ""
    linked_at: str = ""
    ignored_kind: IgnoreKind | Literal[""] = ""
    ignored_reason: str = ""
    ignored_by: str = ""
    ignored_at: str = ""
    look_reasons: list[LookReason] = Field(default_factory=list)
    # A linked response's request, for the opened row's Link to Someone Else… and Ignore…; left out of the JSON for a
    # response no person holds, or that has made no request.
    request: FormResponseRequestOut | None = Field(default=None, exclude_if=lambda v: v is None)


class GoogleFormStatusOut(BaseModel):
    """The season's form as the job last read it: "Last read from Google: 14:20", and a refused or failed pull's
    banner. A failed one's `last_pulled_at` is when it was tried."""

    last_pulled_at: str = ""
    last_pull_status: str = ""
    refused: bool = False
    failed: bool = False  # nothing was read, so nothing changed, and the list is as of an earlier read
    # With `failed`: Google answered, but a question the job needs is missing or on the form twice. Reading again never
    # mends that; someone has to fix the form.
    form_changed: bool = False
    # Read from the status line: how many responses the last pull returned, and (a refused pull) how many live ones
    # were expected. None when the line doesn't say.
    returned: int | None = None
    expected: int | None = None


class FormResponseActionOut(BaseModel):
    """A response after Link… or Ignore…."""

    id: str
    response_id: str
    match_status: FormMatchStatus
    person_cm_id: int = 0
    household_cm_id: int = 0
    linked_by: str = ""
    linked_at: str = ""
    ignored_kind: IgnoreKind | Literal[""] = ""
    ignored_reason: str = ""
    ignored_by: str = ""
    ignored_at: str = ""


class FormChangeReviewedOut(BaseModel):
    request_id: str
    reviewed_by: str
    reviewed_at: str


class IntakeGapReviewIn(BaseModel):
    """Mark Reviewed on a row's gaps (OD-19): the row (household, and person 0 for a Family Camp household row) and the
    enrolled sessions no request holds that staff checked and need no request for."""

    household_cm_id: int = Field(gt=0)
    person_cm_id: int = Field(ge=0)
    session_cm_ids: list[Annotated[int, Field(gt=0)]] = Field(min_length=1, max_length=50)


class IntakeGapReviewOut(BaseModel):
    """What Mark Reviewed (or its undo) on a row's gaps wrote: `written` marks stored, stamped again or deleted (0 when
    nothing changed, with no operation)."""

    year: int
    household_cm_id: int
    person_cm_id: int
    session_cm_ids: list[int]
    written: int
    operation_id: str = ""


class FormResponseLink(BaseModel):
    person_cm_id: int = Field(gt=0)
    reason: str = Field(default="", max_length=2000)


class FormResponseIgnore(BaseModel):
    kind: IgnoreKind
    reason: str = Field(default="", max_length=1000)  # required when kind is "other"


class IntakeSessionOut(BaseModel):
    session_cm_id: int
    name: str
    session_type: str
    program_key: str  # the program whose requests can name it; "" when none
    # The program family its session type belongs to (summer, quest, teen, bmitzvah, family_camp, adult_weekend, ...):
    # Form asked names an answer by it, in the Requests grid's words (At Camp, Quests, Teen Programs).
    program_family: str = ""


class LinkCandidatesOut(BaseModel):
    """Link…'s dialog: the response's identity evidence, the respondent email included (read for this dialog only),
    and its candidates, named."""

    id: str
    response_id: str
    respondent_email: str = ""
    name_typed: str = ""
    birthdate_typed: str = ""
    program_choice: str = ""
    # The response's own candidates, or (with ?q=) the season's registered people the search found.
    candidates: list[LinkCandidateOut] = Field(default_factory=list)
    # The sessions the candidates name: a found person's may be on no Form intake row, so the page can't name it.
    sessions: list[IntakeSessionOut] = Field(default_factory=list)


class FormIntakeResponse(BaseModel):
    year: int
    rows: list[FormIntakeRowOut]
    counts: FormIntakeCountsOut
    sessions: list[IntakeSessionOut]
    grants_waiting_for_camper: int  # "N outside grants wait for a camper → Grants › Needs a camper"
    campminder_aid_on_no_request: float  # every row's amber money: D170's TOTAL for the season
    # CLOSED-SEASONS-DONE: the season is done: nothing needs a look, nothing can be added (CSD-6 opens on All forms).
    season_done: bool = False
    # The adult aid Google Form (PR 2): every response of the season (Responses to link are those with to_link; an
    # ignored one stays here with its reason), and the form's last pull. Empty / None before 2027.
    form_responses: list[FormResponseOut] = Field(default_factory=list)
    google_form: GoogleFormStatusOut | None = None


class FormIntakeSummaryOut(BaseModel):
    """The Requests band link's count (owner Q1-A), the same numbers /forms gives, except that needs_look leaves out a
    row whose only look is a CampMinder cancellation with no reason (owner 2026-12-08: counted once, under Today's
    "Cancelled: give a reason"), as Today's Form intake line does."""

    year: int
    needs_look: int
    registration_only: int
    all: int
    season_done: bool = False  # CLOSED-SEASONS-DONE: as FormIntakeResponse's
    to_link: int = 0  # adult aid form responses to Link… or Ignore… (PR 2)


class AddPrefillOut(BaseModel):
    household_cm_id: int
    person_cm_id: int
    session_cm_id: int  # 0: no session can be told (pick one from gap_sessions; no Round 1 checkbox)
    ask: float  # the posted amount (owner Q4-A)
    round1_campminder: float | None  # the Q5 checkbox's amount; None when no session can be told


class AidOnNoRequestLineOut(BaseModel):
    """Season's D170 line opened in place (owner Q4-A): one Form intake row x session (a camper's own money, or the
    household's: a Family Camp weekend's, or money no one camper can take, which offers no Round 1)."""

    row_key: str  # the Form intake row it is on
    household_cm_id: int
    household_label: str = ""
    household_tiebreak: str = ""
    person_cm_id: int
    camper_name: str = ""
    session_cm_id: int
    pool: str | None  # the session's budget pool; None for a session no program claims (or none told)
    amount: float
    posted_on: str | None = None
    prefill: AddPrefillOut
    can_add: bool
    gap_sessions: list[GapSessionOut] = Field(default_factory=list)


class AidOnNoRequestResponse(BaseModel):
    year: int
    total: float  # = Season's D170 TOTAL (one function computes both)
    families: int
    lines: list[AidOnNoRequestLineOut]
    sessions: list[IntakeSessionOut]
    season_done: bool = False  # CLOSED-SEASONS-DONE: as FormIntakeResponse's (no line offers Add a Request…)


class UnlistedResponse(BaseModel):
    """Find a Camper Not Listed…: enrolled campers on no row, in the row shape so Add a Request… works on them."""

    year: int
    rows: list[FormIntakeRowOut]
    sessions: list[IntakeSessionOut]
