import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'

import { useMissingCabins } from './useMissingCabins'

vi.mock('../lib/pocketbase', () => ({
  pb: { authStore: { token: 'test-jwt', clear: vi.fn() }, send: vi.fn() },
}))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ isLoading: false, user: { id: 'u1' } }),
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
afterEach(() => vi.restoreAllMocks())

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
})
