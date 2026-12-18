import type { PriorYearSessionSummary } from '../types/velocity'

/**
 * The comparison year's summaries keyed by the current session they match (`current_session_cm_id`, the
 * server's lineage answer). The server sends one summary per current row, counting each person once;
 * if two ever share a match id the first is kept. Summaries are never added together: two can hold the
 * same person. A summary the server matched to no current session is left out: a session is never
 * paired by its name.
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
    if (id == null || map.has(id)) continue
    map.set(id, summary)
  }
  return map
}
