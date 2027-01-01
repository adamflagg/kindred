/**
 * The seasons of Trends > Velocity and Trends > Cancellations, as the chart and the table beside it read them (owner's
 * pick A, 2026-12-26). Pure: every figure is one the server sent. At rest the table reads the answer's own same-day
 * figures, the ones the boxes showed; on any other day it reads that day of each season's line.
 */
import type { OneOrMore } from '../../utils/analyticsPick'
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
import { notComparedNote, type NotComparedNote } from '../../utils/notCompared'
import { lengthNotRunLine } from '../../utils/samePointUnavailable'
import { comparedLatest, countOf, todayWeekNumber, vsPriorSamePoint } from './velocityCompare'
import type { SeasonCount } from './velocityCompare'
import { cancelledShade } from './velocityGenderSeries'
import type { VelocityGenderSeries } from './velocityGenderSeries'

export type ChartRow = SeasonChartRow

export interface SeasonView {
  data: VelocityResponse
  count: SeasonCount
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
/** The chart rows' keys (`useVelocityChartData`): the running count, and what came in a week. */
const ROW_KEYS = {
  applications: { total: 'gross_enrolled', week: 'weekly_new' },
  enrolled: { total: 'enrolled', week: 'weekly_enrolled' },
  cancelled: { total: 'cancelled', week: 'newly_cancelled' },
} as const satisfies Record<SeasonCount, { total: string; week: string }>
export const totalKeyOf = (count: SeasonCount) => ROW_KEYS[count].total
export const newKeyOf = (count: SeasonCount) => ROW_KEYS[count].week
const EARLIER = '5 4'

/** A season's colour: how many seasons back it is; on Cancellations the one on screen is red. */
const colorOf = ({ data, count }: SeasonView, year: number) =>
  count === 'cancelled' && year === data.year ? SEASON_CANCELLED : seasonColor(data.year - year)

/** A compared season without any cancellation records. One that ran none of the picked length is said elsewhere. */
export function hasNoHistory(data: VelocityResponse, year: number): boolean {
  return (
    data.prior_year_cancelled_to_date.find((c) => c.year === year)?.has_cancellation_data ===
      false && data.prior_years.find((py) => py.year === year)?.length_not_run !== true
  )
}

/** Whether the chart can draw the difference with the compared season: not where nothing was counted in that one. */
export function canCompare({ data, count, comparisonYear }: SeasonView): boolean {
  if (comparisonYear === null) return false
  const then = data.prior_year_cancelled_to_date.find((c) => c.year === comparisonYear)
  return count !== 'cancelled' || then?.has_cancellation_data !== false
}

/**
 * Why there is no difference to draw: the compared season has no figures, for it ran none of the picked length or has no
 * records at all. Null when it has some.
 */
export function nothingToCompare(
  { data, comparisonYear }: SeasonView,
  duration: OneOrMore<string> | undefined
): string | null {
  const then = data.prior_years.find((py) => py.year === comparisonYear)
  if (!then || then.weekly.length > 0) return null
  const none = lengthNotRunLine(duration, { primary: then })
  return `${none ?? `No historical data available for ${String(then.year)}`}.`
}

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
      color: cancelled ? SEASON_CANCELLED : colorOf(view, data.year),
      now: true,
    },
    ...newestFirst(view.selectedYears.filter((year) => drawn.has(year))).map((year) => ({
      key: `${key}_${String(year)}`,
      year,
      label: String(year),
      color: colorOf(view, year),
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

/** This season's figure as its change against `year` reads it, by gender or in all. */
type ComparedOf = (year: number, series: VelocityGenderSeries | null) => number | null

/** The rows, this season's first. Split by gender, each season ends with its Total. */
function rowsOf(
  view: SeasonView,
  date: (year: number) => string,
  figures: FiguresOf,
  compared: ComparedOf | null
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
      const mine = now || !compared ? undefined : compared(year, part)
      return {
        id: `${String(year)}-${part?.key ?? 'total'}`,
        year,
        name: part
          ? `${part.label} ${String(year)}`
          : split
            ? `Total ${String(year)}`
            : String(year),
        date: hasNoHistory(data, year) ? 'no history' : date(year),
        color: part?.color ?? (split ? null : colorOf(view, year)),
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

const lastCount = (weekly: readonly WeeklyDataPoint[] | undefined, count: SeasonCount) => {
  const last = weekly?.at(-1)
  return last ? countOf(last, count) : null
}

/** The answer's own figure of an earlier season for the day this season has reached. */
function sameDayCount({ data, count }: SeasonView, year: number): number | null {
  const prior = data.prior_years.find((py) => py.year === year)
  const at = {
    applications: prior?.applications_at_current_point,
    enrolled: prior?.at_current_point,
    cancelled: data.prior_year_cancelled_to_date.find((c) => c.year === year)
      ?.cancelled_at_current_week,
  }
  return at[count] ?? null
}

/**
 * Each season on registration day `at`: who had applied (or was enrolled, or had cancelled), the change, cancelled by
 * then, the final. Where the count is the cancellations, there is no second figure for them.
 */
export function runningRows(view: SeasonView, at: number): SeasonRow[] {
  const { data, count } = view
  const resting = at === restDay(view)
  const row = view.daily.find((r) => r['day_offset'] === at)
  const key = totalKeyOf(count)
  const cancelledOn = (daily: readonly DailyDataPoint[] | undefined) =>
    daily?.find((p) => p.day_offset === at)?.cancelled ?? null
  // A group nobody of which cancelled has no line in the answer (`useVelocityChartData` reads its days as 0 too)
  const noneInGroup = count === 'cancelled' && data.gender_basis === 'identity'

  const figures: FiguresOf = (year, part) => {
    const now = year === data.year
    const prior = data.prior_years.find((py) => py.year === year)
    const byGender = now ? data.by_gender : data.prior_year_by_gender
    const whole = now ? data.combined.weekly : prior?.weekly
    const weekly = part
      ? byGender.find((c) => c.year === year && c.gender === part.gender)?.weekly
      : whole
    const summary = data.prior_year_cancelled_to_date.find((c) => c.year === year)
    const own = count === 'cancelled'
    const final =
      now && !isOver(data)
        ? undefined
        : own && !now && !part
          ? (summary?.cancelled_final ?? null)
          : noneInGroup && weekly === undefined && whole?.length
            ? 0
            : lastCount(weekly, count)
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
        cancelled: own ? undefined : cancelledOn(now ? data.daily : prior?.daily),
        final,
      }
    }
    if (now) {
      return {
        value: lastCount(data.combined.weekly, count),
        cancelled: own ? undefined : data.cancelled_to_date,
        final,
      }
    }
    return {
      value: sameDayCount(view, year),
      cancelled: own ? undefined : (summary?.cancelled_at_current_week ?? null),
      final,
    }
  }
  // Without what that season cancelled, where it cancelled something this one runs
  const compared: ComparedOf = (year, part) => {
    const beside = data.prior_years.find((py) => py.year === year)?.beside
    if (!beside) return figures(data.year, part).value
    const line = part ? beside.by_gender.find((c) => c.gender === part.gender) : beside
    if (!line) return noneInGroup ? 0 : null
    if (resting) return lastCount(line.weekly, count)
    const point = line.daily.find((p) => p.day_offset === at)
    return point ? countOf(point, count) : null
  }
  const rows = rowsOf(view, (year) => seasonDate(startOf(view, year), at), figures, compared)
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
  return rowsOf(view, (year) => weekDates(startOf(view, year), at), figures, null)
}

/** What each ticked season leaves out because it was cancelled: each is compared by itself. */
export const notComparedNotes = ({
  data,
  selectedYears,
}: Pick<SeasonView, 'data' | 'selectedYears'>): NotComparedNote[] =>
  newestFirst(selectedYears).flatMap(
    (year) =>
      notComparedNote('line', data.not_compared?.[year], { year: data.year, otherYear: year }) ?? []
  )

/** What the page says first: how many, and against the comparison year at the same point. */
export function headline(view: SeasonView): string {
  const { data, count, comparisonYear } = view
  const n = lastCount(data.combined.weekly, count) ?? 0
  const over = isOver(data)
  const who = {
    applications: `${formatCount(n)} ${n === 1 ? 'camper' : 'campers'} ${over ? '' : n === 1 ? 'has ' : 'have '}applied`,
    enrolled: `${formatCount(n)} ${n === 1 ? 'camper-session' : 'camper-sessions'} enrolled`,
    cancelled: `${formatCount(n)} cancelled${over ? '' : ' so far'}`,
  }[count]
  const prior = data.prior_years.find((py) => py.year === comparisonYear)
  const then = prior ? sameDayCount(view, prior.year) : null
  const change = prior ? vsPriorSamePoint(comparedLatest(data, prior.year, count), then) : null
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

/**
 * The days when one season was open to all and the other not yet, from the edge of the first one's bar to the edge of
 * the last one's. The day the later one opened, both are.
 */
export function unlikeDays(view: SeasonView): [number, number] | null {
  const days = openings(view)
  return days && [Math.min(days.mine, days.theirs) - 0.5, Math.max(days.mine, days.theirs) - 0.5]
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
  return `${String(data.year)} opened to all ${formatCount(last - first)} days ${days.theirs > days.mine ? 'sooner' : 'later'} than ${String(comparisonYear)}, counted from ${from}. From day ${String(first + 1)} to day ${String(last)} the two are not like for like.`
}

/** Each line of an earlier season that opened to everyone on another day than this one: where on it, and which day. */
function openedElsewhere(view: SeasonView) {
  const { data, daily, count } = view
  const mine = openingDay(data.phase_markers, data.season_start)
  if (mine === null) return []
  return seasonLines(view, totalKeyOf(count)).flatMap(({ key, year, now, color }) => {
    const at = now
      ? null
      : openingDay(data.prior_year_phase_markers?.[year], data.prior_year_season_starts[year])
    if (at === null || at === mine) return []
    const y = numberAt(
      daily.find((r) => r['day_offset'] === at),
      key
    )
    return y === null ? [] : [{ year, at, y, color }]
  })
}

/**
 * A ring on each of them at that day. Only the most recent season's has words, or the chart would be full of them
 * (owner, 2026-12-27); by gender they are at the higher line.
 */
export function openingRings(view: SeasonView): ChartRing[] {
  const opened = openedElsewhere(view)
  const latest = Math.max(...opened.map((o) => o.year))
  const named = opened
    .filter((o) => o.year === latest)
    .reduce<(typeof opened)[number] | null>((top, o) => (top && top.y >= o.y ? top : o), null)
  return opened.map((o) => ({
    at: o.at,
    y: o.y,
    color: o.color,
    ...(o === named && { text: `${String(o.year)} opens to all, day ${String(o.at + 1)}` }),
  }))
}

const inWords = (years: readonly number[]) =>
  years.length < 2 ? years.join() : `${years.slice(0, -1).join(', ')} and ${String(years.at(-1))}`

/** What a ring is, after a drawn one, and with several which day each season opened. Null when there is none. */
export function ringNote(view: SeasonView): string | null {
  const { data } = view
  const opened = openedElsewhere(view)
  const mine = openingDay(data.phase_markers, data.season_start)
  if (opened.length === 0 || mine === null) return null
  const days = new Map<number, Set<number>>()
  for (const { at, year } of opened) days.set(at, (days.get(at) ?? new Set()).add(year))
  const several = new Set(opened.map((o) => o.year)).size > 1
  const named = [...days]
    .sort(([a], [b]) => a - b)
    .map(([at, years]) => ` Day ${String(at + 1)}: ${inWords([...years])}.`)
  return `marks the day an earlier season opened to all, where that wasn’t day ${String(mine + 1)} as in ${String(data.year)}.${several ? named.join('') : ''}`
}

/** The days with how far this season is ahead of the compared one: null where the two have no figure for the same day. */
export function gapDays({ data, daily, count, comparisonYear }: SeasonView): ChartRow[] {
  const key = totalKeyOf(count)
  const beside = data.prior_years.find((py) => py.year === comparisonYear)?.beside
  const without = beside && new Map(beside.daily.map((p) => [p.day_offset, countOf(p, count)]))
  const mine = (row: ChartRow) =>
    without ? without.get(numberAt(row, 'day_offset') ?? 0) : numberAt(row, key)
  return daily.map((row) => ({
    ...row,
    gap:
      comparisonYear !== null && isSameDay(numberAt(row, 'day_offset') ?? 0)
        ? vsPriorSamePoint(mine(row), numberAt(row, `${key}_${String(comparisonYear)}`))
        : null,
  }))
}
