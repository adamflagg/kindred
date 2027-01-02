import type { RetentionTrendsResponse, YearMetrics } from '../../types/metrics'
import { groupCounts } from './genderNotes'

/** The live season's comparison, read at the same registration day last year (decision 7, ruling #66). */
export interface LiveCompare {
  /** The season still registering (the newest row). */
  year: number
  priorYear: number
  /** Last year's total as it stood on the same registration day. */
  priorTotal: number
  /** That registration day, YYYY-MM-DD. */
  asOf: string
}

export interface YearRow {
  year: number
  total: number
  /** Camp cancelled every session in view: the row's figures are dashes. */
  cancelledInView: boolean
  /** Total minus the year before's final, or minus last year at the same point on the live row. */
  change: number | null
  changePct: number | null
  basis: 'final' | 'same point' | null
  newCount: number
  returning: number
  newPct: number
  /** Campers per gender identity group (#2898), Gender field filling in where no answer was given. */
  groups: Record<string, number>
  cancelled: number | null
  cancelPct: number | null
  /** Nobody enrolled that year (the server sends no rate): the camp did not run, or the view had no such session. */
  noEnrollment: boolean
  /** Retention into this year, percent (#3207 PR 11): of the year before's campers, the share enrolled now. */
  retention: number | null
  /** That share is still rising: the season is registering, whether or not the year before can be read on that day. */
  retentionToDate: boolean
  /** In points: against the year before's final, or, on the live row, the year before at the same registration day. */
  retentionChange: number | null
  retentionBasis: 'final' | 'same point' | null
}

/** The year before's same-point retention, for the live row's note ("2025's on that day"). */
export function retentionByYear(retention: RetentionTrendsResponse | undefined) {
  return new Map((retention?.years ?? []).map((t) => [t.to_year, t]))
}

/** Rows oldest first, each compared with the year before, however the table is later sorted. */
export function buildYearRows(
  years: readonly YearMetrics[],
  live: LiveCompare | null,
  retention?: RetentionTrendsResponse,
  /**
   * MG-8: a season whose registration dates can't be used has no comparison. Its row keeps its own figures
   * but shows no change and no retention change, rather than reading against last year's final.
   */
  withheldYear: number | null = null,
  /**
   * The live season while last year's same-day figure is not in: its change waits, rather than reading against
   * last year's final. Its retention change comes with the retention itself, so that one stays.
   */
  changeWaitsYear: number | null = null,
  /** One session or length is picked: the season it first ran has no change (`trendChange`'s rule for the cards). */
  onePick = false
): YearRow[] {
  const ordered = [...years].sort((a, b) => a.year - b.year)
  const transitions = retentionByYear(retention)
  const newestTo = Math.max(0, ...transitions.keys())
  const retentionLive = retention?.prior_basis === 'same_point'
  return ordered.map((year, i) => {
    const withheld = year.year === withheldYear
    const into = transitions.get(year.year)
    const before = transitions.get(year.year - 1)
    const liveRetention = retentionLive && year.year === newestTo
    const priorRate = liveRetention ? before?.same_point_rate : before?.retention_rate
    const intoRate = into?.retention_rate ?? null
    const noRetentionCompare =
      withheld || (retention?.prior_basis === 'unavailable' && year.year === newestTo)
    const retentionChange =
      !noRetentionCompare && intoRate !== null && priorRate != null
        ? (intoRate - priorRate) * 100
        : null
    const prev = ordered[i - 1]
    const isLive = year.year === live?.year
    // What either season cancelled is in neither side of their change; the same-day figure leaves it out already
    const nothingLeft = year.not_compared?.nothing_left === true
    const lastYear = isLive
      ? live.priorTotal
      : (year.beside_last?.last_year ?? prev?.total_enrolled ?? null)
    const base =
      withheld || nothingLeft || year.year === changeWaitsYear || (onePick && lastYear === 0)
        ? null
        : lastYear
    const change =
      base === null ? null : (year.beside_last?.this_year ?? year.total_enrolled) - base
    const hasCancel = year.has_cancellation_data !== false
    // The server withholds the rate of a year with nobody enrolled (PM-4: 'No camp', never 100.0%). Its
    // cancelled count is real and stays.
    const noEnrollment = hasCancel && year.cancellation_rate === null
    return {
      year: year.year,
      total: year.total_enrolled,
      cancelledInView: year.cancelled_in_view === true,
      change,
      changePct: change === null || !base ? null : (change / base) * 100,
      basis: change === null ? null : isLive ? 'same point' : 'final',
      newCount: year.new_vs_returning.new_count,
      returning: year.new_vs_returning.returning_count,
      newPct: year.new_vs_returning.new_percentage,
      groups: groupCounts(Object.fromEntries(year.by_gender.map((g) => [g.gender, g.count]))),
      cancelled: hasCancel ? (year.total_cancelled ?? 0) : null,
      cancelPct: hasCancel && !noEnrollment ? (year.cancellation_rate ?? 0) : null,
      noEnrollment,
      // Null when the server sends no rate (PM-4: a season nobody attended, or the one after it with no base)
      retention: intoRate === null ? null : intoRate * 100,
      retentionToDate: liveRetention && intoRate !== null,
      retentionChange,
      retentionBasis: retentionChange === null ? null : liveRetention ? 'same point' : 'final',
    }
  })
}

/**
 * How many notes the table's own columns carry; the Gender note (#2898) follows them. The
 * Retention column's note (#90) follows Cancel %'s, and the live row's comes last.
 */
export function yearNoteCount(live: LiveCompare | null, hasRetention = false): number {
  return 3 + (hasRetention ? 1 : 0) + (live ? 1 : 0)
}
