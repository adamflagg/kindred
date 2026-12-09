"""Mark Reviewed on a Form intake gap, and its undo (OD-19 gap rows; owner ruling 2026-12-08).

A gap is an enrolled session no request holds (financial_aid_form_intake's `gaps`). Staff who checked it and need no
request mark it reviewed: one aid_intake_gap_reviews row per (season, household, camper or 0, session), holding the
gap's fingerprint (financial_aid_form_intake's `gap_fingerprint`: the enrollment, the amount entered at registration
and the row's requests on the session). While the fingerprint is the gap's current one the gap leaves Needs a look and
Today's count; when the camper drops and re-enrolls, a new amount is entered, or a request is added on the session
(owner 2026-12-08: so add-then-remove brings the gap back), it needs a look again, and Mark Reviewed stamps the same row
with the new fingerprint.

Modelled on To place's Leave at family level (aid_flag_dispositions): the mark is a row, undo deletes it. Each call
is one aid_change_log operation through the store's commit (commit_aid_writes), whose listener clears the season
caches, Form intake's included. The log keys each write `<household>:<person>:<session>`, so Season › History names
the camper and session even after an undo has deleted the row. Taken under the season's intake lock, as casework's
writers are, so a mark is computed and written against one state of the season."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Final, Protocol

from api.constants.collections import AID_INTAKE_GAP_REVIEWS
from api.schemas.financial_aid_form_intake import IntakeGapReviewOut
from api.services.financial_aid_casework_service import CaseworkValidationError
from api.services.financial_aid_form_intake import FormIntakeService, FormIntakeStore
from api.services.financial_aid_intake_service import season_lock
from api.services.financial_aid_intake_types import GapReviewRecord
from bunking.financial_aid.change_log import AidOperationResult, AidWrite

ACTION_REVIEW_GAP: Final = "review_intake_gap"
ACTION_REOPEN_GAP: Final = "reopen_intake_gap"
REVIEW_REASON: Final = "Mark Reviewed: enrolled, no request needed"
REOPEN_REASON: Final = "Undo Mark Reviewed: enrolled, no request"


class GapReviewStore(FormIntakeStore, Protocol):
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


def gap_entity_id(household_cm_id: int, person_cm_id: int, session_cm_id: int) -> str:
    """The log's key for a gap's mark: the gap itself, so History reads who and which session with no record."""
    return f"{household_cm_id}:{person_cm_id}:{session_cm_id}"


def _snapshot(review: GapReviewRecord) -> dict[str, object]:
    return {
        "year": review.year,
        "household_cm_id": review.household_cm_id,
        "person_cm_id": review.person_cm_id,
        "session_cm_id": review.session_cm_id,
        "fingerprint": review.fingerprint,
        "actor": review.actor,
    }


def _unique(session_cm_ids: Sequence[int]) -> list[int]:
    return list(dict.fromkeys(session_cm_ids))


class IntakeGapReviewService:
    def __init__(self, store: GapReviewStore) -> None:
        self._store = store

    async def _marks(self, year: int, household_cm_id: int, person_cm_id: int) -> dict[int, GapReviewRecord]:
        return {
            r.session_cm_id: r
            for r in await self._store.fetch_intake_gap_reviews(year)
            if (r.household_cm_id, r.person_cm_id) == (household_cm_id, person_cm_id)
        }

    async def review(
        self, year: int, household_cm_id: int, person_cm_id: int, session_cm_ids: Sequence[int], actor: str
    ) -> IntakeGapReviewOut:
        """Mark Reviewed: each named session is one of the row's gaps now, or nothing is written. A gap already marked
        on its current facts is left alone (a second call writes nothing); one marked on older facts is stamped again."""
        sessions = _unique(session_cm_ids)
        async with season_lock(year):
            current = await FormIntakeService(self._store).gap_fingerprints(year, household_cm_id, person_cm_id)
            if household_cm_id <= 0 or current is None:
                raise CaseworkValidationError("Form intake lists no such row this season")
            if missing := [sid for sid in sessions if sid not in current]:
                raise CaseworkValidationError(
                    f"not an enrolled session with no request on this row: {', '.join(map(str, missing))}"
                )
            marks = await self._marks(year, household_cm_id, person_cm_id)
            writes: list[AidWrite] = []
            for sid in sessions:
                fingerprint = current[sid]
                mark = marks.get(sid)
                if mark is None:
                    data = {
                        "year": year,
                        "household_cm_id": household_cm_id,
                        "person_cm_id": person_cm_id,
                        "session_cm_id": sid,
                        "fingerprint": fingerprint,
                        "actor": actor,
                    }
                    writes.append(
                        AidWrite(
                            collection=AID_INTAKE_GAP_REVIEWS,
                            action="create",
                            year=year,
                            data=data,
                            log_action=ACTION_REVIEW_GAP,
                            entity_id=gap_entity_id(household_cm_id, person_cm_id, sid),
                        )
                    )
                elif mark.fingerprint != fingerprint:
                    writes.append(
                        AidWrite(
                            collection=AID_INTAKE_GAP_REVIEWS,
                            action="update",
                            year=year,
                            record_id=mark.id,
                            before=_snapshot(mark),
                            data={"fingerprint": fingerprint, "actor": actor},
                            log_action=ACTION_REVIEW_GAP,
                            entity_id=gap_entity_id(household_cm_id, person_cm_id, sid),
                        )
                    )
            return await self._commit(year, household_cm_id, person_cm_id, sessions, writes, actor, REVIEW_REASON)

    async def reopen(
        self, year: int, household_cm_id: int, person_cm_id: int, session_cm_ids: Sequence[int], actor: str
    ) -> IntakeGapReviewOut:
        """Undo Mark Reviewed: each named session's mark is deleted, so its gap needs a look again. A session with no
        mark is left alone (nothing to undo)."""
        sessions = _unique(session_cm_ids)
        async with season_lock(year):
            marks = await self._marks(year, household_cm_id, person_cm_id)
            writes = [
                AidWrite(
                    collection=AID_INTAKE_GAP_REVIEWS,
                    action="delete",
                    year=year,
                    record_id=marks[sid].id,
                    before=_snapshot(marks[sid]),
                    log_action=ACTION_REOPEN_GAP,
                    entity_id=gap_entity_id(household_cm_id, person_cm_id, sid),
                )
                for sid in sessions
                if sid in marks
            ]
            return await self._commit(year, household_cm_id, person_cm_id, sessions, writes, actor, REOPEN_REASON)

    async def _commit(
        self,
        year: int,
        household_cm_id: int,
        person_cm_id: int,
        sessions: list[int],
        writes: list[AidWrite],
        actor: str,
        reason: str,
    ) -> IntakeGapReviewOut:
        operation_id = ""
        if writes:
            operation_id = (await self._store.commit(writes, actor=actor, reason=reason)).operation_id
        return IntakeGapReviewOut(
            year=year,
            household_cm_id=household_cm_id,
            person_cm_id=person_cm_id,
            session_cm_ids=sessions,
            written=len(writes),
            operation_id=operation_id,
        )
