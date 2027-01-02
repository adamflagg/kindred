# Solver Service API Documentation

## Overview

The Solver Service is the `kindred-api` FastAPI application. It provides constraint satisfaction solving for camp cabin assignments using Google OR-Tools CP-SAT, plus the scenario, validation and social-graph endpoints that go with it. It optimizes bunking arrangements while respecting the configured constraints and preferences.

**Base URL**: `http://localhost:8000` directly, or `http://localhost:8080` through Caddy. Every route below except `/health` lives under `/api/`. Caddy sends anything under `/api/*` that is not a PocketBase path to FastAPI (`api/CLAUDE.md`, "Routing").
**API Documentation**: `http://localhost:8000/docs` (Swagger UI) is the source of truth for the full route list. This page covers the solver, scenario, validation, request-merge, satisfaction and social-graph endpoints. Lodging, Camperships (`/api/aid/*`), metrics, geo, Jotform and debug routers have their own files under `api/routers/`.

## Authentication

Endpoints verify a PocketBase JWT (`bunking/auth_middleware.py`); the frontend sends it through `fetchWithAuth`. Solver, scenario, validation and request-merge endpoints require the `bunking.manage` permission (`Permission.BUNKING_MANAGE`, `require_permission(...)` in each router) and answer 401/403 otherwise. The social-graph and satisfaction reads only need a signed-in user, except that passing a scenario (`scenario_id`, or `scenario` on satisfaction and on the weekend roster and summary) also requires `bunking.manage`. `/health` is open.

## Core Concepts

### Solver Runs
- Asynchronous solving process identified by `run_id`
- Can check status and retrieve results later
- Configurable time limits (1-600 seconds, default 60)
- Production is **read-only** for the solver: a run, an apply, and a clear must all name a **scenario**, or they are refused with 422 (kindred#2467, #2473)

### Scenarios
- What-if planning for different bunking arrangements
- Copy from production, copy from another scenario, or start fresh
- Support for manual adjustments and locking
- A weekend (family or adult) session routes the same endpoints to the lodging draft tables instead of `bunk_assignments_draft`

### Assignments
- Map persons to bunks for a session
- Can be solver-generated or manual
- Support for "locked" assignments that solver respects
- Every request names a session by its CampMinder id **and a `year`**; CampMinder reuses session ids across years. The year the solver stamps on its output comes from `DirectSolverInput.year`, i.e. the request's `year`, not from the clock.

## API Endpoints

### Health Check

#### GET /health
Check service health status.

**Response:**
```json
{
  "status": "healthy",
  "service": "kindred-api"
}
```

---

### Solver Operations

#### POST /api/solver/run
Start a new solver run for a session. Refused with 422 when `scenario` is missing or blank, and with 409 when a run for the same session is already pending or running.

**Request Body:**
```json
{
  "session_cm_id": 1000001,
  "year": 2025,
  "scenario": "scenario-pb-id",
  "apply_results": false,
  "time_limit": 60
}
```

**Parameters:**
- `session_cm_id` (required): CampMinder session ID to solve
- `year` (required): Camp year
- `scenario` (required in practice): PocketBase ID of the `saved_scenarios` record the results land in
- `apply_results` (optional, default=false): Auto-apply results to the run's scenario
- `time_limit` (optional, default=60): Max seconds to run (1-600)
- `respect_locks` (optional, default=true): Keep friend groups together. It does not touch cabin locks
- `locked_bunk_cm_ids` (optional): Bunk CM IDs to freeze during a partial re-solve, whatever `respect_locks` says
- `debug_constraints`, `debug_mode` (optional): Diagnostic switches. Solver settings come from the saved configuration only; a run never changes them

**Response:**
```json
{
  "run_id": "uuid-string",
  "status": "started",
  "message": "Solver run started in background"
}
```

**Status Codes:**
- 200: Solver run started successfully
- 409: A run for this session is already in progress (`in_progress_run_id` in the body)
- 422: Missing scenario or invalid parameters
- 500: Internal server error

---

#### GET /api/solver/run/{run_id}
Get status and results of a solver run. `status` is `pending`, `running`, `completed` or `failed`.

**Path Parameters:**
- `run_id`: The solver run identifier

**Response (Pending):**
```json
{
  "id": "uuid-string",
  "status": "pending",
  "results": null,
  "error_message": null,
  "overflow_used": 0,
  "break_glass_used": false,
  "infeasibility_cause": null,
  "localization": null,
  "impossibility_report": null
}
```

**Response (Completed):** `results.assignments` maps a person's CampMinder id to a bunk name; `stats` carries the solver statistics plus `assignments_changed`, `new_assignments` and `last_year_unread` (true when last year's cabins could not be read, so the run did not keep anyone from a lower cabin level); `satisfied_requests` maps a person id to the request ids that were satisfied.
```json
{
  "id": "uuid-string",
  "status": "completed",
  "results": {
    "assignments": { "1000001": "B-1", "1000002": "B-1" },
    "stats": { "assignments_changed": 12, "new_assignments": 3 },
    "satisfied_requests": { "1000001": ["request-id"] }
  },
  "error_message": null,
  "overflow_used": 0,
  "break_glass_used": false,
  "infeasibility_cause": null,
  "localization": null,
  "impossibility_report": null
}
```

`stats.request_validation` says what the finished cabins did not honor: `staff_separations_broken` lists each staff keep-apart pair sharing a cabin, once (`subject_cm`, `target_cm`, `bunk_name`, and `protected_camper_cm` when it gave way so that camper keeps a family request), and `campers_without_family_request` lists each camper who had a family request the solver could have met and got none (`person_cm`, `bunk_name`). A camper whose only family request was a do-not-bunk that gave way to the other family's request is in `parent_nbw_yielded` instead, when the pair shares a cabin.

`overflow_used` is the number of bunks placed at the 13-seat overflow cap (0 on a clean 12-seat solve). `break_glass_used` is true when the request layer was relaxed to place everyone. `infeasibility_cause`, `localization` and `impossibility_report` are structured diagnostics, held in memory only; a run read back from PocketBase after a restart returns them as null.

**Response (Failed):**
```json
{
  "id": "uuid-string",
  "status": "failed",
  "results": null,
  "error_message": "No feasible solution found"
}
```

---

#### POST /api/solver/apply/{run_id}
Apply solver results to the run's **scenario** (`bunk_assignments_draft`).

⚠️ **Production is read-only for the solver.** A run carrying no scenario is refused with a 422 rather
than applied — see kindred#2467. The solver never writes `bunk_assignments`.

**Path Parameters:**
- `run_id`: The solver run identifier

**Response:**
```json
{
  "message": "Applied 148 assignments to bunk_assignments_draft",
  "applied": 148,
  "skipped": [
    {"person_cm_id": 1000101, "name": "Pilar Birdsong", "reason": "not enrolled in this session"}
  ]
}
```

The save is one PocketBase batch: every assignment lands or none does. `skipped` names each camper with nowhere to
save, because the season's data changed after the run (enrolment, the cabin, or its bunk plan); they are not in
`applied`.

**Status Codes:**
- 200: Results applied successfully
- 404: Run not found
- 400: Run not completed, or session id missing from the run
- 409: Someone else changed the scenario during the save. Nothing was saved
- 422: The run has no scenario
- 502: PocketBase failed. Nothing was saved
- 504: PocketBase did not answer. The save may or may not have landed

---

#### POST /api/solver/pre-validate
Check a solver request for impossible requests, and for planned cabins with fewer beds than enrolled campers, before running it. Takes the same body as `POST /api/solver/run`. Uses the same impossibility check as `DirectBunkingSolver._validate_requests`, so the two cannot drift.

**Response:** `{valid, errors, warnings, statistics, impossibility_report, opposed_requests, session_breakdown, related_sessions}`. `statistics` holds `total_campers`, `total_bunks`, `total_capacity`, `total_requests`, `campers_with_requests`, `campers_without_requests` and `capacity_breakdown`; `impossibility_report` is the serialized `ImpossibilityReport` dataclass. A cabin with no sex set counts for boys and for girls in `capacity_breakdown`; when only the two together are too many for the beds they share, both read `sufficient: false` though neither has more campers than beds. Too few beds (boys, girls or all-gender) is one entry in `warnings` and leaves `valid` true: staff adjust the cabins after a plan exists. The entry adds that Optimize will stop, for whom and why, when the solver can't seat an area: more campers than 13 to a cabin holds (for all-gender, also in one group's own cabins), no unlocked cabin of that kind, too few girls or boys to put 8 in each cabin they need, or grades or ages that no arrangement in those cabins fits (it then names the fewest campers without whom the rest fit, up to five, when it finds them in time). That sentence is the whole entry when the beds add up. When every camper is in a locked cabin, the entry says instead that Optimize has nobody to place. For that it reads the `scenario`'s placements in the `locked_bunk_cm_ids` cabins, as a run would. No cabins at all is an error.

`opposed_requests` is `{pairs, ages}` (`api/services/opposed_requests.py`): two campers asked for both together and apart, and campers asked both older and younger. Each entry has a `code` for what a run does with it, and `sides`, one per approved request, with its words and days. A note's days are read from the stored CampMinder answer, a pair's `friend_group` from the `scenario`. `said` is a code over what a pair's two sides say, and `left` is `{by, day}` while staff have left the pair as it is, else null. It is for showing only: a run never reads it, and `impossibility_report` is the same with or without it.

#### PUT and DELETE /api/solver/left-pairs

Pre-Check's "Leave both" and its Undo. Requires `bunking.manage`. Neither changes a request.

`PUT` takes `{session_cm_id, year, camper_cm_ids: [a, b], said}`, with `said` as the reply on screen had it, and answers `{by, day, is_yours}`; `is_yours` is false when somebody else had left it first. The pair then comes back with `left` in every scenario of the session, until `said` changes: a new answer, a changed text or a side that is gone. Spaces, letter case, an answer read again and a note never change it. `DELETE` takes the same without `said`, as query parameters, and answers 204.

---

#### POST /api/solver/run-sweep
Kick off a sequential benchmark sweep across several time budgets (HTTP 202). Body: exactly one of `session_cm_id` (with `year`) or `scenario_id`; `time_budgets` (default `[30, 60, 180, 300]`, each at most 3600 seconds); optional `label`. Returns `{sweep_id, run_ids}`; poll each run with `GET /api/solver/run/{run_id}`.

#### POST /api/solver/run-sweep/{sweep_id}/cancel
Cancel an in-flight sweep (204; an unknown id is a no-op).

---

#### GET /api/solver/logs and GET /api/solver/logs/{session_id}
List the persisted solver run logs under `logs/solver/`, or fetch the logs of one session (optional `run_id` query parameter). Administrators only. Logs older than 30 days are pruned as new ones are written.

---

### Scenario Management

#### POST /api/scenarios
Create a new planning scenario.

**Request Body:**
```json
{
  "name": "Session 1 Alternative",
  "session_cm_id": 1000001,
  "year": 2025,
  "description": "Testing different cabin arrangements",
  "copy_from_scenario": "optional-scenario-id"
}
```

**Parameters:**
- `name` (required): Display name for scenario
- `session_cm_id` (required): CampMinder session ID
- `year` (required): Camp year
- `description` (optional): Detailed description
- `copy_from_scenario` (optional): Scenario to copy from (404 if it no longer exists)
- `copy_from_production` (optional, deprecated): With neither copy field set, the scenario is seeded from production

**Response:**
```json
{
  "id": "uuid-string",
  "name": "Session 1 Alternative",
  "session_cm_id": 1000001,
  "year": 2025,
  "description": "Testing different cabin arrangements",
  "is_active": true,
  "copy_skipped": null
}
```

`copy_skipped` is set on a weekend copy: the number of rows skipped because their party or unit no longer resolves.

---

#### GET /api/scenarios
List scenarios for a session and its related sessions.

**Query Parameters:**
- `session_id` (required): CampMinder session ID
- `year` (required): Camp year
- `include_inactive` (optional, default=false): Include deleted scenarios

**Response:**
```json
[
  {
    "id": "uuid-string",
    "name": "Session 1 Alternative",
    "session_cm_id": 1000001,
    "year": 2025,
    "description": "Testing different cabin arrangements",
    "is_active": true
  }
]
```

---

#### PUT /api/scenarios/{scenario_id}
Update scenario metadata (400 if no field is given).

**Request Body:**
```json
{
  "name": "Updated Name",
  "description": "New description",
  "is_active": false
}
```

**Response:** Updated scenario object

---

#### DELETE /api/scenarios/{scenario_id}
Delete a scenario and all of its draft data.

**Response:** a `{"message": ...}` confirmation.

---

#### PUT /api/scenarios/{scenario_id}/assignments
Update or create a scenario assignment.

**Request Body:**
```json
{
  "session_cm_id": 1000001,
  "year": 2025,
  "person_id": 12345,
  "bunk_id": 67890,
  "locked": true,
  "updated_by": "user@camp.com"
}
```

**Parameters:**
- `session_cm_id` (required): CampMinder session ID
- `year` (required): Camp year
- `person_id` (required): CampMinder person ID
- `bunk_id` (optional): CampMinder bunk ID (null removes the assignment)
- `locked` (optional): Lock assignment from solver changes
- `updated_by` (optional): User identifier for audit

---

#### PUT /api/scenarios/{scenario_id}/assignments/batch
Move several campers in one save: everyone moves or nobody does. The board's cabin swap and lock-group drag use it. Each row ends exactly as the single endpoint above would leave it.

**Request Body:**
```json
{
  "session_cm_id": 1000001,
  "year": 2025,
  "moves": [
    { "person_id": 12345, "bunk_id": 67890, "session_cm_id": 1000001 },
    { "person_id": 12346, "bunk_id": null, "session_cm_id": 1000002 }
  ]
}
```

**Parameters:**
- `session_cm_id` (required): CampMinder ID of the session whose board this is
- `year` (required): Camp year
- `moves` (required): At least one move, and each person at most once
  - `person_id` (required): CampMinder person ID
  - `bunk_id` (required): CampMinder bunk ID, or null to unassign
  - `session_cm_id` (required): The camper's own session, which for an all-gender camper on a main session's board is the AG session

**Response:** `{"message": ..., "moved": 2, "changed": true}`. `changed` is false when there was nothing to write.

**Status Codes:** every one below except 504 means nobody was moved.
- 404: Unknown scenario, session, person or bunk
- 409: The cabin has no bunk plan in the camper's session, or someone else changed one of these campers during the save. Staff are shown this text
- 422: Missing field, no moves, or a person listed twice
- 502: PocketBase failed
- 504: The outcome is unknown, so the save may have gone through. Reload before trying again

---

#### POST /api/scenarios/{scenario_id}/clear
Clear all assignments from a scenario.

**Request Body:**
```json
{
  "year": 2025,
  "cleared_by": "user@camp.com"
}
```

**Parameters:**
- `year` (required): Camp year, scopes the clear
- `cleared_by` (optional): User identifier for audit

---

#### GET /api/scenarios/score
Work out the solver's objective score of a scenario or of production, without solving. For developers: no page shows it. Query: `session_id`, `year` (both required), `scenario_id` (omit for production).

It reads what a solver run reads and counts what the solver counts:

- `request_satisfaction_score`: only requests the solver can meet. One it rules out as impossible takes no place in the camper's order, and `total_requests` leaves it out too.
- `age_grade_flow_score` and `age_spread_bonus`: the bonuses.
- `soft_penalty_score`, split by rule in `penalties`: `under_occupancy` (all-gender cabins excepted), `grade_ratio`, `edge_age_overflow`, `level_regression`.
- `total_score`: requests plus bonuses minus penalties.
- `last_year_unread`: last year's cabins could not be read, so `level_regression` is 0 whoever moved down. Don't compare such a score with another.

It equals a run's `objective_value` when the run placed everyone within its rules on the same data and settings. It differs from it in these cases:

- The run needed a 13th place in a cabin or gave up a must-have request. Its value then holds the large charges of those fallback passes, which the score leaves out.
- The run stopped at its time limit (`status` is not `OPTIMAL`). It can then still carry an age charge its placement doesn't call for.
- The run kept some cabins locked. Its value covers only the other cabins.
- The session has one cabin. The run has no `objective_value`.
- An all-gender cabin is planned for two all-gender sessions, and a camper of one asks not to bunk with a camper of the other. The run counts that as met; the score counts it as missed, since they share the cabin.

A placement made by hand can break a rule the solver never breaks, such as cabin capacity or grade spread. The score charges nothing for that: use `POST /api/validate-bunking` to find it.

---

### Validation Operations

#### POST /api/validate-bunking
Validate current bunking assignments for a session, checking for constraint violations, unsatisfied requests, and potential issues.

**Request Body:**
```json
{
  "session_cm_id": 1000001,
  "year": 2025,
  "scenario": "optional-scenario-id"
}
```

**Response (abridged):**
```json
{
  "statistics": {
    "total_campers": 203,
    "assigned_campers": 198,
    "unassigned_campers": 5,
    "total_requests": 45,
    "satisfied_requests": 38,
    "request_satisfaction_rate": 0.844,
    "request_score": "scored",
    "bunks_over_capacity": 0,
    "bunks_at_capacity": 3,
    "bunks_under_capacity": 16,
    "locked_bunks": 2,
    "campers_with_no_requests": 158
  },
  "issues": [
    {
      "severity": "warning",
      "type": "valid_request_unsatisfied",
      "message": "Bunk request not satisfied: Emma Johnson wants to bunk with Olivia Chen",
      "details": {
        "request_type": "bunk_with",
        "is_first_requested": true,
        "person_id": "12345",
        "requested_person_id": "67890"
      },
      "affected_ids": ["12345", "67890"]
    },
    {
      "severity": "error",
      "type": "valid_negative_request_violated",
      "message": "Negative request violated: Liam Garcia is bunked with Samuel Johnson",
      "details": {
        "request_type": "not_bunk_with",
        "is_first_requested": false,
        "person_id": "11111",
        "requested_person_id": "22222"
      },
      "affected_ids": ["11111", "22222"]
    },
    {
      "severity": "warning",
      "type": "grade_spread_warning",
      "message": "Bunk 101 exceeds grade spread limit: 3 grades (max: 2)",
      "details": {
        "bunk_id": "101",
        "bunk_name": "Cabin A"
      },
      "affected_ids": ["101"]
    }
  ],
  "validated_at": "2025-01-28T10:30:00Z",
  "session_id": "1000001",
  "scenario": null,
  "last_year_unread": false,
  "impossible_unread": false
}
```

The check still answers when one of two reads fails, and says so: `last_year_unread` (no `level_regression` could be found) and `impossible_unread` (the unmet counts hold requests nobody could meet too).

`statistics` carries more than the abridged fields: `session_breakdown`, capacity utilization, `placed_by_area` (enrolled campers who have a cabin: girls, boys, all-gender), per-field request stats (`field_stats`) and the material-parent counters. `request_score` says what stands behind a `request_satisfaction_rate` of 0: `no_requests` (the session has none at all, declined ones included), `none_count` (it has some, but none that the rate counts: waiting for review, only "socialize with", or impossible to meet) or `scored`. The full shape is `ValidationStatistics` in `bunking/bunking_validator.py`.

**Validation Checks Performed:**
- **Capacity Validation**: over-capacity bunks (`capacity_violation`)
- **Request Satisfaction**: `bunk_with` and `not_bunk_with` requests (`valid_request_unsatisfied`, `valid_negative_request_violated`)
- **Age/Grade Spread**: `age_spread_warning`, `grade_spread_warning`, `grade_adjacency_warning`, `grade_ratio_warning`
- **Flow and level**: `age_flow_inversion`, `level_regression`
- **Isolation**: `isolation_risk`
- **Assignment Coverage**: `unassigned_campers`, `stale_assignments`, `no_requests`
- **Data to fix in CampMinder**: `missing_birthdate`, one per enrolled camper with no birthdate. The age checks leave them out.

**Severity Levels:**
- `error`: Critical issues that must be resolved (e.g., negative request violations)
- `warning`: Issues that should be reviewed (e.g., unsatisfied positive requests)
- `info`: Informational notices

---

#### GET /api/satisfaction
Per-camper request satisfaction for a session and scenario. Query: `session` (CampMinder id), `year`, optional `scenario` (omit for production). The scope widens to AG-related sessions automatically. Any signed-in user may read production; a `scenario` read needs `bunking.manage` and answers 403 without it.

---

### Request Merge and Split

#### POST /api/requests/merge
Merge several `bunk_requests` into one. Body: `request_ids` (at least 2), `keep_target_from` (must be one of them), `final_type`, and optionally `status` (only `resolved`). Returns `merged_request_id`, `merged_request_ids` (the soft-deleted ones), `source_fields`, `confidence_score`.

The result has the target of `keep_target_from` and the type `final_type`. It is one transaction: everything is saved or nothing is. If another of the merged requests already is that result (same target, type and source), that one stays and `merged_request_id` is its id.

The result keeps the status of `keep_target_from`, except that a staff "do not bunk with" in force stays in force. With `status: "resolved"` it is approved: the Requests tab sends that when picking a camper led to the merge, because a pick approves a request.

- **400**: the merge would weaken a staff "do not bunk with" (another type, a source the solver treats as a wish, or another camper), or `final_type` can't come from that source, or it would turn an age preference into a request about a camper or the reverse
- **409**: one of them was already merged away, a request outside the merge already says exactly this, or someone else changed one of them first
- **504**: the save may or may not have gone through

#### POST /api/requests/split
Split a merged request back apart. Body: `request_id`, `split_sources` (at least one). Returns `original_request_id`, `restored_request_ids`, `updated_source_fields`. One transaction, like the merge. Each restored request comes back as it was before the merge. The request that stays then names only the sources it still has: its own, and those of the requests still merged into it. If the source that counted leaves, the strongest one left counts.

- **400**: the request that stays has a type its remaining source can't have (staff changed the type after the merge)
- **409**: it would become the same as another request of this camper (same target, type and source), or someone else changed one of them first
- **504**: the save may or may not have gone through

---

## Data Models

The solver's input and output contract is the `DirectSolver*` dataclasses in `bunking/models_v2.py` (`DirectSolverInput` carries `year`); request and response schemas for each router are in `api/schemas/`. The generated TypeScript mirror is `frontend/src/types/api-generated/`.

## Error Handling

The API uses standard HTTP status codes:

- **200 OK**: Successful operation
- **202 Accepted**: Sweep started
- **204 No Content**: Sweep cancelled
- **400 Bad Request**: Invalid input parameters
- **401 / 403**: Not signed in, or missing `bunking.manage`
- **404 Not Found**: Resource not found
- **409 Conflict**: A solver run for this session is already in progress
- **422 Unprocessable Entity**: Validation error, or a missing scenario
- **500 Internal Server Error**: Server error
- **503 Service Unavailable**: PocketBase could not be reached to check the session token. The token is still good, so retry; only a 401 means sign in again

Error responses include detail. A 500 is always the generic `{"detail": "Internal server error"}`; the real error is only in the server log.
```json
{
  "detail": "Error message describing what went wrong"
}
```

## Performance Considerations

### Solver Time Limits
- Default: 60 seconds
- Maximum: 600 seconds (10 minutes); sweep budgets may go to 3600
- Larger sessions may need longer time limits

### Async Processing
- Solver runs execute in background
- Poll `/api/solver/run/{run_id}` for status
- In-memory run state is lost on an API restart; completed runs are read back from PocketBase without the diagnostics

### Batch Operations
- Scenario copy operations may be slow for large sessions
- Clear operations use batch deletes

## Integration Notes

### PocketBase Integration
- Service connects to PocketBase on port 8090
- Uses admin credentials for full access
- Real-time sync not implemented (polling required)

### Frontend Integration
- Frontend polls for solver status
- WebSocket support planned for future
- Optimistic updates for manual changes

### Monitoring
- Health endpoint for uptime monitoring
- Structured logging for debugging
- Performance metrics in logs

## Example Workflows

### Basic Solving
```bash
# 1. Create (or reuse) a scenario. The solver only ever writes a scenario's
#    draft assignments — production is read-only for the solver (kindred#2467) —
#    so a run has to name one to have anywhere legal to land.
POST /api/scenarios
{
  "name": "Session 1 Draft",
  "session_cm_id": 1000001,
  "year": 2025
}
# Returns: {"id": "scn_abc123", "name": "Session 1 Draft", ...}

# 2. Start solver run against that scenario
POST /api/solver/run
{
  "session_cm_id": 1000001,
  "year": 2025,
  "scenario": "scn_abc123",
  "time_limit": 60
}
# Returns: {"run_id": "abc123", "status": "started", ...}
# A request with no "scenario" (or a blank one) is refused with 422 here,
# before the solver ever runs.

# 3. Check status
GET /api/solver/run/abc123
# Returns: {"status": "completed", "results": {...}}

# 4. Apply results to the scenario's draft assignments
POST /api/solver/apply/abc123
# Returns: {"message": "Applied 150 assignments to bunk_assignments_draft"}
```

### Scenario Planning
```bash
# 1. Create scenario
POST /api/scenarios
{
  "name": "What if we split Bunk A1?",
  "session_cm_id": 1000001,
  "year": 2025
}

# 2. Make manual adjustments
PUT /api/scenarios/{id}/assignments
{
  "session_cm_id": 1000001,
  "year": 2025,
  "person_id": 12345,
  "bunk_id": 67890,
  "locked": true
}

# 3. Run the solver on the scenario, then apply the result to it
POST /api/solver/run
{
  "session_cm_id": 1000001,
  "year": 2025,
  "scenario": "{id}"
}
POST /api/solver/apply/{run_id}

# 4. Review and compare results
GET /api/scenarios/score?session_id=1000001&year=2025&scenario_id={id}
```

---

## Social Graph Endpoints

### Session Social Graph

```http
GET /api/sessions/{session_cm_id}/social-graph
```

Retrieve full social graph for a camp session.

**Note**: Self-referential edges (where source equals target) are automatically prevented during graph construction.

#### Query Parameters
- `year` (optional): Target year (defaults to the current season)
- `include_metrics` (optional): Include graph metrics (default: true)
- `layout` (optional): Graph layout algorithm - force, circle, or hierarchical (default: force)
- `edge_types` (optional): Comma-separated edge types to include
- `scenario_id` (optional): Source bunk assignments from this scenario's drafts instead of production (needs `bunking.manage`)
- `units` (optional): Comma-separated unit slugs to scope to
- `bunks` (optional): Comma-separated lowercase bunk codes to scope to
- `cross_scope` (optional, default false): With a scope active, include edges crossing the scope boundary as ghosted

#### Response (200 OK)
```json
{
  "nodes": [
    {
      "id": 12345,
      "name": "Sarah Johnson",
      "grade": 6,
      "bunk_cm_id": 100,
      "bunk_name": "Bunk A",
      "centrality": 0.25,
      "clustering": 0.6,
      "community": 1,
      "satisfaction_status": "satisfied"
    }
  ],
  "edges": [
    {
      "source": 12345,
      "target": 12346,
      "weight": 1.0,
      "edge_type": "request",
      "request_type": "bunk_with",
      "reciprocal": true
    }
  ],
  "metrics": {
    "density": 0.42,
    "average_clustering": 0.65,
    "number_of_components": 3,
    "average_degree": 2.1
  },
  "communities": {
    "1": [12345, 12346, 12347],
    "2": [12348, 12349]
  },
  "warnings": [
    "3 isolated campers detected",
    "Friend group 'group1' is split across multiple bunks"
  ],
  "layout_positions": {
    "12345": [100, 200],
    "12346": [150, 220]
  },
  "edge_type_counts": {"request": 2},
  "cross_scope_edges": [],
  "cross_scope_nodes": []
}
```

Node objects also carry `parent_satisfaction_status`, `staff_satisfaction_status`, `first_year` and `last_year_session`; edges also carry `confidence`, `metadata` and `cross_scope` (`api/schemas/social_graph.py`).

### Bunk Social Graph

```http
GET /api/bunks/{bunk_cm_id}/social-graph
```

Analyze social dynamics within a specific bunk.

With a main session's id it reads its all-gender sessions too (campers, requests and, with `cross_scope`, friends in other cabins), as `/api/satisfaction` does. The session graph above reads `session_cm_id` alone.

Only campers enrolled in those sessions are in it. Counselors placed in the bunk are left out, so a bunk with nobody but counselors answers like an empty one: no `nodes`, and 0 for every metric.

#### Query Parameters
- `session_cm_id` (required): Session ID
- `year` (optional): Target year (defaults to the current season)
- `scenario_id` (optional): Source bunk membership from a scenario's drafts
- `cross_scope` (optional, default false): Include edges that leave the bunk as ghosted context

#### Response (200 OK)
```json
{
  "bunk_cm_id": 100,
  "bunk_name": "Bunk A",
  "nodes": [...],
  "edges": [...],
  "metrics": {
    "cohesion_score": 0.75,
    "average_degree": 2.5,
    "density": 0.4,
    "isolated_count": 1,
    "suggestions": [
      "Help isolated camper Sarah make connections",
      "Consider buddy assignment for weakly connected Jake"
    ]
  },
  "health_score": 0.68,
  "last_year_unread": false,
  "cross_scope_edges": [],
  "cross_scope_nodes": []
}
```

## Future Enhancements

1. **WebSocket Support**: Real-time solver progress updates
2. **Bulk Operations**: Update multiple assignments at once
3. **Constraint Templates**: Save and reuse constraint sets
4. **Comparison API**: Compare scenarios side-by-side
5. **Export Endpoints**: Download results in various formats
6. **Machine Learning**: Name matching improvements
7. **Analytics API**: Historical success metrics
8. **Notification Webhooks**: Alert on conflicts/issues