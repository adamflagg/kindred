/**
 * Hook for fetching drilldown attendees (chart click-through).
 *
 * When a user clicks a chart segment, this hook fetches the matching
 * campers to display in a modal.
 */

import { useQuery } from '@tanstack/react-query'
import type { DrilldownAttendee, DrilldownFilter } from '../types/metrics'
import { ApiError } from '../services/apiError'
import { queryKeys, syncDataOptions } from '../utils/queryKeys'
import { useApiWithAuth } from './useApiWithAuth'
import { useMetricsSession } from './useMetricsSession'

interface UseDrilldownAttendeesOptions {
  year: number
  filter: DrilldownFilter | null
  sessionCmId?: number | undefined
  sessionTypes?: string[] | undefined
  statusFilter?: string[] | undefined
  duration?: string | undefined
  /** Today: a picked session that runs in parts lists every part, as its card counts them */
  allParts?: boolean | undefined
}

export function useDrilldownAttendees({
  year,
  filter,
  sessionCmId,
  sessionTypes,
  statusFilter,
  duration,
  allParts,
}: UseDrilldownAttendeesOptions) {
  const { fetchWithAuth, isAuthLoading } = useApiWithAuth()
  const { includeTeenPipeline } = useMetricsSession()
  const sessionTypesParam = sessionTypes?.join(',')
  // Use statusOverride from filter if present, otherwise use default statusFilter
  const effectiveStatusFilter = filter?.statusOverride ?? statusFilter
  const statusFilterParam = effectiveStatusFilter?.join(',')
  const compareYear = filter?.retentionContext?.compareYear
  const returnedOnly = filter?.retentionContext?.returnedOnly

  return useQuery({
    queryKey: queryKeys.drilldown(
      year,
      filter?.type,
      filter?.value,
      sessionCmId,
      sessionTypesParam,
      statusFilterParam,
      compareYear,
      duration,
      includeTeenPipeline,
      allParts,
      returnedOnly
    ),
    queryFn: async (): Promise<DrilldownAttendee[]> => {
      if (!filter) {
        return []
      }

      const params = new URLSearchParams({
        year: String(year),
        breakdown_type: filter.type,
        breakdown_value: filter.value,
      })

      if (sessionCmId) {
        params.set('session_cm_id', String(sessionCmId))
      }
      if (allParts) {
        params.set('all_parts', 'true')
      }
      if (sessionTypesParam) {
        params.set('session_types', sessionTypesParam)
      }
      if (statusFilterParam) {
        params.set('status_filter', statusFilterParam)
      }
      if (compareYear) {
        params.set('compare_year', String(compareYear))
      }
      if (returnedOnly) {
        params.set('returned_only', 'true')
      }
      if (duration) {
        params.set('duration', duration)
      }

      if (includeTeenPipeline) {
        params.set('include_teen_pipeline', 'true')
      }

      const res = await fetchWithAuth(`/api/metrics/drilldown?${params}`)
      if (!res.ok) {
        const error = await res.json().catch(() => ({}))
        throw new ApiError(
          error.detail ?? `Failed to fetch drilldown data: ${res.statusText}`,
          res.status
        )
      }
      return res.json()
    },
    enabled: !!filter && !isAuthLoading,
    ...syncDataOptions,
  })
}
