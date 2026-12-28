import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'

import { useAidGrid } from '../../../hooks/camperships/useAidGrid'
import { usePrefetchHousehold } from '../../../hooks/camperships/useAidHouseholdPage'
import { useAidToday } from '../../../hooks/camperships/useAidToday'
import { aidHref, type AidView } from '../view/asOf'
import { campToday } from '../../../kit/dates'
import { isPageKey } from '../../../kit/keyboard'
import { hasStatus } from '../../../services/camperships/aidApi'
import { lensRows, resolveStrip, shownView } from '../requests/strip'
import { useIdFilters } from '../requests/useIdFilters'
import {
  gridFiltersFrom,
  listName,
  neighboursFrom,
  OLDEST_FIRST,
  todayOrder,
  walkPosition,
  walkStops,
  type Neighbours,
  type WalkPosition,
  type WalkStop,
} from './queueWalk'
import { recallLatest, recallOrder, rememberOrder } from './walkMemory'

/** A read the walk needs that failed before it ever landed: what the strip says of it, and Try again. */
export interface WalkProblem {
  /**
   * `list`: there is no Next to offer. `stale`: the walk goes on in Today's order as this tab last saw it. `order`: it
   * goes on in the list's own order.
   */
  readonly kind: 'list' | 'stale' | 'order'
  readonly retry: () => void
}

export interface QueueWalk {
  /** The list's name, as Back says it: the queue, or the short list the grid was narrowed to. */
  readonly name: string
  /** What the family has left when `absent`: the list by name, or "this list" where a short list narrows a queue the family may still be in. */
  readonly leftName: string
  /** Null while the grid read (or a short list's, or Today's order) is loading, when the list's read failed, or when the family is not among the view's stops. */
  readonly position: WalkPosition | null
  /** True only once the grid has loaded and the family is not in the view (I2): the strip says so. */
  readonly absent: boolean
  /**
   * Where the family was, once it has left the view after a decision: the nearest neighbours still in the list, so the
   * walk goes on (PR 7 I2), a reload or the browser's Back included. Null while it is in the view, and with no memory of it.
   */
  readonly remembered: Neighbours | null
  /** Null while every read the walk needs has landed, or is still out. */
  readonly problem: WalkProblem | null
  readonly backHref: string
  readonly hrefOf: (stop: WalkStop) => string
}

/** A page that walks nothing reads no short list. */
const NO_IDS = { op: null, report: null, today: null } as const

/**
 * The queue walk (§3.5; D13, D14). Reached from a Requests view (`?from=<view>`), the household page
 * knows its place in that view, steps family to family with `[` and `]`, and loads the next family
 * in the background. Null when the page stands alone (search, Grants, Money). `view` is the season
 * and as-of the links carry: the as-of is the grid's, kept so Back returns to the same view.
 */
export function useQueueWalk(
  householdCmId: number,
  view: AidView,
  /** A page-owned exit (owner F2 4): given, every step goes through it, and it calls `go` to leave. */
  beforeLeave?: ((go: () => void) => void) | undefined
): QueueWalk | null {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  // react-router's navigate changes identity with the location: the key listener reads it by ref.
  const navigateRef = useRef(navigate)
  useEffect(() => {
    navigateRef.current = navigate
  }, [navigate])
  const beforeLeaveRef = useRef(beforeLeave)
  useEffect(() => {
    beforeLeaveRef.current = beforeLeave
  }, [beforeLeave])
  // The grid's link says `from=<stage slug>` (or `all`) and the lens (T4's one URL scheme).
  const from = params.get('from')
  const lensParam = params.get('lens')
  const strip = useMemo(
    () => resolveStrip(from === 'all' ? null : from, lensParam),
    [from, lensParam]
  )
  // Held: under the Appeals lens shownView makes a new object, which would re-run every memo below.
  const walkView = useMemo(
    () => (from === null ? null : shownView(strip.lens, strip.stage)),
    [from, strip]
  )
  // The household page is live only (Decision 36), so the walk reads the live grid.
  const grid = useAidGrid({ enabled: walkView !== null, live: true })
  const oldestFirst = walkView !== null && params.get('walk') === OLDEST_FIRST.walk
  const todayRead = useAidToday({ enabled: oldestFirst })
  const todayData = todayRead.data
  const today = campToday()
  // The grid's filters ride along on the link (M5): same rows, and Back lands on the same view.
  const search = params.toString()
  const {
    filters: carried,
    keep,
    order,
    named,
  } = useMemo(() => gridFiltersFrom(new URLSearchParams(search)), [search])
  const walking = walkView !== null
  const idReads = useIdFilters(walking ? named : NO_IDS)
  const filters = useMemo(() => ({ ...carried, ids: idReads.ids }), [carried, idReads.ids])
  // The reads that say which families are in the list. A History operation that is gone (404) is an empty list, not a
  // failed one, as the grid has it.
  const listReads = [
    ...(walking ? [grid] : []),
    ...(walking && named.op !== null && !hasStatus(idReads.opRead.error, 404)
      ? [idReads.opRead]
      : []),
    ...(walking && named.report !== null ? [idReads.reportRead] : []),
    ...(walking && named.today !== null ? [idReads.todayRead] : []),
  ].filter((read) => read.data === undefined)
  // Today's order failed: the walk goes on in the order it last had, or the list's own, and the strip says so. By the
  // count of failures, not `isError`: a read tried again after it failed is pending, and Next must not go meanwhile.
  const orderFailed = oldestFirst && todayData === undefined && todayRead.errorUpdateCount > 0
  // A walk from Today has no place to show until Today says the order, nor a short list until its requests are read.
  const waiting = listReads.length > 0 || (oldestFirst && todayData === undefined && !orderFailed)
  const allRows = waiting ? undefined : grid.data?.rows
  const rows = useMemo(
    () => (allRows ? lensRows(allRows, strip.lens) : undefined),
    [allRows, strip.lens]
  )
  const slug = walkView === null ? null : (strip.stage?.slug ?? 'all')
  // The list being walked, and this household in it: what the walk holds or remembers below belongs to it.
  const listKey = JSON.stringify([view.year, slug, strip.lens, keep, oldestFirst])
  const memoryKey = `${String(householdCmId)}|${listKey}`
  const recalled = useMemo(
    () => (orderFailed ? recallLatest(listKey) : null),
    [orderFailed, listKey]
  )
  const failedReads = listReads.filter((read) => read.isError)
  const problem: WalkProblem | null =
    failedReads.length > 0
      ? { kind: 'list', retry: () => failedReads.forEach((read) => void read.refetch()) }
      : orderFailed && rows !== undefined
        ? { kind: recalled === null ? 'order' : 'stale', retry: () => void todayRead.refetch() }
        : null
  // Today's order is held while the household is on the page. A household with two requests in the queue moves
  // back to its newer one once the oldest is dealt with, and following that would step past the families between.
  const liveOrder = oldestFirst && todayData ? todayOrder(todayData, walkView) : null
  const [held, setHeld] = useState<{ key: string; order: readonly number[] } | null>(null)
  const heldOrder = held?.key === memoryKey ? held.order : null
  if (
    liveOrder !== null &&
    (heldOrder === null ||
      (!heldOrder.includes(householdCmId) && liveOrder.includes(householdCmId)))
  ) {
    setHeld({ key: memoryKey, order: liveOrder })
  }
  const households = oldestFirst ? (heldOrder ?? liveOrder ?? recalled) : null
  const stops = useMemo(() => {
    if (!rows || !walkView) return []
    const ordered = walkStops(rows, walkView, today, filters, order, households)
    if (households === null || households !== recalled) return ordered
    // A remembered order doesn't know who joined the list since: they come after the ones it knows.
    const joined = walkStops(rows, walkView, today, filters, order).filter(
      (stop) => !households.includes(stop.householdCmId)
    )
    return [...ordered, ...joined]
  }, [rows, walkView, today, filters, order, households, recalled])
  const position = useMemo(() => walkPosition(stops, householdCmId), [stops, householdCmId])
  // The list's order while the family was last in it: a refetch that drops the family (it was dealt with) keeps its place
  // (I2), by household, so other families leaving shifts nothing. The tab remembers it over a reload too (walkMemory).
  const stopIds = position === null ? null : stops.map((stop) => stop.householdCmId).join(',')
  const [last, setLast] = useState<{ key: string; ids: string } | null>(null)
  if (stopIds !== null && (last?.key !== memoryKey || last.ids !== stopIds)) {
    setLast({ key: memoryKey, ids: stopIds })
  }
  // An order that only stands in for Today's is not the walk's to remember.
  const standsIn = problem?.kind === 'order'
  useEffect(() => {
    if (stopIds !== null && !standsIn) {
      rememberOrder(listKey, householdCmId, stopIds.split(',').map(Number))
    }
  }, [listKey, householdCmId, stopIds, standsIn])
  const remembered = useMemo<Neighbours | null>(() => {
    if (position !== null || rows === undefined) return null
    const kept =
      last?.key === memoryKey
        ? last.ids.split(',').map(Number)
        : recallOrder(listKey, householdCmId)
    return kept === null ? null : neighboursFrom(stops, kept, householdCmId)
  }, [position, rows, stops, memoryKey, last, listKey, householdCmId])
  const hrefOf = useMemo(
    () => (stop: WalkStop) =>
      aidHref(
        `/aid/households/${String(stop.householdCmId)}`,
        view,
        slug === null ? {} : { from: slug, ...keep, ...(oldestFirst ? OLDEST_FIRST : {}) }
      ),
    [view, slug, keep, oldestFirst]
  )
  usePrefetchHousehold((position ?? remembered)?.next?.householdCmId ?? null)

  useEffect(() => {
    const here = position ?? remembered
    if (here === null) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== '[' && event.key !== ']') return
      // A bracket typed into an editor or a form is text (the kit's lesson: page keys stand aside
      // for every control there, not only for typing targets).
      if (
        event.target instanceof Element &&
        event.target.closest('[data-aid-editor], form') !== null
      ) {
        return
      }
      if (!isPageKey(event)) return
      const stop = event.key === ']' ? here.next : here.previous
      if (stop === null) return
      event.preventDefault()
      const go = () => void navigateRef.current(hrefOf(stop))
      const guard = beforeLeaveRef.current
      if (guard) guard(go)
      else go()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [position, remembered, hrefOf])

  if (walkView === null) return null
  const here = position === null ? undefined : stops[position.index]
  const name = listName(walkView, named)
  const narrowed = named.op !== null || named.report !== null || named.today !== null
  return {
    name,
    leftName: narrowed && walkView.key !== 'all' ? 'this list' : name,
    position,
    // Only a loaded read can say the family left the view: loading and failed claim nothing.
    absent: rows !== undefined && position === null,
    remembered,
    problem,
    backHref: aidHref('/aid/requests', view, {
      // All has no `view` (T4); the lens is in `keep`.
      ...(strip.stage === null ? {} : { view: strip.stage.slug }),
      ...keep,
      ...(here ? { row: here.firstRequestId } : {}),
    }),
    hrefOf,
  }
}
