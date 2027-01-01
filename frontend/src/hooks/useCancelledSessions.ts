/**
 * The sessions camp cancelled (`/api/season-facts/{year}/cancelled-sessions`): what Manage › Registration's
 * cancellation mode lists, and its one Save.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { ApiError, toApiError } from '../services/apiError'
import type {
  SeasonCancellationsOut,
  SeasonSessionOut,
  SessionCancelledIn,
} from '../types/api-generated'
import { queryKeys, userDataOptions } from '../utils/queryKeys'
import { useApiWithAuth } from './useApiWithAuth'

export type SeasonSession = SeasonSessionOut

class CancelledSessionsError extends ApiError {}

const path = (year: number) => `/api/season-facts/${String(year)}/cancelled-sessions`

/** Read only while the mode is open. Short-lived, as it says who is still enrolled right before staff decide on it. */
export function useCancelledSessions(year: number) {
  const { fetchWithAuth, isAuthenticated } = useApiWithAuth()
  return useQuery({
    queryKey: queryKeys.cancelledSessions(year),
    queryFn: async (): Promise<SeasonCancellationsOut> => {
      const response = await fetchWithAuth(path(year))
      if (!response.ok)
        throw await toApiError(response, 'Could not load the sessions', CancelledSessionsError)
      return (await response.json()) as SeasonCancellationsOut
    },
    enabled: isAuthenticated && year > 0,
    ...userDataOptions,
  })
}

/**
 * Mark the sessions listed, or take the mark off, all or nothing. A cancelled session leaves nearly every page and
 * figure, so every saved read goes stale: what is on screen is read again now, the rest when it is next opened. No list
 * of them is kept, as one left off it would show the session for half an hour more. The server clears its own caches
 * before it answers.
 */
export function useMarkCancelled() {
  const { fetchWithAuth } = useApiWithAuth()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      year,
      sessions,
    }: {
      year: number
      sessions: readonly SessionCancelledIn[]
    }): Promise<void> => {
      const response = await fetchWithAuth(path(year), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessions }),
      })
      if (!response.ok)
        throw await toApiError(
          response,
          'Could not save the cancelled sessions',
          CancelledSessionsError
        )
    },
    // A save that failed here may still have been written.
    onSettled: () => queryClient.invalidateQueries(),
  })
}
