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
import { sendPick, type OneOrMore, type PickedSessions } from '../utils/analyticsPick'

/** A list of one season read as another's comparison, so it holds the campers behind that comparison's number. */
export interface OtherSeason {
  /** The season on screen, which the session was picked in */
  pickedIn: number
  /** The day the listed season is counted at (its `as_of_date`); null at its final */
  asOf: string | null
}

interface UseDrilldownAttendeesOptions {
  year: number
  filter: DrilldownFilter | null
  sessionCmId?: PickedSessions | undefined
  sessionTypes?: string[] | undefined
  statusFilter?: string[] | undefined
  duration?: OneOrMore<string> | undefined
  /** Today: a picked session that runs in parts lists every part, as its card counts them */
  allParts?: boolean | undefined
  /** Geographic's compare year: city, school and synagogue lists only */
  otherSeason?: OtherSeason | undefined
  /** The season the list's figure is read beside: a session cancelled there is not in the list either */
  beside?: number | undefined
}

export function useDrilldownAttendees({
  year,
  filter,
  sessionCmId,
  sessionTypes,
  statusFilter,
  duration,
  allParts,
  otherSeason,
  beside,
}: UseDrilldownAttendeesOptions) {
  const { fetchWithAuth, isAuthLoading } = useApiWithAuth()
  const { includeTeenPipeline } = useMetricsSession()
  const sessionTypesParam = sessionTypes?.join(',')
  // Use statusOverride from filter if present, otherwise use default statusFilter
  const effectiveStatusFilter = filter?.statusOverride ?? statusFilter
  const statusFilterParam = effectiveStatusFilter?.join(',')
  const compareYear = filter?.retentionContext?.compareYear
  const returnedOnly = filter?.retentionContext?.returnedOnly
  const asOf = otherSeason?.asOf ?? undefined
  // Only a picked session's id needs its season said
  const pickedIn = sessionCmId ? otherSeason?.pickedIn : undefined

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
      returnedOnly,
      asOf,
      pickedIn,
      beside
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

      sendPick(params, { sessionCmId })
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
      if (asOf) {
        params.set('as_of', asOf)
      }
      if (pickedIn) {
        params.set('picked_in', String(pickedIn))
      }
      if (beside) {
        params.set('beside', String(beside))
      }
      sendPick(params, { duration })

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
