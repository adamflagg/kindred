/**
 * The Velocity pace card's model (#3207 PR 12, DELTA-PACE; owner rulings #92–#102, decision 19).
 *
 * Every number comes from the By Session table's own reads: "now" is a session's own count, and
 * "last" is its prior summary found by `sessionPriorOf`, read at the same registration day while the
 * viewed season is live and at the final once it is over (#98, the server's `prior_basis`). Embedded sessions
 * of last year that ran inside a session are already in its "last" (owner, 2026-12-22; this replaced ruling #97's
 * switch), and the card names them. With a session length picked there is one row, the length's total.
 */
import type { PriorYearSessionSummary, VelocityCurve } from '../../types/velocity'
import type { AddedInRow } from '../metrics/AddedInLine'
import type { NamedCount } from '../metrics/namedCount'
import { addedInRows, lengthRowName } from './addedIn'
import { countOf, priorSessionCount, sessionPriorOf } from './velocityCompare'
import type { VelocityCount } from './velocityCompare'

/** Decision 19 / ruling #93: a session within this many campers of last year reads "level" and draws no bar. */
export const PACE_LEVEL_CAMPERS = 2

/** The bar scale's floor, so a one-camper swing in a quiet season never fills a bar. */
export const PACE_MIN_SCALE = 5

export type PaceBasis = 'same_point' | 'final'

export interface PaceRow {
  cmId: number
  name: string
  now: number
  prior: number
  change: number
  level: boolean
  embedded: boolean
  /** Last year's embedded sessions are in this row's prior figure (`PaceModel.addedIn` names them). */
  addedIn: boolean
}

export interface PaceModel {
  /** The comparable sessions, most behind first (#101). */
  rows: PaceRow[]
  counts: { behind: number; level: number; ahead: number; new: number }
  /** The largest change on the card, at least PACE_MIN_SCALE: half the bar track. */
  scale: number
  /** Last year's sessions this year does not offer (#96): outside the counts and the scale. */
  notOffered: NamedCount[]
  /** The sessions with others added in, in the By Session table's order. */
  addedIn: AddedInRow[]
  /** Set with a session length picked: the prior year's sessions its one row counts. */
  length: { duration: string; sessions: NamedCount[] } | null
}

interface PaceInput {
  /** The By Session table's rows, in its order (the tie-break). */
  sessions: readonly VelocityCurve[]
  priorSessionMap: ReadonlyMap<number, PriorYearSessionSummary>
  /** The comparison year's session summaries. */
  summaries: readonly PriorYearSessionSummary[]
  basis: PaceBasis
  /** The count the page is on. */
  count: VelocityCount
  /** Current embedded session ids: own rows always (#97), marked "embedded". */
  embeddedIds: ReadonlySet<number>
}

export function buildPaceModel({
  sessions,
  priorSessionMap,
  summaries,
  basis,
  count,
  embeddedIds,
}: PaceInput): PaceModel {
  const rows: PaceRow[] = []
  const addedIn = addedInRows(sessions, priorSessionMap, count, basis)
  const claimed = new Set<PriorYearSessionSummary>()
  let fresh = 0
  for (const session of sessions) {
    const summary = sessionPriorOf(session, priorSessionMap)
    if (!summary) {
      fresh += 1
      continue
    }
    claimed.add(summary)
    const prior = priorSessionCount(summary, count, basis)
    if (prior == null || session.session_cm_id == null) continue
    const latest = session.weekly.at(-1)
    const now = latest ? countOf(latest, count) : 0
    rows.push({
      cmId: session.session_cm_id,
      name: session.session_name ?? `Session ${String(session.session_cm_id)}`,
      now,
      prior,
      change: 0,
      level: false,
      embedded: embeddedIds.has(session.session_cm_id),
      addedIn: addedIn.some((entry) => entry.cmId === session.session_cm_id),
    })
  }

  const notOffered: NamedCount[] = []
  for (const summary of summaries) {
    if (claimed.has(summary)) continue
    // Matched to a session this year that has no row yet (no applications): offered, so never "not offered".
    if (summary.current_session_cm_id != null) continue
    const prior = priorSessionCount(summary, count, basis)
    if (prior == null) continue
    notOffered.push({
      name: summary.session_name ?? `Session ${String(summary.session_cm_id)}`,
      prior,
    })
  }
  return finish(rows, fresh, { notOffered, addedIn, length: null })
}

/** With a session length picked: the length's total beside last year's, the figures the cards show. */
export function buildLengthPace({
  duration,
  now,
  prior,
  sessions,
}: {
  duration: string
  now: number
  prior: number
  sessions: NamedCount[]
}): PaceModel {
  const row: PaceRow = {
    cmId: 0,
    name: lengthRowName(duration),
    now,
    prior,
    change: 0,
    level: false,
    embedded: false,
    addedIn: false,
  }
  return finish([row], 0, { notOffered: [], addedIn: [], length: { duration, sessions } })
}

function finish(
  rows: PaceRow[],
  fresh: number,
  rest: Pick<PaceModel, 'notOffered' | 'addedIn' | 'length'>
): PaceModel {
  const counts = { behind: 0, level: 0, ahead: 0, new: fresh }
  for (const row of rows) {
    row.change = row.now - row.prior
    row.level = Math.abs(row.change) <= PACE_LEVEL_CAMPERS
    if (row.level) counts.level += 1
    else if (row.change < 0) counts.behind += 1
    else counts.ahead += 1
  }
  const scale = Math.max(PACE_MIN_SCALE, ...rows.map((row) => Math.abs(row.change)))
  // Array.prototype.sort is stable: equal changes keep the table's order.
  rows.sort((a, b) => a.change - b.change)
  return { rows, counts, scale, ...rest }
}

/** Two columns (#101): the ranked list cut in half, not behind-left / ahead-right. */
export function paceColumns<T>(rows: readonly T[]): [T[], T[]] {
  const half = Math.ceil(rows.length / 2)
  return [rows.slice(0, half), rows.slice(half)]
}
