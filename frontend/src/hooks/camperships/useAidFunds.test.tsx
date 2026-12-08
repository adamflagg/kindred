/** useAidFunds: every fund with the season's terms (who-pays spec §5). `useApiWithAuth` is NOT mocked. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'

import { FUNDS_2027 } from '../../components/camperships/money/fundsFixtures'
import { invalidateAidMoneyQueries, queryKeys } from '../../utils/queryKeys'
import { useAidFunds } from './useAidFunds'

vi.mock('../../lib/pocketbase', () => ({
  pb: { authStore: { token: 'test-jwt', clear: vi.fn() } },
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ isLoading: false, user: { id: 'u1' } }),
}))
let granted: string[] = []
vi.mock('../usePermissions', () => ({
  usePermissions: () => ({ hasPermission: (p: string) => granted.includes(p) }),
}))
vi.mock('../useCurrentYear', () => ({ useYear: () => 2027 }))

let client: QueryClient
let fetchSpy: MockInstance<typeof fetch>

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  fetchSpy = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(() =>
      Promise.resolve(new Response(JSON.stringify(FUNDS_2027), { status: 200 }))
    )
})
afterEach(() => fetchSpy.mockRestore())

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('useAidFunds', () => {
  it("reads every fund with the season's terms, through fetchWithAuth, for a view holder", async () => {
    granted = ['financial_aid.view']
    const { result } = renderHook(() => useAidFunds(), { wrapper })
    await waitFor(() => expect(result.current.data).toEqual(FUNDS_2027))
    const [url, options] = fetchSpy.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/financial-aid/funds?year=2027')
    expect(new Headers(options.headers).get('Authorization')).toBe('Bearer test-jwt')
  })

  it('reads it for grantors alone too (development edits funds)', async () => {
    granted = ['financial_aid.grantors']
    const { result } = renderHook(() => useAidFunds(), { wrapper })
    await waitFor(() => expect(result.current.data).toEqual(FUNDS_2027))
  })

  it('reads nothing for summary alone, or when the page turns it off', async () => {
    granted = ['financial_aid.summary']
    renderHook(() => useAidFunds(), { wrapper })
    granted = ['financial_aid.view']
    renderHook(() => useAidFunds({ enabled: false }), { wrapper })
    await settle()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('sits under the funds prefix, which a registry write refreshes (and no other write does)', () => {
    expect(queryKeys.aidFunds(2027).slice(0, 2)).toEqual(queryKeys.aidFundsPrefix())
    expect(queryKeys.aidFunds(2027)).not.toEqual(queryKeys.aidFunds(2028))
    const keysOf = (options: { registry?: boolean }) => {
      const invalidateQueries = vi.fn()
      void invalidateAidMoneyQueries({ invalidateQueries }, options)
      return invalidateQueries.mock.calls.map(
        ([args]) => (args as { queryKey: unknown[] }).queryKey
      )
    }
    expect(keysOf({ registry: true })).toContainEqual(queryKeys.aidFundsPrefix())
    expect(keysOf({})).not.toContainEqual(queryKeys.aidFundsPrefix())
  })
})
