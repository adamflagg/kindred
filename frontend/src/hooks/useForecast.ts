import { useQuery, keepPreviousData } from '@tanstack/react-query'
import { useApiWithAuth } from './useApiWithAuth'
import { ApiError } from '../services/apiError'
import { queryKeys, syncDataOptions } from '../utils/queryKeys'
import type { ApiForecastPrograms } from '../types/api-types'
import type { ForecastPoint, ForecastResponse } from '../types/forecast'
import { sendPick, type OneOrMore, type PickedSessions } from '../utils/analyticsPick'

/** A picked point as both reads ask for it: a registration day, Day 1 of an opening, or neither for now, as Final is. */
const asked = (point: ForecastPoint | undefined) =>
  point == null || point === 'final' ? undefined : point

function askAt(searchParams: URLSearchParams, point: ForecastPoint | undefined) {
  const at = asked(point)
  if (at === undefined) return
  searchParams.set(typeof at === 'string' ? 'opening' : 'day_offset', String(at))
}

export function useForecast(
  year: number,
  params: {
    sessionCmId?: PickedSessions | null
    sessionTypes?: string
    point?: ForecastPoint
    duration?: OneOrMore<string> | null | undefined
    /**
     * Hold the read: the picked opening or Final is not known to be one of this season's yet, or the week an older
     * season opens on is not known.
     */
    hold?: boolean
  }
) {
  const { fetchWithAuth, isAuthLoading } = useApiWithAuth()

  const searchParams = new URLSearchParams({ year: String(year) })
  sendPick(searchParams, { sessionCmId: params.sessionCmId })
  if (params.sessionTypes) searchParams.set('session_types', params.sessionTypes)
  askAt(searchParams, params.point)
  sendPick(searchParams, { duration: params.duration })

  return useQuery({
    queryKey: queryKeys.forecast(
      year,
      params.sessionTypes,
      params.sessionCmId ?? undefined,
      asked(params.point),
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

/**
 * Forecast's Weekend and Bay Area programs (kindred#3696), read at the same point as the summer tables. The server adds
 * all of summer to them, so `enabled` is false under any narrower pick.
 */
export function useForecastPrograms(year: number, point: ForecastPoint, enabled: boolean) {
  const { fetchWithAuth, isAuthLoading } = useApiWithAuth()
  const searchParams = new URLSearchParams({ year: String(year) })
  askAt(searchParams, point)

  return useQuery({
    queryKey: queryKeys.forecastPrograms(year, asked(point)),
    queryFn: async (): Promise<ApiForecastPrograms> => {
      const response = await fetchWithAuth(`/api/metrics/forecast/programs?${searchParams}`)
      if (!response.ok) {
        const error = await response.json().catch(() => ({}))
        throw new ApiError(
          error.detail ?? 'Failed to fetch the weekend and Bay Area programs',
          response.status
        )
      }
      return response.json()
    },
    enabled: enabled && year > 0 && !isAuthLoading,
    placeholderData: keepPreviousData,
    ...syncDataOptions,
  })
}
