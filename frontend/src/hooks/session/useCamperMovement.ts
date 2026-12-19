/**
 * Hook for managing camper movement (drag-drop) with scenario awareness
 * Extracted from SessionView.tsx
 */

import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from '../../kit/toast'
import { pb } from '../../lib/pocketbase'
import { solverService } from '../../services/solver'
import { graphCacheService } from '../../services/GraphCacheService'
import type { AttendeesResponse, PersonsResponse } from '../../types/pocketbase-types'
import { queryKeys } from '../../utils/queryKeys'
import { invalidateAssignmentDerivedQueries } from '../../utils/queryInvalidation'

/**
 * Parsed camper ID result
 */
export interface ParsedCamperId {
  personCmId: number | null
  sessionCmId: number | null
  isComposite: boolean
  legacyId?: string
}

/**
 * Parse a composite camper ID (format: person_cm_id:session_cm_id)
 * or detect legacy format (just an ID string)
 */
export function parseCompositeCamperId(camperId: string): ParsedCamperId {
  if (camperId.includes(':')) {
    const parts = camperId.split(':')
    if (parts.length !== 2) {
      throw new Error(`Invalid camper ID format: ${camperId}`)
    }

    const personCmId = parseInt(parts[0] as string, 10)
    const sessionCmId = parseInt(parts[1] as string, 10)

    if (isNaN(personCmId) || isNaN(sessionCmId)) {
      throw new Error(`Invalid composite camper ID: ${camperId}`)
    }

    return {
      personCmId,
      sessionCmId,
      isComposite: true,
    }
  }

  // Legacy format - just an ID string
  return {
    personCmId: null,
    sessionCmId: null,
    isComposite: false,
    legacyId: camperId,
  }
}

/** Type for fetchWithAuth function */
export type FetchWithAuthFn = (
  url: string,
  options?: RequestInit & { skipAuth?: boolean }
) => Promise<Response>

export interface UseCamperMovementOptions {
  selectedSession: string
  currentYear: number
  currentScenario: { id: string } | null
  fetchWithAuth: FetchWithAuthFn
  onPendingMoveCleared?: () => void
}

/** Options for a single camper move */
export interface MoveCamperOptions {
  /**
   * When true, suppress the per-move success toast. Use this when the caller
   * (e.g. swapBunks orchestrator) will emit its own summary toast after the
   * whole batch resolves. Error toasts are always shown regardless.
   */
  silent?: boolean
}

export interface UseCamperMovementReturn {
  /** Move a camper to a bunk (or unassigned if bunkId is null) */
  moveCamper: (
    camperId: string,
    bunkId: string | null,
    options?: MoveCamperOptions
  ) => Promise<void>
  /** Whether a move is in progress */
  isMoving: boolean
}

/**
 * Resolve a camper ID to person and session CampMinder IDs
 */
async function resolveCamperIds(
  camperId: string
): Promise<{ personCmId: number; sessionCmId: number }> {
  const parsed = parseCompositeCamperId(camperId)

  if (parsed.isComposite && parsed.personCmId && parsed.sessionCmId) {
    return {
      personCmId: parsed.personCmId,
      sessionCmId: parsed.sessionCmId,
    }
  }

  // Legacy format - need to look up the attendee
  if (!parsed.legacyId) {
    throw new Error('Invalid camper ID format')
  }

  const attendee = await pb.collection<AttendeesResponse>('attendees').getOne(parsed.legacyId)

  // Need to fetch the person to get cm_id
  const person = await pb.collection<PersonsResponse>('persons').getOne(attendee.person)
  const personCmId = person['cm_id']

  // Need to fetch the session to get cm_id
  const attendeeSession = await pb.collection('sessions').getOne(attendee.session)
  const sessionCmId = attendeeSession['cm_id']

  return { personCmId, sessionCmId }
}

/**
 * Get bunk CampMinder ID from PocketBase bunk ID
 */
async function getBunkCmId(bunkId: string): Promise<number> {
  const bunk = await pb.collection('bunks').getOne(bunkId)
  return bunk.cm_id
}

/**
 * Update draft assignment in scenario mode
 * Delegates to solverService.updateScenarioAssignment
 */
async function updateScenarioAssignment(
  scenarioId: string,
  personCmId: number,
  bunkCmId: number | null,
  sessionCmId: number,
  year: number,
  fetchWithAuth: FetchWithAuthFn
): Promise<unknown> {
  return solverService.updateScenarioAssignment(
    scenarioId,
    personCmId,
    bunkCmId,
    sessionCmId,
    year,
    fetchWithAuth
  )
}

export function useCamperMovement({
  selectedSession,
  currentYear,
  currentScenario,
  fetchWithAuth,
  onPendingMoveCleared,
}: UseCamperMovementOptions): UseCamperMovementReturn {
  const queryClient = useQueryClient()

  const mutation = useMutation({
    mutationFn: async ({
      camperId,
      bunkId,
    }: {
      camperId: string
      bunkId: string | null
      silent?: boolean
    }) => {
      // CampMinder owns production bunk assignments, so a move only ever lands
      // in a scenario's drafts. The board never calls this without one open.
      if (!currentScenario?.id) {
        throw new Error(
          'Open a scenario to move campers. Production bunk assignments come from CampMinder.'
        )
      }

      // Resolve camper IDs
      const { personCmId, sessionCmId } = await resolveCamperIds(camperId)

      let bunkCmId = null
      if (bunkId) {
        try {
          bunkCmId = await getBunkCmId(bunkId)
        } catch (error) {
          console.error('Failed to get bunk:', error)
          throw new Error(`Failed to get bunk with ID ${bunkId}`, { cause: error })
        }
      }

      return await updateScenarioAssignment(
        currentScenario.id,
        personCmId,
        bunkCmId,
        sessionCmId,
        currentYear,
        fetchWithAuth
      )
    },
    onSuccess: (response, variables) => {
      const { silent } = variables

      // Defensive: the scenario endpoint always returns a body, including for a
      // move to unassigned ({ changed: true }), so this branch should not run.
      if (!response) {
        void queryClient.invalidateQueries({
          queryKey: ['campers', selectedSession],
        })
        void queryClient.invalidateQueries({ queryKey: queryKeys.bunkRequestStatus() })
        void queryClient.invalidateQueries({ queryKey: queryKeys.allBunkRequestsPrefix() })
        // Issue #1040 / #1041 — graph borders + satisfaction must refresh after move.
        invalidateAssignmentDerivedQueries(queryClient)
        onPendingMoveCleared?.()
        if (!silent) {
          toast.success('Camper moved successfully')
        }
        return
      }

      // Check if an actual change occurred (backend returns changed: true/false)
      const wasChanged = (response as { changed?: boolean }).changed !== false

      // Always invalidate queries to keep UI in sync
      void queryClient.invalidateQueries({ queryKey: ['campers', selectedSession] })
      void queryClient.invalidateQueries({ queryKey: queryKeys.bunkRequestStatus() })
      void queryClient.invalidateQueries({ queryKey: queryKeys.allBunkRequestsPrefix() })
      // Issue #1040 / #1041 — graph borders + satisfaction must refresh after move.
      invalidateAssignmentDerivedQueries(queryClient)
      onPendingMoveCleared?.()

      // Invalidate graph cache for the session
      const sessionCmId = parseInt(selectedSession, 10)
      if (!isNaN(sessionCmId)) {
        graphCacheService.invalidate(sessionCmId)
      }

      // Only show success message if something actually changed and not silenced.
      // Callers that orchestrate multi-camper batches (swap, lock-group move)
      // pass silent:true and emit their own single count toast.
      if (wasChanged && !silent) {
        toast.success('Camper moved successfully')
      }
    },
    onError: (error) => {
      console.error('Failed to move camper:', error)
      toast.error('Failed to move camper')
    },
  })

  const moveCamper = async (
    camperId: string,
    bunkId: string | null,
    options?: MoveCamperOptions
  ) => {
    await mutation.mutateAsync({
      camperId,
      bunkId,
      ...(options?.silent ? { silent: true } : {}),
    })
  }

  return {
    moveCamper,
    isMoving: mutation.isPending,
  }
}
