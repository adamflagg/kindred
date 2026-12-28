/**
 * The queue walk's order (§3.5; D14; Decision 29): a view's rows in the view's own opening order
 * (grouped by reason for a queue, flat for All), one stop per household at its first appearance. A
 * family with two held requests is one stop.
 */
import type { ApiAidGridRow, ApiAidToday } from '../../../types/api-types'
import { groupRows, parseSort, sortRows } from '../../../kit/table'
import { attentionFor } from '../requests/attention'
import { parseOp } from '../requests/opFilter'
import { parseReportParam, REPORT_CHIPS, reportParam } from '../requests/reportFilter'
import { figureParam, parseSeasonFigure } from '../requests/seasonFigure'
import { LISTED_CHIPS, parseTodayLine } from '../requests/todayFilter'
import type { IdFilters } from '../requests/useIdFilters'
import {
  columnContext,
  filterRows,
  GRID_COLUMNS,
  NO_FILTERS,
  parseRoundFilter,
  reasonGroup,
  reasonOrder,
  viewColumns,
  type GridColumnKey,
  type GridFilters,
  type RequestView,
} from '../requests/views'

export interface WalkStop {
  readonly householdCmId: number
  readonly familyName: string
  /** Why it is in the view, as the strip says it: "placeholder income". */
  readonly reason: string
  /** Its first row in the view: Back to the view highlights it (§3.5). */
  readonly firstRequestId: string
}

/**
 * How the grid ordered its rows, as the household link carried it (I1): the URL's `sort` and
 * `group` as written, and Show IDs (which adds the id columns a sort may name).
 */
export interface WalkOrder {
  readonly sort: string | null
  readonly group: string | null
  readonly showIds: boolean
}

export const DEFAULT_ORDER: WalkOrder = { sort: null, group: null, showIds: false }

/** On a walk's links when Start Queue Walk (Today) began it: it steps in Today's order, oldest first (owner 2026-12-23). */
export const OLDEST_FIRST = { walk: 'oldest' } as const

/** A queue's families as Today lists them, longest waiting first; null when Today has none for it (the grid's order then). */
export function todayOrder(today: ApiAidToday, view: RequestView): readonly number[] | null {
  const lines = [...(today.casework ?? []), ...(today.finance ?? [])]
  const listed = lines.find((line) => line.key === view.key)?.walk_order ?? []
  return listed.length > 0 ? listed : null
}

/**
 * The grid's filters and Show IDs as the household link carried them (M5), so the walk steps through
 * exactly the rows the grid showed, and Back returns to the same filtered view.
 */
export function gridFiltersFrom(params: URLSearchParams): {
  filters: GridFilters
  keep: Record<string, string>
  order: WalkOrder
  /** The filters that name exact requests; their reads give `filters.ids` (useIdFilters). */
  named: IdFilters
} {
  const lens = params.get('lens')
  const program = params.get('program')
  const pool = params.get('pool')
  const round = parseRoundFilter(params.get('round'))
  const sort = params.get('sort')
  const group = params.get('group')
  const showIds = params.get('ids') === '1'
  const live = params.get('live') === '1'
  // A Season figure (interim, owner 10-06; seasonFigure.ts) walks the rows it opened.
  const figure = parseSeasonFigure(params)
  const op = parseOp(params.get('op'))
  const report = parseReportParam(params.get('report'))
  const today = parseTodayLine(params.get('today'))
  return {
    filters: { program, pool, round, live, figure, ids: null },
    keep: {
      // The lens (T4) rides along with the filters: a step and Back stay under it.
      ...(lens === 'appeals' ? { lens } : {}),
      ...(program !== null ? { program } : {}),
      ...(pool !== null ? { pool } : {}),
      ...(round !== null ? { round: String(round) } : {}),
      ...(figure !== null ? figureParam(figure) : {}),
      ...(live ? { live: '1' } : {}),
      ...(showIds ? { ids: '1' } : {}),
      ...(op !== null ? { op } : {}),
      ...(report !== null ? { report: reportParam(report) } : {}),
      ...(today !== null ? { today } : {}),
      ...(sort !== null ? { sort } : {}),
      ...(group !== null ? { group } : {}),
    },
    order: { sort, group, showIds },
    named: { op, report, today },
  }
}

/** What Back and "not in … now" call the list: the queue's name, or on All the short list that narrows it. */
export function listName(view: RequestView, named: IdFilters): string {
  if (view.key === 'all') {
    if (named.today !== null) return LISTED_CHIPS[named.today]
    if (named.report !== null) return `the ${REPORT_CHIPS[named.report.report]} list`
    if (named.op !== null) return 'the History list'
  }
  return view.label
}

export function walkStops(
  rows: readonly ApiAidGridRow[],
  view: RequestView,
  today: string,
  filters: GridFilters = NO_FILTERS,
  order: WalkOrder = DEFAULT_ORDER,
  /** Today's order (todayOrder), in place of the grid's: a stop is a family in it that is still in the view. */
  households: readonly number[] | null = null
): WalkStop[] {
  const inView = filterRows(rows, view.key, filters)
  const reason = reasonGroup(view, today, filters.round)
  const shown = columnContext(view, today, filters.round)
  // What DataTable does with the same URL: sort first (a column the view lacks is no sort; tick is
  // taken as present, and so is CM ✓), then group in the order the rows now stand. `group=flat` is
  // no grouping, and an unset or unknown one is the view's own (by reason for a queue, flat for All),
  // as useTableUrl reads it.
  const columnKeys = viewColumns(view, order.showIds, true, true)
  const sort = parseSort(order.sort, columnKeys)
  const sorted = sort
    ? sortRows(
        inView,
        (row) => {
          const column = GRID_COLUMNS[sort.key as GridColumnKey]
          return column.sortValue ? column.sortValue(row) : column.value(row, shown)
        },
        sort.dir
      )
    : inView
  const byReason =
    order.group === 'flat' ? false : order.group === 'reason' ? true : view.groupBy !== null
  const grouping = byReason ? reason : null
  const ordered =
    grouping === null
      ? sorted
      : groupRows(sorted, grouping, reasonOrder(view)).flatMap((group) => group.rows)
  const stops = new Map<number, WalkStop>()
  for (const row of ordered) {
    if (stops.has(row.household_cm_id)) continue
    const pill = attentionFor(row, view.key, today, shown.cancelledOnShown)?.item.pill
    const why = pill ?? (view.groupBy === null ? '' : reason(row).heading)
    stops.set(row.household_cm_id, {
      householdCmId: row.household_cm_id,
      familyName: row.family_name,
      reason: why,
      firstRequestId: row.request_id,
    })
  }
  if (households === null) return [...stops.values()]
  return households.flatMap((id) => stops.get(id) ?? [])
}

export interface WalkPosition {
  readonly index: number
  readonly total: number
  readonly previous: WalkStop | null
  readonly next: WalkStop | null
}

export function walkPosition(
  stops: readonly WalkStop[],
  householdCmId: number
): WalkPosition | null {
  const at = stops.findIndex((stop) => stop.householdCmId === householdCmId)
  if (at === -1) return null
  return {
    index: at,
    total: stops.length,
    previous: stops[at - 1] ?? null,
    next: stops[at + 1] ?? null,
  }
}

export interface Neighbours {
  readonly previous: WalkStop | null
  readonly next: WalkStop | null
}

/**
 * The neighbours of a family that has left the list, from the list's order when it was last in it: the nearest before it
 * and after it that are still there. With none of those, whoever stands beside the other one now (a family that joined).
 */
export function neighboursFrom(
  stops: readonly WalkStop[],
  order: readonly number[],
  householdCmId: number
): Neighbours {
  const at = order.indexOf(householdCmId)
  const place = (id: number) => stops.findIndex((stop) => stop.householdCmId === id)
  const there = (ids: readonly number[]) => ids.map(place).find((index) => index !== -1)
  const before = there(order.slice(0, Math.max(at, 0)).reverse())
  const after = there(order.slice(at + 1))
  const next = after ?? (before ?? -1) + 1
  return { previous: stops[before ?? next - 1] ?? null, next: stops[next] ?? null }
}
