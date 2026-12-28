import type { QueryClient } from '@tanstack/react-query'
import { queryKeys } from './queryKeys'

/**
 * After a session lineage edit or its Undo: everything. A link moves year-over-year numbers in Analytics, on both boards
 * and in Registration, under many keys, so a list of them would go stale the first time a screen starts to read links.
 * Staff edit links a few times a year, and a read that is on no open screen waits until it is opened.
 */
export function invalidateAfterLineageEdit(qc: QueryClient): void {
  void qc.invalidateQueries()
}

/**
 * Invalidate every cache derived from who is in which cabin. Every writer of a scenario's cabins calls this: a camper
 * move, Optimize and Clear.
 */
export function invalidateAssignmentDerivedQueries(qc: QueryClient): void {
  void qc.invalidateQueries({ queryKey: queryKeys.socialGraphPrefix() })
  void qc.invalidateQueries({ queryKey: queryKeys.bunkSocialGraphPrefix() })
  void qc.invalidateQueries({ queryKey: queryKeys.satisfactionPrefix() })
  // #1607 / #1608 — post-check report must refresh after any assignment change
  // (drag-drop, solver apply/clear). Prefix catches all sessions + scenarios.
  void qc.invalidateQueries({ queryKey: queryKeys.postCheckPrefix() })
  // Compare Scenarios: the scenario's cabins and each side's scores.
  void qc.invalidateQueries({ queryKey: queryKeys.draftAssignmentsPrefix() })
  void qc.invalidateQueries({ queryKey: queryKeys.scenarioValidationPrefix() })
  // The cohort drill-down's inline "5th grade · Bunk 4", read from the open scenario or CampMinder's cabins.
  void qc.invalidateQueries({ queryKey: queryKeys.cohortBunkAssignmentsPrefix() })
}

/**
 * Invalidate everything the SUMMER BOARD reads out of `bunks`, `bunk_plans` and
 * `bunk_assignments` — the tables `GetRefreshBunkingJobs()` rewrites.
 *
 * kindred#2587: `refreshBunkingMutation` had `onError` and nothing else, and
 * `hooks/session/useSessionData.ts` overrides no caching, so `['bunks', …]` and
 * `['campers', …]` inherit the app default 30 minute `staleTime`. React Query
 * will not refetch behind that, and nothing else on the Refresh Bunking path
 * invalidates those keys — so pressing the button updated the database and left
 * the board on pre-refresh data for up to half an hour.
 *
 * ⚠️ THIS MUST BE CALLED AT THE CUTOVER, NOT ON THE MUTATION RESOLVING.
 * `POST /refresh-bunking` returns `200 {"status":"started"}` immediately while
 * `RunSyncSequence` runs in a goroutine for ~4.7 s. An `onSuccess` invalidation
 * fires within milliseconds, refetches the OLD rows and re-marks them fresh for
 * another thirty minutes — strictly worse than the bug. `useSyncSequenceRun` is
 * what says when the chain actually finished.
 *
 * Kept here rather than beside `invalidateLodgingRegistryQueries` in
 * `queryKeys.ts` so it can compose `invalidateAssignmentDerivedQueries` above;
 * that module cannot import this one without a cycle.
 */
export function invalidateBunkingQueries(qc: QueryClient): void {
  // The board's own two read paths. BY PREFIX: a completion handler knows
  // neither the selected session nor its AG children nor the open scenario, so
  // an exact key would match nothing that is cached.
  void qc.invalidateQueries({ queryKey: queryKeys.bunksPrefix() })
  void qc.invalidateQueries({ queryKey: queryKeys.campersPrefix() })
  // The bunk-staff map is keyed on bunk names out of the `bunks` table, which
  // the first job of the chain rewrites.
  void qc.invalidateQueries({ queryKey: queryKeys.bunkStaffPrefix() })
  // The social graph's bunk picker and label fallback (`useBunkNames`), which
  // reads `bunk_plans` then `bunks`. Sweeping the graph's EDGES below without
  // sweeping the names it draws them under would leave the same component half
  // refreshed — the exact half-invalidation this helper exists to prevent.
  void qc.invalidateQueries({ queryKey: queryKeys.bunkNamesPrefix() })
  // The current-year cabins the full camper page, the side panel, both pages'
  // siblings, the All Campers list and Compare Scenarios' CampMinder column
  // each read straight out of `bunk_assignments`.
  void qc.invalidateQueries({ queryKey: queryKeys.enrolledCampersPrefix() })
  void qc.invalidateQueries({ queryKey: queryKeys.camperDetailsPrefix() })
  void qc.invalidateQueries({ queryKey: queryKeys.camperSiblingsPrefix() })
  void qc.invalidateQueries({ queryKey: queryKeys.allCampers() })
  void qc.invalidateQueries({ queryKey: queryKeys.productionAssignmentsPrefix() })
  // The Summer sessions page's camper totals and unassigned chips.
  void qc.invalidateQueries({ queryKey: queryKeys.sessionStatsPrefix() })
  // Check Bunking's impossible requests, made from bunks and bunk plans. Not in
  // `invalidateAssignmentDerivedQueries`: a move on the board doesn't change it.
  void qc.invalidateQueries({ queryKey: queryKeys.preCheckPrefix() })
  // The AG tab's gate: it exists only once the linked AG session has bunk_plans,
  // which the chain's second job is what writes.
  void qc.invalidateQueries({ queryKey: queryKeys.linkedAgSessionPrefix() })
  // Three inline `bunk_plans` readers. A prefix matches from the FIRST
  // element, so none of them is reached by `bunksPrefix()` above however much
  // the names look alike — `['bunks']` does not match `['session-bunks', …]`.
  // The camper table's bunk filter, the social graph's own bunk navigation, and
  // the gate deciding which child sessions are offered at all.
  void qc.invalidateQueries({ queryKey: queryKeys.allBunksWithPlansPrefix() })
  void qc.invalidateQueries({ queryKey: queryKeys.sessionBunksPrefix() })
  void qc.invalidateQueries({ queryKey: queryKeys.sessionBunkPlanCountsPrefix() })
  // Graph borders, satisfaction and the post-check report are all computed from
  // assignments — the same set drag-drop and solver applies already sweep.
  invalidateAssignmentDerivedQueries(qc)
}
