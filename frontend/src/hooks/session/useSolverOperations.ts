/**
 * Hook for managing solver operations (run, apply, clear)
 * Extracted from SessionView.tsx
 *
 * This hook encapsulates:
 * - Running the solver
 * - Auto-applying results
 * - Clearing scenario assignments
 * - Error handling with helpful messages
 */

import { useState, useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from '../../kit/toast'
import {
  skippedHeading,
  solverService,
  type BrokenStaffSeparationRaw,
  type CamperWithoutFamilyRequestRaw,
  type ParentNbwYieldRaw,
  type SolverDiagnostics,
} from '../../services/solver'
import { moveFailureMessage } from '../../services/batchMove'
import type { SkippedCamper } from '../../types/api-generated'
import { queryKeys } from '../../utils/queryKeys'
import { invalidateAssignmentDerivedQueries } from '../../utils/queryInvalidation'
import { askConfirm } from '../../kit/confirm'

/** What a save left undone. `failure` is what to tell staff when none of it was confirmed. */
interface SaveOutcome {
  failure?: string
  skipped: SkippedCamper[]
}

/** A delayed save's problems. The run's dialog may still be open over the toast, so it stays until dismissed. */
function toastSaveProblems({ failure, skipped }: SaveOutcome): void {
  const people = skipped.map(({ name, reason }) => `${name} (${reason})`).join(', ')
  const message = failure ?? (people && `${skippedHeading(skipped.length)}: ${people}`)
  if (message) toast.error(message, { duration: Infinity })
}

/** Type for fetchWithAuth function from useApiWithAuth */
export type FetchWithAuthFn = (
  url: string,
  options?: RequestInit & { skipAuth?: boolean }
) => Promise<Response>

export interface SolverStats {
  satisfied_request_count?: number
  satisfied_constraints?: number
  total_requests?: number
  total_constraints?: number
  assignments_changed?: number
  new_assignments?: number
  request_validation?: {
    impossible_requests: number
    affected_campers: number
    parent_nbw_yielded?: ParentNbwYieldRaw[]
    staff_separations_broken?: BrokenStaffSeparationRaw[]
    campers_without_family_request?: CamperWithoutFamilyRequestRaw[]
  }
}

export interface SolverRunResult {
  id: string
  status: 'completed' | 'failed' | 'pending' | 'running'
  error_message?: string
  diagnostics?: SolverDiagnostics
  results?: {
    stats?: SolverStats
  }
}

interface ScenarioOption {
  id: string
  name: string
}

export interface UseSolverOperationsOptions {
  selectedSession: string
  currentYear: number
  currentScenario: ScenarioOption | null
  scenarios: ScenarioOption[]
  autoApplyEnabled: boolean
  autoApplyTimeout: number
  fetchWithAuth: FetchWithAuthFn
  respectLocks: boolean
  lockedBunkCmIds: number[]
}

export interface SolverRunResultWithStats {
  success: boolean
  /** The run found cabins but they were not saved; `errorMessage` says what to tell staff. */
  saveFailed?: true
  /** On a success, whether the cabins are saved by now: not when staff said no, or while a delayed save waits. */
  saved?: boolean
  /** Campers the save had nowhere to put, on a success. */
  skipped?: SkippedCamper[]
  stats?: SolverStats | undefined
  errorMessage?: string | undefined
  diagnostics?: SolverDiagnostics | undefined
}

export interface UseSolverOperationsReturn {
  /** Whether solver is currently running */
  isSolving: boolean
  /** Whether results are being applied */
  isApplyingResults: boolean
  /** Captured scenario ID during solver run (for UI indicator) */
  capturedScenarioId: string | null
  /** Run the solver and optionally auto-apply results. Returns stats on success. */
  handleRunSolver: (timeLimit?: number) => Promise<SolverRunResultWithStats>
  /** Clear all assignments in the current scenario */
  handleClearAssignments: () => Promise<void>
  /** Whether clearing is possible (only in scenario mode) */
  canClearAssignments: boolean
}

export function useSolverOperations({
  selectedSession,
  currentYear,
  currentScenario,
  scenarios: _scenarios,
  autoApplyEnabled,
  autoApplyTimeout,
  fetchWithAuth,
  respectLocks,
  lockedBunkCmIds,
}: UseSolverOperationsOptions): UseSolverOperationsReturn {
  const queryClient = useQueryClient()
  const [isSolving, setIsSolving] = useState(false)
  const [isApplyingResults, setIsApplyingResults] = useState(false)
  const [capturedScenarioId, setCapturedScenarioId] = useState<string | null>(null)

  const canClearAssignments = currentScenario !== null

  /** Save a finished run to its scenario and refresh the board, whether or not the save worked. */
  const applyResults = useCallback(
    async (runId: string): Promise<SaveOutcome> => {
      setIsApplyingResults(true)
      let outcome: SaveOutcome
      try {
        const { skipped } = await solverService.applySolverResults(runId, fetchWithAuth)
        outcome = { skipped }
      } catch (error) {
        console.error('Failed to apply solver results:', error)
        outcome = {
          failure: moveFailureMessage('Saving the solver results', error),
          skipped: [],
        }
      }

      // After a failure too: a refusal can mean the board was out of date, and an unconfirmed save may have landed.
      // Issue #1040 / #1041 — graph borders + satisfaction must refresh after re-assign.
      invalidateAssignmentDerivedQueries(queryClient)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['campers', selectedSession] }),
        queryClient.invalidateQueries({ queryKey: ['bunks', selectedSession] }),
        queryClient.invalidateQueries({ queryKey: queryKeys.bunkRequestStatus() }),
        queryClient.invalidateQueries({ queryKey: ['all-sessions'] }),
        queryClient.invalidateQueries({ queryKey: queryKeys.allBunkRequestsPrefix() }),
      ])

      setIsApplyingResults(false)
      setCapturedScenarioId(null)
      return outcome
    },
    [selectedSession, fetchWithAuth, queryClient]
  )

  const handleRunSolver = useCallback(
    async (timeLimit: number = 60): Promise<SolverRunResultWithStats> => {
      setIsSolving(true)

      // Capture the current scenario ID at the start of solving
      const solverScenarioId = currentScenario?.id ?? null
      setCapturedScenarioId(solverScenarioId)

      try {
        const solverRun = await solverService.runSolver(
          selectedSession,
          currentYear,
          solverScenarioId,
          fetchWithAuth,
          timeLimit,
          respectLocks,
          lockedBunkCmIds
        )

        if (solverRun.status === 'completed') {
          const stats = solverRun.results?.stats

          // Store stats to return
          const resultStats = stats

          // Stream C: notify staff when the smart solver had to use overflow
          // (pass 1 strict 12-cap was infeasible; pass 2 auto-ran with overflow
          // + lex penalty, using the minimum number of overflowed bunks).
          const overflowed = solverRun.overflow_used ?? 0
          if (overflowed > 0) {
            toast.success(
              `Used overflow on ${overflowed} bunk${overflowed > 1 ? 's' : ''} (13/cabin) — strict 12-cap was infeasible.`,
              { duration: 6000 }
            )
          }

          let saved: SaveOutcome | undefined
          if (autoApplyEnabled && autoApplyTimeout > 0) {
            setTimeout(
              () => void applyResults(solverRun.id).then(toastSaveProblems),
              autoApplyTimeout * 1000
            )
          } else if (
            autoApplyEnabled ||
            askConfirm('Apply results? This will update all camper assignments.')
          ) {
            saved = await applyResults(solverRun.id)
          }
          if (saved?.failure) {
            return { success: false, saveFailed: true, errorMessage: saved.failure }
          }

          // Return success with stats
          return {
            success: true,
            saved: saved !== undefined,
            stats: resultStats,
            skipped: saved?.skipped ?? [],
          }
        } else {
          const errorMessage = solverRun.error_message ?? 'Optimization failed'
          // #1656 — a failed run is returned (not thrown) now that diagnostics
          // ride the result; log a breadcrumb so an infeasible solve still leaves
          // a trace in the console for debugging.
          console.warn('Solver run did not complete:', solverRun.status, errorMessage)
          return { success: false, errorMessage, diagnostics: solverRun.diagnostics }
        }
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : 'Failed to run optimizer'
        console.error('Solver error:', error)
        return { success: false, errorMessage }
      } finally {
        setIsSolving(false)
        if (!autoApplyEnabled) {
          setCapturedScenarioId(null)
        }
      }
    },
    [
      selectedSession,
      currentYear,
      currentScenario,
      autoApplyEnabled,
      autoApplyTimeout,
      fetchWithAuth,
      applyResults,
      respectLocks,
      lockedBunkCmIds,
    ]
  )

  const handleClearAssignments = useCallback(async () => {
    if (!currentScenario) return

    const refreshBoard = async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ['campers', selectedSession],
        }),
        queryClient.invalidateQueries({
          queryKey: ['bunks', selectedSession],
        }),
      ])
      // Issue #1040 / #1041 — graph borders + satisfaction must refresh after clear.
      invalidateAssignmentDerivedQueries(queryClient)
    }

    try {
      // After a failure too: rows go one at a time, so part of the clear may have landed.
      const result = await solverService
        .clearScenarioAssignments(currentScenario.id, currentYear, fetchWithAuth)
        .finally(refreshBoard)

      const message = result.message || 'Assignments cleared successfully'
      toast.success(message)
    } catch (error) {
      console.error('Failed to clear assignments:', error)
      toast.error('Failed to clear assignments')
    }
  }, [currentScenario, currentYear, selectedSession, fetchWithAuth, queryClient])

  return {
    isSolving,
    isApplyingResults,
    capturedScenarioId,
    handleRunSolver,
    handleClearAssignments,
    canClearAssignments,
  }
}
