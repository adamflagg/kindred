/**
 * Hook for fetching registration metrics for two years in comparison mode.
 *
 * Calls useRegistrationMetrics twice — once for the primary year and once for
 * the compare year. The compare query is disabled when compareYear is null.
 *
 * By default the compare year is read at its final. A page that opts in with `samePoint: true`
 * (Overview, Geo: decision 7, PM-8 A) gets it at the same point of the primary season while that
 * season is live, and at its final after; `samePoint: 'allYear'` (Today, PM-8 A) reads the same day
 * all year and never the final. The comparison's `prior_basis` says which.
 */

import { useRegistrationMetrics } from './useMetrics'
import type { RegistrationFilterOptions } from './useMetrics'
import { leavesOutHere, pairSeasons, useNotCompared } from './useNotCompared'

export function useComparisonRegistrationData(
  primaryYear: number,
  compareYear: number | null,
  options?: RegistrationFilterOptions,
  { samePoint = false }: { samePoint?: boolean | 'allYear' } = {}
) {
  const whole = useRegistrationMetrics(primaryYear, options)

  // Pass 0 to disable the query when not comparing (enabled: year > 0)
  // The picked session's id belongs to the primary year: the server finds the compare year's sessions for it
  const compareOptions =
    options?.sessionCmId === undefined ? options : { ...options, pickedIn: primaryYear }
  const comparison = useRegistrationMetrics(
    compareYear ?? 0,
    samePoint === 'allYear'
      ? { ...compareOptions, samePointOf: primaryYear, samePointAllYear: true }
      : samePoint
        ? { ...compareOptions, samePointOf: primaryYear }
        : compareOptions
  )

  // Overview and Geographic: a session the compare year cancelled is in neither year, so this season is then read a second
  // time, without it. Today keeps it in this season's figures (its own answer says so), and reads once
  const bothLeaveOut = samePoint === true ? compareYear : null
  const told = useNotCompared(primaryYear, bothLeaveOut, options)
  const beside = useRegistrationMetrics(
    bothLeaveOut !== null && leavesOutHere(told, comparison) ? primaryYear : 0,
    { ...options, ...(bothLeaveOut === null ? {} : { beside: bothLeaveOut }) }
  )
  return pairSeasons({
    whole,
    beside,
    comparison: compareYear ? comparison : null,
    told: bothLeaveOut === null ? null : told,
  })
}
