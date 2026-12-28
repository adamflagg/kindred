/**
 * kindred#2587: what a completed `Refresh Bunking` must invalidate.
 *
 * The list is load-bearing rather than decorative. Every one of these queries
 * inherits the app default 30 minute `staleTime` (`utils/queryClient.ts`), so a
 * key left off this list keeps serving PRE-REFRESH data for half an hour behind
 * a toast that says the refresh landed.
 *
 * The assertions read the CACHE STATE (`isInvalidated`) rather than spying on
 * `invalidateQueries`, and they build the keys with the real factories and real
 * arguments, so a key-shape change breaks the test at the shape rather than at
 * a string literal that no longer matches anything.
 */
import { describe, it, expect } from 'vitest'
import { QueryClient } from '@tanstack/react-query'

import { invalidateRequestQueries, queryKeys } from './queryKeys'
import {
  invalidateAfterLineageEdit,
  invalidateAssignmentDerivedQueries,
  invalidateBunkingQueries,
} from './queryInvalidation'

const YEAR = 2026
const SESSION_CM_ID = 1000001

/** The real keys the summer board reads bunks / plans / assignments through. */
const BOARD_READER_KEYS: Array<[string, readonly unknown[]]> = [
  ['useSessionBunks', queryKeys.bunksForSession('1000001', SESSION_CM_ID, ['ag-1'], YEAR)],
  // useSessionCampers — carries the bunk assignment for every camper
  ['useSessionCampers', queryKeys.campersForSession('1000001', ['ag-1'], YEAR, undefined)],
  ['cohortBunkAssignments', queryKeys.cohortBunkAssignments(null, SESSION_CM_ID, YEAR, [1, 2])],
  ['bunkStaff', queryKeys.bunkStaff(YEAR)],
  // The social graph's bunk picker and label fallback (hooks/useBunkNames.ts).
  // An inline key, and it reads `bunk_plans` + `bunks` — two of the three
  // tables the chain rewrites. Sweeping the graph's EDGES but not the names it
  // draws them under is the half-invalidation this list exists to prevent.
  ['useBunkNames', ['bunk-names', SESSION_CM_ID, YEAR]],
  // The full camper page's current-year bunk (hooks/camper/useCamperEnrollment.ts).
  ['enrolledCampers', queryKeys.enrolledCampers(9001, YEAR)],
  // The camper side panel, its siblings' cabins, the All Campers list and Compare Scenarios' CampMinder column.
  ['camperDetails', queryKeys.camperDetails('9001', YEAR)],
  ['camperSiblings', queryKeys.camperSiblings(7001, 9001, YEAR, 'child')],
  ['allCampers', queryKeys.allCampersForYear(YEAR)],
  ['productionAssignments', queryKeys.productionAssignments([SESSION_CM_ID], YEAR)],
  // The Summer sessions page's camper totals and unassigned chip.
  ['sessionStats', queryKeys.sessionStats('session-1', 'main')],
  // Check Bunking's impossible-requests section reads bunks and bunk plans.
  ['preCheck', queryKeys.preCheck(SESSION_CM_ID, YEAR)],
  // Gates the AG tab on whether the linked AG session has bunk_plans yet — so a
  // refresh that creates them must be what makes the tab appear.
  ['linkedAgSession', queryKeys.linkedAgSession(SESSION_CM_ID, YEAR)],
  // Three inline `bunk_plans` readers. Their names all START with a word
  // other than `bunks`, so `bunksPrefix()` reaches none of them — which is
  // exactly why they were missed the first time this list was written.
  ['allBunksWithPlans', ['all-bunks-with-plans', YEAR]],
  ['sessionBunks (BunkSocialGraphModal)', ['session-bunks', SESSION_CM_ID, YEAR]],
  ['sessionBunkPlanCounts', ['session-bunk-plan-counts', YEAR, SESSION_CM_ID]],
  // Derived from assignments — the same set `invalidateAssignmentDerivedQueries`
  // already covers for drag-drop and solver applies.
  ['socialGraph', queryKeys.socialGraph(SESSION_CM_ID, YEAR)],
  ['bunkSocialGraph', queryKeys.bunkSocialGraph(7, SESSION_CM_ID, YEAR)],
  ['postCheck', queryKeys.postCheck(SESSION_CM_ID, YEAR, undefined)],
]

/** Untouched by bunks / bunk_plans / bunk_assignments — must NOT be swept. */
const UNRELATED_KEYS: Array<[string, readonly unknown[]]> = [
  ['weekendRoster', queryKeys.weekendRoster(YEAR, 900, '')],
  ['lodgingUnits', queryKeys.lodgingUnits(YEAR)],
  ['users', queryKeys.users()],
]

describe('invalidateBunkingQueries', () => {
  it('invalidates every summer board reader of bunks, plans and assignments', () => {
    const qc = new QueryClient()
    for (const [, key] of [...BOARD_READER_KEYS, ...UNRELATED_KEYS]) {
      qc.setQueryData(key, 'seeded')
    }

    invalidateBunkingQueries(qc)

    for (const [name, key] of BOARD_READER_KEYS) {
      expect(qc.getQueryState(key)?.isInvalidated, `${name} was not invalidated`).toBe(true)
    }
  })

  it('leaves the weekend and admin surfaces alone', () => {
    const qc = new QueryClient()
    for (const [, key] of [...BOARD_READER_KEYS, ...UNRELATED_KEYS]) {
      qc.setQueryData(key, 'seeded')
    }

    invalidateBunkingQueries(qc)

    for (const [name, key] of UNRELATED_KEYS) {
      expect(qc.getQueryState(key)?.isInvalidated, `${name} should not be invalidated`).toBe(false)
    }
  })

  it('does not sweep the bunk-requests count, which the chain never writes', () => {
    const qc = new QueryClient()
    const key = queryKeys.bunkRequestsCount('1000001', YEAR)
    qc.setQueryData(key, 3)

    invalidateBunkingQueries(qc)

    expect(qc.getQueryState(key)?.isInvalidated).toBe(false)
  })
})

describe('invalidateAfterLineageEdit', () => {
  it('drops everything: the explorer, the link map, the sync audit and every number made from links', () => {
    const qc = new QueryClient()
    const keys: Array<readonly unknown[]> = [
      queryKeys.lineageExplorer(),
      queryKeys.sessionLineages(),
      queryKeys.sessionLineageAudit(),
      queryKeys.metricsRoot(),
      queryKeys.bunksForSession('1000001', SESSION_CM_ID, ['ag-1'], YEAR),
    ]
    for (const key of keys) qc.setQueryData(key, {})
    invalidateAfterLineageEdit(qc)
    for (const key of keys) expect(qc.getQueryState(key)?.isInvalidated).toBe(true)
  })
})

describe('Compare Scenarios', () => {
  const scores = queryKeys.scenarioValidation('scn-1', SESSION_CM_ID, YEAR)

  // Every writer of a scenario's cabins calls this: a camper move, Optimize and Clear.
  it('reads the plan, its scores and the cabins in the camper window again after the plan changes', () => {
    const qc = new QueryClient()
    const keys: Array<readonly unknown[]> = [
      queryKeys.draftAssignments('scn-1', SESSION_CM_ID, YEAR),
      scores,
      queryKeys.cohortBunkAssignments('scn-1', SESSION_CM_ID, YEAR, [1, 2]),
    ]
    for (const key of keys) qc.setQueryData(key, {})
    invalidateAssignmentDerivedQueries(qc)
    for (const key of keys) {
      expect(qc.getQueryState(key)?.isInvalidated, String(key[0])).toBe(true)
    }
  })

  it('reads the scores again after a request is approved, declined, merged or split', () => {
    const qc = new QueryClient()
    qc.setQueryData(scores, {})
    invalidateRequestQueries(qc)
    expect(qc.getQueryState(scores)?.isInvalidated).toBe(true)
  })
})
