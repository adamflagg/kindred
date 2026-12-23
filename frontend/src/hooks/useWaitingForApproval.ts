import { useRegistrationMetrics, type RegistrationFilterOptions } from './useMetrics'

/** More than this many waiting is an opening; an ordinary week, with the office away, stays under it. */
const WORTH_SAYING = 25

/**
 * How many campers have applied and wait for approval, each once, for the kit's `WaitingLine`: null when that is an
 * ordinary number, when the season is over (`live` false), or until this scope's answer is in. `options` is the scope
 * of the enrolled count the line sits beside.
 */
export function useWaitingForApproval(
  year: number,
  options: RegistrationFilterOptions,
  live: boolean
): number | null {
  // Year 0 asks nothing
  const { data, isPlaceholderData } = useRegistrationMetrics(live ? year : 0, {
    ...options,
    statuses: 'applied',
  })
  if (!live || isPlaceholderData || !data) return null
  return data.total_enrolled > WORTH_SAYING ? data.total_enrolled : null
}
