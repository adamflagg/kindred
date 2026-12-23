/**
 * The words for a season that ran no program of a picked session length, one place so every page and Today agree.
 * A length counts camp sessions only (a teen program changes length from one season to the next), so where only a
 * teen program of that length ran, the line says it was camp sessions that did not run, and the page points to Teens.
 */

/** "4-week+" as "4+ weeks", "2.5-week" as "2.5 weeks", "1-week" as "1 week". A label it does not know stays as it is. */
export function lengthPhrase(duration: string): string {
  const m = /^(\d+(?:\.\d+)?)-week(\+?)$/.exec(duration)
  if (!m) return duration
  const [, n, plus] = m
  return `${String(n)}${String(plus)} ${n === '1' && !plus ? 'week' : 'weeks'}`
}

/** "No 2.5-week program in 2026", or "No camp session of 4+ weeks in 2027" when only a teen program ran that length. */
export function noProgramIn(duration: string, year: number, teensOnly = false): string {
  return teensOnly
    ? `No camp session of ${lengthPhrase(duration)} in ${String(year)}`
    : `No ${duration} program in ${String(year)}`
}
