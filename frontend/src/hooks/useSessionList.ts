import { useQuery } from '@tanstack/react-query'

import { pb } from '../lib/pocketbase'
import { ApiError } from '../services/apiError'
import { queryKeys } from '../utils/queryKeys'
import { useApiWithAuth, type FetchOptions } from './useApiWithAuth'
import { useYear } from './useCurrentYear'
import { RUNNING_FILTER } from '../utils/cancelled'

interface RawSession {
  id: string
  cm_id: number
  name: string
  year: number
  retired_at?: string
}

/** Enrolled, live attendees per camp_sessions RECORD id (not cm_id). */
type EnrolledCounts = Record<string, number>

/**
 * One GROUP BY on the server (pocketbase/enrolledcounts) instead of paging every enrolled
 * attendee of the year into the browser to count them (#3198 fix 5). Same definition:
 * `year = N && status_id = 2 && retired_at = ""`, under the attendees list rule.
 */
async function fetchEnrolledCounts(
  fetchWithAuth: (url: string, options?: FetchOptions) => Promise<Response>,
  year: number
): Promise<EnrolledCounts> {
  const res = await fetchWithAuth(`/api/custom/attendees/enrolled-counts?year=${year}`)
  if (!res.ok) throw new ApiError(`enrolled counts: ${res.status}`, res.status)
  const body = (await res.json()) as { counts: EnrolledCounts }
  return body.counts
}

export interface SessionListItem {
  id: string
  cm_id: number
  name: string
  year: number
  attendee_count: number
  /** '' while CampMinder still returns the session (PERSON-RETIRE, OD-08). */
  retired_at: string
}

// The solver session list mirrors the bunking board's SessionList — only main +
// embedded sessions, sorted by start_date then cm_id. AG sessions roll up into
// their parent main session at solve time (the solver fetches the parent and
// pulls its AG children via parent_id), so AG entries don't need their own row.
// It is also Pre-validate's cm_id -> name lookup, so a session CampMinder no longer returns is KEPT and carries
// its stamp; the solver debug pickers hide it where they draw options (PERSON-RETIRE, OD-08 "the mix").
export function useSessionList() {
  const year = useYear()
  const { fetchWithAuth } = useApiWithAuth()
  return useQuery<SessionListItem[]>({
    queryKey: queryKeys.allSessionsList(year),
    queryFn: async () => {
      const [sessions, countsBySession] = await Promise.all([
        pb.collection('camp_sessions').getFullList({
          filter: `year = ${year} && (session_type = "main" || session_type = "embedded") && ${RUNNING_FILTER}`,
          sort: 'start_date,cm_id',
        }),
        fetchEnrolledCounts(fetchWithAuth, year),
      ])
      return (sessions as unknown as RawSession[]).map((r) => ({
        id: r.id,
        cm_id: r.cm_id,
        name: r.name,
        year: r.year,
        attendee_count: countsBySession[r.id] ?? 0,
        retired_at: r.retired_at ?? '',
      }))
    },
  })
}
