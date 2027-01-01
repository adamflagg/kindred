/**
 * What staff call a season's sessions (`/api/season-facts/{year}/session-names`): the boxes on Manage › Registration, and
 * the line on the pages that list sessions while one has no short name.
 *
 * The read inherits the app's cache defaults. Its writer is the save below; a sync, which adds sessions and gives a new
 * season last season's names, refreshes every read when it ends.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { ApiError, toApiError } from '../services/apiError'
import type { SeasonSessionNamesOut, SessionNamesIn } from '../types/api-generated'
import { queryKeys } from '../utils/queryKeys'
import { useApiWithAuth } from './useApiWithAuth'

class SessionNamesError extends ApiError {}

const path = (year: number) => `/api/season-facts/${String(year)}/session-names`

/** Needs `registration.manage`: a page that others open too passes `enabled`. */
export function useSessionNames(year: number, { enabled = true }: { enabled?: boolean } = {}) {
  const { fetchWithAuth, isAuthenticated } = useApiWithAuth()
  return useQuery({
    queryKey: queryKeys.sessionNames(year),
    queryFn: async (): Promise<SeasonSessionNamesOut> => {
      const response = await fetchWithAuth(path(year))
      if (!response.ok)
        throw await toApiError(response, 'Could not load the session names', SessionNamesError)
      return (await response.json()) as SeasonSessionNamesOut
    },
    enabled: enabled && isAuthenticated && year > 0,
  })
}

/**
 * Save the names of the sessions listed, all or nothing. A 422 (too long, or another session's) rejects with the
 * server's own sentence. The season comes with each call, as in `useSeasonFacts`'s saves.
 */
export function useSetSessionNames() {
  const { fetchWithAuth } = useApiWithAuth()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      year,
      names,
    }: {
      year: number
      names: readonly SessionNamesIn[]
    }): Promise<void> => {
      const response = await fetchWithAuth(path(year), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ names }),
      })
      if (!response.ok)
        throw await toApiError(response, 'Could not save the names', SessionNamesError)
    },
    onSettled: async (_data, _error, { year }) => {
      // `sessionName` reads a plain module, which this refills (`SessionNamesGate`). It goes first: the read after it is
      // what redraws the open page, and has to find the new names there.
      await queryClient.invalidateQueries({ queryKey: queryKeys.campSessionGivenNames() })
      await queryClient.invalidateQueries({ queryKey: queryKeys.sessionNames(year) })
    },
  })
}
