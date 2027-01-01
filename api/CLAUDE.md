# api/

FastAPI HTTP layer over `bunking/`. Thin shell — routers parse input, call into `bunking/`, return shape.

## Layout

| Dir | Purpose |
|-----|---------|
| `routers/` | One file per logical area (solver, scenarios, social_graph, satisfaction, requests, metrics, validation, geo, debug, internal, lodging, lodging_friend_groups, financial_aid, jotform, campers, session_availability, session_lineages, subject_notes, admin_audit_log) |
| `schemas/` | Pydantic request/response models |
| `services/` | Service and repository layer the routers call (metrics, lodging, Camperships/`financial_aid_*`, solver runs, `camp_calendar.py` for season logic) |
| `utils/` | Small router helpers |
| `main.py` | App setup + global exception handler |

## Business logic belongs in `bunking/`, not here

Routers should be thin. If a router accumulates logic, extract to `bunking/` and have the router call back in. See `bunking/CLAUDE.md`.

## Global exception handler

`api/main.py` registers a handler that catches unhandled exceptions and returns:

```json
{"detail": "Internal server error"}
```

(generic message — never the actual error). Full traceback is logged server-side with `exc_info=True`.

**Never use `raise HTTPException(status_code=500, detail=str(e))`** — that leaks internals to clients. Let the global handler catch it.

**A new router says `APIRouter(..., route_class=PocketBaseRoute)`** (`api/utils/pb_error.py`): PocketBase being down, or Analytics' SQLite read of its file failing, then answers 502 instead of 500, and the browser tries a read again only on 502, 503 and 504. `financial_aid` and `internal` are left out on purpose; `tests/unit/api/routers/test_failed_read_answers_502.py` says why and fails for a router that forgets.

## Routing

Caddy uses an **inverse routing pattern**: specific PocketBase paths (`/api/collections/*`, `/api/files/*`, `/api/realtime`, `/api/custom/*`, `/api/settings`, `/api/logs/*`, `/api/backups/*`, `/api/batch`, `/api/oauth2-redirect`) go to PocketBase; `/api/internal/*` is answered 403 at the edge (service-to-service only, and the auth middleware requires the shared `X-Kindred-Internal-Secret` header there: `INTERNAL_API_SECRET`, held only by the PocketBase and API containers; unset answers 503, wrong or missing 401; Go callers build requests with `fastapi.NewInternalRequest`; `start_dev.sh` generates a local value into `.env`); everything else under `/api/*` goes to FastAPI. New FastAPI endpoints automatically work — no Caddy enumeration needed.

Config: `docker/Caddyfile` (prod), `frontend/Caddyfile` (dev).

## Auth

`bunking/auth_middleware.py` + `bunking/jwt_auth.py` verify PocketBase JWTs. Frontend must call protected endpoints through the `fetchWithAuth` wrapper returned by `useApiWithAuth()` (not raw `fetch`) — the JWT lives in localStorage, not cookies. Protected endpoints must verify auth or they silently 401.

## Conventions

Same Python conventions as `bunking/` — Python 3.14+, mypy strict, line length 120, `bunking.logging_config` (tag this surface as `[api]`). Tests: router, service and schema tests live under `tests/unit/api/` (`routers/`, `services/`, `utils/`); `tests/integration/` holds the PocketBase/sync/solver suites that need a running server.
