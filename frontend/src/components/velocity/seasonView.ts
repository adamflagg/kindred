/**
 * Trends > Velocity's seasons, as its chart and the table beside it read them (owner's pick A, 2026-12-26). Pure: every
 * figure is one the server sent. At rest the table reads the answer's own same-day figures, the ones the six boxes
 * showed; on any other day it reads that day of each season's line.
 */
import type {
  DailyDataPoint,
  PhaseMarker,
  VelocityResponse,
  WeeklyDataPoint,
} from '../../types/velocity'
import { formatShortDate, parseIsoDay } from '../../kit/dates'
import { OPENING_COLOR, SEASON_CANCELLED, seasonColor } from '../../kit/charts/seasonLook'
import type {
  ChartMark,
  ChartRing,
  SeasonChartRow,
  SeasonLine,
} from '../../kit/charts/seasonChartTypes'
import { CHART_FOREGROUND } from '../../kit/charts/chartLook'
import { formatCount } from '../../utils/numberFormat'
import { countOf, todayWeekNumber, vsPriorSamePoint } from './velocityCompare'
import type { VelocityCount } from './velocityCompare'
import { cancelledShade } from './velocityGenderSeries'
import type { VelocityGenderSeries } from './velocityGenderSeries'

export type ChartRow = SeasonChartRow

export interface SeasonView {
  data: VelocityResponse
  count: VelocityCount
  /** The seasons staff ticked, whether the answer has them or not. */
  selectedYears: readonly number[]
  /** The one every "vs" compares with. */
  comparisonYear: number | null
  split: boolean
  genderSeries: readonly VelocityGenderSeries[]
  daily: readonly ChartRow[]
  weekly: readonly ChartRow[]
}

/** A row of the table beside the chart. In a figure, null is missing ("—") and undefined is no such figure (blank). */
export interface SeasonRow {
  id: string
  year: number
  name: string
  date: string
  color: string | null
  dashed: boolean
  now: boolean
  /** Carries its season's tick box. */
  picks: boolean
  value: number | null
  change: number | null | undefined
  cancelled: number | null | undefined
  final: number | null | undefined
}

const DAY_MS = 86_400_000

function utc(iso: string | undefined): number | null {
  const day = iso ? parseIsoDay(iso.slice(0, 10)) : null
  return day && Date.UTC(day.year, day.month - 1, day.day)
}

/** "Dec 26": the date `offset` days into a season; '' when its start is not known. */
export function seasonDate(start: string | undefined, offset: number): string {
  const from = utc(start)
  if (from === null) return ''
  return formatShortDate(new Date(from + offset * DAY_MS).toISOString())
}

/** "Dec 23–29", or "Nov 25 – Dec 1". */
function weekDates(start: string | undefined, week: number): string {
  const first = seasonDate(start, (week - 1) * 7)
  const last = seasonDate(start, week * 7 - 1)
  if (!first) return ''
  const [month, day] = last.split(' ')
  return first.startsWith(`${month ?? ''} `) ? `${first}–${day ?? ''}` : `${first} – ${last}`
}

const startOf = ({ data }: SeasonView, year: number): string | undefined =>
  year === data.year ? data.season_start : data.prior_year_season_starts[year]

const numberAt = (row: ChartRow | undefined, key: string): number | null => {
  const value = row?.[key]
  return typeof value === 'number' ? value : null
}

const newestFirst = (years: readonly number[]) => [...years].sort((a, b) => b - a)
export const isOver = (data: VelocityResponse) => data.prior_basis === 'final'
export const totalKeyOf = (count: VelocityCount) =>
  count === 'enrolled' ? 'enrolled' : 'gross_enrolled'
export const newKeyOf = (count: VelocityCount) =>
  count === 'enrolled' ? 'weekly_enrolled' : 'weekly_new'
const EARLIER = '5 4'

/** The lines (or columns) of a chart, this season's first: one a season, or one a gender for this season and one more. */
export function seasonLines(view: SeasonView, key: string): SeasonLine[] {
  const { data, split, genderSeries, comparisonYear } = view
  const cancelled = key === 'weekly_cancelled'
  if (split) {
    const years = comparisonYear === null ? [data.year] : [data.year, comparisonYear]
    return years.flatMap((year) =>
      genderSeries.map((series) => ({
        key: year === data.year ? `${key}_${series.key}` : `${key}_${series.key}_${String(year)}`,
        year,
        label: `${series.label} ${String(year)}`,
        color: cancelled ? cancelledShade(series.color) : series.color,
        now: year === data.year,
        // A dash is an earlier season (PM-10 B): by gender the colour is taken
        ...(year !== data.year && { lead: true, dash: EARLIER }),
      }))
    )
  }
  const drawn = new Set(data.prior_years.map((py) => py.year))
  return [
    {
      key,
      year: data.year,
      label: String(data.year),
      color: cancelled ? SEASON_CANCELLED : seasonColor(0),
      now: true,
    },
    ...newestFirst(view.selectedYears.filter((year) => drawn.has(year))).map((year) => ({
      key: `${key}_${String(year)}`,
      year,
      label: String(year),
      color: seasonColor(data.year - year),
      now: false,
      lead: year === comparisonYear,
    })),
  ]
}

/** The day the table reads until the pointer is on another: the last one this season has reached. */
export function restDay({ data, daily }: SeasonView): number {
  return data.current_day_offset ?? numberAt(daily.at(-1), 'day_offset') ?? 0
}

/** The week in progress, or the season's last. */
export const restWeek = ({ data }: SeasonView): number =>
  data.combined.weekly.at(-1)?.week_number ?? 1

interface SeasonFigures {
  value: number | null
  cancelled: number | null | undefined
  final: number | null | undefined
}
/** One season's figures, by gender or in all. */
type FiguresOf = (year: number, series: VelocityGenderSeries | null) => SeasonFigures

/** The rows, this season's first. Split by gender, each season ends with its Total. */
function rowsOf(
  view: SeasonView,
  date: (year: number) => string,
  figures: FiguresOf,
  compares: boolean
): SeasonRow[] {
  const { data, split } = view
  const series = split ? view.genderSeries : []
  // While the next season loads, its ticks can hold the season still on screen
  const others = view.selectedYears.filter((year) => year !== data.year)
  return [data.year, ...newestFirst(others)].flatMap((year) => {
    const now = year === data.year
    const parts: Array<VelocityGenderSeries | null> = [...series, null]
    return parts.map((part, i) => {
      const own = figures(year, part)
      const mine = now || !compares ? undefined : figures(data.year, part).value
      return {
        id: `${String(year)}-${part?.key ?? 'total'}`,
        year,
        name: part
          ? `${part.label} ${String(year)}`
          : split
            ? `Total ${String(year)}`
            : String(year),
        date: date(year),
        color: part?.color ?? (split ? null : seasonColor(data.year - year)),
        dashed: part !== null && !now,
        now,
        picks: !now && i === 0,
        ...own,
        change: mine === undefined ? undefined : vsPriorSamePoint(mine, own.value),
      }
    })
  })
}

/**
 * Whether day `at` is the same registration day in every season. Before opening day it is not: each season's own run-up
 * is squeezed into the seven days before it.
 */
const isSameDay = (at: number) => at >= 0

const lastCount = (weekly: readonly WeeklyDataPoint[] | undefined, count: VelocityCount) => {
  const last = weekly?.at(-1)
  return last ? countOf(last, count) : null
}

/** Each season on registration day `at`: who had applied (or was enrolled), the change, cancelled by then, the final. */
export function runningRows(view: SeasonView, at: number): SeasonRow[] {
  const { data, count } = view
  const resting = at === restDay(view)
  const row = view.daily.find((r) => r['day_offset'] === at)
  const key = totalKeyOf(count)
  const cancelledOn = (daily: readonly DailyDataPoint[] | undefined) =>
    daily?.find((p) => p.day_offset === at)?.cancelled ?? null

  const figures: FiguresOf = (year, part) => {
    const now = year === data.year
    const prior = data.prior_years.find((py) => py.year === year)
    const byGender = now ? data.by_gender : data.prior_year_by_gender
    const weekly = part
      ? byGender.find((c) => c.year === year && c.gender === part.gender)?.weekly
      : now
        ? data.combined.weekly
        : prior?.weekly
    const final = now && !isOver(data) ? undefined : lastCount(weekly, count)
    const suffix = now ? '' : `_${String(year)}`
    if (part) {
      // At rest the Total reads the real day, which a gender's squeezed line does not have
      const known = now || isSameDay(at) || !resting
      return {
        value: known ? numberAt(row, `${key}_${part.key}${suffix}`) : null,
        cancelled: undefined,
        final,
      }
    }
    if (!resting) {
      return {
        value: numberAt(row, `${key}${suffix}`),
        cancelled: cancelledOn(now ? data.daily : prior?.daily),
        final,
      }
    }
    if (now) {
      return {
        value: lastCount(data.combined.weekly, count),
        cancelled: data.cancelled_to_date,
        final,
      }
    }
    return {
      value:
        (count === 'enrolled' ? prior?.at_current_point : prior?.applications_at_current_point) ??
        null,
      cancelled:
        data.prior_year_cancelled_to_date.find((c) => c.year === year)?.cancelled_at_current_week ??
        null,
      final,
    }
  }
  const rows = rowsOf(view, (year) => seasonDate(startOf(view, year), at), figures, true)
  // At rest the answer's own figures are for the same real day, before opening too
  if (isSameDay(at) || resting) return rows
  return rows.map((r) => (r.change === undefined ? r : { ...r, change: null }))
}

/** Each season's own week `at`: new in it and, on Enrolled, cancelled in it. */
export function weeklyRows(view: SeasonView, at: number): SeasonRow[] {
  const row = view.weekly.find((r) => r['week_number'] === at)
  const key = newKeyOf(view.count)
  const figures: FiguresOf = (year, part) => {
    const suffix = `${part ? `_${part.key}` : ''}${year === view.data.year ? '' : `_${String(year)}`}`
    return {
      value: numberAt(row, `${key}${suffix}`),
      cancelled: view.count === 'enrolled' ? numberAt(row, `weekly_cancelled${suffix}`) : undefined,
      final: undefined,
    }
  }
  return rowsOf(view, (year) => weekDates(startOf(view, year), at), figures, false)
}

/** What the page says first: how many, and against the comparison year at the same point. */
export function headline(view: SeasonView): string {
  const { data, count, comparisonYear } = view
  const n = lastCount(data.combined.weekly, count) ?? 0
  const over = isOver(data)
  const who =
    count === 'enrolled'
      ? `${formatCount(n)} ${n === 1 ? 'camper-session' : 'camper-sessions'} enrolled`
      : `${formatCount(n)} ${n === 1 ? 'camper' : 'campers'} ${over ? '' : n === 1 ? 'has ' : 'have '}applied`
  const prior = data.prior_years.find((py) => py.year === comparisonYear)
  const then = count === 'enrolled' ? prior?.at_current_point : prior?.applications_at_current_point
  const change = vsPriorSamePoint(n, then)
  if (!prior || change === null) return who
  const ended = over && then === lastCount(prior.weekly, count)
  const than = `${String(prior.year)} ${ended ? 'by the end of the season' : 'on the same registration day'}`
  if (change === 0) return `${who}, level with ${than}`
  return `${who}, ${formatCount(Math.abs(change))} ${change > 0 ? 'more' : 'fewer'} than ${than}`
}

const OPENING_WORD: Readonly<Record<string, string>> = {
  priority: 'Priority',
  early: 'Early',
  open: 'Open to all',
}

function openingDay(markers: readonly PhaseMarker[] | undefined, start: string | undefined) {
  const opened = utc(markers?.find((m) => m.phase === 'open')?.date)
  const from = utc(start)
  return opened === null || from === null ? null : Math.round((opened - from) / DAY_MS)
}

/** This season's openings and today, by day or by week. */
export function openingMarks({ data }: SeasonView, weekly: boolean): ChartMark[] {
  const start = utc(data.season_start)
  const marks: ChartMark[] = data.phase_markers.flatMap((marker) => {
    const day = utc(marker.date)
    if (start === null || day === null) return []
    return [
      {
        at: weekly ? marker.week_number : Math.round((day - start) / DAY_MS),
        text: OPENING_WORD[marker.phase] ?? marker.label,
        color: OPENING_COLOR[marker.phase] ?? CHART_FOREGROUND,
      },
    ]
  })
  const today = data.today_day_offset
  return today == null
    ? marks
    : [
        ...marks,
        {
          at: weekly ? todayWeekNumber(today) : today,
          text: 'Today',
          color: CHART_FOREGROUND,
          today: true,
        },
      ]
}

/** The day each of the two seasons opened to everyone, where that is not the same day; null otherwise. */
function openings({ data, comparisonYear }: SeasonView): { mine: number; theirs: number } | null {
  if (comparisonYear === null) return null
  const mine = openingDay(data.phase_markers, data.season_start)
  const theirs = openingDay(
    data.prior_year_phase_markers?.[comparisonYear],
    data.prior_year_season_starts[comparisonYear]
  )
  return mine === null || theirs === null || mine === theirs ? null : { mine, theirs }
}

/** The days between the two openings, when one season was open to all and the other not yet. */
export function unlikeDays(view: SeasonView): [number, number] | null {
  const days = openings(view)
  return days && [Math.min(days.mine, days.theirs), Math.max(days.mine, days.theirs)]
}

/** A season's first day is priority day, except in the years before there was one. */
const hasPriorityDay = (markers: readonly PhaseMarker[] | undefined) =>
  markers?.some((m) => m.phase === 'priority') === true

export function differentCalendarsLine(view: SeasonView): string | null {
  const days = openings(view)
  const { data, comparisonYear } = view
  if (!days || comparisonYear === null || Math.abs(days.theirs - days.mine) < 2) return null
  const from =
    hasPriorityDay(data.phase_markers) &&
    hasPriorityDay(data.prior_year_phase_markers?.[comparisonYear])
      ? 'priority day'
      : 'the first day of registration'
  const [first, last] = [Math.min(days.mine, days.theirs), Math.max(days.mine, days.theirs)]
  return `${String(data.year)} opened to all ${formatCount(last - first)} days ${days.theirs > days.mine ? 'sooner' : 'later'} than ${String(comparisonYear)}, counted from ${from}. From day ${String(first + 1)} to day ${String(last + 1)} the two are not like for like.`
}

/** A ring on the compared season's line where it opened to everyone: its value as that day began. */
export function openingRings(view: SeasonView): ChartRing[] {
  const days = openings(view)
  if (!days || view.comparisonYear === null || view.split) return []
  const year = view.comparisonYear
  const at = days.theirs - 1
  const y = numberAt(
    view.daily.find((r) => r['day_offset'] === at),
    `${totalKeyOf(view.count)}_${String(year)}`
  )
  if (y === null) return []
  return [
    {
      at,
      y,
      color: seasonColor(view.data.year - year),
      text: `${String(year)} opens to all, day ${String(days.theirs + 1)}`,
    },
  ]
}

/** The days with how far this season is ahead of the compared one: null where the two have no figure for the same day. */
export function gapDays({ daily, count, comparisonYear }: SeasonView): ChartRow[] {
  const key = totalKeyOf(count)
  return daily.map((row) => ({
    ...row,
    gap:
      comparisonYear !== null && isSameDay(numberAt(row, 'day_offset') ?? 0)
        ? vsPriorSamePoint(numberAt(row, key), numberAt(row, `${key}_${String(comparisonYear)}`))
        : null,
  }))
}
