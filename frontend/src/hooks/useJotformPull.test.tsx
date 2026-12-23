/**
 * useJotformPull (kindred#2828): the Jotform tab starts the pull the way the
 * Sync tab does (the individual-sync route), then watches the job's status and
 * refreshes the tab's forms and queue once THAT run has finished — a pull only
 * started would refresh nothing, because the job runs in the background.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { queryKeys } from '../utils/queryKeys'
import { JOTFORM_SYNC_ID, useJotformPull } from './useJotformAdmin'

const send = vi.fn()
vi.mock('../lib/pocketbase', () => ({
  pb: {
    send: (...args: unknown[]) => send(...args) as unknown,
    authStore: { token: 'test-jwt', isValid: true, onChange: () => () => {}, clear: vi.fn() },
  },
}))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ isLoading: false, user: { id: 'u1' } }),
}))
vi.mock('react-hot-toast', () => {
  const toast = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() })
  return { default: toast }
})

let client: QueryClient
let job: { status: string; end_time?: string }
let primary: number | undefined

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

function jotformInvalidations(spy: ReturnType<typeof vi.spyOn>): number {
  return spy.mock.calls.filter(
    (call: unknown[]) =>
      JSON.stringify((call[0] as { queryKey?: unknown } | undefined)?.queryKey) ===
      JSON.stringify(queryKeys.jotformPrefix())
  ).length
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  job = { status: 'success', end_time: '2026-09-24T08:00:00Z' }
  primary = undefined
  send.mockReset()
  send.mockImplementation((path: string) => {
    if (path === '/api/custom/sync/status') {
      return Promise.resolve({ [JOTFORM_SYNC_ID]: { ...job }, _configured_year: primary })
    }
    return Promise.resolve({ status: 'started' })
  })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('useJotformPull', () => {
  it('starts the Jotform job and refreshes the tab only once that run finishes', async () => {
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const { result } = renderHook(() => useJotformPull(), { wrapper })
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith('/api/custom/sync/status', expect.anything())
    )

    await act(async () => {
      await result.current.pull()
    })
    expect(send).toHaveBeenCalledWith('/api/custom/sync/jotform-submissions', { method: 'POST' })
    expect(result.current.isPulling).toBe(true)

    // Still the previous run's end: nothing is refreshed yet.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3100)
    })
    expect(jotformInvalidations(invalidate)).toBe(0)

    job = { status: 'running', end_time: '2026-09-24T08:00:00Z' }
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3100)
    })
    expect(jotformInvalidations(invalidate)).toBe(0)

    job = { status: 'success', end_time: '2026-09-24T09:00:00Z' }
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3100)
    })
    await waitFor(() => expect(jotformInvalidations(invalidate)).toBe(1))
    expect(result.current.isPulling).toBe(false)
  })

  it('stops polling the sync status once that run has finished', async () => {
    // useSyncStatusAPI: "The caller is responsible for dropping [forcePolling]
    // again". Left on, every card polls every 3 s for as long as the tab is open.
    const { result } = renderHook(() => useJotformPull(), { wrapper })
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith('/api/custom/sync/status', expect.anything())
    )
    await act(async () => {
      await result.current.pull()
    })
    job = { status: 'success', end_time: '2026-09-24T09:00:00Z' }
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3100)
    })
    await waitFor(() => expect(result.current.isPulling).toBe(false))

    const statusCalls = () =>
      send.mock.calls.filter((call: unknown[]) => call[0] === '/api/custom/sync/status').length
    const before = statusCalls()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15000)
    })
    expect(statusCalls()).toBe(before)
  })

  // Plan Review Focus 1: after the Oct 15 rollover the October adult weekends are the prior
  // season. Pull now on that season's tab must pull that season's forms.
  it('pulls Jotform for the season the admin is viewing', async () => {
    primary = 2027
    const { result } = renderHook(() => useJotformPull(2026), { wrapper })
    await waitFor(() => expect(client.getQueryData(queryKeys.syncStatus())).toBeTruthy())
    await act(async () => {
      await result.current.pull()
    })
    expect(send).toHaveBeenCalledWith('/api/custom/sync/jotform-submissions?year=2026', {
      method: 'POST',
    })
  })

  it('pulls the primary with no year, as before', async () => {
    primary = 2027
    const { result } = renderHook(() => useJotformPull(2027), { wrapper })
    await waitFor(() => expect(client.getQueryData(queryKeys.syncStatus())).toBeTruthy())
    await act(async () => {
      await result.current.pull()
    })
    expect(send).toHaveBeenCalledWith('/api/custom/sync/jotform-submissions', { method: 'POST' })
  })

  it('does not watch a pull the server refused', async () => {
    send.mockImplementation((path: string) =>
      path === '/api/custom/sync/status'
        ? Promise.resolve({ [JOTFORM_SYNC_ID]: { ...job } })
        : Promise.reject(new Error('Jotform Submissions sync is already running.'))
    )
    const { result } = renderHook(() => useJotformPull(), { wrapper })
    await act(async () => {
      await result.current.pull()
    })
    expect(result.current.isPulling).toBe(false)
  })

  // kindred#3666: the weekend header's Refresh Jotform announces how the run ended.
  describe('onFinish', () => {
    const poll = async () => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3100)
      })
    }

    it.each([
      ['success', 'success'],
      ['failed', 'failed'],
    ])('reports a %s run once, and refreshes the tab either way', async (status, outcome) => {
      const invalidate = vi.spyOn(client, 'invalidateQueries')
      const onFinish = vi.fn()
      const { result } = renderHook(() => useJotformPull(undefined, { onFinish }), { wrapper })
      await act(async () => {
        await result.current.pull()
      })
      await poll()
      expect(onFinish).not.toHaveBeenCalled()

      // A pull that failed on one form still stored the others.
      job = { status, end_time: '2026-09-24T09:00:00Z' }
      await poll()
      await waitFor(() => expect(onFinish).toHaveBeenCalledWith(outcome))
      await poll()
      expect(onFinish).toHaveBeenCalledTimes(1)
      expect(jotformInvalidations(invalidate)).toBe(1)
    })

    it('does not take a run that ended before the press for its own', async () => {
      // The header sits mounted for hours with polling off, so the cached
      // status can predate the nightly pull.
      const onFinish = vi.fn()
      const { result } = renderHook(() => useJotformPull(undefined, { onFinish }), { wrapper })
      await waitFor(() => expect(client.getQueryData(queryKeys.syncStatus())).toBeTruthy())
      job = { status: 'success', end_time: '2026-09-25T08:00:00Z' }

      await act(async () => {
        await result.current.pull()
      })
      await poll()
      expect(onFinish).not.toHaveBeenCalled()
      expect(result.current.isPulling).toBe(true)

      job = { status: 'success', end_time: '2026-09-25T15:00:00Z' }
      await poll()
      await waitFor(() => expect(onFinish).toHaveBeenCalledTimes(1))
    })

    it('says nothing when the server lost the run', async () => {
      const onFinish = vi.fn()
      const { result } = renderHook(() => useJotformPull(undefined, { onFinish }), { wrapper })
      await act(async () => {
        await result.current.pull()
      })
      job = { status: 'idle' }
      await poll()
      expect(onFinish).not.toHaveBeenCalled()
    })

    it('picks up a pull already running, so leaving the page and coming back loses nothing', async () => {
      job = { status: 'running' }
      const onFinish = vi.fn()
      const { result } = renderHook(() => useJotformPull(undefined, { onFinish }), { wrapper })
      await waitFor(() => expect(result.current.isPulling).toBe(true))
      job = { status: 'success', end_time: '2026-09-24T09:00:00Z' }
      await poll()
      await waitFor(() => expect(onFinish).toHaveBeenCalledWith('success'))
      expect(result.current.isPulling).toBe(false)
    })

    it('leaves a caller that announces nothing (the admin card) idle under someone else’s run', async () => {
      job = { status: 'running' }
      const { result } = renderHook(() => useJotformPull(), { wrapper })
      await waitFor(() => expect(client.getQueryData(queryKeys.syncStatus())).toBeTruthy())
      expect(result.current.isPulling).toBe(false)
    })
  })
})
