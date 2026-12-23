/**
 * The Jotform admin's reads and writes (kindred#2759). Queries inherit the app
 * cache defaults; freshness after a write comes from explicit invalidation —
 * the admin queue AND the weekend roster, whose bunking_request a staff link
 * moves (the server clears its own year cache on the same write).
 */
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import toast from '../kit/toast'

import {
  fetchJotformForms,
  fetchJotformQueue,
  fetchJotformWeekendQueue,
  ignoreJotformSubmission,
  linkJotformSubmission,
  linkJotformWriteIn,
  saveJotformForm,
  unlinkJotformSubmission,
} from '../services/jotformApi'
import type {
  JotformActionOutcome,
  JotformFormWriteBody,
  JotformQueue,
  JotformQueueEntry,
} from '../types/jotform'
import { invalidateJotformQueries, queryKeys } from '../utils/queryKeys'
import { useApiWithAuth } from './useApiWithAuth'
import { useRunIndividualSync } from './useRunIndividualSync'
import { orchestratorRunInFlight, type SyncSequenceOutcome } from './useSyncSequenceRun'
import { useSyncStatusAPI, type SyncStatus, type SyncStatusResponse } from './useSyncStatusAPI'

/** The Go sync job that pulls every enabled Jotform form. */
export const JOTFORM_SYNC_ID = 'jotform_submissions'

/** Stop watching a pull that never reports finishing (queued behind a long run, say). */
const PULL_WATCH_LIMIT_MS = 10 * 60 * 1000

export type JotformAction =
  | { kind: 'link'; submissionId: string; personCmId: number }
  | { kind: 'ignore' | 'unlink'; submissionId: string }
  | { kind: 'write_in'; submissionId: string; unitId: string; occupantName: string }

// Shared with the board's write-in picker (`useUnitAvailability`), so it
// lives beside `invalidateLodgingRegistryQueries`.
export { invalidateJotformQueries }

export function useJotformForms(year: number) {
  const { fetchWithAuth } = useApiWithAuth()
  return useQuery({
    queryKey: queryKeys.jotformForms(year),
    enabled: year > 0,
    queryFn: () => fetchJotformForms(fetchWithAuth, year),
  })
}

/**
 * `enabled` lets a surface that only sometimes needs the queue -- the board's
 * write-in picker, for a `bunking.manage` caller on an adult weekend -- skip
 * the read entirely otherwise.
 */
export function useJotformQueue(year: number, enabled = true) {
  const { fetchWithAuth } = useApiWithAuth()
  return useQuery({
    queryKey: queryKeys.jotformQueue(year),
    enabled: enabled && year > 0,
    queryFn: () => fetchJotformQueue(fetchWithAuth, year),
  })
}

/**
 * One adult weekend's queue for its Requests tab (kindred#2828 ruling
 * 2026-09-25), read in the scenario being viewed. The page reads it for the
 * tab's count and the tab for its lists: one cache entry serves both. Inherits
 * the app cache defaults; every Jotform write and write-in writer invalidates
 * it by the Jotform prefix.
 */
export function useJotformWeekendQueue(
  year: number,
  sessionCmId: number,
  scenario: string,
  enabled = true
) {
  const { fetchWithAuth } = useApiWithAuth()
  return useQuery({
    queryKey: queryKeys.jotformWeekendQueue(year, sessionCmId, scenario),
    enabled: enabled && year > 0 && sessionCmId > 0,
    queryFn: () => fetchJotformWeekendQueue(fetchWithAuth, year, sessionCmId, scenario),
  })
}

export function useSaveJotformForm(year: number) {
  const { fetchWithAuth } = useApiWithAuth()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ sessionCmId, body }: { sessionCmId: number; body: JotformFormWriteBody }) =>
      saveJotformForm(fetchWithAuth, year, sessionCmId, body),
    onSuccess: (row) => {
      invalidateJotformQueries(queryClient)
      toast.success(`${row.session_name} form saved`)
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : 'Failed to save the Jotform form')
    },
  })
}

export type { JotformActionOutcome }

const LISTS = ['unmatched', 'resolved', 'cancelled', 'write_ins'] as const

/**
 * The queue as it will read once `action` lands on `submissionIds`: each
 * filing leaves whichever list holds it and joins the one the action puts it
 * in, as the server's next read will (kindred#2839 follow-up). A read that
 * does not hold the filing -- another weekend's -- comes back unchanged.
 * Suggestions and pre-selections are left for the refetch to fill in.
 */
export function queueAfterAction(
  queue: JotformQueue,
  action: JotformAction,
  submissionIds: readonly string[]
): JotformQueue {
  const moving = new Set(submissionIds)
  const found: JotformQueueEntry[] = []
  const next: JotformQueue = { ...queue }
  for (const list of LISTS) {
    const rows = queue[list] ?? []
    if (!rows.some((row) => moving.has(row.submission_id))) continue
    next[list] = rows.filter((row) => {
      if (!moving.has(row.submission_id)) return true
      found.push(row)
      return false
    })
  }
  if (found.length === 0) return queue
  const cleared = {
    person_cm_id: 0,
    guest_name: '',
    registration_status: '',
    write_in_name: '',
    write_in_unit: '',
    write_in_placed: null,
    suggestions: [],
    write_in_suggestion: '',
  }
  let list: (typeof LISTS)[number]
  let moved: (row: JotformQueueEntry) => JotformQueueEntry
  if (action.kind === 'link') {
    const guest = (queue.guests ?? []).find((g) => g.person_cm_id === action.personCmId)
    list = 'resolved'
    moved = (row) => ({
      ...row,
      ...cleared,
      match_status: 'staff',
      person_cm_id: action.personCmId,
      guest_name: guest?.display_name ?? '',
    })
  } else if (action.kind === 'ignore') {
    list = 'resolved'
    moved = (row) => ({ ...row, ...cleared, match_status: 'ignored' })
  } else if (action.kind === 'write_in') {
    const option = (queue.write_in_options ?? []).find(
      (o) => o.unit_id === action.unitId && o.occupant_name === action.occupantName
    )
    list = 'write_ins'
    moved = (row) => ({
      ...row,
      ...cleared,
      match_status: 'write_in',
      write_in_name: action.occupantName,
      write_in_unit: option?.unit_name ?? '',
      // Placed in a scope whose own write-ins hold it -- the link stamps every
      // copy -- and not in a cached scenario without it; the year-wide read
      // views no scenario.
      write_in_placed: queue.session_cm_id != null ? option !== undefined : null,
    })
  } else {
    list = 'unmatched'
    moved = (row) => ({
      ...row,
      ...cleared,
      match_status: 'unmatched',
      name_tiers: row.name_tiers ?? [],
    })
  }
  next[list] = [...(next[list] ?? []), ...found.map(moved)]
  return next
}

/** Every staff action on a filing, so one can tell whether another is in flight. */
const JOTFORM_ACTION = ['jotform', 'submission-action'] as const

/** Every cached queue: each scenario's Requests tab, and the year's queue. */
const QUEUE_READS = {
  predicate: (query: { queryKey: readonly unknown[] }) =>
    query.queryKey[0] === 'jotform' &&
    (query.queryKey[1] === 'queue' || query.queryKey[1] === 'weekend-queue'),
}

/**
 * `onDone` hears what each action did -- the same filer's other filings it
 * also moved, or null (kindred#2839 follow-up) -- so the tab can say so. It is
 * the hook's own callback, not `mutate`'s: the row that was clicked leaves
 * the list at once, and a per-call callback would go with it.
 *
 * Optimistic (kindred#2839 follow-up, "unlink feels slow"): the clicked
 * filing moves in every cached queue before the POST, the filer's other
 * filings the server names follow on its answer, and a refused action puts
 * every cached queue back. The Jotform reads, roster and previews are then
 * invalidated as before, and the refetch is what the tab settles on.
 *
 * Only the LAST action in flight refetches or rolls back. Each row has its
 * own mutation, so staff can act on a second row before the first answers;
 * the first answer's refetch would otherwise read the queue before the second
 * POST landed and put that row back, live, to be acted on twice -- and a
 * rollback would undo the other row's move with its own snapshot.
 */
export function useJotformSubmissionAction(onDone?: (outcome: JotformActionOutcome) => void) {
  const { fetchWithAuth } = useApiWithAuth()
  const queryClient = useQueryClient()
  // This action is still counted while its own callbacks run.
  const lastInFlight = () => queryClient.isMutating({ mutationKey: JOTFORM_ACTION }) <= 1
  const move = (action: JotformAction, submissionIds: readonly string[]) => {
    queryClient.setQueriesData<JotformQueue>(QUEUE_READS, (queue) =>
      queue === undefined ? queue : queueAfterAction(queue, action, submissionIds)
    )
  }
  return useMutation({
    mutationKey: JOTFORM_ACTION,
    mutationFn: (action: JotformAction) => {
      if (action.kind === 'link')
        return linkJotformSubmission(fetchWithAuth, action.submissionId, action.personCmId)
      if (action.kind === 'ignore')
        return ignoreJotformSubmission(fetchWithAuth, action.submissionId)
      if (action.kind === 'write_in')
        return linkJotformWriteIn(
          fetchWithAuth,
          action.submissionId,
          action.unitId,
          action.occupantName
        )
      return unlinkJotformSubmission(fetchWithAuth, action.submissionId)
    },
    onMutate: async (action) => {
      // A refetch already in flight would land over the move with the old answer.
      await queryClient.cancelQueries(QUEUE_READS)
      const before = queryClient.getQueriesData<JotformQueue>(QUEUE_READS)
      move(action, [action.submissionId])
      return { before }
    },
    onSuccess: (outcome, action) => {
      const also = (outcome?.also ?? []).map((filing) => filing.submission_id)
      if (also.length > 0) move(action, also)
      if (lastInFlight()) invalidateJotformQueries(queryClient)
      onDone?.(outcome)
    },
    onError: (error, _action, context) => {
      // With another action in flight, its settling refetch restores this row.
      if (lastInFlight()) {
        for (const [key, queue] of context?.before ?? []) queryClient.setQueryData(key, queue)
        invalidateJotformQueries(queryClient)
      }
      toast.error(
        error instanceof Error ? error.message : 'Failed to update the Jotform submission'
      )
    },
  })
}

/** A pull being watched: its season, and the job's end_time when it started. */
interface JotformPullWatch {
  year: number | undefined
  since: string
}
const PULL_WATCH_KEY = queryKeys.jotformPullWatch()

/** Is `job` a run of `year`? The primary season's runs carry no year, and neither does its caller. */
function isRunOfSeason(
  status: SyncStatusResponse | null | undefined,
  job: SyncStatus,
  year: number | undefined
): boolean {
  const primary = status?._configured_year
  if (primary === undefined) return true
  // 0 is the primary's too.
  const runYear = job.year === undefined || job.year === 0 ? primary : job.year
  return runYear === (year ?? primary)
}

/**
 * The job's end_time as of NOW, '' when it has never ended, null when it can't
 * be read. Not the cached one: nothing polls at rest, so the cache can predate
 * the nightly pull, whose moved end_time would then pass for this run's.
 */
async function readPullBaseline(queryClient: QueryClient): Promise<string | null> {
  const queryKey = queryKeys.syncStatus()
  // A read already under way was asked for before the press.
  await queryClient.cancelQueries({ queryKey })
  const before = queryClient.getQueryState(queryKey)?.dataUpdateCount ?? 0
  // Resolves on a failed read too, hence the count (as useSyncSequenceRun does).
  await queryClient.invalidateQueries({ queryKey })
  const read = queryClient.getQueryState<SyncStatusResponse | null>(queryKey)
  if (!read?.data || read.dataUpdateCount === before) return null
  return read.data.jotform_submissions.end_time ?? ''
}

/**
 * Start the Jotform pull the way the Sync tab starts a job (the individual-sync
 * route), then watch the job's status and refresh the Jotform tab when THAT
 * run finishes (kindred#2828). The job runs in the background, so a refresh on
 * the POST's return would show nothing new, and the Sync tab's own completion
 * watcher is not mounted here.
 *
 * "That run" is told apart by its end time: the pull is over once the job is
 * not running and reports an end other than the one it had when staff pressed.
 *
 * `year` is the season the tab shows: after the Oct 15 rollover the October
 * adult weekends are the prior season, and Pull now must pull its forms.
 *
 * `onFinish` is for a caller that announces the end (the weekend header's
 * Refresh Jotform, kindred#3666). It hears `failed` when any form failed;
 * every other form's submissions were still stored, so both ends refresh the
 * screen. Such a caller's watch outlives it: the button unmounts when staff
 * leave the weekend, the pull takes seconds, and the run they started must
 * still end in a refreshed board when they come back. It also picks up a pull
 * someone else has running, of its own season and not the nightly's.
 */
export function useJotformPull(
  year?: number,
  { onFinish }: { onFinish?: (outcome: SyncSequenceOutcome, year?: number) => void } = {}
) {
  const runSync = useRunIndividualSync()
  const queryClient = useQueryClient()
  const announces = onFinish !== undefined
  // The run being watched; null when none is (before any, once one finished,
  // or once a watch timed out).
  const [watch, setWatch] = useState<JotformPullWatch | null>(() =>
    announces ? (queryClient.getQueryData<JotformPullWatch>(PULL_WATCH_KEY) ?? null) : null
  )
  const keepWatch = useCallback(
    (next: JotformPullWatch | null) => {
      // The cache as well as state: a press can resolve after the button is gone.
      if (announces && next !== null) queryClient.setQueryData(PULL_WATCH_KEY, next)
      if (announces && next === null) queryClient.removeQueries({ queryKey: PULL_WATCH_KEY })
      setWatch(next)
    },
    [announces, queryClient]
  )
  // From the press until the POST answers, the status read below included.
  const [starting, setStarting] = useState(false)
  const { data: status } = useSyncStatusAPI({ forcePolling: watch !== null })
  const job = status?.jotform_submissions
  const endTime = job?.end_time ?? ''
  const active = job?.status === 'running' || job?.status === 'pending'
  // No end at all is a server that lost the run (a restart leaves the job
  // idle): over, whatever season it was, and nothing to announce.
  const finished =
    watch !== null &&
    job !== undefined &&
    !active &&
    endTime !== watch.since &&
    (endTime === '' || isRunOfSeason(status, job, watch.year))
  const watching = watch !== null && !finished
  const outcome: SyncSequenceOutcome | null =
    endTime === '' ? null : job?.status === 'failed' ? 'failed' : 'success'

  if (
    announces &&
    watch === null &&
    !starting &&
    job?.status === 'running' &&
    !orchestratorRunInFlight(status) &&
    isRunOfSeason(status, job, year)
  ) {
    setWatch({ year, since: endTime })
  }

  const onFinishRef = useRef(onFinish)
  useEffect(() => {
    onFinishRef.current = onFinish
  }, [onFinish])

  // The watch already ended here, so a replayed effect can't announce it twice.
  const endedRef = useRef<JotformPullWatch | null>(null)
  useEffect(() => {
    if (!finished || endedRef.current === watch) return
    endedRef.current = watch
    invalidateJotformQueries(queryClient)
    if (outcome !== null) onFinishRef.current?.(outcome, watch.year)
    // Drop the watch, and with it forcePolling: useSyncStatusAPI leaves turning
    // it off to the caller, and left on it polls every 3 s while the tab is open.
    keepWatch(null)
  }, [finished, outcome, watch, queryClient, keepWatch])

  useEffect(() => {
    if (!watching) return
    const timer = setTimeout(() => {
      keepWatch(null)
    }, PULL_WATCH_LIMIT_MS)
    return () => {
      clearTimeout(timer)
    }
  }, [watching, keepWatch])

  const { mutateAsync } = runSync
  const pull = useCallback(async () => {
    setStarting(true)
    try {
      const since = await readPullBaseline(queryClient)
      if (since === null) {
        toast.error("The Jotform pull didn't start. Try again in a moment.")
        return
      }
      await mutateAsync({ syncType: JOTFORM_SYNC_ID, year })
      keepWatch({ year, since })
    } catch {
      // Refused (already running, say): useRunIndividualSync has toasted why.
    } finally {
      setStarting(false)
    }
  }, [mutateAsync, queryClient, year, keepWatch])

  return { pull, isPulling: starting || watching }
}
