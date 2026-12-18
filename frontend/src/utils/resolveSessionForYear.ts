/**
 * Map a session onto another year's session list through the session lineage map
 * (`sameSessionIn`; the server's `match_lineage_in_year` reads the same lineage): a kept id, or a
 * lineage row linking a rename. There is no name matching.
 *
 * `sessions` is the MetricsSession list for the target year (main, embedded, quest, scit, tli),
 * which already excludes AG and family. A program in parts answers with its first part in the
 * lineage's order that the list holds.
 */
import type { MetricsSession } from '../hooks/useMetricsSessions'
import { sameSessionIn, type SessionLineageMap } from './sessionLineage'

export function matchSessionInYear(
  sessions: readonly MetricsSession[],
  lineages: SessionLineageMap,
  fromYear: number,
  cmId: number,
  targetYear: number
): number | null {
  const listed = new Set(sessions.map((s) => s.cm_id))
  return sameSessionIn(lineages, fromYear, cmId, targetYear).find((id) => listed.has(id)) ?? null
}

/**
 * A `?session=<cm_id>` the viewed year does not hold (the season changed, or an old bookmark):
 * the season it came from is not in the URL, so read it from the seasons that file that id,
 * nearest the viewed year first (the later one on a tie), and map it from the first that answers.
 */
export function matchStaleSession(
  sessions: readonly MetricsSession[],
  lineages: SessionLineageMap,
  cmId: number,
  targetYear: number
): number | null {
  const years = [...(lineages.yearsByCmId.get(cmId) ?? [])].sort(
    (a, b) => Math.abs(a - targetYear) - Math.abs(b - targetYear) || b - a
  )
  for (const year of years) {
    const mapped = matchSessionInYear(sessions, lineages, year, cmId, targetYear)
    if (mapped !== null) return mapped
  }
  return null
}
