import { useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { SyncStatus } from '../useSyncStatusAPI'
import { invalidateRequestQueries, queryKeys } from '../../utils/queryKeys'

/**
 * Reads the requests again once an uploaded CSV has been processed: the open board's "What's new",
 * the Requests tab, an open merged row's sources, campers' own answers and the Sessions page's
 * "N review" number. The top bar calls it, because a CSV is uploaded from there with any page open,
 * and nothing else tells a page when its answers are in.
 *
 * The job's end is the signal, not the run's record: that is written first, and its rows after it.
 */
export function useRefreshWhenRequestsRead(processRequests: SyncStatus | undefined): void {
  const queryClient = useQueryClient()
  const processing = processRequests?.status === 'running'
  const wasProcessing = useRef(false)
  useEffect(() => {
    if (wasProcessing.current && !processing) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.lastUploadSummaryPrefix() })
      void queryClient.invalidateQueries({ queryKey: queryKeys.sessionUploadChangesPrefix() })
      void queryClient.invalidateQueries({
        queryKey: queryKeys.originalBunkRequestsByRequesterPrefix(),
      })
      invalidateRequestQueries(queryClient, { includeSourceLinks: true })
    }
    wasProcessing.current = processing
  }, [processing, queryClient])
}
