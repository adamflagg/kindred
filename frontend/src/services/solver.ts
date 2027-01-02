import type { Constraint, SolverRun } from '../types/app-types'
import type {
  ApplySolverResponse,
  ScenarioAssignmentMove,
  SweepRequest,
  SweepResponse,
} from '../types/api-generated'
import { ApiError, toApiError } from './apiError'
import { retryRead } from '../utils/queryRetry'
import { BatchMoveError, sendBatchMove } from './batchMove'

export type { SweepRequest, SweepResponse }

/** The heading over a solver save's skipped campers. */
export function skippedHeading(count: number): string {
  return `The solver's cabin was not saved for ${count} camper${count === 1 ? '' : 's'}`
}

type FetchWithAuth = (url: string, options?: RequestInit) => Promise<Response>

// FastAPI HTTPException(detail=...) lands in the response body as { detail: <whatever> }.
// For our solver routes that's typically either a plain string or { detail: string, ... }.
async function readErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { detail?: unknown }
    const detail = body?.detail
    if (typeof detail === 'string') return detail
    if (detail && typeof detail === 'object' && 'detail' in detail) {
      const inner = (detail as { detail?: unknown }).detail
      if (typeof inner === 'string') return inner
    }
  } catch {
    // Body was empty or not JSON — fall through to status-only message.
  }
  return `${fallback}: ${res.status}`
}

export async function postRunSweep(
  fetchWithAuth: FetchWithAuth,
  req: SweepRequest
): Promise<SweepResponse> {
  const res = await fetchWithAuth('/api/solver/run-sweep', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  })
  if (!res.ok) throw new Error(await readErrorMessage(res, 'Sweep request failed'))
  return (await res.json()) as SweepResponse
}

export async function postCancelSweep(
  fetchWithAuth: FetchWithAuth,
  sweepId: string
): Promise<void> {
  const res = await fetchWithAuth(`/api/solver/run-sweep/${sweepId}/cancel`, {
    method: 'POST',
  })
  if (!res.ok) throw new Error(await readErrorMessage(res, 'Sweep cancel failed'))
}

interface CapacityBreakdownItem {
  campers: number
  beds: number
  sufficient: boolean
}

export interface ImpossibilityReportItem {
  request_id: string
  reason_code: string
  reason_message: string
  request_type: string
  source_field?: string | null
  // requester is NOT always the full camper shape: when the requester person
  // isn't in the solver's roster (impossibility.py:_record_item's fallback),
  // the backend sends only { cm_id }. requestee is either the full shape or
  // null — never partial — because it's built the same way but degrades to
  // null instead of a one-key dict. session_cm_id mirrors what _camper_dict
  // actually emits (kindred#2689) but no consumer reads it today.
  requester: {
    cm_id: number
    name?: string
    grade?: number
    gender?: string
    session_cm_id?: number
  }
  requestee: {
    cm_id: number
    name: string
    grade: number
    gender: string
    session_cm_id?: number
  } | null
  detail: Record<string, unknown>
  bucket: 'material_parent' | 'immaterial_parent' | 'staff' | null
}

export interface EntirelyImpossibleMpCamper {
  cm_id: number
  name: string
  grade: number
  gender: string
  reason_codes: string[]
  session_cm_id: number // Group 65 #1540 — multi-enrollment dedup
}

export interface ImpossibilityReport {
  total_impossible: number
  affected_campers: number
  by_reason: Record<string, ImpossibilityReportItem[]>
  flat: ImpossibilityReportItem[]
  mp_campers_entirely_impossible?: EntirelyImpossibleMpCamper[]
  // Optional because callers (e.g. the admin modal) intentionally tolerate a
  // missing/legacy payload — see the defensive-rendering test in
  // SolverDebugImpossibilityModal.test.tsx.
  by_bucket_count?: Record<string, number>
}

export interface OpposedCamper {
  cm_id: number
  name: string
  grade: number
  gender: string | null
  /** The cabin on this board now. */
  cabin: string | null
}

/** One request of a pair, or of a camper asked older and younger. */
export interface OpposedSide {
  request_id: string
  requester_cm_id: number
  requestee_cm_id: number | null
  request_type: string
  source_field: string
  source_fields: string[]
  direction: string | null
  /** The part of the answer the request was read from. */
  fragment: string | null
  /** One per field behind the request; a note has one per line, newest first. `day` is "2026-06-12". */
  answers: { source_field: string; day: string | null; text: string }[]
  /** Optimize throws it out: the same form says the opposite. */
  unused: boolean
  staff_touched: boolean
}

export interface OpposedPair {
  campers: OpposedCamper[]
  sides: OpposedSide[]
  code: 'hard_apart' | 'neither' | 'one_of_two' | 'likely_together' | 'likely_apart' | 'locked'
  /** A form, staff's field or a request typed by staff says apart. Only notes saying it is advice. */
  to_settle: boolean
  /** How many campers are in the friend group that holds both. */
  friend_group: number | null
  /** A code over what both sides say now. It goes back with "Leave both". */
  said: string
  /** Staff left the pair as it is, and both sides still say the same. `day` is "2026-06-12". */
  left: PairLeft | null
}

export interface PairLeft {
  by: string
  day: string | null
}

/** Two campers on one session's board in one season. */
export interface LeftPairKey {
  sessionCmId: number
  year: number
  campers: number[]
}

export interface OpposedAges {
  camper: OpposedCamper
  sides: OpposedSide[]
  code: 'form_counts' | 'none_counts' | 'one_of_two'
  friend_first: boolean
}

/** Requests that go against each other (api/services/opposed_requests.py). */
export interface OpposedRequests {
  pairs: OpposedPair[]
  ages: OpposedAges[]
}

export interface SolverLocalizationCamper {
  cm_id: number
  name: string
  grade: number | null
  gender: string | null
}

export interface SolverLocalization {
  approach: string
  candidate_count: number
  campers: SolverLocalizationCamper[]
  notes: string
}

export interface SolverDiagnostics {
  infeasibilityCause: string | null
  localization: SolverLocalization | null
  impossibilityReport: ImpossibilityReport | null
}

/** A parent do-not-bunk that yielded, its pair in one cabin, in stats.request_validation (#1638 Stream C). cm_ids only. */
export interface ParentNbwYieldRaw {
  nbw_request_id: string
  subject_cm: number
  target_cm: number
  protected_parent_request_id: string
  protected_camper_cm: number
}

/** A staff "keep apart" the finished cabins do not keep, in stats.request_validation. Campers are cm_ids. */
export interface BrokenStaffSeparationRaw {
  subject_cm: number
  target_cm: number
  bunk_name: string
  /** Who gets a family request because it gave way; null when the fallback simply broke it. */
  protected_camper_cm: number | null
}

/** A camper with a family request the solver could have met, and none was. */
export interface CamperWithoutFamilyRequestRaw {
  person_cm: number
  bunk_name: string
}

/** A SolverRun plus the optional failure diagnostics (#1638) and Stream C\'s
 * overflow_used (number of bunks the solver placed at 13-cap; 0 means clean 12-cap). */
export type SolverRunWithDiagnostics = SolverRun & {
  diagnostics?: SolverDiagnostics
  overflow_used?: number
  /** Stream D: true when the break-glass fallback fired (request layer relaxed to place every camper). */
  break_glass_used?: boolean
}

interface ValidationResult {
  valid: boolean
  errors: string[]
  warnings: string[]
  statistics: {
    total_campers: number
    total_bunks: number
    total_capacity: number
    total_requests: number
    campers_with_requests: number
    campers_without_requests: number
    capacity_breakdown?: {
      boys: CapacityBreakdownItem
      girls: CapacityBreakdownItem
      ag: CapacityBreakdownItem
    }
  }
  impossibility_report: ImpossibilityReport
  /** Only Pre-Check's own window reads it. */
  opposed_requests?: OpposedRequests
}

/** Full statistics payload returned by the post-check validation endpoint. */
export interface ValidationStatistics {
  total_campers: number
  assigned_campers: number
  unassigned_campers: number
  total_requests: number
  satisfied_requests: number
  request_satisfaction_rate: number
  /** What stands behind the rate, which is 0 in all three when nothing is met: no request at all, none that counts, or some. */
  request_score?: 'no_requests' | 'none_count' | 'scored'
  bunks_at_capacity: number
  bunks_under_capacity: number
  bunks_over_capacity: number
  material_parent_requests?: number
  satisfied_material_parent_requests?: number
  material_parent_request_satisfaction_rate?: number
  campers_with_unsatisfied_material_parent_requests?: number
  unsatisfied_material_parent_persons?: Array<{ cm_id: number; name: string }>
  /** Campers with no bunk requests at all — hidden as a non-issue in the post-check footer. */
  campers_with_no_requests?: number
  best_effort_parent_requests?: number
  satisfied_best_effort_parent_requests?: number
  best_effort_parent_request_satisfaction_rate?: number
  /** Staff bunk requests (distinct from parent requests). */
  staff_requests?: number
  satisfied_staff_requests?: number
  staff_request_satisfaction_rate?: number
  campers_with_unsatisfied_staff_requests?: number
  /** Count of not_bunk_with constraint violations. */
  negative_request_violations?: number
  /** Campers in bunks with no socially connected peers (isolation risk count). */
  isolation_risks?: number
  field_stats: Record<
    string,
    {
      total: number
      satisfied: number
      satisfaction_rate: number
    }
  >
  negative_request_violations_detail?: Array<{
    requester_cm_id: string
    target_cm_id: string
    requester_name: string
    target_name: string
    bunk_cm_id: string
    bunk_name: string
    session_cm_id: string // Group 65 #1540 — backend BunkRequest.session_cm_id is str
    requester_grade: number | null // Group 65 #1540 — grade-first sort
  }>
  priority_unsuccessfuls?: Array<{
    requester_cm_id: string
    target_cm_id: string
    requester_name: string
    target_name: string
    raw_text: string
    session_cm_id: string // Group 65 #1540
    requester_grade: number | null // Group 65 #1540
  }>
  /** TG-6: camper-level two-tier MP coverage. */
  mp_campers_total?: number
  mp_campers_with_at_least_one_satisfied?: number
  mp_campers_with_all_satisfied?: number
  /** Entirely-impossible MP cohort (families to contact), reconciled vs the final plan. */
  mp_campers_entirely_impossible?: Array<{
    cm_id: number
    name: string
    grade: number
    gender: string
    session_cm_id: number
    reason_codes: string[]
    honored_in_plan: boolean
    /** True when every impossible request was still honored (met via always-place). */
    fully_honored?: boolean
    /** Cabin that met the preference when honored_in_plan; null/absent otherwise. */
    bunk_name?: string | null
  }>
  /** Ids of the requests Pre-Check calls impossible that this plan met anyway. */
  impossible_requests_met?: string[]
  /** TG-polish: one entry per unsatisfied MP request, with names + bunk placement. */
  unsatisfied_material_parent_detail?: Array<{
    requester_cm_id: string
    requester_name: string
    requester_grade?: number | null
    /** "bunk_with" | "not_bunk_with" | "age_preference" — added Stream D Phase 3. */
    request_type?: string
    target_cm_id: string
    /** Camper name for bunk_with/not_bunk_with; preference label ("older"/"younger") for age_preference. */
    target_name: string
    requester_bunk_name: string
    /** "n/a" for age_preference entries. */
    target_bunk_name: string
  }>
  /** Enrolled campers with a cabin, never beds (#2942). All-gender campers are in neither other group. */
  placed_by_area?: Record<'girls' | 'boys' | 'all_gender', { placed: number; enrolled: number }>
}

// Shared cache type for the pre-check query — written by PreValidateRequestsButton
// (via queryClient.setQueryData) and read by ValidateBunkingButton's useQuery.
// Exporting the inferred return type keeps the writer and reader locked together.
export type PreCheckCacheValue = Awaited<ReturnType<typeof solverService.preValidateRequests>>

interface BunkingValidationResult {
  is_valid: boolean
  errors: Array<{
    type: string
    message: string
    details?: Record<string, unknown>
  }>
  warnings: Array<{
    type: string
    message: string
    details?: Record<string, unknown>
  }>
  summary: {
    total_campers: number
    total_bunks: number
    assigned_campers: number
    unassigned_campers: number
    empty_bunks: number
    constraint_violations: number
  }
}

// Get the Solver API URL prefix (internal only)
// All solver endpoints are now under /api/*
const getSolverApiUrl = () => {
  return '/api'
}

const SOLVER_API_URL = getSolverApiUrl()

// Solver runs up to its requested time_limit, then needs a tail to write
// assignments to PocketBase before the run record flips to "completed".
// Without this buffer, a solve that uses its full time_limit appears as a
// frontend timeout even though the backend ultimately succeeds.
export const POLL_BUFFER_SECONDS = 30

export interface SolverRequest {
  session_id: string
  constraints: Constraint[]
  locked_bunks: string[]
}

export interface SolverResponse {
  status: 'success' | 'error'
  solver_run_id?: string
  message?: string
  error?: string
}

export const solverService = {
  async runSolver(
    sessionId: string,
    year: number,
    scenarioId: string | null | undefined,
    fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response>,
    timeLimit: number = 60,
    respectLocks: boolean = true,
    lockedBunkCmIds: number[] = []
  ): Promise<SolverRunWithDiagnostics> {
    try {
      // Call solver API directly
      const response = await fetchWithAuth(`${SOLVER_API_URL}/solver/run`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          session_cm_id: parseInt(sessionId),
          year: year,
          apply_results: false,
          time_limit: timeLimit,
          scenario: scenarioId ?? null,
          respect_locks: respectLocks,
          locked_bunk_cm_ids: lockedBunkCmIds,
        }),
      })

      if (!response.ok) {
        const error = await response.text()
        throw new Error(`Solver API error: ${error}`)
      }

      const result = await response.json()

      if (!result.run_id) {
        throw new Error('No run ID returned from solver')
      }

      // Poll for completion (solver runs async)
      return await this.pollSolverStatus(result.run_id, fetchWithAuth, timeLimit)
    } catch (error) {
      console.error('Solver error:', error)
      throw error
    }
  },

  async pollSolverStatus(
    solverRunId: string,
    fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response>,
    timeLimitSeconds = 60
  ): Promise<SolverRunWithDiagnostics> {
    const effectiveLimit = Math.max(1, Math.floor(timeLimitSeconds))
    const maxAttempts = effectiveLimit + POLL_BUFFER_SECONDS
    // The last poll got no answer: the server was away, or the connection dropped. The run goes on without us, so the
    // next poll asks again. Any other failure is an answer about the run, and final.
    let unanswered: unknown
    // By the clock as well: a failure can take seconds to come, and counting polls would then wait many times too long.
    const deadline = Date.now() + maxAttempts * 1000
    for (let i = 0; i < maxAttempts; i++) {
      let runStatus
      try {
        // Poll the solver service API for status
        const response = await fetchWithAuth(`${SOLVER_API_URL}/solver/run/${solverRunId}`)

        if (!response.ok) {
          const errorText = await response.text()
          throw new ApiError(
            `Failed to get solver status: ${response.status} - ${errorText}`,
            response.status
          )
        }

        runStatus = await response.json()
        unanswered = undefined
      } catch (error) {
        if (!retryRead(0, error as Error) || Date.now() >= deadline) throw error
        unanswered = error
        await new Promise((resolve) => setTimeout(resolve, 1000))
        continue
      }

      if (runStatus.status === 'completed') {
        // Transform the API response to match our SolverRun type
        return {
          id: solverRunId,
          session: runStatus.session_id ?? '',
          status: 'completed',
          started_at: runStatus.started_at ?? new Date().toISOString(),
          completed_at: runStatus.completed_at ?? new Date().toISOString(),
          results: runStatus.results,
          // Stream C: count of bunks at 13-cap; 0 on a clean 12-cap solve.
          overflow_used: runStatus.overflow_used ?? 0,
          // Stream D: true when break-glass relaxed the request layer to place everyone.
          break_glass_used: runStatus.break_glass_used ?? false,
          // Don't include error_message when undefined
          created: runStatus.created_at ?? new Date().toISOString(),
          updated: runStatus.updated_at ?? new Date().toISOString(),
        }
      }

      if (runStatus.status === 'failed') {
        const errorMsg = runStatus.error_message ?? 'Solver failed'
        // #1638: return the failed run carrying structured diagnostics instead of
        // throwing — the caller (useSolverOperations) handles non-completed status.
        return {
          id: solverRunId,
          session: runStatus.session_id ?? '',
          status: 'failed',
          error_message: errorMsg,
          diagnostics: {
            infeasibilityCause: runStatus.infeasibility_cause ?? null,
            localization: runStatus.localization ?? null,
            impossibilityReport: runStatus.impossibility_report ?? null,
          },
          created: runStatus.created_at ?? new Date().toISOString(),
          updated: runStatus.updated_at ?? new Date().toISOString(),
        }
      }

      // Wait 1 second before next poll
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }

    if (unanswered) throw unanswered
    throw new Error('Solver timeout - took longer than expected')
  },

  async applySolverResults(
    solverRunId: string,
    fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response>
  ): Promise<ApplySolverResponse> {
    const response = await sendBatchMove(
      () =>
        fetchWithAuth(`${SOLVER_API_URL}/solver/apply/${solverRunId}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        }),
      'Failed to apply solver results'
    )
    try {
      return (await response.json()) as ApplySolverResponse
    } catch (error) {
      // Saved, but the reply that names any skipped camper was lost on the way.
      throw new BatchMoveError(`Unreadable apply reply: ${String(error)}`, response.status, true)
    }
  },

  // Helper to validate constraints before solving
  validateConstraints(constraints: Constraint[]): string[] {
    const errors: string[] = []

    constraints.forEach((constraint, index) => {
      // Skip validation if using new person1/person2 fields
      if (!constraint.campers) {
        return
      }

      if (constraint.campers.length === 0) {
        errors.push(`Constraint ${index + 1} has no campers`)
      }

      if (constraint.type === 'pair_together' && constraint.campers.length !== 2) {
        errors.push(`Pair constraint ${index + 1} must have exactly 2 campers`)
      }

      if (constraint.type === 'keep_apart' && constraint.campers.length < 2) {
        errors.push(`Keep apart constraint ${index + 1} must have at least 2 campers`)
      }
    })

    return errors
  },

  // Validate bunking assignments
  async validateBunking(
    sessionId: string,
    year: number,
    scenarioId: string | undefined,
    fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response>
  ): Promise<BunkingValidationResult> {
    try {
      const response = await fetchWithAuth(`${SOLVER_API_URL}/validate-bunking`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          session_cm_id: parseInt(sessionId),
          year: year,
          scenario: scenarioId,
        }),
      })

      if (!response.ok) {
        const error = await response.text()
        throw new ApiError(`Validation API error: ${error}`, response.status)
      }

      const result = await response.json()
      return result
    } catch (error) {
      console.error('Validation error:', error)
      throw error
    }
  },

  // Clear all assignments in a scenario
  async clearScenarioAssignments(
    scenarioId: string,
    year: number,
    fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response>
  ): Promise<{ message: string; deleted_count?: number }> {
    try {
      const response = await fetchWithAuth(`${SOLVER_API_URL}/scenarios/${scenarioId}/clear`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ year }),
      })

      if (!response.ok) {
        const error = await response.text()
        throw new Error(`Clear assignments API error: ${error}`)
      }

      const result = await response.json()
      return result
    } catch (error) {
      console.error('Clear assignments error:', error)
      throw error
    }
  },

  // Pre-validate requests to check for unsatisfiable constraints. `board` is what Optimize would run on: only the
  // answer to "will it stop?" depends on it.
  async preValidateRequests(
    sessionCmId: number,
    year: number,
    fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response>,
    board: { scenarioId?: string | null; lockedBunkCmIds?: number[] } = {}
  ): Promise<ValidationResult> {
    try {
      const response = await fetchWithAuth(`${SOLVER_API_URL}/solver/pre-validate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          session_cm_id: sessionCmId,
          year: year,
          apply_results: false,
          time_limit: 60,
          scenario: board.scenarioId ?? null,
          locked_bunk_cm_ids: board.lockedBunkCmIds ?? [],
        }),
      })

      if (!response.ok) {
        const error = await response.text()
        throw new ApiError(`Pre-validation API error: ${error}`, response.status)
      }

      const result = await response.json()
      return result
    } catch (error) {
      console.error('Pre-validation error:', error)
      throw error
    }
  },

  /** "Leave both": the pair stops asking until one side says something else than `said`. */
  async leavePair(
    { sessionCmId, year, campers, said }: LeftPairKey & { said: string },
    fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response>
  ): Promise<PairLeft & { is_yours: boolean }> {
    const response = await fetchWithAuth(`${SOLVER_API_URL}/solver/left-pairs`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ session_cm_id: sessionCmId, year, camper_cm_ids: campers, said }),
    })
    if (!response.ok) throw await toApiError(response, 'Failed to leave the pair', ApiError)
    return (await response.json()) as PairLeft & { is_yours: boolean }
  },

  /** Undo of "Leave both": the pair asks again. */
  async undoLeavePair(
    { sessionCmId, year, campers }: LeftPairKey,
    fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response>
  ): Promise<void> {
    const pair = new URLSearchParams({ session_cm_id: String(sessionCmId), year: String(year) })
    for (const camper of campers) pair.append('camper_cm_ids', String(camper))
    const response = await fetchWithAuth(`${SOLVER_API_URL}/solver/left-pairs?${pair.toString()}`, {
      method: 'DELETE',
    })
    if (!response.ok) throw await toApiError(response, 'Failed to undo', ApiError)
  },

  // Update assignment in a scenario (draft mode)
  async updateScenarioAssignment(
    scenarioId: string,
    personCmId: number,
    bunkCmId: number | null,
    sessionCmId: number,
    year: number,
    fetchWithAuth: (url: string, options?: RequestInit) => Promise<Response>
  ): Promise<{ changed?: boolean }> {
    const response = await fetchWithAuth(`${SOLVER_API_URL}/scenarios/${scenarioId}/assignments`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        session_cm_id: sessionCmId,
        year: year,
        person_id: personCmId,
        bunk_id: bunkCmId,
        updated_by: 'user',
      }),
    })

    if (!response.ok) {
      throw await toApiError(response, 'Failed to update scenario assignment', ApiError)
    }

    return (await response.json()) as { changed?: boolean }
  },

  /** Move several campers in one request: everyone moves or nobody does (kindred#2865). */
  async moveScenarioCampers(
    scenarioId: string,
    sessionCmId: number,
    year: number,
    moves: ScenarioAssignmentMove[],
    fetchWithAuth: FetchWithAuth
  ): Promise<{ changed?: boolean }> {
    const response = await sendBatchMove(
      () =>
        fetchWithAuth(`${SOLVER_API_URL}/scenarios/${scenarioId}/assignments/batch`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ session_cm_id: sessionCmId, year, moves }),
        }),
      'Failed to move campers'
    )
    // Saved already: a reply that can't be read must not turn into "nobody was moved".
    return (await response.json().catch(() => ({}))) as { changed?: boolean }
  },
}
