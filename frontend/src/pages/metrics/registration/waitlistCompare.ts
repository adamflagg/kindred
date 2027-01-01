import type { OneOrMore } from '../../../utils/analyticsPick'
import type { WaitlistMetrics } from '../../../types/metrics'
import { lengthNotRunLine, samePointUnavailableLine } from '../../../utils/samePointUnavailable'

export interface WaitlistCompareView {
  /** Show the compare year's figures, columns and deltas. */
  comparable: boolean
  /** Compare Accepted and Declined too: false when the compare year never recorded its offers, so its 0 is no answer. */
  offersComparable: boolean
  /** The one plain line shown instead of a comparison, or null. */
  line: string | null
}

/**
 * PM-8 A: a past waitlist can't be rebuilt for a day, so while registration is live the Waitlist tab
 * has no comparison (the server answers `prior_basis: 'unavailable'`). After the season it compares
 * with the compare year's final, as before. MG-8: dates that can't be used are no comparison either, and
 * the line says which.
 */
export function waitlistCompareView(
  compareYear: number | null,
  comparison:
    | Pick<
        WaitlistMetrics,
        | 'prior_basis'
        | 'prior_unavailable_reason'
        | 'offers_recorded'
        | 'length_not_run'
        | 'length_teens_only'
      >
    | undefined,
  /** The viewed season: MG-8 names it when its registration dates can't be used. */
  season: number,
  /** With a length picked: a season that ran none of it has no comparison either (Today's words). */
  length?: {
    duration: OneOrMore<string> | undefined
    primary:
      { length_not_run?: boolean | undefined; length_teens_only?: boolean | undefined } | undefined
  },
  /** `nothingToCompare`: a cancellation leaves nothing of the comparison. It says more than the other reasons. */
  cancelled: string | null = null
): WaitlistCompareView {
  if (compareYear === null) return { comparable: false, offersComparable: false, line: null }
  if (cancelled !== null) return { comparable: false, offersComparable: false, line: cancelled }
  const none = lengthNotRunLine(length?.duration, {
    primary: {
      year: season,
      length_not_run: length?.primary?.length_not_run,
      length_teens_only: length?.primary?.length_teens_only,
    },
    compare: {
      year: compareYear,
      length_not_run: comparison?.length_not_run,
      length_teens_only: comparison?.length_teens_only,
    },
  })
  if (none !== null) return { comparable: false, offersComparable: false, line: none }
  if (comparison?.prior_basis === 'unavailable') {
    return {
      comparable: false,
      offersComparable: false,
      line:
        samePointUnavailableLine(season, comparison) ??
        "No comparison: a past waitlist can't be rebuilt for a day.",
    }
  }
  return {
    comparable: true,
    offersComparable: comparison?.offers_recorded !== false,
    line: null,
  }
}
