import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useApiWithAuth } from './useApiWithAuth'
import {
  CSV_UPLOAD_PROXIMITY_MS,
  bunkRequestsSyncFromPayload,
  derivePhase,
  fetchLatestDebugRun,
  fetchSyncStatusPayload,
  followQueuedUpload,
  matchingFromPayload,
  readCsvUploadMarker,
  uploadQueuedInPayload,
  type PipelinePhase,
} from '../services/csvPipelineStatus'
import { queryKeys } from '../utils/queryKeys'

const ACTIVE_POLL_MS = 2000
const STALE_TIME_MS = 1500

// Marker is "recent" while it is still within the attribution proximity window.
// Sharing the same constant as derivePhase prevents the poll window and the
// attribution window from drifting apart.
function uploadMarkerIsRecent(marker: string | null): boolean {
  if (!marker) return false
  const ts = new Date(marker).getTime()
  if (Number.isNaN(ts)) return false
  return Date.now() - ts < CSV_UPLOAD_PROXIMITY_MS
}

export function pollIntervalForPhase(phase: PipelinePhase['phase'] | undefined): number | false {
  if (phase === 'queued' || phase === 'importing' || phase === 'matching') return ACTIVE_POLL_MS
  // Only poll on idle (waiting for the sync to start). Done/error are terminal —
  // continued polling there would burn requests for no benefit and could
  // re-attribute a later cron sync to a stale marker.
  if (phase === 'idle' && uploadMarkerIsRecent(readCsvUploadMarker())) return ACTIVE_POLL_MS
  return false
}

export function useCsvPipelineStatus() {
  const { fetchWithAuth } = useApiWithAuth()
  const queryClient = useQueryClient()

  return useQuery<PipelinePhase>({
    queryKey: queryKeys.csvPipelineStatus(),
    queryFn: async () => {
      const [syncResult, debugResult] = await Promise.allSettled([
        // The header's useSyncStatusAPI reads the same endpoint, so read through its cache
        // entry rather than fetching a second copy (#3198 fix 5). A payload younger than
        // STALE_TIME_MS is reused; an older one is refetched and lands in the shared entry,
        // where useSyncStatusAPI's observers see it too. fetchQuery joins a fetch already in
        // flight, so the two pollers never send two requests at once.
        queryClient.fetchQuery({
          queryKey: queryKeys.syncStatus(),
          queryFn: () => fetchSyncStatusPayload(fetchWithAuth),
          staleTime: STALE_TIME_MS,
        }),
        fetchLatestDebugRun(fetchWithAuth),
      ])
      if (syncResult.status === 'rejected') throw syncResult.reason
      const debug = debugResult.status === 'fulfilled' ? debugResult.value : null
      const sync = bunkRequestsSyncFromPayload(syncResult.value)
      const uploadQueued = uploadQueuedInPayload(syncResult.value)
      followQueuedUpload(sync, uploadQueued)
      const matching = matchingFromPayload(syncResult.value)
      const phase = derivePhase(sync, debug, readCsvUploadMarker(), uploadQueued, matching)
      // "Done" ends the polling, so a run whose numbers could not be read is asked about again. The
      // line keeps what it said until then.
      if (debugResult.status === 'rejected' && phase.phase === 'done' && phase.counts === null) {
        throw debugResult.reason
      }
      return phase
    },
    refetchInterval: (q) => pollIntervalForPhase(q.state.data?.phase),
    staleTime: STALE_TIME_MS,
  })
}
