/**
 * Trends' "Total Change" and "Avg. Annual Growth": the first season to the newest. With a session length picked, a
 * season before the length first ran has no campers, so reading from it would call the first season a gain from
 * nothing: the change is measured from the first season that ran it, and with only one such season there is none.
 * With no length picked it reads the first season shown, as it always has.
 */

interface Season {
  year: number
  total_enrolled: number
}

export type TrendChange =
  | {
      kind: 'change'
      /** The season the change is measured from, when a length moved it off the first season shown. */
      since: number | null
      /** Seasons from there to the newest, both included. */
      seasons: number
      totalChange: number
      percentChange: number
      avgGrowth: number
    }
  | { kind: 'none'; reason: string }

export function trendChange(years: readonly Season[], lengthPicked: boolean): TrendChange {
  const last = years.at(-1)
  let startIndex = 0
  if (lengthPicked) {
    startIndex = years.findIndex((y) => y.total_enrolled > 0)
    if (startIndex === -1) return { kind: 'none', reason: 'No campers of this length yet' }
    if (years[startIndex] === last) return { kind: 'none', reason: 'First season of this length' }
  }
  const first = years[startIndex]
  const seasons = years.length - startIndex
  const totalChange = first && last ? last.total_enrolled - first.total_enrolled : 0
  const percentChange =
    first && first.total_enrolled > 0 ? (totalChange / first.total_enrolled) * 100 : 0
  return {
    kind: 'change',
    since: lengthPicked && first ? first.year : null,
    seasons,
    totalChange,
    percentChange,
    avgGrowth: seasons > 1 ? Math.round(totalChange / (seasons - 1)) : 0,
  }
}
