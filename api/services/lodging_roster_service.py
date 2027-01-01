"""Assembles the per-weekend lodging roster.

Two grains, one surface. Family camp enrols only children, so accompanying
adults come from family_camp_adults and a party is a HOUSEHOLD. Adult
weekends enrol individuals directly, so a party is a PERSON. That mirrors
lodging_assignments' dual grain exactly.

Medical narrative: the roster and summary reads do not touch
family_camp_medical at all. They used to, to derive a boolean from the
presence of a value -- see `_build_flags` for why that boolean is gone
(kindred#1889). The narrative has one reader, get_household_medical, which
fetches ONE household behind `bunking.manage` at the router (kindred#2312
retargeted the gate from the now-removed Permission.LODGING_PHI).
"""

from __future__ import annotations

import asyncio
import json
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from typing import TYPE_CHECKING, Any, Literal, NamedTuple, cast

from api.constants.filters import ACTIVE_ENROLLED_STATUS_ID
from api.constants.lodging import INFANT_BED_EXEMPT_MONTHS, is_attending_adult_name
from api.schemas.lodging import (
    MEDICAL_GATE_FIELD_NAMES,
    MEDICAL_NARRATIVE_FIELD_NAMES,
    AccessibilityFlagSummary,
    BunkingRequestSummary,
    EffectiveBathroom,
    GuestIdentity,
    HouseholdJourneyResponse,
    HouseholdJourneySession,
    HouseholdJourneyWeekendCabin,
    HouseholdJourneyYear,
    HouseholdMedicalResponse,
    HousingState,
    LodgingUnitSummary,
    MedicalGate,
    PartyAdult,
    PartyChild,
    PersonNeedNarrativeResponse,
    ProximityKind,
    RampAssessment,
    RequestTextBlock,
    RequestTextEntry,
    RosterCounts,
    RosterParty,
    Shareability,
    ShareEligibility,
    ShareEligibilitySource,
    SharePreference,
    ShareRequestSummary,
    UnitBeds,
    WeekendRosterResponse,
    WeekendSessionListResponse,
    WeekendSessionStatus,
    WeekendSessionSummary,
    WeekendSummaryEntry,
    WeekendSummaryResponse,
    WriteInCover,
)
from api.services.adult_need_answers import adult_need_flags_by_person, adult_need_raw_by_person
from api.services.jotform_bunking import (
    JotformBunkingRows,
    build_bunking_request,
    build_write_in_request,
    filings_by_person,
    filings_by_write_in,
)
from api.services.lodging_repository import ADULT_SESSION_TYPE, FAMILY_SESSION_TYPE
from api.services.lodging_rules import (
    REQUEST_TEXT_SOURCES,
    HousingNameResolver,
    RegistryUnit,
    UnitAlias,
    WriteInLoad,
    amenity_coverage,
    anything_else_text,
    container_bathroom,
    effective_bathroom,
    free_family_spots,
    is_family_available,
    request_text_authorship,
    request_text_source_order,
    special_occasion_text,
    unit_capacity,
    unit_shareability,
)
from api.services.person_housing_rules import (
    LIVE_HOUSING_FROM_YEAR,
    AttributedCabin,
    adult_weekends_from_rows,
    cabin_values_from_rows,
    enrolled_sessions_by_year,
    last_year_session_cm_ids,
    live_cabins_for_year,
    live_names,
    named_adult_cabins,
    pick_year_cabin,
)
from api.services.session_lineage_loader import load_session_lineages
from api.utils.location_label import person_location
from bunking.camp_time import pacific_today
from bunking.households.family_name import (
    distinct_nickname,
    family_label,
    family_surnames,
    family_surnames_across_years,
    household_display_name,
)
from bunking.logging_config import get_logger
from bunking.session_lineage import SessionLineages
from bunking.sync.bunk_request_processor.shared.nickname_groups import is_nickname_of

if TYPE_CHECKING:
    from api.services.lodging_repository import LodgingRepository, RequestValueRow

logger = get_logger(__name__)

# family_camp_registrations.share_cabin_gate values, which are the Go ingest's.
# An empty column means nobody answered; it renders as "unknown" and is never
# coerced into permission to pair.
_GATE_VALUES: frozenset[str] = frozenset({"no_share", "maybe_mutual", "yes_share"})
# "unknown" / "none" are deliberately absent: they are what an unrecognised or
# empty column FALLS BACK to, so accepting them here would be redundant and
# would hide a value drifting out of the migration's select list.
_ELIGIBILITY_VALUES: frozenset[str] = frozenset({"open", "named", "declined"})
_ELIGIBILITY_SOURCE_VALUES: frozenset[str] = frozenset({"form", "registration"})

# The sync job whose last successful run dates ONE weekend's housing answers
# (kindred#2617).
#
# `household_custom_values_family_camp` is the last CampMinder READ of the
# six-job Refresh Housing chain. The question the weekend surfaces ask is how
# current the ANSWERS are, so the source has to be the job that pulls them.
# DELIBERATELY NOT `lodging_assignments`, which dates the compare footer: that
# is a year-wide TRANSFORM that runs on every press whatever weekend was
# fetched, so dating one weekend from it reported a season-wide event as that
# weekend's -- exactly what broke when a press stopped covering the whole
# season.
#
# ONE JOB PER SESSION TYPE, because the two bounded passes cover different
# weekends (kindred#2760, owner ruling 2026-09-23). A family weekend's answers
# are household custom values; an adult weekend's cabin is a PERSON custom
# value, and only the person pass covers adult-program attendees -- the
# household pass never reads an adult weekend at all. A type absent from this
# map is never dated.
HOUSING_SYNC_SERVICE_BY_SESSION_TYPE: Mapping[str, str] = {
    FAMILY_SESSION_TYPE: "household_custom_values_family_camp",
    ADULT_SESSION_TYPE: "person_custom_values_family_camp",
}


class SessionNotFoundError(LookupError):
    """No family/adult session matches the requested (year, cm_id)."""


class _Placement(NamedTuple):
    """A row's resolved target(s) -- the RosterParty placement fields.

    unit_code/unit_name/is_merged_slot are the exact triple `_placement_of`
    returned before kindred#1931's map-view follow-up added unit_codes: the
    response shape a `lodging_merges` row used to produce, preserved so the
    board needs no changes. unit_codes adds every leaf code the party
    occupies, in the same order unit_name's label was built from, for a
    caller (the map view) that needs to know WHICH units a merged party
    spans, not just how many.

    A plain 3-tuple was the return type before this, and still type-checks
    and still unpacks as a 3-tuple -- the trap is a fallback default left at
    the old shape, which only breaks on `.unit_codes` attribute access, on
    the one path that never hits `_placement_of` at all. `_NO_PLACEMENT`
    below is the fix: every fallback site uses this NamedTuple's own zero
    value, not a bare tuple literal.
    """

    unit_code: str
    unit_name: str
    is_merged_slot: bool
    unit_codes: tuple[str, ...]


_NO_PLACEMENT = _Placement("", "", False, ())


def _s(record: Any, field: str, default: str = "") -> str:
    value = getattr(record, field, default)
    return default if value is None else str(value)


def _gate(record: Any, field: str) -> MedicalGate:
    """One medical gate answer, with the column's empty string named.

    `_s` alone would emit "", which is not a member of MedicalGate. A value
    outside the vocabulary reads as "unknown" rather than raising: the panel
    showing no pill is a better failure than the endpoint 500ing on a row a
    future migration widened.
    """
    value = _s(record, field)
    if value == "yes":
        return "yes"
    if value == "no":
        return "no"
    return "unknown"


def _i(record: Any, field: str, default: int = 0) -> int:
    value = getattr(record, field, default)
    try:
        return int(value)
    except TypeError, ValueError:
        return default


def _i_or_none(record: Any, field: str) -> int | None:
    """An integer column, or None when it was never set.

    PocketBase declares number columns `NUMERIC DEFAULT 0 NOT NULL`, so an
    unset value stores 0 and never NULL -- the same trap `unit_capacity`
    documents for `sleeps` in `lodging_rules.py`. `_i` above is right for a
    column whose zero is a real quantity; this one is for a column where 0 can
    only mean "nobody filled it in".

    `party_size` is the second kind, and the distinction is load-bearing rather
    than stylistic: the column's `min: 1` makes zero unwritable through the
    API, and 0 read back as a party of nobody would consume no beds, where an
    unset count means the write-in takes the room WHOLESALE. Those are opposite
    answers.
    """
    if record is None:
        return None
    return _i(record, field) or None


def _ramp_assessment(value: str) -> RampAssessment:
    """Rail a raw `has_ramp` string to the select's own vocabulary.

    NOT a defence against the registry loader: migration 1500000131 declares
    `has_ramp` as a PocketBase `select` with `values: ['yes','no','partial']`,
    and PB validates that on save, so `registry.go`'s write of a typo'd value
    fails the save rather than persisting it. This rails two OTHER directions,
    both real. A later migration may WIDEN the value list -- that is how a
    select grows -- and a value this code has never heard of must not be
    published as though it were one of the three. And `_s` is total over a
    record that lacks the attribute entirely, which is what a summary built
    before the column existed looks like.

    ⚠️ THE OLD REASON IS SPENT, AND THE RAILING IS NOT. This used to argue that
    an unrecognised grade would otherwise "fall through `ramp_coverage`'s chain
    to `none`, which is a claim". Since kindred#2327 there is no such chain:
    `ramp_coverage()` is deleted and NOTHING grades from `has_ramp` at all. What
    the railing still buys is the PAYLOAD's type contract -- `RampAssessment` is
    a closed Literal, and publishing an unlisted string through it would put a
    value in the wire type that the schema says cannot occur. Removing the
    railing does not fail loudly: it raises a pydantic `ValidationError` deep
    inside `build_roster`, which 500s the roster endpoint.

    ⚠️ AND UNDER THE FIELD'S NEW ROLE THE RAILING CUTS THE OTHER WAY, SO WIDEN
    BOTH OR NEITHER. `has_ramp` is provenance now -- the record of the cabins
    staff walked. If a later migration adds a fourth grade and this tuple is not
    widened WITH it, a genuine staff assessment is silently rewritten to `""` =
    NOT ASSESSED in the very payload that exists to preserve it. That is a
    quieter failure than the 500 above and a worse one. `RampAssessment` in
    `api/schemas/lodging.py` and this tuple are one list in two places; a
    migration touching `has_ramp`'s values must move both.

    Blank already means NOT ASSESSED -- most production rows are
    blank -- and coercing either case to "no" is the inversion the select
    exists to prevent.
    """
    if value in ("yes", "no", "partial"):
        return cast(RampAssessment, value)
    return ""


def _beds(record: Any) -> list[UnitBeds]:
    """The unit's `beds` JSON column, or an empty list for anything unusable.

    The column was added after rows existed, so it can be null, and some
    PocketBase clients hand a JSON column back as its raw string. Mirrors
    `normaliseBeds` in `frontend/src/types/beds.ts`: a malformed entry is
    dropped, never raised, because one bad row must not fail the roster.
    """
    value = getattr(record, "beds", None)
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except ValueError:
            return []
    if not isinstance(value, list):
        return []
    beds: list[UnitBeds] = []
    for entry in value:
        if not isinstance(entry, dict):
            continue
        kind, count = entry.get("type"), entry.get("count")
        if not isinstance(kind, str) or isinstance(count, bool) or not isinstance(count, int | float):
            continue
        if count >= 1:
            beds.append(UnitBeds(type=kind, count=int(count)))
    return beds


def _b(record: Any, field: str) -> bool:
    return bool(getattr(record, field, False))


def _maybe_bool(record: Any, field: str) -> bool | None:
    """A stored boolean, or None when there is no ROW to read it off.

    NOT `_b` with a default. `_b` flattens a missing row to False, which is the
    right answer for a column that is always present on a row that always
    exists; here the absence of a row is a THIRD state -- "no override for this
    weekend, so the unit's own role decides" -- and collapsing it into False
    would close every cabin nobody has said anything about.
    """
    return None if record is None else _b(record, field)


def _f(record: Any, field: str) -> float | None:
    value = getattr(record, field, None)
    try:
        return None if value is None else float(value)
    except TypeError, ValueError:
        return None


def _as_date(value: str) -> date | None:
    """A PocketBase date column as a `date`, or None when it says nothing.

    PocketBase hands dates back as `YYYY-MM-DD HH:MM:SS.mmmZ` -- a space, not
    a `T`, and a `Z` suffix `fromisoformat` will not take before the time is
    dropped. Only the calendar day matters here: a session starts on a day,
    and an age in whole months does not care what time the gate opened.
    """
    text = value.strip()[:10]
    if not text:
        return None
    try:
        return date.fromisoformat(text)
    except ValueError:
        return None


def _completed_months(start: date, end: date) -> int:
    """Whole months elapsed, the way a parent counts them.

    Calendar months, not `days // 30`: a child born on the 4th is "18 months"
    on the 4th, whatever the intervening month lengths were. The day-of-month
    adjustment is what makes the last month count only once it has finished.
    """
    months = (end.year - start.year) * 12 + (end.month - start.month)
    return months - 1 if end.day < start.day else months


def _consumes_a_bed(child: Any, session_start: date | None) -> bool:
    """Whether this child needs a bed of their own (kindred#2046).

    Under 18 months at session start they do not -- they travel in a cot or
    share with a parent. Everything else here is the same decision made
    conservatively: an unreadable session date, a missing birthdate, or the
    unknown-age sentinel all KEEP the bed, because over-stating a party reads
    as "look at this" while under-stating it reads as "room for more".

    `persons.age == 0.0` is the documented unknown-age sentinel, and a bed is
    never removed on the strength of a sentinel -- not even when a birthdate
    sits beside it saying newborn. Re-measured 2026-08-21 (kindred#2212): zero
    rostered 2026 children carry the sentinel, so the guard is currently
    inert -- which is not the same as wrong, and it stays.

    The birthdate is already in hand: `fetch_attendees_for_session` expands
    `person`, so this costs no read.
    """
    if session_start is None:
        return True
    birthdate = _as_date(_s(child, "birthdate"))
    if birthdate is None:
        return True
    if (_f(child, "age") or 0.0) == 0.0:
        return True
    return _completed_months(birthdate, session_start) >= INFANT_BED_EXEMPT_MONTHS


# The board's baby/toddler mark (staff ruling, 2026-08-21): a child still
# under TWO YEARS at session start. Deliberately NOT
# `INFANT_BED_EXEMPT_MONTHS` -- that 18-month rule answers "does this child
# need a bed", this answers "is there a baby or toddler in this party", and
# coupling them would move a bed count whenever the icon's threshold is
# re-ruled (or vice versa).
UNDER_TWO_MONTHS = 24


def _or_flags(*summaries: AccessibilityFlagSummary) -> AccessibilityFlagSummary:
    """Fold flag summaries into one, every field an OR (OD-52).

    One party sleeping several people's answers: any of them raising a need
    raises it for the card, and no answer can clear another's -- the same
    blocker-wins rule `adult_need_flags` applies within one guest. Every field
    on the summary is a boolean, so this needs no per-field list to drift.
    """
    merged: dict[str, bool] = {}
    for summary in summaries:
        for field, value in summary.model_dump().items():
            merged[field] = merged.get(field, False) or bool(value)
    return AccessibilityFlagSummary(**merged)


def _has_child_under_two(children: list[Any], session_start: date | None) -> bool:
    """Whether ANY child is under 24 months at session start.

    Computed from `persons.birthdate` against `camp_sessions.start_date`,
    never from `persons.age` -- that column is CampMinder's `yy.mm` snapshot
    and thresholding on it is forbidden (see `INFANT_BED_EXEMPT_MONTHS`'s doc
    for the measured miscounts).

    ⚠️ OPPOSITE POLARITY from `_consumes_a_bed` on every unknown, and on
    purpose. The bed rule falls back toward KEEPING the bed, because
    over-stating a party reads as "look at this" while under-stating it reads
    as "room for more". This flag draws an ICON that asserts knowledge --
    "there is a child under two here" -- so a missing or unparseable
    birthdate, or an unreadable session start, contributes FALSE: an absent
    mark reads as "nothing known", never as "no baby". The age == 0.0
    unknown-sentinel guard is likewise not copied over -- it exists to stop a
    bed being REMOVED on a sentinel's strength, and no bed rides on this.
    """
    if session_start is None:
        return False
    for child in children:
        birthdate = _as_date(_s(child, "birthdate"))
        if birthdate is None:
            continue
        if _completed_months(birthdate, session_start) < UNDER_TWO_MONTHS:
            return True
    return False


def _has_bed_exempt_child(children: list[Any], session_start: date | None) -> bool:
    """Whether ANY child is discounted from `party_size` by the bed rule.

    Deliberately a thin any() over `_consumes_a_bed` itself -- one
    calculation, shared with the bed count, so the baby mark's "doesn't count
    toward capacity" note and `party_size` can never disagree (the kindred#2072
    one-calculation intent). That reuse imports the bed rule's conservatism
    wholesale: the unknown-age sentinel, a missing birthdate, or an unreadable
    session start all KEEP the bed there, and a kept bed is never claimed
    exempt here. Always a subset of `_has_child_under_two` (18 < 24, same
    birthdate source, same session date).
    """
    return any(not _consumes_a_bed(child, session_start) for child in children)


def _adult_display_name(adult: Any) -> str:
    """A `family_camp_adults` row's name, coalesced.

    `name` is the COLUMN OF RECORD for an attending adult, and the split
    columns are a best-effort Adult-1/2-only extra: first_name/last_name are
    empty for all adult_number 3-5 rows in every measured year, and
    last_name is empty for all of 2026 (kindred#1945).

    THE FALLBACK IS LOAD-BEARING -- do not "simplify" it away on the grounds
    that `name` is authoritative. Re-measured against production 2026-08-09:
    nearly all rostered 2026 households have a non-blank `name`, and the
    fallback rescues almost all of the rest. For those it is the only thing
    that renders an adult at all. Equally, never
    conclude a row is empty from the split columns alone: many real adults
    across 2022-2026 are blank in first_name/last_name and populated in
    `name`.
    """
    return _s(adult, "name") or f"{_s(adult, 'first_name')} {_s(adult, 'last_name')}".strip()


def _map_point(record: Any) -> tuple[float | None, float | None]:
    """A unit's map coordinates, with the unset pair reported as unset.

    PAIR-level, deliberately, and NOT the per-field treatment `sleeps` gets a
    few lines above (kindred#1941). `sleeps` maps 0 -> None because zero beds
    is never a meaningful answer. Coordinates are normalised 0-1 fractions --
    observed x 0.074-0.888, y 0.154-0.761 -- so a zero on ONE axis is a unit
    sitting exactly on the map edge, which is legitimate. Only both axes at
    zero is the "never positioned" signal `LodgingUnitForm` leaves behind when
    it omits the key.

    `_f` sees a single field and structurally cannot make this call, which is
    why this reads both. Do not replace it with an `_f_or_none()`: that ships
    a bug for a unit at (0, 0.47).

    The frontend keeps its own `hasCoordinates` guard (`mapModel.ts`) --
    defense in depth, and it is the guard that has been holding this up so
    far.
    """
    x = _f(record, "map_x")
    y = _f(record, "map_y")
    if x == 0 and y == 0:
        return None, None
    return x, y


def resolved_units(row: Any) -> list[Any]:
    """The unit RECORDS a placement row resolves to, in stored relation order.

    Shared with the write layer's copy operation, which needs the same answer
    in ids: a scenario seeded by resolving a row differently from how the
    roster reads it would disagree with the mirror it was copied from.

    Order comes from `row.units` (the relation's own stored id order), not
    from iterating `row.expand["units"]`. Expand comes back from an IN-clause
    query and PocketBase does not promise that order matches the field's
    stored order, so reading expand's own order would let a merged slot's
    label -- and its unit_codes -- reorder between requests.

    An id in `units` with no matching record in `expand["units"]` names a unit
    that no longer exists -- the DB permits a relation to outlive its target --
    and is dropped rather than surfacing as a placeholder.
    """
    by_id = {_s(u, "id"): u for u in (getattr(row, "expand", None) or {}).get("units") or []}
    return [by_id[uid] for uid in (getattr(row, "units", None) or []) if uid in by_id]


def placement_grain(row: Any) -> tuple[str, int] | None:
    """("person" | "household", cm_id), or None for a row with neither.

    A person row OVERRIDES its household's, which is the dual grain the
    assignment tables were built around: family camp places households, adult
    weekends place people, and a grandparent housed apart from their family is
    a household row plus one person override.

    Shared with the write layer for the same reason `resolved_units` is: the
    copy must key a seeded row exactly as the roster will read it back.
    """
    person_cm_id = _i(row, "person_cm_id")
    if person_cm_id > 0:
        return "person", person_cm_id
    household_cm_id = _i(row, "household_cm_id")
    if household_cm_id > 0:
        return "household", household_cm_id
    return None


def _request_blocks(values: Sequence[RequestValueRow]) -> list[RequestTextBlock]:
    """One block per SOURCE FIELD, one entry per distinct answer inside it.

    kindred#2330, owner ruling 2026-08-17. BOTH dimensions render: which form
    an answer came from, and which child said it. The `'; '` join destroyed
    both, and recovering only one leaves the other still lost.

    Rules, each of which is a measured fact about the 2026 production
    snapshot rather than a preference:

    * Dedup is per FIELD, on case-folded text -- not per household. Today's
      ingest dedupes across fields, which hides the rostered households
      whose same sentence really was written into two different questions;
      splitting by field re-exposes them, correctly.
    * A repeated answer collapses to ONE entry naming EVERY contributor. Over
      a third of (household, field) sibling groups are exact duplicates --
      one parent's answer copied onto each child's record -- so rendering it
      twice is noise, while dropping a name misstates who asked. The others
      genuinely disagree and stay separate.
    * Blocks follow `REQUEST_TEXT_SOURCES`: family-authored first, staff notes
      last. Entries within a block sort by contributor then text, so the
      panel does not reshuffle between requests because PocketBase paged the
      rows back in a different order.
    * An unregistered source field is DROPPED, not rendered under a label
      nobody approved -- `Do Not Share Bunk With` is the live case, excluded
      by the ruling's silence.
    * A blank contributor is dropped rather than rendered as an empty
      sub-label over a real request.

    Nobody is filtered here: `_withhold_private_notes` takes the blocks out for
    a caller without `bunking.manage`, families' and staff's alike.
    """
    by_field: dict[str, dict[str, tuple[str, list[str]]]] = {}
    for value in values:
        if request_text_source_order(value.source_field) >= len(REQUEST_TEXT_SOURCES):
            continue
        text = value.text.strip()
        if not text:
            continue
        entries = by_field.setdefault(value.source_field, {})
        # FIRST spelling of the text wins the render; later ones only add
        # their author. Two children carrying one parent's answer differ in
        # capitalisation often enough that picking arbitrarily would make the
        # panel flicker between syncs.
        _, contributors = entries.setdefault(text.casefold(), (text, []))
        name = _person_display_name(value.person) if value.person is not None else ""
        if name and name not in contributors:
            contributors.append(name)

    blocks: list[RequestTextBlock] = []
    for source_field in sorted(by_field, key=request_text_source_order):
        entries_for_field = [
            RequestTextEntry(text=text, contributors=sorted(contributors, key=str.casefold))
            for text, contributors in by_field[source_field].values()
        ]
        entries_for_field.sort(key=lambda entry: ((entry.contributors or [""])[0].casefold(), entry.text.casefold()))
        blocks.append(
            RequestTextBlock(
                source_field=source_field,
                authorship=request_text_authorship(source_field),
                entries=entries_for_field,
            )
        )
    return blocks


def _withhold_private_notes(roster: WeekendRosterResponse) -> None:
    """Take what families and staff WROTE off a roster, in place.

    Owner ruling, 2026-12-24: a weekend's notes need `bunking.manage`, the same
    as summer's private camper notes (`original_bunk_requests`,
    `subject_notes`). It replaces kindred#2398's "a household's own ask is open
    to everyone". Names, cabins, counts, the share question's own choices and
    the need flags stay: they are answers picked from a list, not notes.

    Done once, on the finished payload, because the reads behind it are cached
    per year and shared by every caller. The guest's Jotform request is not
    here: `include_bunking_request` never reads it for such a caller.
    """
    for party in roster.parties:
        party.arrival_eta = ""
        party.share.request_text = ""
        party.share.request_blocks = []
        party.share.anything_else = ""
        party.share.additional_adults = ""
        party.share.special_occasions = ""
    for unit in roster.units:
        unit.reason = ""
        for write_in in unit.write_ins:
            write_in.note = ""


def _person_display_name(person: Any) -> str:
    return f"{_person_first_name(person)} {_s(person, 'last_name')}".strip()


def _person_first_name(person: Any) -> str:
    """The name in front of the last name: the nickname when it says something new, else the first name."""
    return _nickname(person) or _s(person, "first_name")


def _nickname(person: Any) -> str:
    return distinct_nickname(_s(person, "first_name"), _s(person, "preferred_name"), _s(person, "last_name"))


def _person_legal_name(person: Any) -> str:
    """`PartyAdult.legal_name`: "" unless `_person_display_name` leads with a nickname."""
    return f"{_s(person, 'first_name')} {_s(person, 'last_name')}".strip() if _nickname(person) else ""


def _guest_identity(person: Any) -> GuestIdentity:
    """The guest panel's header and strip (kindred#2754). Blank stays blank."""

    def answer(field: str) -> str:
        return _s(person, f"{field}_write_in").strip() or _s(person, f"{field}_name").strip()

    return GuestIdentity(
        first_name=_s(person, "first_name").strip(),
        last_name=_s(person, "last_name").strip(),
        preferred_name=_nickname(person),
        gender=_s(person, "gender").strip(),
        pronouns=answer("gender_pronoun"),
        gender_identity=answer("gender_identity"),
        home_city=person_location(person) or "",
        retired_at=_s(person, "retired_at"),
    )


def _name_key(name: str) -> str:
    """Casefolded, whitespace-collapsed -- how a typed slot name matches a person."""
    return " ".join(name.split()).casefold()


def _stored_nickname_key(person: Any) -> str:
    """The nickname as CampMinder stores it, with the last name: a form may hold the spelling the card does not print
    ("AnnaLise" of Anna Lise, or one in quotes). The first name stands in when there is none."""
    nickname = _name_key(_s(person, "preferred_name") or _s(person, "first_name"))
    last = _name_key(_s(person, "last_name"))
    return nickname if nickname.endswith(f" {last}") else _name_key(f"{nickname} {last}")


def _slot_is_nickname_of(slot: PartyAdult, person: Any) -> bool:
    """The typed slot is this person under a nickname: the SAME last name, and
    a first name that is the person's legal first name's nickname, or the
    other way round ("Sam Chen" for Samuel Chen).

    `is_nickname_of` reads only directed nickname pairs, so two full names
    that merely share a short form (Christopher, Christina) never match.

    The LEGAL first name decides, and the preferred one only stands in when
    there is no legal one. A preferred name is usually itself a short form,
    so matching against it would let it bridge two full names: Samantha who
    goes by "Sam" would take a "Samuel Chen" slot, merging two real people.
    A preferred name typed exactly is still matched, by the exact pass.
    """
    last = _name_key(_s(person, "last_name"))
    typed = _name_key(slot.display_name)
    if not last or not typed.endswith(f" {last}"):
        return False
    typed_first = typed[: -len(last) - 1].strip()
    first = _s(person, "first_name").strip() or _s(person, "preferred_name").strip()
    return bool(first) and is_nickname_of(typed_first, first)


def _match_adult_reg_slots(slots: list[PartyAdult], people: list[tuple[Any, int]]) -> dict[int, PartyAdult]:
    """Which family-form slot, if any, each joining Adult Reg adult was typed into.

    A matched adult is ONE bed, flagged; an unmatched one is added. Two passes:

    1. Exact name, preferred (as printed or as stored) or legal. A slot is claimed once, so two adults
       of one name (Sr/Jr) never share it -- the second is added.
    2. Nickname (`_slot_is_nickname_of`), ONLY when it is unambiguous both
       ways: the adult fits exactly one open slot, and no other joining adult
       fits that slot ("Sam" with both a Samuel and a Samantha joining matches
       neither). A wrong merge hides a real person's bed; a missed one counts
       a bed twice, which staff can see and correct. So a doubt is a miss.
    """
    open_slots = [slot for slot in slots if not slot.adult_reg]
    matched: dict[int, PartyAdult] = {}
    for person, person_cm_id in people:
        keys = {
            _name_key(_person_display_name(person)),
            _name_key(f"{_s(person, 'first_name')} {_s(person, 'last_name')}"),
            _stored_nickname_key(person),
        }
        slot = next((s for s in open_slots if _name_key(s.display_name) in keys), None)
        if slot is not None:
            matched[person_cm_id] = slot
            open_slots.remove(slot)

    remaining = [(person, cm_id) for person, cm_id in people if cm_id not in matched]
    for person, person_cm_id in remaining:
        fits = [slot for slot in open_slots if _slot_is_nickname_of(slot, person)]
        if len(fits) != 1:
            continue
        slot = fits[0]
        if sum(1 for other, _ in remaining if _slot_is_nickname_of(slot, other)) != 1:
            continue
        matched[person_cm_id] = slot
        open_slots.remove(slot)
    return matched


def _party_adult(adult: Any) -> PartyAdult:
    """A `family_camp_adults` row as the wire sees it.

    ONE mapping, shared by the roster's party and kindred#2073's per-year
    journey party, because they are the same thing seen at two grains: a
    journey year IS a household's party for that year. Two mappings would
    drift, and the drift would be invisible -- both render fine in isolation.
    """
    return PartyAdult(
        adult_number=_i(adult, "adult_number"),
        display_name=_adult_display_name(adult),
        last_name=_s(adult, "last_name").strip(),
        relationship=_s(adult, "relationship_to_camper"),
    )


def _by_party(rows: Iterable[Any], key: Callable[[Any], int]) -> dict[int, list[Any]]:
    """Rows grouped by a positive party cm_id; a row with none is dropped."""
    out: dict[int, list[Any]] = {}
    for row in rows:
        cm_id = key(row)
        if cm_id > 0:
            out.setdefault(cm_id, []).append(row)
    return out


def _expanded_cm_id(row: Any, relation: str, field: str) -> int:
    related = (getattr(row, "expand", None) or {}).get(relation)
    return _i(related, field) if related is not None else 0


def _last_year_adult_cabins(
    value_rows: list[Any],
    attendee_rows: list[Any],
    housing_names: HousingNameResolver,
    *,
    year: int,
    board_session_cm_id: int,
    live_rows: Sequence[Any] = (),
    lineages: SessionLineages | None = None,
) -> dict[int, str]:
    """Each adult-weekend guest's cabin in `year`, keyed by person cm_id
    (kindred#2767).

    The adult journey's answer (`named_adult_cabins`, the same composition
    `PersonHousingService` runs for one person), computed once over a whole
    cohort: the allowlisted cabin values and the ENROLLED adult attendee rows
    of one season, grouped by guest, named through the ONE resolver
    `build_roster` already holds (kindred#2332). A guest with no enrolled
    adult weekend that season gets nothing: a cancelled year's cabin never
    attributes. Two weekends that season -> `pick_year_cabin`'s preference.

    `live_rows` are the season's CampMinder-layer rows (kindred#2775), read
    only once `year` is a live-housing season; where every one of a guest's
    enrolled weekends has one, they replace the rule, exactly as on the
    journey.
    """
    values_by_person = _by_party(value_rows, lambda row: _expanded_cm_id(row, "person", "cm_id"))
    attendance_by_person = _by_party(attendee_rows, lambda row: _i(row, "person_id"))
    live_by_person = _by_party(live_rows, lambda row: _i(row, "person_cm_id"))

    # The board's own run in `year` by lineage, resolved once for the whole cohort. `year` is the PRIOR
    # season, so the board's season is `year + 1`.
    lineage_ids = last_year_session_cm_ids(lineages, board_year=year + 1, board_cm_id=board_session_cm_id, season=year)

    out: dict[int, str] = {}
    for person_cm_id in set(values_by_person) | set(live_by_person):
        attendance = attendance_by_person.get(person_cm_id, [])
        weekends = adult_weekends_from_rows(attendance)
        if not weekends:
            continue
        cabins = named_adult_cabins(
            cabin_values_from_rows(values_by_person.get(person_cm_id, [])),
            weekends,
            live_names(live_by_person.get(person_cm_id, []), housing_names.display_name_for_unit_ids),
            housing_names.resolve_codes,
            housing_names.display_name,
            enrolled_sessions_by_year(attendance),
        )
        picked = pick_year_cabin(
            cabins,
            weekends,
            year=year,
            prefer_session_cm_id=board_session_cm_id,
            lineage_session_cm_ids=lineage_ids,
        )
        if picked is not None and picked.cabin_name:
            out[person_cm_id] = picked.cabin_name
    return out


def _last_year_family_live_cabins(
    enrolled_rows: list[Any],
    live_rows: Sequence[Any],
    housing_names: HousingNameResolver,
    *,
    year: int,
    board_session_cm_id: int,
    lineages: SessionLineages | None = None,
) -> dict[int, str]:
    """Each household's cabin in `year` from the CampMinder layer, keyed by
    household cm_id -- only for a household every one of whose ENROLLED
    family weekends that season has a live row (kindred#2775). Every other
    household is absent, and the caller keeps today's one-cabin-for-the-year
    string. Two weekends -> the board's own weekend (CampMinder reuses its
    id every season), else the latest-ending one, as on the adult card."""
    enrolled_by_household = _by_party(enrolled_rows, lambda row: _expanded_cm_id(row, "person", "household_id"))
    live_by_household = _by_party(live_rows, lambda row: _i(row, "household_cm_id"))

    lineage_ids = last_year_session_cm_ids(lineages, board_year=year + 1, board_cm_id=board_session_cm_id, season=year)

    out: dict[int, str] = {}
    for household_cm_id, rows in live_by_household.items():
        enrolled = [row for row in enrolled_by_household.get(household_cm_id, []) if _i(row, "year") == year]
        # COVERAGE IS KEYED ON THE WEEKEND'S ID, never on whether its end date
        # parses: an undated enrollment with no live row must still hold the
        # year on today's rule. The dated `weekends` are only the tie-breaker.
        enrolled_sessions = {cm_id for row in enrolled if (cm_id := _expanded_cm_id(row, "session", "cm_id")) > 0}
        weekends = adult_weekends_from_rows(enrolled)
        names = live_names(rows, housing_names.display_name_for_unit_ids)
        live = live_cabins_for_year(
            year,
            enrolled_sessions,
            {session: name for (live_year, session), name in names.items() if live_year == year},
        )
        if live is None:
            continue
        picked = pick_year_cabin(
            [
                AttributedCabin(year=year, session_cm_id=session, cabin_name=name, cabin_name_raw="")
                for session, name in live.items()
            ],
            weekends,
            year=year,
            prefer_session_cm_id=board_session_cm_id,
            lineage_session_cm_ids=lineage_ids,
        )
        if picked is not None:
            out[household_cm_id] = picked.cabin_name
    return out


def _age_at(birthdate: date, as_of: date) -> float | None:
    """Completed years.months at `as_of`, in the same yy.mm encoding
    `persons.age` uses (kindred#2420).

    Built on `_completed_months` -- the same whole-month arithmetic
    `_consumes_a_bed` already trusts for the infant-bed rule -- so a
    historical age and an infant-bed decision can never disagree about how
    a month is counted.

    A negative month count means `as_of` predates the birth -- bad data, not
    a valid age -- and is reported as unknown rather than a nonsense
    negative number.
    """
    total_months = _completed_months(birthdate, as_of)
    if total_months < 0:
        return None
    years, months = divmod(total_months, 12)
    return float(f"{years}.{months:02d}")


def is_past_season(year: int) -> bool:
    """Whether `year` is before the calendar year it is now on the West Coast: summer's line between a season that
    shows today's age and one that shows the age people were (`frontend/src/utils/displayAge.ts`)."""
    return year < pacific_today().year


def _shown_age(person: Any, as_of: date | None) -> float | None:
    """The age every weekend surface shows for a person, yy.mm; None when unknown.

    `as_of` None is this season or a coming one: CampMinder's own `persons.age` (kindred#2088), where 0 means no
    birthdate on file. A day is a past season, whose ages are worked out from the birthdate at that day (owner ruling
    2026-12-26, kindred#2819): `persons.age` is the age at the row's last sync, which for a past weekend is far too
    old. With no readable birthdate a past age is blank, never the stored one.
    """
    if as_of is None:
        return _f(person, "age") or None
    birthdate = _as_date(_s(person, "birthdate"))
    return _age_at(birthdate, as_of) if birthdate is not None else None


def _party_child(
    child: Any,
    *,
    as_of: date | None = None,
    session_cm_ids: Sequence[int] = (),
    session_start: date | None = None,
) -> PartyChild:
    """A `persons` row as the wire sees it. See `_party_adult` on sharing.

    `session_cm_ids` is the same kind of journey-only argument `as_of` is
    (kindred#2393): the weekends THIS child attended that year, earliest
    first. `_build_household_parties` omits it and publishes an empty list,
    because the roster is already one weekend and a per-child weekend list
    there would restate the page's own title once per camper.

    `as_of` is the ONE thing that lets this stay one mapping instead of
    forking (kindred#2420). `build_household_journey` passes it for every
    year, and the roster passes its weekend's first day once the season is
    past (kindred#2819); this season's roster and a coming one leave it out
    and show CampMinder's own age. The rule itself is `_shown_age`.
    """
    # The under-two reference date: the historical year's start on a journey
    # row (`as_of`), this weekend's start on the roster (`session_start`, the
    # same day a past roster passes as `as_of`).
    # Same birthdate source and same threshold as `_has_child_under_two`, so
    # the per-child mark and the household flag cannot disagree.
    under_two_ref = as_of if as_of is not None else session_start
    under_two_birthdate = _as_date(_s(child, "birthdate"))
    is_under_two = (
        under_two_ref is not None
        and under_two_birthdate is not None
        and _completed_months(under_two_birthdate, under_two_ref) < UNDER_TWO_MONTHS
    )
    return PartyChild(
        person_cm_id=_i(child, "cm_id"),
        display_name=_person_display_name(child),
        legal_name=_person_legal_name(child),
        # The same column `_person_display_name` appends, sent separately so
        # the client never has to split it back off (kindred#2180) -- some of
        # 2026's rostered children have a SPACE inside their own last_name,
        # for which that split is wrong.
        last_name=_s(child, "last_name"),
        # persons.age is CampMinder's yy.mm as a REAL (kindred#2088): 0.06 is a
        # real 6-month-old, not a rounding artifact, so `_shown_age` reads the
        # raw float, not _i()'s truncated int.
        #
        # DO NOT threshold the infant discount on this field, here or
        # client-side (kindred#2046). yy.mm means months never exceed `.11`, so
        # `age < 1.5` is really "under 24 months" -- on 2026's rostered
        # cohort far more children than the derived rule. `_consumes_a_bed`
        # reads `birthdate` instead.
        age=_shown_age(child, as_of),
        is_under_two=is_under_two,
        grade=_i(child, "grade") or None,
        grade_name=_s(child, "grade_name") or None,
        # A LIST COPY, not the caller's own: the journey builds one list per
        # (year, child) and a shared reference would let a later mutation
        # reach a wire object already handed out.
        session_cm_ids=list(session_cm_ids),
    )


def _children_oldest_first(children: list[Any]) -> list[Any]:
    """The order every surface prints a household's children in."""
    return sorted(children, key=lambda c: -(_f(c, "age") or 0.0))


def _child_identity(person: Any) -> Any:
    """The same key `PartyChild.person_cm_id` is published under.

    CampMinder id when there is one; the PB record id string otherwise, for
    the rare person row with neither -- kept rather than collapsed onto
    every other anonymous sibling. Shared by `build_household_journey`'s
    dedup (`seen_by_year`) and its per-child session lookup
    (`session_start_by_year`) so the two can never disagree about which
    child is which.
    """
    return _i(person, "cm_id") or str(getattr(person, "id", ""))


def _session_order(entry: HouseholdJourneySession) -> tuple[int, date, int]:
    """A season read left to right (kindred#2393).

    Start date first, because that is the order staff say the weekends in;
    the CampMinder id breaks a tie, so two weekends opening on the same day
    print in a stable order rather than in whatever order the attendee rows
    happened to arrive.

    A weekend with no readable `start_date` sorts LAST rather than first. An
    unparseable date is an unknown, and `date.min` would file the unknown at
    the head of the season -- claiming a position the data does not support,
    in the one spot a reader trusts most.
    """
    start = _as_date(entry.start_date)
    if start is None:
        return (1, date.min, entry.session_cm_id)
    return (0, start, entry.session_cm_id)


def _housing_state(cabin: str, year_has_any_cabin: bool) -> HousingState:
    """What is known about one household's housing in one year (kindred#2073).

    ⚠️ AN EMPTY CABIN IS NOT MISSING DATA, and the second argument is the
    whole reason this is a function rather than a ternary: the SAME blank
    means two different things depending on whether the year recorded housing
    for anybody at all (`LodgingRepository.year_has_any_cabin`).

    * 2017-2021 record family registrations and ZERO cabin assignments,
      so nothing can be said -- "unknown".
    * 2022-2025 and 2026 record cabins for other households, so a blank is a
      real absence -- "not_placed". The client words it: "not yet placed" for
      the season being worked, "no cabin on file" for a past one.

    Derived from the data rather than from a hard-coded 2022 floor, so the
    boundary moves when the data does -- when 2026 fills in, nothing here
    changes, and if housing history is ever backfilled to 2019 that year
    stops claiming ignorance on its own.
    """
    if cabin:
        return "placed"
    return "not_placed" if year_has_any_cabin else "unknown"


def _attending_adults(adults: Iterable[PartyAdult]) -> list[PartyAdult]:
    """The adults the card counts as attending: a named, non-placeholder slot (`attendingAdults` on the frontend)."""
    return [adult for adult in adults if is_attending_adult_name(adult.display_name)]


def _name_families(parties: list[RosterParty]) -> None:
    """Each household party's family name: the household's children at THIS weekend session (kindred#3007, owner
    ruling 2026-12-17: "enrolled IN THE SESSION TOGETHER"), so a sibling enrolled only in another session that
    season never joins it; and with no child there, its adults at this weekend ("use the kids at the weekend, and
    if there's none, use the adults at the weekend"). The ONE rule lives in bunking/households/family_name.py; the
    frontend prints `family_name` and never recomputes it.

    An Adult Reg own card (OD-52) holds no child of the weekend, so it is named from its adults. A person-grain
    party keeps its own name and is left unnamed.
    """
    for party in parties:
        if party.grain == "household":
            party.family_name = family_label(
                family_surnames(party.children, _attending_adults(party.adults)), wrapper=True
            )


def _last_token(value: str) -> str:
    """Last whitespace-delimited token. The one heuristic in the chain, reached
    only when no enrolled child on the party carries a last_name.

    For a household its input is the MAILING TITLE, not a name, so its answer
    is wrong whenever the title does not end in the surname -- "The Chen
    Family" files under F. Pinned rather than fixed
    (`test_last_resort_yields_family_for_a_real_mailing_title`), and safe to
    leave that way: every household party has an enrolled child by
    construction, and measured against production ZERO rostered households in
    any year 2022-2026 lack a child `last_name`, so nothing reaches this rung.
    """
    parts = value.split()
    return parts[-1] if parts else ""


def _household_sort_name(children: list[Any], display_name: str) -> str:
    """Surname for a household party, from the ELDEST enrolled child's column.

    `children` arrives oldest-first, so the child rung prefers the eldest
    enrolled camper.

    THERE IS DELIBERATELY NO ADULT RUNG (kindred#1945). This used to read
    `family_camp_adults.last_name` first, on the reasoning that a household's
    surname is its adults'. That column is DEAD UPSTREAM: its two CampMinder
    sources (`Family Camp-P1/P2 Last Name`, cm_id 216785/216786) stopped being
    populated after 2022, so measured against the production snapshot the
    column is empty in 2026 and all but empty in 2023-2025. The rung
    could not fire on any current weekend -- retiring it moved the sort key for
    NONE of the rostered 2026 households -- while its docstring described a
    walk over "adults 1-2" that in fact reached nothing.

    Do NOT reinstate it by deriving a surname from the combined `name` column
    instead. `name` is a whole name typed into a field CampMinder labels "First
    Name" (nearly all 2026 values contain a space), so a last-token split is a
    heuristic, and the rung it would shadow -- the child's `last_name` -- is a
    real column that is actually populated. Never persist such a derivation
    back to the database either; a split that works on most mishandles the rest
    permanently.
    """
    for child in children:
        child_last = _s(child, "last_name")
        if child_last:
            return child_last
    return _last_token(display_name)


def _is_planning_inventory(unit: LodgingUnitSummary) -> bool:
    """Whether this unit is inventory the weekend is planned against.

    THE SAME PREDICATE the board applies in `boardLayout.isPlanningInventory`
    (frontend). If the two drift, the Housing tab and the stats bar describe
    different weekends -- the board drawing one number of cards beside a bar
    reporting more units is exactly the disagreement this shape exists to prevent.

    Reads RESOLVED availability rather than the standing role, so a staff
    cabin released to families for one weekend rejoins the inventory; hiding
    the cabin staff just released would make the release capability useless.

    The converse is deliberately NOT symmetric: a family cabin held back this
    weekend is still inventory, so it stays in `units_total` and counts
    against `units_family_available` rather than dropping out. Permanent
    staff housing was never inventory, so it cannot be "held back".
    """
    return unit.inventory_class != "staff_default" or unit.is_family_available


def resolve_combined(*, default: bool, override: bool | None, session_override: bool | None = None) -> bool:
    """The draw level for one container, resolved through up to two override tiers.

    Highest first: `override` (this scenario's own `lodging_slot_merges` row),
    then `session_override` (the WEEKEND-LEVEL row -- `scenario == ""`,
    1500000140), then `default` (`lodging_units.default_combined`).

    The weekend-level tier exists because a merge is a fact about the
    weekend, not only about a plan: unlike a placement, no sync ever writes a
    draw level, so there is no CampMinder record of truth a writable mirror
    would corrupt. It is seen on the CampMinder mirror itself (`override` is
    always None there -- no scenario means no scenario row) AND inherited by
    every scenario that has not overridden it locally. Same argument
    1500000135 already made for lodging_availability.

    `is None` at EITHER tier means NO ROW at that tier, which inherits down
    to the next one -- it is not False. Flattening either absence to False
    would make it impossible to split a container whose registry default is
    combined with no scenario row present, or to have a scenario un-close a
    weekend-level split with no scenario row of its own (a bare
    `session_override` falling through to `default` while a real
    `session_override = False` got treated the same as "absent" would make a
    weekend-level split unreachable from a scenario that never touched the
    unit).
    """
    if override is not None:
        return override
    if session_override is not None:
        return session_override
    return default


@dataclass(frozen=True)
class OwnWriteIn:
    """One `lodging_write_ins` row, reduced to what a cover needs to say.

    A NORMALISED PROJECTION of the raw PocketBase record, not the record: the
    two column-vs-API translations this table carries (`note` surfaced as
    `reason`, and `_i_or_none`'s 0 -> None for `party_size`) happen ONCE, here,
    rather than at each of the two places that used to read the row.

    ⚠️ `party_size = None` MEANS WHOLESALE, never zero. PocketBase declares
    number columns `NUMERIC DEFAULT 0 NOT NULL`, so an unwritten count stores 0
    and `_i_or_none` maps it back to "nobody recorded a count" -- which every
    layer reads as "this write-in takes the room". A party of nobody would
    consume no spots; those are opposite answers.
    """

    occupant_name: str
    note: str
    party_size: int | None
    # The row's Jotform write-in link (kindred#2759 follow-up), "" for none.
    write_in_key: str = ""


def write_in_rows_by_unit(write_ins: list[Any]) -> dict[str, list[OwnWriteIn]]:
    """The chosen write-in source, indexed by the unit each row names.

    WHICHEVER source the request resolved to -- `lodging_write_ins` on the live
    board, `lodging_write_ins_draft` inside a scenario (kindred#2382). The
    caller has already made that choice, and a scenario REPLACES, so this walks
    exactly one scope's rows.

    ⚠️ A LIST PER UNIT, and the arity is the point. This was
    `written_in_unit_ids`, a `frozenset[str]` -- cardinality discarded by
    construction, so two rows on one unit produced one element and the second
    occupant left the payload entirely, taking their `party_size` out of
    `write_in_demand` and the stats bar with them. `_build_units` collapsed the
    same way through a `dict[unit_id, row]` that kept whichever row the fetch
    returned last. Both are gone; this is the one index both sides read.

    LIVE SINCE THE INDEX MOVED. `idx_lodging_write_in_unique` and
    `idx_lodging_write_in_draft_unique` both key on `occupant_name` since
    kindred#2583 step 8 (`1500000176`), so a second row per unit-weekend is
    now representable and these lists really do hold more than one entry. Until
    then a second row was schema-impossible and nothing downstream could observe
    the difference -- this read path landed ahead of the switch, the way
    kindred#2382 landed two empty tables ahead of the move into them.

    ORDER IS THE FETCH'S. `fetch_write_ins` sorts, and two occupants of one
    cabin have no other natural sequence -- so the board draws them in the
    order the table returns them rather than in one this function invents.

    ONE DEFINITION, read on both sides of the build: `_build_units` consumes it
    on the way to the payload's flat fields and the cover walk consumes it for
    the covers themselves. It is a pure function of the rows, so the two
    readings cannot disagree about a cabin the way two separate derivations
    could -- which is what the `frozenset` version's own docstring warned about
    and what it nonetheless was.
    """
    rows_by_unit: dict[str, list[OwnWriteIn]] = {}
    for row in write_ins:
        rows_by_unit.setdefault(_s(row, "unit"), []).append(
            OwnWriteIn(
                occupant_name=_s(row, "occupant_name"),
                note=_s(row, "note"),
                party_size=_i_or_none(row, "party_size"),
                write_in_key=_s(row, "write_in_key"),
            )
        )
    return rows_by_unit


def write_in_covers(
    units: list[LodgingUnitSummary],
    write_in_rows: Mapping[str, list[OwnWriteIn]],
    capacity_by_code: dict[str, int | None],
) -> dict[str, list[WriteInCover]]:
    """Which write-ins close each unit's space, keyed by unit code.

    THE UNIT A ROW NAMES IS NOT THE ONLY SPACE IT CLOSES. A write-in is a fact
    about a physical space and a building's space contains its rooms', but the
    board draws whichever level the tree resolves to (`drawn_units`) and a
    merge or a split moves that level under staff's feet. A write-in recorded
    on a merged building went silent the moment somebody split it; one recorded
    on a room said nothing on the building's card after a merge. Either way a
    family could be dropped into a space somebody is already sleeping in.

    Order, highest first: the unit's OWN row, else the nearest ANCESTOR's, else
    EVERY written-into descendant beneath it. Own beats inherited because it is
    the more specific statement about the same space; an ancestor beats a
    descendant because a building closed whole says something about every room
    in it, where one room says only that the building is no longer free to let
    whole.

    OWN BEATS DESCENDANT ONLY WHILE OWN IS UNSIZED (kindred#2540 fix-round).
    An unsized own row is a WHOLESALE claim -- "somebody is in this space",
    the same fact the em dash has always printed -- and that claim already
    covers whatever is beneath it, exactly as an ancestor's does. A SIZED own
    row is a different kind of statement: it asserts a headcount, not a claim
    on the whole space, so it does not subsume a separately-recorded room.
    When the unit's own row carries a `party_size`, its written-into
    descendants are appended to the own cover rather than dropped by it --
    the container reads "own, plus every descendant beneath it" instead of
    "own alone". A house of 8 with its own row sized at 2 and all four rooms
    separately written into must still show 8 people accounted for, not 2.

    THE DESCENDANT STEP RETURNS ALL OF THEM (kindred#2381), and that is the
    arity fix. A merged container draws in place of its rooms, so returning the
    first match dropped every other occupant off the board -- several of them on
    one 2026 container -- and made each clear look like a
    failed click as the card re-resolved to the next room.

    ⚠️ AND SO DOES THE OWN STEP, WHICH THIS DOCSTRING USED TO CALL
    SINGLE-ANSWER. "An own row is one row" was true only because
    `idx_lodging_write_in_unique` said so, and the two-write-ins-per-shareable
    -unit work removes that guarantee: a unit's OWN rows are now a list, one
    cover each, in the source's order. The ANCESTOR step really is
    single-answer -- an ancestor chain has exactly one NEAREST member -- but
    that nearest member may itself hold several rows, and every one of them
    covers the unit below.

    ⇒ ONE COVER PER ROW, at every relation. `pairs` names the SOURCE UNITS and
    their relations; the covers are the cross product of that with each
    source's rows. A source in `pairs` is written-into by construction, so its
    row list is never empty.

    Per-branch NEAREST, not every descendant. A written-into bed inside a
    written-into wing is already inside that wing's space, so the wing's row
    speaks for it and returning both would print one space twice. The walk
    therefore stops descending a branch the moment it finds a row on it.

    Ordered by `code` at every level, so two identical payloads never disagree
    about the sequence a card draws its occupants in.

    RESOLVED FROM OWN ROWS ONLY, never transitively through a cover computed
    for somebody else -- which is what keeps a caretaker in room A off room B.
    A closes its building (a whole-house let is no longer available); the
    building does not then close B, because that would take a lettable room off
    the board for no reason.

    Only a write-in travels. A ROLE release is a staff cabin OPENED to families
    for the weekend: it names no occupant and closes nothing, so inheriting it
    would silently open every room beneath a released building.

    WHICH UNITS HOLD ONE IS AN INPUT, not something read off the summary
    (kindred#2382). It used to be `family_available_override is False`, which
    was the only spelling occupancy had while it shared
    `lodging_availability.family_available` with the staff<->family role. The
    two are separate tables now, so this walks the OCCUPANCY source directly and
    a bare `false` surviving on a role row -- which names nobody, and which
    1500000162 leaves none of -- can no longer masquerade as somebody sleeping
    in a cabin.

    Cycle-guarded on both walks. The server refuses to write a parent cycle
    (#1899), but one already in the data must not spin the roster build --
    the same backstop `drawn_units` and the frontend's `coveredCodes` carry.
    """
    # A blank `code` is a valid if unfortunate registry value and would occupy
    # the same key `parent_code == ""` uses for "no parent" -- the collision
    # `drawn_units._parent_of` guards. Excluded here and never looked up.
    by_code = {unit.code: unit for unit in units if unit.code}
    children: dict[str, list[LodgingUnitSummary]] = {}
    for unit in units:
        if unit.parent_code:
            children.setdefault(unit.parent_code, []).append(unit)
    # Sorted so two identical payloads never disagree about the ORDER a card
    # draws its occupants in when a building has several written-into rooms
    # beneath it. It used to settle WHICH single row was named, because only
    # one survived; kindred#2381 returns them all and this now fixes their
    # sequence instead.
    for bucket in children.values():
        bucket.sort(key=lambda child: child.code)

    def _is_written_in(unit: LodgingUnitSummary) -> bool:
        # `write_in_rows` never holds an empty list -- `write_in_rows_by_unit`
        # only creates a key when a row named the unit -- so membership and
        # "holds at least one row" are the same question, and the walk below
        # keeps asking the cheap one.
        return unit.unit_id in write_in_rows

    def _nearest_ancestor(unit: LodgingUnitSummary) -> LodgingUnitSummary | None:
        seen = {unit.code}
        cursor = by_code.get(unit.parent_code) if unit.parent_code else None
        while cursor is not None and cursor.code not in seen:
            if _is_written_in(cursor):
                return cursor
            seen.add(cursor.code)
            cursor = by_code.get(cursor.parent_code) if cursor.parent_code else None
        return None

    def _written_in_descendants(unit: LodgingUnitSummary) -> list[LodgingUnitSummary]:
        """Every written-into descendant, nearest-first on each branch.

        Breadth-first over `code`-sorted buckets, so the result is ordered and
        two identical payloads agree. A branch is not descended past a match:
        the matched unit's space contains whatever is below it, and its row
        already speaks for that space.
        """
        found: list[LodgingUnitSummary] = []
        seen = {unit.code}
        queue = list(children.get(unit.code, []))
        while queue:
            node = queue.pop(0)
            if node.code in seen:
                continue
            seen.add(node.code)
            if _is_written_in(node):
                found.append(node)
                continue
            queue.extend(children.get(node.code, []))
        return found

    covers: dict[str, list[WriteInCover]] = {}
    for unit in units:
        # Blank codes are excluded from BOTH sides, not just the lookup above.
        # `_build_units` reads this map back by code, so one blank-coded row
        # written into would hand its occupant to every other blank-coded row
        # through the shared `""` key -- a unit reporting somebody sleeping in
        # a space on the strength of a row it does not hold.
        if not unit.code:
            continue
        pairs: list[tuple[LodgingUnitSummary, Literal["own", "ancestor", "descendant"]]]
        if _is_written_in(unit):
            pairs = [(unit, "own")]
            # ⚠️ EVERY OWN ROW SIZED, not `unit.party_size is not None`, and
            # the generalisation is a RULING rather than a refactor (the
            # two-write-ins spec's OQ-4, answered at its own lean and open to
            # the owner re-ruling it).
            #
            # kindred#2540 ruled "OWN BEATS DESCENDANT ONLY WHILE OWN IS
            # UNSIZED": an unsized own row is a WHOLESALE claim on the space
            # and already covers whatever is beneath it, where a sized one
            # asserts a headcount and does not. That branches on ONE
            # `party_size`, and a unit holding one sized own row beside one
            # unsized one has no answer under it.
            #
            # An unsized row means the same thing whatever sits beside it, so
            # ANY unsized own row is still a wholesale claim: the own rows
            # subsume the descendants unless EVERY one of them is sized. The
            # alternative -- a sized row beside it re-admitting the
            # descendants -- would make adding a measured party to a space
            # somebody has claimed whole report the space as LARGER.
            #
            # IDENTICAL AT ONE ROW, which is what keeps this dark: with a
            # single own row `all(... is not None)` is exactly
            # `unit.party_size is not None`, the expression it replaces.
            if all(row.party_size is not None for row in write_in_rows[unit.unit_id]):
                # SIZED, not wholesale -- see the docstring's "OWN BEATS
                # EVERYTHING ELSE ONLY WHILE OWN IS UNSIZED". The own row
                # asserts a headcount rather than a claim on the whole space,
                # so it subsumes nothing: every written-into descendant still
                # contributes its own cover beside it, and a whole-house let
                # ABOVE it still takes the card.
                #
                # THE ANCESTOR HALF WAS THE FINAL SCAN'S FINDING 1, and it is
                # the direction that had arithmetic and no rule.
                # `_nearest_ancestor` was not consulted at all for a unit that
                # is itself written into, so a room of 3 inside a house let
                # whole, carrying its own count of 1, resolved to
                # `consumed=1` -> 2 free beds -> OPEN, and the bar offered two
                # beds in a room nobody can enter. Harmless while occupancy was
                # absolute; live the moment a count turns precedence into
                # arithmetic.
                ancestor = _nearest_ancestor(unit)
                if ancestor is not None:
                    pairs.append((ancestor, "ancestor"))
                pairs.extend((descendant, "descendant") for descendant in _written_in_descendants(unit))
        else:
            ancestor = _nearest_ancestor(unit)
            if ancestor is not None:
                pairs = [(ancestor, "ancestor")]
            else:
                pairs = [(descendant, "descendant") for descendant in _written_in_descendants(unit)]
        if not pairs:
            continue
        covers[unit.code] = [
            WriteInCover(
                unit_id=source.unit_id,
                unit_code=source.code,
                unit_name=source.name,
                # ⚠️ OFF THE ROW, NOT OFF THE SOURCE SUMMARY. These three used
                # to read `source.occupant_name` / `.reason` / `.party_size` --
                # `LodgingUnitSummary`'s FLAT fields, which hold one row's worth
                # by construction and are populated from the FIRST of them in
                # `_build_units`. Reading them here made a second occupant
                # unrepresentable no matter what the walk found, and kept the
                # wire's occupancy answer split between a singular projection
                # and the list beside it.
                occupant_name=row.occupant_name,
                note=row.note,
                party_size=row.party_size,
                write_in_key=row.write_in_key,
                relation=relation,
                # 0, not the raw lookup, when the SOURCE is retired AND the
                # cover is not the unit's OWN row (kindred#2540 fix-round
                # FINDING 5, narrowed by the validation-fix review's Fix 2).
                # `_effective_sleeps` filters `is_active` only inside a
                # CONTAINER's sum over its leaves -- a leaf looked up directly
                # by code still returns its raw `sleeps` unfiltered, which is
                # right for every other caller of `capacity_by_code` but wrong
                # for a DESCENDANT cover: a retired unit's beds were never
                # counted toward its container's own capacity, so its cover
                # must not consume any either. The cover itself is NOT dropped
                # -- the write-in still names the room -- only the beds it
                # claims are zeroed.
                #
                # ⚠️ IT DOES NOTHING ON AN ANCESTOR COVER, and the comment
                # here used to say "an ANCESTOR or DESCENDANT" as though it
                # did (kindred#2540 final scan, FINDING 5). `write_in_demand`
                # answers an ancestor with a PRE-PASS -- `consumed=capacity`,
                # the whole card -- and returns before the loop that reads
                # `load.capacity` ever runs; `writeInDemand` mirrors that. So
                # the clamped value is never read on that branch, and a
                # retired ancestor still takes the whole card.
                #
                # LEFT AS IS RATHER THAN NARROWED TO `relation == "descendant"`,
                # because the clamp is what the field would need the moment the
                # ancestor branch ever reads a capacity, and zeroing a value
                # nobody reads costs nothing. What was wrong was the comment
                # claiming a mechanism the code does not have -- the same
                # defect `write_in_demand`'s own docstring corrected once
                # already ("the guard is the mechanism").
                #
                # ⚠️ `relation == "own"` IS EXEMPT, and applying the same
                # clamp there was the review's finding. The unit's OWN
                # capacity card still reads its own raw `sleeps` -- there is
                # no container summing it away, because the unit IS the
                # container being asked about. Zeroing an own cover's claim
                # does not correct anything: it RE-OPENS the room --
                # `unit_sleeps=0` -> `consumed=0` -> the retired unit reads as
                # having free beds it does not have. Latent today (the
                # snapshot has every unit active) but reachable wherever an
                # inactive unit still draws -- the map popover does.
                unit_sleeps=(capacity_by_code.get(source.code) if source.is_active or relation == "own" else 0),
            )
            for source, relation in pairs
            # ONE COVER PER ROW -- see the docstring. Every source in `pairs`
            # passed `_is_written_in`, so this inner loop always runs at least
            # once and a source can never silently drop out of the result.
            for row in write_in_rows[source.unit_id]
        ]
    return covers


def _resolve_write_in_covers(
    units: list[LodgingUnitSummary],
    write_in_rows: Mapping[str, list[OwnWriteIn]],
    capacity_by_code: dict[str, int | None],
) -> None:
    """Attach each unit's resolved write-in cover, in place.

    The mutating counterpart to `write_in_covers`, mirroring
    `_resolve_power_coverage`: the pure function is what the tests reason
    about, and this is the one line the response path calls.
    """
    covers = write_in_covers(units, write_in_rows, capacity_by_code)
    for unit in units:
        unit.write_ins = covers.get(unit.code, [])


def _resolve_family_availability(
    units: list[LodgingUnitSummary],
    capacity_by_code: dict[str, int | None],
    write_in_rows: Mapping[str, list[OwnWriteIn]],
    *,
    is_adult: bool,
) -> dict[str, int | None]:
    """Recompute `is_family_available` from the RESOLVED covers, in place.

    `is_adult` selects the adult-weekend write-in rule (kindred#2765): an
    unsized write-in is one guest, not a wholesale claim -- see
    `write_in_demand`. BOTH orchestrators pass it from the weekend's own
    `session_type`, or the lander and the board disagree about which cabins
    are open.

    RETURNS the free-spot map it had to compute anyway (unit_id -> free
    spots), which `_build_counts` sums rather than deriving a second time. Two
    derivations of "how many spots are free" are two answers to the question
    this whole seam exists to make single -- and the second one would have to
    rebuild the same capacity index over the same units to get there.

    THE SIXTH RESOLVER, and the first one whose result a COUNT reads. The five
    amenity resolvers write `*_coverage` fields that only `units` carries, so
    running them on one orchestrator and not the other was invisible until
    kindred#2502; this one moves `units_family_available`,
    `spots_family_available` and the lander's per-weekend numbers, so an
    asymmetry here is a page disagreeing with the page it links to.

    MUST RUN AFTER `_resolve_write_in_covers`. `_build_units` cannot decide
    availability, because a unit's cover can come from a row on a unit built
    after it -- the same reason the cover walk is a second pass. What
    `_build_units` writes is the ROLE-only answer, and this overwrites it.

    Capacity arrives as `capacity_by_code`, built once by the orchestrator from
    `_effective_sleeps` and threaded to the cover walk as well -- the same
    build-once discipline `_BathroomIndex` follows, and for the same reason.
    It is `_effective_sleeps` rather than `unit.sleeps` so a combined house is
    judged on its whole-house total and a written-into ROOM on the room's own
    spots; reading `unit.sleeps` here would judge all production
    containers at `sleeps = 0`. That is the CARD's OWN capacity
    (`capacity_by_code.get(unit.code)`) only -- each LOAD's capacity (the
    spots the covering unit itself claims) reads `cover.unit_sleeps` instead
    of a second `capacity_by_code` lookup, so a source `write_in_covers` has
    already zeroed (a retired unit, kindred#2540 FINDING 5) cannot be
    re-inflated here by looking the same code up a second, unclamped way.

    ⚠️ `write_in_rows` IS THE BLANK-CODE BACKSTOP, and it is why this takes
    a third argument rather than reading covers alone. Only MEMBERSHIP is read
    off it here -- the rows themselves are the cover walk's business -- but it
    is the SAME index that walk is handed rather than a second derivation of
    "which units hold a write-in", which is what the pair used to be. Everything above is
    keyed by CODE, and `write_in_covers` deliberately drops a blank-coded unit
    from both sides of its map -- "" is the key `parent_code == ""` uses for
    "no parent", so one blank-coded row would otherwise hand its occupant to
    every other blank-coded row. That guard is right. But it means a
    blank-coded unit holding its OWN write-in row arrives here with no cover
    and no capacity, resolves to `free is None` -- "no occupancy, ask the role"
    -- and reports OPEN, which is the exact failure this resolver exists to
    remove. `_build_units` used to close it by reading the row directly.

    So a unit whose id is in the write-in source and which the walk gave no
    cover resolves to 0, not None. It is the same 0 `free_family_spots` returns
    for a covered cabin nobody has measured -- "covered, and the remainder is
    not computable" -- which keeps availability derived from `free > 0` alone
    rather than growing a second boolean path. Not live (no production
    unit has a blank code, and no write-in points at one); reachable because
    the admin UI can create one and the schema does not forbid it.
    """
    free_by_unit: dict[str, int | None] = {}
    for unit in units:
        loads = [
            WriteInLoad(
                relation=cover.relation,
                party_size=cover.party_size,
                # The capacity of the unit the ROW names, not this card's --
                # read off `cover.unit_sleeps` itself rather than a second
                # `capacity_by_code.get(cover.unit_code)` lookup (kindred#2540
                # fix-round, FINDING 5's interaction with the declined FINDING
                # 10). The two used to be independent derivations that were
                # merely equal today; FINDING 5 clamps `unit_sleeps` to 0 for
                # a retired source, and a caller still reading
                # `capacity_by_code` directly would silently disagree with
                # what the client is handed. Reading the cover's own field
                # instead makes the server and the wire structurally ONE
                # value rather than two that happen to agree.
                capacity=cover.unit_sleeps,
            )
            for cover in unit.write_ins
        ]
        free = free_family_spots(capacity_by_code.get(unit.code), loads, is_adult=is_adult)
        if free is None and unit.unit_id in write_in_rows:
            # A row the code-keyed walk could not represent -- see the
            # docstring's blank-code paragraph. Covered, and unmeasurable.
            free = 0
        free_by_unit[unit.unit_id] = free
        unit.is_family_available = is_family_available(unit.inventory_class, unit.family_available_override, free)
    return free_by_unit


def drawn_units(units: list[LodgingUnitSummary]) -> list[LodgingUnitSummary]:
    """The units that get a CARD, at the level each tree resolves to.

    THE PYTHON MIRROR of `drawnUnits` in
    `frontend/src/components/weekend/unitLevel.ts`, and the counts' half of
    the invariant `_is_planning_inventory` states for its own predicate: if
    the two drift, the Housing tab and the stats bar describe different
    weekends. Reads the RESOLVED `is_combined` (see `resolve_combined`), never
    `default_combined`, so a scenario merge moves the counts with the board.

    A leaf always draws. A container draws only when combined -- otherwise it
    is pure grouping and the walk descends past it. Nothing beneath a combined
    node draws, because combined means "draw the card here and stop
    descending": two nodes on one root-to-leaf path can both resolve combined
    (a scenario override can set one where an ancestor default already holds)
    and taking the higher is what keeps a room from being counted under a card
    that does not exist.

    Leaf-ness reads the `is_container` FLAG, never child count -- the same
    rule the frontend walk applies, and for the same reason: inferring "this
    is bookable" from an empty child list infers from missing data. Only a
    CONTAINER can block a descendant, which also makes this immune to a stale
    `is_combined` on a leaf. The admin form clears `default_combined` when "is
    a building" is unticked, so nothing writes that combination any more -- but
    rows saved before it did still carry it, and no migration went back for
    them.

    Cycle guard for the same reason `coveredCodes` carries one: the server
    guards against WRITING a cycle (`guardUnitParentCycle`, #1899), but a
    cycle already in the data must not hang a request. A cycle BLOCKS rather
    than merely stopping the walk -- see the comment at the guard for why
    that is what keeps this in step with the frontend.

    A blank `code` is a valid, if unfortunate, registry value, and `by_code`
    is keyed on it -- so a row with no code occupies the SAME `""` key that
    `parent_code == ""` uses to mean "no parent". `_parent_of` is the guard:
    an empty code is looked up as "no parent" and never handed to `by_code`,
    so a root can never be misread as a child of whichever row happens to
    have a blank code.
    """
    by_code = {unit.code: unit for unit in units}

    def _parent_of(code: str) -> LodgingUnitSummary | None:
        return by_code.get(code) if code else None

    drawn: list[LodgingUnitSummary] = []
    for unit in units:
        if unit.is_container and not unit.is_combined:
            continue
        seen = {unit.code}
        cursor = _parent_of(unit.parent_code)
        blocked = False
        while cursor is not None:
            if cursor.code in seen:
                # A CYCLE BLOCKS, rather than merely stopping the walk. The
                # frontend mirror seeds from ROOTS, so a unit whose ancestry
                # loops has no path from one and is never visited there --
                # it draws no card. Falling through to "not blocked" here
                # would count a unit the board will not draw, which is the
                # precise drift this function exists to prevent. The party
                # placed there rails to `offBoard`, which `buildBoard` is
                # total over, so nobody is lost either way.
                blocked = True
                break
            seen.add(cursor.code)
            if cursor.is_container and cursor.is_combined:
                blocked = True
                break
            cursor = _parent_of(cursor.parent_code)
        if not blocked:
            drawn.append(unit)
    return drawn


class _BathroomIndex(NamedTuple):
    """The unit tree, built ONCE per roster/summary call from the unit
    registry and threaded through to every consumer, rather than rebuilt per
    consumer -- the same "compute across all units, read per party" split
    `_build_units` already uses for `group_members`.

    THREE consumers share it: `_resolve_party_bathroom` (via
    `_build_parties`); `_effective_sleeps` (module level, walking
    `leaf_codes_under` to total a combined container's rooms since
    kindred#2041, and a standalone function rather than `_build_counts`'s own
    closure since kindred#2503, because `write_in_covers`' `capacity_by_code`
    needed it too); and that `capacity_by_code` build in `build_roster`
    itself, the newest caller. Every orchestrator (`build_roster`,
    `build_summary`'s per-weekend `_entry`) builds ONE instance right after
    `_build_units` and passes it to all of them -- building a second one from
    the same `units` list was caught in review on kindred#2041's PR and is
    exactly the duplicate work this docstring already warned against.
    """

    units_by_code: dict[str, LodgingUnitSummary]
    # Immediate children only, keyed by the PARENT's code. Nesting (a
    # container inside a container, e.g. an apartment under a larger
    # block) is walked at read time in `leaf_codes_under`, mirroring
    # `drawn_units`' own upward walk of the same `parent_code` relation.
    children_by_parent: dict[str, tuple[LodgingUnitSummary, ...]]
    group_members: dict[str, frozenset[str]]

    @classmethod
    def build(cls, units: list[LodgingUnitSummary]) -> _BathroomIndex:
        units_by_code = {unit.code: unit for unit in units}

        children: dict[str, list[LodgingUnitSummary]] = {}
        for unit in units:
            if unit.parent_code:
                children.setdefault(unit.parent_code, []).append(unit)

        group_members: dict[str, set[str]] = {}
        for unit in units:
            if unit.bathroom_group:
                group_members.setdefault(unit.bathroom_group, set()).add(unit.code)

        return cls(
            units_by_code=units_by_code,
            children_by_parent={code: tuple(rows) for code, rows in children.items()},
            group_members={group: frozenset(codes) for group, codes in group_members.items()},
        )

    def leaf_codes_under(self, container_code: str) -> frozenset[str]:
        """Every LEAF unit code under a container, walking the tree.

        Recurses rather than reading one level, because a container's own
        children may themselves be containers. Cycle-guarded for the same
        reason `drawn_units` guards its walk: a cycle already in the data
        must not hang a request.
        """
        leaves: set[str] = set()
        seen: set[str] = {container_code}
        stack = list(self.children_by_parent.get(container_code, ()))
        while stack:
            child = stack.pop()
            if child.code in seen:
                continue
            seen.add(child.code)
            if child.is_container:
                stack.extend(self.children_by_parent.get(child.code, ()))
            else:
                leaves.add(child.code)
        return frozenset(leaves)

    def ancestor_codes(self, code: str) -> tuple[str, ...]:
        """Every ancestor of `code`, NEAREST FIRST -- the ONE upward walk.

        The mirror of `leaf_codes_under` above, and it exists for the same
        single-implementation reason: two walks over one tree are free to
        drift. Added for the amenity roll-down ruling of 2026-08-30 (*"things
        can always roll DOWNWARDS, not up"*), which needs to ask whether
        anything ABOVE a unit asserts an amenity.

        `drawn_units` keeps its own inline `_parent_of` climb and is
        deliberately NOT refactored onto this. That walk also tests
        `is_combined` as it goes, stops at the highest combined node, and
        BLOCKS on a cycle rather than merely halting -- a different traversal
        wearing a similar shape. Folding a board-drawing rule into the walk
        the amenity resolvers share is how one of them would acquire the
        other's behaviour by accident.

        Cycle-guarded exactly as the downward walk is: the server guards
        against WRITING a cycle (`guardUnitParentCycle`, kindred#1899), but a
        cycle already in the data must not hang a request. Unlike
        `drawn_units` a cycle here simply STOPS the climb -- there is no
        card to withhold, and the ancestors found before the loop closed are
        real ancestors whose assertions still count.

        A BLANK `parent_code` IS NEVER LOOKED UP, which is `drawn_units`'
        `_parent_of` guard on this walk. A blank `code` is a valid if
        unfortunate registry value and `units_by_code` is keyed on it, so a
        row with no code occupies the same `""` key that `parent_code == ""`
        uses to mean "no parent"; without the guard every root would inherit
        from whichever row happens to have a blank code.
        """
        ancestors: list[str] = []
        seen: set[str] = {code}
        unit = self.units_by_code.get(code)
        while unit is not None and unit.parent_code:
            parent = self.units_by_code.get(unit.parent_code)
            if parent is None or parent.code in seen:
                break
            ancestors.append(parent.code)
            seen.add(parent.code)
            unit = parent
        return tuple(ancestors)


def _effective_sleeps(unit: LodgingUnitSummary, unit_index: _BathroomIndex) -> int | None:
    # MIRRORED IN TWO PLACES, and both are named here on purpose -- the
    # pairing being undocumented is what let the first two drift apart
    # unnoticed, and a change here that is not made there puts disagreeing
    # numbers on one screen:
    #
    #   1. `effectiveSleeps` in
    #      `frontend/src/components/weekend/rosterAttention.ts`, which
    #      `countUnmeasuredSpaces` reads to answer the same "has anyone
    #      measured this?" question for the chip `WeekendStatsBar`
    #      prints beside `spots_family_available`.
    #   2. `derivedWholeHouseSleeps` in
    #      `frontend/src/components/admin/lodging/derivedCapacity.ts`
    #      (kindred#2079), the read-only whole-house figure shown beside
    #      the container's delta field on the units admin form.
    #
    # THREE copies is one too many. (2) could not import (1): it is an
    # unexported helper, and routing admin code through a `weekend/**`
    # module adds a static import edge across two lazily-chunked route
    # trees -- see `WeekendRosterPage.chunkGraph.test.ts`, the real
    # `vite build` that guards it. The fix is a neutral leaf module both
    # frontends import, not a cross-tree import. Until then: change one,
    # change all three.
    #
    # MODULE LEVEL rather than `_build_counts`'s own closure (as it was
    # kindred#2041-kindred#2503): `write_in_covers`' `capacity_by_code` is a
    # THIRD caller now, built in `build_roster` from the same `unit_index`
    # `_build_counts` receives, and it needs this walk before `_build_counts`
    # ever runs. Reading raw `unit.sleeps` there instead published a
    # combined container's own DELTA -- 0 on every production container --
    # as its cover's `unit_sleeps`, which is not "unmeasured", it is "the
    # wrong number": `write_in_demand` clamps `consumed` to it and reports a
    # five-spot house as full.
    if not unit.is_container:
        return unit.sleeps
    leaf_sleeps = [
        leaf.sleeps
        for code in unit_index.leaf_codes_under(unit.code)
        if (leaf := unit_index.units_by_code.get(code)) is not None and leaf.is_active
    ]
    # ACTIVE leaves only, in both directions: a retired room adds no
    # spots, and equally must not drag its whole house into "unknown".
    #
    # NOT additionally filtered by `_is_planning_inventory`, and that
    # is deliberate rather than an oversight. Some active
    # `staff_default` leaves sit under active containers in production,
    # beside the family_pool ones, and the
    # SUM below has counted their spots since kindred#2041 -- a family
    # holding the whole house holds that room too, which is what
    # "combined" means. Gating the unknown on a narrower leaf set than
    # the sum reads from would let a room's spots count while its
    # missing measurement did not.
    if any(s is None for s in leaf_sleeps):
        return None
    # The degenerate case. "Unset container reads as a delta of 0"
    # holds only because its rooms supply the rest of the answer --
    # with no rooms to supply it, 0 is not a delta over anything, it
    # is the claim "this house sleeps nobody".
    if unit.sleeps is None and not leaf_sleeps:
        return None
    return (unit.sleeps or 0) + sum(s for s in leaf_sleeps if s is not None)


def _capacity_by_code(units: list[LodgingUnitSummary], unit_index: _BathroomIndex) -> dict[str, int | None]:
    """Each unit's TRUE capacity, keyed by code, for both write-in resolvers.

    A whole-house total on a combined container, `sleeps` unchanged on a leaf
    (kindred#2041's delta rule). Keyed the same way `write_in_covers` keys
    `by_code` internally -- a blank code is excluded here too, for the same
    collision `by_code` guards against. `_effective_sleeps` is the SAME walk
    `_build_counts` totals `spots_family_available` with, over the SAME
    `unit_index`: two derivations of one unit's capacity are two things that
    can disagree about one cabin, which is exactly what reading raw `u.sleeps`
    did -- it published a combined container's own DELTA (0 on every
    production container) as its cover's `unit_sleeps` instead of the whole
    house.

    A FUNCTION RATHER THAN TWO COMPREHENSIONS, and that is the point rather
    than tidiness. `build_roster` and `build_summary._entry` are the two
    orchestrators kindred#2503 exists to keep in step, and this map feeds the
    write-in cover walk AND the availability resolution on both. Copy-pasted,
    the symmetry is something a reviewer has to notice; extracted, it is
    structural. `test_the_roster_and_the_summary_agree_about_which_houses_are_free`
    is the backstop, not the mechanism.
    """
    return {u.code: _effective_sleeps(u, unit_index) for u in units if u.code}


def _resolve_party_bathroom(unit_codes: list[str], index: _BathroomIndex) -> str:
    """The bathroom a party ends up with once every code it occupies counts
    toward ONE merge -- kindred#2022.

    `effective_bathroom`'s exclusivity branch is unreachable at its one
    existing call site (`_build_units`, below) because that call always
    passes a one-element `frozenset({code})`: the units INVENTORY has no
    occupant, so it is evaluated one unit at a time and stays that way (see
    the comment there). This is the OTHER caller, added for exactly this
    fix: it passes the full set of codes the placement actually covers, so
    a real multi-unit merge can clear the bar.

    A container in `unit_codes` (a whole-let placement naming the building
    rather than its rooms) is expanded to its leaf descendants via
    `container_bathroom`, rather than read from its own registry row, which
    is always "none" -- see that function's docstring.

    The FIRST occupied code supplies the representative bathroom/group fed
    to `effective_bathroom`; every registry bathroom_group's members share
    one physical bathroom by construction, so any member speaks for the
    group. `unit_codes` naming units from two DIFFERENT groups is not a
    case any registry data produces today.
    """
    if not unit_codes:
        return "unknown"

    occupied: set[str] = set()
    bathroom = ""
    group = ""
    for code in unit_codes:
        unit = index.units_by_code.get(code)
        if unit is None:
            # A code the registry cannot resolve makes the WHOLE placement
            # unknown, rather than scoring from whatever else resolved.
            # Continuing here would answer "private"/"shared" on the strength
            # of a placement we can only partly see -- the same claim the
            # empty-`unit_codes` guard above already refuses to make.
            return "unknown"
        if unit.is_container:
            # ACTIVE leaves only, exactly as `_resolve_bathroom` filters the
            # same walk. THE TWO LANES MUST AGREE: this one answers for a
            # container once a family is IN it, that one answers for the
            # empty card staff are choosing from, and one field cannot mean
            # two things across a single click. A retired room otherwise
            # counted twice over here -- once to supply a bathroom nobody can
            # be placed in, and again to complete the group
            # `effective_bathroom`'s exclusivity branch checks, which is what
            # turned a live room with no bathroom into a `private` verdict on
            # a medical request.
            #
            # `index.group_members` stays UNFILTERED on both paths, and that
            # is deliberate rather than an oversight: a group with a retired
            # member is not fully covered by a whole-let of the live ones, so
            # both lanes hold at "shared" rather than upgrading. Filter it in
            # one place and they diverge again.
            leaves = frozenset(
                leaf_code
                for leaf_code in index.leaf_codes_under(code)
                if (leaf := index.units_by_code.get(leaf_code)) is not None and leaf.is_active
            )
            occupied |= leaves
            leaf_bathrooms = frozenset(
                (index.units_by_code[leaf].bathroom, index.units_by_code[leaf].bathroom_group) for leaf in leaves
            )
            inherited_bathroom, inherited_group = container_bathroom(leaf_bathrooms)
            if not bathroom:
                bathroom, group = inherited_bathroom, inherited_group
        else:
            occupied.add(code)
            if not bathroom:
                bathroom, group = unit.bathroom, unit.bathroom_group

    if not bathroom:
        return "unknown"
    return effective_bathroom(bathroom, group, index.group_members.get(group, frozenset()), frozenset(occupied))


def _resolve_power_coverage(units: list[LodgingUnitSummary], index: _BathroomIndex) -> None:
    """Fill in every unit's `power_coverage` in place — kindred#1912.

    Beside `_resolve_party_bathroom` above, and for the identical reason: a
    container's registry row describes the CONTAINER, not its rooms. Most of
    the 2026 family-pool containers record `has_power = 0` while
    every leaf beneath them has power, so the board judging a drop against the
    row marks entirely-powered buildings unpowered.

    Resolved SERVER-SIDE and never stored. The admin panels write
    `lodging_units` straight to PocketBase from the browser
    (`frontend/src/services/lodgingCrud.ts`), bypassing FastAPI entirely, so a
    stored `effective_has_power` column would have no recompute trigger on the
    one path that actually edits amenities and would go stale the first time
    staff toggled a flag.

    Walks `index.leaf_codes_under`, which is the ONE walk over this tree --
    already shared by `_resolve_party_bathroom` and `_build_counts` -- rather
    than a second traversal of its own, because two walks over one tree are
    free to drift. It recurses to LEAVES at any depth, which is the whole
    point: a real three-level container looks split one level down (1 powered
    child, 2 not) and is not, because its two "unpowered" children are
    themselves containers whose every leaf has power. A one-level walk gets
    that wrong in the direction that looks plausible.

    Rooms that are `is_active = False` do not answer for their building -- the
    same filter `_effective_sleeps` applies when totalling a combined
    container's rooms, and for the same reason: nobody can be placed there.
    `is_confirmed = False` is NOT such a filter and has not been since
    kindred#2526: a room's recorded value answers whether or not staff have
    reconfirmed it. See `_resolve_amenity_coverage` for why.

    A LEAF answers for itself: it has nothing beneath it to inherit from, so
    its own row is the only fact there is.

    ⚠️ A CONTAINER'S FALSE NEVER ANSWERS; ITS TRUE NOW DOES. That asymmetry
    -- not a blanket "a container never answers for itself" -- is the point
    of the function, and the two halves rest on different evidence:

    * The FALSE half is the measurement this resolver was built on:
      MOST of the 2026 containers record `has_power = 0` while
      their rooms are powered. Publishing that as "nothing here has power"
      states a fact no row supports, in the plausible-looking direction, so
      a container's `0` is discarded and a container with no active room
      left still reports `unknown` -- exactly as `_effective_sleeps` returns
      `None` in the same degenerate case ("0 is not a delta over anything,
      it is the claim 'this house sleeps nobody'").
    * The TRUE half is the owner's roll-down ruling of 2026-08-30 --
      *"things can always roll DOWNWARDS, not up ... both yes = yes.
      container yes = yes. leaf yes = yes. both no = no."* A `1` is a claim
      somebody typed and there is no reading of it that means "no", so it
      reaches every unit beneath it (`_resolve_amenity_coverage`'s
      `effective`). The old measurement argued only that a container's FALSE
      value is wrong and never spoke to this direction.

    THERE IS NO CONFLICT STATE. A descendant's `0` asserts nothing, so it
    cannot contradict an ancestor's `1` -- "staff set it at the wrong level"
    is a data fix, not something the model resolves. That is also why this
    needs no third value, no sentinel and no schema change.

    IN PLACE, on the very objects `index.units_by_code` holds, rather than
    returning a rebuilt list: a second list of summaries would leave the index
    pointing at the pre-resolution copies, which is exactly the kind of drift
    the one-index-per-call rule above exists to prevent.
    """
    _resolve_amenity_coverage(units, index, answer=lambda room: room.has_power, target="power_coverage")


def _resolve_fridge_coverage(units: list[LodgingUnitSummary], index: _BathroomIndex) -> None:
    """Fill in every unit's `fridge_coverage` in place — kindred#2224.

    The twin of `_resolve_power_coverage` above, and it shares that function's
    walk rather than repeating it, because two walks over one tree are free to
    drift. Every word of its docstring applies here unchanged: a deactivated
    room does not answer for its building; a container's FALSE is discarded
    and a container with no active room left reports `unknown` rather than
    falling back to it; a container's TRUE rolls DOWN to every room beneath
    it under the ruling of 2026-08-30.

    ONE thing is this function's own, and it is the owner ruling of 2026-08-15:
    A SHARED FRIDGE IS A FRIDGE. `has_shared_fridge` NARROWS `has_fridge` --
    the registry defines it that way and states the contract as "none can
    contradict its parent, so a consumer reading only the parent stays
    correct" — so the OR below is that contract written down, not a repair.
    Production carries zero shared-without-parent rows, and the ruling
    generalises: a child column may never downgrade its parent's verdict, which
    is what keeps `has_fridge` safe to read alone and settles the same question
    for `has_tub ⊂ bathroom`. (`has_kitchenette ⊂ has_kitchen` was the third
    such pair; kindred#2390 collapsed it into `has_kitchen` and migration
    1500000159 dropped the column, so do not go looking for it.)

    Reading `has_fridge` alone would therefore give the same answer on today's
    data. The OR is here so that a future row carrying only the child cannot
    silently downgrade to "no fridge at all" — the direction that looks
    plausible and is wrong.
    """
    _resolve_amenity_coverage(
        units,
        index,
        answer=lambda room: room.has_fridge or room.has_shared_fridge,
        target="fridge_coverage",
    )


def _resolve_ramp_coverage(units: list[LodgingUnitSummary], index: _BathroomIndex) -> None:
    """Fill in every unit's step-free grade in place — kindred#2327.

    ⚠️ IT READS `is_accessible`, AND THAT REVERSES kindred#2502 ON PURPOSE.
    That change moved this grade OFF `is_accessible` and onto `has_ramp`; the
    owner reversed it on 2026-08-30 — *"we just need to know what is in fact
    accessible"* — because the product concept is accessibility, not the
    presence of a ramp. Do not move it back without reading kindred#2327.

    THE INVARIANT THAT MAKES THE SWAP SAFE: `is_accessible` is a STRICT SUBSET
    of `has_ramp = 'yes'`, so it can only NARROW a ramp assessment and can never
    promise a wheelchair user access that a ramp assessment denies.

    ⚠️ THE MEASUREMENT BEHIND THAT LIVES IN ONE PLACE, AND IT IS NOT HERE:
    `docs/reference/lodging-registry.md` § "Step-free grades from
    `is_accessible`". Re-measure there.

    It is also the column staff actually answered. `has_ramp` is editable
    NOWHERE in the product, so blank meant "never asked" on most units;
    `is_accessible` is `AMENITY_FLAGS` entry 6 on the confirm form and was
    answered for all of them.

    So this became an ORDINARY caller of `_resolve_amenity_coverage`, with
    nothing of its own left: the five-grade `ramp_coverage()` grader is gone
    (`partial` has no bool to sit in, and `unknown` as an assessment state has
    nothing left to describe), and every rule `_resolve_power_coverage`
    established applies here unchanged — a deactivated room does not answer
    for its building, a container's FALSE is discarded and a container with no
    active room left reports `unknown`, and a container's TRUE rolls DOWN.

    ⚠️ ROLL-DOWN ON THIS FIELD IS THE ONE PLACE THE MODEL'S MONOTONICITY IS
    SAFETY-RELEVANT, and it is IN on purpose rather than by omission. The
    roll-down can only ever WIDEN: ticking `is_accessible` on a two-storey
    building grades its upper-floor rooms `all` -- rooms reached by stairs --
    and nothing in the model can express "except the upper floor", because a
    descendant's `0` asserts nothing and so has no force to take a claim
    back. It ships because container-level accessibility is precisely what
    the owner asked for when he ruled (his worked example sets it on two
    multi-storey buildings at three container levels at once), and because
    the blast radius is zero: `is_accessible = 1` on very few
    rows, all LEAVES, with no container carrying it. Exempting this one
    field from the shared walk is a design change that reopens the ruling,
    not a tidy-up.

    `has_ramp` stays STORED and stays in the payload as provenance. Nothing
    grades from it.
    """
    _resolve_amenity_coverage(
        units,
        index,
        answer=lambda room: room.is_accessible,
        target="ramp_coverage",
    )


def _resolve_ac_coverage(units: list[LodgingUnitSummary], index: _BathroomIndex) -> None:
    """Fill in every unit's `ac_coverage` in place -- kindred#2502.

    The fourth caller of `_resolve_amenity_coverage`, and the last amenity on
    the card that had no resolver at all: `has_ac` sat in the schema between
    two fields that both have twins, and three surfaces read it raw. About half
    the production containers record `has_ac = 0` with AC-bearing rooms.

    Display only -- see the schema field. Every rule this walk applies is
    `_resolve_power_coverage`'s, unchanged.
    """
    _resolve_amenity_coverage(units, index, answer=lambda room: room.has_ac, target="ac_coverage")


def _resolve_heat_coverage(units: list[LodgingUnitSummary], index: _BathroomIndex) -> None:
    """Fill in every unit's `heat_coverage` in place -- kindred#2327.

    The fifth caller of `_resolve_amenity_coverage`, and `has_heat`'s first
    appearance in `api/` at all -- before this it existed only in the
    registry file and the PocketBase column. Owner ruling 2026-08-17: heat
    and AC are TWO icons, not one combined "temperature control" mark,
    because `has_ac` is a strict subset of `has_heat` on the 2026 snapshot
    (some rooms are heated but not cooled) and folding them would hide that.

    Every rule `_resolve_power_coverage` established applies here unchanged.
    Display only -- as of kindred#2646 the card reads it: a `Flame` mark on
    presence. See the schema field for the icon detail.
    """
    _resolve_amenity_coverage(units, index, answer=lambda room: room.has_heat, target="heat_coverage")


def _resolve_weatherized_coverage(units: list[LodgingUnitSummary], index: _BathroomIndex) -> None:
    """Fill in every unit's `weatherized_coverage` in place -- kindred#2327.

    The sixth caller of `_resolve_amenity_coverage`, and `is_weatherized`'s
    first appearance in `api/` at all, for the same reason `heat_coverage`
    above is new: the ruled icon set (2026-08-17/18) needs it and nothing
    published it before now. Most production units are weatherized; those
    that are not are containers and leaves, and every one of those
    containers is weatherized nowhere beneath it either -- so `some` never
    occurs on production data, though this walk can return it exactly as
    `ac_coverage` and `fridge_coverage` do.

    Display only -- the ruled TREATMENT is a NEGATED mark, and as of
    kindred#2646 the card draws it: a struck-through `CloudOff` on the
    AND-policy's complement. See the schema field for why the polarity flips.
    """
    _resolve_amenity_coverage(units, index, answer=lambda room: room.is_weatherized, target="weatherized_coverage")


def _resolve_bathroom(units: list[LodgingUnitSummary], index: _BathroomIndex) -> None:
    """Fill in every CONTAINER's `bathroom` from its leaves -- kindred#2502.

    THE SEVENTH IN-PLACE RESOLVER AND THE ONLY ONE THAT IS NOT A COVERAGE
    GRADE. Power, fridge, step-free, AC, heat and weatherized all funnel
    through `_resolve_amenity_coverage` and write a `*_coverage` field beside
    the raw column; this one overwrites the column itself, because `bathroom`
    is a four-value enum every surface already reads and giving it a parallel
    `bathroom_coverage` would have left two fields to keep in step. So it is
    the twin of those six in its walk and its `is_active` filter, and the
    last amenity that was still answered from the unit's own row.

    All production containers store `bathroom = "none"` (a building is not
    a room) while most of them have at least one room that records one, so every
    whole-house card drew no bathroom while both its rooms drew one the moment
    staff split it.

    ⛔ EXEMPT FROM THE AMENITY ROLL-DOWN, and the reason is stronger after
    that change rather than weaker. `bathroom` is a LOCATION-BEARING ENUM,
    not a presence-of-service fact: `private` on a container does not mean
    every room below it has its own private bathroom, and rolled down that is
    exactly what it would claim -- false for every two-bedroom-one-bath house
    in the registry. Roll-down is sound only where a service available to the
    space is available to everything inside it. This resolver infers the
    container's value UPWARD from its leaves plus `bathroom_group`
    exclusivity, which is the opposite direction and the right one here.

    ⚠️ CONTAINERS ONLY, unlike the three above. A leaf's own row is already
    the right answer and `_build_units` already computes it correctly --
    `effective_bathroom` against a one-element slot leaves a `shared` leaf
    `shared`. Overwriting leaves here would be a no-op at best and would
    duplicate the one place that logic lives.

    ⚠️ WHY A RESOLVER AND NOT SLOT-CODE THREADING. The party path answers
    this correctly already (`_resolve_party_bathroom`), but only once a
    placement exists -- so the same building graded unmet in the picker and
    met once the family landed in it. Most containers are never placed into.
    A resolver has no placement to read, which is the whole point: it answers
    for an EMPTY building, which is when staff are choosing one.

    The exclusivity upgrade is honest here rather than generous: booking a
    whole container covers every room under it by construction, so if the
    rooms' shared group has no members outside the container,
    `effective_bathroom` is being handed a genuinely complete slot.
    """
    for unit in units:
        if not unit.is_container:
            continue
        leaves = [
            leaf
            for code in sorted(index.leaf_codes_under(unit.code))
            if (leaf := index.units_by_code.get(code)) is not None and leaf.is_active
        ]
        inherited, group = container_bathroom(frozenset((leaf.bathroom, leaf.bathroom_group) for leaf in leaves))
        if inherited == "none":
            # Nothing to inherit -- the container keeps exactly what its own
            # registry row says, which is what it already holds. This is also
            # the bathhouse case: rooms sharing a group that names somewhere
            # they WALK to, with no bathroom in any of them.
            continue
        unit.bathroom = cast(
            Any,
            effective_bathroom(
                inherited,
                group,
                index.group_members.get(group, frozenset()),
                frozenset(leaf.code for leaf in leaves),
            ),
        )


def _resolve_amenity_coverage(
    units: list[LodgingUnitSummary],
    index: _BathroomIndex,
    *,
    answer: Callable[[LodgingUnitSummary], bool | None],
    target: str,
) -> None:
    """The one leaf walk all SIX coverage resolvers above run.

    Six: power, fridge, step-free, AC, heat and weatherized
    (`_resolve_heat_coverage` and `_resolve_weatherized_coverage`,
    kindred#2327, were the last two to join). `_resolve_bathroom` sits
    above too and deliberately does NOT come through here -- it writes a
    container's own `bathroom` rather than a coverage grade, and needs
    `container_bathroom`'s group reasoning, which has no place in a walk
    parameterised on one flag per room.

    Parameterised on WHICH flag a room answers with and WHICH field receives
    the verdict, so a second amenity is a call site rather than a second
    traversal. The rules — leaves answer for themselves, a container's FALSE
    never answers while its TRUE rolls DOWN, inactive rooms do not answer —
    live here once; the reasoning for each lives in
    `_resolve_power_coverage`, which is the function that established them.

    ⚠️ THE ROLL-DOWN IS THE OWNER'S RULING OF 2026-08-30, and it is a PURE
    OR down the tree: `effective(unit, flag) = own OR any ancestor's`.
    Verbatim — *"both yes = yes. container yes = yes. leaf yes = yes. both
    no = no."* Three consequences worth stating because each is a thing a
    later reader will reach for and must not build:

    * NO CONFLICT STATE, and no report of one. A `0` is not an assertion, so
      it cannot contradict an ancestor's `1`; a disagreement between the two
      is "staff set it at the wrong level", which is a data fix. The ruling
      is explicit: *"i think there is no conflict, tbh."*
    * NOTHING ROLLS UPWARD. A leaf never implies anything about its
      ancestors -- a container still grades from its leaves, so a split
      building still reads `some`. Where an upward inference is genuinely
      wanted it is written by hand, as `_resolve_bathroom` writes it.
    * NO STORED STATE, no sentinel, no third value, NO SCHEMA CHANGE. The
      whole rule is two `is True` tests and an ancestor walk at read time.

    ⛔ NOT EVERY COLUMN IS IN IT, and the carve-outs are the ruling's, not
    this function's convenience. `sleeps` / `beds` / `max_beds` are
    QUANTITIES that sum UP the tree (`_effective_sleeps`) -- rolled down they
    would claim each room sleeps the whole house. `is_confirmed` would mark
    every room confirmed with nobody having walked it, destroying the one
    guarantee it carries. `bathroom` is exempt for its own reason, below.

    ⚠️ `is_confirmed` IS NOT ONE OF THEM, and it used to be: an unconfirmed
    room answered `None` here, so its recorded value was discarded and the
    whole slot graded `unknown`. That gate came out under kindred#2526 —
    registry values are taken AT FACE VALUE and `is_confirmed` is a staff
    work-down checklist (`LodgingUnitCard`'s `needsReconfirm`) rather than an
    input to any verdict. Two things settled it. `_resolve_bathroom`, the
    fifth resolver over this same tree, NEVER had the gate, so the four that
    did were the odd ones out; and kindred#2500 carries the VALUES forward
    across a season roll while clearing only the flag, so an unconfirmed row
    holds last season's confirmed value rather than a guess. Suppressing it
    would assert nothing about cabins that demonstrably have power while
    hiding what staff did record.

    ⚠️ THE `grade` PARAMETER IS GONE, and its removal is the point of
    kindred#2327 rather than a tidy-up. It existed for ONE caller: `has_ramp`
    was a three-value select, so step-free answered `"yes"` / `"partial"` /
    `"no"` and needed `ramp_coverage`'s five-grade verdict. Step-free grades
    from `is_accessible` now — a bool, like the other three — so every room on
    every dimension answers `bool` and `amenity_coverage` is the only verdict
    left. Re-introducing a grader hook to hold a second vocabulary means
    re-litigating that ruling first.
    """

    def effective(unit: LodgingUnitSummary) -> bool | None:
        """`own OR any ancestor's` -- the roll-down, in one place.

        Returns the unit's OWN answer unless something above it asserts, in
        which case the assertion wins. Nothing is written back: the raw
        column reaching the payload is still exactly what the registry row
        says, and only the derived grade moves.
        """
        own = answer(unit)
        if own is True:
            return own
        for ancestor_code in index.ancestor_codes(unit.code):
            ancestor = index.units_by_code.get(ancestor_code)
            if ancestor is not None and answer(ancestor) is True:
                return True
        return own

    for unit in units:
        if effective(unit) is True:
            # THE UNIT ITSELF (or something above it) ASSERTS, so there is
            # nothing left to aggregate -- including for a container whose
            # every room has been retired, which would otherwise fall to the
            # empty aggregation and DISCARD the assertion. That discard is
            # the bug the ruling fixes, so the early return is load-bearing
            # rather than a shortcut. No production container is in that
            # state today; this pins the rule, not a data case.
            setattr(unit, target, "all")
            continue
        rooms = [
            leaf
            for code in sorted(index.leaf_codes_under(unit.code))
            if (leaf := index.units_by_code.get(code)) is not None and leaf.is_active
        ]
        answering = rooms if unit.is_container else [unit]
        setattr(unit, target, amenity_coverage([effective(room) for room in answering]))


async def build_housing_name_resolver(repository: LodgingRepository) -> HousingNameResolver:
    """The registry, indexed for naming -- kindred#2332's one helper.

    TWO READS, NEITHER YEAR-FILTERED, and both deliberately uncached (see
    their docstrings). `lodging_units` is year-scoped and holds 2026 only,
    so the season that NAMES a unit has to be discovered from the table;
    `lodging_unit_aliases` has no year column at all, because a row's
    window is a rename history rather than a per-year copy.

    The flattening happens here and the rule happens in `lodging_rules`,
    which is what keeps the resolution total over plain values and
    unit-testable without a database.

    Module-level (adult camper journey) so the person housing read resolves
    strings with the SAME resolver the household journey uses -- a second one
    would be a second answer to "which cabin is this string".
    """
    units, aliases = await asyncio.gather(
        repository.fetch_all_units(),
        repository.fetch_unit_aliases(),
    )
    return HousingNameResolver.build(
        [
            RegistryUnit(
                unit_id=_s(unit, "id"),
                code=_s(unit, "code"),
                name=_s(unit, "name"),
                year=_i(unit, "year"),
                # The RAW relation value, which is a PocketBase record id
                # and not a code -- joining `parent_unit` against `code`
                # returns nothing, silently. `_build_units` publishes the
                # code form for the board; the collapse rule needs the id
                # form, because that is what it is stored as.
                parent_id=_s(unit, "parent_unit"),
            )
            for unit in units
        ],
        [
            UnitAlias(
                alias_string=_s(alias, "alias_string"),
                member_unit_ids=tuple(str(member) for member in (getattr(alias, "member_units", None) or [])),
                valid_from_year=_i(alias, "valid_from_year"),
                valid_to_year=_i(alias, "valid_to_year"),
            )
            for alias in aliases
        ],
    )


class LodgingRosterService:
    """Builds the read-only weekend roster from repository output."""

    def __init__(self, repository: LodgingRepository) -> None:
        self.repository = repository

    async def _lineages_or_none(self) -> SessionLineages | None:
        """The session lineage resolver, or None when it cannot be read.

        Same degrade as `_fetch_session_statuses_or_active`: this sits in a TaskGroup with reads the board cannot do
        without, so a raise (a PocketBase that has not applied the lineage migration yet) would cancel them all over
        one cabin pick. None keeps today's bare-id preference.
        """
        try:
            return await load_session_lineages(self.repository)
        except Exception as exc:
            logger.warning(f"session_lineages read failed, last year's cabin keeps the bare-id preference: {exc}")
            return None

    async def _fetch_session_statuses_or_active(self, year: int) -> Mapping[int, str]:
        """`fetch_session_statuses`, degraded to {} on a failed read.

        kindred#2092 finding 2. This method's caller runs the read INSIDE a
        TaskGroup alongside reads that must not fail -- `asyncio.TaskGroup`
        cancels every sibling task the moment any one of them raises, so an
        unwrapped failure here would 500 the whole endpoint (`/sessions` or
        `/summary`) over a status badge. The realistic trigger is ordinary:
        the API container starting against a PocketBase that has not yet
        applied migration 1500000142, so the collection does not exist yet.

        {} is not a made-up fallback -- it is the SAME value an empty,
        untouched `lodging_session_status` table produces, and this layer's
        own design is that absence of a row means active. Degrading a failed
        read to {} keeps that design holding end to end instead of adding a
        second "unknown" state nothing downstream understands.
        """
        try:
            return await self.repository.fetch_session_statuses(year)
        except Exception as exc:
            logger.warning(
                f"lodging_session_status read failed for year {year}, treating every weekend as active: {exc}"
            )
            return {}

    async def _fetch_sync_ends_or_silent(self, year: int) -> dict[str, list[tuple[str, str]]]:
        """The year's housing-sync history per session type, or nothing (kindred#2617).

        One read per COVERING JOB (`HOUSING_SYNC_SERVICE_BY_SESSION_TYPE`),
        never per weekend, keyed by the session type that job dates.

        Same degrade as `_fetch_session_statuses_or_active` beside it, and for
        the same structural reason: it sits in a TaskGroup with the reads the
        weekend surfaces cannot do without, so a raise here cancels its
        siblings and 500s both the lander and the session list. A freshness
        timestamp is worth exactly nothing next to that -- losing it degrades
        to the silence the surfaces already render honestly, which is the
        state they were in before this shipped.

        NOT for a not-yet-applied 1500000175, which was the obvious guess and
        is wrong: PocketBase does not reject an unknown name in `fields=`, it
        OMITS it (measured against the dev database -- `fields=no_such_column`
        returns 200 with the column absent from every row). That case never
        reaches here; it degrades one layer down, where the repository reads a
        missing attribute as the unscoped "", and every weekend then dates
        from the newest run -- the pre-kindred#2601 answer, and the right
        shape for a deployment where scoping does not exist yet.

        EACH JOB DEGRADES ON ITS OWN. The reads are independent, so a failed
        person-pass read withholds only the adult weekends it dates and leaves
        the household pass's answer for the family weekends standing.
        """

        async def read(service: str) -> list[tuple[str, str]]:
            try:
                return await self.repository.fetch_session_scoped_sync_ends(service, year)
            except Exception as exc:
                logger.warning(
                    f"sync_runs read failed for {service} in year {year}, the weekends it dates stay silent: {exc}"
                )
                return []

        session_types = list(HOUSING_SYNC_SERVICE_BY_SESSION_TYPE)
        histories = await asyncio.gather(*(read(HOUSING_SYNC_SERVICE_BY_SESSION_TYPE[t]) for t in session_types))
        return dict(zip(session_types, histories, strict=True))

    async def _fetch_listed_weekends(self, year: int) -> list[Any]:
        """The season's weekends without CampMinder's empty second copies. Both weekend lists start here.

        A copy is a session marked so in the lineage table (`fetch_holder_cm_ids`). It stays listed when anyone signed
        up for it, a cabin row names it, or staff marked it cancelled: a cancelled weekend is never hidden
        (kindred#2092). If any of these reads fails, every weekend is listed.
        """
        async with asyncio.TaskGroup() as tg:
            sessions_task = tg.create_task(self.repository.fetch_weekend_sessions(year))
            holders_task = tg.create_task(self._fetch_holders_or_none(year))
        sessions: list[Any] = sessions_task.result()
        marked = {_i(session, "cm_id") for session in sessions} & holders_task.result()
        if not marked:
            return sessions
        try:
            in_use = await self.repository.fetch_weekends_in_use(year, marked)
            # Not the read that degrades to "all active": that would hide a cancelled weekend.
            statuses = await self.repository.fetch_session_statuses(year)
        except Exception as exc:
            logger.warning(f"Reading what the marked weekends of {year} hold failed, listing them all: {exc}")
            return sessions
        empty = {cm_id for cm_id in marked - in_use if self._weekend_status(statuses.get(cm_id, "")) != "cancelled"}
        return [session for session in sessions if _i(session, "cm_id") not in empty]

    async def _fetch_holders_or_none(self, year: int) -> frozenset[int]:
        try:
            return await self.repository.fetch_holder_cm_ids(year)
        except Exception as exc:
            logger.warning(f"session_lineages read failed for year {year}, listing every weekend: {exc}")
            return frozenset()

    async def list_sessions(self, year: int) -> WeekendSessionListResponse:
        async with asyncio.TaskGroup() as tg:
            rows_task = tg.create_task(self._fetch_listed_weekends(year))
            statuses_task = tg.create_task(self._fetch_session_statuses_or_active(year))
            # Year-scoped like the status map above, and read once per COVERING
            # JOB rather than per weekend: each is one filtered slice of
            # `sync_runs` that answers every weekend that job dates.
            sync_ends_task = tg.create_task(self._fetch_sync_ends_or_silent(year))

        statuses = statuses_task.result()
        sync_ends = sync_ends_task.result()
        return WeekendSessionListResponse(
            year=year,
            sessions=[self._session_summary(row, statuses, sync_ends) for row in rows_task.result()],
        )

    @staticmethod
    def _housing_synced_at(
        session_type: str, session_cm_id: int, sync_ends: Mapping[str, Sequence[tuple[str, str]]]
    ) -> str:
        """When a run that COVERED this weekend last succeeded, or "".

        The issue's table, read off history that arrives newest first:

            unscoped run              -> covered this weekend, take it
            scoped to this weekend    -> take it
            scoped to another weekend -> keep looking

        AN EMPTY SESSION MATCHES, and it is the case that is easy to get
        backwards. The nightly cron refreshes the whole family-camp cohort and
        names no weekend, so a blank is a positive claim about coverage --
        read as "not mine" it would silently stop the cron driving any
        weekend's readout at all.

        FIRST MATCH WINS rather than a max over timestamps. The history is
        already ordered `-started,-id`, the same ordering
        `Orchestrator.LastRecordedRuns` uses to pick one row per service;
        comparing the timestamps here as strings would be a fourth ordering
        that disagrees with all three whenever a run has no sub-second part.

        EACH WEEKEND IS DATED BY THE JOB THAT COVERS IT. A family weekend reads
        the household pass's history; an adult weekend reads the PERSON pass's,
        which covers adult-program attendees since kindred#2760 (reversing
        kindred#2478 section 5.1, owner ruling 2026-09-23). The household pass
        never reads an adult weekend's answers, so stamping an adult weekend
        from it would be true about the job and false about the data. A person
        run scoped to a family weekend (a Refresh Housing press -- its guard
        refuses adult weekends) falls through like any other weekend's scope.
        """
        mine = str(session_cm_id)
        for session, ended in sync_ends.get(session_type, ()):
            if session in ("", mine):
                return ended
        return ""

    @staticmethod
    def _weekend_status(raw: str) -> WeekendSessionStatus:
        """One stored value -> the vocabulary this layer publishes.

        TOTAL BY DESIGN, and it falls back to "active". The select is
        widenable on purpose (owner, 2026-08-07: two values now so a third is
        a value addition, not a type migration), so a value added to the
        column before this layer knows it must not be rendered as a
        cancellation -- telling staff a running weekend is cancelled is the
        one error here that empties a board somebody is working.
        """
        return "cancelled" if raw == "cancelled" else "active"

    @classmethod
    def _session_summary(
        cls,
        row: Any,
        statuses: Mapping[int, str],
        sync_ends: Mapping[str, Sequence[tuple[str, str]]] | None = None,
    ) -> WeekendSessionSummary:
        """One weekend's identity. Shared so the lander and the session list
        can never describe the same weekend differently.

        `statuses` is the season's staff-owned status map keyed by CampMinder
        id (kindred#2092). A weekend with no entry is ACTIVE -- the migration
        seeds nothing, so absence of a row is the normal state and not a gap
        to warn about.

        `sync_ends` is the year's housing-sync history per session type, newest
        first (kindred#2617, kindred#2760). It defaults to EMPTY rather than being required for the
        same reason `statuses` degrades to {}: no history is the honest shape
        when the read failed or nothing has run, and it renders as silence.
        """
        session_cm_id = _i(row, "cm_id")
        session_type = _s(row, "session_type")
        return WeekendSessionSummary(
            session_id=_s(row, "id"),
            session_cm_id=session_cm_id,
            name=_s(row, "name"),
            session_type=session_type,
            start_date=_s(row, "start_date"),
            end_date=_s(row, "end_date"),
            sort_order=_i(row, "sort_order"),
            status=cls._weekend_status(statuses.get(session_cm_id, "")),
            male_only=_i(row, "gender_id") == 1,
            retired_at=_s(row, "retired_at"),
            housing_synced_at=cls._housing_synced_at(session_type, session_cm_id, sync_ends or {}),
        )

    async def build_roster(
        self,
        year: int,
        session_cm_id: int,
        scenario: str = "",
        *,
        # Whether the caller may read what families and staff wrote (see
        # `_withhold_private_notes`). DEFAULTS TO FALSE: a caller that forgets
        # this shows staff less than it could, never more than it may. The
        # router passes the caller's `bunking.manage`.
        include_private_notes: bool = False,
        # kindred#2759: the guest's Jotform bunking request. DEFAULTS FALSE for
        # include_private_notes' reason. The router passes the caller's
        # bunking.manage.
        include_bunking_request: bool = False,
    ) -> WeekendRosterResponse:
        """One weekend's roster, resolved through a scenario or not.

        No scenario is the CampMinder mirror -- the synced rows, exactly as
        before this layer existed, and read-only for everyone. A scenario
        REPLACES them with its own draft rows (kindred#1974), exactly as
        summer's `useCohortBunkAssignments` swaps `bunk_assignments` for
        `bunk_assignments_draft`. A party with no draft row is UNPLACED in
        that scenario; the mirror is not consulted, and is not even read.

        AVAILABILITY used to be the exception and is not any more. 1500000135
        deleted this table's scenario dimension, so there is ONE availability
        read, issued identically with or without a scenario -- a burst pipe
        closes a cabin in every plan for that weekend. See the TaskGroup below.
        """
        session = await self.repository.fetch_session(year, session_cm_id)
        if session is None:
            raise SessionNotFoundError(f"No weekend session {session_cm_id} in {year}")

        # TWO IDS, and the difference is kindred#2042. The lodging tables are
        # keyed on the weekend's CampMinder id (migration 1500000147 re-keyed
        # their unique indexes onto `session_cm_id`), which survives a
        # camp_sessions record being recreated rather than updated. `attendees`
        # is not a lodging table and has no such column, so it is still read
        # through the PocketBase relation.
        session_pb_id = _s(session, "id")
        session_type = _s(session, "session_type")
        # kindred#2767. The reads this issue ADDED are split by grain, so
        # neither grain pays for the other's new ones. The household reads that
        # predate it (`prior_task`, `last_year_cabins_task`) still run on an
        # adult board too, where nothing consumes them -- both are cached per
        # year, so past the first load of a year that is a cache hit.
        is_adult = session_type == ADULT_SESSION_TYPE
        enrolled_last_year_task: asyncio.Task[set[int]] | None = None
        # kindred#2775: once last year is a live-housing season, both cards'
        # last-year cabin reads that season's CampMinder-layer rows. A no-op
        # until the 2027 board.
        reads_live_last_year = year - 1 >= LIVE_HOUSING_FROM_YEAR
        live_last_year_task: asyncio.Task[list[Any]] | None = None
        lineages_task: asyncio.Task[SessionLineages | None] | None = None
        enrolled_rows_last_year_task: asyncio.Task[list[Any]] | None = None
        prior_adult_task: asyncio.Task[set[int]] | None = None
        adult_values_task: asyncio.Task[list[Any]] | None = None
        adult_weekends_task: asyncio.Task[list[Any]] | None = None
        adult_needs_task: asyncio.Task[list[Any]] | None = None
        jotform_task: asyncio.Task[JotformBunkingRows] | None = None
        adult_reg_task: asyncio.Task[list[Any]] | None = None

        # TaskGroup rather than asyncio.gather: typeshed only types gather
        # precisely up to six awaitables, and beyond that every result widens to
        # `object`, which would need eleven casts to use. Tasks keep their own
        # types and still run concurrently.
        #
        # The share gate, the NEAR/WITH modes and the household-grain request
        # text all arrive as DERIVED COLUMNS on the registration row --
        # already collapsed, already carrying the normaliser fixes this layer
        # cannot see -- and none of them is re-parsed here.
        #
        # There is ONE raw read, added by kindred#2330, and it buys back
        # exactly what the collapse spends: `request_text` is a `'; '` join
        # over several source fields with no field boundary kept, so the panel
        # cannot attribute a sentence to a form or to a child without the
        # values themselves. It derives nothing -- see
        # `fetch_request_text_values`.
        async with asyncio.TaskGroup() as tg:
            units_task = tg.create_task(self.repository.fetch_units(year))
            availability_task = tg.create_task(self.repository.fetch_availability(year, session_cm_id))
            # THE OCCUPANCY HALF, split out of availability by kindred#2382,
            # and chosen exactly the way the placement source below is chosen.
            # A scenario reads its OWN write-ins and REPLACES the live ones --
            # it does not read them at all -- matching kindred#1974's
            # no-fall-through rule for `lodging_assignments_draft`. A unit with
            # no draft row holds no write-in in that scenario, whatever the
            # live board says.
            #
            # The live board is the other scope, not the absence of one: with
            # no scenario this reads `lodging_write_ins` with no scenario
            # predicate, exactly as `lodging_assignments` is read.
            #
            # A fresh scenario is seeded by an explicit COPY in both seed paths
            # (`copy_from_mirror` and `copy_scenario_to_scenario`, owner ruling
            # 2026-08-16), which is what stops it starting blank -- without it
            # kindred#2247's placement gate would let a family be dropped into
            # a room the live board records as occupied. Rendering the live
            # rows through this read's gaps would be the overlay instead, and
            # would make two scenarios unable to disagree.
            write_ins_task = tg.create_task(
                self.repository.fetch_draft_write_ins(year, session_cm_id, scenario)
                if scenario
                else self.repository.fetch_write_ins(year, session_cm_id)
            )
            attendees_task = tg.create_task(self.repository.fetch_attendees_for_session(year, session_pb_id))
            households_task = tg.create_task(self.repository.fetch_households(year))
            prior_task = tg.create_task(self.repository.fetch_prior_household_cm_ids(year))
            # kindred#2075. `year - 1` is computed HERE and nowhere else: the
            # repository read takes a plain year, so kindred#2073's
            # year-over-year view can sweep 2022-2025 with the same function.
            # The ruling limits what the CARD renders, not what can be
            # fetched.
            #
            # The only read in this group that is not for `year`. It lands in
            # the same `@cached_by_year` store under a different key -- one
            # cold fetch per year per process, not one per request -- and is
            # deliberately absent from `build_summary`'s parallel TaskGroup,
            # which keeps nothing but counts.
            last_year_cabins_task = tg.create_task(self.repository.fetch_cabin_assignments_by_household_cm_id(year - 1))
            # kindred#2332's registry index, for turning the raw string above
            # into the name the unit carries TODAY. Two reads, neither
            # year-filtered and neither cached -- see `_housing_names`.
            # Deliberately absent from `build_summary`'s TaskGroup for exactly
            # the reason last year's cabins are: no `WeekendSummaryEntry`
            # carries a party, so both would be paid on every weekend of the
            # year to name a field nothing renders.
            housing_names_task = tg.create_task(self._housing_names())
            if is_adult:
                # kindred#2767, ADULT GRAIN. Returning is any prior enrolled
                # adult session, by the guest's own cm_id; last year's cabin is
                # the adult journey's source, read ONCE for the whole cohort
                # at `year - 1` (both the cabin values and the enrolled
                # attendee rows they attribute to) -- never
                # `PersonHousingService` per guest.
                prior_adult_task = tg.create_task(self.repository.fetch_prior_adult_person_cm_ids(year))
                adult_values_task = tg.create_task(self.repository.fetch_adult_cabin_values(year - 1))
                adult_weekends_task = tg.create_task(self.repository.fetch_adult_weekend_attendees(year - 1))
                # kindred#2766: each guest's OWN need answers, this year, one
                # allowlisted read for the cohort. Absent from `build_summary`:
                # no count reads a flag.
                adult_needs_task = tg.create_task(self.repository.fetch_adult_need_values(year))
                if include_bunking_request:
                    # kindred#2759: gated at the READ, not only the wire -- a
                    # caller without bunking.manage costs no Jotform read.
                    jotform_task = tg.create_task(self.repository.fetch_jotform_bunking_rows(year))
            elif reads_live_last_year:
                # kindred#2775: the WEEKENDS each household was enrolled on,
                # which the every-weekend rule needs and which also say
                # whether it came at all.
                enrolled_rows_last_year_task = tg.create_task(self.repository.fetch_family_enrolled_attendees(year - 1))
            else:
                # kindred#2767, FAMILY GRAIN (the FC5 staff report): last year's
                # cabin needs an enrolled family attendee that year behind it.
                enrolled_last_year_task = tg.create_task(
                    self.repository.fetch_family_enrolled_household_cm_ids(year - 1)
                )
            if reads_live_last_year:
                live_last_year_task = tg.create_task(self.repository.fetch_live_assignments(year - 1))
            if is_adult or reads_live_last_year:
                # Session lineages PR7: which of last season's weekends is THIS board's own ("FC1 is always FC1"),
                # for the two-cabins-in-one-season pick. ONE load per build, only on the paths that pick.
                lineages_task = tg.create_task(self._lineages_or_none())
            if not is_adult:
                # OD-52: the paired Adult Reg session is the same weekend for
                # lodging, so its adults share this family board.
                adult_reg_task = tg.create_task(self.repository.fetch_adult_reg_attendees(year, session_cm_id))
            adults_task = tg.create_task(self.repository.fetch_family_camp_adults(year))
            registrations_task = tg.create_task(self.repository.fetch_family_camp_registrations(year))
            # kindred#2330. The RAW per-field, per-child request answers --
            # the one read on this path that is not a derived column, and the
            # only reason the paragraph above needs qualifying: the gate and
            # the modes are still read off the registration row and are still
            # never re-parsed here. This read exists because the derived
            # `request_text` joins its sources with `'; '` and keeps no field
            # boundary, so the panel cannot say which form -- or which child
            # -- produced which sentence without going back to the values.
            # Absent from `build_summary`'s TaskGroup for the same reason
            # last year's cabins are.
            request_values_task = tg.create_task(self.repository.fetch_request_text_values(year))
            aliases_task = tg.create_task(self.repository.count_open_unresolved_aliases(year))
            # ONE placement source, chosen here rather than merged later. A
            # scenario does not read the mirror at all -- which is what makes
            # "no fall-through" a property of the request rather than of the
            # merge that used to follow it, and saves a session-scoped round
            # trip while it is at it.
            placements_task = tg.create_task(
                self.repository.fetch_draft_assignments(year, session_cm_id, scenario)
                if scenario
                else self.repository.fetch_assignments(year, session_cm_id)
            )
            # There is deliberately NO second availability read here. 1500000135
            # deleted this table's scenario dimension, so a scenario has nothing
            # to overlay -- see fetch_availability.
            #
            # ALWAYS fetched now, mirror included (1500000140). A merge is a
            # fact about the weekend, not only about a plan -- unlike a
            # placement, no sync writes a draw level, so there is no record of
            # truth a scenario-gated read was ever protecting here. The
            # CampMinder mirror (`scenario == ""`) still gets no SCENARIO row
            # -- there is none to have -- but it can and does have a
            # WEEKEND-LEVEL row, and fetch_slot_merges returns exactly that
            # tier for a blank scenario rather than an empty list.
            # resolve_combined then sees both tiers.
            merges_task = tg.create_task(self.repository.fetch_slot_merges(year, session_cm_id, scenario))

        adult_reg_attendees = adult_reg_task.result() if adult_reg_task is not None else []
        flags_by_person: dict[int, AccessibilityFlagSummary] = {}
        prior_person_cm_ids = prior_adult_task.result() if prior_adult_task is not None else set()
        if adult_needs_task is not None:
            flags_by_person = adult_need_flags_by_person(adult_needs_task.result())
        elif adult_reg_attendees:
            # OD-52: an Adult Reg adult answers the same person-level need
            # questions an adult-weekend guest does, so a family board that has
            # any reads them too. AFTER the TaskGroup, because only the Adult
            # Reg read says whether there is anyone to read them for, and a
            # family weekend without one pays nothing. Cached per year, shared
            # with the adult boards. Absent from `build_summary`: no count
            # reads a flag.
            #
            # Owner ruling 2026-12-21: an Adult Reg own card is Returning on
            # the adult's OWN history too, at either adult-only program.
            async with asyncio.TaskGroup() as tg:
                needs_task = tg.create_task(self.repository.fetch_adult_need_values(year))
                prior_weekend_task = tg.create_task(self.repository.fetch_prior_adult_person_cm_ids(year))
                prior_adult_reg_task = tg.create_task(self.repository.fetch_prior_adult_reg_person_cm_ids(year))
            flags_by_person = adult_need_flags_by_person(needs_task.result())
            prior_person_cm_ids = prior_weekend_task.result() | prior_adult_reg_task.result()
        households = await self._resolve_households(
            session_type, [*attendees_task.result(), *adult_reg_attendees], households_task.result()
        )

        write_ins = write_ins_task.result()
        unit_summaries = self._build_units(
            units_task.result(),
            availability_task.result(),
            write_ins,
            merges_task.result(),
        )
        # ONE index, threaded to both consumers below -- see `_BathroomIndex`'s
        # own "built ONCE per call" docstring. Rebuilding a second one from the
        # same `unit_summaries` for `_build_counts` was caught in review on
        # kindred#2041's PR.
        unit_index = _BathroomIndex.build(unit_summaries)
        # FIVE IN-PLACE RESOLVERS, AND `build_summary._entry` RUNS THE SAME
        # FIVE.
        #
        # This comment said "only on THIS path" until kindred#2502, on the
        # reasoning that `WeekendSummaryEntry` carries no `units` so resolving
        # there would be work no response can read. That is no longer true of
        # any of them: the identical five are wired into `_entry` now, because
        # ONE orchestrator resolving and the other not is precisely how the
        # bathroom gap survived unnoticed. See the note there for what they do
        # and do not move on that path.
        #
        # Six of them walk the leaves and write a `*_coverage` grade
        # (kindred#1912, #2224, #2438, #2502, #2327 x2). The seventh is not a
        # coverage grade at all: it overwrites a CONTAINER's own `bathroom`
        # from its rooms. It repeats their leaf comprehension and their
        # `is_active` filter rather than calling `_resolve_amenity_coverage`,
        # because it needs `container_bathroom`'s group reasoning and that
        # walk is parameterised on one flag per room. Nothing here depends on
        # the ORDER of the seven -- they are independent, and grouped because
        # they are one thought.
        _resolve_power_coverage(unit_summaries, unit_index)
        _resolve_fridge_coverage(unit_summaries, unit_index)
        _resolve_ramp_coverage(unit_summaries, unit_index)
        _resolve_ac_coverage(unit_summaries, unit_index)
        _resolve_heat_coverage(unit_summaries, unit_index)
        _resolve_weatherized_coverage(unit_summaries, unit_index)
        _resolve_bathroom(unit_summaries, unit_index)
        # A SECOND PASS, and it has to be: a unit's cover can come from a row
        # on a unit built after it, so there is no order in which one pass over
        # `_build_units` would see every own-row it needs.
        #
        # ON BOTH PATHS SINCE kindred#2503. The comment that used to stand here
        # said this walk was the one resolver `build_summary` skipped, on the
        # reasoning that a cover is read off `units` and no COUNT reads one --
        # and it named exactly the condition that would end that: "if
        # `is_family_available` ever reads the RESOLVED cover rather than the
        # unit's own write-in row, this call has to run on both paths or the
        # lander and the board will disagree about which houses are free."
        # That is precisely what `_resolve_family_availability` below does, so
        # `build_summary._entry` now runs this pair too.
        #
        # ONE capacity map and ONE id set, threaded to both write-in
        # resolvers -- see `_capacity_by_code`, which is a function precisely
        # so this pairing is identical in `build_summary._entry` by
        # construction rather than by review.
        capacity_by_code = _capacity_by_code(unit_summaries, unit_index)
        write_in_index = write_in_rows_by_unit(write_ins)
        _resolve_write_in_covers(unit_summaries, write_in_index, capacity_by_code)
        # SIXTH RESOLVER, AND `build_summary._entry` RUNS IT TOO -- it must, or
        # the lander and the board disagree about which houses are free. It
        # takes the id set as well as the covers: a blank-coded unit is dropped
        # from the code-keyed cover map on purpose, and the set is what still
        # closes it. See the resolver's own blank-code paragraph.
        free_spots_by_unit = _resolve_family_availability(
            unit_summaries, capacity_by_code, write_in_index, is_adult=is_adult
        )
        housing_names = housing_names_task.result()
        live_last_year = live_last_year_task.result() if live_last_year_task is not None else []
        lineages = lineages_task.result() if lineages_task is not None else None
        enrolled_last_year: set[int] = set()
        live_family_cabins: dict[int, str] = {}
        if enrolled_last_year_task is not None:
            enrolled_last_year = enrolled_last_year_task.result()
        elif enrolled_rows_last_year_task is not None:
            enrolled_rows = enrolled_rows_last_year_task.result()
            enrolled_last_year = {
                cm_id for row in enrolled_rows if (cm_id := _expanded_cm_id(row, "person", "household_id")) > 0
            }
            live_family_cabins = _last_year_family_live_cabins(
                enrolled_rows,
                live_last_year,
                housing_names,
                year=year - 1,
                board_session_cm_id=session_cm_id,
                lineages=lineages,
            )
        bunking_requests: dict[int, BunkingRequestSummary] | None = None
        if jotform_task is not None:
            registration_raw = (
                adult_need_raw_by_person(adult_needs_task.result()) if adult_needs_task is not None else {}
            )
            filings = filings_by_person(jotform_task.result(), session_cm_id=session_cm_id)
            bunking_requests = {
                person_cm_id: build_bunking_request(person_filings, registration_raw.get(person_cm_id))
                for person_cm_id, person_filings in filings.items()
            }
            # kindred#2759 follow-up: a board write-in linked to a filing
            # carries that filing's request, drawn with the adult card's mark.
            write_in_requests = {
                key: build_write_in_request(linked)
                for key, linked in filings_by_write_in(jotform_task.result(), session_cm_id=session_cm_id).items()
            }
            for unit_summary in unit_summaries:
                for cover in unit_summary.write_ins:
                    if cover.write_in_key:
                        cover.bunking_request = write_in_requests.get(cover.write_in_key)
        parties = self._build_parties(
            year=year,
            session_type=session_type,
            session_start=_as_date(_s(session, "start_date")),
            attendees=attendees_task.result(),
            households=households,
            prior_cm_ids=prior_task.result(),
            # RESOLVED HERE, not in the party builder, and at `year - 1`
            # (kindred#2332). The string came out of the PRIOR season, so the
            # prior season is the year its alias window is tested at; testing
            # it at the roster's own year would strand every row whose alias
            # carries `valid_to_year = 2024` on its raw spelling. The NAME is
            # still the present one -- the window finds the unit, it does not
            # name it.
            #
            # Only where the household ATTENDED that year (kindred#2767): the
            # string survives a cancellation, the attendance does not.
            #
            # From the 2027 board, a household whose every enrolled weekend
            # last season has a CampMinder-layer row reads that row instead
            # (kindred#2775); the ingest places only enrolled parties.
            last_year_cabins={
                **{
                    household_cm_id: housing_names.display_name(raw, year - 1)
                    for household_cm_id, raw in last_year_cabins_task.result().items()
                    if household_cm_id in enrolled_last_year
                },
                **live_family_cabins,
            },
            prior_person_cm_ids=prior_person_cm_ids,
            last_year_cabins_by_person=(
                _last_year_adult_cabins(
                    adult_values_task.result(),
                    adult_weekends_task.result(),
                    housing_names,
                    year=year - 1,
                    board_session_cm_id=session_cm_id,
                    live_rows=live_last_year,
                    lineages=lineages,
                )
                if adult_values_task is not None and adult_weekends_task is not None
                else {}
            ),
            flags_by_person=flags_by_person,
            adults_by_household=adults_task.result(),
            registrations=registrations_task.result(),
            adult_reg_attendees=adult_reg_attendees,
            request_values=request_values_task.result(),
            bunking_requests=bunking_requests,
            assignments=placements_task.result(),
            unit_index=unit_index,
        )
        if not is_adult:
            _name_families(parties)
        counts = self._build_counts(unit_summaries, parties, aliases_task.result(), unit_index, free_spots_by_unit)

        roster = WeekendRosterResponse(
            year=year,
            session_cm_id=session_cm_id,
            session_name=_s(session, "name"),
            session_type=session_type,
            parties=parties,
            units=unit_summaries,
            counts=counts,
        )
        if not include_private_notes:
            _withhold_private_notes(roster)
        return roster

    async def build_summary(self, year: int, scenario: str = "") -> WeekendSummaryResponse:
        """Every listed weekend in the year with its counts, in one pass.

        `build_roster` makes SIXTEEN reads (fourteen concurrent tasks issuing
        fifteen reads -- `_housing_names` is one task making two -- plus
        `fetch_session` alone before them; a family weekend adds one more,
        OD-52's Adult Reg attendees, and a second -- their need answers, after
        the group -- only when it has any), of which TEN are constant across
        every weekend of the year. EIGHT of the ten are year-scoped: the unit
        registry, households, the prior-household set, family-camp adults,
        registrations, the unresolved-alias count, last year's cabins
        (kindred#2075) and the raw per-field request answers (kindred#2330).
        The other two are kindred#2332's registry-naming pair, which carry no
        year at all and are therefore constant for the same reason. Calling
        `build_roster` once per weekend to fill the lander would repeat all
        ten N times, which is why a weekend with zero parties still costs
        about three seconds.

        The lander fetches only SIX of those ten, and declines four. No
        `WeekendSummaryEntry` carries a party -- `_build_parties` runs here
        purely to be counted -- so last year's cabins
        (`RosterParty.last_year_cabin`), kindred#2330's request answers, and
        kindred#2332's two registry reads that would name the cabin all buy
        fields nothing renders. `_build_parties` takes the first two as
        defaulted keywords for exactly that reason, and the naming pair is
        simply absent from the TaskGroup below.

        kindred#1963 measures this from eleven and eight, so that issue is
        partly pre-paid: kindred#1889 deleted `has_medical_narrative`, the only
        consumer of the whole-year `family_camp_medical` map, and kindred#1995
        deleted `count_unconfirmed_units` -- `units_unconfirmed` is now derived
        in `_build_counts` from units already in hand rather than fetched.

        So the year-scoped work happens once here, and only the genuinely
        session-scoped reads run per weekend: availability, write-ins,
        attendees and one placement read -- the synced rows, or the scenario's
        own. The
        per-weekend numbers then come from the SAME `_build_units` /
        `_build_parties` / `_build_counts` helpers the roster uses, so the
        lander cannot drift from the page it links to, and it resolves a
        scenario the same way: replace, never fall through.

        FIVE session-scoped reads per weekend, with or without a scenario:
        availability, one write-in source, attendees, one placement source, and
        slot merges (the last of these unconditional since 1500000140). A
        family weekend adds a SIXTH, its paired Adult Reg attendees (OD-52), as
        `build_roster` does. The two
        "one source" reads are the scenario-aware pair -- the live table or the
        scenario's draft, never both. All weekends start together: the shared
        limit (`pb_read`) decides how many reads run at once, and a read
        waiting there holds no thread.
        """
        sessions = await self._fetch_listed_weekends(year)
        if not sessions:
            return WeekendSummaryResponse(year=year, weekends=[])

        async with asyncio.TaskGroup() as tg:
            units_task = tg.create_task(self.repository.fetch_units(year))
            households_task = tg.create_task(self.repository.fetch_households(year))
            prior_task = tg.create_task(self.repository.fetch_prior_household_cm_ids(year))
            adults_task = tg.create_task(self.repository.fetch_family_camp_adults(year))
            registrations_task = tg.create_task(self.repository.fetch_family_camp_registrations(year))
            aliases_task = tg.create_task(self.repository.count_open_unresolved_aliases(year))
            # Season-scoped like the six above, and read HERE rather than per
            # weekend for the same reason: it is one small table for the whole
            # year, and the lander must badge from the same map `/sessions`
            # reads or the two pages would disagree about a weekend.
            #
            # Wrapped, not the raw repository call: this TaskGroup has six
            # OTHER reads in it, and this is the one PocketBase collection
            # that can legitimately not exist yet (a fresh migration). See
            # `_fetch_session_statuses_or_active` for why a failed read here
            # must not cancel the other six and 500 the lander.
            statuses_task = tg.create_task(self._fetch_session_statuses_or_active(year))
            # Season-scoped for the same reason, and wrapped for the same
            # reason: the lander must date a weekend exactly as `/sessions`
            # does -- it links straight to the page whose nav renders this, so
            # two answers one click apart would contradict each other -- and a
            # freshness read must never cancel the six beside it.
            sync_ends_task = tg.create_task(self._fetch_sync_ends_or_silent(year))

        units = units_task.result()
        households = households_task.result()
        prior_cm_ids = prior_task.result()
        adults_by_household = adults_task.result()
        registrations = registrations_task.result()
        unresolved_aliases = aliases_task.result()
        statuses = statuses_task.result()
        sync_ends = sync_ends_task.result()

        async def _entry(session: Any) -> WeekendSummaryEntry:
            # Both ids, read off THIS weekend's record -- see build_roster's
            # own note. `_entry` runs once per weekend, so a session id hoisted
            # out of this closure would report every weekend against the first
            # one's placements.
            session_pb_id = _s(session, "id")
            entry_cm_id = _i(session, "cm_id")
            async with asyncio.TaskGroup() as inner:
                availability_task = inner.create_task(self.repository.fetch_availability(year, entry_cm_id))
                # Exactly as build_roster reads it, SCENARIO AND ALL, and
                # separately, because this is a DIFFERENT TaskGroup -- wiring
                # one and leaving the other is the half-fix the guards in this
                # file's tests exist to catch. The lander keeps only counts,
                # and every count on it goes through `is_family_available`, so
                # a weekend card that read the wrong scope would report a
                # written-into cabin as open beside a board that draws it
                # closed.
                write_ins_task = inner.create_task(
                    self.repository.fetch_draft_write_ins(year, entry_cm_id, scenario)
                    if scenario
                    else self.repository.fetch_write_ins(year, entry_cm_id)
                )
                attendees_task = inner.create_task(self.repository.fetch_attendees_for_session(year, session_pb_id))
                # Same Adult Reg read as build_roster, or the lander's party
                # counts would disagree with the board's.
                adult_reg_task = (
                    None
                    if _s(session, "session_type") == ADULT_SESSION_TYPE
                    else inner.create_task(self.repository.fetch_adult_reg_attendees(year, entry_cm_id))
                )
                # One placement source, exactly as build_roster chooses it.
                placements_task = inner.create_task(
                    self.repository.fetch_draft_assignments(year, entry_cm_id, scenario)
                    if scenario
                    else self.repository.fetch_assignments(year, entry_cm_id)
                )
                # No second availability read, exactly as build_roster issues
                # none. These are separate TaskGroups and fixing only one of
                # them is the half-fix the guard tests exist to catch.
                #
                # Merges are ALWAYS fetched, exactly as build_roster now does
                # (1500000140) -- the mirror gets the weekend-level tier
                # rather than an empty list.
                merges_task = inner.create_task(self.repository.fetch_slot_merges(year, entry_cm_id, scenario))

            # Own local variable, not a mutation of the shared `households`
            # above: `_entry` runs concurrently, one per weekend, in the
            # TaskGroup below, and `_resolve_households` returns a merged
            # COPY rather than patching in place (kindred#2143) -- so two
            # weekends resolving different missing households at once can
            # never step on each other or leak one weekend's fresh fetch into
            # another's.
            adult_reg_attendees = adult_reg_task.result() if adult_reg_task is not None else []
            session_households = await self._resolve_households(
                _s(session, "session_type"), [*attendees_task.result(), *adult_reg_attendees], households
            )

            unit_summaries = self._build_units(
                units,
                availability_task.result(),
                write_ins_task.result(),
                merges_task.result(),
            )
            # Same one-index-per-call rule `build_roster` follows -- see the
            # comment there and `_BathroomIndex`'s own docstring.
            unit_index = _BathroomIndex.build(unit_summaries)
            # ⚠️ THIS PATH RAN NONE OF THE AMENITY RESOLVERS UNTIL kindred#2502.
            # `build_roster` runs all seven right after building its index;
            # this one built the index and went straight to `_build_counts`,
            # so every coverage field stayed at its `"unknown"` default and a
            # container's bathroom stayed at its own blank row while the
            # board resolved it.
            #
            # ALL SEVEN MOVE NO NUMBER ON THIS PATH TODAY -- not four of them.
            # An earlier draft of this comment left the fifth unexplained, and
            # CodeRabbit read the gap the obvious way and asked for
            # `_resolve_bathroom`'s call to be deleted as having no observable
            # effect. The premise is right; the repair is not. Both halves,
            # verified rather than asserted:
            #
            #   * `_build_counts` reads `is_active`, `inventory_class`,
            #     `is_family_available`, `sleeps` and `is_confirmed`. It reads
            #     no `*_coverage` field and no `bathroom`, and
            #     `WeekendSummaryEntry` exposes nothing but `session` and
            #     `counts`.
            #   * `_resolve_bathroom` writes a CONTAINER's `bathroom`, and the
            #     one function on this path that could read it back --
            #     `_resolve_party_bathroom`, via `_build_parties` -- recomputes
            #     a container's answer from its leaves instead of reading the
            #     container's own field. So the overwrite is invisible there
            #     too.
            #
            # They are wired anyway, and deleting the call is the wrong repair,
            # because the ASYMMETRY is the defect rather than a consequence of
            # it. One orchestrator resolving and the other not is exactly how
            # the bathroom gap survived unnoticed, and the next reader of a
            # coverage field here -- a count over `power_coverage`, a
            # `WeekendSummaryEntry` that grows a units field -- would inherit
            # the gap silently, holding a plausible-looking `"unknown"` rather
            # than failing.
            _resolve_power_coverage(unit_summaries, unit_index)
            _resolve_fridge_coverage(unit_summaries, unit_index)
            _resolve_ramp_coverage(unit_summaries, unit_index)
            _resolve_ac_coverage(unit_summaries, unit_index)
            _resolve_heat_coverage(unit_summaries, unit_index)
            _resolve_weatherized_coverage(unit_summaries, unit_index)
            _resolve_bathroom(unit_summaries, unit_index)
            # THE EIGHTH AND NINTH RESOLVERS, and unlike the seven above they
            # MOVE NUMBERS ON THIS PATH. `_build_counts` reads
            # `is_family_available`, so the cover walk and the availability
            # resolution have to run here exactly as `build_roster` runs them
            # -- see the block there, whose comment predicted this and named
            # the failure mode: the lander and the board disagreeing about
            # which houses are free.
            #
            # ONE `capacity_by_code` and ONE id set, through the SAME
            # `_capacity_by_code` helper `build_roster` calls -- extracted so
            # the two orchestrators cannot drift on the map that feeds both
            # write-in resolvers.
            capacity_by_code = _capacity_by_code(unit_summaries, unit_index)
            write_in_index = write_in_rows_by_unit(write_ins_task.result())
            _resolve_write_in_covers(unit_summaries, write_in_index, capacity_by_code)
            free_spots_by_unit = _resolve_family_availability(
                unit_summaries,
                capacity_by_code,
                write_in_index,
                is_adult=_s(session, "session_type") == ADULT_SESSION_TYPE,
            )
            parties = self._build_parties(
                year=year,
                session_type=_s(session, "session_type"),
                # THIS weekend's start. The six year-scoped fetches above are
                # shared across every weekend in the year; the as-of date is
                # emphatically not one of them.
                session_start=_as_date(_s(session, "start_date")),
                attendees=attendees_task.result(),
                households=session_households,
                prior_cm_ids=prior_cm_ids,
                adults_by_household=adults_by_household,
                registrations=registrations,
                adult_reg_attendees=adult_reg_attendees,
                assignments=placements_task.result(),
                unit_index=unit_index,
            )
            return WeekendSummaryEntry(
                session=self._session_summary(session, statuses, sync_ends),
                counts=self._build_counts(unit_summaries, parties, unresolved_aliases, unit_index, free_spots_by_unit),
            )

        async with asyncio.TaskGroup() as tg:
            entry_tasks = [tg.create_task(_entry(session)) for session in sessions]

        return WeekendSummaryResponse(year=year, weekends=[task.result() for task in entry_tasks])

    async def get_household_medical(self, year: int, household_cm_id: int) -> HouseholdMedicalResponse:
        """The medical narrative. The router gates this on `bunking.manage`.

        Two narrow reads, deliberately sequential: the household resolves the
        PB id that the medical read is anchored to. The whole-year maps this
        used to scan would put every family's narrative in memory to answer
        one -- a disclosure problem before it is a performance one.
        """
        household = await self.repository.fetch_household_by_cm_id(year, household_cm_id)
        household_pb_id = _s(household, "id") if household is not None else ""
        record = await self.repository.fetch_medical_for_household(year, household_pb_id)
        if record is None:
            return HouseholdMedicalResponse(household_cm_id=household_cm_id, year=year)
        return HouseholdMedicalResponse(
            household_cm_id=household_cm_id,
            year=year,
            **{field: _s(record, field) for field in sorted(MEDICAL_NARRATIVE_FIELD_NAMES)},
            **{field: _gate(record, field) for field in sorted(MEDICAL_GATE_FIELD_NAMES)},
        )

    async def get_person_need_narrative(self, year: int, person_cm_id: int) -> PersonNeedNarrativeResponse:
        """An adult guest's own Accommodation-Explain. The router gates this on
        `bunking.manage`. One narrow read, anchored on the person and the year;
        distinct non-empty values are kept in order, never merged with any
        other person's or household's text."""
        rows = await self.repository.fetch_person_need_narratives(year, person_cm_id)
        texts = list(dict.fromkeys(text for row in rows if (text := _s(row, "value").strip())))
        return PersonNeedNarrativeResponse(
            person_cm_id=person_cm_id, year=year, accommodation_explain="\n\n".join(texts)
        )

    async def _housing_names(self) -> HousingNameResolver:
        """See `build_housing_name_resolver`."""
        return await build_housing_name_resolver(self.repository)

    async def build_household_journey(self, household_cm_id: int) -> HouseholdJourneyResponse:
        """A household's family-camp record, year by year (kindred#2073).

        THE WINDOW IS DISCOVERED, NOT CHOSEN, AND ENROLLMENT IS WHAT
        DISCOVERS IT (kindred#2516). A year appears when camp actually had
        this household -- an enrolled attendee on one of its weekends -- which
        is how summer answers the same question (the camper journey reads
        enrolled attendees only, `camper_journey_service`). Discovery still floats: attendance reaches
        back to 2017 while housing only reaches 2022, so the view stays honest
        about a shorter housing window sitting inside a longer attendance one,
        and a hard-coded floor would still either invent empty rows or
        truncate a long-standing family.

        WHAT IT NO LONGER DOES is take the UNION of three traces. The other
        two fire on a form being filled in, not on anybody turning up, so a
        cancelled or waitlisted family carried a year identical to one they
        attended -- the defect staff reported. One exception survives, for
        PAPER registrations, which leave a cabin and nothing else. The rule
        and both of its edges are stated at `years` below.

        The cabin comes from the household's own registration rows, read once
        across every year. It used to come from kindred#2075's year-wide join,
        swept once per traced year; the per-household read now applies that
        join's rules itself -- bridged on `households.cm_id` rather than the
        PB id, only a registration hung off its own year's household, the
        string stripped -- so there is still ONE definition of "where did they
        sleep", and it costs one read instead of two whole years per row.

        HOUSEHOLD GRAIN, NOT CAMPER GRAIN. Each year's members are built from
        that year's rows and no other's -- children age out, adults change,
        and a party carried forward would show a family who no longer exists.

        Concurrency mirrors the roster's: the cross-year reads go together,
        then the per-year "did anybody have a cabin" checks go together with
        the registry read. Those checks are one-row reads, uncached.
        """
        # An unresolvable household (`household_cm_id = 0`) reads nothing --
        # each repository method refuses it too, but returning here keeps the
        # per-year checks from running against an empty trace set as though
        # it were a real first-time family.
        if household_cm_id <= 0:
            return HouseholdJourneyResponse(household_cm_id=household_cm_id)

        attendees, adults_by_year, registration_cabins, live_rows = await asyncio.gather(
            self.repository.fetch_household_family_attendees(household_cm_id),
            self.repository.fetch_household_adults_by_year(household_cm_id),
            self.repository.fetch_household_registration_cabins(household_cm_id),
            # kindred#2775: the CampMinder layer, one row per weekend, 2026 on.
            self.repository.fetch_household_live_assignments(household_cm_id),
        )

        children_by_year: dict[int, list[Any]] = {}
        # kindred#2420: each traced child's age has to be computed at THAT
        # CHILD'S OWN family session start, not at the year's earliest
        # camp-wide family session -- a season runs several (from May
        # through December), and a
        # household attends whichever one it booked, not necessarily the
        # first of the year. Keyed the same way `seen_by_year` below is, so
        # the year's earliest of THIS CHILD'S OWN attendee rows wins, ties
        # included, without a second pass over `attendees`.
        session_start_by_year: dict[int, dict[Any, date]] = {}
        # A JOURNEY ROW IS A YEAR, NOT A SESSION, and this is where that stops
        # being a wording point. A family can book two of a season's weekends,
        # which gives one child TWO enrolled family attendee rows in the same
        # year -- both expanding to the SAME `persons` record, because
        # `persons` is per-year rather than per-enrollment. Measured on the
        # production snapshot 2026-08-09: it happens to some children in every
        # year from 2017 on.
        #
        # Keyed on the CampMinder person id, which is the identity the wire
        # already publishes the child under (`PartyChild.person_cm_id`) and
        # the key the members modal renders each <li> with -- so a duplicate
        # here is a duplicate name, a headcount overstated by one, and two
        # React children under one key. The PB record id is the fallback for
        # the rare person row with no cm_id; a row with neither is kept rather
        # than collapsed onto every other anonymous sibling.
        seen_by_year: dict[int, set[Any]] = {}
        # WHICH WEEKENDS, and who went to which (kindred#2393). Both fall out
        # of the SAME attendee rows the members already come from, so the
        # session grain costs no extra round trip -- `session` has been in the
        # expand since kindred#2420.
        #
        # Filled BEFORE the dedup below, deliberately: the second attendee row
        # for a child is exactly the second weekend, so skipping it here would
        # publish a multi-weekend year as a single-weekend one and then pin the
        # cabin to it -- the precise wrong answer `AttributeSession` refuses to
        # give.
        sessions_by_year: dict[int, dict[int, HouseholdJourneySession]] = {}
        child_sessions_by_year: dict[int, dict[Any, set[int]]] = {}
        # EVERY year with a family-session attendee row, at ANY status. Not a
        # year source -- a DISQUALIFIER, and the only thing that separates a
        # stale cabin from a paper registration. See `years` below.
        family_row_years: set[int] = set()
        for attendee in attendees:
            expand = getattr(attendee, "expand", None) or {}
            person = expand.get("person")
            if person is None:
                continue
            year = _i(attendee, "year")
            family_row_years.add(year)
            # THE ENROLLMENT FILTER LIVES HERE, not in the query, and it gates
            # MEMBERSHIP only. `fetch_household_family_attendees` deliberately
            # returns every status so the year rule below can tell a CANCELLED
            # child -- whose `cabin_assignment` is a stale string staff wrote
            # before the cancellation -- from NO child at all, which is a paper
            # registration whose cabin is real. Neither is a member of the
            # party, so both stop here; only the year they banked above
            # survives, and only as a disqualifier.
            if _i(attendee, "status_id") != ACTIVE_ENROLLED_STATUS_ID:
                continue
            session = expand.get("session")
            identity = _child_identity(person)
            start = _as_date(_s(session, "start_date")) if session is not None else None
            if identity and start is not None:
                starts = session_start_by_year.setdefault(year, {})
                existing = starts.get(identity)
                if existing is None or start < existing:
                    starts[identity] = start
            # `cm_id` and not the PB record id: it is the identity the wire
            # publishes a weekend under everywhere else, and the key the
            # client tabs on. A session row without one is dropped rather
            # than published as weekend 0, which would collapse every
            # unidentified weekend onto a single tab.
            session_cm_id = _i(session, "cm_id") if session is not None else 0
            if session_cm_id:
                year_sessions = sessions_by_year.setdefault(year, {})
                if session_cm_id not in year_sessions:
                    year_sessions[session_cm_id] = HouseholdJourneySession(
                        session_cm_id=session_cm_id,
                        # VERBATIM. The client abbreviates it for the panel
                        # (`weekendLabel`); the wire carries what CampMinder
                        # calls the weekend.
                        name=_s(session, "name"),
                        start_date=_s(session, "start_date"),
                    )
                if identity:
                    child_sessions_by_year.setdefault(year, {}).setdefault(identity, set()).add(session_cm_id)
            if identity:
                seen = seen_by_year.setdefault(year, set())
                if identity in seen:
                    continue
                seen.add(identity)
            children_by_year.setdefault(year, []).append(person)

        # ENROLLMENT DISCOVERS THE YEAR, AND A CABIN IS THE ONE EXCEPTION
        # (kindred#2516).
        #
        # A journey year says "camp had this household", so it is discovered
        # the way summer discovers one -- from enrollment, matching the
        # camper journey's enrolled-only read (`camper_journey_service`). Until #2516
        # this was the UNION of three traces, and two of them fire on a form
        # being filled in rather than on anybody turning up:
        # `family_camp_registrations` and `family_camp_adults` are derived
        # from custom values keyed on household and year, so a waitlisted or
        # cancelled family had both. That is the defect staff reported --
        # "these families have cancelled for FC2, but still show" -- and it
        # drops many household-years on the production snapshot, few of them
        # in 2026.
        #
        # ⚠️ AN ENROLLED CHILD IS THE ONLY CAMPMINDER EVIDENCE OF A FAMILY
        # ATTENDING, and adult weekends are NOT a second kind. Men's and
        # Women's Weekend and Renewal & Reflection are a different program that
        # enrols adults directly; ADULTS-ONLY FAMILY CAMP IS PAPER ONLY and
        # never reaches CampMinder. So for a family camp to be visible here at
        # all, a child had to register, which means a family-session attendee
        # row. #2516 proposed reading adult weekends on the measurement that
        # some "enrolled" registrations have no enrolled child but do have an
        # adult-weekend row -- circular, because the `enrollment_status` those
        # rows then carried (dropped, kindred#2561) was derived from
        # `session_type IN ("family", "adult")`. None of them turns out to have
        # a family-session row in any state.
        #
        # THE PAPER EXCEPTION, and it is the one thing a cabin can prove. A
        # paper registration leaves no attendee row at all, but staff still
        # type where the family slept -- and somebody with a cabin slept here.
        # Nearly all of them are in 2022, the post-COVID restart when paper was
        # heaviest; hardly any since.
        #
        # ⛔ THE CABIN ALONE IS NOT ENOUGH, and this is the half that is easy
        # to get wrong. A household whose child was booked and then CANCELLED
        # also holds a cabin, because staff assigned it first and nothing
        # clears the field. Many household-years look exactly like that and
        # must NOT render. The discriminator is whether a family-session row
        # exists AT ALL -- a cancellation leaves one, a paper registration
        # leaves none -- which is why the read above returns every status.
        #
        # Nothing before 2022 is rescued: `cabin_assignment` is blank on all
        # rows from 2017-2021, so 2020 (cancelled after enrollment) and
        # 2021 (cancelled before it) drop in full, as they should.
        # Stripped: a string of spaces names no cabin, so it proves nothing.
        paper_registration_years = {
            year for year, cabin in registration_cabins.items() if cabin.strip() and year not in family_row_years
        }
        # Year 0 is not a year. A row whose `year` column never populated
        # would otherwise open the journey with a blank heading.
        years = [year for year in sorted(set(children_by_year) | paper_registration_years, reverse=True) if year > 0]
        # THE HOUSEHOLD'S OWN CABIN IS ALREADY IN HAND. It comes from the
        # per-household read above, stripped the way the year-wide join
        # (`fetch_cabin_assignments_by_household_cm_id`) strips it. That join
        # used to run here once per journey year, back to 2017 -- two
        # whole-year reads apiece to learn one string, about 2.9 s of a 3.3 s
        # first open. It stays on the roster's `year - 1` card, where the
        # whole board shares it.
        cabins = {year: registration_cabins.get(year, "").strip() for year in years}
        # What the join's EMPTINESS told `_housing_state` is asked directly,
        # and only for a blank year: a household with a cabin is placed
        # whatever anybody else holds. Alongside the registry read, since
        # neither depends on the other.
        blank_years = [year for year in years if not cabins[year]]
        any_cabin, housing_names = await asyncio.gather(
            asyncio.gather(*(self.repository.year_has_any_cabin(year) for year in blank_years)),
            self._housing_names(),
        )
        others_housed = {year for year, housed in zip(blank_years, any_cabin, strict=True) if housed}

        live = live_names(live_rows, housing_names.display_name_for_unit_ids)

        rows: list[HouseholdJourneyYear] = []
        for year in years:
            cabin = cabins[year]
            children = _children_oldest_first(children_by_year.get(year, []))
            year_starts = session_start_by_year.get(year, {})
            year_sessions_ordered = sorted(sessions_by_year.get(year, {}).values(), key=_session_order)
            child_sessions = child_sessions_by_year.get(year, {})
            # kindred#2332. THIS ROW'S OWN YEAR is the alias window -- the
            # window says which raw string was in use then, which is what finds
            # the unit. The name is always the present one.
            cabin_name = housing_names.display_name(cabin, year)
            cabin_name_raw = cabin
            # PRESENCE, not resolvability: a string nobody can map is still a
            # household that was placed. Deriving the state from `cabin_name`
            # instead would report the three unmappable strings (kindred#2392)
            # as unplaced families.
            housing = _housing_state(cabin, year in others_housed)
            # kindred#2775's reading rule: from 2026, a year whose EVERY
            # enrolled weekend has a live row reads the CampMinder layer, one
            # cabin per weekend; any other year keeps the lines above.
            year_live = live_cabins_for_year(
                year,
                {entry.session_cm_id for entry in year_sessions_ordered},
                {session: name for (live_year, session), name in live.items() if live_year == year},
            )
            weekend_cabins: list[HouseholdJourneyWeekendCabin] = []
            if year_live is not None:
                housing = "placed"
                weekend_cabins = [
                    HouseholdJourneyWeekendCabin(
                        session_cm_id=entry.session_cm_id,
                        cabin_name=year_live[entry.session_cm_id],
                        cabin_name_raw=cabin if cabin and cabin_name == year_live[entry.session_cm_id] else "",
                    )
                    for entry in year_sessions_ordered
                ]
                distinct = {weekend.cabin_name for weekend in weekend_cabins}
                if len(distinct) == 1 and cabin_name not in distinct:
                    # One cabin every weekend, and the year's string does not
                    # name it (changed, cleared, or never keyed): the live row
                    # is the year's cabin.
                    cabin_name = next(iter(distinct))
                    cabin_name_raw = ""
            rows.append(
                HouseholdJourneyYear(
                    year=year,
                    housing=housing,
                    cabin_name=cabin_name,
                    cabin_name_raw=cabin_name_raw,
                    weekend_cabins=weekend_cabins,
                    sessions=year_sessions_ordered,
                    # THE GO INGEST'S REFUSAL, MIRRORED (kindred#2393).
                    # `AttributeSession` pins the year's one cabin string to a
                    # weekend only when the household attended exactly one; a
                    # read surface that guessed where the ingest declines
                    # would put the two into disagreement about the same fact.
                    #
                    # `cabin` and not `housing == "placed"` for the same
                    # reason `_housing_state` reads presence: an unmappable
                    # string is still a cabin to attribute. With no cabin
                    # there is nothing to pin, and publishing the weekend id
                    # anyway would read as "housed in FC1" for a household
                    # nobody placed. A live CampMinder-layer row on that one
                    # weekend (kindred#2775) IS a placement, cabin string or
                    # not, so it pins too.
                    housing_session_cm_id=(
                        year_sessions_ordered[0].session_cm_id
                        if (cabin or year_live is not None) and len(year_sessions_ordered) == 1
                        else None
                    ),
                    adults=[_party_adult(adult) for adult in adults_by_year.get(year, [])],
                    children=[
                        # Each child's OWN attended session start
                        # (kindred#2420) -- `None` when this child's
                        # attendee row carried no readable session date
                        # (e.g. an unexpanded `session` relation, or a
                        # camp_sessions row missing `start_date`), in which
                        # case `_party_child` keeps the current-season
                        # fallback rather than guessing at a camp-wide date.
                        _party_child(
                            child,
                            as_of=year_starts.get(_child_identity(child)),
                            # Ordered through the YEAR'S ordering rather than
                            # sorted again, so a child's weekends read in the
                            # same left-to-right order the row's own weekend
                            # line does. One rule, applied once.
                            session_cm_ids=[
                                entry.session_cm_id
                                for entry in year_sessions_ordered
                                if entry.session_cm_id in child_sessions.get(_child_identity(child), frozenset())
                            ],
                        )
                        for child in children
                    ],
                )
            )
        return HouseholdJourneyResponse(
            household_cm_id=household_cm_id,
            # kindred#3007 (owner ruling 2026-12-17, "a"): each shown year's children at that year's weekend (else that
            # year's adults: "use the adults at the weekend"), joined newest year first -- the journey spans seasons
            # by design. The ONE rule: bunking/households/family_name.py.
            family_name=family_label(
                family_surnames_across_years(
                    [row.children for row in rows], [_attending_adults(row.adults) for row in rows]
                ),
                wrapper=True,
            ),
            years=rows,
        )

    # ---------------------------------------------------------------- units

    def _build_units(
        self, units: list[Any], availability: list[Any], write_ins: list[Any], merges: list[Any]
    ) -> list[LodgingUnitSummary]:
        # TWO SOURCES, ONE FIELD, and the split between them is kindred#2382.
        #
        # `lodging_availability` answers the staff<->family ROLE question --
        # "a staff cabin opened to families for this weekend" -- and keeps its
        # no-scenario shape, because that is an operational fact about the
        # WEEKEND and 1500000135's reasoning is exactly right for it.
        # `lodging_write_ins` answers OCCUPANCY: somebody is in the room. That
        # is a modelling fact (not every write-in is non-rostered staff -- some
        # are paper registrations for families arriving with no children), so it
        # got a table of its own with a scenario-scoped draft twin beside it.
        #
        # ONE layer each, and still no overlay -- but since PR 3 of
        # kindred#2382 the two halves SCOPE differently. The role rows are the
        # same for every plan (`lodging_availability` has no scenario column).
        # The write-in rows are whichever table the caller already chose, the
        # live one or a scenario's own draft, and a scenario REPLACES -- so
        # what arrives here is the whole occupancy answer for the scope that
        # was asked for, and nothing below merges a second source into it.
        role_row_by_unit = {_s(row, "unit"): row for row in availability}
        # N ROWS PER UNIT, through the same index the cover walk reads. This
        # was `{_s(row, "unit"): row for row in write_ins}` -- a dict keyed on
        # unit id, so two rows on one unit silently collapsed to whichever the
        # fetch returned LAST and the other left the payload altogether. The
        # role table above keeps its singular shape on purpose: a RELEASE
        # names no occupant, so there is nothing to have two of, and
        # `idx_lodging_avail_unique` is not moving.
        write_in_rows = write_in_rows_by_unit(write_ins)

        # id -> code, so the parent relation can be published as a code.
        code_by_id = {_s(unit, "id"): _s(unit, "code") for unit in units}

        # Two tiers in one list (1500000140), split on whether the row's own
        # `scenario` is set. Absent row at EITHER tier means inherit -- see
        # resolve_combined -- so this builds two dicts rather than merging
        # session-level rows into `scenario_merge_by_unit` under a `, False`
        # default, which would collapse "no scenario row" into "scenario row
        # says split" and make a weekend-level combine unreachable from a
        # scenario that never touched the unit. Both keyed by unit id, which
        # is what the relation stores.
        scenario_merge_by_unit: dict[str, bool] = {}
        session_merge_by_unit: dict[str, bool] = {}
        for row in merges:
            target = scenario_merge_by_unit if _s(row, "scenario") else session_merge_by_unit
            target[_s(row, "unit")] = _b(row, "combined")

        # Bathroom groups are computed across ALL units, because a group's
        # membership does not depend on the session.
        group_members: dict[str, set[str]] = {}
        for unit in units:
            group = _s(unit, "bathroom_group")
            if group:
                group_members.setdefault(group, set()).add(_s(unit, "code"))

        summaries: list[LodgingUnitSummary] = []
        for unit in units:
            map_x, map_y = _map_point(unit)
            code = _s(unit, "code")
            group = _s(unit, "bathroom_group")
            area = (getattr(unit, "expand", None) or {}).get("area")
            inventory_class = _s(unit, "inventory_class")
            unit_id = _s(unit, "id")
            role_row = role_row_by_unit.get(unit_id)
            # THE FIRST OWN ROW, and the three flat fields below say so. The
            # multi-row answer is `write_ins` on the summary, resolved by the
            # cover walk from the same index; these stay as they are because
            # deprecating them is an api-types regeneration plus every
            # frontend reader, and because with one row -- which is all the
            # unique indexes permit today -- "the first" and "the" are the
            # same row and nothing on the wire moves.
            own_rows = write_in_rows.get(unit_id, [])
            write_in_row = own_rows[0] if own_rows else None
            # TWO FIELDS, TWO QUESTIONS, since PR 4 of kindred#2382 took the
            # compat shim out. `family_available_override` is now the ROLE row
            # and nothing else -- a staff cabin opened to families for the
            # weekend, or a bare `false` closing one -- while "is somebody in
            # this space" is answered by `write_ins` alone. Until PR 4 this field
            # reported `False` for an occupancy too, because
            # `is_family_available` and the board's open-tint were both derived
            # from it; both read the occupancy source directly now.
            #
            # A unit with NO role row maps to None, never False: those are
            # different answers, and `bool(...)` on a missing row would close
            # every cabin nobody has said anything about. A written-into unit
            # with no role row is exactly that case -- the write-in says
            # nothing about the role, so neither does this.
            #
            # Occupancy is folded into the DERIVED answer rather than
            # overwriting the role on the wire -- but NOT here, and not by the
            # call below, which passes `free=None` and is role-only since
            # kindred#2503. `_resolve_family_availability` recomputes it from
            # the resolved covers after the cover walk. Its rule is
            # `is_family_available` in lodging_rules.py, where occupancy stopped
            # being absolute: what closes a unit is having no beds left.
            #
            # BOTH ROWS AT ONCE IS REACHABLE, and stopped needing a race in PR
            # 4 of kindred#2382. `set_availability` still drops the fact it is
            # not writing, but the occupancy drop is scoped to the caller's own
            # grain while the role row is shared by every scope -- so writing
            # somebody into a cabin on the live board and then releasing it
            # from inside a scenario leaves the live write-in standing beside
            # the new role row. Two staff racing on one cabin get there too.
            # Either way the safe answer is the closed one, which is what the
            # derivation returns.
            override = _maybe_bool(role_row, "family_available")
            # Display text travels BESIDE the decision, never into it, and it
            # comes from whichever row supplied the decision. Stored in the
            # `note` column (1500000118's header says why `note` was kept
            # rather than renamed to `reason`); surfaced to the API as
            # `reason`. This and `set_availability` are the only two places
            # that translate.
            #
            # WHO is in the room (kindred#2078) is translated nowhere: the
            # column and the API field share one name, so unlike `note`/`reason`
            # there is nothing here that can drift out of step with a writer.
            source_row = write_in_row if write_in_row is not None else role_row
            summaries.append(
                LodgingUnitSummary(
                    unit_id=unit_id,
                    code=code,
                    name=_s(unit, "name"),
                    area_code=_s(area, "code") if area is not None else "",
                    area_name=_s(area, "name") if area is not None else "",
                    area_sort_order=_i(area, "sort_order") if area is not None else 0,
                    sleeps=unit_capacity(_i(unit, "sleeps")),
                    beds=_beds(unit),
                    # The units INVENTORY evaluates each unit as its own
                    # one-element slot, so a room that only clears the
                    # bathroom bar as half of a two-room placement is scored
                    # here as if it stood alone. (Multi-room placements do
                    # reach the roster: a placement whose `units` set has 2+
                    # members sets RosterParty.is_merged_slot and lists every
                    # leaf code on RosterParty.unit_codes -- so the gap is
                    # here, on the inventory, not on the surface as a whole.)
                    # When the board ships, pass the occupying placement's
                    # unit_codes here instead of the single unit's own code.
                    bathroom=cast(
                        Any,
                        effective_bathroom(
                            _s(unit, "bathroom"),
                            group,
                            frozenset(group_members.get(group, set())),
                            frozenset({code}),
                        ),
                    ),
                    bathroom_group=group,
                    near_bathhouse=_b(unit, "near_bathhouse"),
                    has_power=_b(unit, "has_power"),
                    has_ac=_b(unit, "has_ac"),
                    has_fridge=_b(unit, "has_fridge"),
                    has_shared_fridge=_b(unit, "has_shared_fridge"),
                    has_heat=_b(unit, "has_heat"),
                    is_weatherized=_b(unit, "is_weatherized"),
                    # RAILED to the select's own vocabulary, not cast, so a
                    # grade this code has never heard of reads as NOT ASSESSED
                    # rather than leaking into the payload's Literal
                    # (kindred#2438). See `_ramp_assessment`.
                    has_ramp=_ramp_assessment(_s(unit, "has_ramp")),
                    is_accessible=_b(unit, "is_accessible"),
                    is_confirmed=_b(unit, "is_confirmed"),
                    is_active=_b(unit, "is_active"),
                    is_container=_b(unit, "is_container"),
                    parent_code=code_by_id.get(_s(unit, "parent_unit"), ""),
                    is_combined=resolve_combined(
                        default=_b(unit, "default_combined"),
                        override=scenario_merge_by_unit.get(unit_id),
                        session_override=session_merge_by_unit.get(unit_id),
                    ),
                    inventory_class=inventory_class,
                    # cast, not a re-derivation: `unit_shareability` is total
                    # over the Literal's three members and rails everything
                    # else to `unknown`, but mypy cannot narrow a `str` return
                    # to the Literal on its own.
                    shareability=cast(Shareability, unit_shareability(_s(unit, "shareability"))),
                    family_available_override=override,
                    # `_s` is total over a missing row -- `getattr(None, ..., "")`
                    # -- so "no row at either source" reads as blank without a
                    # second branch. `_maybe_bool` above needs its own, because
                    # blank is not one of the three answers the decision has.
                    occupant_name=_s(source_row, "occupant_name"),
                    reason=_s(source_row, "note"),
                    # Off the WRITE-IN row only, NEVER `source_row`. That falls
                    # back to the role row when there is no write-in, and a role
                    # row names nobody, so a count on it would be a headcount
                    # for no one. `_i_or_none` is total over `None`, so the
                    # no-write-in case needs no separate guard.
                    # Already normalised by `OwnWriteIn` -- `_i_or_none` ran
                    # on the raw record in `write_in_rows_by_unit`, so the 0 ->
                    # None mapping happens once rather than at each reader.
                    party_size=write_in_row.party_size if write_in_row is not None else None,
                    # ROLE ONLY, ON PURPOSE, AND OVERWRITTEN BELOW.
                    #
                    # `free=None` is a deliberate spelling of "no occupancy
                    # resolved yet", not an omission -- `is_family_available`
                    # keeps the argument required precisely so this cannot be
                    # spelled by forgetting it. `_resolve_family_availability`
                    # recomputes every one of these after
                    # `_resolve_write_in_covers` has walked the tree, on BOTH
                    # orchestrators.
                    #
                    # It cannot be decided here: a unit's cover can come from a
                    # row on a unit built AFTER it, which is the same reason
                    # the cover walk is a second pass.
                    is_family_available=is_family_available(inventory_class, override, free=None),
                    map_x=map_x,
                    map_y=map_y,
                )
            )
        return summaries

    # -------------------------------------------------------------- parties

    async def _resolve_households(
        self, session_type: str, attendees: list[Any], households: dict[str, Any]
    ) -> dict[str, Any]:
        """`households`, patched with any household a fresh attendee names
        that the cached year snapshot does not have (kindred#2143).

        `households` is cached until the next sync clear or the six-hour backstop (`fetch_households`,
        kindred#1963); `attendees` is fetched fresh on every call, in the
        SAME TaskGroup. A household created after the snapshot was cached is
        absent from the cached dict even though a brand-new attendee can
        already name it -- the fresh half of this mixed read outrunning the
        cached half. Left alone, `_build_household_parties` falls through to
        a blank record: display_name renders "Household 0" and is_returning
        reads False for a family that may have been coming for years.

        Person-grain (adult weekend) parties never read `households` at all
        (see `_build_parties`), so there is nothing to patch and no reason to
        pay for the check.

        Scoped to exactly the missing ids -- typically zero -- and never
        written back to `lodging_cache`: this is a per-request patch for a
        rare race, not a second cache to keep coherent with the first.
        """
        if session_type == "adult":
            return households
        missing_ids = sorted(
            {
                household_pb_id
                for attendee in attendees
                if (person := (getattr(attendee, "expand", None) or {}).get("person")) is not None
                and (household_pb_id := _s(person, "household"))
                and household_pb_id not in households
            }
        )
        if not missing_ids:
            return households
        fresh = await self.repository.fetch_households_by_ids(missing_ids)
        if not fresh:
            return households
        logger.info(f"Lodging roster: fetched {len(fresh)} household(s) fresh past the {len(households)}-entry cache")
        return {**households, **fresh}

    def _build_parties(
        self,
        *,
        year: int,
        session_type: str,
        session_start: date | None,
        attendees: list[Any],
        households: dict[str, Any],
        prior_cm_ids: set[int],
        adults_by_household: dict[str, list[Any]],
        registrations: dict[str, Any],
        # OD-52. REQUIRED, like `session_start` below: a caller that forgot it
        # would drop Adult Reg adults from one surface and not the other.
        adult_reg_attendees: list[Any],
        assignments: list[Any],
        unit_index: _BathroomIndex,
        # kindred#2075, keyed by household cm_id. DEFAULTED, unlike
        # `prior_cm_ids` beside it, because omitting it is a choice a caller
        # legitimately makes: `build_summary` reads nothing off a party but
        # its counts, so fetching a whole prior year to fill a field nothing
        # renders would put back the cost kindred#1963 bought out. Every
        # OTHER argument here is required precisely because a caller that
        # dropped it would silently degrade the roster.
        last_year_cabins: dict[int, str] | None = None,
        # kindred#2330's raw per-field, per-child request answers, keyed by
        # household PB id. DEFAULTED for exactly the reason above: no
        # `WeekendSummaryEntry` carries a party, so the lander would pay two
        # extra year-scoped reads to build provenance blocks nothing renders.
        request_values: Mapping[str, list[RequestValueRow]] | None = None,
        # kindred#2767's person-grain twins of `prior_cm_ids` and
        # `last_year_cabins`, keyed by the guest's own CampMinder id. On a
        # family board the first holds the Adult Reg own cards' history.
        # DEFAULTED for `last_year_cabins`' reason: the lander keeps only
        # counts, and neither is a count.
        prior_person_cm_ids: set[int] | None = None,
        last_year_cabins_by_person: dict[int, str] | None = None,
        # kindred#2766: each guest's need flags from their own answers, keyed
        # by the guest's CampMinder id. DEFAULTED for the same reason: the
        # lander keeps only counts, and no count reads a flag.
        flags_by_person: Mapping[int, AccessibilityFlagSummary] | None = None,
        # kindred#2759: None means the caller may not see Jotform data at all.
        bunking_requests: Mapping[int, BunkingRequestSummary] | None = None,
    ) -> list[RosterParty]:
        placement_by_household, placement_by_person = self._index_assignments(assignments)
        # kindred#2819: a past season's weekend shows the ages of its first day.
        ages_as_of = session_start if is_past_season(year) else None

        if session_type == ADULT_SESSION_TYPE:
            return self._build_person_parties(
                attendees,
                placement_by_person,
                unit_index,
                ages_as_of=ages_as_of,
                prior_person_cm_ids=prior_person_cm_ids or set(),
                last_year_cabins=last_year_cabins_by_person or {},
                flags_by_person=flags_by_person or {},
                bunking_requests=bunking_requests,
            )

        return self._build_household_parties(
            attendees=attendees,
            # THIS weekend's start, not the year's. Required rather than
            # defaulted: the infant discount is measured against it, and a
            # caller that quietly omitted it would stop discounting on every
            # weekend at once with nothing to notice.
            session_start=session_start,
            ages_as_of=ages_as_of,
            households=households,
            prior_cm_ids=prior_cm_ids,
            last_year_cabins=last_year_cabins or {},
            adults_by_household=adults_by_household,
            registrations=registrations,
            request_values=request_values or {},
            placement_by_household=placement_by_household,
            placement_by_person=placement_by_person,
            adult_reg_attendees=adult_reg_attendees,
            adult_reg_flags=flags_by_person or {},
            adult_reg_prior_person_cm_ids=prior_person_cm_ids or set(),
            bathroom_index=unit_index,
        )

    @staticmethod
    def _placement_of(row: Any) -> _Placement | None:
        """A row's resolved placement, or None.

        None means the row places nobody. On a synced row that is an orphan --
        every unit it named was deleted out from under it, which the DB allows
        -- and on a draft row it is the same thing: a row that says nothing.
        It used to mean more on a draft row (the tombstone, which suppressed
        the CampMinder mirror underneath); kindred#1974 removed the mirror
        from under a scenario, so there is nothing left to suppress.

        Bookability is not this function's concern. A unit that resolves --
        even a container, even an inactive one -- still places the party, and
        never reads as an unresolvable id. Whether staff CAN place a party
        onto such a unit is a write-path question.

        One unit is a normal placement; 2+ read as a merged slot with no unit
        code -- byte for byte the shape the old `lodging_merges` row produced,
        so callers and the board are unaffected by the collapse to one
        relation.
        """
        units = resolved_units(row)
        if not units:
            return None
        codes = tuple(_s(u, "code") for u in units)
        if len(units) == 1:
            return _Placement(codes[0], _s(units[0], "name"), False, codes)
        return _Placement("", " + ".join(_s(u, "name") for u in units), True, codes)

    def _index_assignments(self, assignments: list[Any]) -> tuple[dict[int, _Placement], dict[int, _Placement]]:
        """Map cm_id -> its resolved placement.

        One source, whichever the caller chose: the synced rows in production
        mode, a scenario's own rows under a scenario. There is no merge step
        -- that was the overlay, and kindred#1974 removed it.
        """
        by_household: dict[int, _Placement] = {}
        by_person: dict[int, _Placement] = {}
        for row in assignments:
            placement = self._placement_of(row)
            if placement is None:
                continue
            grain = placement_grain(row)
            if grain is None:
                continue
            if grain[0] == "person":
                by_person[grain[1]] = placement
            else:
                by_household[grain[1]] = placement
        return by_household, by_person

    def _build_person_parties(
        self,
        attendees: list[Any],
        placement_by_person: dict[int, _Placement],
        bathroom_index: _BathroomIndex,
        *,
        ages_as_of: date | None,
        prior_person_cm_ids: set[int],
        last_year_cabins: dict[int, str],
        flags_by_person: Mapping[int, AccessibilityFlagSummary],
        bunking_requests: Mapping[int, BunkingRequestSummary] | None = None,
    ) -> list[RosterParty]:
        parties: list[RosterParty] = []
        for attendee in attendees:
            person = (getattr(attendee, "expand", None) or {}).get("person")
            if person is None:
                continue
            person_cm_id = _i(person, "cm_id") or _i(attendee, "person_id")
            placement = placement_by_person.get(person_cm_id, _NO_PLACEMENT)
            parties.append(
                RosterParty(
                    grain="person",
                    person_cm_id=person_cm_id,
                    display_name=_person_display_name(person),
                    sort_name=_s(person, "last_name") or _last_token(_person_display_name(person)),
                    adults=[
                        PartyAdult(
                            adult_number=1,
                            display_name=_person_display_name(person),
                            legal_name=_person_legal_name(person),
                            age=_shown_age(person, ages_as_of),
                        )
                    ],
                    party_size=1,
                    unit_code=placement.unit_code,
                    unit_name=placement.unit_name,
                    is_merged_slot=placement.is_merged_slot,
                    unit_codes=list(placement.unit_codes),
                    effective_bathroom=cast(
                        EffectiveBathroom, _resolve_party_bathroom(list(placement.unit_codes), bathroom_index)
                    ),
                    # kindred#2767: the one returning rule, at person grain --
                    # any prior enrolled ADULT session, by the guest's own id.
                    is_returning=person_cm_id in prior_person_cm_ids,
                    last_year_cabin=last_year_cabins.get(person_cm_id, ""),
                    # kindred#2766: the guest's OWN answers, parsed by ports of
                    # the Go ingest's rules (`adult_need_answers`). NOT
                    # `_build_flags`: that reads the household's
                    # `family_camp_registrations` row, which is the wrong grain
                    # for a guest -- missing for two thirds of the cohort and
                    # shared by every guest in a household. A guest who
                    # answered nothing honestly reads no needs.
                    flags=flags_by_person.get(person_cm_id, AccessibilityFlagSummary()),
                    # kindred#2759. None = not visible to this caller; a visible
                    # guest with nothing matched is state "no_form".
                    bunking_request=(
                        None
                        if bunking_requests is None
                        else bunking_requests.get(person_cm_id, BunkingRequestSummary(state="no_form"))
                    ),
                    guest=_guest_identity(person),
                )
            )
        parties.sort(key=lambda p: (p.sort_name.casefold(), p.display_name.casefold()))
        return parties

    def _build_household_parties(
        self,
        *,
        attendees: list[Any],
        session_start: date | None,
        ages_as_of: date | None,
        households: dict[str, Any],
        prior_cm_ids: set[int],
        last_year_cabins: dict[int, str],
        adults_by_household: dict[str, list[Any]],
        registrations: dict[str, Any],
        request_values: Mapping[str, list[RequestValueRow]],
        placement_by_household: dict[int, _Placement],
        placement_by_person: dict[int, _Placement],
        adult_reg_attendees: list[Any],
        bathroom_index: _BathroomIndex,
        adult_reg_flags: Mapping[int, AccessibilityFlagSummary] | None = None,
        adult_reg_prior_person_cm_ids: set[int] | None = None,
    ) -> list[RosterParty]:
        if session_start is None:
            # SAY IT. The keyword above is required rather than defaulted so a
            # caller cannot silently switch the infant discount off; an
            # unreadable `start_date` switches it off for the whole weekend
            # from the data side, where that guard cannot reach. Every party
            # keeps its infant bed and the board looks entirely ordinary.
            #
            # One line per roster build, and only on the broken path -- a
            # warning on the ordinary path would appear on every weekend and
            # stop being read. Deliberately NOT extended to a child's missing
            # `birthdate`: that loses one bed's worth of discount, toward
            # keeping the bed, and coverage on the rostered cohort is 100%.
            logger.warning(
                "Lodging roster: unreadable session start_date -- the infant bed discount is off for this weekend"
            )
        children_by_household: dict[str, list[Any]] = {}
        for attendee in attendees:
            person = (getattr(attendee, "expand", None) or {}).get("person")
            if person is None:
                continue
            household_pb_id = _s(person, "household")
            if not household_pb_id:
                continue
            children_by_household.setdefault(household_pb_id, []).append(person)

        parties: list[RosterParty] = []
        party_by_household_pb_id: dict[str, RosterParty] = {}
        for household_pb_id, children in children_by_household.items():
            household = households.get(household_pb_id)
            household_cm_id = _i(household, "cm_id") if household is not None else 0
            registration = registrations.get(household_pb_id)
            adults = adults_by_household.get(household_pb_id, [])
            placement = placement_by_household.get(household_cm_id, _NO_PLACEMENT)
            children_oldest_first = _children_oldest_first(children)
            # THE BED COUNT, and the only two terms in it (kindred#1925,
            # kindred#2046). Both are narrower than the rows they come from:
            # a five-slot adult scrape holds blanks and placeholders, and a
            # child under 18 months brings no bed. The ROWS are published
            # unchanged below -- only the count is filtered, so the frontend
            # can still show what it chose not to count.
            beds = sum(1 for adult in adults if is_attending_adult_name(_adult_display_name(adult)))
            beds += sum(1 for child in children if _consumes_a_bed(child, session_start))

            party = RosterParty(
                grain="household",
                household_cm_id=household_cm_id,
                display_name=household_display_name(household, household_cm_id),
                sort_name=_household_sort_name(
                    children_oldest_first, household_display_name(household, household_cm_id)
                ),
                # EVERY row, placeholders and blanks included -- see
                # `_adult_display_name` for the coalesce and why it is
                # load-bearing. Filtering here instead would blind the
                # frontend to what the server declined to count, and the
                # frontend applies the same predicate at render time
                # (`householdIdentity.isAttendingAdultName`).
                adults=[_party_adult(adult) for adult in adults],
                children=[
                    _party_child(child, as_of=ages_as_of, session_start=session_start)
                    for child in children_oldest_first
                ],
                party_size=beds,
                unit_code=placement.unit_code,
                unit_name=placement.unit_name,
                is_merged_slot=placement.is_merged_slot,
                unit_codes=list(placement.unit_codes),
                effective_bathroom=cast(
                    EffectiveBathroom, _resolve_party_bathroom(list(placement.unit_codes), bathroom_index)
                ),
                arrival_eta=_s(registration, "arrival_eta") if registration is not None else "",
                is_returning=household_cm_id in prior_cm_ids,
                # "" means UNKNOWN, and covers three different facts
                # (kindred#2075): a first-timer, a family who skipped last
                # year, and a family whose last visit predates 2022. The
                # card renders nothing for all three -- see the schema
                # field, which is where the reasoning lives. Not gated on
                # `is_returning`: the two derive from different tables and
                # a cabin we have is a cabin we can show.
                last_year_cabin=last_year_cabins.get(household_cm_id, ""),
                share=self._build_share(registration, request_values.get(household_pb_id, [])),
                flags=self._build_flags(
                    registration,
                    # The two COMPUTED flags on the summary (staff ruling,
                    # 2026-08-21) -- see `_has_child_under_two`,
                    # `_has_bed_exempt_child` and their schema fields for
                    # why neither can be read from the registration row
                    # like their siblings.
                    has_child_under_two=_has_child_under_two(children, session_start),
                    has_bed_exempt_child=_has_bed_exempt_child(children, session_start),
                ),
            )
            parties.append(party)
            party_by_household_pb_id[household_pb_id] = party

        parties.extend(
            self._fold_in_adult_reg(
                party_by_household_pb_id,
                adult_reg_attendees,
                ages_as_of=ages_as_of,
                weekend_person_cm_ids={
                    _i(person, "cm_id") or _i(attendee, "person_id")
                    for attendee in attendees
                    if (person := (getattr(attendee, "expand", None) or {}).get("person")) is not None
                },
                households=households,
                prior_cm_ids=prior_cm_ids,
                last_year_cabins=last_year_cabins,
                placement_by_household=placement_by_household,
                placement_by_person=placement_by_person,
                bathroom_index=bathroom_index,
                flags_by_person=adult_reg_flags or {},
                prior_person_cm_ids=adult_reg_prior_person_cm_ids or set(),
            )
        )
        parties.sort(key=lambda p: (p.sort_name.casefold(), p.display_name.casefold()))
        return parties

    def _fold_in_adult_reg(
        self,
        party_by_household_pb_id: dict[str, RosterParty],
        adult_reg_attendees: list[Any],
        *,
        ages_as_of: date | None,
        weekend_person_cm_ids: set[int],
        households: dict[str, Any],
        prior_cm_ids: set[int],
        last_year_cabins: dict[int, str],
        placement_by_household: dict[int, _Placement],
        placement_by_person: dict[int, _Placement],
        bathroom_index: _BathroomIndex,
        flags_by_person: Mapping[int, AccessibilityFlagSummary],
        prior_person_cm_ids: set[int],
    ) -> list[RosterParty]:
        """OD-52: put the paired Adult Reg adults on the board.

        An adult whose household has people at the weekend joins that family's
        party (mutated in place, bed counted). Everyone else becomes an OWN
        card, which is returned. Adult Reg asks no share question, so own
        cards carry `not_asked`.

        NEEDS are the adult's OWN person-level answers (`flags_by_person`, the
        adult-weekend read), never a household registration row. A joined
        adult's needs OR into the family card's -- an answer can add a need,
        never clear one -- and an adults-only card is the OR of its members.

        RETURNING on an own card is the household's Family Camp history, as on
        a family card, OR any member's own earlier adult weekend or Adult Reg
        (`prior_person_cm_ids`, owner ruling 2026-12-21). A joined adult's
        history is never read: it must not mark a whole family as returning.
        """
        adult_reg_people: list[tuple[Any, int]] = []
        seen: set[int] = set()
        for attendee in adult_reg_attendees:
            person = (getattr(attendee, "expand", None) or {}).get("person")
            if person is None:
                continue
            person_cm_id = _i(person, "cm_id") or _i(attendee, "person_id")
            # Enrolled in both: the weekend's own row wins.
            if person_cm_id in weekend_person_cm_ids or person_cm_id in seen:
                continue
            seen.add(person_cm_id)
            adult_reg_people.append((person, person_cm_id))

        leftover_by_household: dict[str, list[tuple[Any, int]]] = {}
        singles: list[tuple[Any, int]] = []
        joining: dict[str, list[tuple[Any, int]]] = {}
        for person, person_cm_id in adult_reg_people:
            household_pb_id = _s(person, "household")
            if household_pb_id and household_pb_id in party_by_household_pb_id:
                joining.setdefault(household_pb_id, []).append((person, person_cm_id))
            elif household_pb_id:
                leftover_by_household.setdefault(household_pb_id, []).append((person, person_cm_id))
            else:
                singles.append((person, person_cm_id))

        for household_pb_id, people in joining.items():
            family_party = party_by_household_pb_id[household_pb_id]
            slot_by_person = _match_adult_reg_slots(family_party.adults, people)
            for person, person_cm_id in people:
                name = _person_display_name(person)
                slot = slot_by_person.get(person_cm_id)
                if slot is not None:
                    # Typed into a slot too: one adult, flagged, one bed. The
                    # family form has no age, so the person's own is put on.
                    slot.adult_reg = True
                    slot.person_cm_id = person_cm_id
                    slot.last_name = slot.last_name or _s(person, "last_name").strip()
                    slot.age = _shown_age(person, ages_as_of)
                else:
                    family_party.adults.append(
                        PartyAdult(
                            adult_number=max((a.adult_number for a in family_party.adults), default=0) + 1,
                            display_name=name,
                            legal_name=_person_legal_name(person),
                            last_name=_s(person, "last_name").strip(),
                            age=_shown_age(person, ages_as_of),
                            adult_reg=True,
                            person_cm_id=person_cm_id,
                        )
                    )
                    family_party.party_size += 1
                if person_cm_id in flags_by_person:
                    family_party.flags = _or_flags(family_party.flags, flags_by_person[person_cm_id])

        own: list[RosterParty] = []
        for household_pb_id, group in leftover_by_household.items():
            household = households.get(household_pb_id)
            household_cm_id = _i(household, "cm_id") if household is not None else 0
            if len(group) == 1 or household_cm_id <= 0:
                singles.extend(group)
                continue
            group.sort(key=lambda g: (_s(g[0], "last_name").casefold(), _person_first_name(g[0]).casefold()))
            placement = placement_by_household.get(household_cm_id)
            carried_from_person = 0
            if placement is None:
                # A member placed alone before the card became a household.
                carried_from_person = next((cm_id for _, cm_id in group if cm_id in placement_by_person), 0)
                placement = placement_by_person.get(carried_from_person, _NO_PLACEMENT)
            last_names = {_s(person, "last_name").strip() for person, _ in group}
            if len(last_names) == 1 and (shared_last := next(iter(last_names))):
                display_name = " · ".join(_person_first_name(person) for person, _ in group) + f" {shared_last}"
            else:
                display_name = " · ".join(_person_display_name(person) for person, _ in group)
            own.append(
                RosterParty(
                    grain="household",
                    household_cm_id=household_cm_id,
                    adult_reg=True,
                    display_name=display_name,
                    sort_name=_s(group[0][0], "last_name") or _last_token(display_name),
                    adults=[
                        PartyAdult(
                            adult_number=index,
                            display_name=_person_display_name(person),
                            legal_name=_person_legal_name(person),
                            last_name=_s(person, "last_name").strip(),
                            age=_shown_age(person, ages_as_of),
                            adult_reg=True,
                            person_cm_id=cm_id,
                        )
                        for index, (person, cm_id) in enumerate(group, start=1)
                    ],
                    children=[],
                    party_size=len(group),
                    **self._placement_fields(placement, bathroom_index),
                    placement_person_cm_id=carried_from_person,
                    is_returning=(
                        household_cm_id in prior_cm_ids or any(cm_id in prior_person_cm_ids for _, cm_id in group)
                    ),
                    last_year_cabin=last_year_cabins.get(household_cm_id, ""),
                    share=ShareRequestSummary(eligibility="not_asked"),
                    flags=_or_flags(*(flags_by_person.get(cm_id, AccessibilityFlagSummary()) for _, cm_id in group)),
                )
            )

        family_household_cm_ids = {party.household_cm_id for party in party_by_household_pb_id.values()}
        for person, person_cm_id in singles:
            household_cm_id = _i(person, "household_id")
            placement = placement_by_person.get(person_cm_id)
            carried_from_household = 0
            # Placed as a household card before a member cancelled. That card
            # was keyed by the household RELATION's cm_id (the grouping above),
            # never the legacy `household_id` column: the two can differ, and
            # the column may name a family placed here, whose row a drag of
            # this card would then move. A family's row is never carried.
            relation = households.get(_s(person, "household"))
            relation_cm_id = _i(relation, "cm_id") if relation is not None else 0
            if (
                placement is None
                and relation_cm_id > 0
                and relation_cm_id not in family_household_cm_ids
                and relation_cm_id in placement_by_household
            ):
                carried_from_household = relation_cm_id
                placement = placement_by_household[relation_cm_id]
            if placement is None:
                placement = _NO_PLACEMENT
            own.append(
                RosterParty(
                    grain="person",
                    person_cm_id=person_cm_id,
                    adult_reg=True,
                    display_name=_person_display_name(person),
                    sort_name=_s(person, "last_name") or _last_token(_person_display_name(person)),
                    adults=[
                        PartyAdult(
                            adult_number=1,
                            display_name=_person_display_name(person),
                            legal_name=_person_legal_name(person),
                            age=_shown_age(person, ages_as_of),
                            adult_reg=True,
                            person_cm_id=person_cm_id,
                        )
                    ],
                    party_size=1,
                    **self._placement_fields(placement, bathroom_index),
                    placement_household_cm_id=carried_from_household,
                    is_returning=household_cm_id in prior_cm_ids or person_cm_id in prior_person_cm_ids,
                    last_year_cabin=last_year_cabins.get(household_cm_id, ""),
                    share=ShareRequestSummary(eligibility="not_asked"),
                    flags=flags_by_person.get(person_cm_id, AccessibilityFlagSummary()),
                    guest=_guest_identity(person),
                )
            )
        return own

    @staticmethod
    def _placement_fields(placement: _Placement, bathroom_index: _BathroomIndex) -> dict[str, Any]:
        return {
            "unit_code": placement.unit_code,
            "unit_name": placement.unit_name,
            "is_merged_slot": placement.is_merged_slot,
            "unit_codes": list(placement.unit_codes),
            "effective_bathroom": cast(
                EffectiveBathroom, _resolve_party_bathroom(list(placement.unit_codes), bathroom_index)
            ),
        }

    def _build_share(
        self,
        registration: Any,
        request_values: Sequence[RequestValueRow] = (),
    ) -> ShareRequestSummary:
        """Read the ingest-derived request layer. Do NOT re-parse it here.

        Every field below has a raw counterpart still on the row
        (share_cabin_preference, shared_cabin_modes_raw) kept for provenance,
        and re-deriving from those is the trap this method exists to avoid:

        * The gate normaliser requires the sentence to mention sharing before a
          leading "no" reads as a decline, because the modes field's own
          "No requests" option -- a common answer -- otherwise parses
          as a hard no and silently strips the household's pairing eligibility.
        * NEAR and WITH are tested independently, not as ordered arms, so an
          option naming more than one sets both.
        * request_text is already deduplicated across siblings (the source
          fields are person-partition) and joined across three source fields.

        One writer, one reader. If a value looks wrong, fix it in the ingest
        layer so every surface sees the correction.

        `request_values` is the ONE exception and it derives nothing
        (kindred#2330). It is the same free text read raw, so the panel can
        say which source field and which child produced each sentence -- both
        facts the `'; '` join destroys, and neither recoverable from the
        column afterwards. A household with no values still gets a summary:
        nearly a third of rostered 2026 households have no free-text signal at all.
        """
        blocks = _request_blocks(request_values)
        if registration is None:
            # Blocks still travel. A household can have request text in the
            # bunking-CSV lane and no `family_camp_registrations` row at all
            # -- that lane is fed by a different sync and keyed through the
            # requester person, not through this table.
            return ShareRequestSummary(request_blocks=blocks)

        gate = _s(registration, "share_cabin_gate")
        # An unrecognised or empty value is "unknown", never a default of open.
        preference: SharePreference = cast(SharePreference, gate if gate in _GATE_VALUES else "unknown")

        # Stable order, and similar_ages always follows the "with" it refines
        # rather than replacing it -- anything filtering on "with" must still
        # match these households.
        wants_with_named = _b(registration, "wants_with_named")
        wants_similar = _b(registration, "wants_similar_ages")
        proximity: list[ProximityKind] = []
        if _b(registration, "wants_near"):
            proximity.append("near")
        # 'with' is the co-housing superset -- was a stored OR, now derived (2026-08-22).
        if wants_with_named or wants_similar:
            proximity.append("with")
        if wants_similar:
            proximity.append("similar_ages")

        request_text = _s(registration, "request_text")

        # Read, never re-derived. The two share questions are resolved once, in
        # the Go ingest, for the same reason `preference` is: doing it here
        # would fork a rule that has already been wrong twice. An unpopulated
        # column falls to "unknown"/"none", which places as no-share -- the
        # safe direction, and the honest one on a database whose
        # family_camp_derived has not re-run.
        raw_eligibility = _s(registration, "share_eligibility")
        eligibility = cast(
            ShareEligibility,
            raw_eligibility if raw_eligibility in _ELIGIBILITY_VALUES else "unknown",
        )
        raw_source = _s(registration, "share_eligibility_source")
        eligibility_source = cast(
            ShareEligibilitySource,
            raw_source if raw_source in _ELIGIBILITY_SOURCE_VALUES else "none",
        )

        return ShareRequestSummary(
            preference=preference,
            preference_raw=_s(registration, "share_cabin_preference"),
            proximity=proximity,
            wants_with_named=wants_with_named,
            request_text=request_text,
            request_blocks=blocks,
            anything_else=anything_else_text(_s(registration, "notes")),
            additional_adults=anything_else_text(_s(registration, "additional_adults")),
            special_occasions=special_occasion_text(_s(registration, "special_occasions")),
            eligibility=eligibility,
            eligibility_source=eligibility_source,
        )

    def _build_flags(
        self,
        registration: Any,
        *,
        has_child_under_two: bool = False,
        has_bed_exempt_child: bool = False,
    ) -> AccessibilityFlagSummary:
        """Read the derived flags. Do NOT re-derive them here.

        TWO deliberate exceptions to that contract, both COMPUTED by the
        caller from the children's birthdates and passed in keyword-only:
        `has_child_under_two`, because its would-be column (`has_infant`) is
        answered only on adult sessions and is 0 across every production
        family-weekend row -- the full argument lives on the schema field --
        and `has_bed_exempt_child`, which must come from the same
        `_consumes_a_bed` call that discounts `party_size` so the capacity
        tooltip and the bed count can never disagree. Both are keyword-only
        so a caller cannot pass them by accident, and both default False so a
        registration with no children context honestly reports "nothing
        known".

        No medical record reaches this method, and that is deliberate
        (kindred#1889). It used to take one to set `has_medical_narrative`
        from the mere presence of text in any narrative column -- a flag that was
        true for every household in every year measured,
        because these questions store their negative answer as the word "No".

        The flag is gone rather than filtered. Normalising the boilerplate
        negatives still leaves it true for over half of them, and a flag that
        swings widely from year to year on answer phrasing is not a signal.
        Deriving it from the housing-relevant columns instead was considered
        and rejected: the five housing booleans above already answer that
        question from the ingest's option-level classification, and inferring
        a need from `cpap_info` presence is the exact class of bug kindred#1875
        fixed -- worse here, because it would hide a severe-allergy disclosure
        behind a housing question.

        Deleting it took the whole-year `family_camp_medical` read out of both
        `build_roster` and `build_summary`. The narrative now has exactly one
        reader, `get_household_medical`, which fetches ONE household behind
        `Permission.BUNKING_MANAGE`.

        This method used to compute all three from raw sources, which was
        correct only while the columns did not exist. Phase C of the ingest
        plan writes them, and its rules are not reproducible from what this
        service can see:

        * `needs_power` came from `bool(cpap_info)`. The CPAP fields are
          multi-option selects, and many answers say the need is *"not CPAP
          related"* -- narrative presence reads those as power (kindred#1875).
        * `needs_private_bathroom` came from `FAM CAMP-bathroom` alone, so it
          missed `Adult-Bathroom` and those same bathroom answers.
        * `accommodation_is_mandatory` came from `not opt_out_vip` (a since-
          retired Yes-pole column), which was OR'd across household members
          and inverted on conflict (kindred#1874).

        One writer, one reader. If a flag looks wrong, fix it in the ingest
        layer so every surface sees the correction.

        HOUSEHOLD GRAIN ONLY. An adult-weekend guest's flags do not come
        through here (kindred#2766): they are person-grain answers with no
        derived table behind them, so `adult_need_answers` parses them with
        ports of the ingest's own rules. See that module for why the
        household row is the wrong source for a guest.
        """
        if registration is None:
            # A household with no registration row still builds a party, and
            # its children's birthdates are still real -- the computed flag
            # survives where the column-read flags honestly default.
            return AccessibilityFlagSummary(
                has_child_under_two=has_child_under_two,
                has_bed_exempt_child=has_bed_exempt_child,
            )
        return AccessibilityFlagSummary(
            has_child_under_two=has_child_under_two,
            has_bed_exempt_child=has_bed_exempt_child,
            needs_private_bathroom=_b(registration, "needs_private_bathroom"),
            needs_power=_b(registration, "needs_power"),
            needs_accommodation=_b(registration, "needs_accommodation"),
            accommodation_is_mandatory=_b(registration, "accommodation_is_mandatory"),
            has_infant=_b(registration, "has_infant"),
            # kindred#2224. Read from the column for the same reason the five
            # above are: the derivation runs over RAW per-person narrative
            # values in the sync layer, and this service cannot see them.
            needs_fridge=_b(registration, "needs_fridge"),
            # kindred#2438, and read from the column for the same reason: the
            # derivation runs over RAW per-person narrative values in the sync
            # layer -- the accommodation narrative alone since the 2026-08-23
            # ruling -- and this service cannot see them.
            needs_step_free=_b(registration, "needs_step_free"),
        )

    # --------------------------------------------------------------- counts

    def _build_counts(
        self,
        units: list[LodgingUnitSummary],
        parties: list[RosterParty],
        unresolved_aliases: int,
        unit_index: _BathroomIndex,
        free_spots_by_unit: dict[str, int | None],
    ) -> RosterCounts:
        # `free_spots_by_unit` is `_resolve_family_availability`'s return, keyed
        # by unit_id: how many spots each card has left once the write-ins
        # covering it are paid for. `spots_family_available` below sums THAT --
        # free spots, not whole cabins (kindred#2503 Task 5) -- rather than
        # re-deriving it, for the reason that resolver's docstring gives: two
        # derivations of "how many spots are free" are two answers to the
        # question the seam exists to make single. Re-deriving here would also
        # need its own capacity index over ALL units, since a descendant
        # cover's capacity belongs to a room that is not in `bookable` (a room
        # under a combined container does not draw).
        # The population the BOARD DRAWS, at each tree's resolved level -- not
        # "every non-container row". A combined container IS one space a
        # family can hold, and its rooms are not separately lettable, so
        # counting them instead reports more spaces than the board draws
        # cards. That is the exact drift `_is_planning_inventory` exists to
        # prevent, one field over.
        #
        # A NON-combined container is still excluded, for the original reason:
        # it carries a whole-building aggregate its rooms already report, and
        # counting both double-counts spots. What changed is
        # that "container" stopped being the same question as "not drawn".
        #
        # Owner ruling, kindred#2041: a container's `sleeps` is a DELTA over
        # its rooms -- the spots in space belonging to no single room, e.g. a
        # futon on a landing -- never a whole-house total. A drawn combined
        # container's true capacity is its own `sleeps` PLUS every LEAF
        # beneath it, walked past any intermediate container via
        # `unit_index.leaf_codes_under` -- the SAME index `_build_parties`
        # already built for bathroom resolution, passed in rather than
        # rebuilt here (see `_BathroomIndex`'s own "built ONCE" docstring).
        # An unset container reads as a delta of 0 -- real common space
        # nobody measured, correctly zero and never "unknown" -- so only a
        # genuinely unmeasured LEAF can still leave a total unknown.
        #
        # And it DOES leave it unknown, including a leaf beneath a drawn
        # container. That sentence used to be aspirational: the container
        # branch dropped unmeasured leaves from its sum, so it could never
        # return None, which structurally excluded every container from
        # `units_capacity_unknown` and let a half-measured house report a
        # confident undercount. Latent when fixed -- no active production
        # container had an unmeasured active leaf, so no reported number moved
        # -- and live the moment staff add a room with no spot count under a
        # combined house.
        drawn = [u for u in drawn_units(units) if u.is_active]
        bookable = [u for u in drawn if _is_planning_inventory(u)]
        staff_housing = [u for u in drawn if not _is_planning_inventory(u)]
        available = [u for u in bookable if u.is_family_available]
        assigned = sum(1 for p in parties if p.unit_code or p.unit_name)

        effective_sleeps = {u.unit_id: _effective_sleeps(u, unit_index) for u in bookable}

        return RosterCounts(
            parties_total=len(parties),
            parties_assigned=assigned,
            parties_unassigned=len(parties) - assigned,
            units_total=len(bookable),
            units_family_available=len(available),
            units_staff_housing=len(staff_housing),
            # FREE spots, not whole cabins. `free[...]` is None on the uncovered
            # majority (no occupancy at all), where the whole capacity is the
            # right answer -- see `free_family_spots`'s three returns.
            #
            # The `0` arm of that contract cannot currently arrive HERE: `available`
            # is already filtered to `u.is_family_available`, and
            # `_resolve_family_availability` closes a unit (excludes it from
            # `available`) whenever its own `free` came back `0` -- both read the
            # same `free` from the same loop. So `f is not None` is live only for
            # positive remainders on this call site today; the `0` branch is
            # unreachable dead code for now, kept for CONTRACT FIDELITY with
            # `free_family_spots` rather than as live defence. It stops being
            # unreachable the moment anything sums over a wider set than
            # `available` -- e.g. a future total across ALL bookable units rather
            # than only the open ones -- so removing the guard would be removing a
            # correctness fix that just has no test today.
            spots_family_available=sum(
                f if (f := free_spots_by_unit.get(u.unit_id)) is not None else s
                for u in available
                if (s := effective_sleeps[u.unit_id]) is not None
            ),
            units_capacity_unknown=sum(1 for u in bookable if effective_sleeps[u.unit_id] is None),
            # Over `bookable`, NOT a separate PocketBase count. The old query
            # filtered is_confirmed/is_container/is_active with no inventory
            # predicate, so once units_total dropped staff housing the two
            # described different populations -- and the stats bar divides one
            # by the other ("N of M cabins have unconfirmed amenities"). Every
            # unit is already here with its is_confirmed, so the second answer
            # bought nothing but a chance to disagree, and one fetch.
            units_unconfirmed=sum(1 for u in bookable if not u.is_confirmed),
            units_missing_allocation=sum(1 for u in bookable if not u.inventory_class),
            unresolved_aliases=unresolved_aliases,
        )
