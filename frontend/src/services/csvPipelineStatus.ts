import type { SyncStatusResponse } from '../hooks/useSyncStatusAPI'
import { ApiError } from './apiError'

export interface SyncJobStatus {
  name: string
  status: 'running' | 'completed' | 'failed' | 'queued'
  startedAt: string
  finishedAt?: string
  error?: string
}

/** The matching run (`process_requests`), with what it made. */
export interface MatchingStatus extends SyncJobStatus {
  created: number
  skipped: number
  /** A run since the last good one failed. After a restart the payload holds only that good one. */
  lastRunFailed?: true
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
      /** Null when the run made requests and left no record to count them from. */
      counts: UploadCounts | null
    }
  /** `step` says what failed: the matching after a good import, or (absent) the import itself. */
  | { phase: 'error'; step?: 'matching'; finishedAt: string; message: string }

// CSV upload marker must be within this window of the sync's startedAt for the
// indicator to attribute the sync to a CSV upload (vs a nightly cron run).
export const CSV_UPLOAD_PROXIMITY_MS = 10 * 60_000

// csvUploadStartedAt is a client-clock timestamp; sync.startedAt is a server-
// clock timestamp. Tolerate small skew (typical NTP drift) when comparing them
// while still rejecting pre-existing cron syncs that started well before the
// upload.
const CLOCK_SKEW_TOLERANCE_MS = 2 * 60_000

// Safety net: matching follows the import within seconds. When no run has shown up in this long, it
// never started, or a restart of the server took it away. A run that is there says itself how it goes,
// however long it takes.
const MATCHING_START_MAX_MS = 10 * 60_000

// The upload's own matching run starts within seconds of its import's end: the server runs the two
// back to back. A run that starts later is someone's press or a scheduled one.
const OWN_MATCHING_GAP_MS = 60_000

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
  uploadQueued = false,
  matching: MatchingStatus | null = null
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

  if (sync.status === 'running') return { phase: 'importing', startedAt: sync.startedAt }
  if (sync.status === 'completed') return phaseAfterImport(sync, debug, matching)
  // A failed import is never matched (runUpload in pocketbase/sync/bunk_upload_run.go), so nothing
  // that ran later can turn it into a good one.
  if (sync.status === 'failed') {
    return {
      phase: 'error',
      finishedAt: sync.finishedAt ?? sync.startedAt,
      message: sync.error ?? 'Unknown error',
    }
  }
  return { phase: 'idle' }
}

/**
 * Where the upload stands once its import is done. The job's status holds one run, the latest, which
 * the nightly and the Process Requests button start too. The upload's own starts right after its
 * import; both times are the server's.
 */
function phaseAfterImport(
  sync: SyncJobStatus,
  debug: DebugPipelineRun | null,
  matching: MatchingStatus | null
): PipelinePhase {
  const importedAt = sync.finishedAt ?? sync.startedAt
  const importedMs = new Date(importedAt).getTime()

  if (matching) {
    const startedAfterMs = new Date(matching.startedAt).getTime() - importedMs
    // Another run has taken over the status, so this upload's own ended long ago.
    if (startedAfterMs > OWN_MATCHING_GAP_MS) return { phase: 'idle' }
    // One from before the import still holds the matcher when its start is earlier: this one waits.
    if (matching.status === 'running') return { phase: 'matching', startedAt: matching.startedAt }
    if (startedAfterMs >= 0) {
      // Before the trace row: a run that fails writes one too.
      if (matching.status === 'failed') {
        return {
          phase: 'error',
          step: 'matching',
          finishedAt: matching.finishedAt ?? matching.startedAt,
          message: matching.error ?? 'Unknown error',
        }
      }
      if (matching.status === 'completed') return doneFromMatching(matching, debug)
    }
  }

  // The matcher can finish after a restart of the server lost its run; its trace row still says so.
  // A failed run leaves a row too, and its own reason is gone by then.
  if (debug && isSince(debug, sync.startedAt)) {
    if (!matching?.lastRunFailed) return doneFromDebug(debug)
    return {
      phase: 'error',
      step: 'matching',
      finishedAt: debug.created,
      message: 'The matching service ran into an error.',
    }
  }
  if (Date.now() - importedMs > MATCHING_START_MAX_MS) {
    return {
      phase: 'error',
      step: 'matching',
      finishedAt: importedAt,
      message: 'Matching did not start, or it was cut off.',
    }
  }
  return { phase: 'matching', startedAt: sync.startedAt }
}

function isSince(debug: DebugPipelineRun, startedAt: string): boolean {
  return new Date(debug.created).getTime() >= new Date(startedAt).getTime()
}

/** A run that finds nothing new to read writes no trace row. */
function doneFromMatching(matching: MatchingStatus, debug: DebugPipelineRun | null): PipelinePhase {
  if (debug && isSince(debug, matching.startedAt)) return doneFromDebug(debug)
  const nothingNew = matching.created + matching.skipped === 0
  return {
    phase: 'done',
    // One spelling: the live status and the one read back after a restart write the time differently.
    runId: new Date(matching.startedAt).toISOString(),
    finishedAt: matching.finishedAt ?? matching.startedAt,
    counts: nothingNew ? { total: 0, autoMatched: 0, needReview: 0 } : null,
  }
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
  last_run_failed?: boolean
  summary?: { created?: number; skipped?: number }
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
  return jobFromEntry('bunk_requests', payload.bunk_requests)
}

/** The matching job out of the same payload: the step after the import. */
export function matchingFromPayload(payload: SyncStatusPayload | null): MatchingStatus | null {
  const entry: unknown = payload?.process_requests
  const job = jobFromEntry('process_requests', entry)
  if (!job) return null
  const { summary, last_run_failed } = entry as RawSyncEntry
  const run: MatchingStatus = {
    ...job,
    created: summary?.created ?? 0,
    skipped: summary?.skipped ?? 0,
  }
  if (last_run_failed) run.lastRunFailed = true
  return run
}

// The payload's type says an entry is there; the wire does not promise it.
function jobFromEntry(name: string, entry: unknown): SyncJobStatus | null {
  if (!entry || typeof entry !== 'object' || !('status' in entry)) return null
  const sync = entry as RawSyncEntry
  const normalized = normalizeStatus(sync.status)
  if (normalized === null) return null
  if (!sync.start_time) {
    if (normalized !== 'queued') {
      console.warn(`[csvPipelineStatus] ${name} has status "${normalized}" but no start_time`)
    }
    return null
  }
  const result: SyncJobStatus = { name, status: normalized, startedAt: sync.start_time }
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
