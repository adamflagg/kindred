"""The household page's one aggregate read (clean spec §6.3, D8, D26, D32, D50, D77, D127; §10's
household aggregate). Request rows are the Requests grid's own rows (GridRowOut), built by the same
code, so the page and the grid never disagree.

Money is aid dollars, positive, rounded to cents (Decimal half-up, then float for JSON), as in the
decisions, grants and ledger reads. None is "nothing there"; 0 is a real zero (D74). The basis words
are decided and posted (D20, D59); no field is named "awarded" (§5.6). A receipt's trace is the
calculator's own TraceStep: its Decimal values travel as JSON strings, live and locked alike.
"""

from __future__ import annotations

from datetime import date, datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

from api.schemas.financial_aid import AidPostingLine, HouseholdLinkRow
from api.schemas.financial_aid_decisions import ConfirmationStatusOut, GridRowOut
from api.schemas.financial_aid_form_intake import RequestAdditionOut
from api.schemas.financial_aid_grants import ExpectedOut, GrantRowOut
from api.schemas.financial_aid_intake import AnswerOut, FlagOut, PayerShareStatus
from bunking.financial_aid.calculator.result import TraceStep


class ConfirmationStateOut(BaseModel):
    """How many requests (or payer shares, on a household card) are in one confirmation state, and their
    summed gap (in CampMinder minus what the server expects there: negative is short). "posted · 1 short $210" (D77, D59)."""

    status: ConfirmationStatusOut
    count: int
    gap: float


class HouseholdMoneyOut(BaseModel):
    """A household card's money line (D32 as amended by D59): this household's payer share of the decided
    and of the posted money on the page's requests, and its share's confirmation."""

    decided: float | None
    posted: float | None
    in_campminder: float | None
    states: list[ConfirmationStateOut]


class HouseholdAdultOut(BaseModel):
    """One adult CampMinder names for a household: a relative of the aid cohort's campers whom CampMinder lists as
    the household's First (role 1) or Second (role 2) Principal, synced nightly. `name` is the preferred (else first)
    name and the last name. `role_label` is "Adult 1" / "Adult 2" (the role says nothing about how the adult is
    related to the camper); no screen draws it (the owner ruled roles shown nowhere), so it is API-only.
    `is_guardian` is CampMinder's guardian flag for a camper on the aid cohort."""

    cm_id: int
    name: str
    role: int
    role_label: str
    is_guardian: bool
    # Owner ruling OD-08 = (a): when CampMinder stopped returning this adult's persons record, the PocketBase date the
    # nightly stamped, as stored ("Not in CM since <date>"); "" while live. A mark only: nothing on the
    # page is filtered by it.
    retired_at: str = ""


class HouseholdCardOut(BaseModel):
    """One household with a financial stake (D26). `chip` is D32's 1 · 2 · 3, the opened household first.
    `adults` are the adults CampMinder names for it (`adults_by_role`: its principals, Adult 1 then Adult 2); with
    none, the parents its campers' records name, or, with no camper on the page (a second payer), its own members: its
    adults (aged 21+) by name, then the parents their records name (owner N11). `emails` come from its campers or
    members; `request_ids` the page's requests it pays a share of or applied for.

    `label` is how the page names the household (owner, 2026-10-05): its adults' names alone ("Liam & Olivia Becker",
    one shared surname said once), else its mailing title. `label_tiebreak` is "" unless another household on the page
    (a card, a link row or a duplicate waiting) has the same label: then its city, when that tells them apart, else "#"
    and its CampMinder household id, shown muted after the label."""

    household_cm_id: int
    chip: int
    family_name: str
    # O3 (owner 2026-10-04, late): the chip's short name, "Johnson" / "Johnson & Garcia" (family_label,
    # bunking/households/family_name.py); the full family_name when no camper on the page carries a surname. Its
    # children are the ones on the household's aid requests, enrolled yet or not (kindred#3007, owner 2026-12-17).
    # P3 (owner 2026-10-05): a household with no campers takes the surnames of the adults CampMinder names for it
    # (Adult 1 first), else of its adult members (aged 21+).
    # Defaulted only so older fixtures still type-check.
    short_name: str = ""
    adults: list[str]
    phone: str
    emails: list[str]
    city: str
    # D32: the county holding most of the billing ZIP's land (Census ZCTA-to-county, Decision 8a); None when unknown.
    county: str | None = None
    money: HouseholdMoneyOut
    request_ids: list[str]
    # Defaulted only so older fixtures still type-check; the page always fills them.
    adults_by_role: list[HouseholdAdultOut] = Field(default_factory=list)
    label: str = ""
    label_tiebreak: str = ""
    # Owner ruling OD-08 = (a): when CampMinder stopped returning the household (its households row for the season), the
    # PocketBase date the nightly stamped, as stored ("Not in CM since <date>"); "" while live. A mark
    # only: nothing on the page is filtered by it.
    retired_at: str = ""


class HouseholdTotalsOut(BaseModel):
    """The band's five figures (D77): cost − {camp} aid (decided) − grants = family's share, then Posted with
    its confirmation folded into its label. Over the page's included requests (live, not cancelled).
    family_share is None until every included request has a cost and a decided total, and never below 0."""

    cost: float | None
    decided: float | None
    grants: float | None  # None with no included request
    family_share: float | None
    posted: float | None
    states: list[ConfirmationStateOut]
    # ⚠38 (b), owner ruling 2026-10-01: the band shows grants APPLIED, so cost − aid (decided) − grants applied = family's
    # share, except when a request's aid alone exceeds its cost (OD-36 = B, owner 2026-12-08): its share stays floored at
    # 0, so the band then falls short of the equation by Σ(aid − cost) of those requests, and `aid_over_cost` carries
    # that sum so the band can say so. What grants paid beyond a request's
    # owed amount is its own line. `grants` stays the counted grants (the Grants table's money). Both None whenever
    # family_share is (Decision 1).
    grants_applied: float | None = None
    grants_beyond_owed: float | None = None
    # OD-36 = B: Σ max(0, aid − cost) over the included requests whose aid alone passes their cost; 0 when none, None
    # whenever family_share is.
    aid_over_cost: float | None = None
    # Read 12 (Decision 2, ⚠): an included request has a round whose amount isn't decided yet (held, not decided,
    # pending approval), so "aid, decided" is a partial sum: the band labels it "aid, decided so far".
    decided_partial: bool = False
    # CS-5: the extra amount of a full-cost award type that sits inside the included requests' awards (part of the camp's
    # award, never a grant beyond what was owed), and the label of the type it belongs to. None when no included
    # request is marked with one.
    award_extra: float | None = None
    award_extra_label: str | None = None


class ShareLineOut(BaseModel):
    """One payer of a request: the share table's row, or the one money line when there is one payer (D32).
    `chip` 0 means the payer is outside the page's scope: it has no household card."""

    household_cm_id: int
    chip: int
    share_pct: float
    decided: float | None
    posted: float | None
    in_campminder: float | None
    status: ConfirmationStatusOut | None
    # What `in_campminder` is read against, so short or over is in_campminder less this, never less `posted`: a round
    # CampMinder already holds counts here before tonight's tick posts it. The share's own part of the request's
    # confirmation, or the request's whole figure for one payer; None while `status` is. Defaulted only so older
    # fixtures still type-check.
    expected: float | None = None


class ReceiptLabelOut(BaseModel):
    """What the receipt's label says (§4.7; D43, D52, D67): live ("live · rules 2027 v3"), or locked at a
    round's lock ("rules 2027 v3 · locked Mar 9 by <name>'s Posted tick"), or reproduced from the repaired
    2026 sheet. The screen writes the words; these are the facts. A name is the Kindred user's display name,
    None for the ledger's own tick or a person Kindred has no name for."""

    kind: Literal["live", "locked", "reproduced"]
    season: int
    rules_version: int
    locked_on: date | None
    lock_source: Literal["tick", "ledger", "placement"] | None
    ticked_by_name: str | None
    decided_by_name: str | None  # a staff-decided Round 3 amount: who decided it (finance once approved)


class ReceiptOut(BaseModel):
    """One round's receipt (D33, D34, §6.5): the calculator's own trace. A posted round's is the snapshot
    stored at its lock; an unposted round's is live, the request priced now."""

    round: int
    trace: list[TraceStep]
    label: ReceiptLabelOut


class DuplicateWaitingOut(BaseModel):
    """A possible duplicate waiting on a request: a `duplicate_pending` request in the season, on any household's page,
    whose `duplicate_of` is that request. Named so the active request's card can offer "Keep the Other Request…" and
    link to it: its camper and session, and its household as the page names households (`label`, and `label_tiebreak`
    when another household on the page reads the same)."""

    request_id: str
    household_cm_id: int
    camper_name: str
    session_name: str
    label: str
    label_tiebreak: str


class HouseholdRequestOut(BaseModel):
    row: GridRowOut
    ask: AnswerOut | None  # the Round 1 ask with its corrections beside the original (main spec §9.3)
    payer_share_status: PayerShareStatus
    shares: list[ShareLineOut]
    receipts: list[ReceiptOut]
    grants: float = 0.0  # the request's counted grants (band_grants_by_request)
    # ⚠38 (b): min(grants, max(0, cost − decided)), what of them the family owed; None until the request has a cost and
    # a decided total, and on a request outside the band (D77's included).
    grants_applied: float | None = None
    grants_beyond_owed: float | None = None  # grants − grants_applied
    # Every duplicate_pending request in the season, on any household, whose duplicate_of is this request, by household
    # then request id. Defaulted only so older fixtures still type-check; the page always fills it.
    duplicates_waiting: list[DuplicateWaitingOut] = Field(default_factory=list)
    # PR 3: the addition behind an added or rule-made request (who added it, why, Mark Reviewed, the posted rounds
    # Remove… pre-checks); None for a request the aid form made. Built as Form intake's Became builds it.
    addition: RequestAdditionOut | None = None
    # Adult aid form PR 3 (GF-2 = B): a request priced by its own adult aid form response carries that answer set, so
    # Income shows one labelled set per form. "" / None / "" for every request the household application prices.
    answers_source: Literal["", "google_form"] = ""
    own_answers: list[AnswerOut] | None = None
    form_submitted_at: str = ""
    # Owner ruling OD-08 = (a): when CampMinder stopped returning the request's camper (row.person_cm_id), the
    # PocketBase date the nightly stamped, as stored ("Not in CM since <date>"); "" while live, and for a
    # household-level request with no camper. A mark only: nothing on the page is filtered by it.
    camper_retired_at: str = ""


class FormPersonOut(BaseModel):
    """A person who owns an income form on the page, named so a "Use <name>'s Form" button reads as a person."""

    person_cm_id: int
    first_name: str
    last_name: str
    # Owner ruling OD-08 = (a): when CampMinder stopped returning this person, the PocketBase date the nightly stamped,
    # as stored ("Not in CM since <date>"); "" while live. A mark only: nothing on the page is filtered by
    # it.
    retired_at: str = ""


class IncomeOut(BaseModel):
    """One application's household income: every answer with corrections beside the original, the free-text
    answers (special circumstances) and the application's flags (main spec §9.3)."""

    household_cm_id: int
    status: str
    answers: list[AnswerOut]
    notes: dict[str, str]
    flags: list[FlagOut]
    # Every person whose form this application holds (its members and each conflict variant's holders), by
    # person_cm_id, named from persons for the year; one with no persons row is left out and the client falls back.
    form_people: list[FormPersonOut]


class HistoryEntryOut(BaseModel):
    """One aid_change_log row about the page's requests, applications, corrections, commitments or links
    (main spec §14.4); intake's own rows carry the actor system:intake. The screen writes the line (D49).

    One entry is not a log row: a household card's household that CampMinder stopped returning (owner ruling OD-08 =
    (a)) adds a system line, "Household no longer in CampMinder", at its `retired_at`, in time order among the rest:
    action "retired", entity "households", entity_id the household's CampMinder id, actor "system:campminder",
    request_id None, reason and operation_id "", before and after None."""

    at: datetime
    action: str
    entity: str
    entity_id: str
    request_id: str | None
    actor: str
    reason: str
    operation_id: str
    before: dict[str, Any] | None
    after: dict[str, Any] | None


class HouseholdGrantRowOut(GrantRowOut):
    """A register row as the household page shows it, with whether the band counted it."""

    holds_offer: bool = Field(
        default=False,
        description="CS-30: an outside ledger line, not reversed and not pays-last, on no one: a line the "
        "grant_not_attached hold waits on (from 2027). The hold banner sends staff to place it on this page.",
    )

    in_band: bool = Field(
        description="True when the household band counts this grant (same rule as the band: it counts, its "
        "funder is outside, and it sits on at least one included request, i.e. live and not cancelled, so a "
        "grant on a withdrawn or duplicate request is left out). The band counts per request share: a grant split "
        "over an included and an excluded request reads true, and only its share on the included request is in "
        "the band"
    )
    # Owner ruling OD-08 = (a): when CampMinder stopped returning the row's camper (person_cm_id), the PocketBase date
    # the nightly stamped, as stored ("Not in CM since <date>"); "" while live, and for a row naming no
    # camper. Named camper_ so it never reads as the grant's own state (a grantor has a retired_at too). A mark only:
    # nothing on the page is filtered by it.
    camper_retired_at: str = ""


class HouseholdPageLinkOut(HouseholdLinkRow):
    """A Linked households row (owner ruling 2026-10-04, late): the link, plus the household named as a card names
    it (HouseholdCardOut's family_name, adults, adults_by_role, label, label_tiebreak and city), so it reads as a family
    and not a number. A household in
    the page's scope reads exactly as its card; one outside it takes its adults from its own members.
    Defaulted only so older clients' fixtures still type-check; the page always fills them."""

    family_name: str = ""
    adults: list[str] = Field(default_factory=list)
    city: str = ""
    adults_by_role: list[HouseholdAdultOut] = Field(default_factory=list)
    label: str = ""
    label_tiebreak: str = ""
    # Owner ruling OD-08 = (a): when CampMinder stopped returning the linked household (its households row for the
    # season), the PocketBase date the nightly stamped, as stored ("Not in CM since <date>"); "" while
    # live. A mark only: nothing on the page is filtered by it.
    retired_at: str = ""


class MatchFundOut(BaseModel):
    """A fund staff can record the camp's match against this season: its key and the name staff read."""

    key: str
    name: str


class AwardTypeChoiceOut(BaseModel):
    """An award type staff can mark a request with this season (CS-5): a Round 1 full-cost type of the approved rules.
    Everything here is the rules' data, never a literal."""

    key: str
    label: str
    extra_amount: float
    allows_appeal: bool
    counts_toward_budget: bool


class HouseholdPageResponse(BaseModel):
    year: int
    household_cm_id: int
    rules_version: int | None
    households: list[HouseholdCardOut]
    totals: HouseholdTotalsOut
    requests: list[HouseholdRequestOut]
    incomes: list[IncomeOut]
    grants: list[HouseholdGrantRowOut]
    expected: list[ExpectedOut]
    postings: list[AidPostingLine]
    links: list[HouseholdPageLinkOut]
    history: list[HistoryEntryOut]
    override_reasons: list[str] = Field(
        default_factory=list
    )  # Decision 6: what the cost-override and headcount forms offer
    # The season's match funds (camp side, not by request), from data: what the match form offers. Empty: no form.
    match_funds: list[MatchFundOut] = Field(default_factory=list)
    # CS-5: the approved rules' Round 1 full-cost award types, what Award Type… offers. Empty: the button draws nothing.
    award_types: list[AwardTypeChoiceOut] = Field(default_factory=list)
    # CLOSED-SEASONS-DONE: the season is done, so the request cards draw read-only and the server refuses writes.
    season_done: bool = False
