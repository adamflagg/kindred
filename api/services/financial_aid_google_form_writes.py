"""Staff's writes on adult aid form responses (adult-aid form design PR 2, §5; owner answers 2026-10-29).

  - Link…: the response is this person's, a person registered this season (any status intake reads: enrolled,
    applied, waitlisted, incomplete). match_status "staff" (PR 1's job never re-matches a staff row), linked_by /
    linked_at, and the person's own household as their registration names it. An ignored response can be Link…ed:
    that is how an Ignore is undone (owner Q3).
  - Ignore…: a test, a duplicate, someone not asking for aid, or other; a reason is required only for other. The
    kind, who and when are kept beside it.
  - Mark Reviewed (owner Q2): a request flagged form_changed_after_decision / form_response_deleted (GF-4) records
    the change staff reviewed, so the look stays cleared until a DIFFERENT change arrives. Nothing is applied.
  - link_candidates: Link…'s dialog, the only read of the respondent email (and the typed birthdate).

Every write is ONE aid_change_log operation (commit_aid_writes) with the actor and the reason, as casework's are.
aid_form_responses is locked (all five rules null): only this superuser client writes staff's fields, and the job
leaves a staff or ignored row's match alone. The caller rebuilds the season's intake afterwards.
"""

from __future__ import annotations

from collections.abc import Collection, Sequence
from dataclasses import replace
from datetime import UTC, datetime
from typing import Any, Final, Protocol

from api.constants.collections import AID_FORM_RESPONSES, AID_REQUESTS
from api.constants.filters import ACTIVE_ENROLLED_STATUS_ID
from api.schemas.financial_aid_form_intake import (
    FormChangeReviewedOut,
    FormResponseActionOut,
    LinkCandidateOut,
    LinkCandidatesOut,
    LinkRequestOut,
)
from api.services.financial_aid_calc_inputs import effective_ask
from api.services.financial_aid_casework_service import CaseworkNotFoundError, CaseworkValidationError
from api.services.financial_aid_form_intake import candidate_out, registration_status, sessions_out
from api.services.financial_aid_form_match import PersonEvidence, match_signals
from api.services.financial_aid_google_form import (
    FORM_CHANGE_FLAGS,
    FORM_PROGRAMS,
    MATCH_IGNORED,
    MATCH_STAFF,
    FormResponseRow,
    if_linked,
    is_form_request,
    response_session,
)
from api.services.financial_aid_intake_service import season_lock
from api.services.financial_aid_intake_types import (
    PROGRAM_ADULT_WEEKEND,
    PROGRAM_FAMILY_CAMP,
    STATUS_WITHDRAWN,
    AttendeeRow,
    CorrectionRecord,
    RequestRecord,
    SessionRow,
)
from api.services.financial_aid_session_resolver import FAMILY_ADULT, PROGRAM_SESSION_TYPES
from bunking.financial_aid.change_log import AidOperationResult, AidWrite

ACTION_LINK: Final = "link_form_response"
ACTION_IGNORE: Final = "ignore_form_response"
ACTION_REVIEW: Final = "review_form_change"
# The staff-owned fields a Link… or Ignore… writes (and logs as its `before`).
_STAFF_FIELDS: Final = (
    "match_status",
    "person_cm_id",
    "household_cm_id",
    "linked_by",
    "linked_at",
    "ignored_kind",
    "ignored_reason",
    "ignored_by",
    "ignored_at",
)


class FormResponseStore(Protocol):
    async def fetch_form_response(self, record_id: str) -> FormResponseRow | None: ...
    async def fetch_form_response_identity(self, record_id: str) -> tuple[str, str]: ...
    async def fetch_registered_attendees(self, year: int) -> list[AttendeeRow]: ...
    async def search_registration_people(self, year: int, query: str) -> list[Any]: ...
    async def fetch_sessions(self, year: int) -> list[SessionRow]: ...
    async def fetch_person_contacts(self, year: int, person_cm_ids: Sequence[int]) -> dict[int, PersonEvidence]: ...
    async def fetch_request(self, record_id: str) -> RequestRecord | None: ...
    async def fetch_form_response_rows(self, year: int) -> list[FormResponseRow]: ...
    async def fetch_requests(self, year: int, application_id: str | None = None) -> list[RequestRecord]: ...
    async def fetch_decided_request_ids(self, year: int) -> frozenset[str]: ...
    async def fetch_corrections(self, year: int, application_id: str | None) -> list[CorrectionRecord]: ...
    async def fetch_names(
        self, year: int, household_cm_ids: Collection[int], person_cm_ids: Collection[int]
    ) -> tuple[dict[int, str], dict[int, str]]: ...
    async def commit(
        self,
        writes: Sequence[AidWrite],
        *,
        actor: str,
        operation_id: str | None = None,
        reason: str | None = None,
        require_reason: bool = False,
        allow_chunking: bool = False,
    ) -> AidOperationResult: ...


IGNORE_OTHER: Final = "other"
IGNORE_KINDS: Final = frozenset({"test", "duplicate", "not_asking", IGNORE_OTHER})
CANDIDATES_MAX: Final = 25
# A registration that belongs to a program's weekends: its sessions, and Family Camp's Adult Reg ones.
_WEEKEND_TYPES: Final = {
    PROGRAM_FAMILY_CAMP: PROGRAM_SESSION_TYPES[PROGRAM_FAMILY_CAMP] | {FAMILY_ADULT},
    PROGRAM_ADULT_WEEKEND: PROGRAM_SESSION_TYPES[PROGRAM_ADULT_WEEKEND],
}


def _now() -> str:
    """A PocketBase date as PocketBase writes one."""
    at = datetime.now(UTC)
    return at.strftime("%Y-%m-%d %H:%M:%S.") + f"{at.microsecond // 1000:03d}Z"


def _staff_fields(row: FormResponseRow) -> dict[str, Any]:
    return {name: getattr(row, name) for name in _STAFF_FIELDS}


def _action_out(row: FormResponseRow, fields: dict[str, Any]) -> FormResponseActionOut:
    merged = {**_staff_fields(row), **fields}
    return FormResponseActionOut(id=row.id, response_id=row.response_id, **merged)


def _shown_sessions(
    row: FormResponseRow, registrations: Sequence[AttendeeRow], sessions: Sequence[SessionRow]
) -> list[int]:
    """A found person's sessions, the one to show first: those of the response's own kind of weekend when they have
    any (else whatever they are registered for), enrolled ones first."""
    kinds = _WEEKEND_TYPES.get(row.program_key, frozenset())
    of_kind = {s.cm_id for s in sessions if s.session_type in kinds}
    mine = [a for a in registrations if a.session_cm_id in of_kind] or list(registrations)
    ordered = sorted(mine, key=lambda a: (a.status_id != ACTIVE_ENROLLED_STATUS_ID, a.session_cm_id))
    return list(dict.fromkeys(a.session_cm_id for a in ordered))


def _request_sessions(
    row: FormResponseRow, registrations: Sequence[AttendeeRow], sessions: Sequence[SessionRow]
) -> list[int]:
    """Where intake would put the response's request were it linked to them (LinkCandidateOut.request_session_cm_ids),
    by the build's own rule."""
    if row.program_key not in FORM_PROGRAMS:
        return []
    enrolled = frozenset(a.session_cm_id for a in registrations if a.status_id == ACTIVE_ENROLLED_STATUS_ID)
    found = response_session(
        row.year, row.program_key, row.program_choice, row.weekend_session_cm_id, sessions, enrolled
    )
    return [found.session_cm_id] if found.session_cm_id else list(found.candidates)


class FormResponseCaseworkService:
    def __init__(self, store: FormResponseStore) -> None:
        self._store = store

    async def _require(self, year: int, record_id: str) -> FormResponseRow:
        row = await self._store.fetch_form_response(record_id)
        if row is None or row.year != year:
            raise CaseworkNotFoundError("no such adult aid form response this season")
        return row

    async def _write(
        self, row: FormResponseRow, fields: dict[str, Any], action: str, *, actor: str, reason: str, required: bool
    ) -> None:
        before = _staff_fields(row)
        changed = {k: v for k, v in fields.items() if before.get(k) != v}
        if not changed:
            return
        await self._store.commit(
            [
                AidWrite(
                    collection=AID_FORM_RESPONSES,
                    action="update",
                    year=row.year,
                    record_id=row.id,
                    before={k: before[k] for k in changed},
                    data=changed,
                    log_action=action,
                )
            ],
            actor=actor,
            reason=reason,
            require_reason=required,
        )

    async def link(
        self, year: int, record_id: str, person_cm_id: int, reason: str, actor: str
    ) -> FormResponseActionOut:
        # Read, check and write inside the season's lock, as review_form_change does: a second Link… or Ignore… on the
        # response starts from the first's fields, and a running build has either all of a link or none of it.
        async with season_lock(year):
            return await self._link(year, record_id, person_cm_id, reason, actor)

    async def _link(
        self, year: int, record_id: str, person_cm_id: int, reason: str, actor: str
    ) -> FormResponseActionOut:
        row = await self._require(year, record_id)
        if row.program_key not in FORM_PROGRAMS:
            # It would make no request whoever it is linked to; Ignore… clears it from Responses to link.
            raise CaseworkValidationError("that response names no Family Camp or adult weekend program")
        registered = [a for a in await self._store.fetch_registered_attendees(year) if a.person_cm_id == person_cm_id]
        if not registered:
            raise CaseworkValidationError(f"that person is not registered for a {year} session")
        households = sorted({a.household_cm_id for a in registered if a.household_cm_id > 0})
        if not households:
            raise CaseworkValidationError("that person's registration names no household")
        fields = {
            "match_status": MATCH_STAFF,
            "person_cm_id": int(person_cm_id),
            "household_cm_id": households[0],
            "linked_by": actor,
            "linked_at": _now(),
            "ignored_kind": "",
            "ignored_reason": "",
            "ignored_by": "",
            "ignored_at": "",
        }
        await self._write(row, fields, ACTION_LINK, actor=actor, reason=reason.strip(), required=False)
        return _action_out(row, fields)

    async def _touched(
        self,
        row: FormResponseRow,
        candidates: Sequence[LinkCandidateOut],
        sessions: Sequence[SessionRow],
        attendees: Sequence[AttendeeRow],
    ) -> dict[int, LinkRequestOut]:
        """Per candidate with a request linking would touch, what it does to it (if_linked). The decisions, the other
        forms and the corrections are read only when one of them has a request at all: most have none."""
        people = {c.person_cm_id for c in candidates}
        requests = [
            r
            for r in await self._store.fetch_requests(row.year)
            if r.person_cm_id in people and r.status != STATUS_WITHDRAWN
        ]
        if not requests:
            return {}
        responses = await self._store.fetch_form_response_rows(row.year)
        decided = await self._store.fetch_decided_request_ids(row.year)
        corrections = await self._store.fetch_corrections(row.year, None)

        def ask_of(request: RequestRecord) -> float | None:
            effective = effective_ask(request, corrections).effective
            return float(effective) if effective else None

        out: dict[int, LinkRequestOut] = {}
        for c in candidates:
            found = if_linked(row, c.person_cm_id, c.household_cm_id, responses, requests, decided, sessions, attendees)
            if found is None:
                continue
            request, outcome = found
            after = replace(request, ask=row.ask) if outcome == "repriced" else request
            out[c.person_cm_id] = LinkRequestOut(
                session_cm_id=request.session_cm_id, ask=ask_of(request), ask_after=ask_of(after), if_linked=outcome
            )
        return out

    async def ignore(self, year: int, record_id: str, kind: str, reason: str, actor: str) -> FormResponseActionOut:
        """Ignore…: a test, a duplicate, someone not asking for aid, or (with a reason) something else."""
        if kind not in IGNORE_KINDS:
            raise CaseworkValidationError(f"unknown ignore kind {kind!r}")
        if kind == IGNORE_OTHER and not reason.strip():
            raise CaseworkValidationError("a reason is required to ignore a response as other")
        async with season_lock(year):
            row = await self._require(year, record_id)
            fields = {
                "match_status": MATCH_IGNORED,
                "ignored_kind": kind,
                "ignored_reason": reason.strip(),
                "ignored_by": actor,
                "ignored_at": _now(),
            }
            logged = reason.strip() or f"Ignored: {kind}"
            await self._write(row, fields, ACTION_IGNORE, actor=actor, reason=logged, required=True)
        return _action_out(row, fields)

    async def link_candidates(self, year: int, record_id: str, query: str = "") -> LinkCandidatesOut:
        """Link…'s dialog: the response's evidence and its candidates, or with `query` the season's registered people
        a search by CampMinder id, birthdate or name finds, in the same shape. The matcher never scored those, so
        their clues are read here and their birthdate and email stay on the server."""
        row = await self._require(year, record_id)
        email, birthdate = await self._store.fetch_form_response_identity(record_id)
        attendees = await self._store.fetch_registered_attendees(year)
        sessions = await self._store.fetch_sessions(year)
        registered: dict[int, list[AttendeeRow]] = {}
        for a in attendees:
            registered.setdefault(a.person_cm_id, []).append(a)
        searched = bool(query.strip())
        if searched:
            found = await self._store.search_registration_people(year, query)
            candidates = [
                LinkCandidateOut(
                    person_cm_id=int(p.cm_id),
                    household_cm_id=int(getattr(p, "household_id", 0) or 0),
                    session_cm_ids=_shown_sessions(row, registered[int(p.cm_id)], sessions),
                )
                for p in found
                if int(getattr(p, "cm_id", 0) or 0) in registered
            ][:CANDIDATES_MAX]
        else:
            candidates = [LinkCandidateOut(**candidate_out(c).model_dump()) for c in row.match_candidates]
        people = [c.person_cm_id for c in candidates]
        households, names = await self._store.fetch_names(
            year, {c.household_cm_id for c in candidates if c.household_cm_id > 0}, set(people)
        )
        contacts = await self._store.fetch_person_contacts(year, people)
        touched = await self._touched(row, candidates, sessions, attendees)

        def evidence(c: LinkCandidateOut) -> dict[str, Any]:
            person = contacts.get(c.person_cm_id)
            if person is None:
                return {}
            if searched:
                return {"signals": match_signals(row.name_typed, birthdate, email, person)}
            return {"birthdate": person.birthdate, "email": person.emails[0] if person.emails else ""}

        named = [
            c.model_copy(
                update={
                    "camper_name": names.get(c.person_cm_id, ""),
                    "household_label": households.get(c.household_cm_id, ""),
                    "registration_status": registration_status(registered.get(c.person_cm_id, []), c.session_cm_ids),
                    "request_session_cm_ids": _request_sessions(row, registered.get(c.person_cm_id, []), sessions),
                    "request": touched.get(c.person_cm_id),
                    **evidence(c),
                }
            )
            for c in candidates
        ]
        return LinkCandidatesOut(
            id=row.id,
            response_id=row.response_id,
            respondent_email=email,
            name_typed=row.name_typed,
            birthdate_typed=birthdate,
            program_choice=row.program_choice,
            candidates=named,
            sessions=sessions_out(
                {s.cm_id: s for s in sessions},
                {
                    sid
                    for c in named
                    for sid in (
                        *c.session_cm_ids,
                        *c.request_session_cm_ids,
                        *([c.request.session_cm_id] if c.request is not None else []),
                    )
                    if sid > 0
                },
            ),
        )

    async def review_form_change(self, year: int, request_id: str, actor: str) -> FormChangeReviewedOut:
        # It rewrites the request's flags, which intake's build plans and writes too: take the build's season_lock
        # and read the request inside it, as casework's writers do, so neither commits over the other.
        async with season_lock(year):
            return await self._review_form_change(year, request_id, actor)

    async def _review_form_change(self, year: int, request_id: str, actor: str) -> FormChangeReviewedOut:
        request = await self._store.fetch_request(request_id)
        if request is None or request.year != year or not is_form_request(request):
            raise CaseworkNotFoundError("no such adult aid form request this season")
        flags = [dict(f) for f in request.flags]
        found = [f for f in flags if f.get("code") in FORM_CHANGE_FLAGS]
        if not found:
            raise CaseworkValidationError("nothing on this request changed after its decision")
        fingerprint = str(dict(found[0].get("detail") or {}).get("fingerprint") or "")
        at = _now()
        data = {
            "form_change_reviewed": fingerprint,
            "form_change_reviewed_by": actor,
            "form_change_reviewed_at": at,
            # The look leaves now; intake's next build keeps it off while the change is this one.
            "flags": [f for f in flags if f.get("code") not in FORM_CHANGE_FLAGS],
        }
        await self._store.commit(
            [
                AidWrite(
                    collection=AID_REQUESTS,
                    action="update",
                    year=year,
                    record_id=request.id,
                    before={
                        "form_change_reviewed": request.form_change_reviewed,
                        "form_change_reviewed_by": request.form_change_reviewed_by,
                        "form_change_reviewed_at": request.form_change_reviewed_at,
                        "flags": flags,
                    },
                    data=data,
                    log_action=ACTION_REVIEW,
                )
            ],
            actor=actor,
            reason="Mark Reviewed: the adult aid form changed after a decision",
        )
        return FormChangeReviewedOut(request_id=request.id, reviewed_by=actor, reviewed_at=at)
