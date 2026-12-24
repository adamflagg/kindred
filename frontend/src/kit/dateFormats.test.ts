import { formatDistanceToNow } from 'date-fns'
import { describe, expect, it } from 'vitest'

import { ZONES, useZone } from './capture/dateZones'
import {
  formatCampMoment,
  formatCampStamp,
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

// Each oracle is the raw call exactly as the call site wrote it, plus the zone.
const LOOKS: Record<DateLook, Oracle> = {
  usMonthDayYearTime: (at, timeZone) =>
    at.toLocaleString('en-US', withZone({ year: 'numeric', ...MONTH_DAY_TIME }, timeZone)),
  usMonthDayTime: (at, timeZone) => at.toLocaleString('en-US', withZone(MONTH_DAY_TIME, timeZone)),
  usMonthDay: (at, timeZone) =>
    at.toLocaleDateString('en-US', withZone({ month: 'short', day: 'numeric' }, timeZone)),
  usWeekdayMonthDay: (at, timeZone) =>
    at.toLocaleDateString(
      'en-US',
      withZone({ weekday: 'short', month: 'short', day: 'numeric' }, timeZone)
    ),
  usWeekdayYearMonthDay: (at, timeZone) =>
    at.toLocaleDateString(
      'en-US',
      withZone(
        {
          weekday: 'short',
          year: 'numeric',
          month: 'short',
          day: 'numeric',
        },
        timeZone
      )
    ),
  usClock24: (at, timeZone) =>
    at.toLocaleTimeString(
      'en-US',
      withZone({ hour: '2-digit', minute: '2-digit', hour12: false }, timeZone)
    ),
  usClock24Seconds: (at, timeZone) =>
    at.toLocaleTimeString(
      'en-US',
      withZone(
        {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
        },
        timeZone
      )
    ),
  usWeekdayLongMonthDay: (at, timeZone) =>
    at.toLocaleDateString(
      'en-US',
      withZone({ weekday: 'long', month: 'short', day: 'numeric' }, timeZone)
    ),
  usMonthDayYear: (at, timeZone) =>
    at.toLocaleDateString(
      'en-US',
      withZone({ month: 'short', day: 'numeric', year: 'numeric' }, timeZone)
    ),
  usLongMonthDayYear: (at, timeZone) =>
    at.toLocaleDateString(
      'en-US',
      withZone({ year: 'numeric', month: 'long', day: 'numeric' }, timeZone)
    ),
  fnsAgo: (at) => formatDistanceToNow(at, { addSuffix: true }),
}

const LOCAL_DAY_LOOKS: DateLook[] = ['usMonthDay', 'usWeekdayLongMonthDay']

const INSTANTS = [
  new Date('2026-01-05T03:20:00Z'),
  new Date('2026-07-04T16:05:00Z'),
  new Date('2026-12-31T23:59:30Z'),
]

describe.each(ZONES)('formatDateLook in %s', (zone) => {
  useZone(zone)

  it.each((Object.keys(LOOKS) as DateLook[]).filter((look) => !LOCAL_DAY_LOOKS.includes(look)))(
    '%s prints West Coast time, whatever zone the browser is in',
    (look) => {
      for (const at of INSTANTS) {
        expect(formatDateLook(at, look)).toBe(LOOKS[look](at, 'America/Los_Angeles'))
      }
    }
  )

  it.each(LOCAL_DAY_LOOKS)('%s prints the plain day its caller built at local midnight', (look) => {
    const day = new Date(2026, 6, 4)
    expect(formatDateLook(day, look)).toBe(LOOKS[look](day))
    expect(formatDateLook(day, look)).toContain('Jul 4')
  })
})

describe('one way to write a date and a time (C2)', () => {
  useZone('America/Los_Angeles')
  const at = new Date('2026-06-03T21:05:09Z')

  it('has no leading zero on the hour, and always names the month', () => {
    expect(formatDateLook(at, 'usMonthDayTime')).toBe('Jun 3, 2:05 PM')
    expect(formatDateLook(at, 'usMonthDayYearTime')).toBe('Jun 3, 2026, 2:05 PM')
    expect(formatDateLook(at, 'usMonthDayYear')).toBe('Jun 3, 2026')
  })
})

describe('a browser outside Pacific (owner, 2026-12-22)', () => {
  useZone('Pacific/Auckland')

  it('shows an evening moment on its West Coast day, in winter and in summer', () => {
    // 5:30pm PST on Jan 10; 5:30pm PDT on Jul 10. Both are the next day in UTC and in Auckland.
    expect(formatDateLook(new Date('2026-01-11T01:30:00Z'), 'usMonthDayTime')).toBe(
      'Jan 10, 5:30 PM'
    )
    expect(formatDateLook(new Date('2026-07-11T00:30:00Z'), 'usMonthDayTime')).toBe(
      'Jul 10, 5:30 PM'
    )
  })

  it('follows the clock change', () => {
    // 2026-03-08: 1:59 PST is followed by 3:00 PDT.
    expect(formatDateLook(new Date('2026-03-08T09:59:00Z'), 'usMonthDayTime')).toBe(
      'Mar 8, 1:59 AM'
    )
    expect(formatDateLook(new Date('2026-03-08T10:00:00Z'), 'usMonthDayTime')).toBe(
      'Mar 8, 3:00 AM'
    )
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

describe('formatCampStamp', () => {
  it('says the day, the year and the time, on camp time', () => {
    expect(formatCampStamp('2027-05-18 21:05:00.000Z')).toBe('May 18, 2027, 2:05 PM')
    // Past midnight UTC is still the evening before at camp.
    expect(formatCampStamp('2027-01-05T06:30:00Z')).toBe('Jan 4, 2027, 10:30 PM')
  })

  it('hands back what it cannot read', () => {
    expect(formatCampStamp('not a moment')).toBe('not a moment')
  })
})
