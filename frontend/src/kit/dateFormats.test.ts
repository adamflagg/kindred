import { format, formatDistanceToNow } from 'date-fns'
import { describe, expect, it } from 'vitest'

import { ZONES, useZone } from './capture/dateZones'
import {
  formatCampMoment,
  formatDateLook,
  formatDayRange,
  formatPrintStamp,
  type DateLook,
} from './dateFormats'

type Oracle = (at: Date, timeZone?: string) => string

const withZone = (options: Intl.DateTimeFormatOptions, timeZone?: string) =>
  timeZone === undefined ? options : { ...options, timeZone }

const MONTH_DAY_TIME = {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
} as const
const MONTH_DAY_TIME2 = {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
} as const

// Each oracle is the raw call exactly as the call site wrote it.
const LOOKS: Record<DateLook, Oracle> = {
  localeDate: (at) => at.toLocaleDateString(),
  localeDateTime: (at) => at.toLocaleString(),
  localeMonthDayTime: (at) => at.toLocaleString(undefined, MONTH_DAY_TIME),
  localeMonthDayTime2: (at) => at.toLocaleString(undefined, MONTH_DAY_TIME2),
  localeMonthDayTime2Date: (at) => at.toLocaleDateString(undefined, MONTH_DAY_TIME2),
  localeYearMonthDayTime2: (at) =>
    at.toLocaleString(undefined, { year: 'numeric', ...MONTH_DAY_TIME2 }),
  usMonthDayYearTime2Date: (at) =>
    at.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }),
  usMonthDayTime: (at) => at.toLocaleString('en-US', MONTH_DAY_TIME),
  usMonthDay: (at, timeZone) =>
    at.toLocaleDateString('en-US', withZone({ month: 'short', day: 'numeric' }, timeZone)),
  usWeekdayMonthDay: (at) =>
    at.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }),
  usWeekdayYearMonthDay: (at) =>
    at.toLocaleDateString('en-US', {
      weekday: 'short',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    }),
  usClock24: (at) =>
    at.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false }),
  usClock24Seconds: (at) =>
    at.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }),
  usClock: (at) => at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }),
  usWeekdayLongMonthDay: (at) =>
    at.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' }),
  usMonthDayYear: (at) =>
    at.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
  usLongMonthDayYear: (at) =>
    at.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }),
  fnsAgo: (at) => formatDistanceToNow(at, { addSuffix: true }),
  fnsMonthDay: (at) => format(at, 'MMM d'),
  fnsMonthDayTime: (at) => format(at, 'MMM d, h:mm a'),
  fnsMonthDayYear: (at) => format(at, 'MMM d, yyyy'),
}

const INSTANTS = [
  new Date('2026-01-05T03:20:00Z'),
  new Date('2026-07-04T16:05:00Z'),
  new Date('2026-12-31T23:59:30Z'),
]

describe.each(ZONES)('formatDateLook in %s', (zone) => {
  useZone(zone)

  it.each(Object.keys(LOOKS) as DateLook[])('%s formats exactly as the raw call', (look) => {
    for (const at of INSTANTS) {
      expect(formatDateLook(at, look)).toBe(LOOKS[look](at))
    }
  })

  it('usMonthDay honours a passed timeZone', () => {
    const at = new Date('2026-07-05T02:00:00Z')
    expect(formatDateLook(at, 'usMonthDay', 'America/Los_Angeles')).toBe(
      at.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        timeZone: 'America/Los_Angeles',
      })
    )
    expect(formatDateLook(at, 'usMonthDay', 'America/Los_Angeles')).toBe('Jul 4')
    expect(formatDateLook(at, 'usMonthDay', 'Pacific/Auckland')).toBe('Jul 5')
  })
})

describe('formatDayRange', () => {
  it('collapses a same-month range', () => {
    expect(formatDayRange('2026-09-04', '2026-09-07')).toBe('Sep 4–7, 2026')
  })

  it('spells out both months when the weekend spans one', () => {
    expect(formatDayRange('2026-10-30', '2026-11-01')).toBe('Oct 30 – Nov 1, 2026')
  })

  it('shows a single date when start and end match', () => {
    expect(formatDayRange('2026-09-04', '2026-09-04')).toBe('Sep 4, 2026')
  })

  it('reads the PocketBase datetime the API actually sends', () => {
    expect(formatDayRange('2026-05-22 07:00:00.000Z', '2026-05-25 07:00:00.000Z')).toBe(
      'May 22–25, 2026'
    )
  })

  it('takes the calendar date rather than converting the instant', () => {
    expect(formatDayRange('2026-05-22 07:00:00.000Z', '2026-05-22 07:00:00.000Z')).toBe(
      'May 22, 2026'
    )
  })

  it('spans months in the PocketBase format too', () => {
    expect(formatDayRange('2026-10-30 07:00:00.000Z', '2026-11-01 07:00:00.000Z')).toBe(
      'Oct 30 – Nov 1, 2026'
    )
  })

  it('returns an empty string when dates are missing or unparseable', () => {
    expect(formatDayRange(undefined, undefined)).toBe('')
    expect(formatDayRange('2026-09-04', undefined)).toBe('')
    expect(formatDayRange('not a date', '2026-09-04')).toBe('')
  })
})

describe('formatPrintStamp (#68)', () => {
  it('reads as "Thu Oct 15, 2026, 4:12 PM" in camp time', () => {
    expect(formatPrintStamp(new Date('2026-10-15T23:12:00Z'))).toBe('Thu Oct 15, 2026, 4:12 PM')
  })
})

describe('formatCampMoment', () => {
  it('says as of when, on camp time', () => {
    expect(formatCampMoment('2027-02-03T22:10:00Z')).toBe('Feb 3, 2:10 pm')
  })

  it('hands back what it cannot read', () => {
    expect(formatCampMoment('not a moment')).toBe('not a moment')
  })
})
