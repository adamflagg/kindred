import type { SessionBreakdown } from '../types/metrics'
import { sameSessionIn, type SessionLineageMap } from './sessionLineage'
import { detailSessionName } from './sessionName'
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

/**
 * Which of a program's parts (`ids`, by CampMinder id) a session of the other season belongs to, as an index: the part
 * that kept its id, else the one with the lowest id. Today's and Forecast's rule (`match_prior_sessions`).
 */
export function partThatTakes(ids: readonly number[], priorId: number): number {
  const kept = ids.indexOf(priorId)
  return kept === -1 ? ids.indexOf(Math.min(...ids)) : kept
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
 * program run in parts is one program). When this year has several parts too, a prior part goes to the one that kept
 * its id, else to the lowest id (`partThatTakes`). There is no name matching: a new id with no lineage row is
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

  // 1. The session lineage: every row's own id first, so no other row takes it, then the rest.
  const same = current.map((c) =>
    c.session_cm_id
      ? sameSessionIn(seasons.lineages, seasons.year, c.session_cm_id, seasons.priorYear)
      : []
  )
  for (const ownId of [true, false]) {
    for (const p of prior) {
      if (used.has(p)) continue
      const parts = current.flatMap((c, i) =>
        same[i]?.includes(p.session_cm_id) &&
        (!ownId || c.session_cm_id === p.session_cm_id) &&
        !(oneEach && pairs[i]?.length)
          ? [{ id: c.session_cm_id, i }]
          : []
      )
      if (parts.length === 0) continue
      const taker =
        parts[
          partThatTakes(
            parts.map((part) => part.id),
            p.session_cm_id
          )
        ]
      if (!taker) continue
      pairs[taker.i]?.push(p)
      used.add(p)
    }
  }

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

/** A session on a season's own list, whether or not anybody is in it. */
export interface RunSession {
  cm_id: number
  name: string
  session_type: string
}

/** The sessions each season ran in the scope a page shows (`MetricsSessionContext`'s `sessionsRun`). */
export interface SessionsRun {
  current: readonly RunSession[]
  prior: readonly RunSession[]
  /** Both lists are cut to one picked length: only then can a session be missing for its length. */
  byLength?: boolean
}

/** One set of by-session rows per season. */
export interface BothSeasons<T> {
  current: readonly T[]
  prior: readonly T[]
}

/**
 * The sessions to add at 0. A breakdown has a row only for a session somebody is in, so a session both seasons ran
 * can have a row in one of them alone, and would read NEW, GONE or "not offered". For each row left `unpaired`,
 * this finds a session the other season ran that matches it and has no row there: by lineage first, then by teen
 * program type, as `pairSessions` matches. A row's own id comes first; else one session answers for every part of a
 * program. Add them after the
 * season's own rows, so the pairs those rows already have stay as they are.
 */
export function sessionsWithNobody(
  rows: BothSeasons<PairableSession>,
  unpaired: BothSeasons<PairableSession>,
  { lineages, year, priorYear }: PairingSeasons,
  run: SessionsRun
): { current: RunSession[]; prior: RunSession[] } {
  const same = (currentId: number, priorId: number) =>
    sameSessionIn(lineages, year, currentId, priorYear).includes(priorId)
  const find = (
    left: readonly PairableSession[],
    own: readonly PairableSession[],
    sessions: readonly RunSession[],
    linked: (row: PairableSession, session: RunSession) => boolean
  ): RunSession[] => {
    const held = new Set(own.map((r) => r.session_cm_id))
    const empty = sessions.filter((s) => !held.has(s.cm_id))
    const found: RunSession[] = []
    const answer = (matches: (s: RunSession) => boolean): boolean => {
      if (found.some(matches)) return true
      const session = empty.find(matches)
      if (session) found.push(session)
      return session !== undefined
    }
    const keptId = (row: PairableSession) =>
      answer((s) => s.cm_id === row.session_cm_id && linked(row, s))
    const unlinked = left
      .filter((row) => !keptId(row))
      .filter((row) => !answer((s) => linked(row, s)))
    for (const row of unlinked) {
      const type = teenType(row)
      if (type !== null) answer((s) => s.session_type === type)
    }
    return found
  }
  return {
    current: find(unpaired.prior, rows.current, run.current, (row, s) =>
      same(s.cm_id, row.session_cm_id)
    ),
    prior: find(unpaired.current, rows.prior, run.prior, (row, s) =>
      same(row.session_cm_id, s.cm_id)
    ),
  }
}

/**
 * Whether a prior session left without a match runs this season all the same, at another length than the one picked:
 * both seasons' rows are cut to that length, so a session whose length changed is left without its match. With no length
 * picked it is missing for another reason, such as its type.
 */
export function otherLengthTest(
  currentRows: readonly PairableSession[],
  { lineages, year, priorYear }: PairingSeasons,
  run: SessionsRun | undefined
): (prior: PairableSession) => boolean {
  if (!run?.byLength) return () => false
  const shown = new Set([
    ...currentRows.map((r) => r.session_cm_id),
    ...run.current.map((s) => s.cm_id),
  ])
  return (prior) => {
    const ids = sameSessionIn(lineages, priorYear, prior.session_cm_id, year)
    return ids.length > 0 && !ids.some((id) => shown.has(id))
  }
}

/** What Session Details says of a prior session with no match in `year`. */
export function unmatchedLabel(otherLength: boolean | undefined, year: number): string {
  return `${otherLength ? 'another length' : 'not offered'} in ${String(year)}`
}

/**
 * The words a comparison table shows in place of NEW or GONE for a session the other season ran at another length: the
 * ones Session Details has for it. `current` asks for a row of this season, `prior` for one of last season's. They count
 * only for a row with no match (`mergeDataForComparison`).
 */
export function otherLengthWords(
  rows: BothSeasons<PairableSession>,
  seasons: PairingSeasons,
  run: SessionsRun | undefined
): Record<'current' | 'prior', (row: PairableSession) => { unmatched?: string }> {
  const { lineages, year, priorYear } = seasons
  const words =
    (test: (row: PairableSession) => boolean, other: number) => (row: PairableSession) =>
      test(row) ? { unmatched: unmatchedLabel(true, other) } : {}
  return {
    current: words(
      otherLengthTest(
        rows.prior,
        { lineages, year: priorYear, priorYear: year },
        run && { ...run, current: run.prior, prior: run.current }
      ),
      priorYear
    ),
    prior: words(otherLengthTest(rows.current, seasons, run), year),
  }
}

/** One side of a `ComparisonSummaryTable` row; the table pairs rows by `pairKey`. */
export interface PairedSummaryItem {
  name: string
  value: number
  pairKey: string
  [key: string]: unknown
}

/** What a row compares with: the other season's name for the session, and its figure (0 when nobody was on it). */
export interface PriorFigure {
  session_name: string
  value: number
}

/** One session of a compared breakdown, with both its sides, for a table that shows more than the one figure. */
export interface PairedSessionRow<T> {
  key: string
  session_name: string
  /** False for a session this season does not run, or runs outside what the page shows (`otherLength`). */
  offered: boolean
  /** Not `offered`, but only because it runs at another length than the one picked. */
  otherLength?: boolean
  /** This season's row; undefined when nobody is in the session, or it is not offered. */
  current: T | undefined
  /** What it compares with; undefined for a session the other season did not run. */
  prior: PriorFigure | undefined
}

/** The rows of `year`'s breakdown with nothing to compare. */
export function uncomparedRows<T extends PairableSession & { session_name: string }>(
  current: readonly T[],
  year: number
): Array<PairedSessionRow<T>> {
  return current.map((row) => ({
    key: String(row.session_cm_id),
    session_name: detailSessionName(row.session_name, year),
    offered: true,
    current: row,
    prior: undefined,
  }))
}

/**
 * Items for a `ComparisonSummaryTable` of a by-session breakdown, paired one-to-one by
 * `pairSessionsOneToOne`: render with `matchKey="pairKey"`. A current row and its one prior row
 * share a pairKey; values are never added together. A session both seasons `run` with a row in only
 * one of them is paired at 0 (`sessionsWithNobody`, last in its season); a row nothing paired keeps a
 * key of its own and shows as NEW or GONE, or as `otherLengthWords` has it. Each side keeps its own order.
 * `rows` is the same sessions in the table's order, for the page's Session Details. A session goes by what its own season
 * calls it (`detailSessionName`).
 */
export function pairedSummaryItems<T extends PairableSession & { session_name: string }>(
  current: readonly T[],
  prior: readonly T[],
  seasons: PairingSeasons,
  value: (row: T) => number,
  run?: SessionsRun
): {
  primaryData: PairedSummaryItem[]
  compareData: PairedSummaryItem[]
  rows: Array<PairedSessionRow<T>>
} {
  type Figure = PairableSession & PriorFigure
  const figure =
    (year: number) =>
    (row: T): Figure => ({
      session_cm_id: row.session_cm_id,
      session_type: row.session_type ?? null,
      session_name: detailSessionName(row.session_name, year),
      value: value(row),
    })
  const own = {
    current: current.map(figure(seasons.year)),
    prior: prior.map(figure(seasons.priorYear)),
  }
  const first = pairSessionsOneToOne(own.current, own.prior, seasons)
  const unpaired = {
    current: own.current.filter((_, i) => !first.matches[i]),
    prior: first.retired,
  }
  const added = run && sessionsWithNobody(own, unpaired, seasons, run)
  const atZero =
    (year: number) =>
    (s: RunSession): Figure => ({
      session_cm_id: s.cm_id,
      session_type: s.session_type,
      session_name: detailSessionName(s.name, year),
      value: 0,
    })
  const currentRows = [...own.current, ...(added?.current ?? []).map(atZero(seasons.year))]
  const priorRows = [...own.prior, ...(added?.prior ?? []).map(atZero(seasons.priorYear))]

  const { matches } = pairSessionsOneToOne(currentRows, priorRows, seasons)
  const pairOfPrior = new Map<Figure, number>()
  matches.forEach((p, i) => {
    if (p) pairOfPrior.set(p, i)
  })

  const otherLength = otherLengthWords({ current: currentRows, prior: priorRows }, seasons, run)
  const primaryData = currentRows.map((c, i) => ({
    name: c.session_name,
    value: c.value,
    pairKey: `pair-${i}`,
    ...otherLength.current(c),
  }))
  const compareData = priorRows.map((p, j) => {
    const i = pairOfPrior.get(p)
    return {
      name: p.session_name,
      value: p.value,
      pairKey: i === undefined ? `retired-${j}` : `pair-${i}`,
      ...otherLength.prior(p),
    }
  })

  const priorFigure = (p: Figure): PriorFigure => ({
    session_name: p.session_name,
    value: p.value,
  })
  const rows: Array<PairedSessionRow<T>> = currentRows.map((c, i) => {
    const match = matches[i]
    return {
      key: `pair-${i}`,
      session_name: c.session_name,
      offered: true,
      current: current[i],
      prior: match && priorFigure(match),
    }
  })
  const atOtherLength = otherLengthTest(currentRows, seasons, run)
  priorRows.forEach((p, j) => {
    if (pairOfPrior.has(p)) return
    rows.push({
      key: `retired-${j}`,
      session_name: p.session_name,
      offered: false,
      ...(atOtherLength(p) && { otherLength: true }),
      current: undefined,
      prior: priorFigure(p),
    })
  })
  return { primaryData, compareData, rows }
}
