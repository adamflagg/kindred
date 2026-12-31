/**
 * The words for a season that ran no program of a picked session length, one place so every page and Today agree.
 * A length counts camp sessions only (a teen program changes length from one season to the next), so where only a
 * teen program of that length ran, the line says it was camp sessions that did not run, and the page points to Teens.
 */

import type { OneOrMore } from './analyticsPick'
import { andList } from './andList'

/** "4-week+" as "4+ weeks", "2.5-week" as "2.5 weeks", "1-week" as "1 week". A label it does not know stays as it is. */
export function lengthPhrase(duration: string): string {
  const m = /^(\d+(?:\.\d+)?)-week(\+?)$/.exec(duration)
  if (!m) return duration
  const [, n, plus] = m
  return `${String(n)}${String(plus)} ${n === '1' && !plus ? 'week' : 'weeks'}`
}

/** The lengths picked before the word "sessions": "2-week", or "2-week and 3-week". */
export function lengthsInWords(durations: OneOrMore<string>): string {
  return andList([durations].flat())
}

/**
 * "No 2.5-week program in 2026", or "No camp session of 4+ weeks in 2027" when only a teen program ran that length. With
 * several lengths picked it is said of a season that ran none of them: "No 2-week or 2.5-week program in 2026".
 */
export function noProgramIn(
  durations: OneOrMore<string>,
  /** One season, or several already in words ("2024 or 2025"). */
  year: number | string,
  teensOnly = false
): string {
  const lengths = [durations].flat()
  return teensOnly
    ? `No camp session of ${andList(lengths.map(lengthPhrase), 'or')} in ${String(year)}`
    : `No ${andList(lengths, 'or')} program in ${String(year)}`
}
