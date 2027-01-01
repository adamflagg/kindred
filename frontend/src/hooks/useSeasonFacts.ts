/**
 * A season's aid application deadline and whether Round 1 has locked it (kindred#3236).
 *
 * The deadline is a season fact, not a versioned aid rule: staff set it on Manage › Registration, and it locks once the
 * season's Round 1 posts. Three readers share one key: that page's card, Season › Rules (read-only, with a link back), and
 * nothing else reads it directly (Camperships reads it through the approved rules and the server's report defaults).
 *
 * The read inherits the app's cache defaults. What keeps it fresh is every writer: the two saves below, a round posted
 * or undone (the lock) and an approval of the aid rules (the sessions not running) all go through
 * `invalidateAidMoneyQueries`, and the lodging board's cancelled weekends through `WeekendStatusPanel`. They refresh
 * every season's read, since Copy from last year reads two. The server refuses a locked save either way.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { SeasonFactsOut, SessionPriceIn, SessionPriceOut } from '../types/api-generated'
import { ApiError, toApiError } from '../services/apiError'
import { invalidateAidMoneyQueries, queryKeys } from '../utils/queryKeys'
import { useApiWithAuth } from './useApiWithAuth'

export type SeasonFacts = SeasonFactsOut
export type SessionPrice = SessionPriceOut
export type SessionPriceChange = SessionPriceIn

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
 * sentence. On success every read of the deadline refreshes, all through `invalidateAidMoneyQueries`: this key; the
 * approved rules (the milestones section's deadline is filled from here); the scenario and what-if reads (their Round 1
 * request set cuts on it); the reports (their "received through" date defaults to it); Today and the household reads.
 *
 * This save and the prices' take their season with each call, never from the hook: a mutation runs with the latest
 * render's values, so one that starts, or ends, after staff picked another season would use that one.
 */
export function useSetAidDeadline() {
  const { fetchWithAuth } = useApiWithAuth()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      year,
      deadline,
    }: {
      year: number
      deadline: string | null
    }): Promise<SeasonFacts> => {
      const response = await fetchWithAuth(`/api/season-facts/${String(year)}/aid-deadline`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ application_deadline: deadline }),
      })
      if (!response.ok)
        throw await toApiError(response, 'Could not save the deadline', SeasonFactsError)
      return (await response.json()) as SeasonFacts
    },
    onSuccess: (facts, { year }) => {
      queryClient.setQueryData(queryKeys.seasonFacts(year), facts)
    },
    onSettled: () => invalidateAidMoneyQueries(queryClient),
  })
}

/**
 * Save the rows of session prices that changed, all or nothing (Manage › Registration's Save, and its Copy from last year).
 * A 409 (Round 1 has posted) and a 422 (a lone family rate, a value of zero or less, an unknown session) reject with
 * the server's own sentence. Prices price the forecast and every aid screen, so on settle every read of one refreshes:
 * the forecast and Today, which read the session price server-side (the server clears its own metrics cache on the
 * write); this key and the aid reads, which `invalidateAidMoneyQueries` covers (the approved rules and the scenario
 * reads price from the same session rows); and the what-if sensitivity read, which that refresh skips.
 */
export function useSetSessionPrices() {
  const { fetchWithAuth } = useApiWithAuth()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      year,
      prices,
    }: {
      year: number
      prices: readonly SessionPriceIn[]
    }): Promise<SeasonFacts> => {
      const response = await fetchWithAuth(`/api/season-facts/${String(year)}/session-prices`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prices }),
      })
      if (!response.ok)
        throw await toApiError(response, 'Could not save the prices', SeasonFactsError)
      return (await response.json()) as SeasonFacts
    },
    onSuccess: (facts, { year }) => {
      queryClient.setQueryData(queryKeys.seasonFacts(year), facts)
    },
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.forecastRoot() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.todayRoot() }),
        invalidateAidMoneyQueries(queryClient),
        // The whole scenarios prefix, sensitivity included: its key holds no prices, and the server prices each
        // what-if with today's session prices, so the refresh that skips it (SCENARIO_REFRESH) would leave it stale.
        queryClient.invalidateQueries({ queryKey: queryKeys.aidScenariosPrefix() }),
      ]).then(() => undefined),
  })
}
