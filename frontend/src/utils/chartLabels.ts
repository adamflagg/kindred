/**
 * Shorter axis labels for the Retention charts (P-20, epic #3207).
 *
 * The owner chose option B, "Shorter names", on the P-20 mock (2026-10-15): the
 * charts keep their angled, 80px-capped axis, and the text gets shorter instead.
 * Only the AXIS text changes. The tooltip, the drill-down filter and its title,
 * and the places above or below the overall rate all keep the full name.
 *
 * Sessions use `sessionName(..., 'short')`, and the `tiny` form where that would
 * clip (OD-51 = A, owner 2026-12-08). Schools and synagogues use the fixed rules
 * below, which are the ones the approved mock states on its page.
 */

import type { RetentionRateBarItem } from '../types/metrics'
import { sessionName } from './sessionName'

/**
 * How many characters of axis label fit before the angled axis cuts it off.
 *
 * The axis (`VerticalXAxis`, rotated; `AXIS_LABEL_MAX_PX`) caps a label at 80px of 12px text and ends
 * a longer one with an ellipsis. The chart hands us no measured width, and a
 * canvas measure would depend on the web font having loaded when the labels are
 * first built, so this is a character budget. Measured in the app's own font
 * (DM Sans, 12px): "Session 2a" 58px, "AG 2 (7-8)" 55px, a 13-character
 * program name 81px, a 20-character quest name 116px. Text runs about 5.7 to 6.4px a character, so 12
 * characters is the longest label that fits 80px in ordinary names; that
 * 13-character name is the first to clip. Names built of wide capitals can still
 * clip inside the budget, and a few narrow names over it would have fit.
 */
export const AXIS_LABEL_CHAR_BUDGET = 12

/**
 * A session of `year`: its axis names, shortest first (`namesApart` climbs them): the `tiny` form when the `short` one would clip
 * and `tiny` is a real shortening ("Taste 2"), then `short`, then the full name. A name `tiny` does not shorten (an
 * unmapped quest reads whole), or shortens to a bare number that would sit beside "Session 5", starts at `short`.
 */
export const sessionAxisNames =
  (year: number) =>
  ({ name, sessionType = '' }: SessionBar): string[] => {
    const short = sessionName(name, sessionType, 'short', year)
    const tiny = sessionName(name, sessionType, 'tiny', year)
    const useTiny =
      short.length > AXIS_LABEL_CHAR_BUDGET && tiny.length < short.length && !/^\d+$/.test(tiny)
    return [...(useTiny ? [tiny] : []), short, name]
  }

type SessionBar = Pick<RetentionRateBarItem, 'name' | 'sessionType'>

/**
 * A school's chart name: drop a trailing " School" (also one just before an
 * "of ..." qualifier), write Community as "Comm.", Preparatory as "Prep" and
 * International as "Intl.", then drop a trailing "of ..." qualifier.
 */
export function schoolChartName(name: string): string {
  const short = name
    .replace(/\s+School(?=\s+of\b|$)/, '')
    .replace(/\bCommunity\b/, 'Comm.')
    .replace(/\bPreparatory\b/, 'Prep')
    .replace(/\bInternational\b/, 'Intl.')
    .replace(/\s+of\s+.*$/, '')
  return keepIfEmpty(name, short)
}

/**
 * A synagogue's chart name: drop a leading Congregation, Temple or Kehillat,
 * then drop a trailing "of ..." qualifier. A name that would read only "Israel"
 * stays whole: alone, the word names the country (owner, 2026-12-28).
 */
export function synagogueChartName(name: string): string {
  const short = name.replace(/^(Congregation|Temple|Kehillat)\s+/i, '').replace(/\s+of\s+.*$/, '')
  return /^israel$/i.test(short.trim()) ? name : keepIfEmpty(name, short)
}

/** A shortening that leaves nothing, or only a bare "of ..." qualifier, keeps the full name. */
function keepIfEmpty(name: string, short: string): string {
  const s = short.trim()
  return s === '' || /^of\b/i.test(s) ? name : s
}

/** A school's axis names, shortest first. */
export const schoolAxisNames = ({ name }: Pick<RetentionRateBarItem, 'name'>): string[] => [
  schoolChartName(name),
  name,
]

/** A synagogue's axis names, shortest first. */
export const synagogueAxisNames = ({ name }: Pick<RetentionRateBarItem, 'name'>): string[] => [
  synagogueChartName(name),
  name,
]
