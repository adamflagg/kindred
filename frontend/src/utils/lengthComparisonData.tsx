/**
 * Rows for the Overview's Length Enrollment Comparison (owner, 2026-12-22): each season's own
 * `by_session_length_by_session`, one row per length, with the sessions counted named under it.
 * Every session counts under its OWN length in its own season, so a session that changed length,
 * and last year's embedded sessions, are never counted under another session's length. A length
 * only one season ran has no gain or loss: the table says "no match" or "not run" there, and
 * `lengthTotalNotes` makes the total's change add up in Forecast's words (ForecastLengthTable).
 */
import type { ReactNode } from 'react'
import { andList } from './andList'
import { hasLength } from './sessionTypePredicates'
import { lengthPhrase } from './noProgramIn'
import { namedRow, seasonSessionNames } from './sessionName'
import { formatCount, formatSignedCount } from './numberFormat'
import { compareByDateCampThenQuest } from './sessionUtils'
import type { SessionDateLookup, SessionTypeLookup } from './sessionUtils'
import type { ComparisonMergedItem } from './comparisonUtils'
import type { SessionLengthBySessionBreakdown } from '../types/metrics'

export interface LengthPoint {
  name: string
  value: number
  /** The sessions counted, in date order: "Session 2 · Session 3". */
  sessions: string
  [key: string]: unknown
}

function lengthPoints(
  allRows: readonly SessionLengthBySessionBreakdown[] | undefined,
  dateLookup: SessionDateLookup,
  typeLookup: SessionTypeLookup,
  year: number
): LengthPoint[] {
  // A length counts camp sessions only (owner's rule, #3663): a quest or a teen program can change length from one
  // season to the next. The session's own type decides, never its name; a session with no type is left out.
  const rows = (allRows ?? []).flatMap((row) => {
    const sessions = row.sessions.filter((s) => hasLength(s.session_type))
    return sessions.length
      ? [{ ...row, sessions, total: sessions.reduce((n, s) => n + s.count, 0) }]
      : []
  })
  // As the session charts name them: two that would print the same use the next longer name
  const every = rows.flatMap((r) => r.sessions)
  const names = seasonSessionNames(every.map(namedRow), 'short', year)
  const named = new Map(every.map((s, i) => [s.session_name, names[i]]))
  return rows.map((row) => ({
    name: row.length_category,
    value: row.total,
    sessions: [...row.sessions]
      .sort((a, b) =>
        compareByDateCampThenQuest(a.session_name, b.session_name, dateLookup, typeLookup)
      )
      .map((s) => named.get(s.session_name))
      .join(' · '),
  }))
}

export function buildLengthComparisonData(
  current: readonly SessionLengthBySessionBreakdown[] | undefined,
  prior: readonly SessionLengthBySessionBreakdown[] | undefined,
  dateLookup: SessionDateLookup,
  typeLookup: SessionTypeLookup,
  seasons: { year: number; priorYear: number }
): { primaryData: LengthPoint[]; compareData: LengthPoint[] } {
  return {
    primaryData: lengthPoints(current, dateLookup, typeLookup, seasons.year),
    compareData: lengthPoints(prior, dateLookup, typeLookup, seasons.priorYear),
  }
}

/** "2.5 weeks" to "2.5 weeks'", "1 week" to "1 week's". */
const possessive = (words: string) => (words.endsWith('s') ? `${words}'` : `${words}'s`)

/** "less 1 week's 40 with no match": what last year ran at a length whose every session of this year it cancelled. */
export const lessNoMatch = ([length, n]: readonly [string, number]): string =>
  `less ${possessive(lengthPhrase(length))} ${formatCount(n)} with no match`

/** A figure's sign as Forecast writes it: "−10", "+24", "0". */
const signed = (n: number) => formatSignedCount(n)

/**
 * How the lengths make their change: "−10, +24 and −73, plus 2.5 weeks' 58 with no match, make −1". `changes` are the
 * lengths both seasons ran; a length only one of them ran is a gain or a loss, by its filter name. `unmatched` are the
 * ones this year runs too, but only in sessions last year cancelled.
 */
export function lengthSum({
  changes,
  gains,
  losses,
  unmatched = [],
  year,
  total,
}: {
  changes: readonly number[]
  gains: ReadonlyArray<readonly [string, number]>
  losses: ReadonlyArray<readonly [string, number]>
  unmatched?: ReadonlyArray<readonly [string, number]>
  year: number
  total: number
}): string {
  const parts = [
    andList(changes.map(signed)),
    ...gains.map(
      ([length, n]) => `plus ${possessive(lengthPhrase(length))} ${formatCount(n)} with no match`
    ),
    ...losses.map(
      ([length, n]) =>
        `less ${possessive(lengthPhrase(length))} ${formatCount(n)} that ${String(year)} doesn't run`
    ),
    ...unmatched.map(lessNoMatch),
  ].filter(Boolean)
  return `${parts.join(', ')}, make ${signed(total)}`
}

/** The same line where last year cancelled all this year offers: "nothing to compare, less 3 weeks' 40 with no match". */
export const nothingButLosses = (losses: ReadonlyArray<readonly [string, number]>): string =>
  ['nothing to compare', ...losses.map(lessNoMatch)].join(', ')

/**
 * What a by-length total counts, when that is not the campers Total Enrolled counts: a camper in two sessions is in each,
 * under the table and on the length bar alike (owner, 2026-12-23). One entry per season shown; null when they all agree.
 */
export function camperSessionsLine(
  seasons: ReadonlyArray<{ places: number; campers: number }>
): string | null {
  if (seasons.every((s) => s.places === s.campers)) return null
  const higher = seasons.every((s) => s.places > s.campers)
  return `Counts camper-sessions: a camper in two sessions counts in each, so the totals ${higher ? 'run higher than' : 'differ from'} Total Enrolled (${andList(seasons.map((s) => formatCount(s.campers)))}).`
}

export interface LengthNote {
  key: string
  text: ReactNode
}

/**
 * The muted lines under the total row. None when every length matched and the figures agree with the page.
 * - a length with no match: the change made of the matched rows, plus the gains, less the losses;
 * - a season whose camper-sessions are not the campers Total Enrolled counts (a camper in two sessions);
 * - last year's column when the session table's differs (it counts each camper once on a split or merge row).
 */
export function lengthTotalNotes({
  merged,
  label,
  year,
  priorYear,
  campers,
  sessionTableCompare,
}: {
  merged: readonly ComparisonMergedItem[]
  label: string
  year: number
  priorYear: number
  /** What Total Enrolled counts each season: campers, each once. Left out where it counts programs the table does not. */
  campers?: { primary?: number | null | undefined; compare?: number | null | undefined }
  /** The compare column of the session table, summed. */
  sessionTableCompare?: number | undefined
}): LengthNote[] {
  const notes: LengthNote[] = []
  const gains = merged.filter((r) => r.compareValue === 0 && r.primaryValue > 0)
  const losses = merged.filter((r) => r.primaryValue === 0 && r.compareValue > 0)
  if (gains.length || losses.length) {
    const matched = merged.filter((r) => !gains.includes(r) && !losses.includes(r))
    const total =
      merged.reduce((n, r) => n + r.primaryValue, 0) -
      merged.reduce((n, r) => n + r.compareValue, 0)
    const sum = lengthSum({
      changes: matched.map((r) => r.change),
      gains: gains.map((r) => [r.name, r.primaryValue]),
      losses: losses.map((r) => [r.name, r.compareValue]),
      year,
      total,
    })
    notes.push({
      key: 'sum',
      text: (
        <>
          <span className="text-foreground font-medium">{label}</span>: {sum}.
        </>
      ),
    })
  }
  const sum = (pick: (r: ComparisonMergedItem) => number) => merged.reduce((n, r) => n + pick(r), 0)
  if (campers?.primary != null && campers.compare != null) {
    const text = camperSessionsLine([
      { places: sum((r) => r.primaryValue), campers: campers.primary },
      { places: sum((r) => r.compareValue), campers: campers.compare },
    ])
    if (text) notes.push({ key: 'campers', text })
  }
  const prior = sum((r) => r.compareValue)
  if (sessionTableCompare != null && sessionTableCompare !== prior) {
    notes.push({
      key: 'session-table',
      text: `${String(priorYear)}: the Session Enrollment Comparison above adds up to ${formatCount(sessionTableCompare)}, as it counts a camper once on a row a split or a merge links.`,
    })
  }
  return notes
}
