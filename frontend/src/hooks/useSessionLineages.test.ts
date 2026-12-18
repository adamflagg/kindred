import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { createElement } from 'react'
import { queryKeys } from '../utils/queryKeys'
import { sameSessionIn } from '../utils/sessionLineage'

const mockFetchWithAuth = vi.fn()
let authLoading = false

vi.mock('./useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: (...args: unknown[]) => mockFetchWithAuth(...args),
    isAuthenticated: true,
    isAuthLoading: authLoading,
  }),
}))

import { useSessionLineages } from './useSessionLineages'

const ENTRIES = [
  { year: 2025, cm_id: 9100001, key: 'SUM:ALPHA', role: 'member', position: 2025 },
  { year: 2026, cm_id: 9100002, key: 'SUM:ALPHA', role: 'member', position: 2026 },
]

function wrapper(client: QueryClient) {
  return ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children)
}

beforeEach(() => {
  vi.clearAllMocks()
  authLoading = false
  mockFetchWithAuth.mockResolvedValue({
    ok: true,
    status: 200,
    json: () => Promise.resolve({ entries: ENTRIES }),
  })
})

describe('useSessionLineages', () => {
  it('reads the lineage map through fetchWithAuth and serves a pairing map', async () => {
    const client = new QueryClient()
    const { result } = renderHook(() => useSessionLineages(), { wrapper: wrapper(client) })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(mockFetchWithAuth).toHaveBeenCalledWith('/api/metrics/session-lineages')
    const map = result.current.data
    expect(map && sameSessionIn(map, 2026, 9100002, 2025)).toEqual([9100001])
  })

  it('caches under the shared key with the app defaults (no override)', async () => {
    const client = new QueryClient()
    const { result } = renderHook(() => useSessionLineages(), { wrapper: wrapper(client) })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    const query = client.getQueryCache().find({ queryKey: queryKeys.sessionLineages() })
    expect(query).toBeDefined()
    expect((query?.options as { staleTime?: unknown }).staleTime).toBeUndefined()
  })

  it('waits for auth before fetching', () => {
    authLoading = true
    const client = new QueryClient()
    renderHook(() => useSessionLineages(), { wrapper: wrapper(client) })
    expect(mockFetchWithAuth).not.toHaveBeenCalled()
  })

  it('fails the query on an error response rather than serving an empty map', async () => {
    mockFetchWithAuth.mockResolvedValue({
      ok: false,
      status: 500,
      json: () => Promise.resolve({ detail: 'boom' }),
    })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { result } = renderHook(() => useSessionLineages(), { wrapper: wrapper(client) })
    await waitFor(() => expect(result.current.isError).toBe(true))
  })
})
