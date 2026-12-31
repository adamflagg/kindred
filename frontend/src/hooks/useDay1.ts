import { useQuery, keepPreviousData } from '@tanstack/react-query'
import { useAuth } from '../contexts/AuthContext'
import { useApiWithAuth } from './useApiWithAuth'
import { ApiError } from '../services/apiError'
import { queryKeys, syncDataOptions } from '../utils/queryKeys'
import type { Day1Response } from '../types/day1'
import { sendPick, type OneOrMore, type PickedSessions } from '../utils/analyticsPick'
import { metricsFilter } from './useMetrics'

/** The picker's sessions or lengths (mutually exclusive, like every metrics page). */
export interface Day1Scope {
  sessionCmId?: PickedSessions | undefined
  duration?: OneOrMore<string> | undefined
}

export function useDay1(year: number, sessionTypes?: string, scope?: Day1Scope) {
  const { fetchWithAuth } = useApiWithAuth()
  const { isLoading } = useAuth()

  return useQuery<Day1Response>({
    queryKey: queryKeys.day1(year, sessionTypes, scope?.sessionCmId, scope?.duration),
    queryFn: async () => {
      const params = new URLSearchParams({ year: String(year) })
      if (sessionTypes) params.set('session_types', sessionTypes)
      sendPick(params, metricsFilter(scope ?? {}))
      const response = await fetchWithAuth(`/api/metrics/registration/day1?${params}`)
      if (!response.ok) {
        const error = await response.json().catch(() => ({}))
        throw new ApiError(error.detail ?? 'Failed to fetch Day 1 data', response.status)
      }
      return response.json()
    },
    enabled: !isLoading && year > 0,
    placeholderData: keepPreviousData,
    ...syncDataOptions,
  })
}
