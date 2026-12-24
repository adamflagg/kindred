/**
 * The year's camp_sessions, read once for the whole bunking board.
 *
 * useSessionHierarchy, useSessionBunks and useSessionCampers all need session records. They go
 * through this one query (same key, so React Query dedupes in-flight and cached reads) instead of
 * each asking PocketBase for the same rows.
 */
import type { QueryClient } from '@tanstack/react-query'
import { pb } from '../../lib/pocketbase'
import { queryKeys } from '../../utils/queryKeys'
import type { Session } from '../../types/app-types'

export function boardYearSessionsQuery(year: number) {
  return {
    queryKey: queryKeys.boardYearSessions(year),
    queryFn: (): Promise<Session[]> =>
      pb.collection<Session>('camp_sessions').getFullList({
        filter: `year = ${year}`,
        sort: 'cm_id',
      }),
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
