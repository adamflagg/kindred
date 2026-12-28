/**
 * Rounds & budget's rows, words and links (spec §7.2; D44, D53, D79, D82, D153; budget-v5.html C,
 * running-rounds.html). Pure: the server did every sum (D21, `BudgetResponse`); this only lays the
 * figures out and says where each one opens. Nothing here adds, subtracts or recomputes a figure.
 */
import type {
  ApiAidBudget,
  ApiAidBudgetCell,
  ApiAidBudgetPool,
  ApiAidBudgetRoundCell,
  ApiAidCount,
  ApiAidDecisionTypeLine,
  ApiAidRoundCounts,
} from '../../../types/api-types'
import { aidHref, type AidView } from '../view/asOf'
import { aidCsvFilename } from '../export/csvName'
import { formatExactMoney, formatMoney, toCents } from '../../../kit/money'
import { figureLink } from '../requests/seasonFigure'
import { REQUEST_VIEWS, type RequestViewKey } from '../requests/views'

/** The server's pool key for money on a program the rules give no pool (budget.py NO_POOL). */
export const NO_POOL = ''
/** The total's pool key (budget.py TOTAL). */
export const TOTAL_POOL = '*'

/** A Requests view's `?view=`, read from slice 1's table, so no link spells a slug of its own. */
export function viewSlug(key: RequestViewKey): string {
  const view = REQUEST_VIEWS.find((v) => v.key === key)
  if (view === undefined) throw new Error(`no Requests view "${key}"`)
  return view.slug
}

/** Today's rule: a count opens its rows only when it holds something. */
function holds(count: ApiAidCount | null): boolean {
  return count !== null && count.requests > 0
}

const requests = (view: AidView, extra: Record<string, string>) =>
  aidHref('/aid/requests', view, extra)

/**
 * Needs an offer, Holds and Pending approval list today's queues, and a past date rebuilds none, so
 * the Requests page refuses them there ("…needs today's data"). A figure the server still sends on
 * a past date opens nothing rather than that refusal; Posted and Accepted open All, which keeps it.
 */
export const opensQueueViews = (view: AidView) => view.asOf.kind !== 'past'

/**
 * Owner ruling 2026-12-10 (G7-04 d): a past date of a ticked season reads Needs an offer's counts the earlier way (the
 * server names `needs_offer` in `not_rebuilt`), so every such count on the page says so in these words.
 */
export const NOT_REBUILT_WORDS = 'not rebuilt for that date'
/** The sentence added to Needs an offer's footnote on a past date (owner, 2026-12-10: no second header line). */
export const NOT_REBUILT_NOTE = `On a past date, Needs an offer is ${NOT_REBUILT_WORDS}.`
export const needsOfferNotRebuilt = (budget: ApiAidBudget): boolean =>
  budget.not_rebuilt?.some((gap) => gap.figure === 'needs_offer') === true

// ── The strip (§7.2; D153) ────────────────────────────────────────────────────

export type StripMeasure = 'needs_offer' | 'posted' | 'accepted' | 'held' | 'pending_approval'

export interface StripCount {
  readonly measure: StripMeasure
  readonly label: string
  readonly count: ApiAidCount | null
  readonly href: string | null
}

export interface StripRound {
  readonly round: number
  readonly counts: readonly StripCount[]
}

const STRIP_LABELS: Readonly<Record<StripMeasure, string>> = {
  needs_offer: 'needs an offer',
  posted: 'posted',
  accepted: 'accepted',
  held: 'held',
  pending_approval: 'pending approval',
}

/**
 * Where a strip count opens (§7.2; D153, owner ruling Group 2c Q3): needs an offer, held and pending
 * approval open their Requests views; posted and accepted open All (no `view`: All is its absence)
 * on the round's figure, `posted=n` / `accepted=n` (interim per owner 10-06, seasonFigure.ts), so
 * the list holds the rows the count counts, by the round the money was posted in; never `round=`,
 * which is the round a request is in now. Owner 12-09 (CSTATE-CSS-G9 A): the list matches the figure
 * and the strip count, and a request that has moved on carries a "now in Round N" tag. A link opens every request in the round, whatever pays
 * for it (R10, owner 10-07); the figures count only the camp's own money, and the counts count
 * every request (A8).
 * Needs an offer and pending approval carry the count's round too: in those two views the grid reads
 * `round=` as the round in that status (views.ts `matchesRound`), not the round a request is in now,
 * so the list is exactly what the figure counts. Held carries no
 * round (its view isn't bound to one). Null where it opens nothing: a queue view on a past date
 * (`opensQueueViews`).
 */
function stripTarget(
  measure: StripMeasure,
  round: number,
  view: AidView
): Record<string, string> | null {
  const queues = opensQueueViews(view)
  switch (measure) {
    case 'needs_offer':
      return queues ? { view: viewSlug('needs_offer'), round: String(round) } : null
    case 'posted':
      return figureLink('posted', round)
    case 'accepted':
      return figureLink('accepted', round)
    case 'held':
      return queues ? { view: viewSlug('holds') } : null
    case 'pending_approval':
      return queues ? { view: viewSlug('pending_approval'), round: String(round) } : null
  }
}

/** One line per round: needs an offer · posted · accepted · held, and Round 3's pending approval (D79). */
export function stripRounds(strip: readonly ApiAidRoundCounts[], view: AidView): StripRound[] {
  return [...strip]
    .sort((a, b) => a.round - b.round)
    .map((row) => {
      const measures: StripMeasure[] = ['needs_offer', 'posted', 'accepted', 'held']
      // D79: pending approval is Round 3's; any other round that carries one shows it too.
      if (row.round === 3 || holds(row.pending_approval)) measures.push('pending_approval')
      return {
        round: row.round,
        counts: measures.map((measure) => {
          const count = row[measure]
          const target = stripTarget(measure, row.round, view)
          return {
            measure,
            label: STRIP_LABELS[measure],
            count,
            href: holds(count) && target !== null ? requests(view, target) : null,
          }
        }),
      }
    })
}

// ── The table: pools × rounds (§7.2; D53) ─────────────────────────────────────

export type BudgetColumn = 'allocated' | 'posted' | 'accepted' | 'needs_offer' | 'remaining'

export type BudgetRowKind = 'pool' | 'round' | 'pending' | 'total'

export interface BudgetRow {
  readonly key: string
  readonly kind: BudgetRowKind
  readonly pool: string
  /** The pool's own label on every line of it, for the CSV. */
  readonly poolLabel: string
  readonly label: string
  readonly round: number | null
  readonly cell: ApiAidBudgetCell | ApiAidBudgetRoundCell
}

export interface BudgetScope {
  /** `?pool=`: the Remaining line opens Rounds & budget on one pool (D48). Null: every pool. */
  readonly pool: string | null
  /** Pools shown as their total line only. Rounds & budget's pool cards pass none (`?fold=` is retired). */
  readonly folded: ReadonlySet<string>
}

const hasMoney = (value: number | null) => value !== null && toCents(value) !== 0

/**
 * The budget's rows, in the server's pool order: each pool's total line, then (unless folded) its
 * rounds, with Pending approval as its own line under the round that holds it (D79); then the
 * total, unless the page is on one pool. The pool cards' rounds tables read them (`roundLines`).
 */
export function budgetRows(budget: ApiAidBudget, scope: BudgetScope): BudgetRow[] {
  const rows: BudgetRow[] = []
  const pools =
    scope.pool === null ? budget.pools : budget.pools.filter((p) => p.pool === scope.pool)
  for (const pool of pools) {
    rows.push({
      key: `${pool.pool}:all`,
      kind: 'pool',
      pool: pool.pool,
      poolLabel: pool.label,
      label: pool.label,
      round: null,
      cell: pool.total,
    })
    if (scope.folded.has(pool.pool)) continue
    for (const round of [...pool.rounds].sort((a, b) => a.round - b.round)) {
      const id = `${pool.pool}:${String(round.round)}`
      rows.push({
        key: id,
        kind: 'round',
        pool: pool.pool,
        poolLabel: pool.label,
        label: `Round ${String(round.round)}`,
        round: round.round,
        cell: round,
      })
      if (hasMoney(round.pending_approval)) {
        rows.push({
          key: `${id}:pending`,
          kind: 'pending',
          pool: pool.pool,
          poolLabel: pool.label,
          label: 'Pending approval',
          round: round.round,
          cell: round,
        })
      }
    }
  }
  if (scope.pool === null) {
    rows.push({
      key: 'total',
      kind: 'total',
      pool: TOTAL_POOL,
      poolLabel: budget.total.label,
      label: budget.total.label,
      round: null,
      cell: budget.total.total,
    })
  }
  return rows
}

/**
 * The figure a row shows in a column. A Pending approval line carries its own amount in the Needs
 * an offer column, and nothing elsewhere (budget-v5.html, running-rounds.html).
 */
export function cellValue(row: BudgetRow, column: BudgetColumn): number | null {
  if (row.kind === 'pending') return column === 'needs_offer' ? row.cell.pending_approval : null
  // A round has no Allocated or Remaining (spec §8.1, §9.4): only a pool or the total does.
  if (column === 'allocated' || column === 'remaining') {
    return 'allocated' in row.cell ? row.cell[column] : null
  }
  return row.cell[column]
}

/**
 * Where a figure opens (D20: every figure opens its rows, from the same server query).
 * - Posted and Accepted: All, on the pool and the line's figure: `posted=` / `accepted=` with its
 *   round, or `all` on a pool or total line (D153; interim per owner 10-06, seasonFigure.ts). Never
 *   `round=`: that is the round a request is in now, not the one its money was posted in. Owner 12-09
 *   (CSTATE-CSS-G9 A): the list matches the figure and the strip count, movers tagged "now in Round N".
 * - Needs an offer and Pending approval: their Requests views, on the pool and, on a round line
 *   (and the Pending approval line under it), that round; in those views the grid reads `round=`
 *   as the round in that status (views.ts `matchesRound`), not the round a request is in now, so
 *   the list is exactly the figure's. A pool or total line covers every round and
 *   carries none.
 * - Allocated: the budget section of the approved version that priced the figure (`?version=`),
 *   keeping the page's past date like every Season tab (I6), and nothing while no version is
 *   approved (Decision 6; plan review I1).
 * - Remaining: nothing; it is the others' arithmetic.
 * A link opens every request in the round, whatever pays for it (R10, owner 10-07); the figures
 * count only the camp's own money, and the counts count every request (A8).
 * A "No pool" figure opens nothing: no request can be filtered to having no pool. Nor does "—" or $0,
 * nor Needs an offer or Pending approval on a past date (`opensQueueViews`).
 */
export function cellHref(
  row: BudgetRow,
  column: BudgetColumn,
  view: AidView,
  rulesVersion: number | null
): string | null {
  if (!hasMoney(cellValue(row, column)) || row.pool === NO_POOL) return null
  const pool: Record<string, string> = row.pool === TOTAL_POOL ? {} : { pool: row.pool }
  const round: Record<string, string> = row.round === null ? {} : { round: String(row.round) }
  if (row.kind === 'pending') {
    if (!opensQueueViews(view)) return null
    return requests(view, {
      view: viewSlug('pending_approval'),
      ...pool,
      ...round,
    })
  }
  switch (column) {
    case 'posted':
    case 'accepted':
      return requests(view, { ...pool, ...figureLink(column, row.round) })
    case 'needs_offer':
      if (!opensQueueViews(view)) return null
      return requests(view, { view: viewSlug('needs_offer'), ...pool, ...round })
    case 'allocated':
      // The version that priced the figure: `?version=` always opens the approved read (Decision 31).
      // The page's date rides along, as on every Season tab (I6).
      if (rulesVersion === null) return null
      return aidHref('/aid/season/rules', view, {
        version: String(rulesVersion),
        section: 'budget',
      })
    case 'remaining':
      return null
  }
}

/**
 * The request count a cell shows beside its dollars (read 2; the mock's "nn · $n"). Needs an offer
 * carries `needs_offer_count`, a Pending approval line carries `pending_approval_count`, and every
 * other column has none. Null too where the server sent none (a past date).
 */
export function cellCount(row: BudgetRow, column: BudgetColumn): ApiAidCount | null {
  if (column !== 'needs_offer') return null
  const count =
    row.kind === 'pending' ? row.cell.pending_approval_count : row.cell.needs_offer_count
  return count ?? null
}

/**
 * The amber line under Posted (D153; owner ruling 2026-10-02): "N not yet confirmed · $X", N the
 * server's request count and X the part of the posted rounds' locked money CampMinder's live camp aid
 * doesn't cover yet. Null with nothing to say (no read, or a count of 0), and on the Pending approval
 * line, which shares its round's cell and would say it twice.
 */
export function confirmedWords(row: BudgetRow): string | null {
  const unconfirmed = row.cell.unconfirmed
  if (row.kind === 'pending' || unconfirmed == null || unconfirmed.count === 0) return null
  return `${String(unconfirmed.count)} not yet confirmed · ${formatExactMoney(unconfirmed.amount)}`
}

/**
 * Where the amber line opens: Requests › Not reconciled, filtered as the Posted figure beside it is
 * (`cellHref`): the row's pool (none for the total), and the Posted figure, `posted=` with a round
 * line's round or `all` (interim per owner 10-06, seasonFigure.ts); never `round=`, the round a
 * request is in now. Owner 12-09 (CSTATE-CSS-G9 A): the Posted list matches the figure and the strip
 * count, movers tagged "now in Round N". A link opens every request in the round, whatever pays for it (R10, owner
 * 10-07); the figures count only the camp's own money, and the counts count every request (A8).
 * Residue the grid can't close: confirmation is per request, not per round,
 * so an over-confirmed request (nothing unconfirmed) or one whose round N is filled while a later
 * round is short can still list. Oldest-first filling makes the second uncommon.
 * Null for the No pool line (no request filters to having no pool), where there is nothing to say,
 * and on a past date, since Not reconciled is today's queue (`opensQueueViews`).
 */
export function confirmedHref(row: BudgetRow, view: AidView): string | null {
  if (confirmedWords(row) === null || row.pool === NO_POOL || !opensQueueViews(view)) return null
  const pool: Record<string, string> = row.pool === TOTAL_POOL ? {} : { pool: row.pool }
  return requests(view, {
    view: viewSlug('not_reconciled'),
    ...pool,
    ...figureLink('posted', row.round),
  })
}

// ── Below the line (§5.3, §7.2; D44, D121) ────────────────────────────────────

export interface BelowLine {
  readonly key: string
  readonly label: string
  readonly amount: number | null
  readonly count: ApiAidCount | null
  /** Families alone, for a line on no request (D170), which has no requests to count; null on every other line. */
  readonly families: number | null
  readonly note: string | null
  readonly href: string | null
  /** What the line is, on its label and its Of it (D170); null where the label says it all. */
  readonly title: string | null
}

/**
 * D170's line, as the mock words it. The server sends it for 2026 and every season from 2027, and not on a past date.
 * "a sheet row that named the wrong sibling" is a 2026 cause only (the guide omits it for 2027 on).
 */
export function noRequestAidTitle(year: number): string {
  const causes =
    year <= 2026
      ? 'a family with no application, or a sheet row that named the wrong sibling'
      : 'a family with no application'
  return `Camp aid CampMinder posted that matches no request here: ${causes}. It is in CampMinder's ledger but on no decision, so it is not in Committed or Remaining. It shows for 2026 and every season from 2027. Add a Request… can record a camper's own posted money as their Round 1, posted: open this line and add that camper's request.`
}

/** The scope's pool (null: the total), or undefined when `?pool=` names no pool this season has. */
export function scopePool(budget: ApiAidBudget, pool: string | null): ApiAidBudgetPool | undefined {
  return pool === null ? budget.total : budget.pools.find((p) => p.pool === pool)
}

const OUTSIDE_AGGREGATE_LABEL = "Decision types that don't count toward the budget"

const postedNote = (posted: number | null): string | null =>
  posted === null ? null : `${formatMoney(posted)} posted`

/**
 * Shown, never counted in Remaining: outside grants (on requests, and on no request for the
 * total), CampMinder aid on no request (D170: 2026, the scope's own, when the read sends it), one line per decision type outside the camp's budget (read 3; owner ⚠2: the type's
 * `amount`), and held requests, whose amount isn't known until they are resolved. A scope whose
 * read carries no outside-budget type line but still has outside money keeps one aggregate line;
 * never both.
 */
export function belowTheLine(
  budget: ApiAidBudget,
  pool: string | null,
  view: AidView
): BelowLine[] {
  const scope = scopePool(budget, pool)
  if (scope === undefined) return []
  const below = scope.below
  const onPool: Record<string, string> = pool === null ? {} : { pool }
  const lines: BelowLine[] = [
    {
      key: 'grants',
      label: 'Outside grants on requests',
      amount: below.outside_grants,
      count: below.outside_grants_requests ?? null,
      families: null,
      note: null,
      href: null,
      title: null,
    },
  ]
  if (pool === null) {
    lines.push({
      key: 'grants_off_requests',
      label: 'Outside grants on no request',
      amount: budget.outside_grants_off_requests,
      count: null,
      families: null,
      note: null,
      href: null,
      title: null,
    })
  }
  const aid = below.campminder_aid_off_requests
  if (aid != null) {
    lines.push({
      key: 'campminder_off_requests',
      label: 'CampMinder aid on no request',
      amount: aid.amount,
      count: null,
      families: aid.families,
      note: 'posted in CampMinder, on no request',
      href: null,
      title: noRequestAidTitle(budget.year),
    })
  }
  const outsideTypes = (scope.decision_types ?? []).filter((t) => !t.counts_toward_budget)
  if (outsideTypes.length > 0) {
    for (const type of outsideTypes) {
      lines.push({
        key: `outside_type:${type.key ?? 'none'}`,
        label: type.label,
        amount: type.amount,
        count: type.requests,
        families: null,
        note: postedNote(type.posted),
        href: null,
        title: null,
      })
    }
  } else if (below.outside_budget !== null && toCents(below.outside_budget) !== 0) {
    lines.push({
      key: 'outside_budget',
      label: OUTSIDE_AGGREGATE_LABEL,
      amount: below.outside_budget,
      count: null,
      families: null,
      note: postedNote(below.outside_budget_posted),
      href: null,
      title: null,
    })
  }
  lines.push({
    key: 'held',
    label: 'Held requests',
    amount: null,
    count: below.held,
    families: null,
    title: null,
    // A season never recorded by request has nothing left to resolve
    note: budget.awards_recorded === false ? null : 'amount unknown until resolved',
    href:
      holds(below.held) && pool !== NO_POOL && opensQueueViews(view)
        ? requests(view, { view: viewSlug('holds'), ...onPool })
        : null,
  })
  return lines
}

// ── In the budget, by decision type (read 3; owner ⚠2) ────────────────────────

export interface TypeLine {
  readonly key: string
  readonly label: string
  /**
   * The type's `own`, which the line leads with (owner ⚠2): its own top-up and discretionary money
   * inside its rounds, posted or not (budget.py DecisionTypeLine.own). Often small or $0; always $0
   * on the "No named decision type" line, which the server sends as it is.
   */
  readonly lead: number | null
  /** The type's `amount`, the Rounds total column: all the money in the rounds it touches. */
  readonly amount: number | null
  /** Requests, not families. */
  readonly count: ApiAidCount | null
}

function typeLine(type: ApiAidDecisionTypeLine): TypeLine {
  return {
    key: `type:${type.key ?? 'none'}`,
    label: type.label,
    lead: type.own,
    amount: type.amount,
    count: type.requests,
  }
}

/**
 * The scope's decision types that count toward the budget, in the server's order, key-null
 * "No named decision type" included (§7.2: unclassified requests get an explicit line). Nothing is
 * added here: each figure is the read's own, null where a past date masks it.
 */
export function budgetTypeLines(budget: ApiAidBudget, pool: string | null): TypeLine[] {
  const scope = scopePool(budget, pool)
  if (scope === undefined) return []
  return (scope.decision_types ?? []).filter((t) => t.counts_toward_budget).map(typeLine)
}

// ── Download CSV (§11; D70) ───────────────────────────────────────────────────

/** `camperships-season-rounds-budget[-<pool>]-<season>[-as-of-<date>].csv` (D70). */
export function budgetCsvName(
  season: number,
  poolLabel: string | null,
  asOf: string | null
): string {
  return aidCsvFilename({
    surface: 'season',
    view: 'rounds-budget',
    filters: poolLabel === null ? [] : [poolLabel],
    season,
    asOf,
  })
}
