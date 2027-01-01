/**
 * Hook for fetching cancellation metrics for two years in comparison mode.
 *
 * Calls useCancellationMetrics twice — once for the primary year and once for
 * the compare year. The compare query is disabled when compareYear is null.
 *
 * The compare year is asked against the primary season (`same_point_of`, PM-8 A): Cancellations
 * reads it at the same registration day while that season is live and at its final after.
 * The comparison's `prior_basis` says which.
 */

import { useCancellationMetrics } from './useMetrics'
import type { MetricsFilterOptions } from './useMetrics'
import { leavesOutHere, pairSeasons, useNotCompared } from './useNotCompared'

export function useComparisonCancellationData(
  primaryYear: number,
  compareYear: number | null,
  options?: MetricsFilterOptions
) {
  const whole = useCancellationMetrics(primaryYear, options)

  // Pass 0 to disable the query when not comparing (enabled: year > 0)
  // The picked session's id belongs to the primary year: the server finds the compare year's sessions for it
  const comparison = useCancellationMetrics(compareYear ?? 0, {
    ...options,
    ...(options?.sessionCmId === undefined ? {} : { pickedIn: primaryYear }),
    samePointOf: primaryYear,
  })

  // A session the compare year cancelled is in neither year: this season is then read a second time, without it
  const told = useNotCompared(primaryYear, compareYear, options)
  const beside = useCancellationMetrics(leavesOutHere(told, comparison) ? primaryYear : 0, {
    ...options,
    ...(compareYear === null ? {} : { beside: compareYear }),
  })

  return pairSeasons({
    whole,
    beside,
    comparison: compareYear ? comparison : null,
    told,
  })
}
