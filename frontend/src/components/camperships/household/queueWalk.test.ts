import { describe, expect, it } from 'vitest'

import { GRID_ROWS, gridRow, ROW_AVERY, roundOut } from '../requests/gridFixtures'
import { NO_FILTERS, requestView } from '../requests/views'
import {
  DEFAULT_ORDER,
  gridFiltersFrom,
  neighboursFrom,
  walkPosition,
  walkStops,
} from './queueWalk'

const TODAY = '2027-04-01'

describe('walkStops (§3.5; D14; Decision 29)', () => {
  it('makes one stop per household, in the order the view first lists it', () => {
    const stops = walkStops(GRID_ROWS, requestView('all'), TODAY)
    expect(stops.map((s) => s.householdCmId)).toEqual([1000001, 1000003, 1000005, 1000007])
    expect(stops[0]).toMatchObject({
      familyName: 'The Johnson Family',
      firstRequestId: 'reqemma00000001',
    })
  })

  it("names each stop's reason as the view words it", () => {
    const [garcia] = walkStops(GRID_ROWS, requestView('holds'), TODAY)
    // Verbatim: the grid's own casing, so a name inside it ("Family Camp cost") is never mangled.
    expect(garcia).toMatchObject({ householdCmId: 1000003, reason: 'Placeholder income' })
  })

  it('walks only the rows the grid showed: its filters come along (M5)', () => {
    const stops = walkStops(GRID_ROWS, requestView('all'), TODAY, {
      ...NO_FILTERS,
      program: 'quest',
    })
    expect(stops.map((s) => s.householdCmId)).toEqual([1000005])
  })

  it('sorts a late match under the R1 filter by the amount the grid shows, the match’s', () => {
    const both = gridRow({
      ...ROW_AVERY,
      rounds: [...ROW_AVERY.rounds, roundOut(2, 'needs_offer', { ask: 1200, decided: 780 })],
    })
    const offer = gridRow({
      request_id: 'reqpilar0000007',
      household_cm_id: 1000041,
      rounds: [roundOut(1, 'needs_offer', { ask: 900, decided: 600 })],
      queues: ['needs_offer'],
    })
    const stops = walkStops(
      [offer, both],
      requestView('needs-offer'),
      TODAY,
      { ...NO_FILTERS, round: 1 },
      { ...DEFAULT_ORDER, sort: 'decided:asc' }
    )
    expect(stops.map((s) => s.householdCmId)).toEqual([1000031, 1000041])
  })

  it("reads the grid's filters and Show IDs back from the household link", () => {
    const { filters, keep } = gridFiltersFrom(
      new URLSearchParams('from=all&program=quest&round=2&ids=1&year=2027')
    )
    expect(filters).toEqual({
      program: 'quest',
      pool: null,
      round: 2,
      figure: null,
      live: false,
      ids: null,
    })
    expect(keep).toEqual({ program: 'quest', round: '2', ids: '1' })
  })

  it('carries a Season figure, so ] and [ walk the rows the figure opened (owner 10-06)', () => {
    const { filters, keep } = gridFiltersFrom(new URLSearchParams('from=all&posted=1&year=2027'))
    expect(filters).toMatchObject({ figure: { measure: 'posted', round: 1 } })
    expect(keep).toEqual({ posted: '1' })
    // Olivia Chen was accepted in Round 1 and is in Round 2 now: the walk still stops at her.
    const stops = walkStops(GRID_ROWS, requestView('all'), TODAY, {
      ...NO_FILTERS,
      figure: { measure: 'accepted', round: 1 },
    })
    expect(stops.map((s) => s.householdCmId)).toEqual([1000005])
    expect(gridFiltersFrom(new URLSearchParams('accepted=all')).keep).toEqual({ accepted: 'all' })
    expect(gridFiltersFrom(new URLSearchParams('posted=9')).filters.figure).toBeNull()
  })

  it('carries no counted through a walk', () => {
    expect(gridFiltersFrom(new URLSearchParams('posted=1&counted=1')).keep).not.toHaveProperty(
      'counted'
    )
  })

  it("carries the grid's live filter, so the walk and Back stay on its rows", () => {
    const { filters, keep } = gridFiltersFrom(new URLSearchParams('from=all&live=1&year=2027'))
    expect(filters).toMatchObject({ live: true })
    expect(keep).toEqual({ live: '1' })
    const none = gridFiltersFrom(new URLSearchParams('from=all&live=0'))
    expect(none.filters).toMatchObject({ live: false })
    expect(none.keep).toEqual({})
  })

  it("follows a grouped view's groups: Needs an offer's Round 1 before its Round 2", () => {
    const stops = walkStops(GRID_ROWS, requestView('needs-offer'), TODAY)
    expect(stops.map((s) => s.familyName)).toEqual(['The Johnson Family', 'The Chen Family'])
  })
})

describe("the grid's sort and grouping (I1)", () => {
  const ids = (key: string, order: { sort: string | null; group: string | null }) =>
    walkStops(GRID_ROWS, requestView(key), TODAY, NO_FILTERS, { ...order, showIds: false }).map(
      (s) => s.householdCmId
    )

  it('reads sort and group back from the household link, and keeps them for the links', () => {
    const { keep, order } = gridFiltersFrom(
      new URLSearchParams('from=all&lens=appeals&sort=total:desc&group=reason&ids=1')
    )
    expect(keep).toEqual({ lens: 'appeals', ids: '1', sort: 'total:desc', group: 'reason' })
    expect(order).toEqual({ sort: 'total:desc', group: 'reason', showIds: true })
  })

  it('steps in the sorted order, as the grid listed it', () => {
    // Total decided, largest first: Chen 2,200, Johnson 1,800, Sam 1,500, Garcia (nothing) last.
    expect(ids('all', { sort: 'total:desc', group: null })).toEqual([
      1000005, 1000001, 1000007, 1000003,
    ])
  })

  it('ignores a sort on a column the view does not have', () => {
    expect(ids('all', { sort: 'newTotal:desc', group: null })).toEqual([
      1000001, 1000003, 1000005, 1000007,
    ])
  })

  // By family is gone from the grid (owner ruling A2): an unknown group reads as the view's own, as the
  // grid's table does (useTableUrl).
  it("follows the grid's grouping choice: by reason pulls a reason together, flat does not, an unknown one is the view's own", () => {
    // All opens flat; By reason runs the stages in the strip's fixed order (owner, 10-02: the walk follows the grid).
    expect(ids('all', { sort: null, group: null })).toEqual([1000001, 1000003, 1000005, 1000007])
    expect(ids('all', { sort: null, group: 'reason' })).toEqual([
      1000001, 1000005, 1000007, 1000003,
    ])
    expect(ids('all', { sort: null, group: 'family' })).toEqual([
      1000001, 1000003, 1000005, 1000007,
    ])
    // Needs an offer opens by reason (its rounds): an unknown group keeps that, as `null` does.
    expect(ids('needs-offer', { sort: 'decided:asc', group: 'family' })).toEqual(
      ids('needs-offer', { sort: 'decided:asc', group: null })
    )
  })

  it("follows a queue view's groups in the order the sorted rows first reach them, and group=flat drops them", () => {
    // Needs an offer by decided amount: Chen's R2 (780) sorts ahead of Johnson's R1 (1,420), so
    // the grid shows R2's group first, exactly as groupRows does.
    expect(ids('needs-offer', { sort: 'decided:asc', group: null })).toEqual([1000005, 1000001])
    expect(ids('needs-offer', { sort: 'decided:asc', group: 'flat' })).toEqual([1000005, 1000001])
    expect(ids('needs-offer', { sort: null, group: 'flat' })).toEqual([1000001, 1000005])
  })
})

describe("Today's order (Start Queue Walk: owner ruling 2026-12-23, oldest first)", () => {
  const walked = (view: string, households: readonly number[] | null) =>
    walkStops(GRID_ROWS, requestView(view), TODAY, NO_FILTERS, DEFAULT_ORDER, households).map(
      (s) => s.householdCmId
    )

  it("steps in the order Today lists the line's families, not the grid's groups", () => {
    // The grid lists Round 1 (Johnson) before Round 2 (Chen); Chen has waited longer.
    expect(walked('needs-offer', null)).toEqual([1000001, 1000005])
    expect(walked('needs-offer', [1000005, 1000001])).toEqual([1000005, 1000001])
  })

  it('makes a stop only of a family both reads still have, so one that left the queue is never a stop', () => {
    expect(walked('needs-offer', [1000099, 1000005])).toEqual([1000005])
  })
})

describe('walkPosition', () => {
  it('knows where a household sits, and its neighbours', () => {
    const stops = walkStops(GRID_ROWS, requestView('all'), TODAY)
    expect(walkPosition(stops, 1000005)).toMatchObject({
      index: 2,
      total: 4,
      previous: { householdCmId: 1000003 },
      next: { householdCmId: 1000007 },
    })
    expect(walkPosition(stops, 1000001)?.previous).toBeNull()
    expect(walkPosition(stops, 1000099)).toBeNull()
  })
})

describe('neighboursFrom (a family that has left the list)', () => {
  const stopsOf = (...ids: number[]) =>
    walkStops(GRID_ROWS, requestView('all'), TODAY).filter((s) => ids.includes(s.householdCmId))
  const beside = (order: number[], at: number, ...left: number[]) => {
    const { previous, next } = neighboursFrom(stopsOf(...left), order, at)
    return [previous?.householdCmId ?? null, next?.householdCmId ?? null]
  }

  it('takes the nearest before and after that are still in the list', () => {
    expect(beside([1000001, 1000003, 1000005, 1000007], 1000005, 1000001, 1000007)).toEqual([
      1000001, 1000007,
    ])
  })

  it('goes on to a family that joined once everyone after it is gone, and has no next at the very end', () => {
    // Sam (7) was not in the list when Garcia (3) left it.
    expect(beside([1000001, 1000003], 1000003, 1000001, 1000007)).toEqual([1000001, 1000007])
    expect(beside([1000001, 1000003], 1000003, 1000001)).toEqual([1000001, null])
    expect(beside([1000003], 1000003)).toEqual([null, null])
  })
})
