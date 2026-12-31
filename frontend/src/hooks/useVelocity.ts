/**
 * React Query hook for fetching registration velocity data.
 */

import { useQuery, keepPreviousData } from '@tanstack/react-query'
import { useApiWithAuth } from './useApiWithAuth'
import { ApiError } from '../services/apiError'
import { queryKeys, syncDataOptions } from '../utils/queryKeys'
import type { GenderBasis, VelocityResponse } from '../types/velocity'
import { sendPick, type OneOrMore, type PickedSessions } from '../utils/analyticsPick'

export function useVelocity(
  year: number,
  params: {
    sessionCmId?: PickedSessions | null
    compareYears?: number[]
    sessionTypes?: string
    splitByGender?: boolean
    /** #2898 answer #78: what the split reads; only sent while the split is on. */
    genderBasis?: GenderBasis
    metric?: 'enrollment' | 'cancellation'
    duration?: OneOrMore<string> | null | undefined
  } = {}
) {
  const { fetchWithAuth, isAuthLoading } = useApiWithAuth()

  const searchParams = new URLSearchParams({ year: String(year) })
  sendPick(searchParams, { sessionCmId: params.sessionCmId })
  if (params.compareYears?.length) searchParams.set('compare_years', params.compareYears.join(','))
  if (params.sessionTypes) searchParams.set('session_types', params.sessionTypes)
  if (params.splitByGender) searchParams.set('split_by_gender', 'true')
  const genderBasis = params.splitByGender ? (params.genderBasis ?? 'field') : undefined
  if (genderBasis === 'identity') searchParams.set('gender_basis', genderBasis)
  if (params.metric && params.metric !== 'enrollment') searchParams.set('metric', params.metric)
  sendPick(searchParams, { duration: params.duration })

  return useQuery({
    queryKey: queryKeys.velocity(
      year,
      params.sessionCmId ?? undefined,
      params.compareYears?.join(','),
      params.sessionTypes,
      params.splitByGender,
      params.metric,
      params.duration ?? undefined,
      genderBasis
    ),
    queryFn: async (): Promise<VelocityResponse> => {
      const response = await fetchWithAuth(`/api/metrics/velocity?${searchParams}`)
      if (!response.ok) {
        const error = await response.json().catch(() => ({}))
        throw new ApiError(error.detail ?? 'Failed to fetch velocity data', response.status)
      }
      return response.json()
    },
    enabled: year > 0 && !isAuthLoading,
    placeholderData: keepPreviousData,
    ...syncDataOptions,
  })
}
