import { partialMatchKey, QueryClient } from '@tanstack/react-query'
import { pb } from '../lib/pocketbase'
import { viewAsHeaders } from '../auth/viewAs'
import { goToLogin } from './loginRedirect'
import { invalidateRequestQueries, queryKeys } from './queryKeys'
import { retryRead } from './queryRetry'

// Clean up legacy localStorage persistence (removed in this version)
localStorage.removeItem('bunking-query-cache')

// Create query client with simplified caching strategy.
// Most data uses these 30/60 min defaults. Some user-editable data overrides at
// query level via `userDataOptions` — but that is a deliberate choice, not the
// expected one: a surface whose writes all go through this app should inherit
// these defaults and invalidate on mutation instead. See `frontend/CLAUDE.md`.
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Simple defaults - most camp data changes infrequently
      staleTime: 30 * 60 * 1000, // 30 minutes
      gcTime: 60 * 60 * 1000, // 60 minutes (cache retention)

      // Don't refetch on window focus for static data
      refetchOnWindowFocus: false,

      // Don't refetch on reconnect
      refetchOnReconnect: false,

      // One quiet second try, only when the connection drops or the server is briefly away
      retry: retryRead,
      retryDelay: 1000,
    },
    mutations: {
      // Global error handler for mutations
      onError: (error) => {
        // Handle 401 errors (PocketBase v0.23+ uses status at top level). lib/pocketbase.ts and
        // useApiWithAuth have cleared the refused token by now: one still here was signed in
        // since, in another tab, and stays.
        const httpError = error as { status?: number } | null
        if (httpError?.status === 401 && !pb.authStore.token) {
          pb.authStore.clear()
          goToLogin()
        }
      },
    },
  },
})

/**
 * Ask the API to clear its server-side caches. The route requires `registration.manage`
 * or admin (it used to be unauthenticated), so this sends the PocketBase token like
 * `useApiWithAuth` does. `syncType` names the completed sync so the server clears
 * only what that job could have changed. Never rejects: null when it can't be reached.
 */
const postServerClear = (syncType?: string): Promise<Response | null> => {
  const url = syncType
    ? `/api/metrics/cache/invalidate?sync_type=${encodeURIComponent(syncType)}`
    : '/api/metrics/cache/invalidate'
  const headers: Record<string, string> = { ...viewAsHeaders() }
  if (pb.authStore.token) headers['Authorization'] = `Bearer ${pb.authStore.token}`
  return fetch(url, { method: 'POST', headers, credentials: 'include' }).catch(() => null)
}

/**
 * Clear the server's caches, best effort: a refusal is swallowed because the PocketBase
 * sync orchestrator clears the same caches itself after every job that may have written
 * (a quiet hourly run that wrote nothing skips it, #3197). Never rejects.
 */
export const invalidateServerCaches = async (syncType?: string): Promise<void> => {
  await postServerClear(syncType)
}

// Helper to manually invalidate cache (e.g., after sync)
export const invalidateCache = () => {
  void queryClient.invalidateQueries()
}

/**
 * Refresh Cache: clear the server's caches, then read again what is on screen and drop the
 * rest, so other pages load fresh when opened. The server goes first, or a read would save
 * its old answer again. Answers false, with nothing dropped or read, when the server did not
 * clear; an expired login goes to sign in, as in `useApiWithAuth`. Not `queryClient.clear()`:
 * that drops the open page's reads without telling the page.
 */
export const clearCache = async (): Promise<boolean> => {
  const sentToken = pb.authStore.token
  const answer = await postServerClear()
  if (answer?.status === 401 && (!pb.authStore.token || pb.authStore.token === sentToken)) {
    pb.authStore.clear()
    goToLogin()
  }
  if (!answer?.ok) return false
  // Two are this tab's own notes, not saved reads. Dropping the Jotform pull watch would lose
  // the news that a running pull ended; dropping a scenario's unsaved typing would lose what a
  // message has just told staff they will find again.
  const notes = [queryKeys.jotformPullWatch(), queryKeys.aidScenarioUnsavedPrefix()]
  queryClient.removeQueries({
    predicate: (query) =>
      query.getObserversCount() === 0 &&
      !notes.some((note) => partialMatchKey(query.queryKey, note)),
  })
  // A page still loading began its read before the clear. Silent, so it shows no gap: the
  // read that replaces it starts on the next line.
  void queryClient.cancelQueries(
    { type: 'active', fetchStatus: 'fetching' },
    { silent: true, revert: false }
  )
  void queryClient.invalidateQueries()
  return true
}

/**
 * All query key prefixes that depend on synced CampMinder data.
 * When a sync completes, all queries with these prefixes are invalidated.
 * Add new prefixes here when creating query keys for sync-derived data.
 */
const SYNC_DEPENDENT_PREFIXES = [
  // Sessions (Tier 1)
  'sessions',
  'all-sessions',
  'session',
  'session-stats',
  'session-groups',
  'session-programs',
  // Manage › Registration's list of the season's sessions, and the same rows as its Copy from last year reads them.
  'admin-sessions',
  'populate-sessions',
  // Camperships' session-name picker (useAidSessionNames) reads camp_sessions under this prefix.
  'camp-sessions',
  // Campers (Tier 1)
  'campers',
  'all-campers',
  'camper',
  'enrolled-campers',
  'camper-details',
  'camper-siblings',
  // The camper journey — one server read of enrollments, bunks and cabins
  // since kindred#2776, so a completed sync must refresh it.
  'camper-journey',
  // The camper record's current-year rows (CR #4, kindred#2753) — reads live
  // attendees/bunks, so a completed sync must invalidate it too.
  'camper-current-year-rows',
  // Friend groups: staff's own records, but only campers who are enrolled show in one.
  // 'locked-groups' is also Compare's camper -> group pairs.
  'locked-groups',
  'locked-group-members',
  'locked-group-members-panel',
  // Bunks (Tier 1)
  'bunks',
  'bunk-assignments',
  // Compare Scenarios' CampMinder column, and the two reads that decide who and which sessions it counts.
  'production-assignments',
  'enrolled-attendee-cmids',
  'session-bunk-plan-counts',
  // ...and its scenarios: a sync takes a camper out of a cabin that is gone. Their scores go with the requests below.
  'draft-assignments',
  // The other reads of bunks, bunk plans and assignments that Refresh Bunking refreshes: the graph's cabin names and
  // cabin steps, the All Campers cabin filter, whether a session has an AG tab, the cabins in the cohort window.
  'bunk-names',
  'session-bunks',
  'all-bunks-with-plans',
  'linked-ag-session',
  'cohort-bunk-assignments',
  // Who shares a school, synagogue or town in a session, and who can be picked for a new request: its enrolled campers.
  'camper-cohorts',
  'session-campers',
  // Bunk requests (Tier 2 but sync-dependent). The rest go through invalidateRequestQueries below:
  // listing one here too would start an open list's read over.
  'bunk-request-status',
  // Which CSV upload the session board's "N new" button shows: processing one makes it the newest.
  'lastUploadSummary',
  // That upload's answers: a run is on file before all its rows are, so an early read is short.
  'sessionUploadChanges',
  // Historical (Tier 1)
  'historical-bunking',
  // Staff (Tier 1)
  'bunk-staff',
  // Metrics (Tier 1 — covers retention, registration, velocity, forecast, day1, etc.)
  'metrics',
  // Geographic Data: the towns, schools and synagogues as the sync last named them
  'geo',
  // Sync status
  'sync-status',
  // Weekend lodging (Tier 1) — the lodging ingest writes assignments, requests
  // and registry rows that all three of these read. Omitted until #1965, so a
  // completed sync refreshed nothing it had just written.
  'weekend-sessions',
  'weekend-summary',
  'weekend-roster',
  // The rest of what Refresh Housing refreshes: Weekend Setup's cabins, unresolved names and cabins with no clear
  // weekend, and what a push of write-ins would change.
  'lodging-units',
  'lodging-areas',
  'lodging-aliases',
  'lodging-ingest-issues',
  'session-attribution-queue',
  'session-attribution-conflicts',
  'lodging-roll-forward-preview',
  'push-preview',
  // Household journey: the weekend board's household card reads it, and the
  // lodging ingest writes the cabins it names.
  'household-journey',
  // kindred#2759: a completed Jotform pull changes the admin tab's forms
  // (last pull status, questions) and queue.
  'jotform',
  // Camperships (spec §10): the ledger sync can tick and lock a round (D52) and frees
  // clawed-back money (D54), and the FA-applications sync brings new families, so every
  // aid read refreshes when a sync completes.
  'financial-aid',
  // The session lineage explorer lists CampMinder's sessions, so the sessions sync changes it.
  'lineage',
  // The season's sessions with their fees, and whose fee an AG session or an Adult Reg pays (Manage › Registration).
  'season-facts',
  // The boxes for those sessions' short names, and the amber line on the pages that list one with none.
  'session-names',
  // Who is still enrolled in each session, in the cancellation mode.
  'cancelled-sessions',
] as const

/**
 * Invalidate all sync-related data caches.
 * Call this after sync operations complete to ensure fresh data.
 *
 * `syncType` names the job that completed (kindred#2803). The server uses it to
 * clear its weekend year cache only when that job writes a table the cache
 * reads -- the hourly `bunk_assignments` sync writes none of them, and used to
 * wipe it for every open tab. Omitted, the server clears everything, as before.
 * The browser-side invalidation below is unchanged either way.
 */
export const invalidateSyncData = (syncType?: string) => {
  void invalidateServerCaches(syncType)
  for (const prefix of SYNC_DEPENDENT_PREFIXES) {
    void queryClient.invalidateQueries({ queryKey: [prefix] })
  }
  // Process Requests rewrites the requests, what was merged into what, and reads the answers behind them.
  invalidateRequestQueries(queryClient, { includeSourceLinks: true })
  void queryClient.invalidateQueries({
    queryKey: queryKeys.originalBunkRequestsByRequesterPrefix(),
  })
}
