import type { PriorYearSessionSummary } from '../types/velocity'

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
 * The comparison year's summaries keyed by the current session they match (`current_session_cm_id`, the
 * server's lineage answer). Summaries sharing a match id are merged. A summary the server matched to no
 * current session is left out: a session is never paired by its name.
 */
export function buildPriorSessionMap(
  summaries: readonly PriorYearSessionSummary[],
  comparisonYear: number | null
): Map<number, PriorYearSessionSummary> {
  const map = new Map<number, PriorYearSessionSummary>()
  if (comparisonYear == null) return map
  for (const summary of summaries) {
    if (summary.year !== comparisonYear) continue
    const id = summary.current_session_cm_id
    if (id == null) continue
    const existing = map.get(id)
    map.set(id, existing ? mergePriorSummaries(existing, summary) : summary)
  }
  return map
}
