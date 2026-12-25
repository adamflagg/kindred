import type { SyncStatusResponse } from '../hooks/useSyncStatusAPI'
import { ApiError } from './apiError'

export interface SyncJobStatus {
  name: string
  status: 'running' | 'completed' | 'failed' | 'queued'
  startedAt: string
  finishedAt?: string
  error?: string
}

export interface DebugPipelineRun {
  run_id: string
  created: string
  // Shape matches what trace_collector._compute_status_breakdown writes
  // (bunking/sync/bunk_request_processor/debug/trace_collector.py). The other
  // frontend consumer (PipelineRunSelector) reads the same keys — keep aligned.
  status_breakdown: {
    resolved: number
    pending: number
    declined: number
  }
  trigger?: 'upload' | 'scheduled' | 'manual'
  session_breakdown?: Record<string, { resolved: number; pending: number; declined: number }>
}

export type PipelinePhase =
  | { phase: 'idle' }
  | { phase: 'queued' }
  | { phase: 'importing'; startedAt: string }
  | { phase: 'matching'; startedAt: string }
  | {
      phase: 'done'
      runId: string
      finishedAt: string
      counts: { total: number; autoMatched: number; needReview: number }
    }
  | { phase: 'error'; finishedAt: string; message: string }

const GRACE_WINDOW_MS = 30 * 60_000

// CSV upload marker must be within this window of the sync's startedAt for the
// indicator to attribute the sync to a CSV upload (vs a nightly cron run).
export const CSV_UPLOAD_PROXIMITY_MS = 10 * 60_000

// csvUploadStartedAt is a client-clock timestamp; sync.startedAt is a server-
// clock timestamp. Tolerate small skew (typical NTP drift) when comparing them
// while still rejecting pre-existing cron syncs that started well before the
// upload.
const CLOCK_SKEW_TOLERANCE_MS = 2 * 60_000

// Safety net: if a sync completed but no debug pipeline row arrives within this
// window, the matching step is presumed crashed/short-circuited rather than
// still running. Surface as error instead of spinning forever.
const MATCHING_MAX_AGE_MS = 10 * 60_000

export const CSV_UPLOAD_STORAGE_KEY = 'csvUploadStartedAt'

/** Set while the upload waits in the queue: when the import ahead of it started, '' if none had. */
const CSV_UPLOAD_QUEUED_KEY = 'csvUploadQueuedBehind'

export function markCsvUploadStarted(): void {
  if (typeof localStorage === 'undefined') return
  localStorage.removeItem(CSV_UPLOAD_QUEUED_KEY)
  localStorage.setItem(CSV_UPLOAD_STORAGE_KEY, new Date().toISOString())
}

export function clearCsvUploadMarker(): void {
  if (typeof localStorage === 'undefined') return
  localStorage.removeItem(CSV_UPLOAD_QUEUED_KEY)
  localStorage.removeItem(CSV_UPLOAD_STORAGE_KEY)
}

export function readCsvUploadMarker(): string | null {
  if (typeof localStorage === 'undefined') return null
  return localStorage.getItem(CSV_UPLOAD_STORAGE_KEY)
}

/**
 * Keep the marker on this browser's queued upload. The marker finds the upload's import by time, but
 * a queued one can start an hour later, with no page open to keep the marker current. So once the
 * queue has let it go, the next import to start is taken as the upload's.
 */
export function followQueuedUpload(sync: SyncJobStatus | null, uploadQueued: boolean): void {
  if (typeof localStorage === 'undefined' || !readCsvUploadMarker()) return
  if (uploadQueued) {
    markCsvUploadStarted()
    localStorage.setItem(CSV_UPLOAD_QUEUED_KEY, sync?.startedAt ?? '')
    return
  }
  const ahead = localStorage.getItem(CSV_UPLOAD_QUEUED_KEY)
  if (ahead === null || !sync || sync.startedAt === ahead) return
  localStorage.setItem(CSV_UPLOAD_STORAGE_KEY, sync.startedAt)
  localStorage.removeItem(CSV_UPLOAD_QUEUED_KEY)
}

function isSyncFromCsvUpload(syncStartedAt: string, csvUploadStartedAt: string | null): boolean {
  if (!csvUploadStartedAt) return false
  const csvAt = new Date(csvUploadStartedAt).getTime()
  const syncAt = new Date(syncStartedAt).getTime()
  if (Number.isNaN(csvAt) || Number.isNaN(syncAt)) return false
  // Sync must have started at or after the upload (allowing for bounded clock
  // skew). A pre-existing cron sync that started >tolerance before the upload
  // is rejected even if it falls within the proximity window.
  const delta = syncAt - csvAt
  return delta >= -CLOCK_SKEW_TOLERANCE_MS && delta <= CSV_UPLOAD_PROXIMITY_MS
}

export function derivePhase(
  sync: SyncJobStatus | null,
  debug: DebugPipelineRun | null,
  csvUploadStartedAt: string | null,
  uploadQueued = false
): PipelinePhase {
  // Whatever the run ahead of it is doing: that one is an earlier upload, or not an upload at all.
  if (uploadQueued && csvUploadStartedAt) return { phase: 'queued' }
  if (!sync) return { phase: 'idle' }

  // Gate every non-idle phase on evidence the sync was triggered by a CSV upload
  // from this browser. Nightly cron also runs `bunk_requests`, but the indicator
  // is a CSV-pipeline UI — surfacing cron progress/results here is wrong.
  if (!isSyncFromCsvUpload(sync.startedAt, csvUploadStartedAt)) {
    return { phase: 'idle' }
  }

  const debugIsFresh =
    debug !== null && new Date(debug.created).getTime() >= new Date(sync.startedAt).getTime()

  if (sync.status === 'running') return { phase: 'importing', startedAt: sync.startedAt }

  if (sync.status === 'completed') {
    if (debugIsFresh && debug) return doneFromDebug(debug)

    // No debug row yet. If matching has been pending too long, the trace
    // collector likely never wrote a row (empty traces, crash, or processor
    // never ran). Fall through to error rather than spin forever.
    const finishedMs = sync.finishedAt
      ? new Date(sync.finishedAt).getTime()
      : new Date(sync.startedAt).getTime()
    if (Date.now() - finishedMs > MATCHING_MAX_AGE_MS) {
      return {
        phase: 'error',
        finishedAt: sync.finishedAt ?? sync.startedAt,
        message: 'Matching step did not complete — check server logs',
      }
    }

    return { phase: 'matching', startedAt: sync.startedAt }
  }

  if (sync.status === 'failed') {
    if (debugIsFresh && debug && sync.finishedAt) {
      const finishedAt = new Date(sync.finishedAt).getTime()
      const debugAt = new Date(debug.created).getTime()
      const delta = debugAt - finishedAt
      if (delta >= 0 && delta <= GRACE_WINDOW_MS) return doneFromDebug(debug)
    }
    return {
      phase: 'error',
      finishedAt: sync.finishedAt ?? sync.startedAt,
      message: sync.error ?? 'Unknown error',
    }
  }

  return { phase: 'idle' }
}

export interface UploadCounts {
  total: number
  autoMatched: number
  needReview: number
}

export function countsFromStatusBreakdown(b: {
  resolved: number
  pending: number
  declined: number
}): UploadCounts {
  const autoMatched = b.resolved + b.declined
  const needReview = b.pending
  return { total: autoMatched + needReview, autoMatched, needReview }
}

function doneFromDebug(d: DebugPipelineRun): PipelinePhase {
  const counts = countsFromStatusBreakdown(d.status_breakdown)
  return {
    phase: 'done',
    runId: d.run_id,
    finishedAt: d.created,
    counts,
  }
}

export type FetchWithAuth = (url: string, options?: RequestInit) => Promise<Response>

interface RawSyncEntry {
  type?: string
  status?: string
  start_time?: string
  end_time?: string
  error?: string
}

/** The status payload as the shared cache entry holds it (useSyncStatusAPI's `SyncStatusResponse`). */
export type SyncStatusPayload = SyncStatusResponse

function normalizeStatus(raw: string | undefined): SyncJobStatus['status'] | null {
  if (raw === 'running') return 'running'
  if (raw === 'completed' || raw === 'success') return 'completed'
  if (raw === 'failed') return 'failed'
  if (raw === 'pending') return 'queued'
  if (raw === 'idle' || raw === undefined) return null
  console.warn(`[csvPipelineStatus] unknown sync status: ${raw}`)
  return null
}

/**
 * GET /api/custom/sync/status, whole payload. It fills the same cache entry as
 * useSyncStatusAPI (`queryKeys.syncStatus()`, the unqualified read), so it keeps that hook's
 * contract: a 401 is `null` (fetchWithAuth has already cleared auth and sent the page to
 * /login), any other failure throws.
 */
export async function fetchSyncStatusPayload(
  fetchWithAuth: FetchWithAuth
): Promise<SyncStatusPayload | null> {
  const res = await fetchWithAuth('/api/custom/sync/status')
  if (res.status === 401) return null
  if (!res.ok) throw new ApiError(`sync status: ${res.status}`, res.status)
  return (await res.json()) as SyncStatusPayload
}

/**
 * The `bunk_requests` job out of a sync-status payload, normalized. A `null` payload is the
 * 401 above and throws, as the CSV pipeline's own read always did.
 */
export function bunkRequestsSyncFromPayload(
  payload: SyncStatusPayload | null
): SyncJobStatus | null {
  if (payload === null) throw new Error('sync status: 401')
  // The type says the entry is there; the wire does not promise it.
  const entry: unknown = payload.bunk_requests
  if (!entry || typeof entry !== 'object' || !('status' in entry)) return null
  const sync = entry as RawSyncEntry
  const normalized = normalizeStatus(sync.status)
  if (normalized === null) return null
  if (!sync.start_time) {
    if (normalized !== 'queued') {
      console.warn(`[csvPipelineStatus] sync entry has status "${normalized}" but no start_time`)
    }
    return null
  }
  const result: SyncJobStatus = {
    name: 'bunk_requests',
    status: normalized,
    startedAt: sync.start_time,
  }
  if (sync.end_time) result.finishedAt = sync.end_time
  if (sync.error) result.error = sync.error
  return result
}

/** Whether a CSV upload is waiting for the run ahead of it. */
export function uploadQueuedInPayload(payload: SyncStatusPayload | null): boolean {
  return payload?._queue?.some((item) => item.type === 'csv_upload') ?? false
}

/** One uncached read of the `bunk_requests` job. The hook reads through the shared cache instead. */
export async function fetchSyncStatus(fetchWithAuth: FetchWithAuth): Promise<SyncJobStatus | null> {
  return bunkRequestsSyncFromPayload(await fetchSyncStatusPayload(fetchWithAuth))
}

interface RawDebugListResponse {
  items: Array<{
    run_id: string
    created: string
    // PB returns the JSON field as-is. trace_collector also writes skipped and
    // deduped, but only resolved/pending/declined are consumed here.
    status_breakdown?: {
      resolved?: unknown
      pending?: unknown
      declined?: unknown
    }
    // PB returns the JSON field as-is, so slice fields are validated at runtime
    // (mirrors status_breakdown above) rather than trusted from the type.
    session_breakdown?: Record<
      string,
      { resolved?: unknown; pending?: unknown; declined?: unknown }
    >
  }>
}

// Keep only well-formed slices so a malformed entry can't propagate NaN into
// the per-session counts that countsFromStatusBreakdown sums downstream.
function sanitizeSessionBreakdown(
  raw: RawDebugListResponse['items'][number]['session_breakdown']
): DebugPipelineRun['session_breakdown'] {
  if (!raw) return undefined
  const out: Record<string, { resolved: number; pending: number; declined: number }> = {}
  for (const [key, slice] of Object.entries(raw)) {
    if (
      slice &&
      typeof slice.resolved === 'number' &&
      typeof slice.pending === 'number' &&
      typeof slice.declined === 'number'
    ) {
      out[key] = { resolved: slice.resolved, pending: slice.pending, declined: slice.declined }
    }
  }
  return out
}

export async function fetchLatestDebugRun(
  fetchWithAuth: FetchWithAuth
): Promise<DebugPipelineRun | null> {
  const res = await fetchWithAuth(
    '/api/collections/debug_pipeline_runs/records?sort=-created&perPage=1&fields=run_id,created,status_breakdown'
  )
  if (!res.ok) throw new ApiError(`debug runs: ${res.status}`, res.status)
  const data = (await res.json()) as RawDebugListResponse
  const first = data.items[0]
  if (!first) return null
  // Guard against malformed rows (schema mismatch, partial write). Without
  // this, doneFromDebug would throw a TypeError when destructuring the counts.
  const sb = first.status_breakdown
  if (
    !sb ||
    typeof sb.resolved !== 'number' ||
    typeof sb.pending !== 'number' ||
    typeof sb.declined !== 'number'
  ) {
    return null
  }
  return {
    run_id: first.run_id,
    created: first.created,
    status_breakdown: { resolved: sb.resolved, pending: sb.pending, declined: sb.declined },
  }
}

/**
 * One season's newest CSV-upload run. The season matters: CampMinder reuses session ids, so another
 * season's run holds rows under this season's session id.
 */
export async function fetchLatestUploadRun(
  fetchWithAuth: FetchWithAuth,
  year: number
): Promise<DebugPipelineRun | null> {
  const res = await fetchWithAuth(
    `/api/collections/debug_pipeline_runs/records?filter=trigger='upload'%20%26%26%20year=${year}&sort=-created&perPage=1&fields=run_id,created,status_breakdown,session_breakdown`
  )
  if (!res.ok) return null
  const data = (await res.json()) as RawDebugListResponse
  const first = data.items[0]
  if (!first) return null
  // Guard against malformed rows (schema mismatch, partial write). Without
  // this, countsFromStatusBreakdown would compute NaN counts downstream.
  const sb = first.status_breakdown
  if (
    !sb ||
    typeof sb.resolved !== 'number' ||
    typeof sb.pending !== 'number' ||
    typeof sb.declined !== 'number'
  ) {
    return null
  }
  const run: DebugPipelineRun = {
    run_id: first.run_id,
    created: first.created,
    status_breakdown: { resolved: sb.resolved, pending: sb.pending, declined: sb.declined },
  }
  const sessionBreakdown = sanitizeSessionBreakdown(first.session_breakdown)
  if (sessionBreakdown) run.session_breakdown = sessionBreakdown
  return run
}
