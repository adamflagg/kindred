"""Season › History (D49, app spec §7.6): the season's aid_change_log, one line per operation (operation_id), rules
and casework on one timeline, newest first. Pure: grouping, kinds and filters; the reads are in Task 13's service.

Read access follows the data: rules rows (and any session capacity row from before capacity was dropped) need
financial_aid.rules. An operation is "rules" only when every row is; a Posted tick that also locks rules sections is
"offers", and a reader without rules sees it minus those rows (for_reader). A rules-only operation stays hidden from them.
Intake runs (system:intake) are hidden unless asked. The scenario trail stays in Scenarios, so its collections are
left out. Amounts are what the rows recorded at the time, never recomputed; a grant placement's Round is replayed
from the dates recorded by then (placement_counts_in), never re-priced."""

from __future__ import annotations

import asyncio
from collections import Counter
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import date, datetime
from decimal import Decimal
from typing import Any, Final, Protocol

from api.constants.collections import (
    AID_APPLICATION_CORRECTIONS,
    AID_APPLICATIONS,
    AID_ARRIVAL_CURVES,
    AID_ATTRIBUTION_OVERRIDES,
    AID_CANCELLATIONS,
    AID_DECISIONS,
    AID_FLAG_DISPOSITIONS,
    AID_FORM_RESPONSES,
    AID_FUND_TERMS,
    AID_GOOGLE_FORMS,
    AID_GRANT_PLACEMENTS,
    AID_GRANTORS,
    AID_GRANTS,
    AID_HOLD_EVENTS,
    AID_HOUSEHOLD_LINKS,
    AID_INTAKE_GAP_REVIEWS,
    AID_PAYER_SHARES,
    AID_POSTINGS,
    AID_RAISED_HOLDS,
    AID_REPORT_DEFINITIONS,
    AID_REPORTED_HISTORY,
    AID_REPORTED_RECIPIENTS,
    AID_REQUEST_ADDITIONS,
    AID_REQUESTS,
    AID_RULES,
    AID_SCENARIO_OPTIONS,
    AID_SCENARIO_SNAPSHOTS,
    AID_SCENARIO_TRAIL,
    AID_SESSION_CAPACITY,
    AID_SOURCES,
)
from api.schemas.financial_aid_history import (
    HistoryCountOut,
    HistoryCountsInOut,
    HistoryEffectOut,
    HistoryFiguresOut,
    HistoryKind,
    HistoryKindCountOut,
    HistoryOperationDetailOut,
    HistoryOperationOut,
    HistoryPageOut,
    HistoryParentDiffOut,
    HistoryRowOut,
)
from api.schemas.financial_aid_rules import field_change_out
from api.services.financial_aid_calc_inputs import session_program_key
from api.services.financial_aid_change_log_reads import log_detail
from api.services.financial_aid_grant_offsets import offset_as_of
from api.services.financial_aid_grant_placements import register_row
from api.services.financial_aid_grants_register import RegisterRow
from api.services.financial_aid_intake_types import SessionRow
from api.services.financial_aid_ledger_service import money, parse_pb_datetime
from api.services.financial_aid_reconciliation import camp_date
from api.services.financial_aid_rules_effect import RULES_EFFECT_ENTITY
from bunking.financial_aid.change_diff import field_changes
from bunking.financial_aid.decisions import DecisionEvent
from bunking.financial_aid.errors import FinancialAidError
from bunking.financial_aid.money import whole_dollars
from bunking.financial_aid.rules import AidRules
from bunking.financial_aid.rules.lifecycle import SectionStatusMissingError, status_from_json, status_to_json

INTAKE_ACTOR: Final = "system:intake"
ENTITY_KINDS: Final[Mapping[str, HistoryKind]] = {
    AID_RULES: "rules",
    AID_SESSION_CAPACITY: "rules",  # nothing writes it now; kept so a past row stays a rules row, never money
    RULES_EFFECT_ENTITY: "rules",  # H3: an approval's effect, rules readers only
    AID_DECISIONS: "offers",
    AID_CANCELLATIONS: "offers",
    AID_REQUESTS: "offers",
    AID_REQUEST_ADDITIONS: "offers",  # a staff-added request: written in one operation with the request it makes
    AID_INTAKE_GAP_REVIEWS: "offers",  # OD-19: Mark Reviewed on an enrolled session no request holds, as an addition's
    AID_HOLD_EVENTS: "holds",
    AID_GRANTS: "grants",
    AID_GRANT_PLACEMENTS: "grants",
    AID_GRANTORS: "grants",
    # A fund's per-season terms (who-pays spec §5). PR 1 writes them only in the operation of a classify, a map or a
    # Set a Group, which were money before the terms existed: money keeps those operations (and the chip counts) where
    # they were. PR 3's fund editor is where a terms-only operation gets its own wording.
    AID_FUND_TERMS: "money",
    AID_PAYER_SHARES: "money",
    AID_APPLICATIONS: "money",
    AID_APPLICATION_CORRECTIONS: "money",
    AID_ATTRIBUTION_OVERRIDES: "money",
    AID_HOUSEHOLD_LINKS: "money",
    AID_SOURCES: "money",
    AID_REPORTED_HISTORY: "money",
    AID_REPORTED_RECIPIENTS: "money",  # a past season's Campership sheet, as loaded (owner ruling 2026-10-16)
    AID_REPORT_DEFINITIONS: "money",  # Development's saved dated columns (Decision 8: every other aid_* is money)
    AID_POSTINGS: "money",
    AID_FLAG_DISPOSITIONS: "money",
}
# The adult aid Google Form mirror is written by a Go sync, never through the change log, so nothing of it reaches
# History yet. If staff Link / Ignore writes are logged later, classify aid_form_responses then.
NOT_IN_HISTORY: Final = frozenset(
    {
        AID_SCENARIO_SNAPSHOTS,
        AID_SCENARIO_OPTIONS,
        AID_SCENARIO_TRAIL,
        AID_ARRIVAL_CURVES,
        AID_GOOGLE_FORMS,
        AID_FORM_RESPONSES,
        AID_RAISED_HOLDS,  # a derived clock for Today's Holds line, never an act of staff's
    }
)
_PRIORITY: Final[tuple[HistoryKind, ...]] = ("rules", "offers", "holds", "grants", "money")
# Season › History's kind chips, in the mock's order (history.html). Intake is a tick, not a chip.
CHIP_KINDS: Final[tuple[HistoryKind, ...]] = ("rules", "offers", "money", "holds", "grants")


# --- Who a row is about (back-end ask H2) ---------------------------------------------------------------------------

# Collections whose log entity id is "<request id>" or "<request id>:<...>": a decision's ":<round>", a hold's
# ":<code>", a payer share's ":<paying household>" (share_entity_id), a request override's ":<field>".
# (A grant, a household link and a commitment's grant placement are keyed by their own ids: see Subjects.of.)
REQUEST_HEADED: Final = frozenset(
    {AID_REQUESTS, AID_DECISIONS, AID_HOLD_EVENTS, AID_CANCELLATIONS, AID_PAYER_SHARES, AID_APPLICATION_CORRECTIONS}
)


@dataclass(frozen=True)
class Subject:
    household_cm_id: int
    person_cm_id: int  # 0: the row is about the family (an application, a household's own request)
    request_id: str  # "" when the row names no request
    session_cm_id: int = 0  # the request's session; 0 when unmatched or the row names no request


@dataclass(frozen=True)
class Subjects:
    """Who the season's log rows are about, from its requests, applications, casework corrections, grants and
    household links. A row is matched by its entity and entity id alone, with no JSON. A grant placement is the one
    row read past its id: row_subject names its camper from the placement it recorded, for the opened line and for
    the list's name search alike. A rules-class collection is in none of the branches: a rules row is about no one."""

    requests: Mapping[str, tuple[int, int, int]]  # request id -> (household, person, session)
    applications: Mapping[str, int]  # application id -> household
    corrections: Mapping[str, str]  # casework correction id -> application id
    grants: Mapping[str, int]  # grant id -> household (a commitment's placement is keyed by its grant)
    links: Mapping[str, int]  # household link id -> household
    # Staff-added request id -> (household, person, session): add_request / remove_added_request / review rows (PR 3).
    additions: Mapping[str, tuple[int, int, int]] = field(default_factory=dict)

    def of(self, entity: str, entity_id: str) -> Subject | None:
        if entity in REQUEST_HEADED:
            request_id = entity_id.split(":", 1)[0]
            found = self.requests.get(request_id)
            if found is not None:
                return Subject(found[0], found[1], request_id, found[2])
        if entity == AID_REQUEST_ADDITIONS:
            return self._addition(entity_id)
        if entity == AID_INTAKE_GAP_REVIEWS:
            return _gap_subject(entity_id)
        household: int | None
        if entity == AID_APPLICATIONS:
            household = self.applications.get(entity_id)
        elif entity == AID_APPLICATION_CORRECTIONS:
            household = self.applications.get(self.corrections.get(entity_id, ""))
        elif entity == AID_GRANTS:
            household = self.grants.get(entity_id)
        elif entity == AID_HOUSEHOLD_LINKS:
            household = self.links.get(entity_id)
        elif entity == AID_GRANT_PLACEMENTS and entity_id.startswith("commitment:"):
            household = self.grants.get(entity_id.removeprefix("commitment:"))
        else:
            return None
        return Subject(household, 0, "") if household is not None else None

    def _addition(self, addition_id: str) -> Subject | None:
        """An addition is about its camper (or its household, person 0) and session; the request it stands for is the
        one request on that subject and session, when there is exactly one."""
        found = self.additions.get(addition_id)
        if found is None:
            return None
        household, person, session = found
        matches = [rid for rid, subject in self.requests.items() if subject == found]
        return Subject(household, person, matches[0] if len(matches) == 1 else "", session)


def _gap_subject(entity_id: str) -> Subject | None:
    """A gap's Mark Reviewed is logged under the gap itself, "<household>:<person>:<session>"
    (financial_aid_intake_gap_reviews.gap_entity_id), so its camper and session read from the key, an undone one too."""
    parts = entity_id.split(":")
    if len(parts) != 3 or not all(p.isdecimal() for p in parts):
        return None
    household, person, session = (int(p) for p in parts)
    return Subject(household, person, "", session)


NO_SUBJECTS: Final = Subjects({}, {}, {}, {}, {})


def subjects_from(
    requests: Iterable[Any],
    applications: Iterable[Any],
    corrections: Iterable[Any],
    grants: Iterable[Any] = (),
    links: Iterable[Any] = (),
    additions: Iterable[Any] = (),
) -> Subjects:
    """The season's six light subject reads (fetch_subject_records) as one lookup."""
    return Subjects(
        requests={
            str(r.id): (int(r.household_cm_id), int(r.person_cm_id or 0), int(getattr(r, "session_cm_id", 0) or 0))
            for r in requests
        },
        applications={str(a.id): int(a.household_cm_id) for a in applications},
        corrections={str(c.id): str(c.application or "") for c in corrections},
        grants={str(g.id): int(g.household_cm_id) for g in grants},
        links={str(k.id): int(k.household_cm_id) for k in links},
        additions={
            str(a.id): (int(a.household_cm_id), int(a.person_cm_id or 0), int(a.session_cm_id or 0)) for a in additions
        },
    )


@dataclass(frozen=True)
class LogEntry:
    id: str
    entity: str
    entity_id: str
    action: str
    actor: str
    reason: str
    operation_id: str
    created: datetime


@dataclass(frozen=True)
class Operation:
    operation_id: str
    at: datetime
    actor: str
    kind: HistoryKind
    reason: str
    entries: tuple[LogEntry, ...]


def entry_of(record: Any) -> LogEntry | None:
    """One log row; a row with no created time has no place in the order and is left out."""
    created = parse_pb_datetime(getattr(record, "created", None))
    if created is None:
        return None
    return LogEntry(
        id=str(record.id),
        entity=str(record.entity),
        entity_id=str(record.entity_id),
        action=str(record.action),
        actor=str(getattr(record, "actor", "") or ""),
        reason=str(getattr(record, "reason", "") or ""),
        operation_id=str(getattr(record, "operation_id", "") or record.id),
        created=created,
    )


def _positive_int(value: Any) -> int:
    return value if isinstance(value, int) and not isinstance(value, bool) and value > 0 else 0


def _placement_camper(
    found: Subject | None, before: Mapping[str, Any] | None, after: Mapping[str, Any] | None
) -> Subject | None:
    """A camper's grant placement is about that camper: the register row it recorded names the camper, the session and
    the requests it sits on. None for a household-level placement (no camper), which stays about the family."""
    for snapshot in (after, before):
        placement = (snapshot or {}).get("placement")
        if not isinstance(placement, Mapping):
            continue
        person = _positive_int(placement.get("person_cm_id"))
        household = _positive_int(placement.get("household_cm_id")) or (found.household_cm_id if found else 0)
        if person == 0 or household == 0:
            return None
        requests = placement.get("requests")
        first = requests[0] if isinstance(requests, list) and requests and isinstance(requests[0], Mapping) else {}
        request_id = first.get("request_id")
        return Subject(
            household,
            person,
            request_id if isinstance(request_id, str) else "",
            _positive_int(placement.get("session_cm_id")),
        )
    return None


def row_subject(
    entry: LogEntry, subjects: Subjects, before: Mapping[str, Any] | None, after: Mapping[str, Any] | None
) -> Subject | None:
    """Who one row is about. A grant placement for a camper is about that camper, request and session, as its
    recorded placement names them. Otherwise what its id names, else the household the row itself recorded (a
    ledger line's placement, `ledger:<txn>`), family-level. A rules row is about no one, whatever it recorded. The
    opened line and the list's name search both ask here, so they agree."""
    if ENTITY_KINDS.get(entry.entity) == "rules":
        return None
    found = subjects.of(entry.entity, entry.entity_id)
    if entry.entity == AID_GRANT_PLACEMENTS:
        camper = _placement_camper(found, before, after)
        if camper is not None:
            return camper
    if found is not None:
        return found
    for snapshot in (after, before):
        value = (snapshot or {}).get("household_cm_id")
        if isinstance(value, int) and not isinstance(value, bool) and value > 0:
            return Subject(value, 0, "")
    return None


# --- What an operation adds up to, as recorded (back-end ask H1) ---------------------------------------------------

# The rows whose recorded `after` History reads: a line's figures (decisions carry `amount`) and an approval's effect.
AMOUNT_ENTITIES: Final[tuple[str, ...]] = (AID_DECISIONS, RULES_EFFECT_ENTITY)
# A decision's logged action -> the basis its `amount` is (Note 6: D49, D20/D74, D80/D130). Never added across bases.
# `match_post` is a late match's own Posted tick, added to the round's lock. `lower` records the round's new total, not
# an addition, so it is in no sum.
_AMOUNT_BASIS: Final[Mapping[str, str]] = {
    "post": "locked",
    "match_post": "locked",
    "award": "round3_entered",
    "ask": "asked",
}
_ZERO: Final = Decimal(0)


@dataclass(frozen=True)
class Figures:
    requests: int
    families: int
    locked: Decimal | None
    round3_entered: Decimal | None
    asked: Decimal | None


def _amount(after: Mapping[str, Any] | None) -> Decimal | None:
    value = (after or {}).get("amount")
    if value is None or isinstance(value, bool):
        return None
    try:
        amount = Decimal(str(value))
    except ArithmeticError:  # decimal.InvalidOperation: a recorded amount that is no number adds nothing
        return None
    return amount if amount.is_finite() else None


def shown_action(entry: LogEntry, after: Mapping[str, Any] | None) -> str:
    """The action the screen words: the logged one, except where one logged code covers different acts and the row's
    recorded `after` says which. A decision's `award` is a Round 3 amount, a loaded Round 1 or 2 amount
    ("award_round_1"), or an award type's mark, which carries no amount ("award_type"); a `match` of 0 takes the match
    off ("match_removed"). The list line and the opened row both ask here, so they agree."""
    if entry.entity != AID_DECISIONS or after is None:
        return entry.action
    if entry.action == "match" and _amount(after) == 0:
        return "match_removed"
    if entry.action != "award":
        return entry.action
    if after.get("decision_type") and not _amount(after):
        return "award_type"
    return f"award_round_{after['round']}" if after.get("round") in (1, 2) else entry.action


def figures(op: Operation, subjects: Subjects, recorded: Mapping[str, Mapping[str, Any] | None]) -> Figures:
    """Counted and summed from the operation's rows as recorded (D49: never recomputed). `recorded` holds the `after`
    of its money rows by log row id; a row it lacks adds no money. Requests and families come from the rows' ids
    alone, so the list and the opened line count the same. A grant placement's camper and request, which its opened
    line names from the placement it recorded, are not counted here."""
    about = [s for e in op.entries if (s := subjects.of(e.entity, e.entity_id)) is not None]
    sums: dict[str, Decimal] = {}
    for e in op.entries:
        after = recorded.get(e.id) or {}
        basis = _AMOUNT_BASIS.get(e.action) if e.entity == AID_DECISIONS else None
        if basis == "round3_entered" and (after.get("round") != 3 or after.get("decision_type")):
            basis = None  # only a staff Round 3 amount is "entered for Round 3"; anything else adds no money
        amount = _amount(after) if basis is not None else None
        if basis is not None and amount is not None:
            sums[basis] = sums.get(basis, _ZERO) + amount
    return Figures(
        requests=len({s.request_id for s in about if s.request_id}),
        families=len({s.household_cm_id for s in about}),
        locked=sums.get("locked"),
        round3_entered=sums.get("round3_entered"),
        asked=sums.get("asked"),
    )


def _count(n: int, one: str, many: str) -> str:
    return f"{n:,} {one if n == 1 else many}"


def summary_words(f: Figures) -> str:
    """D49's one-line summary: "7 requests · 6 families · $9,840 locked". The action word stays the screen's."""
    parts = []
    if f.requests:
        parts.append(_count(f.requests, "request", "requests"))
    if f.families:
        parts.append(_count(f.families, "family", "families"))
    if f.locked is not None:
        parts.append(f"{whole_dollars(f.locked)} locked")
    if f.round3_entered is not None:
        parts.append(f"{whole_dollars(f.round3_entered)} entered for Round 3")
    if f.asked is not None:
        parts.append(f"{whole_dollars(f.asked)} asked")
    return " · ".join(parts)


def effect_out(after: Mapping[str, Any] | None) -> HistoryEffectOut | None:
    """An approval's recorded effect row; None when it is malformed (History shows no effect rather than fail). An older
    row's "flagged" count is ignored (owner 2026-10-05: no sent offer is flagged)."""
    values = {key: (after or {}).get(key) for key in ("from_version", "to_version", "repriced")}
    if not all(isinstance(v, int) and not isinstance(v, bool) and v >= 0 for v in values.values()):
        return None
    return HistoryEffectOut(
        from_version=values["from_version"] or None,
        to_version=values["to_version"] or None,
        repriced=int(values["repriced"] or 0),
    )


def effect_words(effect: HistoryEffectOut | None) -> str:
    if effect is None:
        return ""
    if effect.to_version is None:
        return "no approved rules price the season yet: nothing re-priced"
    if effect.to_version == effect.from_version:
        return f"v{effect.to_version} still prices the season: nothing re-priced"
    if effect.repriced == 0:
        return f"v{effect.to_version} now prices the season: nothing re-priced"
    repriced = _count(effect.repriced, "unsent request", "unsent requests")
    return f"v{effect.to_version} now prices the season · {repriced} re-priced"


def _money_or_none(value: Decimal | None) -> float | None:
    return money(value) if value is not None else None


def figures_out(f: Figures) -> HistoryFiguresOut:
    return HistoryFiguresOut(
        requests=f.requests,
        families=f.families,
        locked=_money_or_none(f.locked),
        round3_entered=_money_or_none(f.round3_entered),
        asked=_money_or_none(f.asked),
    )


def name_text(
    op: Operation,
    subjects: Subjects,
    households: Mapping[int, str],
    persons: Mapping[int, str],
    recorded: Mapping[str, Mapping[str, Any] | None] | None = None,
) -> str:
    """The family and camper names an operation's rows are about: what `q` matches besides the log's own text (H2).
    From `op.entries`, so a row for_reader stripped adds no name. `recorded` holds the placement rows' recorded
    `after` by log row id, so a placement is about whom its opened line names (row_subject)."""
    found = _found(op, subjects, recorded or {})
    names = {households.get(s.household_cm_id, "") for s in found}
    names |= {persons.get(s.person_cm_id, "") for s in found if s.person_cm_id}
    return " | ".join(sorted(n for n in names if n))


def _found(op: Operation, subjects: Subjects, recorded: Mapping[str, Mapping[str, Any] | None]) -> list[Subject]:
    return [s for e in op.entries if (s := row_subject(e, subjects, None, recorded.get(e.id))) is not None]


def _household_of(subject: Subject | None) -> int | None:
    return subject.household_cm_id if subject is not None else None


def _request_of(subject: Subject | None) -> str | None:
    return (subject.request_id or None) if subject is not None else None


def _session_of(subject: Subject | None) -> int | None:
    return (subject.session_cm_id or None) if subject is not None else None


def _name_of(subject: Subject | None, households: Mapping[int, str]) -> str | None:
    return households.get(subject.household_cm_id) if subject is not None else None


def _camper_of(subject: Subject | None, persons: Mapping[int, str]) -> str | None:
    return persons.get(subject.person_cm_id) if subject is not None and subject.person_cm_id else None


def parent_of(
    entry: LogEntry, before: Mapping[str, Any] | None, after: Mapping[str, Any] | None
) -> tuple[int, int] | None:
    """The version a created rules version was copied from (H4): a create's row has no `before` and records the
    whole new version, `parent_year`/`parent_version` included (0 for a season's first version: no parent)."""
    if entry.entity != AID_RULES or before is not None or after is None:
        return None
    year, version = after.get("parent_year"), after.get("parent_version")
    if not isinstance(year, int) or not isinstance(version, int) or year <= 0 or version <= 0:
        return None
    return year, version


def _rules_state(document: Any, section_status: Any) -> dict[str, Any]:
    """The part of a rules version a diff compares, as today's rules model dumps it, so a field added to the model
    since either side was written never reads as a change. Raw when it no longer parses."""
    try:
        return {
            "document": AidRules.model_validate(document or {}).model_dump(mode="json"),
            "section_status": status_to_json(status_from_json(section_status)),
        }
    except ValueError, TypeError, KeyError, SectionStatusMissingError:
        return {"document": document, "section_status": section_status}


def _kind(entries: tuple[LogEntry, ...]) -> HistoryKind:
    if any(e.actor == INTAKE_ACTOR for e in entries):
        return "intake"
    kinds = {ENTITY_KINDS.get(e.entity, "money") for e in entries}
    # A round's first Posted tick locks rules sections in the same operation: only a rules-only operation is rules.
    return next(k for k in _PRIORITY if k in (kinds - {"rules"} or kinds))


def _is_rules_row(entry: LogEntry) -> bool:
    return ENTITY_KINDS.get(entry.entity, "money") == "rules"


def for_reader(op: Operation, *, rules: bool) -> Operation | None:
    """What this reader may see of an operation: all of it with rules; without, the rows minus the rules rows, and
    None when nothing else is left (a rules-only operation)."""
    if rules:
        return op
    kept = tuple(e for e in op.entries if not _is_rules_row(e))
    if not kept:
        return None
    if len(kept) == len(op.entries):
        return op
    return replace(op, entries=kept, reason=next((e.reason for e in kept if e.reason), ""))


def operations(entries: Iterable[LogEntry]) -> list[Operation]:
    """The rows grouped by operation, scenario rows left out, newest first (by its last row, then id)."""
    grouped: dict[str, list[LogEntry]] = {}
    for entry in entries:
        if entry.entity not in NOT_IN_HISTORY:
            grouped.setdefault(entry.operation_id, []).append(entry)
    out = []
    for operation_id, rows in grouped.items():
        ordered = tuple(sorted(rows, key=lambda e: (e.created, e.id)))
        out.append(
            Operation(
                operation_id=operation_id,
                at=ordered[-1].created,
                actor=ordered[0].actor,
                kind=_kind(ordered),
                reason=next((e.reason for e in ordered if e.reason), ""),
                entries=ordered,
            )
        )
    return sorted(out, key=lambda o: (o.at, o.operation_id), reverse=True)


@dataclass(frozen=True)
class HistoryFilter:
    kinds: frozenset[HistoryKind] = frozenset()
    actor: str | None = None
    since: date | None = None
    until: date | None = None
    text: str = ""
    include_intake: bool = False
    rules: bool = False  # the reader holds financial_aid.rules


def visible(op: Operation, f: HistoryFilter, names: Mapping[str, str] | None = None) -> bool:
    if op.kind == "rules" and not f.rules:
        return False
    if op.kind == "intake" and not f.include_intake and "intake" not in f.kinds:
        return False
    if f.kinds and op.kind not in f.kinds:
        return False
    if f.actor is not None and op.actor != f.actor:
        return False
    day = camp_date(op.at)
    if (f.since is not None and day < f.since) or (f.until is not None and day > f.until):
        return False
    needle = f.text.strip().lower()
    if needle:
        hay = " ".join(f"{e.reason} {e.actor} {e.entity_id} {e.entity}" for e in op.entries).lower()
        named = (names or {}).get(op.operation_id, "").lower()
        if needle not in hay and needle not in named:
            return False
    return True


def kind_counts(ops: Sequence[Operation], f: HistoryFilter, names: Mapping[str, str]) -> list[HistoryKindCountOut]:
    """Each chip this reader has (H5), counted as the list would total with that chip alone picked: the same gates
    (`for_reader` already applied to `ops`, then `visible`), every other filter kept. Rules only with rules."""
    return [
        HistoryKindCountOut(
            kind=k, operations=sum(1 for o in ops if visible(o, replace(f, kinds=frozenset({k})), names))
        )
        for k in CHIP_KINDS
        if k != "rules" or f.rules
    ]


def _rules_parts(op: Operation) -> tuple[list[int], list[str]]:
    versions: set[int] = set()
    sections: set[str] = set()
    for e in op.entries:
        if e.entity != AID_RULES:
            continue
        parts = e.entity_id.split(":")  # "year:version" or "year:version:section" (_entity_id in the rules service)
        if len(parts) >= 2 and parts[1].isdigit():
            versions.add(int(parts[1]))
        if len(parts) == 3:
            sections.add(parts[2])
    return sorted(versions), sorted(sections)


def operation_out(
    op: Operation,
    subjects: Subjects = NO_SUBJECTS,
    recorded: Mapping[str, Mapping[str, Any] | None] | None = None,
) -> HistoryOperationOut:
    shown = [e for e in op.entries if e.entity != RULES_EFFECT_ENTITY]  # the effect is a read-out, not a record write
    counts = Counter((e.entity, shown_action(e, (recorded or {}).get(e.id))) for e in shown)
    versions, sections = _rules_parts(op)
    found = figures(op, subjects, recorded or {})
    effect_rows = [e for e in op.entries if e.entity == RULES_EFFECT_ENTITY]
    effect = effect_out((recorded or {}).get(effect_rows[-1].id)) if effect_rows else None
    return HistoryOperationOut(
        operation_id=op.operation_id,
        at=op.at,
        actor=op.actor,
        kind=op.kind,
        reason=op.reason,
        rows=len(shown),
        counts=[HistoryCountOut(entity=e, action=a, rows=n) for (e, a), n in sorted(counts.items())],
        rules_versions=versions,
        rules_sections=sections,
        summary=" · ".join(part for part in (summary_words(found), effect_words(effect)) if part),
        figures=figures_out(found),
        effect=effect,
    )


# --- The Round a grant placement counts in, as of when it was placed (owner 2026-10-10, option B) --------------------


def logged_placement(entry: LogEntry, after: Mapping[str, Any] | None) -> RegisterRow | None:
    """The register row a `place` row recorded, when it sits on a request; None for a remove, a placement on no
    request, or one that no longer reads back as a register row (History shows no round rather than fail)."""
    if entry.entity != AID_GRANT_PLACEMENTS or entry.action != "place":
        return None
    placement = (after or {}).get("placement")
    if not isinstance(placement, Mapping):
        return None
    try:
        row = register_row(placement)
    except ValueError:  # pydantic's ValidationError is a ValueError
        return None
    return row if row.requests else None


def placement_counts_in(
    row: RegisterRow,
    at: datetime,
    subjects: Subjects,
    events: Sequence[DecisionEvent],
    sessions: Mapping[int, SessionRow],
    rules: AidRules | None,
) -> list[HistoryCountsInOut]:
    """Each share's round as of `at`: the Register's rule (offset_as_of) on the decisions recorded by then, under the
    rules that priced the season then and the program they give the request's session. A request this season no
    longer holds, or one with no session, has no program: "not_priced"."""
    out = []
    for share in row.requests:
        found = subjects.requests.get(share.request_id)
        session = found[2] if found is not None else 0
        program = session_program_key(session, sessions, rules) if rules is not None and session > 0 else None
        offset = offset_as_of(row, share, at, events=events, program_key=program, rules=rules)
        out.append(HistoryCountsInOut(request_id=share.request_id, offsets=offset.offsets, round=offset.round))
    return out


class HistoryNotFoundError(FinancialAidError):
    """No such operation this season, or none this reader may see (a rules operation without rules)."""


class HistoryReads(Protocol):
    async def fetch_season_log(self, year: int) -> list[Any]: ...
    async def fetch_operation(self, year: int, operation_id: str) -> list[Any]: ...
    async def fetch_subject_records(self, year: int) -> tuple[list[Any], ...]: ...
    async def fetch_recorded(
        self, year: int, operation_ids: Collection[str], entities: Collection[str]
    ) -> list[Any]: ...
    async def fetch_names(
        self, year: int, households: Collection[int], persons: Collection[int]
    ) -> tuple[dict[int, str], dict[int, str]]: ...
    async def fetch_rules_version(self, year: int, version: int) -> Any | None: ...
    async def fetch_decision_events(self, year: int, request_ids: Collection[str]) -> list[DecisionEvent]: ...
    async def fetch_sessions(self, year: int) -> list[SessionRow]: ...
    async def fetch_pricing_rules_at(self, year: int, ats: Collection[datetime]) -> dict[datetime, AidRules | None]: ...


class SeasonHistoryService:
    def __init__(self, reads: HistoryReads) -> None:
        self._reads = reads

    async def page(self, year: int, f: HistoryFilter, *, page: int, per_page: int) -> HistoryPageOut:
        records, subject_records = await asyncio.gather(
            self._reads.fetch_season_log(year), self._reads.fetch_subject_records(year)
        )
        subjects = subjects_from(*subject_records)
        all_ops = operations(e for r in records if (e := entry_of(r)) is not None)
        ops = [seen for o in all_ops if (seen := for_reader(o, rules=f.rules)) is not None]
        readable = [o for o in ops if visible(o, HistoryFilter(rules=f.rules, include_intake=True))]
        names = await self._names_for_search(year, ops, f, subjects)
        shown = [o for o in ops if visible(o, f, names)]
        start = (page - 1) * per_page
        window = shown[start : start + per_page]
        recorded = await self._recorded(year, window)
        return HistoryPageOut(
            year=year,
            page=page,
            per_page=per_page,
            total=len(shown),
            operations=[operation_out(o, subjects, recorded) for o in window],
            actors=sorted({o.actor for o in readable if o.kind != "intake"}),
            kind_counts=kind_counts(ops, f, names),
        )

    async def _recorded(self, year: int, ops: Sequence[Operation]) -> dict[str, dict[str, Any] | None]:
        """The page's money rows' recorded `after`, by log row id: one chunked read for the page (H1), and none when
        no line on it carries a money row."""
        ids = [o.operation_id for o in ops if any(e.entity in AMOUNT_ENTITIES for e in o.entries)]
        if not ids:
            return {}
        rows = await self._reads.fetch_recorded(year, ids, AMOUNT_ENTITIES)
        wanted = {e.id for o in ops for e in o.entries}
        return {str(r.id): log_detail(getattr(r, "after", None)) for r in rows if str(r.id) in wanted}

    async def _names_for_search(
        self, year: int, ops: Sequence[Operation], f: HistoryFilter, subjects: Subjects
    ) -> dict[str, str]:
        """`q` matches family and camper names too (H2). Only when there is a `q`, only for the reader's operations
        that every other filter keeps (any chip, or the picked ones), and in ONE batched name read, after at most ONE
        recorded read for the candidates' grant placements (whose camper is in their recorded placement)."""
        if not f.text.strip():
            return {}
        unfiltered = replace(f, text="")
        candidates = [o for o in ops if visible(o, unfiltered) or visible(o, replace(unfiltered, kinds=frozenset()))]
        placed = [o.operation_id for o in candidates if any(e.entity == AID_GRANT_PLACEMENTS for e in o.entries)]
        recorded: dict[str, dict[str, Any] | None] = {}
        if placed:
            rows = await self._reads.fetch_recorded(year, placed, (AID_GRANT_PLACEMENTS,))
            recorded = {str(r.id): log_detail(getattr(r, "after", None)) for r in rows}
        found = [s for o in candidates for s in _found(o, subjects, recorded)]
        if not found:
            return {}
        households, persons = await self._reads.fetch_names(
            year, {s.household_cm_id for s in found}, {s.person_cm_id for s in found if s.person_cm_id}
        )
        return {o.operation_id: name_text(o, subjects, households, persons, recorded) for o in candidates}

    async def _parents(
        self, details: Sequence[tuple[LogEntry, dict[str, Any] | None, dict[str, Any] | None]]
    ) -> dict[str, HistoryParentDiffOut]:
        """Each created version's diff against its parent as stored: one read per distinct parent (usually one).
        A superseded version is never saved, approved or locked again (_assert_latest; lock_writes writes only the
        latest), so the stored parent is the version the child was copied from."""
        wanted = {e.id: key for e, before, after in details if (key := parent_of(e, before, after)) is not None}
        keys = sorted(set(wanted.values()))
        stored = await asyncio.gather(*(self._reads.fetch_rules_version(y, v) for y, v in keys))
        parents = {key: record for key, record in zip(keys, stored, strict=True) if record is not None}
        out: dict[str, HistoryParentDiffOut] = {}
        for e, _, after in details:
            key = wanted.get(e.id)
            if key is None or key not in parents or after is None:
                continue
            record = parents[key]
            was = _rules_state(
                log_detail(getattr(record, "document", None)), log_detail(getattr(record, "section_status", None))
            )
            now = _rules_state(after.get("document"), after.get("section_status"))
            out[e.id] = HistoryParentDiffOut(
                year=key[0], version=key[1], changes=[field_change_out(c) for c in field_changes(was, now)]
            )
        return out

    async def _names(self, year: int, found: Sequence[Subject]) -> tuple[dict[int, str], dict[int, str]]:
        """One batched name read for an opened line's rows (H2); none when no row names a family."""
        if not found:
            return {}, {}
        return await self._reads.fetch_names(
            year, {s.household_cm_id for s in found}, {s.person_cm_id for s in found if s.person_cm_id}
        )

    async def _counts_in(
        self,
        year: int,
        details: Sequence[tuple[LogEntry, dict[str, Any] | None, dict[str, Any] | None]],
        subjects: Subjects,
    ) -> dict[str, list[HistoryCountsInOut]]:
        """Each placement row's shares and the round each counted in when placed. Only an opened line with a placement
        on a request pays for it: one read of its shares' requests' ticks, one of the sessions and one rules replay."""
        placed = [(e, row) for e, _, after in details if (row := logged_placement(e, after)) is not None]
        if not placed:
            return {}
        events, sessions, rules_at = await asyncio.gather(
            self._reads.fetch_decision_events(year, {s.request_id for _, row in placed for s in row.requests}),
            self._reads.fetch_sessions(year),
            self._reads.fetch_pricing_rules_at(year, {e.created for e, _ in placed}),
        )
        by_id = {s.cm_id: s for s in sessions}
        return {
            e.id: placement_counts_in(row, e.created, subjects, events, by_id, rules_at.get(e.created))
            for e, row in placed
        }

    async def operation(self, year: int, operation_id: str, *, rules: bool) -> HistoryOperationDetailOut:
        records, subject_records = await asyncio.gather(
            self._reads.fetch_operation(year, operation_id), self._reads.fetch_subject_records(year)
        )
        found = operations(e for r in records if (e := entry_of(r)) is not None)
        op = for_reader(found[0], rules=rules) if found else None
        if op is None:
            raise HistoryNotFoundError(f"no operation {operation_id} in {year}")
        subjects = subjects_from(*subject_records)
        by_id = {str(r.id): r for r in records}
        details = [
            (e, log_detail(getattr(by_id[e.id], "before", None)), log_detail(getattr(by_id[e.id], "after", None)))
            for e in op.entries
            if e.entity != RULES_EFFECT_ENTITY
        ]
        about = {e.id: row_subject(e, subjects, before, after) for e, before, after in details}
        households, persons = await self._names(year, [s for s in about.values() if s is not None])
        parents = await self._parents(details)
        counts_in = await self._counts_in(year, details, subjects)
        rows = [
            HistoryRowOut(
                at=e.created,
                entity=e.entity,
                entity_id=e.entity_id,
                action=shown_action(e, after),
                actor=e.actor,
                reason=e.reason,
                before=before,
                after=after,
                changes=[field_change_out(c) for c in field_changes(before, after)],
                household_cm_id=_household_of(about[e.id]),
                household_name=_name_of(about[e.id], households),
                camper_name=_camper_of(about[e.id], persons),
                against_parent=parents.get(e.id),
                request_id=_request_of(about[e.id]),
                session_cm_id=_session_of(about[e.id]),
                counts_in=counts_in.get(e.id),
            )
            for e, before, after in details
        ]
        whole = {
            e.id: log_detail(getattr(by_id[e.id], "after", None)) for e in op.entries if e.entity in AMOUNT_ENTITIES
        }
        return HistoryOperationDetailOut(year=year, operation=operation_out(op, subjects, whole), rows=rows)
