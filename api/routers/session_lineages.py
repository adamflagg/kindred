"""The session lineage explorer: what it shows, and what one edit would write (docs/reference/session-lineages.md).

Neither endpoint writes. The page sends a plan's rows to PocketBase's edit route (pocketbase/lineage/edit.go), which
checks them and saves them.

Both read SQLite directly, whatever METRICS_SQL_ENABLED says. The edit route compares each row's `updated`, and the
table's newest one, as text; PocketBase's Python client cuts the milliseconds off, so a plan read through it would name
versions that never match and every save would be refused. Neither is cached: a plan made from old rows is refused too,
and the page must show an edit as soon as it is saved. Both run on a metrics thread: the reads block.
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException

from api.schemas.session_lineages import LineagePlanRequest, LineagePlanResponse, SessionLineageExplorerResponse
from api.services.metrics_sql_connection import run_in_metrics_thread
from api.services.metrics_sql_repository import MetricsSQLRepository
from api.services.session_lineage_explorer import explorer_payload, plan_response
from api.utils.pb_error import PocketBaseRoute
from bunking.auth_middleware import AuthUser
from bunking.rbac.dependencies import require_any_permission
from bunking.rbac.permissions import Permission
from bunking.session_lineage_edits import EditRefused, EditRequest, StoredRow, plan_edit, stored_rows_from_records

router = APIRouter(prefix="/api/session-lineages", tags=["session-lineages"], route_class=PocketBaseRoute)


async def _read() -> tuple[list[StoredRow], list[Any]]:
    repo = MetricsSQLRepository()
    return stored_rows_from_records(await repo.fetch_session_lineage_rows()), await repo.fetch_explorer_sessions()


@router.get("/explorer", response_model=SessionLineageExplorerResponse)
async def get_session_lineage_explorer(
    user: AuthUser = Depends(require_any_permission(Permission.REGISTRATION_MANAGE)),
) -> SessionLineageExplorerResponse:
    """Every session from the first season shown, with its link to earlier ones and what still needs a person."""

    async def explore() -> SessionLineageExplorerResponse:
        return explorer_payload(*await _read())

    return await run_in_metrics_thread(explore())


@router.post("/plan", response_model=LineagePlanResponse)
async def plan_session_lineage_edit(
    body: LineagePlanRequest,
    user: AuthUser = Depends(require_any_permission(Permission.REGISTRATION_MANAGE)),
) -> LineagePlanResponse:
    """The rows one edit would write and everything else it would change. Writes nothing. 422 with the words staff
    read when the edit cannot be made."""
    edit = EditRequest(
        action=body.action,
        year=body.year,
        cm_id=body.cm_id,
        target=(body.target.year, body.target.cm_id) if body.target else None,
        lineage_season=body.lineage_season,
    )

    async def plan() -> LineagePlanResponse:
        return plan_response(plan_edit(*await _read(), edit))

    try:
        return await run_in_metrics_thread(plan())
    except EditRefused as exc:
        raise HTTPException(status_code=422, detail=exc.rule) from exc
