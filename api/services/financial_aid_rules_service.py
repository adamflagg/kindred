"""Financial-aid rules: the versioned per-season documents in `aid_rules` (campership design section 7).

Reads and writes go through FastAPI's superuser client: all five PocketBase rules
on `aid_rules` are null, so nothing else can reach the table. The routes in
api/routers/financial_aid.py gate every call on `financial_aid.rules`, except
D76's approved read (`approved_view`), which needs `financial_aid.view`, and
`discard_first_draft`, which is admin only; this module does no permission check
of its own.

A version is (year, version). Each section has its own lifecycle (bunking.financial_aid.rules.lifecycle): saving a
change to an approved section sends it back to draft, and a change to a locked section is refused -- that change
needs a new version. Because sections refer to each other, `save` judges
the whole document after the edit: an approved section the edit leaves with
validation errors also goes back to draft (each such change is recorded), and
an edit that would give a locked section new errors is refused. A draft with
validation errors still saves, and the report comes back with it, so staff see
what is wrong; approval and locking are what errors block. (On the version
pricing the season, SP9 refuses such a save rather than send approved sections
back to draft: see below.)

A write to `save`, `approve_section` or `lock_section` targets a specific
version; if that version is no longer the latest for its year, the write is
refused with `NotLatestVersionError` -- an older version is read-only once a
newer one exists. `new_version` is the one write that is allowed to branch from
an older version on purpose (a "what changed since" comparison, or picking up a
draft that was not the last one made); its result always becomes the new latest.

Every write commits through the store's `commit` (sub-project 4a's
commit_aid_writes): the aid_rules write and its aid_change_log row in ONE
PocketBase batch, one operation per call, so a rules change is never saved
without its log row or logged without being saved (spec 4.11, 14.4). The log's
entity is aid_rules and its entity_id "year:version", or "year:version:section"
for an approval or a lock; an approval's note, which names the approving body
(D39), is its reason. A save that sends approved sections back to draft logs
that in the same row, as the section_status change.

SP9 adds the rules draft: `save_sections` (the section editors' and a promotion's save, which never overwrites an
approved or locked section in use: see `_protected`), a
first lock that reaches an open rules draft (`lock_writes`), the Rules tab's `draft_view`, D76's `approved_view`, and
`promotion_preview` / `promote` ("Make B2 the rules draft"). The whole-document `save` refuses to touch an approved
section of the version pricing the season, or of programs and cost on the version intake reads
(`PricingVersionInUseError`).

Every refusal raised here subclasses FinancialAidError, so a router can map
them with one `except` without catching pydantic's ValidationError.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
from collections.abc import Awaitable, Callable, Collection, Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import UTC, datetime
from decimal import Decimal, InvalidOperation
from typing import Any, Final, Literal, Protocol

from pydantic import BaseModel, ConfigDict, ValidationError

from api.constants.collections import (
    AID_DECISIONS,
    AID_GRANT_PLACEMENTS,
    AID_RULES,
    AID_SCENARIO_OPTIONS,
    AID_SCENARIO_SNAPSHOTS,
    AID_SCENARIO_TRAIL,
    CAMP_SESSIONS,
)
from api.services import aid_season_state

# Re-exported: the strict reader and its error moved to aid_season_state, and the router and tests import them here.
from api.services.aid_season_state import SeasonYearUnknownError as SeasonYearUnknownError
from api.services.aid_season_state import configured_season_year as configured_season_year
from api.services.financial_aid_change_log_reads import fetch_change_log
from api.services.financial_aid_intake_types import INTAKE_RULES_SECTIONS
from api.services.financial_aid_rules_effect import EFFECT_ACTION, RULES_EFFECT_ENTITY, ApprovalEffects
from api.services.pb_precise_datetime import aid_collection
from api.services.pb_read import pb_read
from bunking.financial_aid.change_diff import FieldChange, field_changes
from bunking.financial_aid.change_log import AidGuard, AidOperationResult, AidWrite, commit_aid_writes, record_change
from bunking.financial_aid.change_replay import LogRow, replay
from bunking.financial_aid.errors import FinancialAidError
from bunking.financial_aid.rules import (
    AidRules,
    SectionName,
    SessionRef,
    ValidationContext,
    ValidationIssue,
    ValidationReport,
    validate_rules,
)
from bunking.financial_aid.rules.derived import with_current_year_weight
from bunking.financial_aid.rules.fixed import changed_fixed
from bunking.financial_aid.rules.groups import Group, season_groups
from bunking.financial_aid.rules.lifecycle import (
    DocumentHasErrorsError,
    SectionNotApprovedError,
    SectionStatus,
    SectionStatusMissingError,
    StatusMap,
    apply_edit,
    approve,
    carry_forward,
    changed_sections,
    initial_status,
    lock,
    stamp_edits,
    status_from_json,
    status_to_json,
)
from bunking.financial_aid.rules.schema import (
    SECTION_NAMES,
    TOP_UP_ROUND,
    AwardTable,
    MilestonesSection,
    Round2Table,
)
from bunking.financial_aid.rules.season_facts import SeasonFacts, season_fact_fields, with_season_facts
from bunking.financial_aid.scenarios.describe import CARD_TITLES
from bunking.logging_config import get_logger
from bunking.pocketbase_batch import BatchRequestFailedError, refused_as_not_unique

logger = get_logger(__name__)

# Which rules sections a round reads, so its first lock locks them (spec §7.5, Decision 11). Two pricing sections are
# absent on purpose. `quality_checks`: a hold gates posting but never changes a posted amount, and locking it would
# freeze the thresholds for the season after the first tick; a change to it still needs approval. `budget`: a
# mid-season re-split is a finance edit plus re-approval (D119), not something a tick freezes. It lives here, not
# beside the decisions service that locks by it, because the budget total's lock reads it too (the decisions service
# imports this module, so the other direction would be a cycle).
ROUND_SECTIONS: Final[Mapping[int, tuple[SectionName, ...]]] = {
    1: ("income", "tiers", "equity", "award_tables", "programs", "cost", "grants", "awards"),
    2: ("round2",),
    3: ("round3",),
}

# Rows per request for every paged read; PocketBase clamps anything above 1000.
PAGE_SIZE = 1000

# How long an approval's request waits on measuring and recording its effect. The approval has already committed, so a
# slow pricing read must not hold the answer (and time the client out) for the sake of a note about it.
EFFECT_TIMEOUT_SECONDS = 15.0

# Every paged read ends its sort on the record id: LIMIT/OFFSET paging without a
# total order can skip or repeat a row.
STABLE_SORT = "id"

# The sections a decision is priced by (sub-project 10a): pricing uses the newest version in which every one
# is approved or locked. Moved here from the decisions service by SP9, which needs it to know which version
# prices the season (a save of an approved or locked section there always branches; D76's approved read serves
# the pricing sections from that version).
PRICING_SECTIONS: Final[tuple[SectionName, ...]] = (
    "income",
    "tiers",
    "equity",
    "award_tables",
    "programs",
    "cost",
    "grants",
    "awards",
    "round2",
    "round3",
    "budget",
    "quality_checks",  # pricing reads the hold-check thresholds, so a draft's settings must not hold live requests
)


# Sections the Rules tab no longer edits or approves (#3236: the deadline is a season fact set on Manage ›
# Registration). A draft one is not awaiting anyone, so Today's "awaiting approval" line leaves it out.
SECTIONS_NOT_APPROVED_ON_RULES_TAB: Final = frozenset({"milestones"})


class RulesNotFoundError(FinancialAidError, LookupError):
    """No aid_rules row for the year (and version) asked for."""


class VersionExistsError(FinancialAidError, ValueError):
    """The year already has rules; "start from last year" only starts an empty season."""


class YearMismatchError(FinancialAidError, ValueError):
    """The document's year is not the year it is being saved under."""


class NotLatestVersionError(FinancialAidError, ValueError):
    """A write targeted a version that is no longer the latest for its year.

    An older version is read-only once a newer one exists -- branch from the
    latest version instead (`new_version`).
    """


class SectionChangedError(FinancialAidError, ValueError):
    """A section save or approval named a fingerprint that is no longer the section's: someone changed it since the
    editor opened it. Names every stale section; nothing is written."""

    def __init__(self, sections: Sequence[str], message: str | None = None) -> None:
        self.sections = list(sections)
        super().__init__(
            message
            or (
                f"Someone else saved {', '.join(self.sections)} since you opened "
                f"{'it' if len(self.sections) == 1 else 'them'}; reload to see their change"
            )
        )


class FingerprintsMismatchError(FinancialAidError, ValueError):
    """An approval's or a several-sections save's fingerprints do not name exactly the sections it names."""


class NoSectionsNamedError(FinancialAidError, ValueError):
    """An approval, or a several-sections save, must name at least one section."""


class PricingVersionInUseError(FinancialAidError, ValueError):
    """A whole-document save would change an approved or locked section of a version that is read for it (the whole
    version when it prices the season, programs and cost when only intake reads it); the section editor branches a
    new version instead."""


class NoDraftToDiscardError(FinancialAidError, ValueError):
    """Discard the rules draft with nothing to discard: no version newer than the one in effect, or nothing in effect
    to go back to (a new season's first draft; Start from last year is its way back, and an admin can discard it with
    `discard_first_draft`)."""


# What reads a season's rules, by the words a refusal uses (owner ruling R27-9): a round posts as decisions (and locks
# the sections it read), placements spend what was decided, and every scenario names the version it started from. A
# row of any of them means the season is in use.
#
# aid_requests is deliberately not here. Intake reads rules only through `load_intake_rules`
# (financial_aid_intake_repository), which returns the newest version whose programs and cost are approved or locked,
# never a draft (owner ruling 2026-09-25), and `load_equity_rules`, approved or locked equity only, for a report
# warning that writes no request; casework's Add a Request and form intake read through `load_intake_rules` too. And
# `discard_first_draft` refuses unless every section of every live version is a draft, so while that guard holds no
# request can have read the season's rules (R27-9: "no request ... has read it"). Counting requests refused a first
# draft for a request whose session never resolved: intake checks no rules without a session, so it was never flagged
# awaiting_approved_rules, yet it read nothing (prod, 2027, 2026-10-25).
SEASON_READERS: Final[dict[str, str]] = {
    AID_DECISIONS: "decisions or posted rounds",
    AID_GRANT_PLACEMENTS: "grant placements",
    AID_SCENARIO_SNAPSHOTS: "scenario snapshots",
    AID_SCENARIO_OPTIONS: "kept scenario options",
    AID_SCENARIO_TRAIL: "scenario drafts",
}


class FirstDraftInUseError(FinancialAidError, ValueError):
    """Discard a season's first draft (owner ruling R27-9) when it is not one: a section of some version is approved
    or locked, or something in the season has read its rules (SEASON_READERS)."""


class DraftApprovedError(FinancialAidError, ValueError):
    """Discard the rules draft when a section in it was approved, or locked by a posted round, since it branched:
    discarding would throw that approval away, or a version a round read. Names the sections, by the Rules tab's
    titles."""

    def __init__(self, sections: list[SectionName]) -> None:
        self.sections = sections
        titles = ", ".join(CARD_TITLES[name] for name in sections)
        super().__init__(
            f"The rules draft holds an approval or a posted round's lock made since it was started ({titles}), "
            "so it can't be discarded"
        )


class ReplacementNotAcknowledgedError(FinancialAidError, ValueError):
    """A promotion would replace changes the person did not confirm replacing (D39's warning)."""

    def __init__(self, sections: list[SectionName]) -> None:
        super().__init__(
            "This option replaces other changes in the rules draft's "
            + ", ".join(sections)
            + ": confirm each of those sections to replace them"
        )
        self.sections = sections


ReplacementKind = Literal["unapproved_edit", "changed_since"]


@dataclass(frozen=True)
class ReplacementWarning:
    """unapproved_edit: someone's change not yet approved (who, when, from which option); changed_since: an
    approved change made after the option's starting point, which the option would undo (who approved it)."""

    kind: ReplacementKind
    by: str | None
    at: datetime | None
    via: str | None
    # Stands for exactly what the preview showed: the rules draft's copy of the section (content and edit stamps) and
    # the option's. `promote` accepts an acknowledgement only with this token, so a re-edit since the preview, or a
    # different option, invalidates it.
    token: str = ""


@dataclass(frozen=True)
class PromotionSection:
    section: SectionName
    changes: tuple[FieldChange, ...]  # the rules draft now -> the option
    warning: ReplacementWarning | None


@dataclass(frozen=True)
class PromotionPreview:
    origin_version: int
    base_version: int  # the rules draft (the latest version) this preview was made against
    sections: tuple[PromotionSection, ...]
    unchanged: tuple[SectionName, ...]


class SectionInvalidError(FinancialAidError, ValueError):
    """A section editor's content is not a valid section; the message names each bad field."""


BUDGET_TOTAL_LOCKED: Final = "The total is locked: the first approved budget total stands all season, and posted amounts stand. The program split can still change."
BUDGET_TOTAL_MISSING: Final = "Type the season's budget total before approving: it locks once approved."


class FixedSettingError(SectionInvalidError):
    """A section save that changes a hidden or read-only setting (spec §6.4, §9.9): refused (422)."""


class BudgetTotalLockedError(SectionInvalidError):
    """A save that changes the season budget's total once the budget has been approved (or Round 1 has posted), owner
    10-08: the first approved budget stands all season: refused (422). The program shares stay editable."""


class BudgetTotalMissingError(SectionInvalidError):
    """Approving the budget section with no total (empty or zero): refused (422), owner 10-08, because the approval
    locks the total."""


MILESTONES_NOT_EDITABLE: Final = (
    "The aid application deadline is no longer set in the rules: set it on Manage › Registration"
)


class MilestonesNotEditableError(SectionInvalidError):
    """A save that changes the milestones section (#3236): the aid application deadline is a season fact now, set on
    Manage › Registration, so no rules save may move it: refused (422). A section sent back UNCHANGED is ignored, so an
    editor that sends every section is never refused for it; stored versions that carry a deadline still load."""


class SeasonDoneError(FinancialAidError, ValueError):
    """A rules write to a done season with no reason, or any sandbox promote to one, reason or not (`sandbox=True`;
    spec §11.2). A season is done when older than the prior season (N-1): the prior season stays workable for programs
    still running after the Oct 15 rollover (owner ruling 2026-10-14). The rollover rule lives in
    pocketbase/sync/year.go."""

    def __init__(self, year: int, configured: int, *, sandbox: bool = False) -> None:
        self.year, self.configured = year, configured
        tail = (
            "a sandbox never writes a done season; correct it on Rules."
            if sandbox
            else "Unlock it with a reason to correct it."
        )
        super().__init__(f"{year} is done (the dashboard's season is {configured}): {tail}")


@dataclass(frozen=True)
class SectionSaveResult:
    """A section save: the version it landed on, that version's validation report, and the version it branched
    from (None when it saved in place)."""

    version: RulesVersion
    report: ValidationReport
    branched_from: int | None


@dataclass(frozen=True)
class DraftSection:
    """One section of the rules draft: its status and its field-level changes against the version pricing the
    season (none when the draft IS that version, or no version prices it yet): "Draft · n changes"."""

    section: SectionName
    status: SectionStatus
    changes: tuple[FieldChange, ...]
    fingerprint: str  # of the section's stored content: a save or approval names the one the editor opened


@dataclass(frozen=True)
class RulesDraft:
    version: RulesVersion
    approved_version: int | None
    report: ValidationReport
    sections: tuple[DraftSection, ...]
    # Owner 10-06 (b): true once Round 1 has posted (a Round 1 section is locked on any version of the season). A
    # tick never locks the budget section itself (D119), so the total follows Round 1. Edit Plan... then shows Total
    # read-only; the shares stay editable.
    budget_total_locked: bool = False
    # Spec §4.1: the season's groups (budget pools by label), from the draft document.
    groups: tuple[Group, ...] = ()
    # Spec §11.1: the season is earlier than the configured one; the configured season (None: no reader).
    season_done: bool = False
    configured_year: int | None = None
    # The number the next new version takes (`_next_version`): one past every version, discarded ones too, so the
    # Rules tab's "an edit starts v‹n›" never names a discarded draft's number. None only where a caller built one by
    # hand.
    next_version: int | None = None


@dataclass(frozen=True)
class ApprovedSection:
    """One section as D76 shows it, from `version`: its content only when approved or locked there. A section
    approved nowhere has no content, no version and a bare draft status (no edit stamps): the registrar never
    sees a draft."""

    section: SectionName
    status: SectionStatus
    content: dict[str, Any] | None
    version: int | None


@dataclass(frozen=True)
class ApprovedRules:
    year: int
    version: int | None  # the version pricing the season (or the one asked for); None when none prices yet
    sections: tuple[ApprovedSection, ...]
    # Spec §4.1: the groups of the version pricing the season (or the one asked for); () when none.
    groups: tuple[Group, ...] = ()
    season_done: bool = False  # spec §11.1, as on RulesDraft
    configured_year: int | None = None


_HELD: Final = ("approved", "locked")
_BUDGET_ONLY: Final[tuple[SectionName, ...]] = ("budget",)
_DONE_PREFIX: Final = "Correcting a done season: "


def _done_log(done: str | None) -> str | None:
    """The log reason a done-season write carries (spec §11.2); None for an open season."""
    return None if done is None else _DONE_PREFIX + done


def _approved_section(version: RulesVersion | None, name: SectionName) -> ApprovedSection:
    if version is None or version.section_status[name].state not in _HELD:
        return ApprovedSection(name, SectionStatus(), None, None)
    content = version.document.model_dump(mode="json")[name]
    return ApprovedSection(name, version.section_status[name], content, version.version)


class SeasonFactsSource(Protocol):
    """The season's own facts (#3236), read from the season record: `SeasonFactsRepository` in production."""

    async def fetch(self, year: int) -> SeasonFacts: ...


def _fact_content(facts: SeasonFacts) -> dict[SectionName, dict[str, Any]]:
    """The fields `season_fact_fields` sets, as a section's D76 content holds them (its JSON dump): the same values
    `with_season_facts` writes for pricing, from the one list, so the read-only page and pricing cannot drift."""
    content: dict[SectionName, dict[str, Any]] = {}
    for name, fields in season_fact_fields(facts).items():
        model = AidRules.model_fields[name].annotation
        if not (isinstance(model, type) and issubclass(model, BaseModel)):
            raise TypeError(f"The rules section {name} is not a model")  # every section is one: a typing guard
        content[name] = model.model_construct(**fields).model_dump(mode="json", include=set(fields))
    return content


def _with_season_facts(sections: tuple[ApprovedSection, ...], facts: SeasonFacts) -> tuple[ApprovedSection, ...]:
    """D76's sections with the season's facts (#3236, #3048) written over their content.

    The deadline shows whatever the rules versions hold: milestones holds nothing else, and the deadline has no
    approval step. Cost also holds settings that do (override reasons), so a cost section approved
    nowhere keeps no content -- the Rules page reads that as "waiting" -- and an approved one shows the record's
    prices over the document's."""
    content = _fact_content(facts)
    return tuple(
        replace(section, content={**(section.content or {}), **content[section.section]})
        if section.section in content and (section.content is not None or section.section == "milestones")
        else section
        for section in sections
    )


def _replacement(
    current: RulesVersion, origin: RulesVersion, wanted: AidRules, section: SectionName
) -> ReplacementWarning | None:
    if getattr(current.document, section) == getattr(origin.document, section):
        return None
    status = current.section_status[section]
    shown = {
        "section": section,
        "now": current.document.model_dump(mode="json")[section],
        "status": status.model_dump(mode="json"),
        "option": wanted.model_dump(mode="json")[section],
    }
    token = hashlib.sha256(json.dumps(shown, sort_keys=True).encode()).hexdigest()[:16]
    if status.state == "draft":
        return ReplacementWarning("unapproved_edit", status.edited_by, status.edited_at, status.edited_via, token)
    return ReplacementWarning("changed_since", status.approved_by, status.approved_at, None, token)


def _with_derived(section: SectionName, content: Mapping[str, Any]) -> dict[str, Any]:
    """The settings the server owns (§9.9): the current-year weight is 1 − the prior-year weight, whatever was sent.
    The derivation is shared with Scenarios (bunking.financial_aid.rules.derived; addendum §S11.5). The cost section's
    old list of sessions that do not run is dropped: Manage › Registration's cancelled mark decides that."""
    if section == "cost":
        return {**content, "not_running_session_cm_ids": []}
    return with_current_year_weight(content) if section == "income" else dict(content)


def _keep_legacy_routing(stored: AidRules, content: Mapping[str, Any]) -> dict[str, Any]:
    """A Programs save that sends no `r1_table` for a program stored as legacy (routed by `r1_table`, not by its
    class) must not re-route it. The editor drops `r1_table` and sends `table_from_equity_class: true` for every
    program, which on a legacy season would silently move its pricing to the class tables. The stored routing
    is put back, `r1_table` included (None too). A legacy program that sends `r1_table` is an explicit legacy edit, and
    a new program is untouched. A program stored by class that arrives in the old shape (`r1_table`, no flag) stays
    by class; only an explicit `table_from_equity_class: false` re-legacies it (review B1)."""
    kept = {key: dict(program) if isinstance(program, Mapping) else program for key, program in content.items()}
    for key, program in kept.items():
        before = stored.programs.get(key)
        if before is None or not isinstance(program, dict):
            continue
        if before.table_from_equity_class:
            # Review B1 / Review Focus 7: an old-shape program (r1_table, no flag) saved over a by-class program stays
            # by class, so loading a legacy-shaped file can't undo A5. Only an explicit `table_from_equity_class: false`
            # re-legacies one.
            if "r1_table" in program and "table_from_equity_class" not in program:
                program.pop("r1_table")
                program["table_from_equity_class"] = True
            continue
        if "r1_table" in program:
            continue
        program["table_from_equity_class"] = False
        program["r1_table"] = before.r1_table
    return kept


def _trim_tables(before: AidRules, candidate: AidRules) -> AidRules:
    """Fewer tiers (§6.2 E.2): the tiers above the new count leave every Round 1 and appeal table, overrides included,
    in the same save, so one operation logs it. More tiers write nothing else: validation holds approval until finance
    fills the new rows through the tables' Edit…."""
    count = len(candidate.tiers.bands)
    if count >= len(before.tiers.bands):
        return candidate

    def cut[T: (AwardTable, Round2Table)](tables: Mapping[str, T]) -> dict[str, T]:
        return {
            name: table.model_copy(
                update={
                    "tiers": {t: v for t, v in table.tiers.items() if t <= count},
                    "overrides": {t: v for t, v in table.overrides.items() if t <= count},
                }
            )
            for name, table in tables.items()
        }

    return candidate.model_copy(
        update={
            "award_tables": cut(candidate.award_tables),
            "round2": candidate.round2.model_copy(update={"tables": cut(candidate.round2.tables)}),
        }
    )


def parse_section(document: AidRules, section: SectionName, content: Mapping[str, Any]) -> AidRules:
    """`document` with `section` replaced by `content` (that section's JSON, as its editor sends it), validated
    as a whole document so a section is judged exactly as a full save would judge it."""
    body = document.model_dump(mode="json")
    body[section] = dict(content)
    try:
        return AidRules.model_validate(body)
    except ValidationError as exc:
        details = "; ".join(f"{'.'.join(str(part) for part in e['loc'])}: {e['msg']}" for e in exc.errors())
        raise SectionInvalidError(f"{section} is not a valid section: {details}") from exc


def _stored_budget_total(row: Any) -> Decimal:
    """The budget total as stored on a version row; 0 for anything unreadable, so the draft read never fails."""
    budget = (_json_object(row, "document") or {}).get("budget")
    try:
        total = Decimal(str(budget.get("total", 0))) if isinstance(budget, dict) else Decimal(0)
    except InvalidOperation:
        return Decimal(0)
    return total if total.is_finite() else Decimal(0)


def _protected(current: RulesVersion, parent: RulesVersion | None, section: SectionName, *, in_use: bool) -> bool:
    """True when editing `section` in place would lose approved rules, so the edit belongs in a new version.

    A draft section never is. An approved or locked one is when `current` prices the season (`in_use`), or when
    `current` holds the newest approved copy: its same-year parent doesn't have the same content held the same
    way. A lock `current` merely carried from its parent (carry_forward copies locks), or an approval where the
    parent has it approved or locked, is a copy; the parent keeps it.
    """
    state = current.section_status[section].state
    if state == "draft":
        return False
    if in_use or parent is None:
        return True
    held = parent.section_status[section].state
    same = getattr(parent.document, section) == getattr(current.document, section)
    carried = held == state or (state == "approved" and held == "locked")
    return not (same and carried)


class RulesHistoryIncompleteError(FinancialAidError, LookupError):
    """A rules version's change history can't be replayed to the instant asked for (the as-of reads)."""


class RulesVersion(BaseModel):
    model_config = ConfigDict(frozen=True)

    record_id: str
    year: int
    version: int
    document: AidRules
    section_status: dict[SectionName, SectionStatus]
    parent_year: int | None
    parent_version: int | None
    # The record's `revision` as read (G6): every write to this version carries it, and PocketBase refuses
    # the write if anything saved the record since. 0 for a version rebuilt from the log (read-only).
    revision: int = 0


class AidRulesStore(Protocol):
    async def list_versions(self, year: int, *, include_discarded: bool = False) -> list[Any]: ...

    async def fetch_version(self, year: int, version: int) -> Any | None: ...

    async def fetch_session_refs(self, year: int) -> list[SessionRef]: ...

    async def fetch_log(self, year: int) -> list[LogRow]: ...

    async def season_readers(self, year: int) -> list[str]: ...

    async def record(
        self,
        *,
        entity: str,
        entity_id: str,
        year: int,
        action: str,
        after: dict[str, Any],
        actor: str,
        operation_id: str,
    ) -> None: ...

    async def commit(
        self,
        writes: Sequence[AidWrite],
        *,
        actor: str,
        reason: str | None = None,
        guards: Sequence[AidGuard] = (),
    ) -> AidOperationResult: ...


class AidRulesRepository:
    """PocketBase access for aid_rules (and the season's sessions, for validation)."""

    def __init__(self, pb: Any, *, read_only: bool = False) -> None:
        self.pb = pb
        # Intake reads approved rules and must never write them.
        self._read_only = read_only

    async def _page(self, collection: str, query_params: dict[str, Any]) -> list[Any]:
        rows: list[Any] = await pb_read(
            aid_collection(self.pb, collection).get_full_list, batch=PAGE_SIZE, query_params=query_params
        )
        return rows

    async def list_versions(self, year: int, *, include_discarded: bool = False) -> list[Any]:
        """The year's versions in order. A discarded draft (`discard_draft`) is left out unless asked for: it is kept
        for what names it by number (a scenario's origin, the log's replay) and for the next version's number."""
        live = "" if include_discarded else " && discarded != true"
        return await self._page(AID_RULES, {"filter": f"year = {int(year)}{live}", "sort": f"version,{STABLE_SORT}"})

    async def fetch_version(self, year: int, version: int) -> Any | None:
        rows = await self._page(
            AID_RULES, {"filter": f"year = {int(year)} && version = {int(version)}", "sort": STABLE_SORT}
        )
        return rows[0] if rows else None

    async def fetch_session_refs(self, year: int) -> list[SessionRef]:
        rows = await self._page(
            CAMP_SESSIONS,
            {
                "filter": f"year = {int(year)}",
                "fields": "id,cm_id,session_type,name,parent_id,retired_at",
                "sort": f"cm_id,{STABLE_SORT}",
            },
        )
        return [
            SessionRef(
                cm_id=int(row.cm_id),
                session_type=getattr(row, "session_type", None) or None,
                name=getattr(row, "name", None) or None,
                parent_id=int(getattr(row, "parent_id", 0) or 0) or None,
                retired_at=getattr(row, "retired_at", None) or None,
            )
            for row in rows
        ]

    async def fetch_log(self, year: int) -> list[LogRow]:
        return await fetch_change_log(self.pb, year, AID_RULES)

    async def season_readers(self, year: int) -> list[str]:
        """The SEASON_READERS collections holding a row for `year`, in that order: one row of each is read."""
        found: list[str] = []
        for collection in SEASON_READERS:
            page = await pb_read(
                aid_collection(self.pb, collection).get_list, 1, 1, {"filter": f"year = {int(year)}", "fields": "id"}
            )
            if page.items:
                found.append(collection)
        return found

    async def record(
        self,
        *,
        entity: str,
        entity_id: str,
        year: int,
        action: str,
        after: dict[str, Any],
        actor: str,
        operation_id: str,
    ) -> None:
        """A log-only aid_change_log row in an operation already committed (record_change: a change with no aid_*
        record write). H3's approval effect is the one caller."""
        if self._read_only:
            raise RuntimeError("this repository only reads aid_rules")
        await asyncio.to_thread(
            record_change,
            self.pb,
            entity=entity,
            entity_id=entity_id,
            year=year,
            action=action,
            before=None,
            after=after,
            actor=actor,
            reason=None,
            operation_id=operation_id,
        )

    async def commit(
        self,
        writes: Sequence[AidWrite],
        *,
        actor: str,
        reason: str | None = None,
        guards: Sequence[AidGuard] = (),
    ) -> AidOperationResult:
        """Each write and its aid_change_log row in ONE PocketBase batch (sub-project 4a, spec 14.4).

        `guards` ride in the same batch (G6): a new version guards the version it supersedes. A write or guard
        whose record changed since it was read fails the whole batch as AidWriteConflictError (commit_aid_writes).

        A unique-index collision on (year, version) arrives from the batch as a 400 that
        `refused_as_not_unique` recognises by PocketBase's error code. Anything else about the body was
        already validated (a real AidRules document, a computed version), so it propagates.
        """
        if self._read_only:
            raise RuntimeError("this repository only reads aid_rules")
        extra: dict[str, Any] = {"guards": tuple(guards)} if guards else {}
        try:
            return await asyncio.to_thread(commit_aid_writes, self.pb, writes, actor=actor, reason=reason, **extra)
        except BatchRequestFailedError as exc:
            if exc.status == 400 and refused_as_not_unique(exc):
                first_create = next((w for w in writes if w.action == "create" and w.data is not None), None)
                if first_create is not None and first_create.data is not None:
                    raise VersionExistsError(
                        f"aid_rules already has year {first_create.year} version {first_create.data.get('version')}"
                    ) from exc
                raise VersionExistsError("aid_rules already has that year and version") from exc
            raise


def _json_object(record: Any, field: str) -> dict[str, Any] | None:
    """One PB JSON field, normalised to the dict it always logically is.

    Mirrors `lodging_write_service._json_list`: the Python SDK's own HTTP client
    hands back a native `dict` through `pb.collection(...).get_full_list`/`create`,
    but a mock repository (this file's own tests, or a caller building a
    `AidRulesStore` some other way) can hand over a `SimpleNamespace` straight
    through, or a differently-configured client can still hand back the
    column's raw serialised string.
    """
    value = getattr(record, field, None)
    if isinstance(value, str):
        value = json.loads(value) if value.strip() else None
    return None if value is None else dict(value)


def _to_version(record: Any) -> RulesVersion:
    # PocketBase returns 0 for an unset number field; 0 means "no parent" here.
    parent_year = int(getattr(record, "parent_year", 0) or 0)
    parent_version = int(getattr(record, "parent_version", 0) or 0)
    return RulesVersion(
        record_id=str(record.id),
        year=int(record.year),
        version=int(record.version),
        document=AidRules.model_validate(_json_object(record, "document") or {}),
        section_status=status_from_json(_json_object(record, "section_status")),
        parent_year=parent_year or None,
        parent_version=parent_version or None,
        revision=int(getattr(record, "revision", 0) or 0),
    )


def _body(
    year: int,
    version: int,
    document: AidRules,
    status: StatusMap,
    *,
    parent_year: int | None,
    parent_version: int | None,
) -> dict[str, Any]:
    return {
        "year": year,
        "version": version,
        "document": document.model_dump(mode="json"),
        "section_status": status_to_json(status),
        "parent_year": parent_year or 0,
        "parent_version": parent_version or 0,
    }


def _entity_id(year: int, version: int, section: SectionName | None = None) -> str:
    return f"{year}:{version}" if section is None else f"{year}:{version}:{section}"


def _version_key(row: LogRow) -> str:
    """A version's log rows: "year:version", and its section approvals and locks, "year:version:section"."""
    return ":".join(row.entity_id.split(":")[:2])


def _stored(version: RulesVersion) -> dict[str, Any]:
    """The record's two JSON fields as they are stored: a log row's `before`."""
    return {"document": _dump(version.document), "section_status": status_to_json(version.section_status)}


def _status_write(
    current: RulesVersion,
    before: StatusMap,
    after: StatusMap,
    section: SectionName,
    *,
    log_action: str,
    reason: str | None,
) -> AidWrite:
    return AidWrite(
        collection=AID_RULES,
        action="update",
        year=current.year,
        record_id=current.record_id,
        before={"section_status": status_to_json(before)},
        data={"section_status": status_to_json(after)},
        log_action=log_action,
        entity_id=_entity_id(current.year, current.version, section),
        reason=reason,
        expected_revision=current.revision,
    )


def _approved_at(
    sections: Collection[SectionName], at: datetime, current: Mapping[str, dict[str, Any]], log: Sequence[LogRow]
) -> RulesVersion | None:
    """approved_as_of's replay over one read: the newest version whose `sections` were approved or locked at
    `at`. Raises RulesHistoryIncompleteError for a version whose history can't be replayed to `at`."""
    made = {_version_key(row) for row in log if row.before is None and row.entity_id == _version_key(row)}
    replayed = replay(log, as_of=at, key=_version_key, current=current)
    for name in sorted({*replayed, *current}, key=lambda k: int(k.split(":")[1]), reverse=True):
        version = replayed.get(name)
        if version is None:
            # No row by `at`: legitimately made later, unless its create row is missing altogether.
            if name in made:
                continue
            raise RulesHistoryIncompleteError(f"aid_rules {name}: its change history has no create to replay from")
        if not version.complete:
            raise RulesHistoryIncompleteError(f"aid_rules {name}: its change history can't be replayed to {at}")
        state = version.state
        if state is None or state.get("discarded"):
            continue  # deleted, or its draft discarded, by `at`
        try:
            status = status_from_json(state.get("section_status"))
            if not all(status[section].state in ("approved", "locked") for section in sections):
                continue
            return RulesVersion(
                record_id="",  # rebuilt from the log; read-only
                year=int(state["year"]),
                version=int(state["version"]),
                document=AidRules.model_validate(state.get("document") or {}),
                section_status=status,
                parent_year=int(state.get("parent_year") or 0) or None,
                parent_version=int(state.get("parent_version") or 0) or None,
            )
        except (SectionStatusMissingError, KeyError, TypeError, ValueError) as exc:
            # ValueError covers pydantic's ValidationError
            raise RulesHistoryIncompleteError(f"aid_rules {name}: its replayed state is malformed") from exc
    return None


class FinancialAidRulesService:
    def __init__(
        self,
        store: AidRulesStore,
        *,
        clock: Callable[[], datetime] | None = None,
        effects: ApprovalEffects | None = None,
        configured_year: Callable[[], Awaitable[int]] | None = None,
        facts: SeasonFactsSource | None = None,
    ) -> None:
        self._store = store
        # The season's facts (#3236, #3048), read by approved_view and by validation (so a price missing from the
        # record is warned). Every other read here is the STORED document: the draft diff, `changed_sections`,
        # approval's section comparisons and locks compare stored documents. Pricing reads hydrate at their own
        # boundary (api/services/season_facts_rules.py). None (intake's read-only service, scripts, tests): stored
        # documents everywhere.
        self._facts = facts
        # Spec §11.1: None (intake's read-only service, internal routes, tests) means no season is ever done.
        self._configured_year = configured_year
        self._effects = effects  # H3: only the approve route passes it; every other caller measures nothing
        self._clock: Callable[[], datetime] = clock or (lambda: datetime.now(UTC))

    async def season_state(self, year: int) -> tuple[bool, int | None]:
        """(done, the configured season): done when `year` is older than the prior season (N-1) of the configured
        season N (spec §11.1): the prior season stays workable for programs still running after the Oct 15 rollover
        (owner ruling 2026-10-14; the rollover rule lives in pocketbase/sync/year.go). The test itself lives in
        aid_season_state.is_season_done, shared with the closed-season gate."""
        if self._configured_year is None:
            return False, None
        configured = await self._configured_year()
        # The shared test (aid_season_state): Rules' done season is the closed season the Requests gate reads.
        return aid_season_state.is_season_done(year, configured), configured

    async def _done_reason(self, year: int, past_season_reason: str | None) -> str | None:
        """None for an open season; the stripped reason for a done one; refused (SeasonDoneError) without one."""
        done, configured = await self.season_state(year)
        if not done or configured is None:
            return None
        reason = (past_season_reason or "").strip()
        if not reason:
            raise SeasonDoneError(year, configured)
        return reason

    async def load(self, year: int, version: int | None = None) -> RulesVersion:
        """One version, or the year's highest version when `version` is None. A discarded draft is never the
        highest (`list_versions` leaves it out), but still loads by its number."""
        if version is None:
            rows = await self._store.list_versions(year)
            if not rows:
                raise RulesNotFoundError(f"No aid rules for {year}")
            return _to_version(rows[-1])
        record = await self._store.fetch_version(year, version)
        if record is None:
            raise RulesNotFoundError(f"No aid rules for {year} version {version}")
        return _to_version(record)

    async def latest_approved(self, year: int, sections: Collection[SectionName]) -> RulesVersion | None:
        """The newest version of `year` in which every section in `sections` is approved or
        locked, or None when no version has them all. A newer version whose section went back to
        draft is skipped for the one before it: readers that must never act on a draft (intake)
        use this, not load()."""
        for row in reversed(await self._store.list_versions(year)):
            version = _to_version(row)
            if all(version.section_status[name].state in ("approved", "locked") for name in sections):
                return version
        return None

    async def first_approved(self, year: int, sections: Collection[SectionName]) -> RulesVersion | None:
        """The OLDEST version of `year` in which every section in `sections` is approved or locked, or None: the
        season's first approved figures, which a later approved version doesn't move (development's Budget row
        reads the first board-passed budget this way, D96, owner 10-08). latest_approved's rule, from the other end."""
        for row in await self._store.list_versions(year):
            version = _to_version(row)
            if all(version.section_status[name].state in ("approved", "locked") for name in sections):
                return version
        return None

    async def discarded_versions(self, year: int) -> frozenset[int]:
        """The version numbers of `year` a Discard draft threw away (`discard_draft`): kept, loadable by number, and
        never the rules draft again."""
        everything = await self._store.list_versions(year, include_discarded=True)
        return frozenset(int(row.version) for row in everything if getattr(row, "discarded", False))

    async def sections_locked_anywhere(self, year: int) -> frozenset[SectionName]:
        """Every section some version of `year` holds locked (Scenarios addendum §S11.3). Any version, not just the
        latest: a branch lifts the locks in the version it writes (`carry_forward`), as `_budget_total_locked`
        reasons. Locks come only from a posted round (`lock_writes`), never a date. The stored statuses alone: a
        document the current schema rejects must not fail a read. A discarded draft is left out: it never holds a
        lock the version in effect lacks, since `discard_draft` refuses one that does."""
        rows = await self._store.list_versions(year)
        return frozenset(
            name
            for row in rows
            for name, status in status_from_json(_json_object(row, "section_status")).items()
            if status.state == "locked"
        )

    async def promoted_via(self, year: int, version: int) -> str | None:
        """The kept option a version's content was promoted from (Scenarios addendum §S11.2): the `edited_via` in the
        section_status of `version`'s newest whole-version log row, or None when that row carries none. Approval
        clears the stamp on the record (it replaces the whole status), but approval rows are per section, so the
        newest whole-version row is still the promotion's. An update row logs only the sections whose stamp changed
        (`changed_fields`) and a create row logs them all, so the newest promotion wins. A later save is newer and
        carries no via, and then the version is no longer the promotion's alone (plan review, minor 4). The log
        comes in recorded order."""
        rows = [row for row in await self._store.fetch_log(year) if row.entity_id == _entity_id(year, version)]
        for row in reversed(rows):
            status = (row.after or {}).get("section_status")
            if not isinstance(status, Mapping):
                continue
            vias = [
                str(entry["edited_via"])
                for name in SECTION_NAMES
                if isinstance(entry := status.get(name), Mapping) and entry.get("edited_via")
            ]
            return vias[0] if vias else None
        return None

    async def draft_view(self, year: int) -> RulesDraft:
        """The Rules tab (spec §7.5, D39): the rules draft (the latest version) section by section, each with its
        status and its changes against the version pricing the season."""
        current = await self.load(year)
        approved = await self.latest_approved(year, PRICING_SECTIONS)
        report = await self.validate_document(current.document)
        base = approved.document.model_dump() if approved is not None and approved.version != current.version else None
        now = current.document.model_dump()
        season_done, configured_year = await self.season_state(year)
        sections = tuple(
            DraftSection(
                section=name,
                status=current.section_status[name],
                changes=tuple(field_changes(base[name], now[name])) if base is not None else (),
                fingerprint=section_fingerprint(current.document, name),
            )
            for name in SECTION_NAMES
        )
        return RulesDraft(
            current,
            approved.version if approved is not None else None,
            report,
            sections,
            budget_total_locked=await self._budget_total_locked(year),
            groups=tuple(season_groups(current.document)),
            season_done=season_done,
            configured_year=configured_year,
            next_version=await self._next_version(year),
        )

    async def _budget_total_locked(self, year: int) -> bool:
        """The budget TOTAL locks on either of two triggers. Owner 10-06 (b): Round 1 has posted (any Round 1 section
        locked). Owner 10-08, the pre-lock: ANY version of the season is approved with a budget total filled in (> 0),
        the first rules approval around October. The program shares never lock. Any version counts, not just the latest: a save on the budget
        branches rather than overwriting the newest approved copy (`_protected`), and a branch lifts the locks in the
        version it writes (`carry_forward`), so the approval is always kept on some version."""
        rows = await self._store.list_versions(year)
        round_one = ROUND_SECTIONS[1]
        for row in rows:
            # The stored statuses alone: a document the current schema rejects must not fail the draft read.
            status = status_from_json(_json_object(row, "section_status"))
            if any(status[name].state == "locked" for name in round_one):
                return True
            # The pre-lock: an approved version saved with a budget total filled in (> 0).
            if status["budget"].state in _HELD and _stored_budget_total(row) > 0:
                return True
        return False

    async def _season_facts_sections(
        self, year: int, sections: tuple[ApprovedSection, ...]
    ) -> tuple[ApprovedSection, ...]:
        if self._facts is None:
            return sections
        return _with_season_facts(sections, await self._facts.fetch(year))

    async def approved_view(self, year: int, version: int | None = None) -> ApprovedRules:
        """D76: the approved rules, read only. Drafts are withheld.

        With `version` (a receipt's link): that version alone. Without it, section by section (review ruling,
        plan Decision 5): each PRICING_SECTIONS section from the version pricing the season when there is one
        (the rules that price the registrar's work), and every other section -- or a pricing section while no
        version prices yet -- from the newest version where it is approved or locked (`latest_approved(year,
        [section])`). So editing quality checks or milestones in a draft never blanks the read.

        The milestones section's deadline is the season's fact (#3236), on either path, whatever the versions hold.
        """
        season_done, configured_year = await self.season_state(year)
        if version is not None:
            chosen = await self.load(year, version)
            if all(chosen.section_status[n].state not in _HELD for n in SECTION_NAMES):
                raise RulesNotFoundError(f"{year} version {version} has no approved rules")
            return ApprovedRules(
                year,
                chosen.version,
                await self._season_facts_sections(year, tuple(_approved_section(chosen, n) for n in SECTION_NAMES)),
                # D76: groups read the programs and budget sections, so a draft of either hides them like its content.
                tuple(season_groups(chosen.document))
                if all(chosen.section_status[n].state in _HELD for n in ("programs", "budget"))
                else (),
                season_done=season_done,
                configured_year=configured_year,
            )
        versions = [_to_version(row) for row in await self._store.list_versions(year)]

        def newest(names: Collection[SectionName]) -> RulesVersion | None:
            return next((v for v in reversed(versions) if all(v.section_status[n].state in _HELD for n in names)), None)

        pricing = newest(PRICING_SECTIONS)
        sections = tuple(
            _approved_section(pricing if pricing is not None and name in PRICING_SECTIONS else newest([name]), name)
            for name in SECTION_NAMES
        )
        if all(section.content is None for section in sections):
            raise RulesNotFoundError(f"{year} has no approved rules yet")
        return ApprovedRules(
            year,
            pricing.version if pricing is not None else None,
            await self._season_facts_sections(year, sections),
            tuple(season_groups(pricing.document)) if pricing is not None else (),
            season_done=season_done,
            configured_year=configured_year,
        )

    async def approved_as_of(self, year: int, sections: Collection[SectionName], at: datetime) -> RulesVersion | None:
        """The version that priced `year` at the instant `at` (the as-of reads, 3c): each version's
        document and section statuses replayed from aid_change_log to `at` (every create, save,
        approval and lock is logged with its before and after, 4a), then latest_approved's rule. A
        later edit, re-approval or new version changes nothing earlier. A version whose history
        can't be replayed raises rather than letting an older version answer in its place."""
        current, log = await self._replay_inputs(year)
        return _approved_at(sections, at, current, log)

    async def approved_as_of_each(
        self, year: int, sections: Collection[SectionName], ats: Collection[datetime]
    ) -> tuple[dict[datetime, RulesVersion | None], frozenset[datetime]]:
        """approved_as_of at several instants from ONE read of the versions and the log (D16b: the rules at the
        end of each posting day To place checks), and the instants whose history can't be replayed, apart."""
        current, log = await self._replay_inputs(year)
        found: dict[datetime, RulesVersion | None] = {}
        unknown: set[datetime] = set()
        for at in ats:
            try:
                found[at] = _approved_at(sections, at, current, log)
            except RulesHistoryIncompleteError:
                unknown.add(at)
        return found, frozenset(unknown)

    async def _replay_inputs(self, year: int) -> tuple[dict[str, dict[str, Any]], list[LogRow]]:
        """Each version as it stands now (the replay's `current`) and the season's rules log."""
        # `current` settles two same-instant rows that changed the same field with nothing after them.
        # list_versions is read BEFORE fetch_log, so `current` never runs ahead of the log.
        current = {
            _entity_id(year, int(row.version)): {
                "document": _json_object(row, "document"),
                "section_status": _json_object(row, "section_status"),
                "discarded": bool(getattr(row, "discarded", False)),
            }
            for row in await self._store.list_versions(year, include_discarded=True)
        }
        return current, await self._store.fetch_log(year)

    async def validate_document(self, document: AidRules) -> ValidationReport:
        """Validation against the season's synced sessions. A season with none synced
        warns (no_sessions_to_check) rather than passing the coverage check silently. The document is validated
        with the season's facts written over it (#3048), so a price missing from the record is warned."""
        [hydrated] = await self._for_validation(document)
        return validate_rules(hydrated, await self._context(document.year))

    async def _for_validation(self, *documents: AidRules) -> list[AidRules]:
        """`documents` (one season's) as validation sees them: with the season's facts written over each (#3048), so
        `tuition_missing` reflects the record. ONE facts read for all, so a before/after pair sees the same prices.
        Only validation: diffs, `changed_sections` and what is stored stay on the documents as saved. No facts
        source (intake's read-only service, scripts, tests): as saved."""
        if self._facts is None or not documents:
            return list(documents)
        facts = await self._facts.fetch(documents[0].year)
        return [with_season_facts(document, facts) for document in documents]

    async def _context(self, year: int) -> ValidationContext:
        return ValidationContext(sessions=await self._store.fetch_session_refs(year))

    async def validate(self, year: int, version: int) -> ValidationReport:
        return await self.validate_document((await self.load(year, version)).document)

    async def create_version(
        self, document: AidRules, *, actor: str, past_season_reason: str | None = None
    ) -> RulesVersion:
        done = await self._done_reason(document.year, past_season_reason)
        return await self._create_first_or_next(document, actor=actor, done=done)

    async def _create_first_or_next(self, document: AidRules, *, actor: str, done: str | None) -> RulesVersion:
        latest = await self._latest(document.year)
        version = await self._next_version(document.year)
        body = _body(document.year, version, document, initial_status(), parent_year=None, parent_version=None)
        return await self._create(body, log_action="create", actor=actor, supersedes=latest, reason=_done_log(done))

    async def bootstrap(self, document: AidRules, *, actor: str, past_season_reason: str | None = None) -> RulesVersion:
        """The first live version of a season that has no rules yet, from a whole document (loading 2026 as history):
        v1, or the next number when `discard_first_draft` discarded the season's first draft. Refused when the season
        already has rules: a retried load must not make a second version, and
        every later change is a section editor's save over the latest version (owner ruling 2026-09-28; the
        whole-document PUT is retired, queue 23)."""
        done = await self._done_reason(document.year, past_season_reason)
        if await self._store.list_versions(document.year):
            raise VersionExistsError(f"{document.year} already has aid rules; edit them in the section editor instead")
        return await self._create_first_or_next(document, actor=actor, done=done)

    async def save(
        self, year: int, version: int, document: AidRules, *, actor: str
    ) -> tuple[RulesVersion, ValidationReport]:
        if document.year != year:
            raise YearMismatchError(f"The document is for {document.year}, not {year}")
        current = await self.load(year, version)
        await self._assert_latest(year, current.version)
        context = await self._context(year)
        was, now = await self._for_validation(current.document, document)
        before = validate_rules(was, context)
        report = validate_rules(now, context)
        if "milestones" in changed_sections(current.document, document):
            raise MilestonesNotEditableError(MILESTONES_NOT_EDITABLE)
        outcome = apply_edit(current.document, document, current.section_status, before=before, after=report)
        touched = [*changed_sections(current.document, document), *outcome.reverted]
        # The version that prices the season is guarded whole; one only intake reads, for programs and cost.
        in_use = await self._sections_in_use(current)
        refused = [
            name
            for name in dict.fromkeys(touched)
            if name in in_use and current.section_status[name].state in ("approved", "locked")
        ]
        if refused:
            pricing = await self.latest_approved(year, PRICING_SECTIONS)
            prices = pricing is not None and pricing.version == current.version
            intake = await self.latest_approved(year, INTAKE_RULES_SECTIONS)
            reads = intake is not None and intake.version == current.version
            role = " and ".join(
                part for part, on in (("prices the season", prices), ("is read by intake", reads)) if on
            )
            raise PricingVersionInUseError(
                f"Version {current.version} of {year} {role}: a whole-document save would send its approved "
                f"section(s) {', '.join(refused)} back to draft. "
                "Use the section editor, which branches a new version"
            )
        # This save doesn't stamp (plan Decision 4), so a section it touches drops any earlier edit stamp rather than
        # keep naming someone who no longer made its last change.
        unstamped = {"edited_by": None, "edited_at": None, "edited_via": None}
        status = {name: s.model_copy(update=unstamped) if name in touched else s for name, s in outcome.status.items()}
        stored = _stored(current)
        data = {"document": _dump(document), "section_status": status_to_json(status)}
        if data == stored:
            return current, report  # nothing changed: nothing to write or log
        write = AidWrite(
            collection=AID_RULES,
            action="update",
            year=year,
            record_id=current.record_id,
            before=stored,
            data=data,
            log_action="save",
            entity_id=_entity_id(year, current.version),
            expected_revision=current.revision,
        )
        await self._store.commit([write], actor=actor)
        return await self.load(year, current.version), report

    async def save_sections(
        self,
        year: int,
        base_version: int,
        candidate: AidRules,
        *,
        actor: str,
        via: str | None = None,
    ) -> SectionSaveResult:
        """Save `candidate` over the rules draft (the latest version), which the editor opened as `base_version`.

        This is the section editors' save and a promotion's (SP9, spec §7.5, D39). Unlike the whole-document
        `save`, it never overwrites an approved or locked section in use. (`quality_checks` is a pricing
        section, so a never-approved one does not price the season either.) When a changed section is approved or
        locked here and `_protected` says the approved copy would be lost, the whole candidate becomes a new version
        (parent = this one): changed approved sections go to draft there, and a changed locked section's lock is
        lifted there only. Otherwise it saves in place, lifting any lock that is only a copy of the parent's.

        Each section the edit touched (changed, or sent back to draft by it) is stamped with `actor`, the time and
        `via` (the kept option it came from). One operation, one log row: "save" on the version written. A save
        that changes nothing writes nothing.
        """
        if candidate.year != year:
            raise YearMismatchError(f"The document is for {candidate.year}, not {year}")
        current = await self._rules_draft(year, base_version)
        return await self._save_over(current, candidate, actor=actor, via=via)

    async def save_section(
        self,
        year: int,
        base_version: int,
        section: SectionName,
        content: Mapping[str, Any],
        *,
        actor: str,
        expected_fingerprint: str | None = None,
        past_season_reason: str | None = None,
    ) -> SectionSaveResult:
        """One section editor's save: `content` (that section's JSON) merged into the rules draft this call loads,
        then saved as `save_sections` does. Parsing against the version loaded here, not one a caller loaded
        earlier, means a save that landed in between is never silently reverted. `expected_fingerprint` (the router
        always sends it) is the section's fingerprint as the editor opened it: a section saved since is refused."""
        return await self.save_section_contents(
            year,
            base_version,
            {section: content},
            actor=actor,
            expected_fingerprints=None if expected_fingerprint is None else {section: expected_fingerprint},
            past_season_reason=past_season_reason,
        )

    async def save_section_contents(
        self,
        year: int,
        base_version: int,
        contents: Mapping[SectionName, Mapping[str, Any]],
        *,
        actor: str,
        expected_fingerprints: Mapping[SectionName, str] | None = None,
        past_season_reason: str | None = None,
    ) -> SectionSaveResult:
        """Several sections' editors saved as ONE operation (spec §15.5: the Programs and costs card sends `programs`
        and `cost` together). Each section goes through the one-section steps, in section order, against the one
        read of the rules draft; then one `_save_over`, so one log row records both and a refused section writes
        nothing. A section not named keeps its content and its approval."""
        if not contents:
            raise NoSectionsNamedError("Name at least one section to save")
        done = await self._done_reason(year, past_season_reason)
        current = await self._rules_draft(year, base_version)
        if expected_fingerprints is not None:
            if set(expected_fingerprints) != set(contents):
                raise FingerprintsMismatchError("expected_fingerprints must name exactly the sections being saved")
            _assert_unchanged(current, expected_fingerprints)
        candidate = current.document
        for section in (name for name in SECTION_NAMES if name in contents):
            content: Mapping[str, Any] = contents[section]
            if section == "programs":
                content = _keep_legacy_routing(current.document, content)
            before = candidate
            candidate = parse_section(candidate, section, _with_derived(section, content))
            if section == "tiers":
                candidate = _trim_tables(before, candidate)
            refused = changed_fixed(section, current.document.model_dump()[section], candidate.model_dump()[section])
            if refused:
                raise FixedSettingError(f"{refused[0]} is fixed and can't be changed here")
        return await self._save_over(current, candidate, actor=actor, via=None, reason=_done_log(done))

    async def _rules_draft(self, year: int, base_version: int) -> RulesVersion:
        current = await self.load(year)
        if current.version != base_version:
            raise NotLatestVersionError(
                f"Version {base_version} of {year} is not the rules draft any more (version {current.version} is); "
                "reload it and make the change again"
            )
        return current

    async def _save_over(
        self, current: RulesVersion, candidate: AidRules, *, actor: str, via: str | None, reason: str | None = None
    ) -> SectionSaveResult:
        year = current.year
        context = await self._context(year)
        was, now = await self._for_validation(current.document, candidate)
        before = validate_rules(was, context)
        changed = changed_sections(current.document, candidate)
        if "milestones" in changed:  # every save path ends here: save_section(s), save_sections and promote
            raise MilestonesNotEditableError(MILESTONES_NOT_EDITABLE)
        if not changed:
            return SectionSaveResult(current, before, None)
        if (
            "budget" in changed
            and candidate.budget.total != current.document.budget.total
            and await self._budget_total_locked(year)
        ):
            raise BudgetTotalLockedError(BUDGET_TOTAL_LOCKED)
        after = validate_rules(now, context)
        in_use = await self._sections_in_use(current)
        parent = await self._same_year_parent(current)
        locked = [name for name in changed if current.section_status[name].state == "locked"]
        outcome = apply_edit(
            current.document,
            candidate,
            carry_forward(current.section_status, unlock=locked),
            before=before,
            after=after,
        )
        # apply_edit also sends an UNCHANGED approved section back to draft when the edit gives it new
        # validation errors: that loses its approval as surely as editing it, so it counts toward branching.
        touched = [name for name in SECTION_NAMES if name in changed or name in outcome.reverted]
        branch = any(_protected(current, parent, name, in_use=name in in_use) for name in touched)
        status = stamp_edits(outcome.status, touched, by=actor, at=self._clock(), via=via)
        if branch:
            number = await self._next_version(year)
            body = _body(year, number, candidate, status, parent_year=year, parent_version=current.version)
            created = await self._create(body, log_action="save", actor=actor, supersedes=current, reason=reason)
            return SectionSaveResult(created, after, current.version)
        write = AidWrite(
            collection=AID_RULES,
            action="update",
            year=year,
            record_id=current.record_id,
            before=_stored(current),
            data={"document": _dump(candidate), "section_status": status_to_json(status)},
            log_action="save",
            entity_id=_entity_id(year, current.version),
            expected_revision=current.revision,
        )
        await self._store.commit([write], actor=actor, reason=reason)
        return SectionSaveResult(await self.load(year, current.version), after, None)

    async def promotion_preview(self, year: int, *, origin_version: int, document: AidRules) -> PromotionPreview:
        """ "Make B2 the rules draft" (D39): the sections the option changed from the rules version its lineage
        started from (`origin_version`) and that differ from the rules draft now, each old -> new, with a warning
        where the rules draft's copy has moved since that starting point."""
        if document.year != year:
            raise YearMismatchError(f"The document is for {document.year}, not {year}")
        return await self._preview(await self.load(year), origin_version=origin_version, document=document)

    async def preview_against(
        self, current: RulesVersion, *, origin: RulesVersion, document: AidRules
    ) -> PromotionPreview:
        """`promotion_preview` on reads the caller already holds: the rules draft and the option's origin version.
        Scenarios' workspace previews every kept option on one read of each (plan review, minor 3)."""
        return await self._preview(current, origin_version=origin.version, document=document, origin=origin)

    async def _preview(
        self,
        current: RulesVersion,
        *,
        origin_version: int,
        document: AidRules,
        origin: RulesVersion | None = None,
    ) -> PromotionPreview:
        """The promotion preview against `current`, the rules draft as ONE read. `promote` checks the tokens against
        this same read, builds its candidate from it and writes with its revision (Ruling 2026-10-01 (plan review)),
        so a save that lands after the read is a conflict, never silently overwritten by the promotion."""
        year = current.year
        origin = (
            origin
            if origin is not None
            else (current if origin_version == current.version else await self.load(year, origin_version))
        )
        moved = set(changed_sections(origin.document, document))
        now, wanted = current.document.model_dump(), document.model_dump()
        entries = tuple(
            PromotionSection(
                name, tuple(field_changes(now[name], wanted[name])), _replacement(current, origin, document, name)
            )
            for name in SECTION_NAMES
            if name in moved and getattr(current.document, name) != getattr(document, name)
        )
        listed = {entry.section for entry in entries}
        unchanged = tuple(name for name in SECTION_NAMES if name not in listed)
        return PromotionPreview(origin_version, current.version, entries, unchanged)

    async def promote(
        self,
        year: int,
        *,
        origin_version: int,
        document: AidRules,
        base_version: int,
        acknowledged: Mapping[SectionName, str],
        actor: str,
        via: str,
    ) -> SectionSaveResult:
        """Copy the previewed sections from the option into the rules draft as one save (`save_sections`, so the
        approved rules in use are never overwritten), stamped `via` the option's code. Refused when the rules draft
        moved past `base_version`, or when a warned section is not acknowledged with the token the preview returned
        for it. A section re-edited since the preview has a new token, so its old acknowledgement is refused and the
        section named; nothing is written then."""
        if document.year != year:
            raise YearMismatchError(f"The document is for {document.year}, not {year}")
        done, configured = await self.season_state(year)
        if done and configured is not None:  # a sandbox never writes a done season, reason or not (spec §11.2)
            raise SeasonDoneError(year, configured, sandbox=True)
        # One read of the rules draft for the preview, the tokens, the candidate and the write's revision
        # (Ruling 2026-10-01 (plan review)): a second read could see a save the confirmed preview never showed.
        # Not `_rules_draft`: a promotion was confirmed against a preview, so staff go back to the preview.
        current = await self.load(year)
        if current.version != base_version:
            raise NotLatestVersionError(
                f"The rules draft is version {current.version} now, not {base_version}: look at the changes again"
            )
        preview = await self._preview(current, origin_version=origin_version, document=document)
        unconfirmed = [
            s.section
            for s in preview.sections
            if s.warning is not None and not (s.warning.token and acknowledged.get(s.section) == s.warning.token)
        ]
        if unconfirmed:
            raise ReplacementNotAcknowledgedError(unconfirmed)
        candidate = current.document.model_copy(
            update={entry.section: getattr(document, entry.section) for entry in preview.sections}
        )
        return await self._save_over(current, candidate, actor=actor, via=via)

    async def _sections_in_use(self, version: RulesVersion, *, intake: bool = True) -> frozenset[SectionName]:
        """The sections of `version` a save must not overwrite because a reader takes them from it: every
        section when it prices the season, and just intake's (programs, cost) when only intake reads it. Editing
        an unread section of an intake-only version moves nothing, so it may still save in place."""
        pricing = await self.latest_approved(version.year, PRICING_SECTIONS)
        if pricing is not None and pricing.version == version.version:
            return frozenset(SECTION_NAMES)
        if not intake:
            return frozenset()
        read = await self.latest_approved(version.year, INTAKE_RULES_SECTIONS)
        if read is not None and read.version == version.version:
            return frozenset(INTAKE_RULES_SECTIONS)
        return frozenset()

    async def _same_year_parent(self, version: RulesVersion) -> RulesVersion | None:
        """The version `version` was copied from in the same season; None for version 1 or "start from last year"."""
        if version.parent_year != version.year or not version.parent_version:
            return None
        return await self.load(version.year, version.parent_version)

    async def approve_section(
        self, year: int, version: int, section: SectionName, *, actor: str, note: str | None
    ) -> tuple[RulesVersion, ValidationReport]:
        return await self.approve_sections(year, version, [section], actor=actor, note=note)

    async def approve_sections(
        self,
        year: int,
        version: int,
        sections: Sequence[SectionName],
        *,
        actor: str,
        note: str | None,
        fingerprints: Mapping[SectionName, str] | None = None,
        past_season_reason: str | None = None,
    ) -> tuple[RulesVersion, ValidationReport]:
        """Approve `sections` as ONE operation: a log row per section, the note (naming the
        approving body, D39) as each row's reason. All or nothing: every approval is checked
        before anything is sent, so one section that cannot be approved stops them all.
        The report comes back so its warnings (no_sessions_to_check) reach the approver. `fingerprints` (the router
        always sends them) are the ticked sections' fingerprints as the approver saw them: one changed since is
        refused, naming it, before anything is approved."""
        named = list(dict.fromkeys(sections))
        if not named:
            raise NoSectionsNamedError("Name at least one section to approve")
        done = await self._done_reason(year, past_season_reason)
        # The section status keeps the plain note; only the log row names the correction.
        if done is None:
            logged = note
        else:
            logged = f"{note} · correcting a done season: {done}" if note else _done_log(done)
        current = await self.load(year, version)
        await self._assert_latest(year, current.version)
        if fingerprints is not None:
            if set(fingerprints) != set(named):
                raise FingerprintsMismatchError("fingerprints must name exactly the sections being approved")
            _assert_unchanged(current, fingerprints)
        if "budget" in named and current.document.budget.total <= 0:
            raise BudgetTotalMissingError(BUDGET_TOTAL_MISSING)
        await self._assert_total_unmoved_once_locked(year, current.document)
        before = await self._pricing_version_safely(year) if self._effects is not None else None
        report = await self.validate_document(current.document)
        at = self._clock()
        status = current.section_status
        writes: list[AidWrite] = []
        for section in named:
            updated = approve(status, section, by=actor, at=at, note=note, report=report)
            writes.append(_status_write(current, status, updated, section, log_action="approve", reason=logged))
            status = updated
        result = await self._store.commit(writes, actor=actor, reason=logged)
        if self._effects is not None and before is not None:
            await self._record_effect(
                self._effects, year, current.version, before, actor=actor, operation_id=result.operation_id
            )
        return await self.load(year, current.version), report

    async def _approved_budget_with_total(self, year: int) -> RulesVersion | None:
        """The newest version with an approved budget and a total above zero: the same test the pre-lock uses, so the
        guard and the lock cannot name different versions."""
        for row in reversed(await self._store.list_versions(year)):
            version = _to_version(row)
            if version.section_status["budget"].state in _HELD and version.document.budget.total > 0:
                return version
        return None

    async def _assert_total_unmoved_once_locked(self, year: int, document: AidRules) -> None:
        """Owner 10-08, the one guard for every route a total could take once it is locked: approving any section of
        a draft (it may complete the sections that make the draft the pricing version) and branching a new version. A
        document whose budget total differs from the latest approved budget's, which under the lock is the first
        approved total, is refused. Without an approved budget (a lock from Round 1 alone) it compares against the
        version pricing the season, and with neither there is nothing to protect."""
        if not await self._budget_total_locked(year):
            return
        reference = await self._approved_budget_with_total(year) or await self.latest_approved(year, PRICING_SECTIONS)
        if reference is not None and Decimal(document.budget.total) != Decimal(reference.document.budget.total):
            raise BudgetTotalLockedError(BUDGET_TOTAL_LOCKED)

    async def _pricing_version(self, year: int) -> int:
        found = await self.latest_approved(year, PRICING_SECTIONS)
        return found.version if found is not None else 0

    async def _pricing_version_safely(self, year: int) -> int | None:
        """H3's before-read. It runs before the approval commits, so it must never fail the approval: on any error it
        logs, and the approval goes ahead without an effect."""
        try:
            return await self._pricing_version(year)
        except Exception:
            logger.exception("rules approval for %s: the pricing version before it could not be read; no effect", year)
            return None

    async def _record_effect(
        self, effects: ApprovalEffects, year: int, version: int, before: int, *, actor: str, operation_id: str
    ) -> None:
        """H3: what this approval did to the season's pricing, recorded on its own operation as one log-only row
        (classed rules in History). The approval has committed, so a failure here is logged and never raised: the
        approval stands, without an effect. Measuring and recording are bounded by EFFECT_TIMEOUT_SECONDS, so a slow
        measure gives up the same way instead of holding the request."""
        try:
            async with asyncio.timeout(EFFECT_TIMEOUT_SECONDS):
                effect = await effects.measure(year, before, await self._pricing_version(year))
                await self._store.record(
                    entity=RULES_EFFECT_ENTITY,
                    entity_id=_entity_id(year, version),
                    year=year,
                    action=EFFECT_ACTION,
                    after=effect.log(),
                    actor=actor,
                    operation_id=operation_id,
                )
        except TimeoutError:
            logger.warning(
                "rules approval %s:%s committed; its effect was not recorded because measuring took too long",
                year,
                version,
            )
        except Exception:
            logger.exception("rules approval %s:%s committed; its effect on pricing was not recorded", year, version)

    async def lock_section(self, year: int, version: int, section: SectionName, *, actor: str) -> RulesVersion:
        """Lock an approved section; refused while the document has any validation error."""
        current = await self.load(year, version)
        await self._assert_latest(year, current.version)
        report = await self.validate_document(current.document)
        status = lock(current.section_status, section, at=self._clock(), report=report)
        if status == current.section_status:
            return current  # already locked: nothing to write
        write = _status_write(current, current.section_status, status, section, log_action="lock", reason=None)
        await self._store.commit([write], actor=actor)
        return await self.load(year, current.version)

    async def lock_writes(
        self, year: int, version: int, sections: Collection[SectionName]
    ) -> tuple[list[AidWrite], list[SectionName]]:
        """The writes that lock `sections` when a round that read them, priced on `version`, is first posted
        (spec §7.5, sub-project 10a), for the caller to commit in the SAME operation as the tick.

        Wanted: each named section not already locked on `version`. Writes only ever go to the LATEST version.
        When `version` is the latest, each wanted section locks there. When a rules draft has branched above it
        (SP9a, plan Decision 18, amending SP10a Decision 11), a wanted section whose content in the latest version
        equals `version`'s is locked there -- the draft carries the very rules the round read -- while a section
        the draft changed is the draft's own edit and stays unlocked. A section already locked in the latest
        needs no write. Anything that can't lock (changed in the draft, not approved there, or the latest
        document has a validation error) is returned in the second list, in section order: the tick still
        stands, and says so.
        """
        priced = await self.load(year, version)
        latest = await self.load(year)
        wanted = [s for s in SECTION_NAMES if s in sections and priced.section_status[s].state != "locked"]
        changed: set[SectionName] = set()
        if latest.version != version:
            changed = {s for s in wanted if getattr(latest.document, s) != getattr(priced.document, s)}
        lockable = [s for s in wanted if s not in changed and latest.section_status[s].state != "locked"]
        not_locked: list[SectionName] = [s for s in wanted if s in changed]
        writes: list[AidWrite] = []
        if lockable:
            report = await self.validate_document(latest.document)
            at = self._clock()
            status = latest.section_status
            for section in lockable:
                try:
                    updated = lock(status, section, at=at, report=report)
                except SectionNotApprovedError, DocumentHasErrorsError:
                    not_locked.append(section)
                    continue
                writes.append(_status_write(latest, status, updated, section, log_action="lock", reason=None))
                status = updated
        return writes, sorted(not_locked, key=SECTION_NAMES.index)

    async def unlock_writes(self, year: int, sections: Collection[SectionName]) -> list[AidWrite]:
        """The writes that lift the locks a Posted tick took, back to approved, for `undo_posted` to commit in the
        SAME operation as the undo (CS-18). EVERY live version of `year` holding one of `sections` locked gets them:
        a branch carries its parent's locks (`carry_forward`), so the same round's lock can sit on several versions,
        and one left behind would still tell Scenarios a posted round read it. Approval stays (`carry_forward`'s
        own lift); only the lock goes. A section not locked on a version is not written."""
        wanted = set(sections)
        writes: list[AidWrite] = []
        for row in await self._store.list_versions(year):
            version = _to_version(row)
            status = version.section_status
            for section in SECTION_NAMES:
                if section not in wanted or status[section].state != "locked":
                    continue
                updated = carry_forward(status, unlock=[section])
                writes.append(_status_write(version, status, updated, section, log_action="unlock", reason=None))
                status = updated
        return writes

    async def discard_draft(
        self, year: int, base_version: int, *, actor: str, past_season_reason: str | None = None
    ) -> None:
        """Throw away the rules draft (owner 2026-10-08): every version newer than the one in effect is marked
        discarded, and the Rules tab is back on the version in effect. Nothing is deleted. A scenario that names a
        discarded version as its origin still loads it by number (`load(year, version)`), the log still replays it,
        and the next version takes a new number (`_next_version`).

        Refused (`DraftApprovedError`) when a section was approved or locked in the draft since it branched: that
        approval would go with it. A newer version never prices the season or holds a decision (the version in
        effect does), and intake reads only programs and cost carried unchanged from it, so nothing else reads it.
        `base_version` is the draft the page showed: a draft that moved on since is a 409 (NotLatestVersionError).
        """
        reason = await self._done_reason(year, past_season_reason)
        current = await self._rules_draft(year, base_version)
        in_effect = await self.latest_approved(year, PRICING_SECTIONS)
        if in_effect is None:
            raise NoDraftToDiscardError(f"Nothing is in effect for {year} yet, so there is no version to go back to")
        if current.version == in_effect.version:
            raise NoDraftToDiscardError(f"The rules draft is the version in effect (v{in_effect.version})")
        newer = [
            version
            for row in await self._store.list_versions(year)
            if (version := _to_version(row)).version > in_effect.version
        ]
        approved = sorted(
            {
                name
                for version in newer
                for name in SECTION_NAMES
                if version.section_status[name].state in ("approved", "locked")
                and version.section_status[name] != in_effect.section_status[name]
            },
            key=SECTION_NAMES.index,
        )
        if approved:
            raise DraftApprovedError(approved)
        writes = [
            AidWrite(
                collection=AID_RULES,
                action="update",
                year=year,
                record_id=version.record_id,
                before={"discarded": False},
                data={"discarded": True},
                log_action="discard",
                entity_id=_entity_id(year, version.version),
                expected_revision=version.revision,
            )
            for version in newer
        ]
        # The version in effect rides as a guard too: an approval or lock landing on it between this read and the
        # commit moves its revision, so the discard is a conflict (409) rather than throwing away a draft it never saw.
        guard = AidGuard(collection=AID_RULES, record_id=in_effect.record_id, expected_revision=in_effect.revision)
        await self._store.commit(writes, actor=actor, guards=[guard], reason=reason)

    async def discard_first_draft(
        self, year: int, base_version: int, *, actor: str, past_season_reason: str | None = None
    ) -> None:
        """Throw away a season's first draft (owner ruling R27-9 = A, 2026-10-25), so the reviewed file loads with
        `bootstrap`. Admin only, at the route; never a button. Every live version of `year` is marked discarded, so
        the season reads as having no rules; nothing is deleted, and the next version takes a new number.

        Refused (FirstDraftInUseError) unless every section of every live version is a draft -- which also means
        nothing prices the season, intake has no approved programs and cost to read, and no round has locked
        anything -- and no row in SEASON_READERS names the season. `base_version` is the draft the caller read: a
        draft that moved on since is NotLatestVersionError. The normal case, a draft newer than the version in
        effect, is `discard_draft`'s.

        No aid_request refuses: intake reads only approved or locked sections (`load_intake_rules`,
        `load_equity_rules`), so while every section is a draft no request has read the rules (see SEASON_READERS). The SEASON_READERS check is not in the
        commit's batch. An approval or lock moves a version's revision, which the writes guard, and decisions,
        placements and scenarios need one."""
        reason = await self._done_reason(year, past_season_reason)
        current = await self._rules_draft(year, base_version)
        versions = [_to_version(row) for row in await self._store.list_versions(year)]
        if versions[-1].version != current.version:
            # A version another writer made after the draft was checked would otherwise go with it, unseen.
            raise NotLatestVersionError(
                f"Version {base_version} of {year} is not the rules draft any more (version {versions[-1].version} "
                "is); reload it and make the change again"
            )
        held = sorted(
            {name for version in versions for name in SECTION_NAMES if version.section_status[name].state in _HELD},
            key=SECTION_NAMES.index,
        )
        if held:
            titles = ", ".join(CARD_TITLES[name] for name in held)
            raise FirstDraftInUseError(
                f"{year}'s rules hold approved or locked sections ({titles}), so they aren't a first draft to discard"
            )
        readers = await self._store.season_readers(year)
        if readers:
            words = ", ".join(SEASON_READERS.get(name, name) for name in readers)
            raise FirstDraftInUseError(f"{year} already has {words} that read its rules, so its first draft stays")
        writes = [
            AidWrite(
                collection=AID_RULES,
                action="update",
                year=year,
                record_id=version.record_id,
                before={"discarded": False},
                data={"discarded": True},
                log_action="discard",
                entity_id=_entity_id(year, version.version),
                expected_revision=version.revision,
            )
            for version in versions
        ]
        await self._store.commit(writes, actor=actor, reason=reason)

    async def new_version(
        self,
        year: int,
        from_version: int,
        *,
        actor: str,
        unlock: Collection[SectionName] = (),
        past_season_reason: str | None = None,
    ) -> RulesVersion:
        """Copy `from_version`'s document, approvals and locks into a new, latest version,
        lifting only the locks named in `unlock` (lifecycle.carry_forward).

        `from_version` need not be the current latest -- branching from an older
        version on purpose is the one write this module allows on a superseded
        version, and its result becomes the new latest.
        """
        done = await self._done_reason(year, past_season_reason)
        # The latest FIRST, and it is the source when branching from it (Ruling 2026-10-01 (plan review)): a source
        # read before the latest could miss a save that landed between the two reads, while the guard, carrying
        # the later read's revision, let the stale copy through.
        latest = await self.load(year)
        source = latest if from_version == latest.version else await self.load(year, from_version)
        await self._assert_total_unmoved_once_locked(year, source.document)
        version = await self._next_version(year)
        body = _body(
            year,
            version,
            source.document,
            carry_forward(source.section_status, unlock=unlock),
            parent_year=year,
            parent_version=from_version,
        )
        return await self._create(
            body, log_action="new_version", actor=actor, supersedes=latest, reason=_done_log(done)
        )

    async def start_from_last_year(
        self, year: int, *, actor: str, past_season_reason: str | None = None
    ) -> tuple[RulesVersion, ValidationReport]:
        """Copy the previous season's latest version into an empty season, every section draft.

        Milestone dates are cleared: they belong to a season. Tuition and family-camp
        rates and the old not-running list are cleared too, with a warning on the report: they
        are keyed by CampMinder session id, and CampMinder reuses session ids across years,
        so a carried price would silently price this year's session of the same id at last
        year's rate. Prices live on the season record (camp_sessions, #3048) and are set on
        Manage › Registration; the document's own tuition and family rates are inert. Approvals are
        not carried: a new season's rules go to the board again.
        Programs are written by equity class (§14.3), and a fixed top-up starts on Round 3 (owner 2026-12-06).
        """
        done = await self._done_reason(year, past_season_reason)
        if await self._store.list_versions(year):
            raise VersionExistsError(f"{year} already has aid rules; make a new version instead")
        prior = await self.load(year - 1)
        cost = prior.document.cost.model_copy(
            update={"tuition": {}, "family_rates": [], "not_running_session_cm_ids": []}
        )
        # §14.3 (owner 10-07, A5): a new season routes every program by its equity class, so last season's legacy
        # routing (2026's file) is never inherited. Idempotent on a by-class program, so it carries into every later
        # season. The prior season's own stored document is never rewritten.
        programs = {
            key: program.model_copy(update={"table_from_equity_class": True, "r1_table": None})
            for key, program in prior.document.programs.items()
        }
        round2 = prior.document.round2.model_copy(update={"program_tables": {}})
        # Owner 2026-12-06: the fixed top-up is Round 3 money. Its round is a fixed setting staff can't move, so a new
        # season starts it on Round 3 rather than inheriting 2026's Round 2. Idempotent, like the programs above.
        types = {
            key: named.model_copy(update={"round": TOP_UP_ROUND}) if named.kind == "top_up" else named
            for key, named in prior.document.awards.decision_types.items()
        }
        awards = prior.document.awards.model_copy(update={"decision_types": types})
        document = prior.document.model_copy(
            update={
                "year": year,
                "milestones": MilestonesSection(),
                "cost": cost,
                "programs": programs,
                "awards": awards,
                "round2": round2,
            }
        )
        number = await self._next_version(year)  # past a discarded first draft, which keeps its number
        body = _body(year, number, document, initial_status(), parent_year=prior.year, parent_version=prior.version)
        created = await self._create(
            body, log_action="start_from_last_year", actor=actor, supersedes=None, reason=_done_log(done)
        )
        report = await self.validate_document(created.document)
        cleared = ValidationIssue(
            section="cost",
            code="prices_cleared_for_new_season",
            severity="warning",
            path="cost.tuition",
            message=(
                f"Tuition and family-camp rates were not carried from {prior.year}: "
                f"session ids are reused across years. Prices are not rules any more: set {year}'s on "
                "Manage › Registration"
            ),
        )
        return created, ValidationReport(issues=[cleared, *report.issues])

    async def _create(
        self,
        body: dict[str, Any],
        *,
        log_action: str,
        actor: str,
        supersedes: RulesVersion | None,
        reason: str | None = None,
    ) -> RulesVersion:
        """Create a version. `supersedes` is the season's latest version as read, None for a season's first: the
        create guards it (G6), so a write still aimed at it as "the latest" (a save, an approval, a tick's lock)
        is refused rather than landing on a version that is no longer the latest, and this create is refused if
        that version changed since it was read."""
        year, version = int(body["year"]), int(body["version"])
        write = AidWrite(
            collection=AID_RULES,
            action="create",
            year=year,
            data=body,
            log_action=log_action,
            entity_id=_entity_id(year, version),
        )
        guards = (
            [AidGuard(collection=AID_RULES, record_id=supersedes.record_id, expected_revision=supersedes.revision)]
            if supersedes is not None
            else []
        )
        await self._store.commit([write], actor=actor, guards=guards, reason=reason)
        return await self.load(year, version)

    async def _latest(self, year: int) -> RulesVersion | None:
        rows = await self._store.list_versions(year)
        return _to_version(rows[-1]) if rows else None

    async def _latest_version_number(self, year: int) -> int | None:
        rows = await self._store.list_versions(year)
        return int(rows[-1].version) if rows else None

    async def _assert_latest(self, year: int, version: int) -> None:
        # The early, friendly refusal. It is not atomic with the write that follows: what makes that write safe
        # is G6's revision check. Every create guards the version it supersedes, so a version that stopped being
        # the latest after this read has a new revision, and the write aimed at it is refused
        # (AidWriteConflictError). The unique index on (year, version) refuses two concurrent creates.
        latest = await self._latest_version_number(year)
        if latest != version:
            raise NotLatestVersionError(
                f"Version {version} of {year} is not the latest version ({latest}); "
                "branch from the latest version instead"
            )

    async def _next_version(self, year: int) -> int:
        """One past every version of the year, discarded ones too: a number is never used twice, so the log and a
        scenario's origin never confuse a discarded draft with the version after it."""
        rows = await self._store.list_versions(year, include_discarded=True)
        return max((int(row.version) for row in rows), default=0) + 1


def _dump(document: AidRules) -> dict[str, Any]:
    return document.model_dump(mode="json")


def section_fingerprint(document: AidRules, section: SectionName) -> str:
    """sha256 of one section's stored content as canonical JSON (sorted keys, no spaces): stable across key order,
    and it moves only when that section's content does, so a save to another section never invalidates it."""
    canonical = json.dumps(_dump(document)[section], sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _assert_unchanged(current: RulesVersion, expected: Mapping[SectionName, str]) -> None:
    """Refuse when any section named in `expected` no longer has the fingerprint the caller opened. Run on the same
    read the write is built from and guarded with the revision of (G6), so a save landing after it is refused there."""
    stale = [
        name
        for name in SECTION_NAMES
        if name in expected and section_fingerprint(current.document, name) != expected[name]
    ]
    if stale:
        raise SectionChangedError(stale)
