/**
 * Trends' "Total Change" and "Avg. Annual Growth": the first season to the newest. With a session or a session length
 * picked, a season before it first ran has no campers, so reading from it would call the first season a gain from
 * nothing: the change is measured from the first season that ran it, and with only one such season there is none.
 * With neither picked it reads the first season shown, as it always has.
 */

interface Season {
  year: number
  total_enrolled: number
}

export type TrendChange =
  | {
      kind: 'change'
      /** The season the change is measured from, when a pick moved it off the first season shown. */
      since: number | null
      /** Seasons from there to the newest, both included. */
      seasons: number
      totalChange: number
      /** Null for a gain from nobody: it has no percent. */
      percentChange: number | null
      avgGrowth: number
    }
  | { kind: 'none'; reason: string }

/** What the page is narrowed to, in the cards' words. */
export type TrendPick = 'session' | 'length' | null

const NONE_YET = {
  session: 'No campers in this session yet',
  length: 'No campers of this length yet',
} as const

export function trendChange(years: readonly Season[], picked: TrendPick): TrendChange {
  const last = years.at(-1)
  let startIndex = 0
  if (picked) {
    startIndex = years.findIndex((y) => y.total_enrolled > 0)
    if (startIndex === -1) return { kind: 'none', reason: NONE_YET[picked] }
    if (years[startIndex] === last)
      return { kind: 'none', reason: `First season of this ${picked}` }
  }
  const first = years[startIndex]
  const seasons = years.length - startIndex
  const totalChange = first && last ? last.total_enrolled - first.total_enrolled : 0
  const fromNobody = totalChange === 0 ? 0 : null
  const percentChange =
    first && first.total_enrolled > 0 ? (totalChange / first.total_enrolled) * 100 : fromNobody
  return {
    kind: 'change',
    since: picked && first ? first.year : null,
    seasons,
    totalChange,
    percentChange,
    avgGrowth: seasons > 1 ? Math.round(totalChange / (seasons - 1)) : 0,
  }
}
