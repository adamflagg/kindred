/**
 * Rows for the Overview's Length Enrollment Comparison (owner, 2026-12-22): each season's own
 * `by_session_length_by_session`, one row per length, with the sessions counted named under it.
 * Every session counts under its OWN length in its own season, so a session that changed length,
 * and last year's embedded sessions, are never counted under another session's length. A length
 * only one season ran has no gain or loss: the table says "no match" or "not run" there, and
 * `lengthTotalNotes` makes the total's change add up in Forecast's words (ForecastLengthTable).
 */
import type { ReactNode } from 'react'
import { sessionName } from './sessionName'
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
  rows: readonly SessionLengthBySessionBreakdown[] | undefined,
  dateLookup: SessionDateLookup,
  typeLookup: SessionTypeLookup
): LengthPoint[] {
  // As the session charts name them: two sessions the short form gives one name (the parts of a split)
  // keep their full names, so each can be told apart.
  const every = (rows ?? []).flatMap((r) => r.sessions)
  const short = (name: string) => sessionName(name, undefined, 'chart')
  const clashing = new Set(
    every
      .map((s) => s.session_name)
      .filter((n, i, all) => all.findIndex((m) => short(m) === short(n)) !== i)
      .map(short)
  )
  const named = (name: string) => (clashing.has(short(name)) ? name : short(name))
  return (rows ?? []).map((row) => ({
    name: row.length_category,
    value: row.total,
    sessions: [...row.sessions]
      .sort((a, b) =>
        compareByDateCampThenQuest(a.session_name, b.session_name, dateLookup, typeLookup)
      )
      .map((s) => named(s.session_name))
      .join(' · '),
  }))
}

export function buildLengthComparisonData(
  current: readonly SessionLengthBySessionBreakdown[] | undefined,
  prior: readonly SessionLengthBySessionBreakdown[] | undefined,
  dateLookup: SessionDateLookup,
  typeLookup: SessionTypeLookup
): { primaryData: LengthPoint[]; compareData: LengthPoint[] } {
  return {
    primaryData: lengthPoints(current, dateLookup, typeLookup),
    compareData: lengthPoints(prior, dateLookup, typeLookup),
  }
}

/** A length in words, as Forecast says it: "2.5 weeks", "1 week". */
export function lengthWords(category: string): string {
  const m = /^(\d+(?:\.\d+)?)-week(\+?)$/.exec(category)
  if (!m) return category
  const n = m[1] ?? ''
  if (m[2]) return `${n}+ weeks`
  return n === '1' ? '1 week' : `${n} weeks`
}

/** "2.5 weeks" to "2.5 weeks'", "1 week" to "1 week's". */
const possessive = (words: string) => (words.endsWith('s') ? `${words}'` : `${words}'s`)

/** A figure's sign as Forecast writes it: "−10", "+24", "0". */
const signed = (n: number) => formatSignedCount(n)

function listed(items: readonly string[]): string {
  return items.length > 1
    ? `${items.slice(0, -1).join(', ')} and ${items.at(-1) ?? ''}`
    : items.join('')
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
  /** What Total Enrolled counts each season: campers, each once. */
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
    const parts = [
      listed(matched.map((r) => signed(r.change))),
      ...gains.map(
        (r) =>
          `plus ${possessive(lengthWords(r.name))} ${formatCount(r.primaryValue)} with no match`
      ),
      ...losses.map(
        (r) =>
          `less ${possessive(lengthWords(r.name))} ${formatCount(r.compareValue)} that ${String(year)} doesn't run`
      ),
    ].filter(Boolean)
    notes.push({
      key: 'sum',
      text: (
        <>
          <span className="text-foreground font-medium">{label}</span>: {parts.join(', ')}, make{' '}
          {signed(total)}.
        </>
      ),
    })
  }
  const sum = (pick: (r: ComparisonMergedItem) => number) => merged.reduce((n, r) => n + pick(r), 0)
  const perSeason = [
    { season: year, places: sum((r) => r.primaryValue), people: campers?.primary },
    { season: priorYear, places: sum((r) => r.compareValue), people: campers?.compare },
  ]
  for (const { season, places, people } of perSeason) {
    if (people != null && people !== places) {
      notes.push({
        key: `campers-${String(season)}`,
        text: `${String(season)}: ${formatCount(places)} camper-sessions, not the ${formatCount(people)} campers Total Enrolled counts. Total Enrolled counts each camper once; here a camper in two sessions counts in each.`,
      })
    }
  }
  const prior = sum((r) => r.compareValue)
  if (sessionTableCompare != null && sessionTableCompare !== prior) {
    notes.push({
      key: 'session-table',
      text: `${String(priorYear)}: the Session Enrollment Comparison above adds up to ${formatCount(sessionTableCompare)}, not ${formatCount(prior)}. It counts each camper once on a row a split or a merge links.`,
    })
  }
  return notes
}
