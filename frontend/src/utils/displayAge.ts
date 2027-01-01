/**
 * Display age utility — owner rulings 2026-09-24 and 2027-01-01.
 *
 * `persons.age` is CampMinder's yy.mm SNAPSHOT, taken whenever that year's
 * row last synced, and rows for different years sync at different times. The
 * old rule ("stored age minus (calendar year - viewing year)") therefore
 * drifted: a camper's two pages could read ages well over a year apart for
 * what is one year. So an age is computed from `birthdate` instead:
 *
 * - Current year: the age as of TODAY.
 * - Coming year: the age as of TODAY too (owner ruling 2027-01-01, "today's age everywhere"). It used to be the age on
 *   the session's first day, so from Oct 15 a card read older than Check Bunking and Optimize did, and dropped back on
 *   January 1. A session start the caller passes is ignored.
 * - Prior year: the age at that year's SESSION START. The caller passes it:
 *   the session in context on a board, or the person's earliest enrolled
 *   session start that year on the camper page (`earliestSessionStart`).
 *   With no session, the age on today's date that many years ago.
 * - No readable birthdate: the stored `persons.age`, less the years since in
 *   a prior year. That is APPROXIMATE — off by however far the snapshot's sync
 *   date sits from the day being shown.
 *
 * Output stays CampMinder's yy.mm, so `formatAge`/`displayCampMinderAge`
 * render it unchanged. Check Bunking and Optimize read the same age on the
 * same day (`bunking/camper_age.py`); `tests/fixtures/camper_age_cases.json`
 * holds the three together. Weekend surfaces do not read this: their ages come
 * from the server (`_shown_age` in `lodging_roster_service.py`), which keeps
 * CampMinder's own age this season and in a coming one (#2088) and shows the age on the weekend's
 * first day for a past one (#2819).
 */

import {
  completedMonths,
  isLeapYear,
  monthsToCampMinderAge,
  parseCalendarDay,
  todayCalendarDay,
  type CalendarDay,
} from './ageCalculator'
import { NO_BIRTHDATE } from './age'
import { isSummerCampSessionType } from './sessionTypePredicates'

export interface PersonWithAge {
  age?: number | undefined
  birthdate?: string | undefined
}

/** Today's month and day in `year` — Feb 29 becomes Feb 28 in a common year. */
function todayInYear(today: CalendarDay, year: number): CalendarDay {
  const day = today.month === 2 && today.day === 29 && !isLeapYear(year) ? 28 : today.day
  return { year, month: today.month, day }
}

/**
 * Get display age for a person based on viewing context
 *
 * @param person - Person record with optional age and birthdate
 * @param viewingYear - The year being viewed in the UI
 * @param sessionStart - `start_date` of the session the age is read at (see
 *   the module comment); used only for a prior year
 * @returns Age in CampMinder format (years.months), or null if unavailable
 */
export function getDisplayAge(
  person: PersonWithAge,
  viewingYear: number,
  sessionStart?: string | null
): number | null {
  const today = todayCalendarDay()
  const birth = parseCalendarDay(person.birthdate)

  if (birth) {
    const asOf =
      viewingYear >= today.year
        ? today
        : (parseCalendarDay(sessionStart) ?? todayInYear(today, viewingYear))
    const months = completedMonths(birth, asOf)
    // Measured before the birth: bad data, not an age (the server's `_age_at`).
    return months < 0 ? null : monthsToCampMinderAge(months)
  }

  // Approximate fallback: the snapshot, less the years since a prior year. PocketBase stores a missing number as 0, so 0 is
  // no age (the 0 of a camper with no birthdate), not a newborn.
  if (person.age) {
    const adjustedAge = person.age - Math.max(0, today.year - viewingYear)
    return Math.round(adjustedAge * 100) / 100
  }

  return null
}

/**
 * Hook-friendly alias of `getDisplayAge`.
 */
export function getDisplayAgeForYear(
  person: PersonWithAge,
  viewingYear: number,
  sessionStart?: string | null
): number | null {
  return getDisplayAge(person, viewingYear, sessionStart)
}

/**
 * The age a page shows, as a number; null only with no birthdate and no stored age. A birthdate after the day shown is
 * wrong, not missing, so it counts as 0 and still sets off the age warnings.
 */
export function shownAge(
  person: PersonWithAge,
  viewingYear: number,
  sessionStart?: string | null
): number | null {
  return (
    getDisplayAge(person, viewingYear, sessionStart) ??
    (parseCalendarDay(person.birthdate) ? 0 : null)
  )
}

/**
 * A camper's age as the page writes it, or "No birthdate" when CampMinder sent neither a birthdate nor an age.
 * Files leave that age blank instead: they write the number.
 *
 * @param format - How this page writes an age, its word included ("11.06 yrs", "Age 11.06")
 */
export function ageText(
  person: PersonWithAge,
  viewingYear: number,
  sessionStart: string | null | undefined,
  format: (age: number) => string
): string {
  const age = shownAge(person, viewingYear, sessionStart)
  return age === null ? NO_BIRTHDATE : format(age)
}

interface SessionStart {
  readonly start_date?: string | null | undefined
  readonly session_type?: string | null | undefined
}

/**
 * The earliest SUMMER-camp `start_date` among `sessions` (main, embedded, ag,
 * quest), compared by calendar day; with no dated summer session, the earliest
 * of any of them. For a surface with no single session in context (the camper
 * page for a past year): it reads the age where the board would, so a spring
 * family weekend or a teen program does not move it (owner decision on the
 * PR #2818 review). Missing sessions and blank dates are skipped.
 */
export function earliestSessionStart(
  sessions: ReadonlyArray<SessionStart | null | undefined>
): string | undefined {
  const dated = sessions.filter(
    (s): s is SessionStart & { start_date: string } =>
      !!s?.start_date && parseCalendarDay(s.start_date) !== null
  )
  const summer = dated.filter((s) => isSummerCampSessionType(s.session_type))
  let earliest: string | undefined
  let earliestKey = ''
  for (const { start_date: start } of summer.length > 0 ? summer : dated) {
    // A validated `YYYY-MM-DD` prefix sorts as a string.
    const key = start.trim().slice(0, 10)
    if (earliest === undefined || key < earliestKey) {
      earliest = start
      earliestKey = key
    }
  }
  return earliest
}
