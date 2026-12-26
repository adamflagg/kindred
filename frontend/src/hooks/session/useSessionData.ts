/**
 * Session data fetching hooks
 * Extracted from SessionView.tsx for better separation of concerns
 *
 * A read that fails throws, in any session it covers: React Query then retries it and SessionView
 * says it failed. Caught and returned as [] or 0, it would be cached as an empty board.
 */

import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { Camper, Bunk } from '../../types/app-types'
import { pb } from '../../lib/pocketbase'
import { fetchCampersForSession } from '../../utils/pocketbaseDataFetchers'
import { queryKeys } from '../../utils/queryKeys'
import { findBoardSession } from './boardYearSessions'
import { pendingRequestsCountQuery } from './pendingRequests'

// Exported so tests can assert this key shares a prefix with ['bunk-requests']
// mutations, ensuring React Query prefix-match invalidation covers the count.
export const BUNK_REQUESTS_COUNT_KEY_PREFIX = queryKeys.bunkRequestsCount('', 0)[0]

// ============================================================================
// Types
// ============================================================================

export interface UseSessionBunksOptions {
  selectedSession: string | undefined
  sessionCmId: number | undefined
  agSessions: Array<{ id: string; cm_id: number }>
  currentYear: number
}

export interface UseSessionCampersOptions {
  selectedSession: string | undefined
  agSessions: Array<{ id: string; cm_id: number }>
  currentYear: number
  scenarioId: string | undefined
}

export interface UseBunkRequestsCountOptions {
  selectedSession: string | undefined
  sessionCmId: number | undefined
  currentYear: number
  agSessions: Array<{ cm_id: number }>
}

// ============================================================================
// Pure Helper Functions (testable without React)
// ============================================================================

/**
 * Extract unique bunk IDs from bunk plans, filtering out nulls
 */
export function extractBunkIds(bunkPlans: Array<{ bunk: string | null }>): string[] {
  return [...new Set(bunkPlans.map((bp) => bp.bunk).filter(Boolean))] as string[]
}

/**
 * Filter bunks by AG prefix
 */
export function filterAgBunks<T extends { name: string }>(bunks: T[], includeAg: boolean): T[] {
  return bunks.filter((b) => (includeAg ? b.name.startsWith('AG-') : !b.name.startsWith('AG-')))
}

/**
 * Deduplicate bunks by name, keeping the first occurrence
 */
export function deduplicateBunksByName<T extends { name: string }>(bunks: T[]): T[] {
  const bunkMap = new Map<string, T>()
  bunks.forEach((bunk) => {
    if (!bunkMap.has(bunk.name)) {
      bunkMap.set(bunk.name, bunk)
    }
  })
  return Array.from(bunkMap.values())
}

/**
 * Merge campers, avoiding duplicates by ID
 */
export function mergeCampers<T extends { id: string }>(
  mainCampers: T[],
  additionalCampers: T[]
): T[] {
  const existingIds = new Set(mainCampers.map((c) => c.id))
  const newCampers = additionalCampers.filter((c) => !existingIds.has(c.id))
  return [...mainCampers, ...newCampers]
}

// ============================================================================
// Helper: Fetch bunks for a session
// ============================================================================

async function fetchBunksForSession(
  queryClient: QueryClient,
  sessionCmId: number,
  currentYear: number
): Promise<Bunk[]> {
  // Get session by CampMinder ID, from the board's shared year list
  const session = await findBoardSession(queryClient, currentYear, sessionCmId)

  if (!session) {
    throw new Error(`Session with CampMinder ID ${sessionCmId} not found`)
  }

  if (!session.cm_id) {
    return []
  }

  // Get bunk plans for this session
  const filter = `session = "${session.id}" && year = ${currentYear}`
  const bunkPlans = await pb.collection('bunk_plans').getFullList({ filter })

  if (bunkPlans.length === 0) return []

  // Extract unique bunk IDs
  const bunkIds = extractBunkIds(bunkPlans)
  if (bunkIds.length === 0) return []

  // Fetch bunks - use batched query for small sets, full scan for large
  if (bunkIds.length <= 50) {
    return pb.collection<Bunk>('bunks').getFullList({
      filter: bunkIds.map((id) => `id = "${id}"`).join(' || '),
      sort: 'name',
    })
  } else {
    const allBunks = await pb.collection<Bunk>('bunks').getFullList({ sort: 'name' })
    const bunkIdSet = new Set(bunkIds)
    return allBunks.filter((b) => bunkIdSet.has(b.id))
  }
}

// ============================================================================
// useSessionBunks
// ============================================================================

export function useSessionBunks({
  selectedSession,
  sessionCmId,
  agSessions,
  currentYear,
}: UseSessionBunksOptions) {
  const queryClient = useQueryClient()
  return useQuery({
    queryKey: queryKeys.bunksForSession(
      selectedSession,
      sessionCmId,
      agSessions.map((s) => s.id),
      currentYear
    ),
    queryFn: async (): Promise<Bunk[]> => {
      if (!selectedSession) return []

      const actualSessionCmId = parseInt(selectedSession, 10)
      if (isNaN(actualSessionCmId)) {
        console.error(`Invalid session CampMinder ID: ${selectedSession}`)
        return []
      }

      // For sub-sessions and AG sessions (not the main session), just return their bunks
      if (selectedSession !== sessionCmId?.toString()) {
        return fetchBunksForSession(queryClient, actualSessionCmId, currentYear)
      }

      // For main sessions, we need to handle AG bunks specially
      const allBunks = await fetchBunksForSession(queryClient, actualSessionCmId, currentYear)
      const mainSessionBunks = filterAgBunks(allBunks, false)
      const mainSessionAgBunks = filterAgBunks(allBunks, true)

      // Fetch AG bunks from AG sessions if they exist
      if (agSessions.length > 0) {
        const agBunkPromises = agSessions.map((agSession) =>
          fetchBunksForSession(queryClient, agSession.cm_id, currentYear)
        )
        const agBunksArrays = await Promise.all(agBunkPromises)
        const agBunks = agBunksArrays.flat()

        // Filter to only AG bunks and deduplicate
        const actualAgBunks = filterAgBunks(agBunks, true)
        const uniqueAgBunks = deduplicateBunksByName(actualAgBunks)

        return [...mainSessionBunks, ...uniqueAgBunks]
      }

      // If no AG sessions but we have AG bunks in main session, include them
      if (mainSessionAgBunks.length > 0) {
        return [...mainSessionBunks, ...mainSessionAgBunks]
      }

      return mainSessionBunks
    },
    enabled: !!selectedSession,
  })
}

// ============================================================================
// useSessionCampers
// ============================================================================

export function useSessionCampers({
  selectedSession,
  agSessions,
  currentYear,
  scenarioId,
}: UseSessionCampersOptions) {
  const queryClient = useQueryClient()
  return useQuery({
    queryKey: queryKeys.campersForSession(
      selectedSession,
      agSessions.map((s) => s.id),
      currentYear,
      scenarioId
    ),
    queryFn: async (): Promise<Camper[]> => {
      if (!selectedSession) return []

      const getCampersForSession = async (sessionCmId: string | number): Promise<Camper[]> => {
        const targetSession = await findBoardSession(queryClient, currentYear, Number(sessionCmId))

        if (!targetSession) {
          throw new Error(`Session with CampMinder ID ${sessionCmId} not found`)
        }

        if (!targetSession.cm_id) {
          return []
        }

        return fetchCampersForSession(targetSession.id, currentYear, scenarioId)
      }

      // Get main session campers
      let allCampers = await getCampersForSession(selectedSession)

      // Get AG session campers and merge
      if (agSessions.length > 0) {
        const agCamperPromises = agSessions.map((agSession) =>
          getCampersForSession(agSession.cm_id.toString())
        )
        const agCampersArrays = await Promise.all(agCamperPromises)
        const agCampers = agCampersArrays.flat()

        allCampers = mergeCampers(allCampers, agCampers)
      }

      // Ensure type conformance
      return allCampers.map((camper) => ({ ...camper }))
    },
    enabled: !!selectedSession,
  })
}

// ============================================================================
// useBunkRequestsCount
// ============================================================================

/** The Requests tab's number: the pending requests of the session and, on a main session, of its all-gender ones. */
export function useBunkRequestsCount({
  selectedSession,
  sessionCmId,
  currentYear,
  agSessions,
}: UseBunkRequestsCountOptions) {
  // Embedded sessions (Session 2a, Starter Camp 2) have a view and a count of their own, so they
  // are not in their parent's.
  const sessionCmIds =
    selectedSession === sessionCmId?.toString()
      ? [Number(selectedSession), ...agSessions.map((s) => s.cm_id)]
      : [Number(selectedSession)]
  return useQuery({
    ...pendingRequestsCountQuery(sessionCmIds, currentYear),
    // Until the session is known, nothing says whether its all-gender sessions count.
    enabled: !!selectedSession && sessionCmId !== undefined,
  })
}
