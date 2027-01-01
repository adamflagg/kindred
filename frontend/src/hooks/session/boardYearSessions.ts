/**
 * The year's camp_sessions, read once for the whole bunking board.
 *
 * useSessionHierarchy, useSessionBunks and useSessionCampers all need session records. They go
 * through this one query (same key, so React Query dedupes in-flight and cached reads) instead of
 * each asking PocketBase for the same rows. A cancelled session is not among them, so its address opens nothing.
 */
import type { QueryClient } from '@tanstack/react-query'
import { pb } from '../../lib/pocketbase'
import { queryKeys } from '../../utils/queryKeys'
import type { Session } from '../../types/app-types'
import { RUNNING_FILTER } from '../../utils/cancelled'

export function boardYearSessionsQuery(year: number) {
  return {
    queryKey: queryKeys.boardYearSessions(year),
    queryFn: (): Promise<Session[]> =>
      pb.collection<Session>('camp_sessions').getFullList({
        filter: `year = ${year} && ${RUNNING_FILTER}`,
        sort: 'cm_id',
      }),
  }
}

/**
 * How many cabins are planned in each session under a parent, by PocketBase session id; empty when it has none under it.
 * The board leaves out an all-gender or embedded session with no cabins.
 */
export function childPlanCountsQuery(
  year: number,
  parent: Session | null,
  yearSessions: readonly Session[]
) {
  return {
    queryKey: ['session-bunk-plan-counts', year, parent?.cm_id],
    queryFn: async (): Promise<Record<string, number>> => {
      const children = parent ? yearSessions.filter((s) => s.parent_id === parent.cm_id) : []
      if (children.length === 0) return {}

      const filter = `(${children.map((s) => `session = "${s.id}"`).join(' || ')}) && year = ${year}`
      const bunkPlans = await pb
        .collection('bunk_plans')
        .getFullList<{ session: string }>({ filter })
      const counts: Record<string, number> = {}
      for (const bp of bunkPlans) {
        counts[bp.session] = (counts[bp.session] ?? 0) + 1
      }
      return counts
    },
  }
}

/** Find one session by CampMinder id in the shared year list; undefined when the year has none. */
export async function findBoardSession(
  queryClient: QueryClient,
  year: number,
  cmId: number
): Promise<Session | undefined> {
  // The read that asked retries as a whole; retrying in here too would make 16 tries of its 4.
  const sessions = await queryClient.fetchQuery({ ...boardYearSessionsQuery(year), retry: false })
  return sessions.find((s) => s.cm_id === cmId)
}
