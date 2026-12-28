"""Slice 1's reads (clean spec §12.2 "Slice 1's own reads"; §3.5, §4.8, §6.4): the definitions
registry, the jump-box index and Today. The household page is api/schemas/financial_aid_household_page.py.

Money is aid dollars, positive, rounded to cents (Decimal half-up, then float for JSON), as in the
decisions, grants and ledger reads. None is "nothing there"; 0 is a real zero (D74). Counts of work
(Today) carry no basis word and no definition (D20).
"""

from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field

# --- the definitions registry (§4.8, D20) ---------------------------------------------------------


class DefinitionNoteOut(BaseModel):
    """One numbered note: a signed meaning (§5), the camp's name filled in, numbered from 1 on its surface."""

    key: str
    n: int
    term: str  # the lead words the text opens with (`<term>:`), set bold on the page (design language §12)
    text: str
    also_bold: list[str] = Field(default_factory=list)  # more terms the page sets bold in `text` (empty: none)


class DefinitionsResponse(BaseModel):
    surface: str
    notes: list[DefinitionNoteOut]


# --- the jump box's index (§3.5, D13, D27) ---------------------------------------------------------


class JumpIndexPerson(BaseModel):
    """A camper (with a request, a posting or a commitment in the household), a parent its records name, or a
    requester: the person who filed the aid form for a camper here (they may live in ANOTHER household, which is
    the point: searching their name finds this one). A parent or requester has no CampMinder id here: None."""

    person_cm_id: int | None
    name: str  # "" when a camper isn't in this season's persons: the id still finds the household
    role: Literal["camper", "parent", "requester"]


class JumpIndexHousehold(BaseModel):
    """One household with aid activity this season: an application, a request or a payer share, a posting
    (live or reversed) or a grant commitment. The browser matches the family name, a person's name or either
    CampMinder id, and Enter opens /aid/households/:household_cm_id."""

    household_cm_id: int
    family_name: str
    people: list[JumpIndexPerson]


class JumpIndexResponse(BaseModel):
    year: int
    households: list[JumpIndexHousehold]


# --- Today (§6.4, D24) --------------------------------------------------------------------------------

TodayKey = Literal[
    # casework (financial_aid.casework)
    "needs_offer",
    "holds",
    "waiting_on_family",
    "not_reconciled",
    "to_reverse",
    "session_not_settled",
    # PR 3 (spec 71 §2.4): Requests › Form intake's Needs a look rows, while there are any
    "form_intake",
    "duplicates",
    "cancel_reason",
    "to_place",
    "grants",
    "late_outside_grant",
    # Owner ruling 2026-12-16: a posted award that the request's outside grants now take past the cost; the registrar
    # lowers it in CampMinder by just the extra (listed; the row's `lower_award` to-do)
    "lower_award",
    # Owner ruling 2026-12-21: a full-cost partner's grant on a camper who cancelled; the registrar refunds the
    # partner by Oct 30 of the season (listed; the row's `refund_grant` to-do)
    "refund_grant",
    # Spec A v2: a match recorded after Round 1 posted, still owed its own offer (listed; also a Needs an offer reason)
    "late_match",
    # N12 (spec A v2): a camper with an outside One Happy Camper grant and the camp's match both (the match priced, the
    # grant's offset left out)
    "ohc_both",
    # finance (financial_aid.rules)
    "pending_approval",
    "rules_sections",
    "sources",
    "intake",
    "equity_field_never_true",
    # development (financial_aid.grantors or .summary), spec 2026-10-10 §5.1; who-pays spec §6 (PR 3)
    "needs_decision",
    "needs_group",
]
TodayItemKind = Literal["requests", "grants", "sections", "descriptions", "fields", "lines", "funders", "campers"]


class TodayReasonOut(BaseModel):
    """One reason inside a line ("income conflict 3 · payer shares 1"): a hold code, a round (r1, r2, r3),
    a confirmation state, a grant's reason, a rules section or a description's state. `label` is the equity
    criterion's name on an equity_field_never_true reason (the code is a yes/no field); None on every other reason."""

    code: str
    families: int | None
    items: int
    label: str | None = None


class TodayNextUpOut(BaseModel):
    """One household Today's home page names on a queue line (spec 2026-10-10 §5.5): the household once, at its oldest
    request on the line. `days` is on the line's own clock (Needs an offer: since asked, or for Round 1 since the later
    of the aid deadline and the day the request came in; Waiting on the family: since posted; Pending approval: since
    keyed for approval) and None on a line that has no clock, or before Round 1's starts. Casework and finance only:
    the development section never carries one (§9.4)."""

    household_cm_id: int
    # Owner ruling 18: as the Requests grid names the request: the camper's full name for a camper request, the
    # household label (with `tiebreak`) only for a household-level (Family Camp) request, whose camper_name is "".
    label: str
    tiebreak: str = ""
    days: int | None = None
    camper_name: str = ""
    session_name: str = ""
    session_type: str = ""
    round: int | None = None
    ask: float | None = None


class TodayLineOut(BaseModel):
    """One queue's dense line: "5 fam · 7 req", its reasons inline, and Open › to the view that lists
    exactly these rows. `families` is None where a line has no family (rules sections, descriptions).
    A line that is no Requests view (late_outside_grant, intake) names its `request_ids`.
    Reasons need not sum to `items`: a request Not reconciled on two payer shares counts once in items and
    under each share's state."""

    key: TodayKey
    families: int | None
    items: int
    item_kind: TodayItemKind
    reasons: list[TodayReasonOut] = Field(default_factory=list)
    amount: float | None = None  # pending_approval: the keyed amounts awaiting finance (D79)
    oldest_days: int | None = None  # needs_offer, waiting_on_family, pending_approval: days on the line's clock (§5.2)
    over_14_days: int | None = None  # waiting_on_family: requests waiting more than 14 days
    largest_gap: float | None = None  # not_reconciled: the largest short or over, in dollars (positive)
    request_ids: list[str] = Field(default_factory=list)  # what Open › shows, for a line that is no view
    skipped: str = ""  # to_place: why To place has nothing this season (before 2027, SP11 Decision 12); else ""
    overdue: bool = (
        False  # past the line's TODAY_OVERDUE_DAYS threshold (spec 2026-10-10 §5.2); never on a line without one
    )
    due_soon: bool = False  # refund_grant, from Oct 1 to its Oct 30 deadline: ranked right after the overdue lines
    overdue_after_days: int | None = None  # the line's TODAY_OVERDUE_DAYS threshold; None on a line without one
    next_up: list[TodayNextUpOut] = Field(default_factory=list)  # oldest first, at most NEXT_UP_CAP households
    # needs_offer, waiting_on_family, pending_approval: every household on the line in next_up's order, by cm id, which
    # is the order Start Queue Walk steps through. Empty on every other line; never on a development line (§9.4).
    walk_order: list[int] = Field(default_factory=list)
    names: list[str] = Field(
        default_factory=list
    )  # development lines: the funders or descriptions it counts, by name; no family data (§9.4)
    # development lines: where each name opens in Money › Funders, in `names` order: "funder:<grantor key>" or
    # "row:<aid_sources id>" ("" for a name with nowhere of its own to open; audit X5)
    links: list[str] = Field(default_factory=list)


class TodayFlagsOut(BaseModel):
    """The registrar hero's chips (owner ruling 17): the strip flags, which can sit on top of any stage, each the
    strip's own count (every row whose `queues` name it, as Requests lists it)."""

    not_reconciled: int
    duplicates: int
    session_not_settled: int
    to_reverse: int
    cancel_reason: int


class TodayStagesOut(BaseModel):
    """The registrar hero's one bar (spec 2026-10-10 §4.1, owner ruling 17): every live request once, by its own Stage
    (row_stage, the latest round), in the bar's order. Needs an offer (also a Round 3 ask not yet decided), Pending
    approval, Waiting on the family, On hold (latest round held) and Accepted (also a refused Round 3 appeal: the family
    keeps the grant it accepted). A cancelled or withdrawn request, or one with no round, is not live and is on no
    segment. For requests moving through the normal stages a segment matches its strip list."""

    needs_offer: int
    pending_approval: int
    waiting_on_family: int
    on_hold: int
    accepted: int
    flags: TodayFlagsOut
    families: int  # households with a live request
    live: int  # the bar's total: requests not cancelled or withdrawn
    offered: int  # pending approval + waiting on the family + accepted (the headline's numerator)
    # CLOSED-SEASONS-DONE (CSD-4): a done season's requests, each once (Stage "Closed"). On no segment and not live,
    # so the bar is empty; the one stone "Closed N" chip says the requests are still there. 0 for an open season.
    closed: int = 0


class WeekPointOut(BaseModel):
    week_of: date
    posted: float  # cumulative posted camp money by the end of that week, as the budget's Posted counts it


class WeekFigureOut(BaseModel):
    """One figure: this week (Monday through today) against the same weekdays of last week."""

    key: str
    label: str
    value: float
    previous: float
    unit: Literal["count", "dollars"]
    title: str = ""  # a native title saying what the figure counts, where its label alone does not
    note: str = ""  # a short muted word after the figure, in place of a change ("4 req": You approved's requests)
    # Owner ruling 20: nothing can be counted (Posted in CM on a season whose posts carry no post date). The card shows
    # "—" with `title` saying why, and no change; value and previous are 0 and mean nothing.
    blank: bool = False


class SeasonClosingOut(BaseModel):
    """Decide walk #50 (PA-3319-4; owner 12-08): the season that closes on `closes_on` still has money rows to
    reconcile. `rows`: its requests in To reverse or Not reconciled, each once; the two counts are each view's own (a
    request in both is in each). Sent only Sept 15 through Oct 14, and only when `rows` is above 0. The season still
    closes on schedule and nothing is deleted."""

    year: int
    closes_on: date
    rows: int
    not_reconciled: int
    to_reverse: int


class LastSeasonRefundsOut(BaseModel):
    """Owner ruling 2026-12-21: the season before still owes full-cost partners a refund (its `refund_grant` line). The
    dashboard's season moves on Oct 15 and the refund is due Oct 30, so from Oct 15 the new season's Today says so,
    until none is owed or that season closes. `requests` and `amount`: that line's items and total."""

    year: int
    refund_by: date
    requests: int
    amount: float
    overdue: bool


class TodayResponse(BaseModel):
    """Today's sections follow the user's permissions: casework None without financial_aid.casework,
    finance None without financial_aid.rules, development None without financial_aid.grantors or .summary.
    stages: casework, finance or view callers (the hero bar); None for a development-only caller.
    posted_by_week: finance only (Committed by week); built from the priced rows the budget counts, so its last
    point is the budget's Posted.
    posted_this_week: finance only (This week's "Posted in CM"), from the same rows, by posted_on.
    posts_undated: finance only (owner ruling 20): the season has posted rounds and not one carries a post date (the
    2026 reproduced load), so Committed by week is not drawn (posted_by_week is empty) and Posted in CM is blank."""

    year: int
    casework: list[TodayLineOut] | None
    finance: list[TodayLineOut] | None
    stages: TodayStagesOut | None = None
    development: list[TodayLineOut] | None = None
    posted_by_week: list[WeekPointOut] | None = None
    posted_this_week: WeekFigureOut | None = None
    posts_undated: bool | None = None
    # CLOSED-SEASONS-DONE: the season is done, so nothing waits (every line is 0) and its requests read Closed.
    season_done: bool = False
    # As Statistics': False for a season through 2025. With no request in Kindred either, `stages` counts 0 of what
    # nobody recorded. True for a development-only caller, whose season isn't read.
    awards_recorded: bool = True
    # Decide walk #50: casework callers, on the closing season or the one after, from Sept 15 until it closes.
    season_closing: SeasonClosingOut | None = None
    # Casework callers, on the season after one that still owes refunds, from Oct 15 of that season's year.
    last_season_refunds: LastSeasonRefundsOut | None = None


class HouseholdMatchOut(BaseModel):
    """One household the Add-a-link picker can name (owner F3 #27; §6.3 †): its CampMinder id and name, the people on
    its record this season, the family keys it is linked under (aid_household_links, excluded rows left out), and the
    other households those keys join."""

    household_cm_id: int
    family_name: str
    people: list[str]
    family_keys: list[str]
    linked_household_cm_ids: list[int]


class HouseholdSearchResponse(BaseModel):
    year: int
    matches: list[HouseholdMatchOut]  # by family name, then id; at most MAX_MATCHES
    truncated: bool  # more households matched than are listed: type more of the name


# --- Today: This week (spec 2026-10-10 §8) ---------------------------------------------------------------

WeekFeedKind = Literal["posted", "accepted", "approved", "grant", "overdue", "funder", "section"]


class WeekFeedOut(BaseModel):
    """One feed item, built only from data the caller may see. Development's carry no household (§9.4)."""

    kind: WeekFeedKind
    at: datetime
    # True when the item has a day and no hour (a family going overdue): `at` is then that day's camp midnight, only so
    # the feed can be sorted, and is never read as a time. A real event at midnight stays False.
    day_only: bool = False
    words: str
    # The words within `words` that are the link, bold (the household, the funder or the rules section, audit R23);
    # "" when nothing on the line is a link.
    name: str = ""
    household_cm_id: int | None = None
    href_kind: Literal["household", "funders", "rules", "none"] = "none"


class TodayWeekResponse(BaseModel):
    """Sections follow the caller's permissions, as TodayResponse's do."""

    year: int
    week_of: date
    registrar: list[WeekFigureOut] | None = None
    finance: list[WeekFigureOut] | None = None
    development: list[WeekFigureOut] | None = None
    feed: list[WeekFeedOut]
