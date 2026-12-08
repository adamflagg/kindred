import type { RetentionTrendYear } from '../../types/metrics'

export interface ChartDataItem {
  name: string
  transition: string
  /**
   * The final rate; null for the live year, which is not drawn on the finals line (#89), and for a
   * year with no rate (PM-4: 2020 and the year after it), which is left off the line.
   */
  retentionRate: number | null
  /** The rate at the same registration day, percent; the live year's is today's. The tooltip reads it. */
  samePoint: number | null
  /** The live year's rate so far, percent: the one point drawn for it (PM-9 A); null on every other year. */
  live: number | null
  baseCount: number
  returnedCount: number
}

/**
 * Points labelled by the year campers returned into (a ruled call, #3207 PR 11; it read the base
 * year before). While live, the newest is "so far" and is drawn as its own point, off the finals line.
 */
export function retentionLineData(data: RetentionTrendYear[], live: boolean): ChartDataItem[] {
  const newest = Math.max(0, ...data.map((y) => y.to_year))
  return data.map((year) => {
    const isLive = live && year.to_year === newest
    return {
      name: isLive ? `${year.to_year} so far` : year.to_year.toString(),
      transition: `${year.from_year} → ${year.to_year}`,
      retentionRate: isLive || year.retention_rate === null ? null : year.retention_rate * 100,
      samePoint: live && year.same_point_rate != null ? year.same_point_rate * 100 : null,
      live: isLive && year.same_point_rate != null ? year.same_point_rate * 100 : null,
      baseCount: year.base_count,
      returnedCount: year.returned_count,
    }
  })
}

/**
 * The 50% line on Retention's line charts. PM-10 = B (owner, 2026-12-08): a dash means "not this season's
 * final number", so this reference is solid and faint, and says what it is.
 */
export const FIFTY_PERCENT_LINE = {
  stroke: 'hsl(var(--muted-foreground))',
  strokeOpacity: 0.45,
  label: {
    value: '50%',
    position: 'insideBottomRight',
    fontSize: 10,
    fill: 'hsl(var(--muted-foreground))',
  },
} as const
