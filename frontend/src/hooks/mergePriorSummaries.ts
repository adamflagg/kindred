import type { PriorYearSessionSummary } from '../types/velocity'
import { resolveSessionAlias } from '../utils/sessionAliases'

/**
 * Two prior-year summaries that match the same current session (a program that ran as a parent plus
 * routes last year) become one: every count is added. The summary carries no per-week series, only
 * these two counts. Non-count fields (name, ids, fold target) take the FIRST summary's.
 */
export function mergePriorSummaries(
  first: PriorYearSessionSummary,
  next: PriorYearSessionSummary
): PriorYearSessionSummary {
  const a = first.enrolled_at_current_week
  const b = next.enrolled_at_current_week
  return {
    ...first,
    final_enrolled: first.final_enrolled + next.final_enrolled,
    enrolled_at_current_week: a == null && b == null ? null : (a ?? 0) + (b ?? 0),
  }
}

/**
 * The comparison year's summaries keyed by the current session they match (`current_session_cm_id`),
 * falling back to the canonical name when there is no match id. Summaries sharing a match id are
 * merged. A name key keeps the last summary as it was: the pace card claims summaries by object
 * identity, so a merged copy would leave name-keyed originals unclaimed and count them twice.
 */
export function buildPriorSessionMap(
  summaries: readonly PriorYearSessionSummary[],
  comparisonYear: number | null
): Map<number | string, PriorYearSessionSummary> {
  const map = new Map<number | string, PriorYearSessionSummary>()
  if (comparisonYear == null) return map
  for (const summary of summaries) {
    if (summary.year !== comparisonYear) continue
    const id = summary.current_session_cm_id
    if (id != null) {
      const existing = map.get(id)
      map.set(id, existing ? mergePriorSummaries(existing, summary) : summary)
    } else if (summary.session_name) {
      map.set(resolveSessionAlias(summary.session_name), summary)
    }
  }
  return map
}
