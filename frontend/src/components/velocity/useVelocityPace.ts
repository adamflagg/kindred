import type { OneOrMore } from '../../utils/analyticsPick'
import { useMemo } from 'react'
import type { PriorYearSessionSummary, VelocityCurve, VelocityResponse } from '../../types/velocity'
import { buildPaceModel } from './velocityPace'
import type { PaceModel } from './velocityPace'
import type { SeasonCount } from './velocityCompare'

/**
 * By session's change bars for the page (#3207 PR 12), from the same rows and prior lookup the By Session
 * table reads. Null when there is nothing to pace: no comparison year, a season whose registration dates
 * can't be used (MG-8), no session with a match, or a length (`duration`), which compares as one total.
 */
export function useVelocityPace(
  data: VelocityResponse | undefined,
  sortedBySession: readonly VelocityCurve[],
  priorSessionMap: ReadonlyMap<number, PriorYearSessionSummary>,
  comparisonYear: number | null,
  duration: OneOrMore<string> | undefined,
  count: SeasonCount,
  isApart: (cmId: number | null) => boolean
): PaceModel | null {
  return useMemo(() => {
    // MG-8: a season whose registration dates can't be used has no pace to compare (the page says so)
    if (!data || comparisonYear == null || duration) return null
    // Cancellations compares on the same registration day, whatever the season (#3209 row 19)
    const basis = count === 'cancelled' ? 'same_point' : (data.prior_basis ?? 'same_point')
    if (basis === 'unavailable') return null
    const summaries = data.prior_year_session_summaries.filter((s) => s.year === comparisonYear)
    const model = buildPaceModel({
      sessions: sortedBySession,
      priorSessionMap,
      summaries,
      basis,
      count,
      isApart,
    })
    return model.rows.length > 0 ? model : null
  }, [data, sortedBySession, priorSessionMap, comparisonYear, duration, count, isApart])
}
