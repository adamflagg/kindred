import { describe, it, expect, vi } from 'vitest'
import {
  derivePhase,
  fetchSyncStatus,
  fetchLatestDebugRun,
  countsFromStatusBreakdown,
  fetchLatestUploadRun,
  matchingFromPayload,
  type SyncJobStatus,
  type DebugPipelineRun,
  type MatchingStatus,
  type SyncStatusPayload,
} from './csvPipelineStatus'

const ago = (mins: number) => new Date(Date.now() - mins * 60_000).toISOString()

describe('derivePhase', () => {
  it('returns idle when nothing has ever run', () => {
    expect(derivePhase(null, null, null)).toEqual({ phase: 'idle' })
  })

  describe('CSV upload gating', () => {
    it('returns idle for a running sync when no CSV upload context exists (nightly cron)', () => {
      const sync: SyncJobStatus = { name: 'bunk_requests', status: 'running', startedAt: ago(1) }
      expect(derivePhase(sync, null, null).phase).toBe('idle')
    })

    it('returns idle for a completed sync with no debug row when no CSV upload context (nightly cron)', () => {
      const sync: SyncJobStatus = {
        name: 'bunk_requests',
        status: 'completed',
        startedAt: ago(5),
        finishedAt: ago(2),
      }
      expect(derivePhase(sync, null, null).phase).toBe('idle')
    })

    it('returns idle when CSV upload is too far from sync.startedAt (> 10 min apart)', () => {
      const sync: SyncJobStatus = {
        name: 'bunk_requests',
        status: 'completed',
        startedAt: ago(2),
        finishedAt: ago(1),
      }
      const csvUploadStartedAt = ago(30) // upload was 28 min before sync started
      expect(derivePhase(sync, null, csvUploadStartedAt).phase).toBe('idle')
    })

    it('returns idle when sync started well BEFORE the upload (cron mid-flight, then user uploads)', () => {
      // A cron sync started 8 minutes ago. User uploads 1 minute ago. With a
      // symmetric Math.abs check, the cron's running state would be incorrectly
      // attributed to the upload — exactly the bug in the inverted-time
      // direction. Direction matters: only syncs at-or-after the upload count.
      const sync: SyncJobStatus = {
        name: 'bunk_requests',
        status: 'running',
        startedAt: ago(8),
      }
      const csvUploadStartedAt = ago(1)
      expect(derivePhase(sync, null, csvUploadStartedAt).phase).toBe('idle')
    })

    it('returns idle when a cron sync completed shortly before the upload', () => {
      // Cron at 02:00, user uploads at 02:05. The cron's `done` state must NOT
      // be displayed as the user's upload result.
      const sync: SyncJobStatus = {
        name: 'bunk_requests',
        status: 'completed',
        startedAt: ago(8),
        finishedAt: ago(6),
      }
      const fresh: DebugPipelineRun = {
        run_id: 'r-cron-recent',
        created: ago(5),
        status_breakdown: { resolved: 1, pending: 0, declined: 0 },
      }
      const csvUploadStartedAt = ago(2)
      expect(derivePhase(sync, fresh, csvUploadStartedAt).phase).toBe('idle')
    })
  })

  describe('clock skew tolerance', () => {
    it('attributes a sync that started slightly before the upload (small client/server clock skew)', () => {
      // Client clock is ~30 seconds ahead of server. The upload marker says
      // T+30s but the server-recorded sync.startedAt says T+0. Within bounded
      // skew tolerance, attribute the sync.
      const now = Date.now()
      const sync: SyncJobStatus = {
        name: 'bunk_requests',
        status: 'running',
        startedAt: new Date(now).toISOString(),
      }
      const csvUploadStartedAt = new Date(now + 30_000).toISOString()
      expect(derivePhase(sync, null, csvUploadStartedAt).phase).toBe('importing')
    })

    it('rejects a sync that started well before the upload, beyond skew tolerance', () => {
      // Sync started 5 min before the upload — beyond reasonable clock skew,
      // indicating a pre-existing cron run rather than this user's upload.
      const sync: SyncJobStatus = {
        name: 'bunk_requests',
        status: 'running',
        startedAt: ago(7),
      }
      const csvUploadStartedAt = ago(2)
      expect(derivePhase(sync, null, csvUploadStartedAt).phase).toBe('idle')
    })

    it('returns idle for a completed cron sync with a fresh debug row but no CSV upload context', () => {
      // Cron also runs process_requests in IS_DOCKER, which writes a debug row.
      // Without a CSV upload from this browser, the user shouldn't see "Done at 3am" notifications.
      const sync: SyncJobStatus = {
        name: 'bunk_requests',
        status: 'completed',
        startedAt: ago(5),
        finishedAt: ago(3),
      }
      const fresh: DebugPipelineRun = {
        run_id: 'r-cron',
        created: ago(1),
        status_breakdown: { resolved: 1, pending: 0, declined: 0 },
      }
      expect(derivePhase(sync, fresh, null).phase).toBe('idle')
    })

    it('returns idle for a failed sync with no CSV upload context (cron failure invisible to user)', () => {
      const sync: SyncJobStatus = {
        name: 'bunk_requests',
        status: 'failed',
        startedAt: ago(60),
        finishedAt: ago(40),
        error: 'context deadline exceeded',
      }
      expect(derivePhase(sync, null, null).phase).toBe('idle')
    })
  })

  describe('CSV upload flow phases', () => {
    it('returns importing when sync is running and CSV upload context exists', () => {
      const startedAt = ago(1)
      const sync: SyncJobStatus = { name: 'bunk_requests', status: 'running', startedAt }
      const csvUploadStartedAt = ago(2) // upload kicked off the sync 1 min before it started
      expect(derivePhase(sync, null, csvUploadStartedAt).phase).toBe('importing')
    })

    it('returns matching when sync completed but no debug row yet, with CSV context', () => {
      const sync: SyncJobStatus = {
        name: 'bunk_requests',
        status: 'completed',
        startedAt: ago(5),
        finishedAt: ago(2),
      }
      const csvUploadStartedAt = ago(6)
      expect(derivePhase(sync, null, csvUploadStartedAt).phase).toBe('matching')
    })

    it('returns matching when debug row exists but is older than current sync, with CSV context', () => {
      const sync: SyncJobStatus = {
        name: 'bunk_requests',
        status: 'completed',
        startedAt: ago(5),
        finishedAt: ago(2),
      }
      const stale: DebugPipelineRun = {
        run_id: 'old',
        created: ago(60),
        status_breakdown: { resolved: 1, pending: 0, declined: 0 },
      }
      const csvUploadStartedAt = ago(6)
      expect(derivePhase(sync, stale, csvUploadStartedAt).phase).toBe('matching')
    })

    it('returns done with counts when fresh debug row exists, with CSV context', () => {
      const sync: SyncJobStatus = {
        name: 'bunk_requests',
        status: 'completed',
        startedAt: ago(5),
        finishedAt: ago(3),
      }
      const fresh: DebugPipelineRun = {
        run_id: 'r1',
        created: ago(1),
        status_breakdown: { resolved: 20, pending: 6, declined: 2 },
      }
      const csvUploadStartedAt = ago(6)
      const result = derivePhase(sync, fresh, csvUploadStartedAt)
      expect(result.phase).toBe('done')
      expect(result).toMatchObject({
        counts: { total: 28, autoMatched: 22, needReview: 6 },
        runId: 'r1',
      })
    })

    it('returns error on failed sync when CSV context exists', () => {
      const sync: SyncJobStatus = {
        name: 'bunk_requests',
        status: 'failed',
        startedAt: ago(8),
        finishedAt: ago(2),
        error: 'context deadline exceeded',
      }
      const csvUploadStartedAt = ago(9)
      expect(derivePhase(sync, null, csvUploadStartedAt).phase).toBe('error')
    })

    it('stays failed when the import failed, whatever a later run matched', () => {
      // An upload whose import failed is never matched, so a later row is another run's.
      const sync: SyncJobStatus = {
        name: 'bunk_requests',
        status: 'failed',
        startedAt: ago(9),
        finishedAt: ago(8),
        error: 'context deadline exceeded',
      }
      const later: DebugPipelineRun = {
        run_id: 'r-later',
        created: ago(2),
        status_breakdown: { resolved: 5, pending: 1, declined: 0 },
      }
      expect(derivePhase(sync, later, ago(10))).toMatchObject({
        phase: 'error',
        message: 'context deadline exceeded',
      })
    })

    it('handles all-zeros (csv-history dedup re-upload) as done', () => {
      const sync: SyncJobStatus = {
        name: 'bunk_requests',
        status: 'completed',
        startedAt: ago(2),
        finishedAt: ago(1),
      }
      const dedup: DebugPipelineRun = {
        run_id: 'r4',
        created: ago(0.5),
        status_breakdown: { resolved: 0, pending: 0, declined: 0 },
      }
      const csvUploadStartedAt = ago(3)
      const result = derivePhase(sync, dedup, csvUploadStartedAt)
      expect(result.phase).toBe('done')
      expect(result).toMatchObject({ counts: { total: 0, autoMatched: 0, needReview: 0 } })
    })
  })

  describe('stuck-matching safety net', () => {
    it('transitions matching to error when sync finished long ago and no debug row arrived', () => {
      // Sync finished 15 min ago with CSV context, but matching never wrote a debug row.
      // Without this safety net, the indicator would spin forever.
      const sync: SyncJobStatus = {
        name: 'bunk_requests',
        status: 'completed',
        startedAt: ago(20),
        finishedAt: ago(15),
      }
      const csvUploadStartedAt = ago(21)
      const result = derivePhase(sync, null, csvUploadStartedAt)
      expect(result.phase).toBe('error')
    })

    it('keeps matching when sync finished within MATCHING_MAX_AGE_MS', () => {
      const sync: SyncJobStatus = {
        name: 'bunk_requests',
        status: 'completed',
        startedAt: ago(5),
        finishedAt: ago(2),
      }
      const csvUploadStartedAt = ago(6)
      expect(derivePhase(sync, null, csvUploadStartedAt).phase).toBe('matching')
    })
  })
})

describe("derivePhase, with the matching run's own status", () => {
  const imported = (finished: number): SyncJobStatus => ({
    name: 'bunk_requests',
    status: 'completed',
    startedAt: ago(finished + 1),
    finishedAt: ago(finished),
  })
  const matching = (started: number, over: Partial<MatchingStatus> = {}): MatchingStatus => ({
    name: 'process_requests',
    status: 'running',
    startedAt: ago(started),
    created: 0,
    skipped: 0,
    ...over,
  })
  const row = (created: number): DebugPipelineRun => ({
    run_id: 'r1',
    created: ago(created),
    status_breakdown: { resolved: 3, pending: 1, declined: 0 },
  })
  const phase = (
    finished: number,
    run: MatchingStatus | null,
    debug: DebugPipelineRun | null = null
  ) => derivePhase(imported(finished), debug, ago(finished + 2), false, run)

  it('says at once that matching failed, and why', () => {
    const run = matching(1, { status: 'failed', finishedAt: ago(0.5), error: 'No answer.' })
    expect(phase(1.1, run)).toEqual({
      phase: 'error',
      step: 'matching',
      finishedAt: run.finishedAt,
      message: 'No answer.',
    })
  })

  it('says it also when the failed run left a trace row', () => {
    // The matcher writes its row on the way out of a failure too.
    const run = matching(3, { status: 'failed', finishedAt: ago(1), error: 'No answer.' })
    expect(phase(3.1, run, row(1.5))).toMatchObject({ phase: 'error', step: 'matching' })
  })

  it('is matching for as long as the run goes on', () => {
    expect(phase(45, matching(44.9)).phase).toBe('matching')
  })

  it('is done when the file held nothing new', () => {
    const run = matching(29, { status: 'completed', finishedAt: ago(28) })
    expect(phase(29.1, run, row(300))).toEqual({
      phase: 'done',
      runId: run.startedAt,
      finishedAt: run.finishedAt,
      counts: { total: 0, autoMatched: 0, needReview: 0 },
    })
  })

  it('gives no counts when the run made requests and left no trace row', () => {
    const run = matching(3, { status: 'completed', finishedAt: ago(1), created: 12 })
    expect(phase(3.1, run)).toMatchObject({ phase: 'done', counts: null })
  })

  it("counts from the run's own trace row", () => {
    const run = matching(3, { status: 'completed', finishedAt: ago(1), created: 4 })
    expect(phase(3.1, run, row(1.5))).toMatchObject({
      phase: 'done',
      runId: 'r1',
      counts: { total: 4, autoMatched: 3, needReview: 1 },
    })
  })

  it('does not take the run before the import for its own', () => {
    const before = matching(60, { status: 'failed', finishedAt: ago(50), error: 'Old.' })
    expect(phase(1, before).phase).toBe('matching')
  })

  it('waits while a run from before the import still holds the matcher', () => {
    expect(phase(1, matching(20), row(0.5)).phase).toBe('matching')
  })

  it('says nothing once a later run has taken over the status', () => {
    // The nightly, or the Process Requests button, hours after this upload was matched.
    expect(phase(240, matching(1))).toEqual({ phase: 'idle' })
    const failed = matching(20, { status: 'failed', finishedAt: ago(1), error: 'Not ours.' })
    expect(phase(240, failed)).toEqual({ phase: 'idle' })
  })

  it('does not take a run someone started a few minutes later for its own', () => {
    // The upload's own run follows its import within seconds. This is a press of Process Requests.
    const press = matching(1, { status: 'failed', finishedAt: ago(0.5), error: 'Not ours.' })
    expect(phase(5, press)).toEqual({ phase: 'idle' })
  })

  it('stays failed after a restart, which gives back only the last good run', () => {
    // The payload then holds a run from before the import, and says that a later one failed.
    const good = matching(300, { status: 'completed', finishedAt: ago(299), lastRunFailed: true })
    const itsRow = row(58)
    expect(phase(60, good, itsRow)).toEqual({
      phase: 'error',
      step: 'matching',
      finishedAt: itsRow.created,
      message: 'The matching service ran into an error.',
    })
  })

  it('keeps one id for a run, however the server writes its start', () => {
    // Live it has nanoseconds and an offset; read back after a restart it has milliseconds in UTC.
    const importedAt = '2026-04-27T17:00:00Z'
    const sync: SyncJobStatus = {
      name: 'bunk_requests',
      status: 'completed',
      startedAt: importedAt,
      finishedAt: importedAt,
    }
    const id = (startedAt: string) => {
      const run = matching(0, { status: 'completed', startedAt, finishedAt: startedAt })
      const result = derivePhase(sync, null, importedAt, false, run)
      return result.phase === 'done' ? result.runId : result.phase
    }
    expect(id('2026-04-27T10:00:01.123456789-07:00')).toBe(id('2026-04-27T17:00:01.123Z'))
  })

  it('says matching was cut off when no run follows the import', () => {
    expect(phase(15, null)).toMatchObject({ phase: 'error', step: 'matching' })
  })

  it('leaves a failed import as a failed import', () => {
    const failed: SyncJobStatus = { ...imported(5), status: 'failed', error: 'Bad row.' }
    const result = derivePhase(failed, null, ago(7), false, matching(60, { status: 'failed' }))
    expect(result).toEqual({ phase: 'error', finishedAt: failed.finishedAt, message: 'Bad row.' })
  })
})

describe('matchingFromPayload', () => {
  const read = (process_requests: unknown) =>
    matchingFromPayload({ process_requests } as unknown as SyncStatusPayload)

  it('reads the run with what it made', () => {
    expect(
      read({
        status: 'success',
        start_time: '2026-04-27T19:02:01Z',
        end_time: '2026-04-27T19:04:00Z',
        summary: { created: 5, updated: 0, skipped: 2, errors: 0 },
      })
    ).toEqual({
      name: 'process_requests',
      status: 'completed',
      startedAt: '2026-04-27T19:02:01Z',
      finishedAt: '2026-04-27T19:04:00Z',
      created: 5,
      skipped: 2,
    })
  })

  it('says when a run since the last good one failed', () => {
    const start_time = '2026-04-27T19:02:01Z'
    expect(read({ status: 'success', start_time, last_run_failed: true })).toMatchObject({
      lastRunFailed: true,
    })
  })

  it('is null when the job has never run or is not there', () => {
    expect(read({ status: 'idle' })).toBeNull()
    expect(read(undefined)).toBeNull()
  })
})

describe('fetchSyncStatus', () => {
  it('returns the bunk_requests entry mapped to camelCase', async () => {
    const mock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        bunk_requests: {
          type: 'bunk_requests',
          status: 'completed',
          start_time: '2026-04-27T19:00:00Z',
          end_time: '2026-04-27T19:02:00Z',
        },
        process_requests: { status: 'idle' },
        _daily_sync_running: false,
      }),
    })
    const res = await fetchSyncStatus(mock)
    expect(res).toEqual({
      name: 'bunk_requests',
      status: 'completed',
      startedAt: '2026-04-27T19:00:00Z',
      finishedAt: '2026-04-27T19:02:00Z',
    })
  })

  it('treats "success" status as equivalent to "completed"', async () => {
    const mock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        bunk_requests: {
          type: 'bunk_requests',
          status: 'success',
          start_time: '2026-04-27T19:00:00Z',
          end_time: '2026-04-27T19:02:00Z',
        },
      }),
    })
    const res = await fetchSyncStatus(mock)
    expect(res?.status).toBe('completed')
  })

  it('preserves error message on failed status', async () => {
    const mock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        bunk_requests: {
          type: 'bunk_requests',
          status: 'failed',
          start_time: '2026-04-27T19:00:00Z',
          end_time: '2026-04-27T19:02:00Z',
          error: 'context deadline exceeded',
        },
      }),
    })
    const res = await fetchSyncStatus(mock)
    expect(res?.status).toBe('failed')
    expect(res?.error).toBe('context deadline exceeded')
  })

  it('returns null when bunk_requests entry is idle', async () => {
    const mock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ bunk_requests: { status: 'idle' } }),
    })
    expect(await fetchSyncStatus(mock)).toBeNull()
  })

  it('returns null when bunk_requests entry is missing entirely', async () => {
    const mock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ _daily_sync_running: false }),
    })
    expect(await fetchSyncStatus(mock)).toBeNull()
  })

  it('throws on non-ok response', async () => {
    const mock = vi.fn().mockResolvedValue({ ok: false, status: 500 })
    await expect(fetchSyncStatus(mock)).rejects.toThrow()
  })

  it('warns when bunk_requests status is unrecognized but still returns null gracefully', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const mock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        bunk_requests: {
          type: 'bunk_requests',
          status: 'cancelled',
          start_time: '2026-04-27T19:00:00Z',
        },
      }),
    })
    expect(await fetchSyncStatus(mock)).toBeNull()
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('unknown sync status: cancelled'))
    warnSpy.mockRestore()
  })

  it('returns null silently when status is queued and start_time is absent', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const mock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        bunk_requests: { type: 'bunk_requests', status: 'pending' },
      }),
    })
    expect(await fetchSyncStatus(mock)).toBeNull()
    expect(warnSpy).not.toHaveBeenCalled()
    warnSpy.mockRestore()
  })
})

describe('fetchLatestDebugRun', () => {
  it('extracts run_id, created, status_breakdown from items[0]', async () => {
    const mock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        items: [
          {
            id: 'pb-id',
            run_id: 'run-abc',
            created: '2026-04-27T19:05:00Z',
            status_breakdown: { resolved: 5, pending: 1, declined: 0 },
            year: 2026,
            trace_count: 6,
          },
        ],
        totalItems: 1,
      }),
    })
    const res = await fetchLatestDebugRun(mock)
    expect(res).toEqual({
      run_id: 'run-abc',
      created: '2026-04-27T19:05:00Z',
      status_breakdown: { resolved: 5, pending: 1, declined: 0 },
    })
  })

  it('returns null when items array is empty', async () => {
    const mock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ items: [] }),
    })
    expect(await fetchLatestDebugRun(mock)).toBeNull()
  })

  it('throws on non-ok response', async () => {
    const mock = vi.fn().mockResolvedValue({ ok: false, status: 500 })
    await expect(fetchLatestDebugRun(mock)).rejects.toThrow()
  })

  it('returns null when status_breakdown is missing from the row', async () => {
    const mock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        items: [
          {
            run_id: 'run-malformed',
            created: '2026-04-27T19:05:00Z',
            // status_breakdown intentionally absent (schema mismatch / partial write)
          },
        ],
      }),
    })
    expect(await fetchLatestDebugRun(mock)).toBeNull()
  })

  it('returns null when status_breakdown.resolved is non-numeric', async () => {
    const mock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        items: [
          {
            run_id: 'run-bad-type',
            created: '2026-04-27T19:05:00Z',
            status_breakdown: { resolved: 'five', pending: 0, declined: 0 },
          },
        ],
      }),
    })
    expect(await fetchLatestDebugRun(mock)).toBeNull()
  })

  // Regression: trace_collector.py writes status_breakdown with unprefixed keys
  // (resolved/pending/declined/skipped/deduped). The frontend previously expected
  // a status_-prefixed shape and rejected every real row, causing the indicator
  // to surface "Matching step did not complete" 10 minutes after sync completion
  // even though processing had succeeded.
  it('parses the production status_breakdown shape (unprefixed keys from trace_collector.py)', async () => {
    const mock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        items: [
          {
            id: 'pb-id',
            run_id: 'run-prod',
            created: '2026-04-27T19:05:00Z',
            status_breakdown: { resolved: 200, pending: 12, declined: 8, skipped: 3, deduped: 1 },
          },
        ],
        totalItems: 1,
      }),
    })
    const res = await fetchLatestDebugRun(mock)
    expect(res).not.toBeNull()
    expect(res?.run_id).toBe('run-prod')
    expect(res?.status_breakdown.resolved).toBe(200)
    expect(res?.status_breakdown.pending).toBe(12)
    expect(res?.status_breakdown.declined).toBe(8)
  })
})

describe('countsFromStatusBreakdown', () => {
  it('maps resolved+declined→autoMatched, pending→needReview', () => {
    expect(countsFromStatusBreakdown({ resolved: 10, pending: 3, declined: 1 })).toEqual({
      total: 14,
      autoMatched: 11,
      needReview: 3,
    })
  })
})

describe('fetchLatestUploadRun', () => {
  it("filters trigger='upload' and requests session_breakdown", async () => {
    const fetchWithAuth = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        items: [
          {
            run_id: 'r1',
            created: 't',
            status_breakdown: { resolved: 1, pending: 0, declined: 0 },
            session_breakdown: {},
          },
        ],
      }),
    })
    const run = await fetchLatestUploadRun(fetchWithAuth, 2027)
    const url = fetchWithAuth.mock.calls[0]![0] as string
    expect(url).toContain("trigger='upload'")
    expect(url).toContain('session_breakdown')
    expect(run?.run_id).toBe('r1')
  })

  // CampMinder reuses session ids across seasons, so a run of another season holds rows for this
  // season's session id too: the 2027 board listed 2026's campers.
  it("asks for the viewed season's upload only", async () => {
    const fetchWithAuth = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ items: [] }) })
    await fetchLatestUploadRun(fetchWithAuth, 2026)
    await fetchLatestUploadRun(fetchWithAuth, 2027)
    const filters = fetchWithAuth.mock.calls.map(([url]) =>
      new URL(url as string, 'http://x').searchParams.get('filter')
    )
    expect(filters).toEqual(["trigger='upload' && year=2026", "trigger='upload' && year=2027"])
  })
  it('returns null on non-ok response', async () => {
    const fetchWithAuth = vi.fn().mockResolvedValue({ ok: false })
    expect(await fetchLatestUploadRun(fetchWithAuth, 2027)).toBeNull()
  })
  it('returns null when status_breakdown is malformed (non-numeric counts)', async () => {
    const fetchWithAuth = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        items: [
          {
            run_id: 'run-bad',
            created: 't',
            status_breakdown: { resolved: 'five', pending: 0, declined: 0 },
            session_breakdown: {},
          },
        ],
      }),
    })
    expect(await fetchLatestUploadRun(fetchWithAuth, 2027)).toBeNull()
  })

  it('drops malformed session_breakdown slices so counts never go NaN downstream', async () => {
    const fetchWithAuth = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        items: [
          {
            run_id: 'r1',
            created: 't',
            status_breakdown: { resolved: 9, pending: 2, declined: 0 },
            session_breakdown: {
              '1000001': { resolved: 8, pending: 2, declined: 0 }, // valid
              '1000002': { resolved: 'x', pending: 1, declined: 0 }, // malformed slice
            },
          },
        ],
      }),
    })
    const run = await fetchLatestUploadRun(fetchWithAuth, 2027)
    expect(run?.session_breakdown).toEqual({
      '1000001': { resolved: 8, pending: 2, declined: 0 },
    })
  })

  it('preserves a well-formed session_breakdown unchanged', async () => {
    const fetchWithAuth = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        items: [
          {
            run_id: 'r1',
            created: 't',
            status_breakdown: { resolved: 5, pending: 1, declined: 0 },
            session_breakdown: { '1000001': { resolved: 5, pending: 1, declined: 0 } },
          },
        ],
      }),
    })
    const run = await fetchLatestUploadRun(fetchWithAuth, 2027)
    expect(run?.session_breakdown).toEqual({
      '1000001': { resolved: 5, pending: 1, declined: 0 },
    })
  })
})

describe('derivePhase with production status_breakdown shape', () => {
  it("returns 'done' when fresh debug row arrives with unprefixed keys (regression for #1043)", () => {
    const sync: SyncJobStatus = {
      name: 'bunk_requests',
      status: 'completed',
      startedAt: ago(5),
      finishedAt: ago(3),
    }
    const fresh: DebugPipelineRun = {
      run_id: 'r-prod',
      created: ago(1),
      status_breakdown: { resolved: 200, pending: 12, declined: 8 },
    }
    const csvUploadStartedAt = ago(6)
    const result = derivePhase(sync, fresh, csvUploadStartedAt)
    expect(result.phase).toBe('done')
    expect(result).toMatchObject({
      counts: { total: 220, autoMatched: 208, needReview: 12 },
      runId: 'r-prod',
    })
  })
})
