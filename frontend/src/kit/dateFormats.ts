/**
 * Every date and time the app prints outside `kit/dates.ts`, in one voice (C2, 2026-12-22): "Jun 3, 2026",
 * "2:05 PM" with no leading zero, "Jun 3, 2:05 PM", always en-US. Parsing (`new Date(x)`) stays at the call site,
 * and a look prints West Coast time whatever zone the browser is in (owner, 2026-12-22). The looks left are PROVISIONAL (kit capture 12c).
 */
import { formatDistanceToNow } from 'date-fns'

export type DateLook =
  | 'usMonthDayYearTime'
  | 'usMonthDayTime'
  | 'usMonthDay'
  | 'usWeekdayMonthDay'
  | 'usWeekdayYearMonthDay'
  | 'usClock24'
  | 'usClock24Seconds'
  | 'usWeekdayLongMonthDay'
  | 'usMonthDayYear'
  | 'usLongMonthDayYear'
  | 'fnsAgo'

const CAMP_TIME_ZONE = 'America/Los_Angeles'

type Method = 'date' | 'time' | 'string'
type Spec =
  | {
      readonly kind: 'intl'
      readonly method: Method
      readonly locale: 'en-US'
      readonly options: Intl.DateTimeFormatOptions | undefined
    }
  | { readonly kind: 'fnsAgo' }

const intl = (method: Method, locale: 'en-US', options?: Intl.DateTimeFormatOptions): Spec => ({
  kind: 'intl',
  method,
  locale,
  options,
})

const MONTH_DAY_TIME: Intl.DateTimeFormatOptions = {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
}

const DATE_LOOK: Record<DateLook, Spec> = {
  usMonthDayYearTime: intl('string', 'en-US', { year: 'numeric', ...MONTH_DAY_TIME }),
  usMonthDayTime: intl('string', 'en-US', MONTH_DAY_TIME),
  usMonthDay: intl('date', 'en-US', { month: 'short', day: 'numeric' }),
  usWeekdayMonthDay: intl('date', 'en-US', { weekday: 'short', month: 'short', day: 'numeric' }),
  usWeekdayYearMonthDay: intl('date', 'en-US', {
    weekday: 'short',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }),
  usClock24: intl('time', 'en-US', { hour: '2-digit', minute: '2-digit', hour12: false }),
  usClock24Seconds: intl('time', 'en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }),
  usWeekdayLongMonthDay: intl('date', 'en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  }),
  usMonthDayYear: intl('date', 'en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
  usLongMonthDayYear: intl('date', 'en-US', { year: 'numeric', month: 'long', day: 'numeric' }),
  fnsAgo: { kind: 'fnsAgo' },
}

/**
 * The looks that still print in the browser's zone. Two print a plain calendar day, not a moment: their callers
 * build it at the browser's local midnight (chart weeks, the priority date), so camp time would move it a day in a
 * browser east of camp.
 */
const LOCAL_LOOKS: ReadonlySet<DateLook> = new Set(['usMonthDay', 'usWeekdayLongMonthDay'])

/** One captured date format, on West Coast time unless it is one of LOCAL_LOOKS. */
export function formatDateLook(at: Date, look: DateLook): string {
  const spec = DATE_LOOK[look]
  if (spec.kind === 'fnsAgo') return formatDistanceToNow(at, { addSuffix: true })
  const options = LOCAL_LOOKS.has(look)
    ? spec.options
    : { ...spec.options, timeZone: CAMP_TIME_ZONE }
  if (spec.method === 'date') return at.toLocaleDateString(spec.locale, options)
  if (spec.method === 'time') return at.toLocaleTimeString(spec.locale, options)
  return at.toLocaleString(spec.locale, options)
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DATE_PART = /^(\d{4})-(\d{2})-(\d{2})/

function calendarDate(value: string): [number, number, number] | null {
  const match = DATE_PART.exec(value)
  if (!match) return null
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

/**
 * "Sep 4–7, 2026".
 *
 * Parsed by hand rather than through `new Date`, for two reasons. PocketBase
 * sends a datetime, not a date — "2026-05-22 07:00:00.000Z" — and that 07:00Z
 * IS local midnight at camp, so `new Date(...)` formatted in any negative
 * offset would land on the right day only by accident. Taking the leading
 * calendar date is what the field actually means.
 */
export function formatDayRange(start: string | undefined, end: string | undefined): string {
  if (start === undefined || end === undefined || start === '' || end === '') return ''

  const startParts = calendarDate(start)
  const endParts = calendarDate(end)
  if (!startParts || !endParts) return ''
  const [sy, sm, sd] = startParts
  const [ey, em, ed] = endParts

  const startMonth = MONTHS[sm - 1]
  const endMonth = MONTHS[em - 1]
  if (startMonth === undefined || endMonth === undefined) return ''

  if (sy === ey && sm === em && sd === ed) return `${startMonth} ${String(sd)}, ${String(sy)}`
  if (sy === ey && sm === em) {
    return `${startMonth} ${String(sd)}–${String(ed)}, ${String(sy)}`
  }
  return `${startMonth} ${String(sd)} – ${endMonth} ${String(ed)}, ${String(ey)}`
}

/** "Thu Oct 15, 2026, 4:12 PM", in camp time. */
export function formatPrintStamp(at: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: CAMP_TIME_ZONE,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).formatToParts(at)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return `${get('weekday')} ${get('month')} ${get('day')}, ${get('year')}, ${get('hour')}:${get('minute')} ${get('dayPeriod')}`
}

/** "May 18, 2027, 2:05 PM": a stored moment with its year, on camp time. Anything unreadable comes back unchanged. */
export function formatCampStamp(iso: string): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return iso
  // Everything after the weekday.
  return formatPrintStamp(at).replace(/^\S+ /, '')
}

/** "Feb 3, 2:10 pm": a stored moment on camp time (the held pile's). Anything unreadable comes back unchanged. */
export function formatCampMoment(iso: string): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return iso
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: CAMP_TIME_ZONE,
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).formatToParts(at)
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return `${part('month')} ${part('day')}, ${part('hour')}:${part('minute')} ${part('dayPeriod').toLowerCase()}`
}
