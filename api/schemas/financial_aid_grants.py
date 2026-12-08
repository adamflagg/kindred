"""Grants (campership sub-project 6-core): the grantor directory, the register built from the
CampMinder ledger, camper placements and hand-entered commitments (spec §8.2, D55–D57, D86).

Money is aid dollars, positive, rounded to cents (Decimal half-up, then float for JSON), the
same as the ledger read. Every figure is live: the register has no as-of view in this PR.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from api.schemas.source_family_labels import SourceFamilyLabelled

GrantorKey = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60, pattern=r"^[a-z][a-z0-9_]*$")
]
CoversCanteen = Literal["unknown", "yes", "no"]
_Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
_Text = Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)]
_Note = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]


class GrantorFields(BaseModel):
    """What the grantor directory's writes set. pays_after_camp_aid (D143): the grantor pays whatever the camp's award
    leaves, so its grants never lower the award; it lives on the fund's season terms too (who-pays spec §5), and a
    write sets the current season's. Coverage, canteen, eligibility, contacts and aliases are no longer written
    (who-pays spec §5: not in the new model); the directory still reads them until they are dropped."""

    name: _Name
    pays_after_camp_aid: bool = False


class GrantorCreate(GrantorFields):
    key: GrantorKey
    note: _Note


class GrantorSave(GrantorFields):
    """A whole-record save of an existing grantor; the key never changes."""

    note: _Note


class GrantorRetireIn(BaseModel):
    """Retire or unretire a grantor (owner ruling 2026-10-01): the reason is required and logged."""

    reason: _Note


# --- Money › Funders: funds and their season terms (who-pays spec §5, §9) ------------------------------------------

FundSide = Literal["camp", "outside"]
# Which of the aid form's two "applied or planning to apply" questions a fund answers ('' none): FormAnswer's keys.
AidFormQuestion = Literal["", "one_happy_camper", "synagogue"]
_PoolKey = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
_OptionalNote = Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)]


class FundTermsFields(BaseModel):
    """What a fund is in a season, as staff set it. `reporting_group` is one of the season's budget pools (None: no
    group); only the program families that pool funds under the season's rules are stored. There is no by_request
    here: the camp's own fund is the only by-request fund, and nothing makes another."""

    model_config = ConfigDict(extra="forbid")

    reporting_group: _PoolKey | None = None
    incentive: bool = False
    pays_last: bool = False
    aid_form_question: AidFormQuestion = ""


class FundTermsIn(FundTermsFields):
    """A season's terms edit. `side` None keeps the side; a change needs financial_aid.rules. The note is optional."""

    side: FundSide | None = None
    note: _OptionalNote = ""


class FundIn(BaseModel):
    """A new fund. Its key is made from its name. Its first terms row is written at the base season, so every season
    reads it; `year` is the season whose rules turn the reporting group into program families (the one on screen).
    A camp-side fund needs financial_aid.rules; it is never by request."""

    model_config = ConfigDict(extra="forbid")

    name: _Name
    side: FundSide
    notes: _Text = ""
    year: int = Field(ge=2017, le=2100)
    terms: FundTermsFields
    note: _OptionalNote = ""


class FundSave(BaseModel):
    """A fund's name and staff notes: not season-scoped, so a save reaches every season."""

    model_config = ConfigDict(extra="forbid")

    name: _Name
    notes: _Text = ""
    note: _OptionalNote = ""


class FundStateIn(BaseModel):
    """Archive or restore a fund; the note is optional."""

    model_config = ConfigDict(extra="forbid")

    note: _OptionalNote = ""


class FundTermsOut(BaseModel):
    """A fund's terms as `year` reads them: its own row, else the latest earlier season's (`from_year`).
    `reporting_group` is derived back from the families through the season's rules (None with "several groups" or
    "" in `reporting_group_label`); `needs_group` is an outside fund with no families (who-pays spec §5)."""

    fund_key: str
    year: int
    from_year: int
    side: FundSide
    by_request: bool
    program_families: list[str]
    reporting_group: str | None
    reporting_group_label: str
    needs_group: bool
    incentive: bool
    pays_last: bool
    aid_form_question: AidFormQuestion
    changed_at: str


class FundOut(BaseModel):
    """A fund. `retired_at` "" while in use, when it was archived otherwise. `terms` is the season's on a read or a
    create that names one; None on a save, archive or restore (not season-scoped)."""

    key: str
    name: str
    notes: str
    retired_at: str
    terms: FundTermsOut | None = None


class FundsResponse(BaseModel):
    """Every fund, the camp's own and archived ones included, with its terms for `year`."""

    year: int
    funds: list[FundOut]


class GrantorDescription(SourceFamilyLabelled):
    """One CampMinder description mapped to the grantor, read from aid_sources (D58)."""

    source_id: str
    description_key: str
    description: str
    source_family: str


class GrantorSeasonOut(BaseModel):
    """A grantor's grants in one season (Grants › Grantors' "grants / $ this season")."""

    year: int
    count: int  # its live CampMinder grant lines this season (a line still waiting for its camper included)
    amount: float  # their net, in aid dollars


class GrantorOut(BaseModel):
    key: str
    name: str
    aliases: list[str]
    full_coverage: bool
    covers_canteen: CoversCanteen
    pays_after_camp_aid: bool
    eligibility: str
    contacts: str
    # "" while in use; when it was retired otherwise. A retired grantor is hidden from pickers and the default
    # directory list (GET /grantors?include_retired=true shows it), and kept for history.
    retired_at: str
    descriptions: list[GrantorDescription]
    season: GrantorSeasonOut | None = None  # set on every grantor when GET /grantors is asked ?year=; None otherwise


class GrantorsResponse(BaseModel):
    grantors: list[GrantorOut]


# --- the register read (one aggregate for Grants, D21 / spec §10) -----------------------

CamperBasis = Literal["ledger", "placed", "sole_camper", "commitment", "household", "none"]
WaitingReason = Literal["not_posted", "posted_then_reversed", "possible_match", "camper_cancelled"]


# Slice 3 ask 10: why a share lowers a round of its request, or why it lowers none.
ShareOffsetOut = Literal[
    "round", "after_offer", "not_offset_program", "not_received", "pays_after_camp_aid", "incentive", "not_priced"
]


class RequestShareOut(BaseModel):
    """One aid request a grant sits on, and the grant's share of it. On GET /grants/{year} (slice 3 ask 10) it also
    names the round of that request the rules count the share in: offsets "round" with `round` 1 (known by Round 1's
    decision) or 2 (known after it, and only where the rules make an appeal subtract grants: D139), and `round_amount`
    that round's amount now (its decided amount while open, the amount it locked once posted, D43/D152; None while held
    or undecided, or before Round 2 exists). Otherwise `offsets` says why no round counts it: after_offer (known after
    Round 1 posted and no appeal subtracts grants, or known after the appeal: the offer stands, D43),
    not_offset_program, not_received (the rules count received grants only), pays_after_camp_aid (D143), incentive
    (D88), not_priced (the request can't be priced now). None on reads that don't price the season (Today, the
    household page, and GET /grants/{year}?offsets=false)."""

    request_id: str
    amount: float
    offsets: ShareOffsetOut | None = None
    round: int | None = None
    round_amount: float | None = None


class GrantRowOut(SourceFamilyLabelled):
    """One register row: a CampMinder grant line (live or reversed), or an open commitment not yet
    posted. person_cm_id 0 = needs a camper, except camper_basis "household": a household
    program's grant (Family Camp), which needs none; and a line in a household that never applied,
    which stays at household level (D126). camper_basis "sole_camper" = tied by rule to that
    household's one camper the grant can pay for (D142), not placed by a person. counts = a live
    grant with a confirmed camper (or a household target), or an open commitment whose camper
    hasn't cancelled; whether it reduces an award is the rules' call (offset_programs, incentive
    modes). requests = the aid requests it sits on; [] = didn't apply."""

    kind: Literal["ledger", "commitment"]
    transaction_cm_id: int
    commitment_id: str
    household_cm_id: int
    family_name: str
    person_cm_id: int
    camper_name: str
    camper_basis: CamperBasis
    session_cm_id: int
    session_name: str
    # The row's session's CampMinder session_type ("" with no session): the short form's key (kit/sessionShort).
    session_type: str = ""
    program_family: str
    # The season's rules label for program_family (programs.<key>.label), as the summary and the Ledger name it.
    # "" for a key the rules don't name, a row with no program, and reads that load no rules.
    program_label: str = ""
    grantor_key: str
    grantor_name: str
    description: str
    source_family: str
    funder_type: str
    amount: float
    recorded_on: str
    is_reversed: bool
    reversal_date: str
    cancelled: bool
    counts: bool
    fulfils_commitment_id: str
    requests: list[RequestShareOut]
    # Slice 3 ask 9: a commitment row's own committed date (YYYY-MM-DD; recorded_on already holds it there) and its
    # stored note, so the edit form opens on what is stored (PUT replaces the whole record). "" on a ledger line,
    # which is not a commitment, even one that fulfils a commitment.
    committed_on: str = ""
    commitment_note: str = ""
    # Ruling D (owner 10-06): on GET /grants/{year}, the family as the household page names its household
    # (household_labels: as a household with no camper on the page), and its muted tie-breaker ("" unless another household in the read reads the same). "" on reads that don't name
    # families so (Today, the household page) and on a row with no household.
    label: str = ""
    label_tiebreak: str = ""


class CamperSuggestionOut(BaseModel):
    person_cm_id: int
    camper_name: str
    session_cm_id: int
    program_family: str
    program_label: str = ""  # as GrantRowOut.program_label
    basis: Literal["commitment", "attribution"]
    method: str
    commitment_id: str
    amount_matches: bool


class CandidateSessionOut(BaseModel):
    session_cm_id: int
    name: str
    session_type: str


class CamperCandidateOut(BaseModel):
    """sessions = the ones the candidate is actively enrolled in this season that the grant could pay
    for (a camper program its source's group allows), so the Another Camper editor can name the one it
    lowers. [] = none to pick from."""

    person_cm_id: int
    name: str
    sessions: list[CandidateSessionOut] = []


class NeedsCamperOut(BaseModel):
    grant: GrantRowOut
    household_applied: bool
    suggestion: CamperSuggestionOut | None
    candidates: list[CamperCandidateOut]


class UnmappedDescriptionOut(BaseModel):
    """A grant description (outside or incentive) with live lines this season and no grantor
    (opens Money › Sources). An incentive description names a grantor too: an incentive's grantor is a grant."""

    source_id: str
    description_key: str
    description: str
    lines: int
    amount: float


class WaitingCommitmentOut(BaseModel):
    """A commitment still counting on its own, and why. transaction_cm_id is the line that shows it
    (0 when there is none): a reversal of its grant, or a line that may be it."""

    grant: GrantRowOut
    days_waiting: int
    reason: WaitingReason
    transaction_cm_id: int


class ExpectedOut(BaseModel):
    """D56: never a grant, never counted."""

    household_cm_id: int
    family_name: str
    kind: Literal["one_happy_camper", "synagogue"]
    person_cm_ids: list[int]
    camper_names: list[str]
    display_name: str | None = None  # read 10: the one active grantor carrying the kind; None: generic words


class GrantsResponse(BaseModel):
    """Grants' one aggregate read: the register, the three needs-attention groups and Expected.
    Family level, for financial_aid.view (D57); development gets aggregates from Reports."""

    year: int
    grants: list[GrantRowOut]
    needs_camper: list[NeedsCamperOut]
    unmapped: list[UnmappedDescriptionOut]
    waiting: list[WaitingCommitmentOut]
    expected: list[ExpectedOut]
    # CLOSED-SEASONS-DONE: the season is done, so the register offers no commitment write (the server refuses them).
    season_done: bool = False


# --- placing a camper (casework) --------------------------------------------------------------


class PlacementIn(BaseModel):
    transaction_cm_id: int = Field(gt=0)
    person_cm_id: int = Field(gt=0)
    session_cm_id: int | None = Field(default=None, gt=0)


class PlaceGrantsIn(BaseModel):
    """Confirms the camper (and optionally the session) of grant lines: one, or a class in bulk
    (D16). One logged operation, all or nothing (Decision 11). The note is optional (a
    confirmation, like a tick; Decision 12). 500 placements is 1,000 batch requests, inside one
    atomic batch."""

    placements: list[PlacementIn] = Field(min_length=1, max_length=500)
    note: _Text = ""

    @model_validator(mode="after")
    def _each_line_once(self) -> PlaceGrantsIn:
        ids = [p.transaction_cm_id for p in self.placements]
        if len(ids) != len(set(ids)):
            raise ValueError("each CampMinder line may appear once per placement")
        return self


class PlaceGrantsOut(BaseModel):
    year: int
    placed: int
    unchanged: int
    operation_id: str | None


# --- hand-entered commitments (casework; D55: only for a grant committed but not yet posted) ---


class CommitmentIn(BaseModel):
    """A whole commitment (create and save take the same body). The camper is required: the
    caseworker enters the commitment because they know who it's for. The session is optional; the
    program family comes from the camper's enrollments."""

    grantor_key: GrantorKey
    household_cm_id: int = Field(gt=0)
    person_cm_id: int = Field(gt=0)
    session_cm_id: int | None = Field(default=None, gt=0)
    amount: Decimal = Field(gt=0, max_digits=9, decimal_places=2)
    committed_on: date
    note: _Text = ""


class WithdrawIn(BaseModel):
    reason: _Note


class CommitmentOut(BaseModel):
    id: str
    year: int
    grantor_key: str
    household_cm_id: int
    person_cm_id: int
    session_cm_id: int
    program_family: str
    amount: float
    committed_on: str
    status: Literal["open", "withdrawn"]
    withdrawn_at: str
    note: str
