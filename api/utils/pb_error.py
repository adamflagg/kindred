"""Utility to map upstream PocketBase ClientResponseError to FastAPI HTTPException.

When PocketBase returns a 4xx or 5xx, the API should propagate a meaningful
status code rather than flattening everything to 500 via the global handler.

Mapping rationale:
- 404: record not found — pass through as 404
- 400: bad request / validation error from PB — pass through as 400
- 401/403: PocketBase auth/permission failure — map to 403 (client should not
           retry with the same credentials; this is an authorization boundary)
- 5xx: PocketBase itself is unhealthy — surface as 502 Bad Gateway (upstream error)

Error detail is intentionally generic — PocketBase internal messages (field names,
schema details, internal IDs) must not be exposed to API consumers.

Why PB 401 → API 403 (not 401):

The frontend differentiates 401 (clear auth + redirect to login) from 403
(generic error display) — see ``frontend/src/hooks/useApiWithAuth.ts``,
``frontend/src/utils/queryClient.ts``, and ``frontend/src/contexts/AuthContext.tsx``.

A PocketBase 401 reaching this helper means *the API's* upstream call to PB was
unauthorized — not the end-user's session. The user's JWT is validated upstream
by ``bunking.auth_middleware.get_current_user`` before any router code runs, so
if their session were invalid the request would have already returned 401
from middleware. PB 401 here typically signals that the API's superuser/service
token has expired or PB is misconfigured — an infra issue the user cannot
resolve by re-logging in.

Mapping to 403 is therefore correct: the user *is* authenticated; the request
just cannot be fulfilled. Mapping to 401 would trigger a misleading login
redirect that wouldn't fix the underlying problem.
"""

import logging
import sqlite3
from collections.abc import Callable, Coroutine
from typing import Any

from fastapi import HTTPException, Request, Response
from fastapi.routing import APIRoute
from pocketbase.client import ClientResponseError  # type: ignore[attr-defined]

from bunking.config.errors import DatabaseUnavailableError
from bunking.pocketbase_batch import (
    BatchError,
    BatchRequestFailedError,
    BatchTransportError,
    refused_as_not_unique,
)

logger = logging.getLogger(__name__)

# What SQLite says when Analytics could not read the database file itself. The others are faults in our own query.
_FILE_UNREADABLE = frozenset(
    {
        sqlite3.SQLITE_BUSY,
        sqlite3.SQLITE_LOCKED,
        sqlite3.SQLITE_NOMEM,
        sqlite3.SQLITE_READONLY,
        sqlite3.SQLITE_IOERR,
        sqlite3.SQLITE_CORRUPT,
        sqlite3.SQLITE_CANTOPEN,
        sqlite3.SQLITE_PROTOCOL,
        sqlite3.SQLITE_NOTADB,
    }
)


def pb_error_to_http(error: ClientResponseError) -> HTTPException:
    """Convert a PocketBase ClientResponseError into a FastAPI HTTPException.

    The returned exception carries a safe, generic detail string.
    Call ``raise pb_error_to_http(e)`` instead of ``raise e`` in
    ``except ClientResponseError`` handlers that proxy PocketBase calls.

    Args:
        error: The ClientResponseError raised by the pocketbase library.

    Returns:
        HTTPException with an appropriate status code and generic detail.
    """
    return _status_to_http(error.status)


def batch_error_to_http(error: BatchError) -> HTTPException:
    """Convert a failed all-or-nothing save (``send_batch``) into a FastAPI HTTPException.

    - 504: the outcome is unknown, so the save may have landed. The only case where it can have.
    - 409: a lost race. A row was created, or removed, after this save read it.
    - anything else: the same mapping as a single write.
    """
    if isinstance(error, BatchTransportError):
        return HTTPException(
            status_code=504, detail="The save may or may not have gone through. Reload before trying again."
        )
    if isinstance(error, BatchRequestFailedError) and (error.status == 404 or refused_as_not_unique(error)):
        return HTTPException(status_code=409, detail="Someone else changed this at the same time. Nothing was saved.")
    # No status: PocketBase refused in a way it did not explain.
    return _status_to_http(error.status or 500)


def _status_to_http(status: int) -> HTTPException:
    if status == 404:
        return HTTPException(status_code=404, detail="Resource not found")
    if status == 400:
        return HTTPException(status_code=400, detail="Invalid request")
    if status in (401, 403):
        return HTTPException(status_code=403, detail="Forbidden")
    # Any PocketBase 5xx → 502 Bad Gateway (upstream failure, not our fault)
    if status >= 500:
        return HTTPException(status_code=502, detail="Upstream service error")
    # Fallback for unexpected statuses (e.g. 429 rate-limited, other non-standard codes)
    logger.warning("PocketBase answered an unexpected status %d", status)
    return HTTPException(status_code=502, detail="Upstream service error")


class PocketBaseRoute(APIRoute):
    """Answers 502 when a read of the database fails under an endpoint that did not handle it, so the browser asks a read once more.

    `frontend/src/utils/queryRetry.ts` retries a read on 502, 503 and 504; the global handler's 500 is final. A 4xx
    nobody mapped stays that 500: it is a fault in our own query, which asking again does not mend, and a 403 or 404
    would tell staff they may not see the page, or that it does not exist.

    Use it as `APIRouter(route_class=PocketBaseRoute)`.
    """

    def get_route_handler(self) -> Callable[[Request], Coroutine[Any, Any, Response]]:
        handler = super().get_route_handler()

        async def answer(request: Request) -> Response:
            try:
                return await handler(request)
            except (ClientResponseError, DatabaseUnavailableError, sqlite3.DatabaseError, ExceptionGroup) as error:
                if not _is_outage(error):
                    raise
                logger.exception("PocketBase failed on %s %s", request.method, request.url.path)
                raise _status_to_http(502) from error

        return answer


def _is_outage(error: Exception) -> bool:
    """Whether PocketBase failing is all that went wrong. A TaskGroup wraps what its reads raise in a group."""
    if isinstance(error, ExceptionGroup):
        return all(_is_outage(inner) for inner in error.exceptions)
    if isinstance(error, ClientResponseError):
        return pb_error_to_http(error).status_code == 502
    if isinstance(error, sqlite3.DatabaseError):  # Analytics reads the file directly (MetricsSQLRepository)
        return getattr(error, "sqlite_errorcode", 0) & 0xFF in _FILE_UNREADABLE  # the low byte of an extended code
    if isinstance(error, DatabaseUnavailableError):
        # The settings loader gives every failure of its read this name, a refusal and a bug included, so its cause
        # decides. A 404 there means the loader could not sign in yet; for a setting that is missing it raises another.
        cause = error.__cause__
        never_signed_in = isinstance(cause, ClientResponseError) and cause.status == 404
        return never_signed_in or not isinstance(cause, Exception) or _is_outage(cause)
    return False
