import { useCallback } from 'react'
import { useQuery } from '@tanstack/react-query'

import { ApiError, toApiError } from '../services/apiError'
import type { NightlyDeclinesResponse } from '../types/api-generated'
import type { BunkRequestsResponse } from '../types/pocketbase-types'
import { queryKeys } from '../utils/queryKeys'
import { useApiWithAuth } from './useApiWithAuth'

/**
 * What the nightly sync will do to a Bunk With this camper asks for in that session: the sentence that says it
 * declines it, by the camper asked for, or undefined where it keeps it. The server runs the sync's own rule, so
 * nothing here decides. The sync keeps a Not Bunk With of the same two, so callers ask for a Bunk With alone.
 *
 * It only warns, so nothing waits for it and a failed read says nothing: "All-gender" still stands beside the name.
 */
export function useNightlyDeclines({
  requesterId,
  sessionId,
  year,
  enabled,
}: {
  requesterId: number | undefined
  /** The session the request is filed in, which for a camper in an all-gender cabin is not the page's. */
  sessionId: number | undefined
  year: number | undefined
  enabled: boolean
}): (requesteeId: number | null | undefined) => string | undefined {
  const { fetchWithAuth } = useApiWithAuth()
  const { data } = useQuery({
    queryKey: queryKeys.nightlyDeclines(requesterId ?? 0, sessionId ?? 0, year ?? 0),
    enabled: enabled && !!requesterId && !!sessionId && !!year,
    queryFn: async () => {
      const response = await fetchWithAuth(
        `/api/requests/nightly-declines?requester_id=${requesterId}&session_id=${sessionId}&year=${year}`
      )
      if (!response.ok) {
        throw await toApiError(response, 'Failed to check the nightly sync', ApiError)
      }
      return ((await response.json()) as NightlyDeclinesResponse).declines
    },
  })
  return useCallback(
    (requesteeId) => (enabled && requesteeId ? data?.[String(requesteeId)] : undefined),
    [data, enabled]
  )
}

/** The same sentence for a stored request about to be approved: the nightly sync declines it again. */
export function useApprovalWarning(request: BunkRequestsResponse | undefined): string | undefined {
  const declined = useNightlyDeclines({
    requesterId: request?.requester_id,
    sessionId: request?.session_id,
    year: request?.year,
    enabled: request?.request_type === 'bunk_with' && !!request.requestee_id,
  })
  return declined(request?.requestee_id)
}
