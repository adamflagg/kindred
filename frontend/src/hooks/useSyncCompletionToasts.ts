import { useEffect, useRef } from 'react'
import toast from '../kit/toast'
import { useSyncStatusAPI, type SyncStatus, type SyncStatusResponse } from './useSyncStatusAPI'
import { SYNC_TYPES } from '../components/admin/syncTypes'
import { invalidateSyncData } from '../utils/queryClient'
import { formatStatsText, personsSubEntityLines } from '../utils/syncStatsText'

// Every job with a card, by the card's name. A job absent from this map gets no completion toast
// and no invalidateSyncData() call on completion, so useSyncCompletionToasts.test.ts compares its
// keys against the backend's own statusSyncTypes() (pocketbase/sync/api.go, kindred#2593).
export const SYNC_DISPLAY_NAMES: Record<string, string> = Object.fromEntries(
  SYNC_TYPES.map((type) => [type.id, type.name])
)

// formatStatsText moved to utils/syncStatsText.ts so the Sync card can share it without
// importing this hook; re-exported here for its existing callers and tests.
export { formatStatsText }

// Track previous statuses to detect transitions
type PreviousStatuses = Record<string, string>

/**
 * Hook that monitors sync status polling and fires toasts when syncs complete.
 * Detects transitions from 'running' -> 'success' or 'running' -> 'failed'.
 *
 * `viewedYear` is the season Manage > Sync shows. When it is a synced season the per-job
 * statuses are that season's own (`?year=`), so the prior season's nightly run never stands in
 * for the primary's on a card; any other year reads the payload as it always has.
 */
export function useSyncCompletionToasts(
  viewedYear?: number
): SyncStatusResponse | null | undefined {
  const { data: seasons } = useSyncStatusAPI()
  const year =
    viewedYear !== undefined && seasons?._synced_years?.includes(viewedYear)
      ? viewedYear
      : undefined
  const { data: syncStatus, isPlaceholderData } = useSyncStatusAPI({ year })
  const previousStatuses = useRef<PreviousStatuses>({})
  const previousYear = useRef(year)

  useEffect(() => {
    // While a newly viewed season loads, the payload is still the previous season's
    // (placeholder data): not this season's statuses, so not its baseline either.
    if (!syncStatus || isPlaceholderData) return
    // A different season's statuses are not transitions of the ones before: start over.
    if (previousYear.current !== year) {
      previousYear.current = year
      previousStatuses.current = {}
    }

    // Check each sync type for status transitions
    const syncTypes = Object.keys(SYNC_DISPLAY_NAMES)

    for (const syncType of syncTypes) {
      const status = syncStatus[syncType as keyof SyncStatusResponse] as SyncStatus | undefined
      if (!status) continue

      const prevStatus = previousStatuses.current[syncType]
      const currentStatus = status.status

      // Detect completion: was running, now success or failed
      if (prevStatus === 'running' && (currentStatus === 'success' || currentStatus === 'failed')) {
        // Invalidate all sync-related caches to ensure fresh data. Naming the job lets the
        // server keep caches this job never writes (kindred#2803).
        invalidateSyncData(syncType)

        // A run the hourly schedule started toasts nothing (#3281): sessions, attendees, persons
        // and assignments run every hour, and a toast for each would pop all day. The card still
        // shows the run; the invalidation above still happens.
        if (status.trigger === 'hourly') {
          previousStatuses.current[syncType] = currentStatus
          continue
        }

        const displayName = SYNC_DISPLAY_NAMES[syncType]
        const summary = status.summary

        if (currentStatus === 'failed') {
          // Error toast
          const errorMsg = status.error ?? 'Unknown error'
          toast(`${displayName} sync failed: ${errorMsg}`, {
            icon: '❌',
            duration: 8000,
            className: 'toast-lodge toast-lodge-error',
            style: {
              borderLeft: '4px solid hsl(0, 72%, 51%)',
            },
          })
        } else if (summary) {
          // Success toast with stats
          let statsText: string

          // A persons run reports its other writes as sub-entities (households, retired
          // households, household links, attendee links, aid adults): one line each, after
          // the persons' own counts, so a run that changed only links still says so (#3197).
          if (syncType === 'persons' && summary.sub_stats) {
            const statsParts: string[] = []
            const personsText = formatStatsText(summary, 'Persons')
            if (personsText) statsParts.push(personsText)
            statsParts.push(...personsSubEntityLines(summary.sub_stats, { includeSkipped: true }))

            statsText = statsParts.length > 0 ? statsParts.join('\n') : 'no changes'
          } else {
            // Standard stats formatting for other syncs -- including camper_transportation
            // and staff_applications, kindred#2356's reason for routing this through the
            // same formatStatsText the persons/households branch above uses rather than a
            // second hand-copied field list that could re-diverge on the next counter added.
            // No label (''): the outer toast message already prefixes displayName.
            const text = formatStatsText(summary, '')
            statsText = text || 'no changes'
          }

          // A persons sub-entity's errors are in no persons count (persons.go GetStats) but are
          // named in the toast text above, so they must also make it an issues toast.
          const hasErrors =
            summary.errors > 0 ||
            (syncType === 'persons' &&
              Object.values(summary.sub_stats ?? {}).some((sub) => sub.errors > 0))

          if (hasErrors) {
            toast(`${displayName} completed with issues: ${statsText}`, {
              icon: '⚠️',
              duration: 6000,
              className: 'toast-lodge toast-lodge-error',
              style: {
                borderLeft: '4px solid hsl(0, 72%, 51%)',
              },
            })
          } else {
            toast.success(`${displayName} complete: ${statsText}`, {
              duration: 5000,
            })
          }
        } else {
          // Success but no summary
          toast.success(`${displayName} sync complete`, {
            duration: 4000,
          })
        }
      }

      // Update previous status
      previousStatuses.current[syncType] = currentStatus
    }
  }, [syncStatus, isPlaceholderData, year])

  return syncStatus
}
