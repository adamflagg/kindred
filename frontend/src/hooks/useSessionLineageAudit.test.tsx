import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'

import { useSessionLineageAudit } from './useSessionLineageAudit'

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

describe('useSessionLineageAudit', () => {
  it('reads the audit endpoint with the auth header', async () => {
    const body = {
      loaded: true,
      unreviewed: [{ year: 2027, cm_id: 9100001, name: 'Session A', kind: 'unreviewed_new_id' }],
      length_changed: [],
      rows_without_session: 0,
    }
    fetchSpy.mockResolvedValue(new Response(JSON.stringify(body), { status: 200 }))
    const { result } = renderHook(() => useSessionLineageAudit(), { wrapper })
    await waitFor(() => expect(result.current.data).toEqual(body))
    const [url, init] = fetchSpy.mock.calls[0]!
    expect(url).toBe('/api/custom/lineage/audit')
    expect(new Headers((init as RequestInit).headers).get('Authorization')).toBe('Bearer test-jwt')
  })

  it('errors on a failed read', async () => {
    fetchSpy.mockResolvedValue(new Response('{"error":"x"}', { status: 500 }))
    const { result } = renderHook(() => useSessionLineageAudit(), { wrapper })
    await waitFor(() => expect(result.current.isError).toBe(true))
  })
})
