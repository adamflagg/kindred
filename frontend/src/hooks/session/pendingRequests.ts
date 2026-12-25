/**
 * Which bunk requests belong to a session, in one place: the Requests tab's list, its "Requests (N)" label and
 * the Sessions page's "N review" number all read through here, so they cannot disagree.
 */
import { useQueries, useQuery } from '@tanstack/react-query'
import { pb } from '../../lib/pocketbase'
import type { Session } from '../../types/app-types'
import { NOT_MERGED_AWAY } from '../../utils/bunkRequestFilters'
import { queryKeys } from '../../utils/queryKeys'
import { boardYearSessionsQuery, childPlanCountsQuery } from './boardYearSessions'
import { getAgSessions } from './useSessionHierarchy'

/** The sessions' requests, without the ones merged into another. */
export function liveRequestsFilter(sessionCmIds: readonly number[], year: number): string {
  const sessions = sessionCmIds.map((id) => `session_id = ${id}`).join(' || ')
  return `(${sessions}) && year = ${year} && ${NOT_MERGED_AWAY}`
}

/** How many of the sessions' requests wait for a person. Under the 'bunk-requests' key, so every request change refreshes it. */
export function pendingRequestsCountQuery(sessionCmIds: readonly number[], year: number) {
  return {
    queryKey: queryKeys.bunkRequestsCount(
      String(sessionCmIds[0] ?? ''),
      year,
      'pending',
      sessionCmIds.toSorted((a, b) => a - b)
    ),
    queryFn: async (): Promise<number> => {
      const counts = await Promise.all(
        sessionCmIds.map(async (id) => {
          // One row a page: only the total is read.
          const page = await pb.collection('bunk_requests').getList(1, 1, {
            filter: `${liveRequestsFilter([id], year)} && status = "pending"`,
          })
          return page.totalItems
        })
      )
      return counts.reduce((sum, n) => sum + n, 0)
    },
  }
}

/**
 * Each session's pending requests by its CampMinder id, as its own Requests tab counts them: its all-gender
 * sessions in, the sessions embedded in it out. A session whose count is not in yet, or failed, is absent.
 */
export function usePendingRequestCounts(
  sessions: ReadonlyArray<Pick<Session, 'cm_id'>>,
  year: number
): ReadonlyMap<number, number> {
  const { data: yearSessions = [] } = useQuery({
    ...boardYearSessionsQuery(year),
    enabled: sessions.length > 0,
  })
  const asked = yearSessions.filter((s) => sessions.some((one) => one.cm_id === s.cm_id))
  const planCounts = useQueries({
    queries: asked.map((s) => childPlanCountsQuery(year, s, yearSessions)),
  })
  const scopes = asked.flatMap((s, i) => {
    const plans = planCounts[i]?.data
    if (plans === undefined) return []
    return [[s.cm_id, ...getAgSessions(s, yearSessions, plans, true).map((ag) => ag.cm_id)]]
  })
  const counts = useQueries({
    queries: scopes.map((ids) => pendingRequestsCountQuery(ids, year)),
  })
  return new Map(
    scopes.flatMap(([id], i) => {
      const count = counts[i]?.data
      return id === undefined || count === undefined ? [] : [[id, count] as const]
    })
  )
}
