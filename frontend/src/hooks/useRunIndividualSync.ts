import { useMutation, useQueryClient } from '@tanstack/react-query'
import { pb } from '../lib/pocketbase'
import { queryKeys } from '../utils/queryKeys'
import toast from '../kit/toast'
import { hasManualTrigger, SYNC_TYPES } from '../components/admin/syncTypes'
import { extractErrorMessage, SYNC_STARTED_TOAST_OPTIONS } from './createSyncMutation'
import { seasonToSync } from '../utils/syncSeason'

/** The jobs that can be run on their own, and what a message calls each: its card's name. */
export const SYNC_TYPE_NAMES: Record<string, string> = Object.fromEntries(
  SYNC_TYPES.filter(hasManualTrigger).map((type) => [type.id, type.name])
)

// Convert sync type ID to API endpoint (snake_case -> kebab-case)
const toEndpoint = (syncType: string): string => syncType.replace(/_/g, '-')

export interface IndividualSyncOptions {
  syncType: string
  /** The season on screen. Sent only when it is not the primary (see seasonToSync). */
  year?: number | undefined
}

export function useRunIndividualSync() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({ syncType, year }: IndividualSyncOptions) => {
      // Validate sync type exists
      if (!SYNC_TYPE_NAMES[syncType]) {
        throw new Error(`Unknown sync type: ${syncType}`)
      }

      const season = seasonToSync(queryClient, year)
      const query = season === undefined ? '' : `?year=${String(season)}`
      const response = await pb.send(`/api/custom/sync/${toEndpoint(syncType)}${query}`, {
        method: 'POST',
      })

      return response
    },
    // Note: No onMutate toast - the API responds within ~100ms with status: "started"
    // which triggers the onSuccess toast. Having both is redundant.
    onSuccess: (data, { syncType }) => {
      const displayName = SYNC_TYPE_NAMES[syncType] ?? syncType

      // The Go API runs syncs in background goroutines and returns immediately
      // with status: "started". Actual completion comes via status polling.
      // Only show "started" confirmation here - completion toasts come from status updates.

      // Check if response indicates queued (sync is busy)
      if (data?.status === 'queued') {
        toast(`${displayName} sync queued (position ${data?.position ?? '?'})`, {
          icon: '📋',
          duration: 4000,
          className: 'toast-lodge toast-lodge-info',
          style: {
            borderLeft: '4px solid hsl(42, 92%, 62%)',
          },
        })
      } else if (data?.message?.includes('response delayed')) {
        // Check if response indicates delayed start (rate limiting)
        toast(
          `${displayName} sync is starting - this may take a few moments due to API rate limits`,
          {
            icon: '⏳',
            duration: 6000,
            className: 'toast-lodge toast-lodge-info',
            style: {
              borderLeft: '4px solid hsl(42, 92%, 62%)',
            },
          }
        )
      } else if (data?.status === 'started') {
        // Async sync started - show confirmation (not completion)
        toast(`${displayName} sync started`, SYNC_STARTED_TOAST_OPTIONS)
      } else if (data?.stats || data?.created !== undefined) {
        // Synchronous response with actual stats (some endpoints may return this)
        const stats = data?.stats ?? data
        const created = stats?.created ?? 0
        const updated = stats?.updated ?? 0
        const skipped = stats?.skipped ?? 0
        const errors = stats?.errors ?? 0

        // Build a meaningful message based on what happened
        const parts: string[] = []
        if (created > 0) parts.push(`${created} created`)
        if (updated > 0) parts.push(`${updated} updated`)
        if (skipped > 0) parts.push(`${skipped} skipped`)
        if (errors > 0) parts.push(`${errors} errors`)

        const statsText = parts.length > 0 ? parts.join(', ') : 'no changes'
        const hasErrors = errors > 0

        if (hasErrors) {
          toast(`${displayName} completed with errors: ${statsText}`, {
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
      }

      // Invalidate sync status to show it's running
      void queryClient.invalidateQueries({ queryKey: queryKeys.syncStatus() })
    },
    onError: (error, { syncType }) => {
      const displayName = SYNC_TYPE_NAMES[syncType] ?? syncType
      let errorMessage = extractErrorMessage(error)

      // Handle specific error cases
      if (errorMessage.includes('Gateway timeout')) {
        errorMessage = `${displayName} sync is taking longer than expected. Check the status in a moment.`
      } else if (errorMessage.includes('rate limit') || errorMessage.includes('429')) {
        errorMessage = `API rate limit reached. Please wait a moment before trying ${displayName} sync again.`
      } else if (errorMessage.includes('already in progress')) {
        errorMessage = `${displayName} sync is already running.`
      }

      toast.error(errorMessage)
    },
  })
}
