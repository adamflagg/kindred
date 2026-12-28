/**
 * The minute clock the "Enrollments synced …" chip ages by, and the one re-read of a sync status that has
 * gone stale in the cache (components/metrics/AnalyticsFreshness.tsx, components/SummerFreshness.tsx).
 */
import { useEffect, useState } from 'react'
import { freshnessRun, parseSyncTime } from '../utils/syncFreshness'
import type { SyncStatusResponse } from './useSyncStatusAPI'
import { useViewedSeasonSyncStatus } from './useViewedSeasonSyncStatus'

const MINUTE_MS = 60_000

/** The time, re-read every minute. */
export function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => {
      setNow(Date.now())
    }, MINUTE_MS)
    return () => {
      clearInterval(id)
    }
  }, [])
  return now
}

/** Past this age a known sync is old enough that the status in the cache may simply have missed one. */
const STALE_REFETCH_AFTER_MS = 65 * MINUTE_MS

/** The run time already re-read for, per job and season: one refetch per stale run time, however many callers. */
const refetchedFor = new Map<string, string>()

/** Tests only. */
export function forgetStaleRefetches(): void {
  refetchedFor.clear()
}

/**
 * Row 1 of the #3283 scan: a tab left open reads amber off a status the cache never refreshed (the
 * staleTime stays as the owner ruled on 10-01, and window focus does not refetch). On the minute tick,
 * when the latest known run is more than 65 minutes old, re-read the viewed season's status ONCE for that
 * run. It is dated by the latest finished run, not by `at` (the last success): after a failed run the
 * success time never moves, so a guard on it would pin the tab and the next good run would never reach
 * it. If no run has happened since, the time does not change, so the amber stands and nothing polls.
 *
 * `job` is the hourly job the caller's line dates by: Analytics' enrollments, or Summer's assignments.
 */
export function useStaleSyncRefetch(
  year: number,
  at: string | null,
  now: number,
  job: 'attendees' | 'bunk_assignments' = 'attendees'
): void {
  const season = useViewedSeasonSyncStatus(year)
  const refetch = season.kind === 'synced' ? season.refetch : null
  const scoped = season.kind === 'synced' ? (season.scoped as Partial<SyncStatusResponse>) : null
  const lastRun = freshnessRun(scoped?.[job])?.end_time ?? at
  const key = `${job}:${year}`
  useEffect(() => {
    if (lastRun == null || refetch == null || refetchedFor.get(key) === lastRun) return
    if (now - parseSyncTime(lastRun) <= STALE_REFETCH_AFTER_MS) return
    refetchedFor.set(key, lastRun)
    refetch()
  }, [key, lastRun, now, refetch])
}
