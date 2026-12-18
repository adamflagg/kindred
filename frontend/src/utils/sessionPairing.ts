import type { SessionBreakdown } from '../types/metrics'
import { sameSessionIn, type SessionLineageMap } from './sessionLineage'
import { TEEN_PROGRAM_TYPES } from './sessionTypePredicates'

/**
 * A by-session row that can be paired. Breakdowns with no session type (Cancellations, Waitlist)
 * pair through the lineage only; the teen-by-type step needs `session_type`.
 */
export interface PairableSession {
  session_cm_id: number
  session_type?: string | null
}

/** The result of pairing a year's sessions with another year's. */
export interface SessionPairing<T extends PairableSession = SessionBreakdown> {
  /** For each current row (same order), the prior rows it pairs with: none, one, or every prior teen row of its type. */
  pairs: T[][]
  /** Prior rows no current row took: sessions not offered this year. */
  retired: T[]
}

function teenType(session: PairableSession): string | null {
  const type = session.session_type ?? null
  return type != null && (TEEN_PROGRAM_TYPES as readonly string[]).includes(type) ? type : null
}

/** Which seasons are paired, and the lineage map that says which sessions are the same. */
export interface PairingSeasons {
  lineages: SessionLineageMap
  /** The season the current rows are filed under. */
  year: number
  /** The season the prior rows are filed under. */
  priorYear: number
}

/**
 * Pair each current-year session with the prior year's through the session lineage map
 * (`sameSessionIn`; `docs/reference/session-lineages.md`): a kept id, or a lineage row linking a
 * rename. A prior row is used once; a current session takes every prior part of its lineage (a
 * program run in parts is one program). There is no name matching: a new id with no lineage row is
 * a new session, whatever it is called. This is epic #3207's D-SESSION-MATCH: Overview's Session
 * Details and Session Enrollment Comparison tables share it.
 *
 * Teen programs (SCIT, TLI) then match by program type (ruling 12, 2026-10-14): a prior teen row
 * nothing else paired goes to the first current row of its type that nothing paired, or to the
 * type's only current row, so one current row can take several prior routes. Prior teen rows of
 * a type the current year does not run stay in `retired`.
 *
 * Callers roll TLI rows up first (`rollUpTliSessions`) when comparing. A CampMinder id of 0 means
 * "no id" and never pairs.
 */
export function pairSessions<T extends PairableSession>(
  current: readonly T[],
  prior: readonly T[],
  seasons: PairingSeasons
): SessionPairing<T> {
  return pairRows(current, prior, seasons, false)
}

/** Each current row's one prior row (or none), and the prior rows no current row took. */
export interface OneToOnePairing<T extends PairableSession> {
  matches: Array<T | undefined>
  retired: T[]
}

/**
 * `pairSessions` for breakdowns whose rows count people (Cancellations, Waitlist): a current row
 * takes at most ONE prior row, and rows are never added together. Two rows can hold the same
 * person, so a sum would count them twice; the server already returns one row per program per
 * season with each person once. A second prior row of the same lineage or teen type stays its own
 * row (GONE). Order of preference: the lineage match, then the teen program type.
 */
export function pairSessionsOneToOne<T extends PairableSession>(
  current: readonly T[],
  prior: readonly T[],
  seasons: PairingSeasons
): OneToOnePairing<T> {
  const { pairs, retired } = pairRows(current, prior, seasons, true)
  return { matches: pairs.map((m) => m[0]), retired }
}

function pairRows<T extends PairableSession>(
  current: readonly T[],
  prior: readonly T[],
  seasons: PairingSeasons,
  oneEach: boolean
): SessionPairing<T> {
  const used = new Set<T>()
  const pairs: T[][] = current.map(() => [])

  // 1. The session lineage.
  current.forEach((c, i) => {
    if (!c.session_cm_id) return
    const same = sameSessionIn(seasons.lineages, seasons.year, c.session_cm_id, seasons.priorYear)
    for (const p of prior) {
      if (used.has(p) || !same.includes(p.session_cm_id)) continue
      pairs[i]?.push(p)
      used.add(p)
      if (oneEach) break
    }
  })

  // 2. Teen leftovers by program type.
  const paired = pairs.map((m) => m.length > 0)
  for (const p of prior) {
    const type = teenType(p)
    if (type == null || used.has(p)) continue
    const ofType = current.flatMap((c, i) => (teenType(c) === type ? [i] : []))
    const target =
      ofType.find((i) => !paired[i]) ?? (!oneEach && ofType.length === 1 ? ofType[0] : undefined)
    if (target === undefined) continue
    pairs[target]?.push(p)
    used.add(p)
    if (oneEach) paired[target] = true
  }

  return { pairs, retired: prior.filter((p) => !used.has(p)) }
}

/** One side of a `ComparisonSummaryTable` row; the table pairs rows by `pairKey`. */
export interface PairedSummaryItem {
  name: string
  value: number
  pairKey: string
  [key: string]: unknown
}

/**
 * Items for a `ComparisonSummaryTable` of a by-session breakdown, paired one-to-one by
 * `pairSessionsOneToOne`: render with `matchKey="pairKey"`. A current row and its one prior row
 * share a pairKey; values are never added together. A row nothing paired keeps a key of its own and
 * shows as NEW or GONE. Each side keeps its own order.
 */
export function pairedSummaryItems<T extends PairableSession & { session_name: string }>(
  current: readonly T[],
  prior: readonly T[],
  seasons: PairingSeasons,
  value: (row: T) => number
): { primaryData: PairedSummaryItem[]; compareData: PairedSummaryItem[] } {
  const { matches } = pairSessionsOneToOne(current, prior, seasons)
  const pairOfPrior = new Map<T, number>()
  matches.forEach((p, i) => {
    if (p) pairOfPrior.set(p, i)
  })

  const primaryData = current.map((c, i) => ({
    name: c.session_name,
    value: value(c),
    pairKey: `pair-${i}`,
  }))
  const compareData = prior.map((p, j) => {
    const i = pairOfPrior.get(p)
    return {
      name: p.session_name,
      value: value(p),
      pairKey: i === undefined ? `retired-${j}` : `pair-${i}`,
    }
  })
  return { primaryData, compareData }
}
