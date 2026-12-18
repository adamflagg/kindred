/**
 * Date formats captured from the app's raw `toLocale*` / `Intl.DateTimeFormat` / date-fns calls (kit capture 12c).
 * PROVISIONAL: each look prints exactly what its raw call printed, browser-locale and day-shift behaviour
 * included. Parsing (`new Date(x)`) stays at the call site. The designed formats are `kit/dates.ts`.
 */
import { format, formatDistanceToNow } from 'date-fns'

export type DateLook =
  | 'localeDate'
  | 'localeDateTime'
  | 'localeMonthDayTime'
  | 'localeMonthDayTime2'
  | 'localeMonthDayTime2Date'
  | 'localeYearMonthDayTime2'
  | 'usMonthDayYearTime2Date'
  | 'usMonthDayTime'
  | 'usMonthDay'
  | 'usWeekdayMonthDay'
  | 'usWeekdayYearMonthDay'
  | 'usClock24'
  | 'usClock24Seconds'
  | 'usClock'
  | 'usWeekdayLongMonthDay'
  | 'usMonthDayYear'
  | 'usLongMonthDayYear'
  | 'fnsAgo'
  | 'fnsMonthDay'
  | 'fnsMonthDayTime'
  | 'fnsMonthDayYear'

type Method = 'date' | 'time' | 'string'
type Spec =
  | {
      readonly kind: 'intl'
      readonly method: Method
      readonly locale: 'en-US' | undefined
      readonly options: Intl.DateTimeFormatOptions | undefined
    }
  | { readonly kind: 'fns'; readonly pattern: 'MMM d' | 'MMM d, h:mm a' | 'MMM d, yyyy' }
  | { readonly kind: 'fnsAgo' }

const intl = (
  method: Method,
  locale: 'en-US' | undefined,
  options?: Intl.DateTimeFormatOptions
): Spec => ({ kind: 'intl', method, locale, options })

const MONTH_DAY_TIME: Intl.DateTimeFormatOptions = {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
}
const MONTH_DAY_TIME2: Intl.DateTimeFormatOptions = {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
}

const DATE_LOOK: Record<DateLook, Spec> = {
  localeDate: intl('date', undefined),
  localeDateTime: intl('string', undefined),
  localeMonthDayTime: intl('string', undefined, MONTH_DAY_TIME),
  localeMonthDayTime2: intl('string', undefined, MONTH_DAY_TIME2),
  localeMonthDayTime2Date: intl('date', undefined, MONTH_DAY_TIME2),
  localeYearMonthDayTime2: intl('string', undefined, { year: 'numeric', ...MONTH_DAY_TIME2 }),
  usMonthDayYearTime2Date: intl('date', 'en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }),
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
  usClock: intl('time', 'en-US', { hour: 'numeric', minute: '2-digit' }),
  usWeekdayLongMonthDay: intl('date', 'en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  }),
  usMonthDayYear: intl('date', 'en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
  usLongMonthDayYear: intl('date', 'en-US', { year: 'numeric', month: 'long', day: 'numeric' }),
  fnsAgo: { kind: 'fnsAgo' },
  fnsMonthDay: { kind: 'fns', pattern: 'MMM d' },
  fnsMonthDayTime: { kind: 'fns', pattern: 'MMM d, h:mm a' },
  fnsMonthDayYear: { kind: 'fns', pattern: 'MMM d, yyyy' },
}

/** One captured date format. `timeZone` joins the Intl options only when passed (subjectNoteModel's usMonthDay). */
export function formatDateLook(at: Date, look: DateLook, timeZone?: string): string {
  const spec = DATE_LOOK[look]
  if (spec.kind === 'fnsAgo') return formatDistanceToNow(at, { addSuffix: true })
  if (spec.kind === 'fns') return format(at, spec.pattern)
  const options = timeZone === undefined ? spec.options : { ...(spec.options ?? {}), timeZone }
  if (spec.method === 'date') return at.toLocaleDateString(spec.locale, options)
  if (spec.method === 'time') return at.toLocaleTimeString(spec.locale, options)
  return at.toLocaleString(spec.locale, options)
}

const CAMP_TIME_ZONE = 'America/Los_Angeles'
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
