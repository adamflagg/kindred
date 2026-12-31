/**
 * What a prior year's figure on Velocity and Trends > Cancellations is made of (owner, 2026-12-22). A session compares
 * with its match plus the embedded sessions that ran inside it and that nothing this year continues, as Today counts
 * it; the server adds them up (`parts`). A session length compares as one total, whatever sessions it is made of.
 */
import { lengthsInWords } from '../../utils/noProgramIn'
import type { OneOrMore, PickedSessions } from '../../utils/analyticsPick'
import type { ApiTodayPriorPart } from '../../types/api-types'
import type { PriorYearSessionSummary, VelocityCurve } from '../../types/velocity'
import { detailSessionName } from '../../utils/sessionName'
import { priorSessionCount, sessionPriorOf } from './velocityCompare'
import type { VelocityCount } from './velocityCompare'
import { velocitySessionName } from './velocitySessionName'
import type { AddedInRow } from '../metrics/AddedInLine'
import type { NamedCount } from '../metrics/namedCount'

export type PriorAt = 'same_point' | 'final'

/** A figure's breakdown for `FoldedFigure`, which names its parts; null when the match alone makes it, so it reads as plain text. */
export function breakdownOf(
  summary: PriorYearSessionSummary | undefined,
  count: VelocityCount,
  at: PriorAt
): ApiTodayPriorPart[] | null {
  const parts = (summary?.parts ?? [])
    .map((part) => ({
      name: part.name,
      prior: priorSessionCount(part, count, at) ?? 0,
      folded: part.folded,
    }))
    // The match stays at 0; an added session, or the campers taken off as in more than one, does not
    .filter((part, i) => i === 0 || part.prior !== 0)
  return parts.some((part) => part.folded) ? parts : null
}

type NamedRow = Pick<VelocityCurve, 'session_cm_id' | 'session_name' | 'year'>

/**
 * The table's rows, and each picked session with nobody in it yet: it has no row of its own, but last year's figures for
 * it are on the page.
 */
export function rowsAndPicked(
  rows: readonly NamedRow[],
  picked: PickedSessions | null | undefined,
  sessions: ReadonlyArray<{ cm_id: number; name: string }>,
  priorSessionMap: ReadonlyMap<number, PriorYearSessionSummary>,
  year: number
): readonly NamedRow[] {
  if (picked == null) return rows
  const ids = [picked].flat()
  const rowless = sessions.filter(
    (s) =>
      priorSessionMap.has(s.cm_id) &&
      (rows.length === 0 || ids.includes(s.cm_id)) &&
      !rows.some((row) => row.session_cm_id === s.cm_id)
  )
  return [...rows, ...rowless.map((s) => ({ session_cm_id: s.cm_id, session_name: s.name, year }))]
}

/** The sessions with others added in, in the table's order. */
export function addedInRows(
  sessions: readonly NamedRow[],
  priorSessionMap: ReadonlyMap<number, PriorYearSessionSummary>,
  count: VelocityCount,
  at: PriorAt
): AddedInRow[] {
  return sessions.flatMap((session) => {
    const summary = sessionPriorOf(session, priorSessionMap)
    const added = (summary?.parts ?? []).filter((p) => p.folded)
    if (!summary || added.length === 0 || session.session_cm_id == null) return []
    return [
      {
        cmId: session.session_cm_id,
        name: velocitySessionName(session),
        added: added.map((p) => ({
          name: detailSessionName(p.name, summary.year),
          prior: priorSessionCount(p, count, at) ?? 0,
        })),
      },
    ]
  })
}

const byName = new Intl.Collator('en', { numeric: true })

/** With a length picked: the prior year's sessions of that length, each with its own figure. */
export function sessionsOfLength(
  summaries: readonly PriorYearSessionSummary[],
  count: VelocityCount,
  at: PriorAt
): NamedCount[] {
  return summaries
    .map((s) => ({
      name: velocitySessionName(s),
      prior: priorSessionCount(s, count, at) ?? 0,
    }))
    .sort((a, b) => byName.compare(a.name, b.name))
}

/** The one row a length compares on: this year's total beside the prior year's, by the cards' own figures. */
export function lengthRowName(duration: OneOrMore<string>): string {
  return `All ${lengthsInWords(duration)} sessions`
}
