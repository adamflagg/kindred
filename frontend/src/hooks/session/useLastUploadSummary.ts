import { useEffect, useMemo, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useApiWithAuth } from '../useApiWithAuth'
import { useYear } from '../useCurrentYear'
import { useSyncStatusAPI, type SyncStatus } from '../useSyncStatusAPI'
import { fetchLatestUploadRun } from '../../services/csvPipelineStatus'
import {
  buildUploadChanges,
  countUploadChanges,
  fetchUploadAnswers,
  fetchUploadedRequests,
  uploadTime,
  type UploadChange,
  type UploadChangeCounts,
} from '../../services/sessionUploadChanges'
import { invalidateRequestQueries, queryKeys } from '../../utils/queryKeys'

export interface LastUploadSummary {
  runId: string | null
  /** When the CSV was uploaded, or when the app finished reading it if that is not on file. */
  uploadedAt: string | null
  /** The "What's new" window's rows. */
  changes: UploadChange[]
  /** The same rows, counted for the button. Null when there are none: no button. */
  session: UploadChangeCounts | null
}

/**
 * What the season's last CSV upload brought the viewed session.
 *
 * The bunks page aggregates a session WITH its related AG (all-gender) sessions, which have
 * distinct `session_cm_id`s, so this reads the viewed session's cm_id and its AG cm_ids together.
 *
 * The button and the window both take this one result, so their counts cannot differ.
 */
export function useLastUploadSummary(
  sessionCmId: number | undefined,
  agSessionCmIds: number[] = []
): LastUploadSummary {
  const { fetchWithAuth, isAuthLoading } = useApiWithAuth()
  const year = useYear()
  const queryClient = useQueryClient()
  const { data: syncStatus } = useSyncStatusAPI()

  // A CSV can be uploaded from the header with a board open, and nothing else tells the board when
  // its answers have been read. The job's end is the signal, not the run's record: that is written
  // first, and its rows after it.
  const job: SyncStatus | undefined = syncStatus?.process_requests
  const processing = job?.status === 'running'
  const wasProcessing = useRef(false)
  useEffect(() => {
    if (wasProcessing.current && !processing) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.lastUploadSummaryPrefix() })
      void queryClient.invalidateQueries({ queryKey: queryKeys.sessionUploadChangesPrefix() })
      invalidateRequestQueries(queryClient)
    }
    wasProcessing.current = processing
  }, [processing, queryClient])

  const { data: run } = useQuery({
    queryKey: queryKeys.lastUploadSummary(year),
    queryFn: () => fetchLatestUploadRun(fetchWithAuth, year),
    staleTime: 30_000,
    enabled: !isAuthLoading,
  })

  const runId = run?.run_id ?? null
  const cmIds = [sessionCmId, ...agSessionCmIds].filter((k): k is number => typeof k === 'number')

  const { data: answers } = useQuery({
    queryKey: queryKeys.sessionUploadChanges(runId ?? '', cmIds),
    queryFn: () => fetchUploadAnswers(runId ?? '', cmIds),
    enabled: !isAuthLoading && runId !== null && cmIds.length > 0,
  })
  const { data: requests } = useQuery({
    queryKey: queryKeys.uploadedRequests(
      runId ?? '',
      cmIds,
      (answers ?? []).map((a) => a.requester_cm_id)
    ),
    queryFn: () => fetchUploadedRequests(answers ?? [], cmIds, year),
    enabled: answers !== undefined && answers.length > 0,
  })

  const finishedAt = run?.created ?? null
  const uploadedAt =
    finishedAt === null
      ? null
      : uploadTime(finishedAt, syncStatus?._bunk_requests_uploads?.[year]?.uploaded_at)
  const changes = useMemo(
    () => buildUploadChanges(answers ?? [], requests ?? [], uploadedAt),
    [answers, requests, uploadedAt]
  )
  const counts = useMemo(() => countUploadChanges(changes), [changes])

  return {
    runId,
    uploadedAt: uploadedAt ?? finishedAt,
    changes,
    session: counts.total > 0 ? counts : null,
  }
}
