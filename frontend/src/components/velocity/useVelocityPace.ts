import { useMemo } from 'react'
import type { PriorYearSessionSummary, VelocityCurve, VelocityResponse } from '../../types/velocity'
import { sessionsOfLength } from './addedIn'
import { buildLengthPace, buildPaceModel } from './velocityPace'
import type { PaceModel } from './velocityPace'
import { countOf } from './velocityCompare'
import type { VelocityCount } from './velocityCompare'

/**
 * The pace card's model for the page (#3207 PR 12), from the same rows and prior lookup the By Session
 * table reads. Null when there is nothing to pace: no comparison year, a season whose registration dates
 * can't be used (MG-8), no session with a match, or a length (`duration`) the comparison year ran none of.
 */
export function useVelocityPace(
  data: VelocityResponse | undefined,
  sortedBySession: readonly VelocityCurve[],
  priorSessionMap: ReadonlyMap<number, PriorYearSessionSummary>,
  comparisonYear: number | null,
  sessions: ReadonlyArray<{ cm_id: number; session_type?: string | null }>,
  duration: string | undefined,
  count: VelocityCount
): PaceModel | null {
  return useMemo(() => {
    // MG-8: a season whose registration dates can't be used has no pace to compare (the page says so)
    if (!data || comparisonYear == null || data.prior_basis === 'unavailable') return null
    const basis = data.prior_basis ?? 'same_point'
    const summaries = data.prior_year_session_summaries.filter((s) => s.year === comparisonYear)
    if (duration) {
      const latest = data.combined.weekly.at(-1)
      const compared = data.prior_years.find((py) => py.year === comparisonYear)
      const last = compared?.weekly.at(-1)
      const samePoint =
        count === 'enrolled' ? compared?.at_current_point : compared?.applications_at_current_point
      const prior = basis === 'final' ? last && countOf(last, count) : samePoint
      if (!latest || prior == null) return null
      return buildLengthPace({
        duration,
        now: countOf(latest, count),
        prior,
        sessions: sessionsOfLength(summaries, count, basis),
      })
    }
    const model = buildPaceModel({
      sessions: sortedBySession,
      priorSessionMap,
      summaries,
      basis,
      count,
      embeddedIds: new Set(
        sessions.filter((s) => s.session_type === 'embedded').map((s) => s.cm_id)
      ),
    })
    return model.rows.length > 0 ? model : null
  }, [data, sortedBySession, priorSessionMap, comparisonYear, sessions, duration, count])
}
