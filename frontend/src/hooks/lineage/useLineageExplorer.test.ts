import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createElement, type ReactNode } from 'react'
import { queryKeys } from '../../utils/queryKeys'

const mockFetchWithAuth = vi.fn()
let authLoading = false

vi.mock('../useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: (...args: unknown[]) => mockFetchWithAuth(...args),
    isAuthenticated: true,
    isAuthLoading: authLoading,
  }),
}))

import { useLineageExplorer } from './useLineageExplorer'

const BODY = {
  seasons: [2026, 2027],
  first_season: 2026,
  newest_season: 2027,
  tabs: [],
  sessions: [],
  untracked: {},
}

function wrapper(client: QueryClient) {
  return ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children)
}

beforeEach(() => {
  vi.clearAllMocks()
  authLoading = false
  mockFetchWithAuth.mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve(BODY) })
})

describe('useLineageExplorer', () => {
  it('reads the explorer through fetchWithAuth, under its own key', async () => {
    const client = new QueryClient()
    const { result } = renderHook(() => useLineageExplorer(), { wrapper: wrapper(client) })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(mockFetchWithAuth).toHaveBeenCalledWith('/api/session-lineages/explorer')
    expect(result.current.data).toEqual(BODY)
    expect(queryKeys.lineageExplorer()).toEqual(['lineage', 'explorer'])
    expect(client.getQueryData(queryKeys.lineageExplorer())).toEqual(BODY)
  })

  it('keeps the app default stale time: a second reader inside it does not fetch again', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: 60_000 } } })
    const first = renderHook(() => useLineageExplorer(), { wrapper: wrapper(client) })
    await waitFor(() => expect(first.result.current.isSuccess).toBe(true))
    const second = renderHook(() => useLineageExplorer(), { wrapper: wrapper(client) })
    await waitFor(() => expect(second.result.current.isSuccess).toBe(true))
    expect(mockFetchWithAuth).toHaveBeenCalledTimes(1)
  })

  it('waits for sign-in', () => {
    authLoading = true
    renderHook(() => useLineageExplorer(), { wrapper: wrapper(new QueryClient()) })
    expect(mockFetchWithAuth).not.toHaveBeenCalled()
  })

  it('turns a refusal into an error with the server words', async () => {
    mockFetchWithAuth.mockResolvedValue({
      ok: false,
      status: 403,
      json: () => Promise.resolve({ detail: 'Not allowed' }),
    })
    const { result } = renderHook(() => useLineageExplorer(), {
      wrapper: wrapper(new QueryClient({ defaultOptions: { queries: { retry: false } } })),
    })
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current.error?.message).toBe('Not allowed')
  })
})
