/**
 * Pure helpers shared by the Velocity and Cancellations pages (#3209): which prior year the
 * page compares with, the same-point "vs" value, and the small labels around them.
 */

import type {
  PriorSessionFigures,
  PriorYearSessionSummary,
  VelocityCurve,
  WeeklyDataPoint,
} from '../../types/velocity'
import { formatCount } from '../../utils/numberFormat'

/** Which count the Velocity page is on: everyone who applied, or the camper-sessions enrolled on each day. */
export type VelocityCount = 'applications' | 'enrolled'
/** What a season chart counts: Velocity's two, or the Cancellations page's, whose answer has its count in `enrolled`. */
export type SeasonCount = VelocityCount | 'cancelled'

export function countOf(
  point: Pick<WeeklyDataPoint, 'enrolled' | 'gross_enrolled'>,
  count: SeasonCount
): number {
  return count === 'applications' ? point.gross_enrolled : point.enrolled
}

/** A prior session's figure in that count: on the same registration day, or at the season's end. */
export function priorSessionCount(
  summary: PriorSessionFigures,
  count: SeasonCount,
  at: 'same_point' | 'final'
): number | null {
  if (count === 'applications') {
    return (
      (at === 'final' ? summary.final_applications : summary.applications_at_current_week) ?? null
    )
  }
  return at === 'final' ? summary.final_enrolled : summary.enrolled_at_current_week
}

/**
 * The one prior year every comparison on the page uses: the most recent selected year the
 * response actually carries. Filtering by the selection matters while placeholder data from
 * the previous selection is still showing; with nothing selected, every response year counts.
 */
export function pickComparisonYear(
  responseYears: number[],
  selectedYears: number[]
): number | null {
  const candidates = selectedYears.length
    ? responseYears.filter((y) => selectedYears.includes(y))
    : responseYears
  return candidates.length ? Math.max(...candidates) : null
}

/**
 * A session's prior-year summary as the By Session table reads it: by its own id, which the server matched
 * through the session lineage table; never by name. The pace card reads through this too, so the two never
 * disagree (PR 12).
 */
export function sessionPriorOf(
  session: Pick<VelocityCurve, 'session_cm_id'>,
  priorSessionMap: ReadonlyMap<number, PriorYearSessionSummary>
): PriorYearSessionSummary | undefined {
  return session.session_cm_id != null ? priorSessionMap.get(session.session_cm_id) : undefined
}

/** Current latest minus the prior year's value at the same point; null when either is missing. */
export function vsPriorSamePoint(
  current: number | null | undefined,
  priorAtSamePoint: number | null | undefined
): number | null {
  if (current == null || priorAtSamePoint == null) return null
  return current - priorAtSamePoint
}

/**
 * The prior year's count for a row of the week-by-week table: that whole week, except on the latest row,
 * which may still be in progress and so reads the same registration day the cards above it do.
 */
export function priorSameWeek(
  week: WeeklyDataPoint,
  weeks: readonly WeeklyDataPoint[],
  priorWeekMap: ReadonlyMap<number, WeeklyDataPoint>,
  priorAtCurrentPoint: number | null | undefined,
  count: VelocityCount
): number | null {
  const prior = priorWeekMap.get(week.week_number)
  const wholeWeek = prior ? countOf(prior, count) : null
  const isLatest = week.week_number === weeks.at(-1)?.week_number
  return isLatest ? (priorAtCurrentPoint ?? wholeWeek) : wholeWeek
}

/**
 * The prior year's weeks with the latest row's stopped at the same registration day as the cards, its change included:
 * the week may still be running, and a whole week beside part of one reads as a gap that is not there.
 */
export function priorWeeksToDate(
  weeks: readonly WeeklyDataPoint[],
  priorWeekMap: Map<number, WeeklyDataPoint>,
  priorAtCurrentPoint: number | null | undefined
): Map<number, WeeklyDataPoint> {
  const latest = weeks.at(-1)?.week_number
  const whole = latest == null ? undefined : priorWeekMap.get(latest)
  if (whole == null || priorAtCurrentPoint == null) return priorWeekMap
  const before = priorWeekMap.get(whole.week_number - 1)?.enrolled ?? 0
  return new Map(priorWeekMap).set(whole.week_number, {
    ...whole,
    enrolled: priorAtCurrentPoint,
    delta: priorAtCurrentPoint - before,
  })
}

/** The 1-based week a day offset falls in, matching the weekly charts' x-axis. */
export function todayWeekNumber(todayDayOffset: number): number {
  return Math.floor(todayDayOffset / 7) + 1
}

interface LegendLabelInput {
  currentYear: number
  /** The current line's latest value, in the line's own mode. */
  currentValue: number | null | undefined
  currentWeekNumber: number | null | undefined
  /** While the season is live the current value is a point, not a final. */
  isLive: boolean
  priors: Array<{ year: number; final: number | null | undefined }>
}

/**
 * Legend labels keyed by series name. The series names stay bare years so the tooltips,
 * which read the year out of the name, are unaffected.
 */
export function buildLegendLabels({
  currentYear,
  currentValue,
  currentWeekNumber,
  isLive,
  priors,
}: LegendLabelInput): Record<string, string> {
  const labels: Record<string, string> = {}
  const current = String(currentYear)
  if (currentValue == null) {
    labels[current] = current
  } else if (isLive && currentWeekNumber != null) {
    labels[current] = `${current} (${formatCount(currentValue)} at Wk ${currentWeekNumber})`
  } else {
    labels[current] = `${current} (${formatCount(currentValue)} final)`
  }
  for (const { year, final } of priors) {
    labels[String(year)] = final == null ? String(year) : `${year} (${formatCount(final)} final)`
  }
  return labels
}
