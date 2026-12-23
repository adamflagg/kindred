/**
 * The Jotform admin's reads and writes (kindred#2759). Queries inherit the app
 * cache defaults; freshness after a write comes from explicit invalidation —
 * the admin queue AND the weekend roster, whose bunking_request a staff link
 * moves (the server clears its own year cache on the same write).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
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
import type { SyncSequenceOutcome } from './useSyncSequenceRun'
import { useSyncStatusAPI, type SyncStatusResponse } from './useSyncStatusAPI'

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
 * screen. Such a caller also picks up a pull already running, as Refresh
 * Housing does: the button unmounts when staff leave the weekend, and the run
 * they started must still end in a refreshed board when they come back.
 */
export function useJotformPull(
  year?: number,
  { onFinish }: { onFinish?: (outcome: SyncSequenceOutcome) => void } = {}
) {
  const runSync = useRunIndividualSync()
  const queryClient = useQueryClient()
  // The job's end_time when this pull started; null when no pull is being
  // watched (before any, once one finished, or once a watch timed out).
  const [since, setSince] = useState<string | null>(null)
  // From the press until the POST answers, the status read below included.
  const [starting, setStarting] = useState(false)
  const { data: status } = useSyncStatusAPI({ forcePolling: since !== null })
  const job = status?.jotform_submissions
  const active = job?.status === 'running' || job?.status === 'pending'
  const finished = since !== null && job !== undefined && !active && (job.end_time ?? '') !== since
  const watching = since !== null && !finished
  // How it ended; null when the server lost the run (a restart leaves the job
  // idle with no end), which is nothing to announce.
  const outcome: SyncSequenceOutcome | null =
    (job?.end_time ?? '') === '' ? null : job?.status === 'failed' ? 'failed' : 'success'

  if (onFinish !== undefined && since === null && !starting && active) {
    setSince(job.end_time ?? '')
  }

  const onFinishRef = useRef(onFinish)
  useEffect(() => {
    onFinishRef.current = onFinish
  }, [onFinish])

  useEffect(() => {
    if (!finished) return
    invalidateJotformQueries(queryClient)
    if (outcome !== null) onFinishRef.current?.(outcome)
    // Drop the watch, and with it forcePolling: useSyncStatusAPI leaves turning
    // it off to the caller, and left on it polls every 3 s while the tab is open.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- ending the watch the fetched status just reported finished; forcePolling reads it on the next render.
    setSince(null)
  }, [finished, outcome, queryClient])

  useEffect(() => {
    if (!watching) return
    const timer = setTimeout(() => {
      setSince(null)
    }, PULL_WATCH_LIMIT_MS)
    return () => {
      clearTimeout(timer)
    }
  }, [watching])

  const { mutateAsync } = runSync
  const pull = useCallback(async () => {
    setStarting(true)
    try {
      // The baseline is read NOW, not off the cache: nothing polls at rest, so
      // the cached status can predate the nightly pull, whose moved end_time
      // would then read as this one finishing.
      await queryClient.invalidateQueries({ queryKey: queryKeys.syncStatus() })
      const latest = queryClient.getQueryData<SyncStatusResponse | null>(
        queryKeys.syncStatus()
      )?.jotform_submissions
      await mutateAsync({ syncType: JOTFORM_SYNC_ID, year })
      setSince(latest?.end_time ?? '')
    } catch {
      // Refused (already running, say): useRunIndividualSync has toasted why.
    } finally {
      setStarting(false)
    }
  }, [mutateAsync, queryClient, year])

  return { pull, isPulling: starting || watching }
}
