/** The Past seasons tab's read (#3526): fetchWithAuth's JWT, under the prefix every aid write refreshes. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'

import { THORNQUIST } from '../../components/camperships/household/pastSeasonsFixtures'
import { queryKeys } from '../../utils/queryKeys'
import { useAidPastSeasons } from './useAidPastSeasons'

vi.mock('../../lib/pocketbase', () => ({
  pb: { authStore: { token: 'test-jwt', clear: vi.fn() } },
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ isLoading: false, user: { id: 'u1' } }),
}))
vi.mock('../usePermissions', () => ({
  usePermissions: () => ({ hasPermission: (p: string) => p === 'financial_aid.view' }),
}))
vi.mock('../useCurrentYear', () => ({ useYear: () => 2027 }))

let client: QueryClient
let fetchSpy: MockInstance<typeof fetch>

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

beforeEach(() => {
  // The app's own retry rule is replaced by the hook's, so no retry: false here.
  client = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } })
  fetchSpy = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(() =>
      Promise.resolve(new Response(JSON.stringify(THORNQUIST), { status: 200 }))
    )
})
afterEach(() => fetchSpy.mockRestore())

describe('useAidPastSeasons', () => {
  it('reads the family’s seasons through fetchWithAuth, carrying the PocketBase JWT', async () => {
    const { result } = renderHook(() => useAidPastSeasons(1000001), { wrapper })
    await waitFor(() => expect(result.current.data?.household_cm_id).toBe(1000001))
    const [url, options] = fetchSpy.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/financial-aid/household-page/2027/1000001/past-seasons')
    expect(new Headers(options.headers).get('Authorization')).toBe('Bearer test-jwt')
  })

  it('is kept under the household page’s prefix, apart from the page itself, so a write refreshes both', () => {
    const key = queryKeys.aidPastSeasons(2027, 1000001)
    expect(key.slice(0, 2)).toEqual(queryKeys.aidHouseholdPagePrefix())
    expect(key).not.toEqual(queryKeys.aidHouseholdPage(2027, 1000001))
  })

  it('says a failed read at once, without retrying the server', async () => {
    fetchSpy.mockImplementation(() =>
      Promise.resolve(new Response(JSON.stringify({ detail: 'busy' }), { status: 500 }))
    )
    const { result } = renderHook(() => useAidPastSeasons(1000001), { wrapper })
    await waitFor(() => expect(result.current.error).not.toBeNull())
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })
})
