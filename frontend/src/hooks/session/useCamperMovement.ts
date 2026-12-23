/**
 * Hook for managing camper movement (drag-drop) with scenario awareness
 * Extracted from SessionView.tsx
 */

import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from '../../kit/toast'
import { pb } from '../../lib/pocketbase'
import { CampersMoveError, solverService } from '../../services/solver'
import { graphCacheService } from '../../services/GraphCacheService'
import type { ScenarioAssignmentMove } from '../../types/api-generated'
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

/** One camper's destination; `bunkId` null unassigns them. */
export interface CamperMove {
  camperId: string
  bunkId: string | null
}

export interface UseCamperMovementReturn {
  /** Move a camper to a bunk (or unassigned if bunkId is null) */
  moveCamper: (camperId: string, bunkId: string | null) => Promise<void>
  /**
   * Move several campers in one request: everyone moves or nobody does. Shows no toast; the caller
   * knows what the action was (`moveFailureMessage` words a failure).
   */
  moveCampers: (moves: CamperMove[]) => Promise<void>
  /** Whether a move is in progress */
  isMoving: boolean
}

/** What to tell staff when `moveCampers` rejects. "Nobody was moved" is said only when that is certain. */
export function moveFailureMessage(action: string, error: unknown): string {
  if (error instanceof CampersMoveError && error.outcomeUnknown) {
    return `${action}: the save could not be confirmed. Check the board before trying again.`
  }
  return `${action} failed — nobody was moved`
}

interface ResolvedCamper {
  personCmId: number
  sessionCmId: number
}

/**
 * Resolve a camper ID to person and session CampMinder IDs
 */
async function resolveCamperIds(camperId: string): Promise<ResolvedCamper> {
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
  try {
    const bunk = await pb.collection('bunks').getOne(bunkId)
    return bunk.cm_id
  } catch (error) {
    console.error('Failed to get bunk:', error)
    throw new Error(`Failed to get bunk with ID ${bunkId}`, { cause: error })
  }
}

/**
 * CampMinder owns production bunk assignments, so a move only ever lands in a
 * scenario's drafts. The board never moves anyone without one open.
 */
function requireScenario(scenario: { id: string } | null): string {
  if (!scenario?.id) {
    throw new Error(
      'Open a scenario to move campers. Production bunk assignments come from CampMinder.'
    )
  }
  return scenario.id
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

  // Everything the board and its graphs read out of the drafts a move changes.
  const refreshAfterMove = () => {
    void queryClient.invalidateQueries({ queryKey: ['campers', selectedSession] })
    void queryClient.invalidateQueries({ queryKey: queryKeys.bunkRequestStatus() })
    void queryClient.invalidateQueries({ queryKey: queryKeys.allBunkRequestsPrefix() })
    // Issue #1040 / #1041 — graph borders + satisfaction must refresh after move.
    invalidateAssignmentDerivedQueries(queryClient)

    // Invalidate graph cache for the session
    const sessionCmId = parseInt(selectedSession, 10)
    if (!isNaN(sessionCmId)) {
      graphCacheService.invalidate(sessionCmId)
    }
  }

  const mutation = useMutation({
    mutationFn: async ({ camperId, bunkId }: CamperMove) => {
      const scenarioId = requireScenario(currentScenario)
      const { personCmId, sessionCmId } = await resolveCamperIds(camperId)
      const bunkCmId = bunkId ? await getBunkCmId(bunkId) : null

      return await updateScenarioAssignment(
        scenarioId,
        personCmId,
        bunkCmId,
        sessionCmId,
        currentYear,
        fetchWithAuth
      )
    },
    onSuccess: (response) => {
      // Always invalidate queries to keep UI in sync
      refreshAfterMove()
      onPendingMoveCleared?.()

      // Only show success message if something actually changed (backend returns changed: true/false)
      const wasChanged = (response as { changed?: boolean } | null)?.changed !== false
      if (wasChanged) {
        toast.success('Camper moved successfully')
      }
    },
    onError: (error) => {
      console.error('Failed to move camper:', error)
      toast.error('Failed to move camper')
    },
  })

  const batchMutation = useMutation({
    mutationFn: async (moves: CamperMove[]) => {
      const scenarioId = requireScenario(currentScenario)
      const bunkIds = [...new Set(moves.flatMap(({ bunkId }) => (bunkId ? [bunkId] : [])))]
      const [people, bunkCmIds] = await Promise.all([
        Promise.all(moves.map((move) => resolveCamperIds(move.camperId))),
        Promise.all(bunkIds.map(getBunkCmId)),
      ])
      const cmIdByBunk = new Map(bunkIds.map((id, i) => [id, bunkCmIds[i] as number]))

      // A camper enrolled in a main session and its all-gender one has a card for each, but one row per
      // scenario, so they are sent once.
      const byPerson = new Map<number, ScenarioAssignmentMove>()
      moves.forEach(({ bunkId }, i) => {
        const { personCmId, sessionCmId } = people[i] as ResolvedCamper
        if (byPerson.has(personCmId)) return
        byPerson.set(personCmId, {
          person_id: personCmId,
          bunk_id: bunkId ? (cmIdByBunk.get(bunkId) as number) : null,
          session_cm_id: sessionCmId,
        })
      })

      await solverService.moveScenarioCampers(
        scenarioId,
        parseInt(selectedSession, 10),
        currentYear,
        [...byPerson.values()],
        fetchWithAuth
      )
    },
    // After a failure too: a refusal can mean the board was out of date, and an
    // unconfirmed save may have landed.
    onSettled: () => {
      refreshAfterMove()
      onPendingMoveCleared?.()
    },
  })

  const moveCamper = async (camperId: string, bunkId: string | null) => {
    await mutation.mutateAsync({ camperId, bunkId })
  }

  const moveCampers = async (moves: CamperMove[]) => {
    if (moves.length === 0) return
    await batchMutation.mutateAsync(moves)
  }

  return {
    moveCamper,
    moveCampers,
    isMoving: mutation.isPending || batchMutation.isPending,
  }
}
