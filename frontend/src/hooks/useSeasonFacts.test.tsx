import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { queryKeys } from '../utils/queryKeys'
import { useSetAidDeadline, useSetSessionPrices } from './useSeasonFacts'

const { mockFetchWithAuth } = vi.hoisted(() => ({ mockFetchWithAuth: vi.fn() }))
vi.mock('./useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: (...args: unknown[]) => mockFetchWithAuth(...args),
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))

const FACTS = { year: 2027, application_deadline: null, locked: false, prices: [] }

/** A client holding a cached what-if sensitivity read, so a test can see whether a write marks it stale. */
function clientWithSensitivity() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const key = queryKeys.aidScenarioSensitivity(2027, 'trail1', 'snap1')
  qc.setQueryData(key, { rows: [] })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  )
  return { qc, key, wrapper }
}

describe('season facts writes and the what-if sensitivity read', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockFetchWithAuth.mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve(FACTS),
    })
  })

  it('a price save refreshes sensitivity: its key is not its prices, which the server reads from the season', async () => {
    const { qc, key, wrapper } = clientWithSensitivity()
    const { result } = renderHook(() => useSetSessionPrices(), { wrapper })
    await act(async () => {
      await result.current.mutateAsync({
        year: 2027,
        prices: [
          { cm_id: 1000101, price: 4100, family_rate_standard: null, family_rate_infant: null },
        ],
      })
    })
    expect(qc.getQueryState(key)?.isInvalidated).toBe(true)
  })

  it.each([
    ['a price save', () => useSetSessionPrices(), { year: 2027, prices: [] }],
    ['a deadline save', () => useSetAidDeadline(), { year: 2027, deadline: null }],
  ] as const)(
    '%s refreshes the season once, so its read does not start over',
    async (_w, hook, body) => {
      const { qc, wrapper } = clientWithSensitivity()
      const spy = vi.spyOn(qc, 'invalidateQueries')
      const { result } = renderHook(
        hook as () => { mutateAsync: (b: unknown) => Promise<unknown> },
        {
          wrapper,
        }
      )
      await act(async () => {
        await result.current.mutateAsync(body)
      })
      expect(spy.mock.calls.filter(([f]) => f?.queryKey?.[0] === 'season-facts')).toHaveLength(1)
      expect(qc.getQueryData(queryKeys.seasonFacts(2027))).toEqual(FACTS)
    }
  )

  it('a deadline save leaves sensitivity alone (its answer is fixed by its key)', async () => {
    const { qc, key, wrapper } = clientWithSensitivity()
    const { result } = renderHook(() => useSetAidDeadline(), { wrapper })
    await act(async () => {
      await result.current.mutateAsync({ year: 2027, deadline: '2027-03-01' })
    })
    expect(qc.getQueryState(key)?.isInvalidated).toBe(false)
  })
})
