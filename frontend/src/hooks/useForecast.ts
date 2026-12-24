import { useQuery, keepPreviousData } from '@tanstack/react-query'
import { useApiWithAuth } from './useApiWithAuth'
import { ApiError } from '../services/apiError'
import { queryKeys, syncDataOptions } from '../utils/queryKeys'
import type { ForecastPoint, ForecastResponse } from '../types/forecast'

export function useForecast(
  year: number,
  params: {
    sessionCmId?: number | null
    sessionTypes?: string
    point?: ForecastPoint
    duration?: string | null | undefined
    /** Hold the read: the picked opening is not known to be one of this season's yet. */
    hold?: boolean
  }
) {
  const { fetchWithAuth, isAuthLoading } = useApiWithAuth()

  const searchParams = new URLSearchParams({ year: String(year) })
  if (params.sessionCmId) searchParams.set('session_cm_id', String(params.sessionCmId))
  if (params.sessionTypes) searchParams.set('session_types', params.sessionTypes)
  if (params.point != null) {
    searchParams.set(
      typeof params.point === 'string' ? 'opening' : 'day_offset',
      String(params.point)
    )
  }
  if (params.duration) searchParams.set('duration', params.duration)

  return useQuery({
    queryKey: queryKeys.forecast(
      year,
      params.sessionTypes,
      params.sessionCmId ?? undefined,
      params.point ?? undefined,
      params.duration ?? undefined
    ),
    queryFn: async (): Promise<ForecastResponse> => {
      const response = await fetchWithAuth(`/api/metrics/forecast?${searchParams}`)
      if (!response.ok) {
        const error = await response.json().catch(() => ({}))
        throw new ApiError(error.detail ?? 'Failed to fetch forecast', response.status)
      }
      return response.json()
    },
    enabled: year > 0 && !isAuthLoading && !params.hold,
    placeholderData: keepPreviousData,
    ...syncDataOptions,
  })
}
