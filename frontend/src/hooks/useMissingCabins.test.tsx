import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'

import { useMissingCabins } from './useMissingCabins'
import type { SyncStatusResponse } from './useSyncStatusAPI'

vi.mock('../lib/pocketbase', () => ({
  pb: { authStore: { token: 'test-jwt', clear: vi.fn() }, send: vi.fn() },
}))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ isLoading: false, user: { id: 'u1' } }),
}))
// The payload each status read gives, by the season asked for ('any' = no season).
const statuses = vi.hoisted((): Record<string, unknown> => ({}))
vi.mock('./useSyncStatusAPI', () => ({
  useSyncStatusAPI: (opts: { year?: number } = {}) => ({
    data: (statuses[opts.year ?? 'any'] ?? null) as SyncStatusResponse | null,
  }),
}))

let client: QueryClient
let fetchSpy: MockInstance<typeof fetch>

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  fetchSpy = vi.spyOn(globalThis, 'fetch')
})
afterEach(() => {
  delete statuses['any']
  vi.restoreAllMocks()
})

describe('useMissingCabins', () => {
  it('reads the seasons with the auth header', async () => {
    const seasons = [
      { year: 2022, sessions: 3, campers: 240, without_cabin: 240, none_placed: true },
    ]
    fetchSpy.mockResolvedValue(new Response(JSON.stringify({ seasons }), { status: 200 }))
    const { result } = renderHook(() => useMissingCabins(), { wrapper })
    await waitFor(() => expect(result.current.data).toEqual(seasons))
    const [url, init] = fetchSpy.mock.calls[0]!
    expect(url).toBe('/api/custom/sync/missing-cabins')
    expect(new Headers((init as RequestInit).headers).get('Authorization')).toBe('Bearer test-jwt')
  })

  it('errors on a failed read', async () => {
    fetchSpy.mockResolvedValue(new Response('{"error":"x"}', { status: 500 }))
    const { result } = renderHook(() => useMissingCabins(), { wrapper })
    await waitFor(() => expect(result.current.isError).toBe(true))
  })

  // The way out of the line is a run for that old season, which can finish while Manage > Sync shows
  // another one. So the read goes by each job's latest run of any season.
  it.each(['sessions', 'attendees', 'bunk_assignments'])(
    'asks again when a %s run of any season finishes',
    async (job) => {
      fetchSpy.mockImplementation(() => Promise.resolve(new Response('{"seasons":[]}')))
      const run = (end_time: string) => ({ [job]: { status: 'success', end_time } })
      statuses['any'] = run('2026-12-30T11:20:00Z')
      const { result, rerender } = renderHook(() => useMissingCabins(), { wrapper })
      await waitFor(() => expect(result.current.data).toEqual([]))
      expect(fetchSpy).toHaveBeenCalledTimes(1)
      statuses['any'] = run('2026-12-31T11:20:00Z')
      rerender()
      await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2))
    }
  )

  // A run that finished while nobody had the page open was seen by no one.
  it('asks again when the page is opened again, however fresh the last answer is', async () => {
    client.setDefaultOptions({ queries: { retry: false, staleTime: 30 * 60 * 1000 } })
    client.setQueryData(['missing-cabins'], [{ year: 2022 }])
    fetchSpy.mockResolvedValue(new Response('{"seasons":[]}'))
    const { result } = renderHook(() => useMissingCabins(), { wrapper })
    await waitFor(() => expect(result.current.data).toEqual([]))
  })
})
