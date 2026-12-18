/**
 * A season's aid application deadline and whether Round 1 has locked it (kindred#3236).
 *
 * The deadline is a season fact, not a versioned aid rule: staff set it on Manage › Registration, and it locks once the
 * season's Round 1 posts. Three readers share one key: that card, Season › Rules (read-only, with a link back), and
 * nothing else reads it directly (Camperships reads it through the approved rules and the server's report defaults).
 *
 * The read inherits the app's cache defaults. What keeps it fresh is the writer: a deadline save refreshes every read
 * of the deadline (`useSetAidDeadline`). The lock arrives when a round posts, in another part of the app; the read
 * catches up on its next mount or refetch, and the server refuses a locked save either way.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { SeasonFactsOut } from '../types/api-generated'
import { ApiError, toApiError } from '../services/apiError'
import { invalidateAidMoneyQueries, queryKeys } from '../utils/queryKeys'
import { useApiWithAuth } from './useApiWithAuth'

export type SeasonFacts = SeasonFactsOut

class SeasonFactsError extends ApiError {}

export function useSeasonFacts(year: number) {
  const { fetchWithAuth, isAuthenticated } = useApiWithAuth()
  return useQuery({
    queryKey: queryKeys.seasonFacts(year),
    queryFn: async (): Promise<SeasonFacts> => {
      const response = await fetchWithAuth(`/api/season-facts/${String(year)}`)
      if (!response.ok)
        throw await toApiError(response, 'Could not load the season', SeasonFactsError)
      return (await response.json()) as SeasonFacts
    },
    enabled: isAuthenticated && year > 0,
  })
}

/**
 * Save (or, with null, clear) the season's aid deadline. A 409 (Round 1 has posted) rejects with the server's own
 * sentence. On success every read of the deadline refreshes: this key; the approved rules (the milestones section's
 * deadline is filled from here); the scenario and what-if reads (their Round 1 request set cuts on it); and the
 * reports (their "received through" date defaults to it), which `invalidateAidMoneyQueries` covers together with
 * Today and the household reads.
 */
export function useSetAidDeadline(year: number) {
  const { fetchWithAuth } = useApiWithAuth()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (deadline: string | null): Promise<SeasonFacts> => {
      const response = await fetchWithAuth(`/api/season-facts/${String(year)}/aid-deadline`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ application_deadline: deadline }),
      })
      if (!response.ok)
        throw await toApiError(response, 'Could not save the deadline', SeasonFactsError)
      return (await response.json()) as SeasonFacts
    },
    onSuccess: (facts) => {
      queryClient.setQueryData(queryKeys.seasonFacts(year), facts)
    },
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.seasonFacts(year) }),
        invalidateAidMoneyQueries(queryClient),
      ]).then(() => undefined),
  })
}
