import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useCsvPipelineStatus, pollIntervalForPhase } from './useCsvPipelineStatus'
import { CSV_UPLOAD_STORAGE_KEY } from '../services/csvPipelineStatus'
import { queryKeys } from '../utils/queryKeys'

vi.mock('./useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    fetchWithAuth: (globalThis as any).__mockFetch,
  }),
}))

function makeWrapper() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  }
  return Wrapper
}

beforeEach(() => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ;(globalThis as any).__mockFetch = undefined
  // The global setup file mocks localStorage with vi.fn() that returns undefined.
  // Override with a functional in-memory store for this suite so the CSV upload
  // marker round-trips correctly.
  const store = new Map<string, string>()
  vi.mocked(localStorage.getItem).mockImplementation((k: string) => store.get(k) ?? null)
  vi.mocked(localStorage.setItem).mockImplementation((k: string, v: string) => {
    store.set(k, v)
  })
  vi.mocked(localStorage.removeItem).mockImplementation((k: string) => {
    store.delete(k)
  })
})

describe('useCsvPipelineStatus', () => {
  it('returns idle phase when both sources are empty', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(globalThis as any).__mockFetch = vi.fn(async (url: string) => {
      if (url.includes('sync/status')) {
        return { ok: true, json: async () => ({ _daily_sync_running: false }) } as Response
      }
      return { ok: true, json: async () => ({ items: [] }) } as Response
    })
    const { result } = renderHook(() => useCsvPipelineStatus(), { wrapper: makeWrapper() })
    await waitFor(() => expect(result.current.data?.phase).toBe('idle'))
  })

  it('returns importing phase when bunk_requests is running and CSV upload context exists', async () => {
    const startedAt = new Date().toISOString()
    localStorage.setItem(CSV_UPLOAD_STORAGE_KEY, startedAt)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(globalThis as any).__mockFetch = vi.fn(async (url: string) => {
      if (url.includes('sync/status')) {
        return {
          ok: true,
          json: async () => ({
            bunk_requests: { type: 'bunk_requests', status: 'running', start_time: startedAt },
          }),
        } as Response
      }
      return { ok: true, json: async () => ({ items: [] }) } as Response
    })
    const { result } = renderHook(() => useCsvPipelineStatus(), { wrapper: makeWrapper() })
    await waitFor(() => expect(result.current.data?.phase).toBe('importing'))
  })

  describe('an upload waiting in the queue', () => {
    const waiting = {
      bunk_requests: { status: 'running', start_time: new Date(Date.now() - 60_000).toISOString() },
      _queue: [{ id: 'q1', type: 'csv_upload', service: 'bunk_requests', year: 2026, position: 1 }],
    }
    const serve = (payload: unknown) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ;(globalThis as any).__mockFetch = vi.fn(
        async (url: string) =>
          ({
            ok: true,
            json: async () => (url.includes('sync/status') ? payload : { items: [] }),
          }) as Response
      )
    }

    it('reads as queued, whatever the run ahead of it is doing', async () => {
      localStorage.setItem(CSV_UPLOAD_STORAGE_KEY, new Date().toISOString())
      serve(waiting)
      const { result } = renderHook(() => useCsvPipelineStatus(), { wrapper: makeWrapper() })
      await waitFor(() => expect(result.current.data?.phase).toBe('queued'))
      expect(pollIntervalForPhase('queued')).toBe(2000)
    })

    it("is still this browser's when it starts long after the upload", async () => {
      const uploadedAt = Date.now() - 45 * 60_000
      localStorage.setItem(CSV_UPLOAD_STORAGE_KEY, new Date(uploadedAt).toISOString())
      serve(waiting)
      const { result } = renderHook(() => useCsvPipelineStatus(), { wrapper: makeWrapper() })
      await waitFor(() => expect(result.current.data?.phase).toBe('queued'))

      serve({ bunk_requests: { status: 'running', start_time: new Date().toISOString() } })
      const { result: later } = renderHook(() => useCsvPipelineStatus(), { wrapper: makeWrapper() })
      await waitFor(() => expect(later.current.data?.phase).toBe('importing'))
    })

    it('is followed when no page was open while it waited', async () => {
      localStorage.setItem(CSV_UPLOAD_STORAGE_KEY, new Date().toISOString())
      serve(waiting)
      const { result } = renderHook(() => useCsvPipelineStatus(), { wrapper: makeWrapper() })
      await waitFor(() => expect(result.current.data?.phase).toBe('queued'))

      // The page was left then, and the upload got its turn half an hour later.
      localStorage.setItem(CSV_UPLOAD_STORAGE_KEY, new Date(Date.now() - 30 * 60_000).toISOString())
      serve({ bunk_requests: { status: 'running', start_time: new Date().toISOString() } })
      const { result: later } = renderHook(() => useCsvPipelineStatus(), { wrapper: makeWrapper() })
      await waitFor(() => expect(later.current.data?.phase).toBe('importing'))
    })

    it('is not taken for the import it waited behind', async () => {
      const ahead = { status: 'running', start_time: new Date(Date.now() - 300_000).toISOString() }
      localStorage.setItem(CSV_UPLOAD_STORAGE_KEY, new Date().toISOString())
      serve({ ...waiting, bunk_requests: ahead })
      const { result } = renderHook(() => useCsvPipelineStatus(), { wrapper: makeWrapper() })
      await waitFor(() => expect(result.current.data?.phase).toBe('queued'))

      // Out of the queue, but its own import has not started yet.
      serve({ bunk_requests: { ...ahead, status: 'completed' } })
      const { result: later } = renderHook(() => useCsvPipelineStatus(), { wrapper: makeWrapper() })
      await waitFor(() => expect(later.current.data?.phase).toBe('idle'))
    })

    it("shows nothing for someone else's upload", async () => {
      serve(waiting)
      const { result } = renderHook(() => useCsvPipelineStatus(), { wrapper: makeWrapper() })
      await waitFor(() => expect(result.current.data?.phase).toBe('idle'))
      expect(localStorage.getItem(CSV_UPLOAD_STORAGE_KEY)).toBeNull()
    })
  })

  it('returns idle when bunk_requests is running but no CSV upload context (cron)', async () => {
    const startedAt = new Date().toISOString()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(globalThis as any).__mockFetch = vi.fn(async (url: string) => {
      if (url.includes('sync/status')) {
        return {
          ok: true,
          json: async () => ({
            bunk_requests: { type: 'bunk_requests', status: 'running', start_time: startedAt },
          }),
        } as Response
      }
      return { ok: true, json: async () => ({ items: [] }) } as Response
    })
    const { result } = renderHook(() => useCsvPipelineStatus(), { wrapper: makeWrapper() })
    await waitFor(() => expect(result.current.data?.phase).toBe('idle'))
  })

  it("follows the upload's matching run, not only its import", async () => {
    const at = (secondsAgo: number) => new Date(Date.now() - secondsAgo * 1000).toISOString()
    localStorage.setItem(CSV_UPLOAD_STORAGE_KEY, at(60))
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(globalThis as any).__mockFetch = vi.fn(async (url: string) => {
      const payload = {
        bunk_requests: { status: 'success', start_time: at(59), end_time: at(50) },
        process_requests: {
          status: 'failed',
          start_time: at(49),
          end_time: at(40),
          error: 'The matching service did not answer.',
        },
      }
      return {
        ok: true,
        json: async () => (url.includes('sync/status') ? payload : { items: [] }),
      } as Response
    })
    const { result } = renderHook(() => useCsvPipelineStatus(), { wrapper: makeWrapper() })
    await waitFor(() =>
      expect(result.current.data).toMatchObject({
        phase: 'error',
        step: 'matching',
        message: 'The matching service did not answer.',
      })
    )
  })

  it('does not call a run done without its numbers when only the read of them failed', async () => {
    const at = (secondsAgo: number) => new Date(Date.now() - secondsAgo * 1000).toISOString()
    localStorage.setItem(CSV_UPLOAD_STORAGE_KEY, at(60))
    const payload = {
      bunk_requests: { status: 'success', start_time: at(59), end_time: at(50) },
      process_requests: {
        status: 'success',
        start_time: at(49),
        end_time: at(40),
        summary: { created: 12 },
      },
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(globalThis as any).__mockFetch = vi.fn(async (url: string) =>
      url.includes('sync/status')
        ? ({ ok: true, json: async () => payload } as Response)
        : ({ ok: false, status: 500 } as Response)
    )
    const { result } = renderHook(() => useCsvPipelineStatus(), { wrapper: makeWrapper() })
    await waitFor(() => expect(result.current.isFetched).toBe(true))
    expect(result.current.isError).toBe(true)
    expect(result.current.data).toBeUndefined()
  })

  it('returns done phase with mapped counts when fresh debug row exists and CSV context present', async () => {
    const startedAt = new Date(Date.now() - 5 * 60_000).toISOString()
    const finishedAt = new Date(Date.now() - 3 * 60_000).toISOString()
    const debugCreated = new Date(Date.now() - 1 * 60_000).toISOString()
    localStorage.setItem(CSV_UPLOAD_STORAGE_KEY, startedAt)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(globalThis as any).__mockFetch = vi.fn(async (url: string) => {
      if (url.includes('sync/status')) {
        return {
          ok: true,
          json: async () => ({
            bunk_requests: {
              type: 'bunk_requests',
              status: 'completed',
              start_time: startedAt,
              end_time: finishedAt,
            },
          }),
        } as Response
      }
      return {
        ok: true,
        json: async () => ({
          items: [
            {
              run_id: 'r-done',
              created: debugCreated,
              status_breakdown: { resolved: 18, pending: 4, declined: 2 },
            },
          ],
        }),
      } as Response
    })
    const { result } = renderHook(() => useCsvPipelineStatus(), { wrapper: makeWrapper() })
    await waitFor(() => expect(result.current.data?.phase).toBe('done'))
    expect(result.current.data).toMatchObject({
      runId: 'r-done',
      counts: { total: 24, autoMatched: 20, needReview: 4 },
    })
  })

  it('exposes errors from fetchers via React Query error state', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(globalThis as any).__mockFetch = vi.fn(async () => ({ ok: false, status: 500 }) as Response)
    const { result } = renderHook(() => useCsvPipelineStatus(), { wrapper: makeWrapper() })
    await waitFor(() => expect(result.current.isError).toBe(true))
  })

  it('still derives phase from sync when debug fetch fails (with CSV context)', async () => {
    const startedAt = new Date(Date.now() - 5 * 60_000).toISOString()
    const finishedAt = new Date(Date.now() - 3 * 60_000).toISOString()
    localStorage.setItem(CSV_UPLOAD_STORAGE_KEY, startedAt)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(globalThis as any).__mockFetch = vi.fn(async (url: string) => {
      if (url.includes('sync/status')) {
        return {
          ok: true,
          json: async () => ({
            bunk_requests: {
              type: 'bunk_requests',
              status: 'completed',
              start_time: startedAt,
              end_time: finishedAt,
            },
          }),
        } as Response
      }
      return { ok: false, status: 500 } as Response
    })
    const { result } = renderHook(() => useCsvPipelineStatus(), { wrapper: makeWrapper() })
    await waitFor(() => expect(result.current.data?.phase).toBe('matching'))
  })

  it.each([
    ['idle (no marker)', 'idle', false],
    ['importing', 'importing', 2000],
    ['matching', 'matching', 2000],
    ['done (marker irrelevant)', 'done', false],
    ['error (marker irrelevant)', 'error', false],
  ] as const)('pollIntervalForPhase(%s) returns %s', (_label, phase, expected) => {
    expect(pollIntervalForPhase(phase)).toBe(expected)
  })

  describe('pollIntervalForPhase with CSV upload marker', () => {
    it('polls actively when phase is idle and a recent upload marker is present (sync not yet started)', () => {
      localStorage.setItem(CSV_UPLOAD_STORAGE_KEY, new Date().toISOString())
      expect(pollIntervalForPhase('idle')).toBe(2000)
    })

    it('continues polling between 5 and 10 minutes after upload (poll window matches proximity window)', () => {
      // 7 min old marker — outside the old 5-min POST_UPLOAD_POLL_WINDOW_MS but
      // inside the 10-min CSV_UPLOAD_PROXIMITY_MS. Polling should still be active
      // so we don't miss a slow-starting backend sync that derivePhase would
      // still attribute correctly.
      const marker = new Date(Date.now() - 7 * 60_000).toISOString()
      localStorage.setItem(CSV_UPLOAD_STORAGE_KEY, marker)
      expect(pollIntervalForPhase('idle')).toBe(2000)
    })

    it('stops polling once the upload marker exceeds the proximity window', () => {
      const marker = new Date(Date.now() - 11 * 60_000).toISOString()
      localStorage.setItem(CSV_UPLOAD_STORAGE_KEY, marker)
      expect(pollIntervalForPhase('idle')).toBe(false)
    })

    it('does not poll on done even with a recent marker (avoids wasted polling after success)', () => {
      localStorage.setItem(CSV_UPLOAD_STORAGE_KEY, new Date().toISOString())
      expect(pollIntervalForPhase('done')).toBe(false)
    })

    it('does not poll on error even with a recent marker', () => {
      localStorage.setItem(CSV_UPLOAD_STORAGE_KEY, new Date().toISOString())
      expect(pollIntervalForPhase('error')).toBe(false)
    })
  })
})

// fix 5 (#3198): the page's two /api/custom/sync/status pollers share one cache entry,
// the unqualified queryKeys.syncStatus() that useSyncStatusAPI reads.
describe('useCsvPipelineStatus shares the sync-status read', () => {
  function makeClientWrapper() {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    function Wrapper({ children }: { children: ReactNode }) {
      return <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    }
    return { qc, Wrapper }
  }

  it('derives the phase from a fresh shared sync-status payload without fetching its own', async () => {
    const startedAt = new Date().toISOString()
    localStorage.setItem(CSV_UPLOAD_STORAGE_KEY, startedAt)
    const mockFetch = vi.fn(async (url: string) => {
      if (url.includes('sync/status')) throw new Error('second sync/status request')
      return { ok: true, json: async () => ({ items: [] }) } as Response
    })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(globalThis as any).__mockFetch = mockFetch
    const { qc, Wrapper } = makeClientWrapper()
    qc.setQueryData(queryKeys.syncStatus(), {
      bunk_requests: { status: 'running', start_time: startedAt },
    })

    const { result } = renderHook(() => useCsvPipelineStatus(), { wrapper: Wrapper })

    await waitFor(() => expect(result.current.data?.phase).toBe('importing'))
    expect(mockFetch.mock.calls.some(([url]) => String(url).includes('sync/status'))).toBe(false)
  })

  it('puts the payload it fetches into the shared entry', async () => {
    const payload = { _daily_sync_running: false }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(globalThis as any).__mockFetch = vi.fn(async (url: string) => {
      if (url.includes('sync/status')) return { ok: true, json: async () => payload } as Response
      return { ok: true, json: async () => ({ items: [] }) } as Response
    })
    const { qc, Wrapper } = makeClientWrapper()

    const { result } = renderHook(() => useCsvPipelineStatus(), { wrapper: Wrapper })

    await waitFor(() => expect(result.current.data?.phase).toBe('idle'))
    expect(qc.getQueryData(queryKeys.syncStatus())).toEqual(payload)
  })

  it('refetches a stale shared payload rather than reading it forever', async () => {
    const startedAt = new Date().toISOString()
    localStorage.setItem(CSV_UPLOAD_STORAGE_KEY, startedAt)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(globalThis as any).__mockFetch = vi.fn(async (url: string) => {
      if (url.includes('sync/status')) {
        return {
          ok: true,
          json: async () => ({ bunk_requests: { status: 'running', start_time: startedAt } }),
        } as Response
      }
      return { ok: true, json: async () => ({ items: [] }) } as Response
    })
    const { qc, Wrapper } = makeClientWrapper()
    // An idle payload from well before the upload: the poll must not be satisfied by it.
    qc.setQueryData(
      queryKeys.syncStatus(),
      { _daily_sync_running: false },
      {
        updatedAt: Date.now() - 60_000,
      }
    )

    const { result } = renderHook(() => useCsvPipelineStatus(), { wrapper: Wrapper })

    await waitFor(() => expect(result.current.data?.phase).toBe('importing'))
  })

  it('still surfaces an unauthorized sync-status read as an error', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(globalThis as any).__mockFetch = vi.fn(async (url: string) => {
      if (url.includes('sync/status')) return { ok: false, status: 401 } as Response
      return { ok: true, json: async () => ({ items: [] }) } as Response
    })
    const { Wrapper } = makeClientWrapper()
    const { result } = renderHook(() => useCsvPipelineStatus(), { wrapper: Wrapper })
    await waitFor(() => expect(result.current.isError).toBe(true))
  })
})
