/**
 * Registration › Overview's Session Details with no session picked: the sessions a split or a merge links to several of
 * last year's, with Today's figures for them (each camper once, which a sum of session counts cannot give). Not asked
 * for a picked session, whose cards already count every part.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useApiWithAuth } from './useApiWithAuth'
import { ApiError } from '../services/apiError'
import { queryKeys, syncDataOptions } from '../utils/queryKeys'
import type { ApiOverviewPairs } from '../types/api-types'

export function useOverviewPairs(year: number, compareYear: number | null, enabled: boolean) {
  const { fetchWithAuth, isAuthLoading } = useApiWithAuth()
  return useQuery({
    queryKey: queryKeys.overviewPairs(year, compareYear ?? 0),
    queryFn: async () => {
      const params = new URLSearchParams({ year: String(year), compare_year: String(compareYear) })
      const response = await fetchWithAuth(`/api/metrics/session-pairs?${params.toString()}`)
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { detail?: string }
        throw new ApiError(body.detail ?? 'Failed to fetch session pairs', response.status)
      }
      return (await response.json()) as ApiOverviewPairs
    },
    enabled: enabled && year > 0 && compareYear !== null && !isAuthLoading,
    placeholderData: keepPreviousData,
    ...syncDataOptions,
  })
}
