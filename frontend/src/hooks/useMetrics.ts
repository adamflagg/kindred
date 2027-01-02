/**
 * React Query hooks for metrics API endpoints.
 */

import { useQuery, keepPreviousData } from '@tanstack/react-query'
import { useApiWithAuth } from './useApiWithAuth'
import { ApiError } from '../services/apiError'
import { queryKeys, syncDataOptions } from '../utils/queryKeys'
import type {
  RetentionMetrics,
  RegistrationMetrics,
  HistoricalTrendsResponse,
  WaitlistMetrics,
  CancellationMetrics,
} from '../types/metrics'
import { sendPick, type OneOrMore, type PickedSessions } from '../utils/analyticsPick'

/**
 * Shared filter options for metrics hooks.
 *
 * sessionCmId and duration are mutually exclusive (#567):
 * - sessionCmId: the session picked by CampMinder ID, or several, with the session types picked whole beside them
 * - duration: the session length picked, or several (e.g., "1-week", "2-week")
 * The backend rejects requests with both set (422), and the UI prevents it,
 * but this type also enforces it at compile time.
 */
export type MetricsFilterOptions =
  | { sessionTypes?: string | undefined; sessionCmId: PickedSessions; duration?: undefined }
  | { sessionTypes?: string | undefined; sessionCmId?: undefined; duration: OneOrMore<string> }
  | { sessionTypes?: string | undefined; sessionCmId?: undefined; duration?: undefined }

/**
 * The season `sessionCmId` was picked in, for a compare year: the server reads the sessions of that year the pick
 * compares with (its match by lineage, plus the embedded sessions added to it) and names those in `added_in`.
 */
type PickedIn = number

/**
 * The season shown beside this one (Compare on): a session it cancelled is then in no figure of this year either. Ask it
 * only when something is left out (`useNotCompared`), or the same numbers are read twice.
 */
type Beside = number

export type RegistrationFilterOptions = MetricsFilterOptions & {
  statuses?: string
  /**
   * Read the year as a comparison for this season (decision 7): at the same registration day while
   * that season is live, at its final after. The response's `prior_basis` says which.
   */
  samePointOf?: number
  /** Today's rule (PM-8 A): the same day all year, never the final. Needs `samePointOf`. */
  samePointAllYear?: boolean
  /** Today's rule: a picked session that runs in parts counts every part, each camper once. */
  allParts?: boolean
  pickedIn?: PickedIn
  beside?: Beside
}

/**
 * A compare year read against a season (PM-8 A): Cancellations at the same day while it is live,
 * Waitlist with no comparison then. The response's `prior_basis` says which.
 */
export type CompareFilterOptions = MetricsFilterOptions & {
  samePointOf?: number
  pickedIn?: PickedIn
  beside?: Beside
}

export type HistoricalFilterOptions = MetricsFilterOptions & { years?: string }

/**
 * Build a properly-typed MetricsFilterOptions from loose params.
 *
 * Call sites typically have `sessionCmId: PickedSessions | null` and `duration: OneOrMore<string> | undefined`
 * from the MetricsSessionContext. This helper narrows those wide types into the
 * discriminated union, enforcing mutual exclusivity at runtime.
 *
 * sessionCmId takes priority if both are somehow non-null (shouldn't happen — UI prevents it).
 */
export function metricsFilter(params: {
  sessionTypes?: string | undefined
  sessionCmId?: PickedSessions | null | undefined
  duration?: OneOrMore<string> | null | undefined
}): MetricsFilterOptions {
  if (params.sessionCmId != null) {
    return { sessionTypes: params.sessionTypes, sessionCmId: params.sessionCmId }
  }
  if (params.duration != null) {
    return { sessionTypes: params.sessionTypes, duration: params.duration }
  }
  return { sessionTypes: params.sessionTypes }
}

/**
 * Fetch retention metrics comparing two years.
 */
export function useRetentionMetrics(
  baseYear: number,
  compareYear: number,
  options?: MetricsFilterOptions,
  includeTeenPipeline = false,
  /**
   * Read compareYear as this season's comparison (#3207 PR 11, decision 7): at the registration
   * day `samePointOf` has reached while it is live, final after. The response's prior_basis says which.
   */
  compare?: { samePointOf?: number | undefined; pickedIn?: PickedIn | undefined }
) {
  const { fetchWithAuth, isAuthLoading } = useApiWithAuth()
  const samePointOf = compare?.samePointOf
  const pickedIn = compare?.pickedIn

  return useQuery({
    queryKey: queryKeys.retention(
      baseYear,
      compareYear,
      options?.sessionTypes,
      options?.sessionCmId,
      options?.duration,
      includeTeenPipeline,
      samePointOf,
      pickedIn
    ),
    queryFn: async (): Promise<RetentionMetrics> => {
      const params = new URLSearchParams({
        base_year: baseYear.toString(),
        compare_year: compareYear.toString(),
      })
      if (options?.sessionTypes) {
        params.set('session_types', options.sessionTypes)
      }
      sendPick(params, options ?? {})
      if (includeTeenPipeline) {
        params.set('include_teen_pipeline', 'true')
      }
      if (samePointOf !== undefined) {
        params.set('same_point_of', samePointOf.toString())
      }
      if (pickedIn !== undefined) {
        params.set('picked_in', pickedIn.toString())
      }

      const response = await fetchWithAuth(`/api/metrics/retention?${params}`)
      if (!response.ok) {
        const error = await response.json().catch(() => ({}))
        throw new ApiError(error.detail ?? 'Failed to fetch retention metrics', response.status)
      }
      return response.json()
    },
    enabled: baseYear > 0 && compareYear > 0 && !isAuthLoading,
    placeholderData: keepPreviousData, // Keep showing old data during filter changes
    ...syncDataOptions,
  })
}

/**
 * Fetch registration metrics for a single year.
 */
export function useRegistrationMetrics(year: number, options?: RegistrationFilterOptions) {
  const { fetchWithAuth, isAuthLoading } = useApiWithAuth()

  return useQuery({
    queryKey: queryKeys.registration(
      year,
      options?.sessionTypes,
      options?.statuses,
      options?.sessionCmId,
      options?.duration,
      options?.samePointOf,
      options?.samePointAllYear,
      options?.allParts,
      options?.pickedIn,
      options?.beside
    ),
    queryFn: async (): Promise<RegistrationMetrics> => {
      const params = new URLSearchParams({
        year: year.toString(),
      })
      if (options?.sessionTypes) {
        params.set('session_types', options.sessionTypes)
      }
      if (options?.statuses) {
        params.set('statuses', options.statuses)
      }
      sendPick(params, options ?? {})
      if (options?.samePointOf !== undefined) {
        params.set('same_point_of', options.samePointOf.toString())
      }
      if (options?.samePointAllYear) {
        params.set('same_point_all_year', 'true')
      }
      if (options?.allParts) {
        params.set('all_parts', 'true')
      }
      if (options?.pickedIn !== undefined) {
        params.set('picked_in', options.pickedIn.toString())
      }
      if (options?.beside !== undefined) {
        params.set('beside', options.beside.toString())
      }

      const response = await fetchWithAuth(`/api/metrics/registration?${params}`)
      if (!response.ok) {
        const error = await response.json().catch(() => ({}))
        throw new ApiError(error.detail ?? 'Failed to fetch registration metrics', response.status)
      }
      return response.json()
    },
    enabled: year > 0 && !isAuthLoading,
    placeholderData: keepPreviousData, // Keep showing old data during filter changes
    ...syncDataOptions,
  })
}

/**
 * Fetch historical trends across multiple years.
 * Default: last 5 years (2021-2025).
 *
 * @param options.years - Comma-separated years (e.g., "2021,2022,2023")
 * @param options.sessionTypes - Comma-separated session types (e.g., "main,embedded,ag")
 * @param options.sessionCmId - Filter to the picked session (or several) by CampMinder ID.
 *                      The server finds the same session in each year
 *                      through the session lineage table, so renamed
 *                      sessions show their earlier years.
 */
export function useHistoricalTrends(options?: HistoricalFilterOptions) {
  const { fetchWithAuth, isAuthLoading } = useApiWithAuth()

  return useQuery({
    queryKey: queryKeys.historical(
      options?.years,
      options?.sessionTypes,
      options?.sessionCmId,
      options?.duration
    ),
    queryFn: async (): Promise<HistoricalTrendsResponse> => {
      const params = new URLSearchParams()
      if (options?.years) {
        params.set('years', options.years)
      }
      if (options?.sessionTypes) {
        params.set('session_types', options.sessionTypes)
      }
      sendPick(params, options ?? {})

      const url = params.toString()
        ? `/api/metrics/historical?${params}`
        : '/api/metrics/historical'

      const response = await fetchWithAuth(url)
      if (!response.ok) {
        const error = await response.json().catch(() => ({}))
        throw new ApiError(error.detail ?? 'Failed to fetch historical trends', response.status)
      }
      return response.json()
    },
    enabled: !isAuthLoading,
    placeholderData: keepPreviousData, // Keep showing old data during filter changes
    ...syncDataOptions,
  })
}

/**
 * Fetch waitlist analysis metrics for a single year.
 */
export function useWaitlistMetrics(year: number, options?: CompareFilterOptions) {
  const { fetchWithAuth, isAuthLoading } = useApiWithAuth()

  return useQuery({
    queryKey: queryKeys.waitlist(
      year,
      options?.sessionTypes,
      options?.sessionCmId,
      options?.duration,
      options?.samePointOf,
      options?.pickedIn,
      options?.beside
    ),
    queryFn: async (): Promise<WaitlistMetrics> => {
      const params = new URLSearchParams({
        year: year.toString(),
      })
      if (options?.sessionTypes) {
        params.set('session_types', options.sessionTypes)
      }
      sendPick(params, options ?? {})

      if (options?.samePointOf !== undefined) {
        params.set('same_point_of', options.samePointOf.toString())
      }
      if (options?.pickedIn !== undefined) {
        params.set('picked_in', options.pickedIn.toString())
      }
      if (options?.beside !== undefined) {
        params.set('beside', options.beside.toString())
      }

      const response = await fetchWithAuth(`/api/metrics/waitlist?${params}`)
      if (!response.ok) {
        const error = await response.json().catch(() => ({}))
        throw new ApiError(error.detail ?? 'Failed to fetch waitlist metrics', response.status)
      }
      return response.json()
    },
    enabled: year > 0 && !isAuthLoading,
    placeholderData: keepPreviousData,
    ...syncDataOptions,
  })
}

/**
 * Fetch cancellation analysis metrics for a single year.
 */
export function useCancellationMetrics(year: number, options?: CompareFilterOptions) {
  const { fetchWithAuth, isAuthLoading } = useApiWithAuth()

  return useQuery({
    queryKey: queryKeys.cancellations(
      year,
      options?.sessionTypes,
      options?.sessionCmId,
      options?.duration,
      options?.samePointOf,
      options?.pickedIn,
      options?.beside
    ),
    queryFn: async (): Promise<CancellationMetrics> => {
      const params = new URLSearchParams({
        year: year.toString(),
      })
      if (options?.sessionTypes) {
        params.set('session_types', options.sessionTypes)
      }
      sendPick(params, options ?? {})

      if (options?.samePointOf !== undefined) {
        params.set('same_point_of', options.samePointOf.toString())
      }
      if (options?.pickedIn !== undefined) {
        params.set('picked_in', options.pickedIn.toString())
      }
      if (options?.beside !== undefined) {
        params.set('beside', options.beside.toString())
      }

      const response = await fetchWithAuth(`/api/metrics/cancellations?${params}`)
      if (!response.ok) {
        const error = await response.json().catch(() => ({}))
        throw new ApiError(error.detail ?? 'Failed to fetch cancellation metrics', response.status)
      }
      return response.json()
    },
    enabled: year > 0 && !isAuthLoading,
    placeholderData: keepPreviousData,
    ...syncDataOptions,
  })
}
