/**
 * useTypedCongregation: what the family typed for their synagogue.
 *
 * `useApiWithAuth` is deliberately not mocked (as in useCamperJourney.test.tsx):
 * the assertions read what reaches the network.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'

import { useTypedCongregation } from './useTypedCongregation'

const PERSON = 3000001

vi.mock('../../lib/pocketbase', () => ({
  pb: { authStore: { token: 'test-jwt', clear: vi.fn() } },
}))

const auth = { value: { isLoading: false, user: { id: 'u1' } } }
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => auth.value }))

let client: QueryClient
let fetchSpy: MockInstance<typeof fetch>

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  auth.value = { isLoading: false, user: { id: 'u1' } }
  fetchSpy = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(() =>
      Promise.resolve(new Response(JSON.stringify({ typed: 'Beth One, Kol Two' }), { status: 200 }))
    )
})

afterEach(() => {
  fetchSpy.mockRestore()
})

describe('useTypedCongregation', () => {
  it('reads the answer for the person and the year the page shows, signed in', async () => {
    const { result } = renderHook(() => useTypedCongregation(PERSON, 2025), { wrapper })
    await waitFor(() => expect(result.current).toBe('Beth One, Kol Two'))

    const [url, options] = fetchSpy.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/campers/3000001/congregation?year=2025')
    expect(new Headers(options.headers).get('Authorization')).toBe('Bearer test-jwt')
  })

  it('waits for auth', async () => {
    auth.value = { isLoading: true, user: { id: 'u1' } }
    renderHook(() => useTypedCongregation(PERSON, 2025), { wrapper })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('is null when the read fails, so the tidied name stands alone', async () => {
    fetchSpy.mockImplementation(() => Promise.resolve(new Response('{}', { status: 500 })))
    const { result } = renderHook(() => useTypedCongregation(PERSON, 2025), { wrapper })
    await waitFor(() => expect(client.getQueryCache().getAll()[0]?.state.status).toBe('error'))
    expect(result.current).toBeNull()
  })
})
