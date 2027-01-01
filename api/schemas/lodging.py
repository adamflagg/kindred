"""Pydantic models for the weekend lodging surface.

Responses first, then the write layer at the bottom. Every write model targets
the DRAFT grain -- lodging_assignments belongs to the ingest and stays
admin-only, so nothing declared here can reach it. `lodging_merges` and its
draft twin no longer exist: 1500000134 collapsed the `unit` / `merge` /
`merge_draft` placement targets into one multi-valued `units` relation and
deleted both collections outright.

Medical narrative: HouseholdMedicalResponse is the ONLY model here that
carries narrative medical text, and it is reachable from exactly one endpoint,
which is gated on `bunking.manage` -- the same permission every OTHER gated
endpoint on its router uses (kindred#2312 retargeted it from the now-removed
Permission.LODGING_PHI, and kindred#2398 stopped calling that a PHI boundary
-- there is one permission here, not two). Not every endpoint on that router
is gated: `/sessions`, `/summary`, `/roster` and the household journey are
open to any authenticated user, which is the point -- a thing here is either
behind `bunking.manage` or it is not. On `/roster` the notes families and
staff wrote are behind it, and the rest is not. Every other model exposes booleans
derived from PRESENCE of a value, never its content (spec §5).

Vocabularies below mirror the Go ingest's, not a second set invented here. The
share gate and the NEAR/WITH/similar-ages modes are derived by
pocketbase/sync/lodging_requests.go into typed columns; this surface renames
nothing on the way through, so a value means the same thing on both sides of
the wire.
"""

from typing import Literal, Self

from pydantic import BaseModel, Field, field_validator, model_validator

from api.schemas.jotform import JotformActionResult

# The ONE import from the service layer, and it is a vocabulary rather than
# behaviour: `lodging_rules` is the pure-rules module (no I/O, no PocketBase,
# no FastAPI) and it owns the free-text source registry, so the family/staff
# split is declared once and cannot drift from the registry that assigns it.
from api.services.lodging_rules import RequestTextAuthorship

# The narrative columns on family_camp_medical. Named here so the boundary test
# can assert on them rather than on a hand-maintained list.
#
# This list is kept identical to `narrativeColumns` in
# pocketbase/sync/lodging_medical_narrative_test.go, and a test asserts that. Go's list keeps
# the narrative out of exports and logs; this one keeps it out of API payloads.
# A column registered in only one is screened on one side and served on the
# other.
MEDICAL_NARRATIVE_FIELD_NAMES: frozenset[str] = frozenset(
    {
        "cpap_info",
        "physician_info",
        "special_needs_info",
        "allergy_info",
        "dietary_info",
        "additional_info",
        "bathroom_explain",
        "accommodation_explain",
    }
)

# The five structured gate answers on family_camp_medical (kindred#2542).
#
# Kept SEPARATE from MEDICAL_NARRATIVE_FIELD_NAMES above: a gate is one of
# "yes" / "no" / "", not a disclosure sentence, and kindred#2409 spent a PR
# making that vocabulary accurate. They carry the same protection under their
# own name -- kept out of every roster payload here, out of every export by
# `gateColumns` in pocketbase/sync/lodging_medical_narrative_test.go, and a
# test asserts the two lists are identical.
MEDICAL_GATE_FIELD_NAMES: frozenset[str] = frozenset(
    {
        "allergy_gate",
        "dietary_gate",
        "special_needs_gate",
        "physician_gate",
        "cpap_gate",
    }
)

# A household's answer to one medical gate question.
#
# THREE STATES. "unknown" is this layer's rendering of the column's empty
# string: the household never reached the question. It is never coerced into
# "no" -- in 2026, about a quarter of households never answered the allergy
# gate, and telling staff a family declined a question they were
# never shown is a different claim from the truth. Same shape, and the same
# reason, as SharePreference below.
MedicalGate = Literal["yes", "no", "unknown"]

# The 3-state gate, straight from family_camp_registrations.share_cabin_gate.
# "unknown" is this layer's rendering of the column's empty string: nobody
# answered. It is never coerced into permission to pair.
SharePreference = Literal["no_share", "maybe_mutual", "yes_share", "unknown"]

# NEAR is proximity (satisfied by map distance); WITH is co-housing (satisfied
# by sharing a slot). "similar_ages" is a REFINEMENT of "with", never standalone
# -- the option it comes from begins "Share a cabin WITH", and what makes it
# different is that the partner is unnamed, so staff may pair these households
# with each other.
ProximityKind = Literal["near", "with", "similar_ages"]

# The RESOLVED verdict the board places on, from
# family_camp_registrations.share_eligibility. Not the same question as
# SharePreference above: that is the registration answer alone, while this
# resolves it against the later Family Camp information form, which staff treat
# as authoritative.
#
#   open     -- staff may match with any other open party
#   named    -- only with the partner the household named, if mutual
#   declined -- answered, and the answer was no
#   unknown  -- silent on BOTH forms; places as no-share, but is a different
#               fact from declining and must never be rendered as one
#   not_asked -- an Adult Reg own card: that form asks no share question, so
#                there is no answer to judge (never a decline, never a warning)
ShareEligibility = Literal["open", "named", "declined", "unknown", "not_asked"]

# Which form produced the eligibility above. "registration" means the
# authoritative form's share question was unanswered and the verdict fell back
# to the registration gate, so it is PROVISIONAL -- the surface should be able
# to say so rather than presenting a fallback as settled.
ShareEligibilitySource = Literal["form", "registration", "none"]

PartyGrain = Literal["household", "person"]
EffectiveBathroom = Literal["unknown", "none", "private", "shared"]

# The UNIT half of "may two families sleep here", from
# lodging_units.shareability (1500000145, kindred#2026). Distinct from
# SharePreference / ShareEligibility above, which are the HOUSEHOLD half:
# whether a family is willing to share. Both must be true before two parties
# may be put in one space, and the unit's half had no column until #2026.
#
# "unknown" is this layer's rendering of the column's empty string, exactly as
# EffectiveBathroom renders its own. A select rather than a bool because three
# states are real and collapsing them loses the one that matters: unrecorded is
# neither permission to double-book nor a ruling that one family only may go
# here. It is never coerced into either.
Shareability = Literal["unknown", "shareable", "single_party"]

# How much of a slot carries one amenity, resolved over its LEAF descendants
# (kindred#1912). Three grains rather than a bool because both boolean
# policies fall out of it for free -- `OR == != "none"`, `AND == == "all"` --
# and because what SOME means differs per criterion: for step-free, some is
# worse than none, since a building advertising two step-free rooms out of ten
# invites the placement that lands in one of the other eight. (That grain is
# graded from `is_accessible`, NOT `has_ramp` -- kindred#2327 reversed
# kindred#2502 on the owner's ruling that the concept is "what is in fact
# accessible". Safe because `is_accessible` is a STRICT SUBSET of
# `has_ramp = 'yes'`, so the swap can only narrow a ramp assessment, never
# contradict one. The measurement behind that lives in ONE place:
# `docs/reference/lodging-registry.md` § "Step-free grades from
# `is_accessible`".)
#
# "unknown" is the EMPTY AGGREGATION -- a slot with no active leaf has nothing
# to say -- exactly as EffectiveBathroom and Shareability spell their own. It
# is NOT "nobody has reconfirmed this cabin": kindred#2526 took `is_confirmed`
# out of the arithmetic, and a recorded value is now read at face value. See
# `amenity_coverage`.
AmenityCoverage = Literal["all", "some", "none", "unknown"]

# The registry's own ramp assessment, mirrored from the `has_ramp` select added
# by migration 1500000131. THREE values plus blank, and the blank is the
# load-bearing one: it means NOT ASSESSED, which is neither "yes" nor "no" --
# most production rows, because `has_ramp` is editable NOWHERE in the
# product and never was.
#
# ⚠️ PROVENANCE ONLY SINCE kindred#2327. Nothing grades from it: step-free is
# `is_accessible`'s question now (see `AmenityCoverage` above). The column is
# KEPT rather than migrated away because the repo forbids a destructive
# migration over real staff assessments, and these are what staff reconcile
# the divergent rows against. Read it as a record of what somebody
# looked at, never as a verdict -- it is a STRING, so `"no"` is truthy.
RampAssessment = Literal["", "yes", "no", "partial"]

# The STAFF-OWNED weekend status, from lodging_session_status (1500000142).
# Unlike every other vocabulary in this module it mirrors no Go ingest, because
# there is no ingest: CampMinder's Sessions API has no status concept at all,
# so a cancelled weekend cannot be derived from synced data (kindred#2092).
#
# Two values by decision (owner, 2026-08-07), so widening later -- "closed for
# registration", say -- is a value addition rather than a bool-to-select
# migration. "active" is the DEFAULT rather than a stored fact: the migration
# seeds nothing and absence of a row means active.
WeekendSessionStatus = Literal["active", "cancelled"]


class WeekendSessionSummary(BaseModel):
    """One family or adult weekend."""

    session_id: str  # PocketBase record id, used to key follow-up queries
    session_cm_id: int  # CampMinder id — the stable cross-year identity
    name: str
    session_type: str  # "family" | "adult"
    start_date: str = ""
    end_date: str = ""
    sort_order: int = 0
    # Staff-owned; nothing in the sync layer writes or clears it. A cancelled
    # weekend is BADGED, NOT HIDDEN — it still holds lodging rows the sync
    # deliberately cannot clean up (1500000124), and deep links to it must keep
    # resolving, so neither /sessions nor /summary filters on this.
    status: WeekendSessionStatus = "active"
    # CampMinder's session GenderID is 1 (Male) -- kindred#2859: Men's Weekend
    # has no nursing infants, so its Unplaced popout drops "Child under 2".
    # Only Male is published: GenderID 0 is Female AND the stored default for
    # an unset number, so a "female" flag could not tell the two apart.
    male_only: bool = False
    # When the nightly sync found CampMinder no longer returns this weekend (OD-08), or ""
    # when it is live. The list keeps a retired weekend so its link and every sibling's slug
    # hold; the frontend hides it only in the weekend switcher.
    retired_at: str = ""

    # When CampMinder was last read for THIS weekend, RFC3339, or "" when that
    # cannot be answered (kindred#2617).
    #
    # PER WEEKEND, not per job. `household_custom_values_family_camp` -- the
    # last CampMinder READ of the Refresh Housing chain, and so the job that
    # dates the answers rather than the transform that rewrites them -- can run
    # scoped to one weekend, and the sync-status payload keeps one slot per
    # job. So the last run of that job is frequently a run that covered a
    # different weekend, and this is resolved from `sync_runs` history instead:
    # the most recent successful run that was unscoped OR scoped to this
    # weekend.
    #
    # "" IS A REAL ANSWER and it means WITHHOLD. A weekend whose only runs
    # belong to other weekends has no attributable time, and a neighbour's is
    # not an approximation of it. Each weekend is dated by the job that covers
    # it: family weekends by the household pass, adult weekends by the PERSON
    # pass, which covers adult-program attendees since kindred#2760.
    housing_synced_at: str = ""


class WeekendSessionListResponse(BaseModel):
    year: int
    sessions: list[WeekendSessionSummary] = Field(default_factory=list)


class WriteInCover(BaseModel):
    """The write-in that covers a space, wherever in the tree it was recorded.

    A write-in names ONE unit, but it is a fact about a physical space, and a
    building's space contains its rooms'. The board draws whichever level the
    tree currently resolves to (`drawn_units`), and merging or splitting moves
    that level under staff's feet -- so a write-in recorded on a merged
    building went silent the moment somebody split it back to rooms, and one
    recorded on a room said nothing on the building's card after a merge. Both
    left the same hole: a family could be dropped into a space somebody is
    already sleeping in.

    Resolved on READ, never cascaded on write. A row per leaf would duplicate
    one fact across rows that then drift -- clear one room and the others still
    close the space -- and would strand orphans behind a re-merge. There is
    still exactly one `lodging_write_ins` row (kindred#2382 moved occupancy off
    `lodging_availability`, which now answers only the staff<->family role);
    this says which units it covers, and `unit_id` is the row it belongs to, so
    a card that inherited the write-in can still clear it at the source rather
    than dead-ending.
    """

    # The unit the row actually names -- NOT necessarily the unit carrying this
    # cover. `unit_id` is what a clear must target; the code and name are what
    # the card says when the write-in came from somewhere else.
    unit_id: str = ""
    unit_code: str = ""
    unit_name: str = ""
    occupant_name: str = ""
    note: str = ""
    # How many people the row is for, or None when nobody recorded a count.
    #
    # `None` is *occupies wholesale* -- never "zero people" -- the column's
    # `min: 1` forbids zero, and the em dash the card has always drawn is
    # exactly this state. `write_in_demand` (api/services/lodging_rules.py) is
    # the one place that reading turns into arithmetic.
    party_size: int | None = None
    # WHICH DIRECTION this cover reached the unit from, resolved by
    # `write_in_covers` at the moment it walks the tree.
    #
    # PUBLISHED rather than left to the client, and that is the point: an
    # ancestor and a descendant take a card's beds differently (an ancestor
    # takes the whole card; a descendant takes its own room's), and
    # `writeInEntries` can only tell own from not-own by comparing codes. A
    # second walk on the client is a second answer to "who is in this space".
    relation: Literal["own", "ancestor", "descendant"] = "own"
    # The EFFECTIVE capacity of the unit the row NAMES -- a whole-house total
    # on a container, `sleeps` on a leaf, None when nobody measured it.
    #
    # 0, not the raw figure, when the row's own unit is RETIRED (kindred#2540
    # fix-round FINDING 5). `_effective_sleeps` filters `is_active` only
    # inside a container's sum over its leaves -- a leaf looked up directly
    # still returns its raw `sleeps` -- so an unclamped retired source would
    # consume beds its own container's capacity never counted. The cover
    # itself still names the room; only the beds it claims are zeroed.
    #
    # PUBLISHED because a descendant cover consumes ITS OWN room's beds, and
    # the one surface that has to know cannot look it up: `MapUnitPopover`
    # never receives the full registry -- its own `units` prop is documented as
    # "only a cluster's members… cannot answer the question alone". Threading
    # the registry in was rejected there deliberately. The server already
    # computes this while resolving availability, so publishing it removes a
    # client-side registry walk rather than adding a field for its own sake.
    #
    # THE SERVER READS THIS FIELD BACK, not a second `capacity_by_code`
    # lookup (`_resolve_family_availability`'s per-load capacity) -- the two
    # used to be independent derivations that were merely equal; the retired-
    # unit clamp above is what would make them diverge if the server kept
    # re-deriving its own answer instead of reading the one it just published.
    unit_sleeps: int | None = None
    # kindred#2759 follow-up: the Jotform filing(s) linked to this write-in,
    # as the adult card's bunking request. Only for a `bunking.manage` caller
    # on an adult weekend; None otherwise and on every unlinked write-in.
    bunking_request: BunkingRequestSummary | None = None
    # The row's link key. Server-side only: it joins the row to its filings
    # and never reaches the wire.
    write_in_key: str = Field(default="", exclude=True)


class PushRowPayload(BaseModel):
    """One classified write-in row, as `preview_push` reports it (kindred#2477).

    A wire rendering of `lodging_rules.PushRow`, field-for-field -- the row's
    MEANING lives on that frozen dataclass and this is not a second opinion of
    it, only the shape that crosses the API boundary.
    """

    unit_id: str
    unit_code: str
    unit_name: str
    occupant_name: str
    note: str = ""
    # `None` is *occupies wholesale, never zero* -- the same #2540 reading
    # `WriteInCover.party_size` carries above. A live row with no count
    # against a draft row that recorded one is a genuine difference, and
    # `PushRow.tuple_key()` treats it as such rather than coercing it to 0.
    party_size: int | None = None
    sleeps: int | None = None
    # kindred#2759 follow-up: the row's Jotform write-in link ("" for none --
    # every Family Camp row), so the push deck can show a link that differs
    # between the two sides, and the linked filing's bunking request (adult
    # weekends only; None otherwise) for the row's mark.
    write_in_key: str = ""
    bunking_request: BunkingRequestSummary | None = None


class PushBuildingReport(BaseModel):
    """One building's live-vs-draft write-ins, and the RULED verdict for it.

    `cls` is `classify_push`'s own word (`api/services/lodging_rules.py`),
    computed server-side and PUBLISHED rather than re-derived: inside a
    scenario the client never reads `lodging_write_ins` at all -- the roster
    replaces those rows with the draft twin -- so it has nothing to diff
    against and no TS mirror of the classifier exists on purpose.
    """

    key: str
    label: str
    cls: Literal["add", "match", "conflict", "remove"]
    live: list[PushRowPayload] = Field(default_factory=list)
    draft: list[PushRowPayload] = Field(default_factory=list)


class PushPreviewResponse(BaseModel):
    """The report half of kindred#2477's write-in push queue.

    `digest` fingerprints `buildings` (`push_digest`), and it is not a fact
    about the request -- it is a fact about what this preview SAW. The client
    echoes it back unchanged when it actually pushes; a mismatch means the
    live board or the scenario moved between the preview and the push, and
    the push refuses with a fresh report rather than applying decisions made
    against one that is no longer true.
    """

    year: int
    session_cm_id: int
    scenario: str
    digest: str
    buildings: list[PushBuildingReport] = Field(default_factory=list)


class PushExecuteRequest(BaseModel):
    """Apply a scenario's write-ins onto the live board (kindred#2477).

    `digest` is `PushPreviewResponse.digest`, ECHOED BACK unchanged --
    `execute_push` refuses with a fresh report the moment it disagrees, which
    means the board or the scenario moved between the review and this call.

    `decisions` names a verdict ONLY for the buildings that need one: a
    `conflict` chooses `"live"` (keep the live occupant) or `"scenario"`
    (replace with the draft's rows); a `remove` chooses `"keep"` (leave it on
    the board) or `"remove"`. The two verdict pairs are NOT interchangeable --
    `execute_push` only ever checks a `conflict` decision against `"scenario"`
    and a `remove` decision against `"remove"`, treating anything else
    (including a value from the other class's pair) as the no-op side. An
    `add` or a `match` building needs no entry -- there is nothing to decide.
    The RULED block rule (owner, 2026-08-22) is that a missing decision on a
    building that needs one refuses the whole push rather than defaulting to
    the no-op side; see `PushDecisionsIncompleteError`.
    """

    year: int
    session_cm_id: int = Field(gt=0)
    scenario: str = Field(min_length=1)
    digest: str
    decisions: dict[str, Literal["live", "scenario", "keep", "remove"]] = Field(default_factory=dict)


class PushExecuteResponse(BaseModel):
    """What the push actually did.

    `push_id` is the `lodging_write_in_pushes` row's id -- the ledger entry
    Unpush will replay -- and is `""` on a no-op, when nothing needed to move
    and no ledger row was written at all.
    """

    push_id: str = ""
    added: int = 0
    removed: int = 0
    replaced: int = 0
    kept: int = 0
    matched: int = 0
    no_op: bool = False


class UnpushResponse(BaseModel):
    """What `unpush` actually did (kindred#2477 Task 5).

    `restored` is how many removed rows came back; `deleted` is how many
    added rows were taken back off the live board -- the mirror image of
    `PushExecuteResponse.added` / `.removed`, one field per direction the
    ledger's `changes` replay moves a row.
    """

    push_id: str = ""
    restored: int = 0
    deleted: int = 0


class ComparePartyReport(BaseModel):
    """One enrolled family's scenario-vs-CampMinder verdict (kindred#2478 §5).

    A wire rendering of `lodging_rules.ComparePartyVerdict`. `cls` is
    `classify_push`'s own four-word vocabulary (§5.3) -- the SAME words the
    write-in half of this modal already uses, one grain over -- and
    `both_unassigned` splits one of its members for the overview counts rather
    than widening it to five.

    THERE IS NO JOIN KEY ON THE WIRE, deliberately. The client derives it with
    `partyKey()` (frontend/src/components/weekend/partyKey.ts), which is the
    one definition of party identity on that side; publishing a second one
    from here is how four surfaces drifted into two variants last time.
    `household_cm_id`/`person_cm_id` are BOTH always present and the unused
    one is 0, exactly as `RosterParty` publishes them, so `partyKey` reads
    this row the same way it reads a roster row.

    `*_unit_label` is the roster's ALREADY-BUILT label for each side -- a
    merged slot's name included -- so the modal never rebuilds a name from
    codes and shows staff something the board does not. `*_unit_codes` is the
    placement itself: THE UNITS THAT SIDE NAMED, at the level it named them.

    ⚠️ NOT what the predicate compared, and the difference is deliberate.
    `_placement_verdict` compares the ROOMS each side occupies, expanding a
    container to the rooms beneath it -- otherwise a house and its complete room
    set, which are the same space spelled at the two grains the mirror and the
    board are written in, read as `Different cabin`. These codes stay
    un-expanded because the modal NAMES the placement from them and the board
    is the authority on that name: publishing the rooms would rename a card
    staff are looking at.
    """

    grain: PartyGrain
    household_cm_id: int = 0
    person_cm_id: int = 0
    display_name: str = ""
    cls: Literal["add", "match", "conflict", "remove"]
    # TRUE only where `cls` is "match": both sides agree this party has no
    # cabin yet. Counted apart from a placed match (§5.4) because
    # placed-identically and both-unassigned are two different
    # kinds of agreement, and one green number over the pair hides a barely
    # worked scenario.
    both_unassigned: bool = False
    # The party's enrolled children, so the modal can NAME a family the way the
    # board does -- `FamilyCard`'s bold line is the children's run, with
    # `display_name` (CampMinder's mailing title) only the fallback beneath it.
    # Published here rather than derived client-side because `compare_placements`
    # is a placement predicate and has no roster row to hand; the SERVICE
    # attaches these from the roster it already read. Empty for a party with no
    # children, which is the signal the client falls back on.
    children: list[PartyChild] = Field(default_factory=list)
    scenario_unit_label: str = ""
    scenario_unit_codes: list[str] = Field(default_factory=list)
    mirror_unit_label: str = ""
    mirror_unit_codes: list[str] = Field(default_factory=list)


class ScenarioCompareCounts(BaseModel):
    """The overview (kindred#2478 §5.4). FIVE numbers over four verdicts.

    `match` is PLACED-IDENTICALLY ONLY. `both_unassigned` is the other half of
    the same verdict, and the split is the ruling -- summing the two back
    together in a caller undoes it.
    """

    match: int = 0
    both_unassigned: int = 0
    conflict: int = 0
    add: int = 0
    remove: int = 0


class ScenarioCompareResponse(BaseModel):
    """A scenario against the CampMinder mirror, for one family-camp weekend
    (kindred#2478 §5).

    REPORT-ONLY, and the payload says so by what it does not carry: no digest
    to echo, no decision handle, nothing a client could post back. Owner
    ruling §5.6 -- two of the four verdicts cannot be actioned at all, because
    acting on `remove` means writing TOWARD the mirror and
    `api/services/lodging_write_service.py` forbids that outright; acting is
    gated on the promote/publish decision, which is its own issue.

    `write_ins` is `preview_push`'s own output, unaltered (§5.4). The write-in
    half of this screen and the Push Write-Ins review screen run the same
    classifier over the same rows, so they can never disagree.
    """

    year: int
    session_cm_id: int
    scenario: str
    session_name: str = ""
    counts: ScenarioCompareCounts = Field(default_factory=ScenarioCompareCounts)
    parties: list[ComparePartyReport] = Field(default_factory=list)
    write_ins: list[PushBuildingReport] = Field(default_factory=list)
    # WHEN THE MIRROR THIS REPORT WAS BUILT FROM WAS LAST REFRESHED --
    # `lodging_assignments`' own last successful run, RFC3339, "" for never.
    #
    # It rides on the payload rather than being fetched alongside it because
    # §5.4 makes the age this screen's honesty mechanism: "without the age on
    # screen, staff read a stale diff as a live one." A browser asking
    # `/api/custom/sync/status` separately gets an answer from a different
    # instant -- that read polls every 3 s during a sync and refetches on
    # window focus, while the comparison does neither -- so a transform
    # landing with the modal open walked the footer forward under a diff built
    # from the rows before it. The one guard the design rests on was the one
    # thing that could overstate freshness.
    #
    # `compare_scenario` reads it BEFORE the mirror roster, which is what
    # makes the remaining error one-directional: the age can name a run at or
    # before the rows, never after them, so "anything staff changed since then
    # is not here yet" stays true.
    mirror_synced_at: str = ""


class UnitBeds(BaseModel):
    """One kind of bed in a unit and how many: ``{"type": "twin_bunk", "count": 6}``.

    ``type`` is a plain string on purpose. The vocabulary is
    ``frontend/src/types/beds.ts``, which skips a type it does not know; a
    Literal here would turn a new bed type into a failed roster.
    """

    type: str
    count: int


class LodgingUnitSummary(BaseModel):
    """One row of the lodging registry, as the roster sees it."""

    unit_id: str
    code: str
    name: str
    area_code: str = ""
    area_name: str = ""
    # The Manage screen's area rank (kindred#2076), read straight off
    # `lodging_areas.sort_order` -- the board keys its area order off this,
    # not off the area name. 0 for a unit with no expanded area, same
    # treatment `area_code`/`area_name` already give that case.
    area_sort_order: int = 0
    # None means UNKNOWN. PocketBase stores an unset number as 0, so the
    # service maps 0 -> None here; never render "sleeps 0".
    sleeps: int | None = None
    # The registry's own bed list for THIS ROW (kindred#2858), in recorded
    # order. DISPLAY ONLY: `sleeps` stays the one capacity number. A combined
    # house's rooms are folded in by the reader, as they are for `sleeps`.
    # Empty means nobody recorded any.
    beds: list[UnitBeds] = Field(default_factory=list)
    bathroom: EffectiveBathroom = "unknown"
    bathroom_group: str = ""
    near_bathhouse: bool = False
    has_power: bool = False
    # The SAME question `has_power` answers, asked of the rooms a slot
    # actually contains rather than of the row (kindred#1912). Additive, never
    # a replacement: `has_power` is still the registry's own fact, and the
    # amenity strip on the card renders that. This is what a drop is judged
    # against, because a container's flags describe the container -- most of
    # the 2026 family-pool containers record `has_power = 0` while
    # every leaf beneath them has power.
    #
    # Defaults to "unknown" rather than "none" for the same reason
    # `amenity_coverage` never returns "none" on missing evidence: a payload
    # built without the resolution pass must not claim an unmet need.
    power_coverage: AmenityCoverage = "unknown"
    has_ac: bool = False
    # The AC twin of `power_coverage`, resolved over the same leaf walk and
    # defaulting to "unknown" for the same reason: a payload built without
    # the resolution pass must not claim an absent amenity. About half the
    # production containers record `has_ac = 0` with AC-bearing rooms, so
    # merging a house hid a mark both its rooms carry.
    #
    # DISPLAY ONLY. Air conditioning has no demand glyph -- ruled on no 2026
    # housing narrative mentioning it, where many name a bathroom -- so this
    # exists to keep the amenity strip honest, not to grade a need.
    ac_coverage: AmenityCoverage = "unknown"
    has_fridge: bool = False
    # NARROWS `has_fridge` -- it can never contradict its parent, so a consumer
    # reading only `has_fridge` stays correct (the registry's own contract,
    # pocketbase/lodging/registry.go). Published because A SHARED FRIDGE IS A
    # FRIDGE (owner ruling, kindred#2224): it satisfies a fridge need outright
    # and reads `fits`, never `partial`. Whether the sharedness is SURFACED on
    # a card is a display question and belongs to kindred#2072; this is only
    # the fact.
    has_shared_fridge: bool = False
    # The fridge twin of `power_coverage`, resolved over the same leaf walk and
    # defaulting to "unknown" for the same reason: a payload built without the
    # resolution pass must not claim an unmet need. A minority of production
    # units carry `has_fridge`, some of those also carry `has_shared_fridge`,
    # and none carries shared without the parent.
    fridge_coverage: AmenityCoverage = "unknown"
    has_heat: bool = False
    # The heat twin of `power_coverage`, resolved over the same leaf walk and
    # defaulting to "unknown" for the same reason: a payload built without the
    # resolution pass must not claim an absent amenity. Owner ruling
    # 2026-08-17: the icon set counts heat and AC as TWO marks, not one
    # combined "temperature control" -- `has_ac` is a strict subset of
    # `has_heat` on the 2026 snapshot (some rooms have both, some heat alone,
    # none AC alone), so a heat-or-AC fold would hide the
    # rooms that are heated but not cooled.
    #
    # DISPLAY ONLY, exactly like `ac_coverage`. The card reads it as of
    # kindred#2646: `LodgingUnitCard.tsx` draws a `Flame` mark on presence
    # (`!== 'none' && !== 'unknown'`), matching this row's PRESENCE grammar
    # rather than fridge's precedent -- there was no shipped heat icon on any
    # surface to align with, so this was the first one rather than a copy.
    heat_coverage: AmenityCoverage = "unknown"
    is_weatherized: bool = False
    # The weatherized twin of `power_coverage`, resolved over the same leaf
    # walk and defaulting to "unknown" for the same reason. Most
    # production units are weatherized; those that are not are containers
    # and leaves, with every container's non-weatherized leaves
    # recursively confirmed, and no container holds a mix -- so `some` is
    # reachable through this walk in principle but does not occur today.
    #
    # DISPLAY ONLY. The ruled TREATMENT is a NEGATED mark (a struck-through
    # icon, kindred#2327 ruling 2026-08-18) rather than a positive one, and
    # the card draws it as of kindred#2646: `LodgingUnitCard.tsx` uses
    # `CloudOff` -- struck through by the glyph itself -- on the AND-policy's
    # complement (`!== 'all' && !== 'unknown'`), the opposite polarity from
    # every positive mark in the row, because this one asserts an absence.
    weatherized_coverage: AmenityCoverage = "unknown"
    # The registry's own RAMP assessment for THIS ROW. ⚠️ PROVENANCE, NOT A
    # VERDICT (kindred#2327) -- nothing grades from it, on any surface. Kept in
    # the payload because it is the record of the cabins staff walked, and
    # because a `has_ramp = 'yes'` row that is not accessible is the exact
    # divergence staff reconcile at leisure. Blank means NOT ASSESSED (most
    # production rows) and is never coerced to "no"; it is a STRING, so
    # `'no'` is truthy and a boolean read of it inverts the cabins
    # assessed as having no ramp.
    has_ramp: RampAssessment = ""
    # THE STEP-FREE GRADE, and the fourth twin of `power_coverage` --
    # `AmenityCoverage`, resolved over the same leaf walk, defaulting to
    # "unknown" for the same reason: a payload built without the resolution
    # pass must not claim an unmet need.
    #
    # ⚠️ GRADED FROM `is_accessible` BELOW, NOT FROM `has_ramp` ABOVE, AND THAT
    # REVERSES kindred#2502 DELIBERATELY. Owner ruling 2026-08-30: *"we just
    # need to know what is in fact accessible."* Safe because `is_accessible`
    # is a STRICT SUBSET of `has_ramp = 'yes'`, so it can only narrow a ramp
    # assessment, never promise access one denies; the measurement is
    # single-sourced in `docs/reference/lodging-registry.md` § "Step-free grades
    # from `is_accessible`". The five-grade `RampCoverage` vocabulary went too:
    # `partial` has no bool to sit in ("a qualified ramp means no", owner
    # 2026-08-27) and `unknown` is now only the empty aggregation, because a
    # bool cannot be unanswered.
    #
    # THE NAME IS HISTORICAL. Renaming the wire field to `step_free_coverage`
    # is a separable mechanical change and is deliberately not bundled here.
    ramp_coverage: AmenityCoverage = "unknown"
    # THE COLUMN STEP-FREE IS GRADED FROM. It is `AMENITY_FLAGS` entry 6 on the
    # admin confirm form, so unlike `has_ramp` it was genuinely answered for
    # every unit -- which is why the blank-means-unassessed problem does not
    # follow it across. Published raw beside its resolution exactly as
    # `has_power` and `has_fridge` are; `ramp_coverage` is what a drop is
    # judged against, because this row's own flag carries the container trap.
    is_accessible: bool = False
    is_confirmed: bool = False
    is_active: bool = False
    # A building/grouping row. Present in the payload so the map and board
    # can draw the building. Whether it COUNTS is no longer this flag's
    # answer: a container resolved combined (see `is_combined`) is the one
    # space the board draws. Its own `sleeps` is a DELTA over its rooms, not
    # a whole-house total (owner ruling, kindred#2041) -- the drawn total is
    # its own `sleeps` PLUS every leaf beneath it. `drawn_units` is the one
    # predicate for which units get a card, and `_build_counts` reads it --
    # never filter on `is_container` alone.
    is_container: bool = False
    # The parent container's CODE, not its record id — the board keys on code,
    # and code is the cross-year identity thread. "" means no parent.
    parent_code: str = ""
    # The RESOLVED draw level for the requested scenario, through THREE tiers,
    # highest first: this scenario's own `lodging_slot_merges` row, else the
    # WEEKEND-LEVEL row (`scenario == ""`, 1500000140) that the CampMinder
    # mirror shows and every scenario inherits, else the unit's
    # `default_combined`. `resolve_combined` is the one implementation of that
    # order; this field is only ever its output.
    #
    # Absence at a tier means NO ROW there and falls through — never False.
    # False is "draw the children", the pre-feature behaviour, so an unruled
    # unit can never hide its rooms.
    is_combined: bool = False
    # The unit's ROLE: whether it is planning inventory at all. Carried a
    # "default" name until 1500000136, which implied an override -- and the
    # override is a rare per-weekend exception rather than the point.
    inventory_class: str = ""
    # Whether more than one party may sleep here at once. READ from the
    # registry, never re-derived on this side: the rule lives in exactly two
    # places (1500000145's backfill and `classifyShareability` in
    # pocketbase/lodging/registry.go), and a third copy here is how a surface
    # comes to disagree with the column it is rendering.
    #
    # Compared AT THE LEVEL THE ASSIGNMENT WAS MADE (owner ruling, 2026-08-07),
    # never always resolved down to leaves: two households on one container is
    # a legitimate share, because they occupy different rooms beneath it and
    # CampMinder has no sub-room concept for every building. Measured over
    # 2022-2025, resolving down instead would raise dozens of false alarms.
    shareability: Shareability = "unknown"
    # THE staff<->family ROLE, AND NOTHING ELSE, since kindred#2382 finished
    # splitting the boolean's two questions apart. This is `lodging_availability`
    # for this unit this weekend: True is "a staff cabin opened to families",
    # False is "closed by role", and None means there is no row, so the unit's
    # standing `inventory_class` decides. None and False are different answers
    # and must not be flattened into one.
    #
    # IT DOES NOT ANSWER "IS SOMEBODY IN IT". That is `write_ins` below, read
    # from `lodging_write_ins` / `_draft`. Until PR 4 of kindred#2382 an
    # occupancy also reported itself here as False, because
    # `is_family_available` and the board's forest open-tint were both derived
    # from this one field; both read the occupancy source directly now, so a
    # False here means a role decision and never an occupant. A reader that
    # wants "can a family go in this space" wants `is_family_available`, which
    # folds both facts in; a reader that wants "is somebody in it" wants
    # `write_ins`.
    #
    # Stated explicitly rather than implied. The rejected encoding was a row
    # meaning "the opposite of this unit's current default", which an ordinary
    # registry edit would silently invert (1500000135).
    family_available_override: bool | None = None
    # WHO is in the room. A hold IS a write-in (owner ruling, kindred#2078):
    # staff do not reserve an empty cabin, they record an occupant the system
    # does not know about -- most often non-rostered weekend staff. Read
    # straight off the write-in row's `occupant_name` column (kindred#2382;
    # the availability row's is what a RELEASE carries, which is always
    # blank), a column that unlike `note`/`reason` below carries the SAME name
    # on both sides, so there is no second translation to keep in step.
    #
    # Display only, like `reason`. The rule never branches on it: what closes
    # a cabin is `is_family_available`, which folds the ROLE and the OCCUPANCY
    # together.
    #
    # AN OCCUPANT WITH NO ROLE OVERRIDE IS THE ORDINARY STATE since PR 4 of
    # kindred#2382, and used to be an impossible one. A write-in says nothing
    # about the staff<->family question, so `set_availability` writes the
    # occupancy row alone and `family_available_override` stays None -- which
    # is exactly what stopped this field having to spell an occupancy as
    # `False`.
    #
    # ⚠️ THE FIRST OWN ROW, since a unit may hold more than one. This field
    # and the two below are a SINGULAR projection of a list, and they were
    # total answers only while `idx_lodging_write_in_unique` made one unit
    # mean one row. The multi-row answer is `write_ins` below, whose entries
    # with `relation == "own"` are the rows this projects from -- keeping
    # these as "the first" is what makes the change invisible on the wire
    # (with one row, "the first" and "the" name the same row). Whether they
    # should be deprecated outright is an open question and not this
    # change's to answer.
    occupant_name: str = ""
    # Display only. The rule never branches on it. Read from the `note` column
    # of whichever row supplied the decision -- the write-in row for an
    # occupancy, the availability row for a release -- see 1500000118's header
    # on why `note` was kept rather than renamed.
    #
    # OPTIONAL since kindred#2078, and empty on every historical row by
    # construction: 1500000148 moved each existing note into `occupant_name`
    # and cleared the column behind it, because the same string rendered as
    # both the occupant's name and the card's italic reason line printed
    # twice on one card. Nothing should "repair" that emptiness by copying
    # `occupant_name` back -- the note is PROSPECTIVE, for write-ins recorded
    # from 1500000148 onward.
    reason: str = ""
    # The unit's FIRST OWN write-in row's count, read the way `occupant_name`
    # and `reason` are -- see the caveat at `occupant_name`.
    #
    # ⚠️ NO LONGER WHAT THE COVERS READ, and this comment used to say it was
    # ("`write_in_covers` reads it back off the summary rather than
    # re-fetching the row"). That reading is exactly what made a second
    # occupant unrepresentable however the tree walk resolved, so the covers
    # take their occupant, note and count from the ROWS now. These three are
    # a projection for readers that want one answer, not the source.
    party_size: int | None = None
    # CAN A FAMILY GO IN THIS SPACE -- the DERIVED answer, and the one every
    # count on the stats bar goes through. Folds two facts together: the ROLE
    # from `family_available_override`, and how many beds are LEFT once every
    # write-in in `write_ins` below is paid for.
    #
    # ⚠️ OCCUPANCY IS NOT ABSOLUTE, AND THIS COMMENT USED TO SAY IT WAS.
    # kindred#2432 made a written-into cabin take a family like any other and
    # took the drop refusal out of `dragPlacement.ts`; kindred#2503 stopped
    # this field disagreeing with that board. A fifteen-bed cabin with two
    # people written in is a space with thirteen beds. What closes a unit is
    # having none left -- the same answer for a full cabin and for a write-in
    # that takes a space wholesale, a different one for a shared space.
    #
    # Its rule is `is_family_available` in api/services/lodging_rules.py, and
    # that is the only place the two are combined.
    is_family_available: bool = False
    # EVERY write-in that covers this space, resolved through the unit tree --
    # this unit's own row, else the nearest ancestor's, else the nearest
    # written-into descendant on each branch beneath it. Empty means no
    # write-in covers it.
    #
    # A LIST since kindred#2381, and that arity is the whole point rather than
    # future-proofing. A merged container draws in place of its rooms, so the
    # write-ins one 2026 container carries in a single weekend collapsed to
    # whichever room sorted first and the others were invisible -- while
    # each clear silently re-populated the card with the next occupant, so
    # destroying them all read as so many failed clicks. A write-in must survive a
    # merge and a split the way an assignment does, and an assignment does it
    # by the drawn card carrying however many leaves it covers.
    #
    # The fields above stay STRICTLY this unit's own row: they are what the
    # write path reads back. Folding an inherited fact into any of them would
    # make a room look like it carried a row it does not have. Ask THIS field
    # "is somebody in this space", and those fields "what does this unit's own
    # row say".
    #
    # Only a write-in travels. A release (`family_available_override is True`)
    # names no occupant and closes nothing, so inheriting it would silently
    # open every room beneath a released building.
    #
    # ⚠️ `is_family_available` READS THIS FIELD, and it did not until
    # kindred#2503 -- it folded in the unit's OWN occupancy row alone, so a
    # combined container whose write-ins live on its rooms drew the badge and
    # listed all four occupants while the bar above it counted the whole house
    # open with every bed free. `_resolve_family_availability` recomputes the
    # flag from these RESOLVED covers, after the cover walk, on both
    # orchestrators.
    write_ins: list[WriteInCover] = Field(default_factory=list)
    map_x: float | None = None
    map_y: float | None = None


class PartyAdult(BaseModel):
    """An accompanying adult, from family_camp_adults -- or, on an adult
    weekend, the guest themselves."""

    adult_number: int = 0
    display_name: str = ""
    # First and last name when `display_name` leads with a nickname, else "" (a typed form slot has only the one name).
    # For searching: staff who know Bruno still find the card that says Rook Rook.
    legal_name: str = ""
    # The STRUCTURED surname, when the source has one: an Adult Reg person's own `last_name`, or the best-effort
    # `family_camp_adults.last_name` (empty on every 2026 row). "" otherwise -- the family-name rule
    # (bunking/households/family_name.py) then reads the trailing word of `display_name`. The frontend never
    # derives a name from it.
    last_name: str = ""
    relationship: str = ""
    # kindred#2767. CampMinder's own `persons.age` (yy.mm), or on a past
    # season's weekend the age on its first day (kindred#2819), mirroring
    # `PartyChild.age`. Set on an adult-weekend guest and an Adult Reg adult. A
    # household adult comes from the family_camp_adults form, which has no age,
    # so it stays None there. None (and CampMinder's 0) render nothing, never
    # "Age 0".
    age: float | None = None
    # This adult registered on the paired Adult Reg form (OD-52).
    adult_reg: bool = False
    # An Adult Reg adult's own CampMinder id (OD-52), so the panel reads THEIR
    # needs text by person, never the household medical row. 0 for a
    # family-form adult, whose slot is typed by hand and carries no id.
    person_cm_id: int = 0


class PartyChild(BaseModel):
    """An enrolled child, from attendees -> persons."""

    person_cm_id: int = 0
    display_name: str = ""
    # As `PartyAdult.legal_name`.
    legal_name: str = ""
    # The STRUCTURED surname, sent alongside `display_name` rather than left
    # for the client to recover from it (kindred#2180). The board names a
    # household from its children's deduplicated surnames, and
    # `_person_display_name` builds `display_name` as
    # `preferred_or_first + " " + last_name` -- so splitting the trailing
    # token back off that string is the WRONG surname for every child whose
    # own last_name contains a space, as some of 2026's rostered
    # children do (measured 2026-08-09). Blank only when persons.last_name
    # is blank, which no rostered 2026 child is.
    last_name: str = ""
    # yy.mm: CampMinder's own age this season and later, the age on the
    # weekend's first day for a past season (kindred#2819, `_shown_age`).
    age: float | None = None
    # Whether this child is under 24 months at the reference date -- the
    # weekend's start on the roster, the historical year's start on a journey
    # row. kindred#2480's rule: filter and mark key on ONE server-computed
    # answer so they can never disagree.
    #
    # ⚠️ NOT derived from `age`. This season that is CampMinder's yy.mm snapshot and
    # thresholding on it is forbidden -- see `_has_child_under_two`. Measured
    # over the rostered 2026 children: `age <= 2` marks a few more than
    # birthdate does, so age produces false positives and misses none.
    #
    # OPPOSITE POLARITY from `_consumes_a_bed` on every unknown, matching
    # `_has_child_under_two`: this draws an ICON asserting knowledge, so a
    # missing birthdate or an unreadable reference date contributes False.
    is_under_two: bool = False
    grade: int | None = None
    # What staff READ (kindred#2779): CampMinder's "Pre-K", "K", "1st" ..
    # "12th+". `grade` above is the number for ordering, and it cannot show
    # itself -- K and "no grade" are both 0, Pre-K is -1. None means
    # CampMinder has no grade for this child.
    grade_name: str | None = None
    # WHICH FAMILY WEEKENDS THIS CHILD ATTENDED that year, earliest first
    # (kindred#2393). Populated by the household journey ONLY, and empty on
    # every other surface: the roster is already one weekend, so a per-child
    # weekend list there would restate the page's own title once per camper.
    #
    # The journey spans years and its rows are household-YEAR grain, which is
    # where a family that booked two of a season's weekends collapses into one
    # merged member list. Measured on the production snapshot, few
    # journey household-years are multi-weekend, and some of those carry a
    # child who did not attend every weekend -- so the merged list overstates
    # at least one weekend's party. This is what lets the client undo that.
    #
    # Empty is "not knowable", NOT "attended nothing": an attendee row whose
    # `session` relation did not expand yields no weekend at all, and the
    # client keeps such a child visible rather than hiding them from every
    # weekend.
    session_cm_ids: list[int] = Field(default_factory=list)


class RequestTextEntry(BaseModel):
    """One distinct free-text answer inside a source-field block.

    `contributors` is WHO wrote it, so the panel can sub-label by child. It is
    a list rather than a single name because one parent's answer is routinely
    written onto every enrolled child's record, so siblings often hold exactly
    the same text in one source field. Those collapse to one entry naming both
    children -- rendering it twice is noise, and dropping a contributor
    misstates who asked. Siblings whose texts differ genuinely disagree and
    stay as separate entries; `Share Bunk With` diverges almost universally,
    because siblings name their own friends.

    Empty when the answering person could not be resolved. The panel then
    renders the text with no sub-label at all, never a blank one.
    """

    text: str = ""
    contributors: list[str] = Field(default_factory=list)


class RequestTextBlock(BaseModel):
    """Every answer a household gave in ONE source field (kindred#2330).

    `source_field` is the CampMinder field name VERBATIM -- see
    `api/services/lodging_rules.REQUEST_TEXT_SOURCES` for why, including why
    `COVID-19 Bunking Requests` keeps a name nobody would choose today.

    `authorship` splits a family's own ask from a staff note. It is a fact
    about the FIELD, not a guess from the text: every `BunkingNotes` value seen
    ends in an inline staff signature and timestamp, and none of the
    parent-authored fields' values do. The panel renders `staff` on a
    grey rail so an internal note never reads as something the family said.
    """

    source_field: str = ""
    authorship: RequestTextAuthorship = "family"
    entries: list[RequestTextEntry] = Field(default_factory=list)


class ShareRequestSummary(BaseModel):
    """The household's cabin-sharing request, unresolved.

    Every field here is READ from an ingest-derived column. Do not recompute
    any of it from share_cabin_preference / shared_cabin_modes_raw, which are
    kept only as raw provenance: the Go normaliser carries two fixes this layer
    would lose, most importantly the guard that stops the modes field's own
    "No requests" option from reading as a hard decline.
    """

    preference: SharePreference = "unknown"
    # The verbatim CampMinder answer, so staff can see what was actually said.
    preference_raw: str = ""
    proximity: list[ProximityKind] = Field(default_factory=list)
    wants_with_named: bool = Field(
        default=False,
        description=(
            "The WITH-a-named-family checkbox specifically, read verbatim from "
            "family_camp_registrations.wants_with_named (owner ruling 2026-08-22: "
            "the ticks are stored un-ORed). `proximity`'s 'with' remains the "
            "co-housing SUPERSET — derived here as named OR similar_ages, so its "
            "public semantics are unchanged. The board's HeartHandshake icon keys "
            "on this flag alone."
        ),
    )
    # Household-grain free text, already deduplicated across siblings and joined
    # across the three request source fields by the ingest. One string, not a
    # list: the join is lossy to reverse, since a request may itself contain the
    # separator. Slice 1 does not resolve names, so this is shown raw.
    request_text: str = ""
    # The SAME free text, split by source field and by answering child
    # (kindred#2330). Not a reformatting of `request_text` above -- it cannot
    # be, since the join is irreversible -- but a second read of the raw
    # values the join was built from, plus the bunking-CSV lane that never
    # reached this surface at all.
    #
    # `request_text` is deliberately NOT removed. It is the fallback the panel
    # renders if these blocks ever come back empty against a non-empty join:
    # losing a family's ask is worse than losing its provenance.
    #
    # Every note here is present only for a caller holding `bunking.manage`,
    # families' and staff's alike: `request_text`, these blocks and the three
    # answers below. See `_may_read_private_notes` in api/routers/lodging.py.
    #
    # Ordered by `REQUEST_TEXT_SOURCES` -- a staff-specified order (kindred#2476,
    # owner ruling 2026-08-21), NOT derived from authorship or volume. `Share
    # Bunk With` is family-authored and sorts last, after both staff notes. A
    # source field with no text produces NO block: kindred#2255's ruling for
    # this same modal leaves no "nothing applicable" clutter behind.
    request_blocks: list[RequestTextBlock] = Field(default_factory=list)
    # The Family Camp registration's "Anything else" answer (kindred#2857), ""
    # when nobody said anything (`anything_else_text`). A panel row and nothing
    # more: not a request block, so no card mark or requests column reads it,
    # and it sets no need. Needs `bunking.manage`, as the family's other words do.
    anything_else: str = ""
    # The registration's "Additional Adults" answer (kindred#2624): adults the
    # family says are coming who have not registered. Same rules as
    # `anything_else`. Never parsed or matched, and no count reads it.
    additional_adults: str = ""
    # The registration's special occasion answer (kindred#2532): a cake icon on
    # the roster and a line in the family panel (`special_occasion_text`). ""
    # when there is none, "Yes" when the gate was all they answered. Same
    # rules as `anything_else`: never a need, never a count.
    special_occasions: str = ""

    # What the board actually places on. `preference` above stays the raw
    # registration answer because it is what a staff member sees when asked why
    # a household is flagged; this is the resolved verdict, and where the two
    # forms disagree the later one wins.
    eligibility: ShareEligibility = "unknown"
    eligibility_source: ShareEligibilitySource = "none"


class AccessibilityFlagSummary(BaseModel):
    """Derived booleans ONLY. No narrative — see the module docstring."""

    needs_private_bathroom: bool = False
    needs_power: bool = False
    needs_accommodation: bool = False
    # kindred#2224. `needs_accommodation` above is a GATE question, not a need:
    # CampMinder asks a plain Yes/No and the substance lands in a free-text
    # field. This is the first need resolved out of that narrative -- some of the
    # accommodation-gated 2026 households ask for cold storage, few
    # units carry a fridge, and nothing connected them.
    #
    # DERIVED IN THE SYNC LAYER, exactly as the flags around it are. The
    # narrative names diagnoses, medications and feeding disorders, so only the
    # boolean crosses into this payload; the sentence stays in
    # family_camp_medical behind Permission.BUNKING_MANAGE.
    #
    # ADVISORY. Keyword resolution over family prose is wrong sometimes, so the
    # board hatches a unit for this and never dims one -- see `needsFit.ts`,
    # where the mark it feeds changes `background-image` and nothing else.
    needs_fridge: bool = False
    # kindred#2438. The second need resolved out of the housing narrative, and
    # the one the registry has always been able to answer: `lodging_units`
    # has carried `has_ramp` since migration 1500000131 and nothing read it.
    #
    # ⚠️ ROUTED THE SAME WAY as `needs_fridge` above: the accommodation
    # narrative ALONE. It read the bathroom narrative too until the 2026-08-23
    # owner ruling reversed that, because a household whose only narrative was
    # a bathroom explanation raised this flag AND `needs_private_bathroom`,
    # drawing two glyphs whose tooltips quoted the same paragraph. Re-measured
    # before reversing: of the households the pre-ruling both-field read
    # found on the 2026 snapshot, most trip on the accommodation narrative and
    # keep the flag; the others are ALL already `needs_private_bathroom`, so the
    # signal loss is zero.
    #
    # ⚠️ NOT GATED on `needs_accommodation` -- a CODE decision, not a measured
    # one, and not the same split as the sentence above. On the live route every
    # household raising either flag happens to be gated (fridge and
    # mobility alike), so nothing turns on the ungated path today; it stays open
    # because a family can narrate a need without answering the gate. This said
    # only most of the mobility households are gated until kindred#2572: a
    # both-field count whose ungated households all narrate through the
    # bathroom question and no longer raise the flag at all.
    #
    # DERIVED IN THE SYNC LAYER and ADVISORY, on the same terms as the flag
    # above: only the boolean crosses into this payload, and the mark it feeds
    # hatches a unit card rather than refusing a drop.
    needs_step_free: bool = False
    # True when the family said they can only attend WITH the accommodation
    # in place: `FAM CAMP-Opt Out VIP` = "Yes, please register regardless of
    # cabin type" means they will come either way, so the need is a warning;
    # "No, I am only able to attend with this accommodation" makes it a
    # blocker.
    #
    # READ FROM THE COLUMN. This is the ONE stored VIP signal (owner ruling
    # 2026-08-22): the answer's No pole. "Yes, please register regardless of
    # cabin type" and an unanswered question both read false -- the retired
    # `opt_out_vip` column stored the Yes pole and taught kindred#1874's
    # lesson: an OR over the flexible pole inverts a sibling's blocker into a
    # warning, the fail-UNSAFE direction. The ingest layer ORs the No pole
    # only, which is blocker-wins by construction.
    #
    # Staff ruling: this signal is the family panel's, not the board card's
    # -- `FamilyCard.tsx`'s chip row struck `Needs Accommodation`, and
    # `AccessibilityFlagList` on `FamilyDetailsPanel` renders the mandatory
    # row.
    accommodation_is_mandatory: bool = False
    # True when any adult in the household is bringing an infant
    # (`Adult-Infant`). Asked because of nursing -- Women's and Men's Weekend
    # share one form, and "I'm attending Men's Weekend" is how a male
    # registrant says the question does not apply. A housing-suitability
    # signal, not an accessibility need: it argues for privacy and quiet, so
    # it informs unit choice rather than gating it.
    has_infant: bool = False
    # A child under TWO YEARS at session start (staff ruling, 2026-08-21).
    #
    # ⚠️ COMPUTED AT ROSTER BUILD TIME, and that is a DELIBERATE DIVERGENCE
    # from the read-from-the-column contract every registration-derived flag
    # above honours. `has_infant` above cannot serve the board it was added
    # for: the CampMinder Adult-Infant question is only answered on adult
    # sessions, so it is 0 across all production
    # `family_camp_registrations` rows -- dead by construction on exactly the
    # family weekends where a baby changes what a unit has to provide. The
    # children's real birthdates ARE in the roster build's hands
    # (`_build_household_parties`), so this flag is derived there against the
    # session's start date. `has_infant` stays as-is: raw form answer, its own
    # provenance.
    #
    # 24 months, NOT the 18-month bed rule (`INFANT_BED_EXEMPT_MONTHS`) --
    # "is there a baby or toddler in this party" is a different question from
    # "does this child need a bed". FALSE-WHEN-UNKNOWN: a missing or
    # unparseable birthdate, or an unreadable session start, contributes
    # false, the OPPOSITE polarity from the bed rule's keep-the-bed fallback,
    # because the icon asserts knowledge. Person-grain (adult-session)
    # parties ride this default. See `_has_child_under_two` in
    # `lodging_roster_service.py` for the rule itself.
    has_child_under_two: bool = False
    # The second computed flag, feeding the baby mark's capacity note (staff
    # ruling 2026-08-21, superseding kindred#2212's inline icon): ANY child
    # here is bed-exempt -- under the 18-month `_consumes_a_bed` rule at
    # session start. Derived from the SAME call that discounts `party_size`,
    # so this and the bed count can never disagree; it therefore inherits the
    # bed rule's conservatism (sentinel age, missing birthdate, unreadable
    # session start all KEEP the bed, and a kept bed is never claimed exempt).
    # Always a subset of `has_child_under_two`.
    has_bed_exempt_child: bool = False
    # There is deliberately NO `has_medical_narrative` here (kindred#1889). It
    # was true for every household in every year measured, because these
    # questions store "No" as text and a non-empty answer set the flag. See
    # LodgingRosterService._build_flags for why it was deleted rather than
    # filtered, and what deleting it removed from the read path.


# ---------------------------------------------------------------------------
# kindred#2759: an adult-weekend guest's Jotform bunking request.
#
# Present on a person-grain party ONLY for a `bunking.manage` caller (None
# otherwise, and never on a household). The request is shown AS WRITTEN --
# nothing resolves the names in 2026. The change rule runs server-side
# (`api/services/jotform_bunking.py`) so the card and panel cannot disagree.
# ---------------------------------------------------------------------------
BunkingRequestState = Literal["request", "none", "no_form"]
ComingWithToken = Literal["solo", "family", "friends", "partner"]


class BunkingRequestVersion(BaseModel):
    """One filing's bunking answer, "no request"-style words already blanked."""

    # Jotform's own "YYYY-MM-DD HH:MM:SS", verbatim (account local time).
    submitted_at: str
    text: str = ""


class BunkingRequestChangeItem(BaseModel):
    text: str
    op: Literal["add", "remove", "keep", "respell"]
    # For a respelling, only the words that moved ("Johnston"), else "".
    was: str = ""


class BunkingRequestChange(BaseModel):
    """How the request moved across a guest's filings.

    `list`: the first filing diffed against the current one, in the current
    order with each drop re-inserted where it sat -- or, when the latest filing
    is blank, every name of the last named filing as removed, and when a first
    request follows a blank filing, every name as added. `prose`: some filing
    is not name-shaped, so every version is shown (across a blank filing, just
    the blank and its named neighbour). `identical`: re-filed, same names in
    any order.
    `from_date`/`to_date` rather than from/to: `from` is a Python keyword.
    """

    kind: Literal["list", "prose", "identical"]
    items: list[BunkingRequestChangeItem] = Field(default_factory=list)
    versions: list[BunkingRequestVersion] = Field(default_factory=list)
    count: int = 0
    from_date: str = ""
    to_date: str = ""


class JotformNeedAnswer(BaseModel):
    """A need the Jotform answers differently from CampMinder registration
    (#2766). Registration still drives the need glyphs; this is context."""

    need: Literal["accommodation", "cpap"]
    registration: str  # "Yes" | "No" | "blank"
    jotform: str  # "Yes" | "No"
    submitted_at: str = ""


class JotformAccommodationAnswer(BaseModel):
    """The latest filing's housing-accommodation answer and its comment,
    whatever registration says. Jotform has no conditional logic on the
    comment, so a guest who answers No can still write a real need; it used to
    ride only `JotformNeedAnswer`, so an agreeing guest's words were dropped.
    The comment is the guest's own Jotform text, under the same
    `bunking.manage` envelope as the rest of `BunkingRequestSummary`."""

    answer: str = ""  # "Yes" | "No" | "" (unanswered)
    registration: str = "blank"  # "Yes" | "No" | "blank"
    details: str = ""
    submitted_at: str = ""


class JotformWriteInPerson(BaseModel):
    """One of the several people a board write-in stands for, from their own
    linked filings; the housing answers are their latest one's."""

    # First and last name as they typed them; "" when the form carries neither.
    name: str = ""
    submitted_at: str = ""
    accommodation: JotformAccommodationAnswer
    cpap: str = ""  # "Yes" | "No" | "" (unanswered)
    # Their own bunking request, read from their filings alone, so only a
    # person who filed twice has a change (owner, 2026-12-26).
    request: BunkingRequestSummary


class BunkingRequestSummary(BaseModel):
    """`state`: `request` (a non-empty current filing), `none` (filed, no
    request), `no_form` (enrolled, nothing filed or matched yet)."""

    state: BunkingRequestState
    # The LATEST filing's request, or "" when the latest is blank (owner
    # ruling 2026-09-24: a blank re-file withdraws the request).
    current_text: str = ""
    versions: list[BunkingRequestVersion] = Field(default_factory=list)
    change: BunkingRequestChange | None = None
    # P15 (owner, 2026-09-24): true when ANY two consecutive filings differ,
    # compared as normalized item lists. The card's amber dot reads THIS, not
    # `change` -- a request that moved and moved back (A -> A+B -> A) is
    # changed, yet `change.items` (the NET first-vs-latest markup) is all keep.
    changed: bool = False
    # Every tick of the latest filing's "coming with", ordered solo, family,
    # friends, partner.
    coming_with: list[ComingWithToken] = Field(default_factory=list)
    submitted: list[str] = Field(default_factory=list)
    staff_linked: bool = False
    jotform_says: list[JotformNeedAnswer] = Field(default_factory=list)
    # The latest filing's (owner ruling 2026-09-24), `None` with no filing or
    # with `people`.
    accommodation: JotformAccommodationAnswer | None = None
    # Q48, "anything else you would like to share with the directors", from
    # the latest filing, verbatim and trimmed.
    director_notes: str = ""
    # A board write-in whose filings come from MORE THAN ONE person: each one's
    # request and housing answers, in the order they first filed. Empty for a
    # guest and for a write-in with one filer, whose answers are the fields
    # above. With people, `state`, `changed` and `coming_with` stand for all of
    # them together, and the text, versions, change, director's note and housing
    # answers are empty: each is somebody's, and is read from theirs.
    people: list[JotformWriteInPerson] = Field(default_factory=list)


class GuestIdentity(BaseModel):
    """Who an adult-weekend guest is, for the guest panel's header and strip
    (kindred#2754).

    Read from the guest's own `persons` row. "" always means CampMinder holds
    no answer, and the panel leaves the field out: never a guess, and never
    summer's "No Preference". Open to every signed-in user like the rest of the
    roster, because `/camper/<id>` already shows them the same fields.
    """

    # The LEGAL first name. `RosterParty.display_name` leads with the preferred
    # one, so the panel cannot take the two apart from it.
    first_name: str = ""
    last_name: str = ""
    preferred_name: str = ""
    # CampMinder's sex code: "M", "F" or another word.
    gender: str = ""
    # A write-in answer when there is one, else the listed choice.
    pronouns: str = ""
    gender_identity: str = ""
    # "City, ST" from `person_location`.
    home_city: str = ""
    # When the sync first missed this person, "" while CampMinder still returns
    # them (OD-08). The panel's CampMinder link becomes a label.
    retired_at: str = ""


class RosterParty(BaseModel):
    """One placeable party.

    Family camp enrols only children, so a party is a HOUSEHOLD. Adult
    weekends enrol individuals, so a party is a PERSON. Exactly one of
    household_cm_id / person_cm_id is non-zero, matching the dual grain of
    lodging_assignments.
    """

    grain: PartyGrain
    household_cm_id: int = 0
    person_cm_id: int = 0
    # An Adult Reg OWN card (OD-52): every member registered on the paired
    # Adult Reg form and no family of theirs is at this weekend.
    adult_reg: bool = False
    # OD-52: an Adult Reg own card changes shape as its household does (a
    # member registers or cancels: person card <-> household card), so its
    # placement may be read from the OTHER grain's row. When it is, that row's
    # key is named here, and a move or unplace writes that row -- writing the
    # card's own key would leave the cabin stuck. Both 0 when the card's own
    # key placed it, or it is unplaced.
    placement_household_cm_id: int = 0
    placement_person_cm_id: int = 0
    display_name: str = ""
    # kindred#3007 (owner ruling 2026-12-17): the household's family name,
    # "The Garcia & Johnson Family", from its children at THIS weekend --
    # "enrolled IN THE SESSION TOGETHER" -- never a sibling enrolled only in
    # another session that season; and with no child there, from its adults at
    # this weekend (owner 2026-12-17). The ONE rule:
    # bunking/households/family_name.py. "" for a person-grain party, or a
    # household with neither a child nor an adult carrying a surname; the
    # frontend then falls back to the attending adults (`partyFamilyLabel`).
    family_name: str = ""
    # The surname to FILE this party under, which display_name cannot supply: a
    # household's display_name is CampMinder's mailing_title ("The Johnson
    # Family"), so sorting on it files half the roster under "The". Read from
    # real last_name columns; never re-derive it from display_name downstream.
    sort_name: str = ""
    adults: list[PartyAdult] = Field(default_factory=list)
    children: list[PartyChild] = Field(default_factory=list)
    # BEDS, not `len(adults) + len(children)` (kindred#1925, kindred#2046).
    # Both lists above are published in full; this number counts only the
    # adult slots holding a real name and the children who need a bed of
    # their own -- a child under 18 months at session start does not. So it
    # is legitimately LOWER than the rows beside it, and a consumer that
    # recomputes it from those rows undoes both fixes. The rules and the
    # placeholder tokens live in `api/constants/lodging.py`.
    #
    # 0 means NOT STATED, never "nobody": every frontend reader falls back to
    # counting named people on 0, so do not start emitting it as a real
    # answer. (`lodging_assignments.party_size`, written by the Go sync, is a
    # SEPARATE stored column on a different table with the older
    # every-body-counts meaning. It is written and never read.)
    party_size: int = 0
    unit_code: str = ""
    unit_name: str = ""
    is_merged_slot: bool = False
    # Every leaf unit the party occupies, in the order `unit_name`'s label was
    # built from -- one entry for an ordinary placement, 2+ for a merged slot,
    # empty for unplaced. `unit_code` and `unit_name` keep their exact
    # existing meaning (unit_code is "" on a merged slot); this is additive,
    # for a caller -- the map view -- that needs to know WHICH units a merged
    # party spans, not just how many.
    unit_codes: list[str] = Field(default_factory=list)
    # The bathroom this party ends up with once every code in unit_codes
    # counts toward ONE merge -- lodging_rules.effective_bathroom resolved
    # against the OCCUPYING placement, not any single unit's own view
    # (kindred#2022). "unknown" when unplaced.
    #
    # Sanctioned staff-facing use, added by kindred#1982: the roster's fit
    # check (`rosterAttention.ts`'s `needs_private_bathroom` predicate) reads
    # this to decide the party's Private-bathroom verdict (settled / unmet /
    # unverified) shown on the roster row, family card, map popover, and
    # detail panel -- #2022's own body named this the intended consumer
    # ("#1982 consumes it"). The RAW enum value is still never rendered
    # directly; only the derived verdict. ⚠️ `rosterAttention.ts`'s
    # `is_confirmed` gate USED to stand between this field and the UI and no
    # longer does (kindred#2526) -- every placed cabin is graded. Any OTHER
    # surface reading this value directly is still the thing to stay wary of
    # -- see LodgingRosterService._resolve_party_bathroom.
    effective_bathroom: EffectiveBathroom = "unknown"
    arrival_eta: str = ""
    # Any prior ENROLLED attendance in the same program family, in any
    # earlier year (kindred#2767, owner ruling 2026-09-23 -- one returning
    # rule). A household party counts prior FAMILY sessions only, by its
    # household cm_id; an adult-weekend guest counts prior ADULT sessions only
    # (any adult program), by the guest's own person cm_id. An Adult Reg OWN
    # card (`adult_reg`) counts both, plus prior Adult Reg sessions by person
    # (owner ruling 2026-12-21); a family card never does. The board's mark
    # only: `years_at_camp`-based new-vs-returning in metrics is a separate,
    # unruled number.
    is_returning: bool = False
    # Where this household slept in the DIRECTLY PRIOR year, verbatim as staff
    # wrote it -- kindred#2075, ruled Option A ("only the directly prior year
    # just like summer"). "" means we do not know, which is a common case
    # (many of 2026's registered households) and covers three different
    # facts the card must not distinguish between: a genuine first-timer, a
    # family who skipped last year, and a family whose last visit predates
    # 2022 -- `family_camp_registrations.cabin_assignment` is blank on all
    # rows from 2017-2021. So "" is NOT "nobody assigned them", and no
    # consumer should render a placeholder or a dash for it.
    #
    # RESOLVED TO THE REGISTRY NAME (kindred#2332), not the raw string staff
    # typed last season. Owner ruling 2026-08-18: *"the last year housing
    # should use the same language via the alias year over year concept so it
    # appears in current language."* This field used to carry the prior year's
    # `cabin_assignment` free text straight through, so the family card
    # contradicted the board card beside it -- many distinct raw strings
    # resolve to a different registry name, covering over a third of the rows.
    #
    # `HousingNameResolver.display_name` does the work, in the PRIOR year's
    # list of what each typed name means, which finds the unit and never names
    # it. A string that resolves to
    # nothing renders unchanged, which is what the three strings naming a unit
    # FAMILY rather than a unit do (kindred#2392).
    #
    # THE RAW STRING IS NOT DUPLICATED HERE. It is provenance, and it lives on
    # `HouseholdJourneyYear.cabin_name_raw` -- the same household-year fact, on
    # the surface whose job is the record, one click away through this card.
    #
    # Still never match it against a `unit_code`: it is a NAME, and a name is
    # not an identity. The board's own placement travels in `unit_code` /
    # `unit_codes`.
    #
    # ⚠️ NOT PER-WEEKEND, and no consumer may render it as such (kindred#2336).
    # `cabin_assignment` has grain (household, year) because its source is one
    # CampMinder household custom field per household-year -- so a household
    # attending two weekends of a season shows the SAME cabin for both, and its
    # later weekend overwrites nothing because there was never a second value.
    # Staff confirmed 2026-08-15 that this is acceptable and asked for no
    # snapshot or lookback. Few cabin-holding household-years are
    # multi-weekend; treating the fan-out as per-weekend placement manufactured
    # most of the false multi-household occupancies in one analysis.
    #
    # ENROLLED ATTENDANCE BEHIND IT (kindred#2767, folding in the FC5 staff
    # report). A household that did not attend `year - 1` -- only cancelled
    # rows, or none -- shows no cabin, as the journey has since kindred#2618:
    # staff typed the cabin before the cancellation and nothing clears it.
    #
    # ADULT-WEEKEND GUESTS TOO, since kindred#2767. A person-grain party's
    # value is the guest's cabin at an ENROLLED adult-program session in
    # `year - 1`, from the adult journey's source (`ADULT_WEEKEND_CABIN_FIELD_
    # CM_IDS`, attributed to a weekend by `attribute_adult_cabins`) and named
    # the same way. Same year - 1 window as summer and the family card.
    #
    # FROM THE 2027 BOARD (kindred#2775), when `year - 1` is a live-housing
    # season, both grains read that season's CampMinder-layer rows instead --
    # one per weekend -- wherever EVERY weekend the party was enrolled on has
    # one; two weekends pick the board's own, else the latest-ending. Any
    # other party keeps the rule above, never blank.
    #
    # Only ever populated on the ROSTER: `build_summary` keeps nothing but
    # counts.
    last_year_cabin: str = ""
    share: ShareRequestSummary = Field(default_factory=ShareRequestSummary)
    flags: AccessibilityFlagSummary = Field(default_factory=AccessibilityFlagSummary)
    # kindred#2759: an adult-weekend guest's Jotform bunking request. ONLY for
    # a `bunking.manage` caller (None otherwise) and only on a person-grain
    # party; a household never carries one. None is "not visible to you", not
    # "nothing filed" -- that is `state="no_form"`.
    bunking_request: BunkingRequestSummary | None = None
    # kindred#2754: an adult-weekend guest's own details, and a lone Adult Reg
    # adult's (kindred#2756: their panel links to CampMinder too, so it needs
    # `retired_at`). None on every household party.
    guest: GuestIdentity | None = None


class RosterCounts(BaseModel):
    """Honest counts, at the level the board DRAWS -- see `drawn_units`. A
    split container's own row is excluded and its rooms count instead; a
    combined container's row counts ONCE, for a `sleeps` that now folds in
    every leaf beneath it (kindred#2041) -- never a container and its own
    rooms both.
    """

    parties_total: int = 0
    parties_assigned: int = 0
    parties_unassigned: int = 0
    # Units the board draws that are PLANNING INVENTORY -- permanent staff
    # housing is excluded and reported by units_staff_housing. A combined
    # container's own drawn row is included here; its rooms, which never
    # draw their own card, are not counted a second time.
    units_total: int = 0
    units_family_available: int = 0
    # Permanent full-time staff housing: about a fifth of the registry's leaf units,
    # occupied by staff who are not enrolled per session and never appear on a
    # roster. Outside the planning inventory entirely, so NOT a subset of
    # units_total -- a held-back FAMILY cabin (a burst pipe, a caretaker in
    # residence) is still counted there and against units_family_available,
    # because it was never staff housing and remains inventory. The two are
    # different facts with different remedies, which is why staff housing
    # gets its own count rather than folding into "not available".
    #
    # Counted rather than dropped silently: units_total shrinking with
    # nothing on the surface explaining it reads as data loss to a staff
    # member who knows how many cabins the property has.
    units_staff_housing: int = 0
    # Sum of FREE beds (kindred#2503 Task 5) over family-available bookable
    # units with a known capacity -- not whole cabins. A written-into cabin
    # with beds left contributes only its remainder; an uncovered cabin
    # contributes its whole `sleeps`, which is still the common case. Units
    # with unknown capacity are excluded and reported separately, so the
    # number never overstates what is placeable.
    #
    # Placed families are still NOT subtracted: this bar's numerator
    # (`spotsNeeded`) already counts them, so subtracting here too would count
    # a placed family on both sides. A write-in is on nobody's roster and
    # appears in neither, so its beds must leave the denominator instead.
    spots_family_available: int = 0
    units_capacity_unknown: int = 0
    units_unconfirmed: int = 0
    # Units created without an explicit inventory_class. They match
    # neither row of the availability table; surfaced rather than hidden.
    units_missing_allocation: int = 0
    # Cabin strings the ingest could not map to a unit, still awaiting triage.
    unresolved_aliases: int = 0


class WeekendRosterResponse(BaseModel):
    year: int
    session_cm_id: int
    session_name: str = ""
    session_type: str = ""
    parties: list[RosterParty] = Field(default_factory=list)
    units: list[LodgingUnitSummary] = Field(default_factory=list)
    counts: RosterCounts = Field(default_factory=RosterCounts)


class HouseholdMedicalResponse(BaseModel):
    """Narrative medical text and the gate answers beside it. Served by ONE
    endpoint gated on `bunking.manage`. Never nested elsewhere."""

    household_cm_id: int
    year: int
    cpap_info: str = ""
    physician_info: str = ""
    special_needs_info: str = ""
    allergy_info: str = ""
    dietary_info: str = ""
    additional_info: str = ""
    bathroom_explain: str = ""
    accommodation_explain: str = ""

    # The gate answers, split out of the narrative columns by kindred#2542. The
    # panel renders these as a pill beside the row label; the narrative above
    # holds the family's own words alone.
    allergy_gate: MedicalGate = "unknown"
    dietary_gate: MedicalGate = "unknown"
    special_needs_gate: MedicalGate = "unknown"
    physician_gate: MedicalGate = "unknown"
    cpap_gate: MedicalGate = "unknown"


class PersonNeedNarrativeResponse(BaseModel):
    """An adult guest's own housing-need narrative, the person-grain twin of
    `HouseholdMedicalResponse`. Served by ONE endpoint gated on
    `bunking.manage`, for one open panel. Never nested elsewhere.

    Person grain because the household row is the wrong source for a guest:
    it can carry another weekend's answer or another person's, and its
    `accommodation_explain` is a first-non-empty flatten across members."""

    person_cm_id: int
    year: int
    accommodation_explain: str = ""


# What is known about where a household slept in one year (kindred#2073).
#
# THREE STATES, NOT TWO, and flattening any pair of them is the defect this
# vocabulary exists to prevent. Measured on the production snapshot
# 2026-08-09:
#
# * "placed"     -- a staff-written `cabin_assignment` on that year's row.
# * "not_placed" -- the year records cabins for OTHER households and none for
#                   this one. A real absence: either a live season still
#                   being worked (2026 is mostly unplaced) or a family who was
#                   never given one.
# * "unknown"    -- the year records no cabin for ANYBODY, so nothing can be
#                   said. All of 2017-2021: family registrations and
#                   zero cabin assignments.
#
# Derived from the data rather than from a hard-coded housing window, so the
# boundary moves when the data does. The CLIENT words the middle state, which
# is the one place the current season matters: "not yet placed" for the season
# being worked, "no cabin on file" for a past one.
HousingState = Literal["placed", "not_placed", "unknown"]


class HouseholdJourneySession(BaseModel):
    """One family weekend a household attended in a given year (kindred#2393).

    THE WEEKEND, NOT THE HOUSING. A journey row is a year and a year holds
    exactly ONE cabin string -- `family_camp_registrations` has no second
    field for a second weekend -- so this list says which weekends the
    household was at and says nothing about where it slept in each. Repeating
    the year's cabin against every entry is the fan-out that manufactured most
    of the false multi-family occupancies in the phase-C shareability analysis.
    Where a real per-weekend cabin exists -- the CampMinder layer, 2026 on --
    it travels separately, on `HouseholdJourneyYear.weekend_cabins`
    (kindred#2775).

    `start_date` is the raw PocketBase string, exactly as
    `WeekendSessionSummary` publishes it -- the client already reads that
    shape, and the server's only use for it here is the ordering it has
    already applied.
    """

    session_cm_id: int = 0
    name: str = ""
    start_date: str = ""


class HouseholdJourneyWeekendCabin(BaseModel):
    """One enrolled weekend's cabin, from the CampMinder layer (kindred#2775).

    Published only for a live-housing season (2026 onward) in which EVERY
    weekend the household was enrolled on has a live `lodging_assignments`
    row -- the Go ingest's per-weekend answer (#2784). Otherwise the year keeps
    its one cabin for the year and this list is empty, never partial.
    """

    session_cm_id: int = 0
    # Today's registry name for the live row's units (kindred#2332).
    cabin_name: str = ""
    # The year's as-typed string, for the hover -- but only on a weekend whose
    # live row names the same cabin it does. Another weekend's cabin was never
    # typed into this year's one field, so it carries "" rather than a string
    # that describes a different room.
    cabin_name_raw: str = ""


class HouseholdJourneyYear(BaseModel):
    """One year of a household's family-camp record.

    Members are the party AS IT WAS THAT YEAR and are never carried forward
    from an adjacent one -- children age out and adults change, so a household
    is not a fixed set of people (kindred#2073).
    """

    year: int = 0
    housing: HousingState = "unknown"
    # The unit's name TODAY (kindred#2332), whichever year the row is.
    #
    # Owner ruling 2026-08-18: a prior year's housing renders in the current
    # language, because staff recognise the cabin they use now -- a 2022 row
    # displaying a name nobody has used since 2023 is a lookup task, not
    # information. Renames are routine: a batch of units was renamed
    # one at a time in the admin GUI on 2026-08-15, inside two minutes.
    #
    # `HousingNameResolver.display_name` looks it up in THIS ROW'S OWN YEAR's
    # list, which is what finds the unit; the unit's present-day
    # `lodging_units.name` is what names it. Falls back to the raw string
    # unchanged when nothing resolves.
    cabin_name: str = ""
    # What staff actually typed that season, verbatim -- provenance, not a
    # name. Equal to `cabin_name` whenever nothing resolved, and "" whenever
    # `cabin_name` is. The client shows it only where the two DISAGREE, which
    # is over a third of the rows on the production snapshot: rendering it
    # beside an identical name would be noise on the others.
    #
    # One exception from 2026 (kindred#2775): when every enrolled weekend's
    # CampMinder-layer row names ONE cabin that this string does not name --
    # changed, cleared, or never keyed -- `cabin_name` is that live cabin and
    # this is "", because the string describes a different room, or none.
    cabin_name_raw: str = ""
    # WHICH FAMILY WEEKENDS the household attended that year, earliest first
    # (kindred#2393). Derived from the attendee rows this row's members
    # already come from, so it costs no extra round trip -- the journey's
    # attendee read has expanded `session` since kindred#2420.
    #
    # Empty for a year discovered from an ADULT weekend (kindred#2516) --
    # those never enter this list, because an adult retreat is not a family
    # weekend and admitting one would also un-pin the cabin below by making
    # its "exactly one weekend" count two -- and for the pre-kindred#2420
    # payload shape where the relation did not expand. Empty is "no weekend
    # is knowable", never "the household attended none".
    sessions: list[HouseholdJourneySession] = Field(default_factory=list)
    # Which weekend `cabin_name` belongs to -- and `None` whenever that cannot
    # be said, which is the whole point of the field.
    #
    # ⚠️ DELIBERATELY THE SAME REFUSAL the Go ingest makes. `AttributeSession`
    # (`pocketbase/sync/lodging_session_attribution.go:327`) pins the year's
    # single cabin string to a weekend only when the household attended
    # exactly one and otherwise declines, because CampMinder's one per-year
    # value cannot say which weekend it describes. A read surface that guessed
    # where the ingest refuses would put the two into disagreement about the
    # same fact.
    #
    # `None` therefore covers three different situations and the client words
    # none of them: several weekends (a few of the cabin-bearing
    # household-years on the production snapshot), no weekend on file (more),
    # and no cabin to attribute in the first place. From 2026 a lone weekend
    # with a CampMinder-layer row pins even with no cabin string: that row IS
    # a placement (kindred#2775).
    housing_session_cm_id: int | None = None
    # Every `family_camp_adults` row for the year, blanks and placeholders
    # included -- the same contract `RosterParty.adults` publishes, so the
    # client applies one predicate (`isAttendingAdultName`) on both surfaces.
    adults: list[PartyAdult] = Field(default_factory=list)
    children: list[PartyChild] = Field(default_factory=list)
    # kindred#2775. Per-weekend cabins from the CampMinder layer, one per
    # enrolled weekend in `sessions` order -- only when EVERY such weekend has
    # a live row, else empty and the year-level fields above are today's
    # one-cabin-for-the-year answer. The year-level fields stay populated
    # either way: when the weekends share one cabin they ARE that cabin, and
    # when they differ they keep the year's string for every reader that only
    # knows one cabin per year.
    weekend_cabins: list[HouseholdJourneyWeekendCabin] = Field(default_factory=list)


class HouseholdJourneyResponse(BaseModel):
    """A household's year-over-year family-camp record, newest year first.

    The window is DISCOVERED, not chosen: a year appears when camp actually
    had the household -- an ENROLLED attendee on one of its weekends -- so
    the list is empty for a first-time family rather than padded with blank
    years. Registration and `family_camp_adults` rows stopped being traces of
    their own in kindred#2516: both fire on a form being filled in rather than
    on anybody turning up, so a cancelled or waitlisted family carried a year
    indistinguishable from one they attended. A registration's CABIN still
    counts, for the one population it is the only trace of: adults-only family
    camp is paper-only and never reaches CampMinder, so a household with a
    cabin and no attendee row at all did sleep here.

    `family_name` is the card's heading (kindred#3007, owner ruling
    2026-12-17): the cross-year UNION of each shown year's children at that
    year's weekend -- the `children` below -- newest year first; a year with
    no child there is named from that year's adults instead. A sibling
    enrolled that year only in another program does not count. The rule lives
    in ONE place, `bunking/households/family_name.py`; the frontend prints it.
    "" when no child or adult carries a surname.
    """

    household_cm_id: int = 0
    family_name: str = ""
    years: list[HouseholdJourneyYear] = Field(default_factory=list)


class PersonHousingWeekend(BaseModel):
    """One row of a person's cabin housing (adult camper journey).

    Shared by two lists in `PersonHousingResponse`: an adult weekend and the
    cabin attributed to it, AND a current-or-prior-year TLI/SCIT enrollment
    and its registry-resolved cabin (Q9, owner ruling 2026-09-22 late) --
    same row shape, one resolver (`HousingNameResolver`).

    `cabin_name` is TODAY's registry name for the unit, resolved through the
    same list as `HouseholdJourneyYear.cabin_name` (kindred#2332) --
    owner ruling 2026-09-22 (evening), reversing an earlier same-day ruling
    that had this field publish the as-typed string unchanged. When the
    string resolves to nothing, `cabin_name` falls back to it, outer
    whitespace trimmed. `cabin_name_raw` is the untouched value staff typed
    that year -- or "" for a 2026+ weekend named by its CampMinder-layer row
    alone, with no typed value attributed to it (kindred#2775). A weekend or
    teen session with no attributed/resolved cabin is absent, not blank.
    """

    year: int = 0
    session_cm_id: int = 0
    cabin_name: str = ""
    cabin_name_raw: str = ""


class PersonHousingResponse(BaseModel):
    """One person's journey cabins that only the server can name.

    `weekends` -- adult-weekend cabins, attributed PER WEEKEND rather than per
    year (unlike `HouseholdJourneyYear`): a two-weekend season can label both
    weekends when each value was written before its own weekend, one
    weekend's pool at a time -- see `attribute_adult_cabins` in
    `api/services/person_housing_rules.py`.

    `teen_cabins` -- TLI/SCIT sessions whose CampMinder bunk the lodging
    registry resolves to a REAL unit (owner ruling 2026-09-22, late, Q9). A
    teen program's bunk is usually a program group, not a cabin; a string the
    registry cannot resolve is absent, so the client shows no cabin. Same
    shape as `weekends`: `cabin_name` is today's registry name,
    `cabin_name_raw` the string CampMinder holds. Quest never appears here.
    """

    person_cm_id: int = 0
    weekends: list[PersonHousingWeekend] = Field(default_factory=list)
    teen_cabins: list[PersonHousingWeekend] = Field(default_factory=list)


class WeekendSummaryEntry(BaseModel):
    """One weekend on the lander: who it is, and how its placement stands.

    Carries the SAME `RosterCounts` the roster endpoint returns, produced by
    the same code path, so the lander and the roster can never disagree about
    a weekend.
    """

    session: WeekendSessionSummary
    counts: RosterCounts


class WeekendSummaryResponse(BaseModel):
    """Every weekend in a year, with counts, in ONE request.

    Exists because `/roster` is a composed read whose cost is dominated by
    year-scoped work -- the unit registry, households, the prior-household
    set, family-camp adults, registrations and the unresolved-alias count are
    identical for every weekend in the year.
    Calling it once per weekend to fill a lander repeats that work N times: a
    weekend with zero parties still costs ~3s, which is the whole tell. This
    endpoint does the year-scoped fetches once and only the session-scoped
    three (availability, assignments, attendees) per weekend.
    """

    year: int
    weekends: list[WeekendSummaryEntry] = Field(default_factory=list)


# --------------------------------------------------------------- write layer
#
# Everything below writes the DRAFT grain. lodging_assignments is the
# ingest's and stays admin-only; nothing here can reach it. See migration
# 1500000132. `lodging_merges` and its draft twin were deleted outright by
# 1500000134 -- see the module docstring above.


class ScenarioWriteRequest(BaseModel):
    """Common shape of every lodging write that names a PLAN: one weekend, one scenario.

    Not every lodging write. `AvailabilityWriteRequest` deliberately does not
    extend this, and the reason is the WORD `REQUIRED` rather than the word
    `scenario`: inheriting from here is what left that endpoint uncallable and
    its table empty (1500000135), because `min_length=1` demanded a dimension
    nothing could supply. Since PR 4 of kindred#2382 that request DOES carry a
    scenario -- optional, blank meaning the live board -- steering the
    occupancy half alone. The staff<->family role it also writes is still a
    fact about the weekend rather than about the plan, which is why
    `lodging_availability` has no scenario column to inherit one into.

    `scenario` is REQUIRED and non-empty on the writes that do extend it. With no scenario the
    board is the CampMinder mirror and is read-only for everyone -- summer
    encodes the identical rule in `ScenarioContext`'s `isProductionMode`, which
    disables every drop target. An endpoint accepting a scenario-less write
    would be the one path around that, and it would write rows that shadow the
    mirror for every user at once.
    """

    year: int = Field(..., ge=2000, le=2100)
    session_cm_id: int = Field(..., gt=0)
    scenario: str = Field(..., min_length=1, description="saved_scenarios record id")


class PartyGrainRequest(ScenarioWriteRequest):
    """A write naming exactly one party, in exactly one grain.

    Family camp places HOUSEHOLDS; adult weekends place PERSONS. The draft's
    two partial unique indexes key on one column each, gated on `> 0`, so a row
    naming neither grain keys on nothing and dedupes against nothing, and a row
    naming both would occupy a slot in both indexes.
    """

    household_cm_id: int = 0
    person_cm_id: int = 0

    @model_validator(mode="after")
    def _exactly_one_grain(self) -> Self:
        named = (self.household_cm_id > 0) + (self.person_cm_id > 0)
        if named != 1:
            raise ValueError("name exactly one of household_cm_id or person_cm_id")
        return self


class SpaceSwapRequest(ScenarioWriteRequest):
    """Everyone in two spaces trades places inside a scenario (kindred#3667). An empty space makes it a move."""

    unit_id: str = Field(..., min_length=1)
    with_unit_id: str = Field(..., min_length=1)

    @model_validator(mode="after")
    def _two_spaces(self) -> Self:
        if self.unit_id == self.with_unit_id:
            raise ValueError("a space cannot be swapped with itself")
        return self


class PlacementWriteRequest(PartyGrainRequest):
    """Place a party in a scenario, into one or more units.

    `unit_ids` is REQUIRED and non-empty. An empty list used to be the
    TOMBSTONE -- "unplaced in this scenario", a state distinct from having no
    draft row, which fell through to the CampMinder mirror. kindred#1974
    removed the fall-through, so there is nothing left for a targetless row to
    suppress: it would render exactly as no row does. Two spellings of one
    state is what that change deletes, so this refuses the second one and
    `DELETE /placements` is how a party comes off the board.
    """

    # 1500000134 collapsed `unit` (an atomic room), `merge` (a slot the ingest
    # built from a historical cabin string) and `merge_draft` (one the board
    # built inside this scenario) into this single multi-valued relation. A
    # party placed across several rooms is just a longer list, whether the
    # ingest or the board put it there.
    #
    # max_length=20 matches the field's own maxSelect
    # (1500000134_lodging_units_relation.js), carried over from the deleted
    # merge tables' member cap. min_length=1 is the retired tombstone: a
    # placement names at least one unit, or it is not a placement.
    unit_ids: list[str] = Field(..., min_length=1, max_length=20)

    @model_validator(mode="after")
    def _units_are_distinct(self) -> Self:
        """Lifted from the deleted MergeWriteRequest._members_are_distinct.

        `["u1", "u1"]` is a two-member placement to Pydantic and a one-member
        placement to a PocketBase relation field, which may collapse the
        duplicate on save. The caller gets a 200 for a row that does not say
        what they sent -- and post-collapse, `unit_ids` is the ONLY way to
        build a multi-room slot, so a collapsed duplicate does not just shrink
        the set, it changes the placement's kind: two ids become one, and
        `lodging_roster_service.py`'s `_placement_of` then reports a plain
        slot for what the caller asked to be a merged one.
        """
        if len(set(self.unit_ids)) != len(self.unit_ids):
            raise ValueError("unit_ids must not name the same unit twice")
        return self


class PlacementDeleteRequest(PartyGrainRequest):
    """UNPLACE a party: drop its draft row.

    Under replace semantics the absence of a row IS the unplaced state, so
    this is the whole of "staff took this party off the board" -- the same
    thing deleting a `bunk_assignments_draft` row means on the summer board.
    """


class PlacementCopyRequest(ScenarioWriteRequest):
    """Seed one weekend's scenario from the CampMinder mirror.

    A scenario replaces the mirror rather than overlaying it (kindred#1974),
    so a new one is empty and this is what makes it usable. Weekend-scoped
    rather than year-scoped because a scenario is worked one weekend at a
    time and copying twelve weekends to plan one is work nobody asked for.

    Summer's equivalent rides inside `POST /api/scenarios`
    (`should_copy_from_production`). It copies `bunk_assignments` and returns
    zero rows for a weekend session, so it cannot be reused here; the frontend
    calls that endpoint to create the scenario and this one to seed it.
    """


class AvailabilityWriteRequest(BaseModel):
    """Write somebody into one unit for one weekend, or release one to families.

    Deliberately NOT a `ScenarioWriteRequest`, and that is the change that
    makes this endpoint callable at all: `scenario` there is required with
    `min_length=1`, so the request asked for a dimension nothing could supply.
    `scenario` below is OPTIONAL instead -- the shape `SlotMergeRequest`
    already uses, and for a related reason: blank is a real scope, not a
    missing value.

    ONE REQUEST, TWO GRAINS, split down the middle of `family_available` since
    kindred#2382. `true` is the staff<->family ROLE for the weekend and is
    stored in `lodging_availability`, which carries no scenario at all
    (1500000135, and the owner's ruling that a role change is "a known 'were
    moving staff to X for weekend Y'"). `false` is an OCCUPANCY and IS
    scenario-scoped, because not every write-in is non-rostered staff: some are
    paper registrations for families arriving with no children, which is a
    modelling choice belonging to the plan that made it.

    So `scenario` steers the OCCUPANCY half and nothing else. `set_availability`
    ignores it for a release, deliberately, rather than refusing one from inside
    a scenario -- a release is still a weekend fact whoever is looking at it.

    `family_available: null` CLEARS the override by deleting the row, which is
    how "whatever this unit's role says" is spelled. Writing a value that
    happens to agree with the role would pin the unit against a later change
    to that role.
    """

    year: int = Field(..., ge=2000, le=2100)
    session_cm_id: int = Field(..., gt=0)
    # WHICH OCCUPANCY GRAIN this write lands on (kindred#2382, PR 4). Blank is
    # the LIVE board -- a scope in its own right rather than the absence of one
    # (owner, 2026-08-15: staff evaluate the real board, so a write-in has to
    # be recordable there and not only inside a modelling sandbox) -- and a
    # scenario id is that scenario's own draft write-in.
    #
    # OPTIONAL and blank-defaulted, mirroring `SlotMergeRequest`. Required
    # would re-break the endpoint the way `ScenarioWriteRequest` did, and would
    # leave the live board with no write path.
    #
    # THE ROLE HALF IGNORES IT. `lodging_availability` has no scenario column
    # and is not getting one; see the class docstring.
    scenario: str = Field(default="", description="saved_scenarios record id; blank is the live board")
    unit_id: str = Field(..., min_length=1)
    family_available: bool | None = None
    # WHO is being written in (kindred#2078). REQUIRED through the control and
    # permissive here, exactly the split `reason` already makes below and for
    # the same reason: a row written by an ingest or a fixture has no author to
    # ask, and a clear (`family_available: null`) sends neither field because
    # it DELETES the row.
    #
    # Same name as the column, deliberately. `reason`/`note` carry two names
    # only because 1500000135 reused a column that already existed; there is no
    # such inheritance here, so this write path gains no second translation.
    occupant_name: str = Field("", max_length=500)
    # Stored in the `note` COLUMN. 1500000135 kept `note` rather than adding
    # `reason` and dropping it -- identical semantics, one less schema change
    # on an empty table. The API name is the design doc's; the column name is
    # the one that already existed. `set_availability` (write) and
    # `_build_units` (read) are the only two places they meet, and a third
    # would mean renaming the column instead.
    #
    # OPTIONAL at the control since kindred#2078 -- the occupant is the
    # required half now, and the note is the "say why, so next week's staff
    # can act on it" affordance riding beside it.
    reason: str = Field("", max_length=500)
    # HOW MANY PEOPLE the write-in is for (kindred#2503). OPTIONAL, here and at
    # the control alike -- unlike `occupant_name` above, which is permissive
    # here only because an ingest has no author to ask.
    #
    # Owner ruling 2026-08-21: most write-ins are non-rostered staff and staff
    # will type nothing, so `None` is the COMMON answer and means the cabin is
    # taken wholesale -- the em dash the card has always drawn, and the right
    # outcome for a staff cabin nobody is counting beds against. The rarer
    # paper registrations are what a number is for. Do not tighten this to
    # required, and do not treat the None branch downstream as legacy.
    #
    # `ge=1` mirrors the column's `min: 1`. Zero is not "a write-in for
    # nobody"; absence of a count is spelled `None`.
    #
    # THE OCCUPANCY HALF ONLY. A release (`family_available: true`) is the
    # staff<->family role for the weekend, stored in `lodging_availability`,
    # and names no occupant -- `set_availability` must not put a count on it.
    party_size: int | None = Field(None, ge=1)
    # WHICH ROW THIS EDIT IS ABOUT, when the edit changes the occupant's own
    # name (kindred#2583 step 4, owner ruling 2026-08-29). A COMPARE-AND-SWAP:
    # the row is resolved by this name and `occupant_name` is written onto it.
    #
    # WHY THE FIELD EXISTS AT ALL. Under Design B the occupant's name IS the
    # row's address, so a rename is the one edit that cannot address itself --
    # a write carrying only the new name misses the occupant-keyed finder, and
    # since step 8 narrowed the index that miss is a CREATE. One rename, two
    # rows, the old occupant still in the cabin and nothing on the path saying
    # so. #2583's Design B ruling names the two ways out, `previous_occupant_name`
    # or a delete-then-create dance, and forbids step 4's UI from offering a
    # bare in-place rename without one of them.
    #
    # ⚠️ `None` IS NOT `""`. `None` means "this write renames nobody" -- the
    # Assign modal's create, addressed by `occupant_name` exactly as it is
    # today. `""` means "the row on this unit whose occupant is UNNAMED",
    # which is a real and reachable row: `occupant_name` above stays
    # permissive so an ingest with no author can write, and the pencil on such
    # a row can only ever rename it (the form refuses to save a blank). A
    # blank-as-absent sentinel would leave that one row doing the bare rename
    # this field exists to stop.
    #
    # THE OCCUPANCY HALF ONLY, enforced below. A release and a clear name no
    # occupant, so they rename none; accepting it there would be a second,
    # silent spelling of an edit.
    #
    # NOT A RECORD ID, and Design A stays declined (RULED twice, 2026-08-29).
    # A variant -- a stable id CALCULATED from the name first entered, with a
    # mutable display name beside it -- was rejected on its own terms: an id
    # derived from a name inherits that name's collision surface permanently
    # and then degrades, because a renamed row keeps `f(original_name)` while
    # a new occupant entered under the original name collides with it
    # invisibly. If a stable id is ever wanted it is PocketBase's own record
    # id, published on `WriteInCover` (which today carries `unit_id`,
    # `unit_code`, `unit_name`, `occupant_name`, `note` and `party_size`, and
    # no row id) -- an optional `write_in_id` with this name path as the
    # fallback, needing no migration and re-opening no index decision.
    previous_occupant_name: str | None = Field(None, max_length=500)
    # kindred#2759 follow-up: the adult-weekend Jotform filing this write-in
    # is made FROM. When set, the router links the filing to the write-in it
    # just wrote, in the same request. Occupancy writes only.
    jotform_submission_id: str | None = Field(None, pattern=r"^[0-9]{1,32}$")

    @field_validator("occupant_name", "previous_occupant_name")
    @classmethod
    def _an_address_is_stored_the_way_a_card_can_send_it_back(cls, value: str | None) -> str | None:
        """Trim both halves of the Design B address (kindred#2583 step 4).

        ⚠️ THE READ ALREADY TRIMS, so the write has to. `writeInEntries`
        (`frontend/src/components/weekend/writeIn.ts`) builds every drawn
        occupant as `(cover.occupant_name ?? "").trim()`, and BOTH row-addressed
        controls are built from that string -- the pencil's
        `previousOccupantName` and the ×'s `occupant_name`. Store `" Chen "`
        and the card can only ever ask about `"Chen"`: the compare-and-swap
        answers 409 and the removal answers `deleted: false`, about a row drawn
        directly in front of the staff member. Found by CodeRabbit on
        kindred#2603.

        AND STEP 8 SHARPENS IT RATHER THAN RETIRING IT. The narrowed
        `(session_cm_id, year, unit, occupant_name)` index compares the raw
        column, so `"Chen"` and `" Chen"` are two DIFFERENT keys: two rows the
        index admits, drawn identically because the read trims, and neither
        reliably addressable from the card. Normalising here is what keeps the
        index's key and the card's address the same string.

        kindred#2598 deferred exactly this -- *"the stored value is NOT
        trimmed; normalising what staff typed is a separate decision this
        change does not make"* -- and step 4 is the change that makes it,
        because step 4 is where the name stops being a label and becomes an
        address.

        `None` SURVIVES AS `None`. It is the create, and collapsing it to `""`
        would turn every Assign-modal write into a compare-and-swap against the
        unnamed row. `"   "` does collapse to `""`, which is not a loss: `""`
        is already the unnamed row's real address, and whitespace names exactly
        as much as nothing does -- the same reading
        `_an_occupancy_names_its_occupant` below and `WriteInDeleteRequest`
        already apply.

        THE STAFF WRITE PATH ONLY, the same split the blank refusal below
        makes. Every ingest-shaped writer (`_seed_write_ins`, `execute_push`,
        `unpush`) writes its rows directly and never builds one of these, so a
        row that arrived with padding still copies, pushes and reverts -- and
        those paths already `.strip()` before matching (`PushRow.tuple_key`),
        so nothing downstream has to learn about this.
        """
        return value if value is None else value.strip()

    @model_validator(mode="after")
    def _an_occupancy_names_its_occupant(self) -> Self:
        """A write-in must name somebody. A release and a clear need not.

        kindred#2583 step 6, decided with the Design B ruling of 2026-08-29.
        `(unit_id, occupant_name)` is a write-in's ADDRESS, so a blank name is
        not merely uninformative -- it is unaddressable. The row cannot be
        edited (nothing names it), cannot be removed by the row-addressed
        delete, and a second blank-named row on the same unit collides with
        the first under the narrowed
        `(session_cm_id, year, unit, occupant_name)` index.

        WHY THE FIELD ITSELF STAYS PERMISSIVE, rather than gaining
        `min_length=1`. Two of this request's three verbs legitimately name
        nobody: `family_available: true` is the staff<->family ROLE for the
        weekend and has no occupant, and `family_available: null` DELETES and
        sends neither text field. A field-level requirement would refuse both.

        WHY THIS IS THE STAFF WRITE PATH AND ONLY THAT.
        `PUT /api/lodging/availability` is this model's sole caller, and it is
        the only path a human types into. Every ingest-shaped writer --
        `_seed_write_ins`'s two copy paths, `execute_push`'s creates,
        `unpush`'s recreates -- writes its rows directly and never builds one
        of these, so a row written with no author still copies, pushes and
        reverts. That split is the whole reason the field's own
        docstring above calls it "REQUIRED through the control and permissive
        here"; this validator is where "through the control" now lives on the
        server as well as in the UI.

        TRIMMED, because `"   "` addresses exactly as much as `""` does --
        and since kindred#2583 step 4 the field validator above has already
        trimmed it, so this check reads a value that is `""` by the time it
        gets here. The `.strip()` stays rather than being deleted: it is the
        statement of what this refusal means, and it must not depend on which
        validator ran first.
        """
        if self.family_available is False and not self.occupant_name.strip():
            raise ValueError("occupant_name is required when writing somebody in")
        return self

    @model_validator(mode="after")
    def _only_an_occupancy_links_a_filing(self) -> Self:
        """A release and a clear name no occupant to link a Jotform filing to."""
        if self.jotform_submission_id is not None and self.family_available is not False:
            raise ValueError("jotform_submission_id links a write-in; it needs family_available false")
        return self

    @model_validator(mode="after")
    def _only_an_occupancy_renames_anybody(self) -> Self:
        """A release and a clear name no occupant, so they rename none.

        kindred#2583 step 4. `previous_occupant_name` is an occupancy-only
        address, the same split `party_size` above already makes and for the
        same reason: `lodging_availability` has no occupant column to resolve
        against, and a clear DELETES every occupancy row on the unit rather
        than resolving one. Accepting the field on either would leave a second
        way to spell an edit that neither table could honour.
        """
        if self.previous_occupant_name is not None and self.family_available is not False:
            raise ValueError("previous_occupant_name belongs to a write-in, which is family_available: false")
        return self


class WriteInDeleteRequest(BaseModel):
    """Remove ONE occupant from one unit, leaving everything else standing.

    kindred#2583 step 7. `PUT /availability` with `family_available: null`
    stays the CLEAR-THIS-UNIT-ENTIRELY verb -- it drops the role row and every
    occupancy row on the unit, which is exactly what it means today while a
    unit can hold one. This is the other half: "take Chen out of the shared
    cabin and leave Johnson where she is."

    ADDRESSED BY IDENTITY, NOT BY RECORD ID, following
    `PlacementDeleteRequest` and `DELETE /api/lodging/placements`: the row is
    named by values the client already holds, and a write-in's record id is
    not among them (Design A, which would have published one, was declined).
    Under Design B `(unit_id, occupant_name)` is that identity.

    `occupant_name` is REQUIRED here, unlike on the write request above,
    because it is the whole address rather than a payload field. There is no
    "remove the unnamed one" — that is what the clear verb is for.

    ⚠️ OQ-8. The spec marks this shape "verify against staff expectation
    before building". It is the recommended one and stays cheap to revise
    while the feature is dark behind the unique index.
    """

    year: int = Field(..., ge=2000, le=2100)
    session_cm_id: int = Field(..., gt=0)
    # Blank is the LIVE board, the same steering `AvailabilityWriteRequest`
    # uses -- a scope in its own right rather than a missing value. A removal
    # made inside a scenario must reach that scenario's own draft row and
    # nothing else.
    scenario: str = Field(default="", description="saved_scenarios record id; blank is the live board")
    unit_id: str = Field(..., min_length=1)
    occupant_name: str = Field(..., min_length=1, max_length=500)

    @field_validator("occupant_name")
    @classmethod
    def _the_address_is_the_one_the_card_can_send(cls, value: str) -> str:
        """Trimmed, for the reason `AvailabilityWriteRequest` gives at length.

        The card builds this string from `writeInEntries`, which trims what the
        server sent, so an untrimmed stored name is one the × can never name.
        Both ends of the Design B address are normalised in the same place so
        they cannot drift apart.
        """
        return value.strip()

    @model_validator(mode="after")
    def _the_occupant_is_the_address(self) -> Self:
        """`"   "` names nobody. `min_length` alone would accept it.

        The field validator above has already trimmed by the time this runs,
        so `"   "` arrives here as `""`. The `.strip()` stays as the statement
        of what the refusal means rather than as a dependency on ordering.
        """
        if not self.occupant_name.strip():
            raise ValueError("occupant_name names the row to remove and cannot be blank")
        return self


class SlotMergeRequest(BaseModel):
    """Set one container's draw level, at a scenario or at the weekend.

    `scenario` is OPTIONAL (1500000140), the opposite of the call
    1500000139 made: a blank value used to be refused here specifically
    because the CampMinder mirror was never supposed to be overridable and
    the collection's `scenario` relation was required, so a blank one could
    not be stored anyway. Both premises are gone. A merge is a fact about the
    WEEKEND, not only about a plan -- unlike a placement, no sync ever writes
    a draw level, so there is no CampMinder record of truth a writable mirror
    would corrupt, the same argument 1500000135 already made for
    lodging_availability. A blank `scenario` is now the WEEKEND-LEVEL row:
    seen on the mirror, and inherited by every scenario that has not
    overridden it locally. Resolution order, highest first: this scenario's
    own row, the weekend-level row, then the registry default -- see
    resolve_combined in lodging_roster_service.py.
    """

    year: int = Field(ge=2010, le=2100)
    session_cm_id: int = Field(gt=0)
    scenario: str = Field(default="", description="saved_scenarios record id; blank is the weekend-level row")
    unit_id: str = Field(min_length=1)
    combined: bool


class LodgingWriteResponse(BaseModel):
    """What a write did, in the terms the board needs to reconcile its state."""

    record_id: str = ""
    # True when the write removed a row rather than creating or updating one --
    # a cleared availability override, or an unplaced party.
    deleted: bool = False


class AvailabilityWriteResponse(LodgingWriteResponse):
    """What an availability write did, and what linking the filing it was made
    from also did (kindred#2893)."""

    # Named only when the filer's other filings of the weekend moved too, as
    # the link action's own answer is (its 204 otherwise).
    jotform: JotformActionResult | None = None


class SpaceSwapResponse(BaseModel):
    """How many placements and write-ins changed space."""

    moved: int


class LodgingCopyResponse(BaseModel):
    """What the seed actually wrote.

    Two numbers rather than one because they answer different questions. A
    staff member reading "seeded 47 placements" wants to know the board is
    populated; `skipped` is how they find out that two more mirror rows named
    a party or a unit that no longer resolves, instead of that discrepancy
    only being visible as a board with fewer families on it than CampMinder
    shows.
    """

    copied: int = 0
    skipped: int = 0


# ------------------------------------------- cabin-weekend attribution conflicts
#
# The round-2 triage-attack master plan §12.8, owner-designed and owner-ruled
# 2026-08-31. It closes no issue and none is filed.
#
# PUBLISHED, NOT RE-DERIVED, and that is the same principle `PushBuildingReport`
# states one grain over: *"computed server-side and PUBLISHED rather than
# re-derived… no TS mirror of the classifier exists on purpose."* The conflict
# rule reads the live board's placements AND its write-ins across every
# candidate weekend; a client cannot answer it from the queue rows alone, and a
# client that tried would be a second implementation of availability.


class AttributionOccupant(BaseModel):
    """WHO is in a candidate weekend's copy of the cabin, for the evidence line.

    `label` is a household's mailing title or a write-in's occupant name --
    what staff can check a cabin against. A CampMinder id is a key, not
    something anybody recognises.

    `container_name` is set only when the leaf came out of a CONTAINER the raw
    value named, so the line can say "a room inside <building>" rather than
    naming a room staff never wrote down.
    """

    kind: Literal["placement", "write_in"] = "placement"
    label: str = ""
    leaf_code: str = ""
    leaf_name: str = ""
    container_name: str = ""


class AttributionCandidate(BaseModel):
    """One candidate weekend's verdict, with the evidence behind it.

    ⚠️ `no_data` MEANS NO PLACEMENTS, not no occupancy. A weekend nobody has
    planned can still hold write-ins with no placements at all, and calling
    that "free" would report an absence of planning as a finding.

    ONLY `conflict` RANKS. "free" and "no_data" carry no ranking power (§12.8.4):
    "taken" is a positive local fact, while "free" is an absence whose weight
    depends on how complete that weekend's planning is, which nothing measures.
    Both are drawn anyway, per owner ruling 6 -- *"for the sake of visual
    uniformity and information."*
    """

    session_cm_id: int = 0
    session_name: str = ""
    verdict: Literal["conflict", "free", "no_data"] = "no_data"
    occupants: list[AttributionOccupant] = []


class SessionAttributionConflictRow(BaseModel):
    """One open `ambiguous_session` queue row, annotated with occupancy.

    BOTH SUGGESTIONS ARE PUBLISHED, and that is the point of the payload rather
    than a convenience. `timestamp_suggested_session_cm_id` is the value
    PocketBase actually stores on the row (`suggested_session`, written by
    `AttributeSession` in Go and deliberately UNCHANGED by this feature);
    `conflict_aware_suggested_session_cm_id` is the same rule run over the
    weekends that survive the conflict check. Publishing only the second would
    make the UI silently disagree with the stored row; publishing both lets it
    say *"FC2, because FC1 is taken."*

    `demotion_applied` is that disagreement, named once here rather than
    re-derived per render -- it is the banner condition.

    `conflict_in_every_candidate` DEMOTES NOTHING. It is an alarm about the
    cabin VALUE, not about a weekend: if the string is taken everywhere the
    party could be, moving the guess would move it onto a weekend the rule has
    just called wrong.
    """

    issue_id: str = ""
    raw_value: str = ""
    source_field: str = ""
    household_cm_id: int = 0
    person_cm_id: int = 0
    # The household's family name from the children enrolled in THIS row's candidate weekends, else its adults
    # enrolled in them, by the one rule (`bunking/households/family_name.py`, kindred#3007): the same answer the
    # weekend card gives for that household on that weekend ("The Johnson & Rivera Family"). "" for a person-grain
    # row or when no enrolled child or adult carries a surname -- the client falls back to the id.
    family_name: str = ""
    # The unit codes the raw value means by the season's `lodging_name_meanings`
    # list, before any container was expanded. A house whose alias names its
    # rooms gives the rooms. Empty when nothing resolved, which is a work-queue
    # item rather than an error (a few of the distinct strings name a unit
    # FAMILY).
    resolved_unit_codes: list[str] = []
    # Each of those units' name that season, in the same order. The queue draws
    # `SessionAttributionCabinNames.unit_names` instead, which leaves out a
    # whole building typed with no alias.
    resolved_unit_names: list[str] = []
    # Those codes with every container replaced by its rooms. This is the grain
    # the conflict rule works at -- owner ruling 3, *"if someone is assigned a
    # container and another family has a contained leaf, i think that's likely
    # a demote/conflict yes."*
    resolved_leaf_codes: list[str] = []
    candidates: list[AttributionCandidate] = []
    conflict_in_every_candidate: bool = False
    timestamp_suggested_session_cm_id: int | None = None
    conflict_aware_suggested_session_cm_id: int | None = None
    demotion_applied: bool = False


class SessionAttributionCabinNames(BaseModel):
    """One open attribution queue row's cabins by name; empty when the sync would place nobody by the typed name."""

    issue_id: str = ""
    unit_names: list[str] = []


class SessionAttributionCabinNamesResponse(BaseModel):
    """Which cabin each open attribution queue row means, without the occupancy evidence."""

    year: int = 0
    rows: list[SessionAttributionCabinNames] = []


class SessionAttributionConflictsResponse(BaseModel):
    """Occupancy evidence for every open attribution queue row in one year.

    UNCACHED at every layer it passes through, for two reasons rather than one.
    `is_resolved` is flipped straight against PocketBase from the admin panel
    (`confirmSessionAttribution` in `frontend/src/services/lodgingCrud.ts`) --
    the argument `count_open_unresolved_aliases` already makes -- and this
    additionally reads LIVE WRITE-INS, which the board writes directly through
    `lodging_write_service.py`. Either alone would make a TTL show staff a
    conflict they had just cleared.
    """

    year: int = 0
    rows: list[SessionAttributionConflictRow] = []


# Forward references to `BunkingRequestSummary`, declared further down this module.
WriteInCover.model_rebuild()
PushRowPayload.model_rebuild()
