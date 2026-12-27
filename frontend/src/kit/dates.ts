/**
 * Dates as Camperships shows them. "Today" is camp time, the zone the server's as-of reads cut
 * on (api/services/camp_calendar.py CAMP_TZ). Days arrive as YYYY-MM-DD and are read by their
 * parts, never through `new Date(…)`, which would shift them a day in a western time zone.
 */

const CAMP_TIME_ZONE = 'America/Los_Angeles'
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/

/** Today on camp time, YYYY-MM-DD. */
export function campToday(now: Date = new Date()): string {
  // Built from parts: a locale's numeric order is CLDR's to change, ISO is ours.
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: CAMP_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return `${part('year')}-${part('month').padStart(2, '0')}-${part('day').padStart(2, '0')}`
}

/**
 * A stored moment's day at camp, YYYY-MM-DD: "2027-03-10 01:30:00.000Z" is 2027-03-09. A bare day and anything
 * unreadable come back unchanged. Not for a plain day stored as midnight UTC (`effective_date`, a birthdate): that
 * is already right by its first ten characters (docs/architecture/campminder-date-fields.md).
 */
export function campDay(moment: string): string {
  if (ISO_DAY.test(moment)) return moment
  const at = new Date(moment)
  return Number.isNaN(at.getTime()) ? moment : campToday(at)
}

const HOUR_MS = 3_600_000

/**
 * The day at camp of an Eastern wall-clock stamp that names no zone ("2026-09-01 00:15:00" is 2026-08-31).
 * A bare day comes back unchanged.
 */
export function campDayOfEastern(stamp: string): string {
  const wall = Date.parse(`${stamp.slice(0, 10)}T${stamp.slice(11, 19)}Z`)
  if (Number.isNaN(wall)) return stamp
  // Eastern is UTC-4 in summer, UTC-5 in winter: it is summer when its clock at UTC-4 reads the stamp's own hour.
  const summer = new Date(wall + 4 * HOUR_MS)
  const hour = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    hour: '2-digit',
    hourCycle: 'h23',
  }).format(summer)
  return campToday(hour === stamp.slice(11, 13) ? summer : new Date(wall + 5 * HOUR_MS))
}

/** A real calendar day in YYYY-MM-DD, or null (2026-02-30 is not one). */
export function parseIsoDay(raw: string): { year: number; month: number; day: number } | null {
  const match = ISO_DAY.exec(raw)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const probe = new Date(Date.UTC(year, month - 1, day))
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null
  }
  return { year, month, day }
}

/** "Apr 1". A timestamp is read by its day part (a moment goes through campDay first); anything unreadable comes back unchanged. */
export function formatShortDate(iso: string): string {
  const day = parseIsoDay(iso.slice(0, 10))
  if (day === null) return iso
  return `${MONTHS[day.month - 1] ?? ''} ${String(day.day)}`
}

/** "Apr 1, 2027". */
export function formatLongDate(iso: string): string {
  const day = parseIsoDay(iso.slice(0, 10))
  if (day === null) return iso
  return `${formatShortDate(iso)}, ${String(day.year)}`
}

/** The pieces of a stored moment on camp time; null when it cannot be read. */
function campParts(
  iso: string,
  options: Intl.DateTimeFormatOptions
): ((type: Intl.DateTimeFormatPartTypes) => string) | null {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return null
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: CAMP_TIME_ZONE,
    ...options,
  }).formatToParts(at)
  return (type) => parts.find((p) => p.type === type)?.value ?? ''
}

/**
 * "4:05 PM": a stored moment's clock on camp time. The app writes every time this way, 12-hour (owner, 2026-12-26);
 * `test/campTime.guard.test.ts` holds it. Anything unreadable comes back unchanged.
 */
export function formatCampTime(iso: string): string {
  const part = campParts(iso, { hour: 'numeric', minute: '2-digit', hour12: true })
  return part === null ? iso : `${part('hour')}:${part('minute')} ${part('dayPeriod')}`
}

/** "Apr 9, 4:05 PM": a stored moment on camp time. Anything unreadable comes back unchanged. */
export function formatCampDateTime(iso: string): string {
  const part = campParts(iso, { month: 'short', day: 'numeric' })
  return part === null ? iso : `${part('month')} ${part('day')}, ${formatCampTime(iso)}`
}

/** "2027-04-09 16:05": a stored moment in a CSV cell, on camp time. Sortable, so 24-hour; never for a page. */
export function campDayTime(iso: string): string {
  const part = campParts(iso, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  return part === null ? iso : `${campDay(iso)} ${part('hour')}:${part('minute')}`
}
