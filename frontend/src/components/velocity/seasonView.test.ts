import { describe, expect, it } from 'vitest'
import type {
  DailyDataPoint,
  VelocityCurve,
  VelocityResponse,
  WeeklyDataPoint,
} from '../../types/velocity'
import {
  differentCalendarsLine,
  gapDays,
  headline,
  openingMarks,
  openingRings,
  restDay,
  ringNote,
  runningRows,
  seasonLines,
  unlikeDays,
  weeklyRows,
} from './seasonView'
import type { SeasonView } from './seasonView'
import { SEASON_CANCELLED, seasonColor } from '../../kit/charts/seasonLook'

const day = (offset: number, applied: number, enrolled: number, cancelled = 0): DailyDataPoint => ({
  date: `day ${String(offset)}`,
  day_offset: offset,
  gross_enrolled: applied,
  enrolled,
  cancelled,
  daily_new: 0,
  daily_cancelled: 0,
})
const week = (over: Partial<WeeklyDataPoint>): WeeklyDataPoint => ({
  week_start: '2026-11-04',
  week_end: '2026-11-10',
  week_label: 'Wk 1 (Nov 4–10)',
  week_number: 1,
  enrolled: 0,
  delta: 0,
  gross_enrolled: 0,
  weekly_new: 0,
  weekly_enrolled: 0,
  weekly_cancelled: 0,
  is_partial: false,
  days_in_week: 7,
  ...over,
})
const curve = (over: Partial<VelocityCurve>): VelocityCurve => ({
  year: 2027,
  session_cm_id: null,
  session_name: null,
  gender: null,
  daily: [],
  weekly: [],
  ...over,
})

const NOW_DAILY = [day(0, 40, 30), day(1, 50, 38, 1), day(2, 60, 45, 2)]
const PRIOR_DAILY = [day(0, 35, 25), day(1, 41, 33), day(2, 47, 36, 3), day(3, 90, 80, 9)]

function answer(over: Partial<VelocityResponse> = {}): VelocityResponse {
  const combined = curve({
    daily: NOW_DAILY,
    weekly: [
      week({
        gross_enrolled: 60,
        enrolled: 45,
        weekly_new: 60,
        weekly_enrolled: 47,
        weekly_cancelled: 2,
        is_partial: true,
        days_in_week: 3,
      }),
    ],
  })
  return {
    year: 2027,
    season_start: '2026-11-04',
    prior_basis: 'same_point',
    combined,
    by_session: [],
    by_gender: [],
    prior_years: [
      {
        year: 2026,
        daily: PRIOR_DAILY,
        weekly: [
          week({ gross_enrolled: 90, enrolled: 80, weekly_new: 90, weekly_enrolled: 89 }),
          week({ week_number: 2, gross_enrolled: 95, enrolled: 84, weekly_new: 5 }),
        ],
        // Not the drawn line's 47 and 36: before opening, the answer reads the real day and the line a squeezed one
        applications_at_current_point: 48,
        at_current_point: 37,
      },
    ],
    prior_year_by_gender: [],
    phase_markers: [
      { phase: 'priority', date: '2026-11-04', label: 'Priority Registration', week_number: 1 },
      { phase: 'open', date: '2026-11-18', label: 'Open Registration', week_number: 3 },
    ],
    prior_year_phase_markers: {
      2026: [
        { phase: 'priority', date: '2025-11-05', label: 'Priority Registration', week_number: 1 },
        { phase: 'open', date: '2025-11-26', label: 'Open Registration', week_number: 4 },
      ],
    },
    session_gender_breakdown: [],
    cancelled_to_date: 2,
    prior_year_cancelled_to_date: [
      { year: 2026, cancelled_at_current_week: 4, cancelled_final: 11 },
    ],
    prior_year_session_summaries: [],
    prior_year_season_starts: { 2026: '2025-11-05' },
    daily: combined.daily,
    weekly: combined.weekly,
    warnings: [],
    current_day_offset: 2,
    today_day_offset: 2,
    ...over,
  }
}

function view(over: Partial<SeasonView> = {}): SeasonView {
  const data = over.data ?? answer()
  const at = (points: DailyDataPoint[] | undefined, offset: number) =>
    points?.find((p) => p.day_offset === offset)
  return {
    data,
    count: 'applications',
    selectedYears: [2026],
    comparisonYear: 2026,
    split: false,
    genderSeries: [],
    daily: [0, 1, 2, 3].map((offset) => ({
      day_offset: offset,
      gross_enrolled: at(data.daily, offset)?.gross_enrolled ?? null,
      enrolled: at(data.daily, offset)?.enrolled ?? null,
      gross_enrolled_2026: at(PRIOR_DAILY, offset)?.gross_enrolled ?? null,
      enrolled_2026: at(PRIOR_DAILY, offset)?.enrolled ?? null,
    })),
    weekly: [
      {
        week_number: 1,
        weekly_new: 60,
        weekly_enrolled: 47,
        weekly_cancelled: 2,
        weekly_new_2026: 90,
        weekly_enrolled_2026: 89,
        weekly_cancelled_2026: 9,
      },
      {
        week_number: 2,
        weekly_new: null,
        weekly_enrolled: null,
        weekly_cancelled: null,
        weekly_new_2026: 5,
        weekly_enrolled_2026: 4,
        weekly_cancelled_2026: 0,
      },
    ],
    ...over,
  }
}
const figures = (rows: ReturnType<typeof runningRows>) =>
  rows.map((r) => [r.name, r.value, r.change, r.cancelled, r.final])

describe('the seasons table at rest', () => {
  it("reads the answer's own same-day figures, as the six boxes did, and not the drawn line", () => {
    expect(figures(runningRows(view(), 2))).toEqual([
      ['2027', 60, undefined, 2, undefined],
      ['2026', 48, 12, 4, 95],
    ])
  })

  it('follows the count the page is on', () => {
    expect(figures(runningRows(view({ count: 'enrolled' }), 2))).toEqual([
      ['2027', 45, undefined, 2, undefined],
      ['2026', 37, 8, 4, 84],
    ])
  })

  it('gives each season its own date for the day', () => {
    expect(runningRows(view(), 2).map((r) => r.date)).toEqual(['Nov 6', 'Nov 7'])
  })

  it('keeps a ticked season the answer has nothing for, with a dash for every figure', () => {
    const rows = runningRows(view({ selectedYears: [2024, 2026] }), 2)
    expect(figures(rows).at(-1)).toEqual(['2024', null, null, null, null])
    expect(rows.at(-1)).toMatchObject({ year: 2024, date: '', picks: true })
  })

  it('has a final for this season only once it is over', () => {
    const over = answer({ prior_basis: 'final', today_day_offset: null })
    expect(runningRows(view({ data: over }), 2)[0]?.final).toBe(60)
    // Before registration opens there is no "today" either, and nothing is final (bug 192)
    const early = answer({ today_day_offset: null })
    expect(runningRows(view({ data: early }), 2)[0]?.final).toBeUndefined()
  })

  it("opens on the season's latest day, before opening day too", () => {
    expect(restDay(view())).toBe(2)
    expect(
      restDay(view({ data: answer({ today_day_offset: null, current_day_offset: -1 }) }))
    ).toBe(-1)
  })
})

describe('the seasons table on another day', () => {
  it('reads that day of each line, its cancellations included', () => {
    expect(figures(runningRows(view(), 1))).toEqual([
      ['2027', 50, undefined, 1, undefined],
      ['2026', 41, 9, 0, 95],
    ])
  })

  it('shows no change on a day this season has not reached', () => {
    expect(figures(runningRows(view(), 3))).toEqual([
      ['2027', null, undefined, null, undefined],
      ['2026', 90, null, 9, 95],
    ])
  })
})

// The server squeezes each season's own run-up into the seven days before opening day
describe('the days before registration opened', () => {
  const early = { day_offset: -4, gross_enrolled: 12, gross_enrolled_2026: 9 }

  it('have figures and no change: the same day there is another real day in each season', () => {
    const v = view()
    expect(
      runningRows({ ...v, daily: [early, ...v.daily] }, -4).map((r) => [r.name, r.value, r.change])
    ).toEqual([
      ['2027', 12, undefined],
      ['2026', 9, null],
    ])
  })

  it("keep the answer's own change while the season rests on one", () => {
    const v = view({ data: answer({ today_day_offset: null, current_day_offset: -4 }) })
    expect(runningRows({ ...v, daily: [early, ...v.daily] }, -4)[1]?.change).toBe(12)
  })

  it('are not ahead or behind', () => {
    const v = view()
    expect(gapDays({ ...v, daily: [early, ...v.daily] }).map((row) => row['gap'])).toEqual([
      null,
      5,
      9,
      13,
      null,
    ])
  })
})

it('has one row for the season on screen while the next one loads, when that has it ticked', () => {
  const ids = runningRows(view({ selectedYears: [2027, 2026] }), 2).map((r) => r.id)
  expect(ids).toEqual(['2027-total', '2026-total'])
})

describe('split by gender', () => {
  const series = [
    { key: 'boys', gender: 'M', label: 'Boys', color: 'blue' },
    { key: 'girls', gender: 'F', label: 'Girls', color: 'pink' },
  ]
  const split = (over: Partial<SeasonView> = {}) => {
    const base = view(over)
    return {
      ...base,
      split: true,
      genderSeries: series,
      data: {
        ...base.data,
        prior_year_by_gender: ['M', 'F'].map((gender) =>
          curve({ year: 2026, gender, weekly: [week({ gross_enrolled: 50, enrolled: 41 })] })
        ),
      },
      daily: base.daily.map((row) => ({
        ...row,
        gross_enrolled_boys: 28,
        gross_enrolled_girls: 32,
        gross_enrolled_boys_2026: 20,
        gross_enrolled_girls_2026: 27,
      })),
      weekly: base.weekly.map((row) => ({
        ...row,
        weekly_enrolled_boys: 20,
        weekly_cancelled_boys: 2,
        weekly_enrolled_girls: 27,
        weekly_cancelled_girls: 0,
        weekly_enrolled_boys_2026: 40,
        weekly_cancelled_boys_2026: 5,
        weekly_enrolled_girls_2026: 49,
        weekly_cancelled_girls_2026: 4,
      })),
    }
  }

  it('ends each season with its Total, cancelled and final included', () => {
    expect(figures(runningRows(split(), 2))).toEqual([
      ['Boys 2027', 28, undefined, undefined, undefined],
      ['Girls 2027', 32, undefined, undefined, undefined],
      ['Total 2027', 60, undefined, 2, undefined],
      ['Boys 2026', 20, 8, undefined, 50],
      ['Girls 2026', 27, 5, undefined, 50],
      ['Total 2026', 48, 12, 4, 95],
    ])
  })

  it('has one tick box for the season, on its first row', () => {
    expect(
      runningRows(split(), 2)
        .filter((r) => r.picks)
        .map((r) => r.name)
    ).toEqual(['Boys 2026'])
  })

  it('week by week keeps the cancellations of each gender', () => {
    expect(
      weeklyRows(split({ count: 'enrolled' }), 1).map((r) => [r.name, r.value, r.cancelled])
    ).toEqual([
      ['Boys 2027', 20, 2],
      ['Girls 2027', 27, 0],
      ['Total 2027', 47, 2],
      ['Boys 2026', 40, 5],
      ['Girls 2026', 49, 4],
      ['Total 2026', 89, 9],
    ])
  })

  it('draws the earlier season dashed in the same colours, and no combined line', () => {
    expect(seasonLines(split(), 'gross_enrolled').map((l) => [l.key, l.color, l.dash])).toEqual([
      ['gross_enrolled_boys', 'blue', undefined],
      ['gross_enrolled_girls', 'pink', undefined],
      ['gross_enrolled_boys_2026', 'blue', '5 4'],
      ['gross_enrolled_girls_2026', 'pink', '5 4'],
    ])
  })
})

describe('week by week', () => {
  it('reads the week of each season, with the dates of its own week', () => {
    expect(weeklyRows(view(), 1).map((r) => [r.name, r.date, r.value, r.cancelled])).toEqual([
      ['2027', 'Nov 4–10', 60, undefined],
      ['2026', 'Nov 5–11', 90, undefined],
    ])
    expect(
      weeklyRows(view({ count: 'enrolled' }), 1).map((r) => [r.name, r.value, r.cancelled])
    ).toEqual([
      ['2027', 47, 2],
      ['2026', 89, 9],
    ])
  })

  it('writes a week that runs into the next month with both', () => {
    expect(weeklyRows(view(), 4).map((r) => r.date)).toEqual(['Nov 25 – Dec 1', 'Nov 26 – Dec 2'])
  })
})

describe('a season keeps its colour', () => {
  it('whatever else is ticked', () => {
    const three = answer()
    three.prior_years = [
      { year: 2024, daily: [], weekly: [] },
      { year: 2025, daily: [], weekly: [] },
      ...three.prior_years,
    ]
    const colorOf = (selectedYears: number[]) =>
      seasonLines(view({ data: three, selectedYears }), 'gross_enrolled').find(
        (l) => l.year === 2024
      )?.color
    expect(colorOf([2026, 2025, 2024])).toBeTruthy()
    expect(colorOf([2024])).toBe(colorOf([2026, 2025, 2024]))
  })
})

describe('what the page says first', () => {
  it('says how many applied, and against the same registration day', () => {
    expect(headline(view())).toBe(
      '60 campers have applied, 12 more than 2026 on the same registration day'
    )
    expect(headline(view({ count: 'enrolled' }))).toBe(
      '45 camper-sessions enrolled, 8 more than 2026 on the same registration day'
    )
  })

  it('says fewer, level, one camper, and nothing to compare with', () => {
    const with_ = (applications_at_current_point: number | null) =>
      answer({
        prior_years: [{ ...answer().prior_years[0]!, applications_at_current_point }],
      })
    expect(headline(view({ data: with_(61) }))).toBe(
      '60 campers have applied, 1 fewer than 2026 on the same registration day'
    )
    expect(headline(view({ data: with_(60) }))).toBe(
      '60 campers have applied, level with 2026 on the same registration day'
    )
    expect(headline(view({ data: with_(null) }))).toBe('60 campers have applied')
    const single = answer()
    single.combined.weekly[0]!.gross_enrolled = 1
    expect(headline(view({ data: single, selectedYears: [], comparisonYear: null }))).toBe(
      '1 camper has applied'
    )
  })

  it('a season that is over compares the ends, and one that has not opened never says so', () => {
    const over = answer({ prior_basis: 'final', today_day_offset: null })
    over.prior_years[0]!.applications_at_current_point = 95
    expect(headline(view({ data: over }))).toBe(
      '60 campers applied, 35 fewer than 2026 by the end of the season'
    )
    expect(headline(view({ data: answer({ today_day_offset: null }) }))).toMatch(
      /same registration day$/
    )
  })
})

describe('seasons that opened on other days', () => {
  it('says how far apart they opened to everyone, and which days are not alike', () => {
    expect(differentCalendarsLine(view())).toBe(
      '2027 opened to all 7 days sooner than 2026, counted from priority day. From day 15 to day 21 the two are not like for like.'
    )
    // The bars of days 15 to 21, counted from 0; on day 22 both are open to all
    expect(unlikeDays(view())).toEqual([13.5, 20.5])
  })

  it('says nothing when they opened within a day of each other, or a date is missing', () => {
    const near = answer()
    near.prior_year_phase_markers![2026]![1]!.date = '2025-11-20'
    expect(differentCalendarsLine(view({ data: near }))).toBeNull()
    expect(
      differentCalendarsLine(view({ data: answer({ prior_year_phase_markers: {} }) }))
    ).toBeNull()
    expect(differentCalendarsLine(view({ comparisonYear: null }))).toBeNull()
  })

  /** Five earlier seasons, each opened to all on its own day (counted from 0); this one on day 14, the 15th. */
  const OPENED = { 2026: 21, 2025: 22, 2024: 22, 2023: 14, 2022: 21 }
  const starts = (year: number) => `${String(year - 1)}-11-05`
  const later = (year: number, days: number) =>
    new Date(Date.parse(`${starts(year)}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
  function seasons(
    opened: Readonly<Record<number, number>> = OPENED,
    over: Partial<SeasonView> = {}
  ) {
    const years = Object.keys(opened).map(Number)
    const data = answer({
      prior_years: years.map((year) => ({ year, daily: [], weekly: [] })),
      prior_year_season_starts: Object.fromEntries(years.map((y) => [y, starts(y)])),
      prior_year_phase_markers: Object.fromEntries(
        years.map((y) => [
          y,
          [{ phase: 'open', date: later(y, opened[y]!), label: 'Open', week_number: 1 }],
        ])
      ),
    })
    return view({
      data,
      selectedYears: years,
      daily: Array.from({ length: 30 }, (_, offset) => ({
        day_offset: offset,
        gross_enrolled: offset,
        ...Object.fromEntries(years.map((y) => [`gross_enrolled_${String(y)}`, y + offset])),
      })),
      ...over,
    })
  }

  it('rings every season on its own line at the day it opened to all, where that is another day', () => {
    // 2023 opened on this season's day, so it has no ring; only the most recent has the words
    expect(openingRings(seasons())).toEqual([
      { at: 21, y: 2026 + 21, color: seasonColor(1), text: '2026 opens to all, day 22' },
      { at: 22, y: 2025 + 22, color: seasonColor(2) },
      { at: 22, y: 2024 + 22, color: seasonColor(3) },
      { at: 21, y: 2022 + 21, color: seasonColor(5) },
    ])
  })

  it('gives the words to the most recent season that has a ring, compared or not', () => {
    const words = (opened: Readonly<Record<number, number>>) =>
      openingRings(seasons(opened)).map((r) => r.text)
    expect(words({ 2026: 14, 2025: 20, 2024: 16 })).toEqual([
      '2025 opens to all, day 21',
      undefined,
    ])
    expect(words({ 2026: 14 })).toEqual([])
  })

  it('rings nothing where a date or the figure is missing', () => {
    expect(openingRings(seasons({ 2026: 40 }))).toEqual([])
    const undated = seasons({ 2026: 21 })
    expect(openingRings({ ...undated, data: { ...undated.data, phase_markers: [] } })).toEqual([])
    expect(openingRings(view({ data: answer({ prior_year_phase_markers: {} }) }))).toEqual([])
  })

  it('by gender rings each of the season’s lines, with the words at the highest', () => {
    const series = [
      { key: 'F', gender: 'F', label: 'Girls', color: 'pink' },
      { key: 'M', gender: 'M', label: 'Boys', color: 'blue' },
    ]
    const split = seasons(
      { 2026: 21 },
      {
        split: true,
        genderSeries: series,
        daily: [{ day_offset: 21, gross_enrolled_F_2026: 8, gross_enrolled_M_2026: 12 }],
      }
    )
    expect(openingRings(split)).toEqual([
      { at: 21, y: 8, color: 'pink' },
      { at: 21, y: 12, color: 'blue', text: '2026 opens to all, day 22' },
    ])
  })

  it('says what a ring is, and which day each season opened once there are several', () => {
    expect(ringNote(seasons())).toBe(
      'marks the day an earlier season opened to all, where that wasn’t day 15 as in 2027. Day 22: 2026 and 2022. Day 23: 2025 and 2024.'
    )
    expect(ringNote(seasons({ 2026: 21 }))).toBe(
      'marks the day an earlier season opened to all, where that wasn’t day 15 as in 2027.'
    )
    expect(ringNote(seasons({ 2026: 14 }))).toBeNull()
  })

  it('names each opening on the chart, and today', () => {
    expect(openingMarks(view(), false).map((m) => [m.text, m.at])).toEqual([
      ['Priority', 0],
      ['Open to all', 14],
      ['Today', 2],
    ])
    expect(openingMarks(view(), true).map((m) => [m.text, m.at])).toEqual([
      ['Priority', 1],
      ['Open to all', 3],
      ['Today', 1],
    ])
  })
})

describe('ahead or behind', () => {
  it('is this season less the compared one, on every day both have', () => {
    expect(gapDays(view()).map((row) => row['gap'])).toEqual([5, 9, 13, null])
  })
})

/** Trends > Cancellations: its answer carries the cancelled count in `enrolled`, and a week's in `delta`. */
describe('cancellations', () => {
  const cancelDay = (offset: number, n: number) => day(offset, 0, n, n)
  const cancelled = (over: Partial<VelocityResponse> = {}) =>
    answer({
      combined: curve({
        daily: [cancelDay(0, 1), cancelDay(1, 3), cancelDay(2, 6)],
        weekly: [week({ enrolled: 6, delta: 6, is_partial: true, days_in_week: 3 })],
      }),
      prior_years: [
        {
          year: 2026,
          daily: [],
          weekly: [week({ enrolled: 7, delta: 7 }), week({ week_number: 2, enrolled: 11 })],
          at_current_point: 4,
        },
      ],
      cancelled_to_date: 6,
      ...over,
    })
  const cancels = (over: Partial<SeasonView> = {}): SeasonView =>
    view({
      data: cancelled(),
      count: 'cancelled',
      daily: [
        { day_offset: 0, cancelled: 1, cancelled_2026: 2 },
        { day_offset: 1, cancelled: 3, cancelled_2026: 3 },
        { day_offset: 2, cancelled: 6, cancelled_2026: 4 },
        { day_offset: 3, cancelled: null, cancelled_2026: 5 },
      ],
      weekly: [
        { week_number: 1, newly_cancelled: 6, newly_cancelled_2026: 7 },
        { week_number: 2, newly_cancelled: null, newly_cancelled_2026: 4 },
      ],
      ...over,
    })

  it('rests on the figures of the four boxes, with no Cancelled of its own beside them', () => {
    expect(figures(runningRows(cancels(), 2))).toEqual([
      ['2027', 6, undefined, undefined, undefined],
      ['2026', 4, 2, undefined, 11],
    ])
  })

  it('never falls back to the line where the answer has no figure', () => {
    const data = cancelled({
      prior_year_cancelled_to_date: [
        { year: 2026, cancelled_at_current_week: null, cancelled_final: null },
      ],
    })
    expect(figures(runningRows(cancels({ data }), 2))[1]).toEqual([
      '2026',
      null,
      null,
      undefined,
      null,
    ])
  })

  it('reads another day off each line', () => {
    expect(figures(runningRows(cancels(), 1))).toEqual([
      ['2027', 3, undefined, undefined, undefined],
      ['2026', 3, 0, undefined, 11],
    ])
  })

  it('says a season has no history where its date would be', () => {
    const none = { year: 2026, cancelled_at_current_week: null, cancelled_final: null }
    const dateOf = (over: Partial<VelocityResponse>) =>
      runningRows(cancels({ data: cancelled(over) }), 2)[1]?.date
    expect(
      dateOf({ prior_year_cancelled_to_date: [{ ...none, has_cancellation_data: false }] })
    ).toBe('no history')
    // A length it didn't run is not a season without history: By session says it
    expect(
      dateOf({
        prior_year_cancelled_to_date: [{ ...none, has_cancellation_data: false }],
        prior_years: [{ year: 2026, daily: [], weekly: [], length_not_run: true }],
      })
    ).toBe('Nov 7')
  })

  it('says it week by week too', () => {
    const data = cancelled({
      prior_year_cancelled_to_date: [
        {
          year: 2026,
          cancelled_at_current_week: null,
          cancelled_final: null,
          has_cancellation_data: false,
        },
      ],
    })
    expect(weeklyRows(cancels({ data }), 1)[1]?.date).toBe('no history')
  })

  it('draws this season in the red of a cancellation, the others in their own colour', () => {
    expect(seasonLines(cancels(), 'cancelled').map((l) => [l.key, l.color])).toEqual([
      ['cancelled', SEASON_CANCELLED],
      ['cancelled_2026', seasonColor(1)],
    ])
    expect(runningRows(cancels(), 2).map((r) => r.color)).toEqual([
      SEASON_CANCELLED,
      seasonColor(1),
    ])
  })

  it('has how many cancelled in each week', () => {
    expect(weeklyRows(cancels(), 1).map((r) => [r.name, r.value, r.cancelled])).toEqual([
      ['2027', 6, undefined],
      ['2026', 7, undefined],
    ])
  })

  it('has the difference day by day', () => {
    expect(gapDays(cancels()).map((r) => r['gap'])).toEqual([-1, 0, 2, null])
  })

  it('ends each season with its Total by gender, with this gender’s final', () => {
    const girls = { key: 'girls', gender: 'F', label: 'Girls', color: 'pink' }
    const data = cancelled({
      by_gender: [curve({ gender: 'F', weekly: [week({ enrolled: 2 })] })],
      prior_year_by_gender: [curve({ year: 2026, gender: 'F', weekly: [week({ enrolled: 5 })] })],
    })
    const daily = [{ day_offset: 2, cancelled_girls: 2, cancelled_girls_2026: 1 }]
    const rows = runningRows(cancels({ data, split: true, genderSeries: [girls], daily }), 2)
    expect(figures(rows)).toEqual([
      ['Girls 2027', 2, undefined, undefined, undefined],
      ['Total 2027', 6, undefined, undefined, undefined],
      ['Girls 2026', 1, 1, undefined, 5],
      ['Total 2026', 4, 2, undefined, 11],
    ])
    // By gender the lines wear the gender's own colour
    expect(
      seasonLines(cancels({ data, split: true, genderSeries: [girls] }), 'cancelled')[0]?.color
    ).toBe('pink')
  })

  it('ends an identity group nobody of which cancelled at 0, not at a dash', () => {
    const series = { key: 'non_binary', gender: 'Non-binary', label: 'Non-binary', color: 'pink' }
    const nonBinary = (over: Partial<VelocityResponse>) => {
      const data = cancelled({
        gender_basis: 'identity',
        by_gender: [curve({ gender: 'Non-binary', weekly: [week({ enrolled: 2 })] })],
        ...over,
      })
      const daily = [{ day_offset: 2, cancelled_non_binary: 2, cancelled_non_binary_2026: 0 }]
      return figures(
        runningRows(cancels({ data, split: true, genderSeries: [series], daily }), 2)
      )[2]
    }
    expect(nonBinary({})).toEqual(['Non-binary 2026', 0, 2, undefined, 0])
    expect(nonBinary({ prior_years: [{ year: 2026, daily: [], weekly: [] }] })?.[4]).toBeNull()
  })

  it('says first how many, and against last season on the same day', () => {
    const says = (data: VelocityResponse) => headline(cancels({ data }))
    expect(says(cancelled())).toBe(
      '6 cancelled so far, 2 more than 2026 on the same registration day'
    )
    const then = (n: number | null, final = 11) => ({
      prior_year_cancelled_to_date: [
        { year: 2026, cancelled_at_current_week: n, cancelled_final: final },
      ],
    })
    expect(says(cancelled(then(9)))).toBe(
      '6 cancelled so far, 3 fewer than 2026 on the same registration day'
    )
    expect(says(cancelled(then(6)))).toBe(
      '6 cancelled so far, level with 2026 on the same registration day'
    )
    expect(says(cancelled(then(null)))).toBe('6 cancelled so far')
    expect(says(cancelled({ prior_basis: 'final', ...then(11) }))).toBe(
      '6 cancelled, 5 fewer than 2026 by the end of the season'
    )
  })
})

describe('beside a season that cancelled a session this one runs (owner, Jan 1, 2027)', () => {
  // 10 of the 60 applied for the session 2026 cancelled, and 8 of the 45 are in it
  const apart = (over: Partial<VelocityResponse> = {}) => {
    const data = answer(over)
    return answer({
      ...over,
      prior_years: data.prior_years.map((py) => ({
        ...py,
        beside: {
          daily: [day(0, 33, 25), day(1, 42, 31), day(2, 50, 37)],
          weekly: [week({ gross_enrolled: 50, enrolled: 37 })],
          by_gender: [
            curve({
              gender: 'F',
              daily: [day(1, 20, 16), day(2, 24, 18)],
              weekly: [week({ gross_enrolled: 24, enrolled: 18 })],
            }),
          ],
        },
      })),
    })
  }

  it('keeps everyone in the figure and compares without it, on any day', () => {
    expect(figures(runningRows(view({ data: apart() }), 2))).toEqual([
      ['2027', 60, undefined, 2, undefined],
      ['2026', 48, 2, 4, 95],
    ])
    expect(figures(runningRows(view({ data: apart(), count: 'enrolled' }), 2))[1]).toEqual([
      '2026',
      37,
      0,
      4,
      84,
    ])
    expect(runningRows(view({ data: apart() }), 1)[1]).toMatchObject({ value: 41, change: 1 })
    expect(runningRows(view({ data: apart() }), 3)[1]).toMatchObject({ value: 90, change: null })
  })

  it('says it first and draws it', () => {
    expect(headline(view({ data: apart() }))).toBe(
      '60 campers have applied, 2 more than 2026 on the same registration day'
    )
    expect(gapDays(view({ data: apart() })).map((r) => r['gap'])).toEqual([-2, 1, 3, null])
  })

  it('compares a gender without it too', () => {
    const girls = { key: 'girls', label: 'Girls', gender: 'F', color: 'red' }
    const data = apart({ by_gender: [curve({ gender: 'F', weekly: [week({ enrolled: 22 })] })] })
    const split = view({
      data,
      count: 'enrolled',
      split: true,
      genderSeries: [girls] as unknown as SeasonView['genderSeries'],
      daily: [1, 2].map((offset) => ({
        day_offset: offset,
        enrolled_girls: 20 + offset,
        enrolled_girls_2026: 15,
      })),
    })
    const change = (at: number) =>
      runningRows(split, at).find((r) => r.name === 'Girls 2026')?.change
    expect([change(1), change(2)]).toEqual([1, 3])
  })

  it('counts a group with nobody left in it as none on Cancellations by identity', () => {
    const other = { key: 'other', label: 'Another identity', gender: 'X', color: 'red' }
    const data = apart({ gender_basis: 'identity' })
    const split = view({
      data,
      count: 'cancelled',
      split: true,
      genderSeries: [other] as unknown as SeasonView['genderSeries'],
      daily: [{ day_offset: 2, cancelled_other: 4, cancelled_other_2026: 1 }],
    })
    expect(runningRows(split, 2).find((r) => r.name === 'Another identity 2026')?.change).toBe(-1)
  })
})
