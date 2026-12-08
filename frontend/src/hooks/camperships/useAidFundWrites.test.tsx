/** Money › Funders' fund writes: the wire, and what each refreshes (who-pays spec §5, §9). */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'

import { FUND_A } from '../../components/camperships/money/fundsFixtures'
import {
  useAidArchiveFund,
  useAidCreateFund,
  useAidRestoreFund,
  useAidSaveFund,
  useAidSaveFundTerms,
} from './useAidFundWrites'

vi.mock('../../lib/pocketbase', () => ({
  pb: { authStore: { token: 'test-jwt', clear: vi.fn() } },
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ isLoading: false, user: { id: 'u1' } }),
}))

let client: QueryClient
let fetchSpy: MockInstance<typeof fetch>

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

beforeEach(() => {
  client = new QueryClient()
  fetchSpy = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(() =>
      Promise.resolve(new Response(JSON.stringify(FUND_A), { status: 200 }))
    )
})
afterEach(() => fetchSpy.mockRestore())

const call = (n: number) => {
  const [url, options] = fetchSpy.mock.calls[n] as [string, RequestInit]
  return {
    url,
    method: options.method,
    body: JSON.parse(options.body as string) as unknown,
    auth: new Headers(options.headers).get('Authorization'),
  }
}

/** The season, the Ledger, the register, Today, the reports, and Money › Funders' own reads. */
const REFRESHED = [
  'remaining',
  'budget',
  'grid',
  'ledger',
  'grants',
  'today',
  'reports',
  'sources',
  'funds',
  'grantors',
]

async function runs<V>(hook: () => { mutateAsync: (v: V) => Promise<unknown> }, vars: V) {
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  const { result } = renderHook(hook, { wrapper })
  await act(async () => {
    await result.current.mutateAsync(vars)
  })
  for (const key of REFRESHED) {
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['financial-aid', key] })
  }
}

describe("Money › Funders' fund writes", () => {
  it('creates a fund with its side and first terms', async () => {
    const body = {
      name: 'Community Fund F',
      side: 'outside' as const,
      year: 2027,
      terms: { reporting_group: 'pool_a', incentive: false, pays_last: false },
    }
    await runs(() => useAidCreateFund(), { body })
    expect(call(0)).toEqual({
      url: '/api/financial-aid/funds',
      method: 'POST',
      body,
      auth: 'Bearer test-jwt',
    })
  })

  it('saves a fund’s name and notes, for every season', async () => {
    const body = { name: 'Community Fund A', notes: 'Applies through the camp' }
    await runs(() => useAidSaveFund(), { key: FUND_A.key, body })
    expect(call(0)).toEqual({
      url: '/api/financial-aid/funds/community_fund_a',
      method: 'PUT',
      body,
      auth: 'Bearer test-jwt',
    })
  })

  it('saves only the changed terms, for the season shown', async () => {
    const body = { incentive: true, note: 'New grant rules' }
    await runs(() => useAidSaveFundTerms(), { key: FUND_A.key, year: 2027, body })
    expect(call(0)).toEqual({
      url: '/api/financial-aid/funds/community_fund_a/terms/2027',
      method: 'PUT',
      body,
      auth: 'Bearer test-jwt',
    })
  })

  it('archives and restores a fund, each with an optional note', async () => {
    await runs(() => useAidArchiveFund(), { key: FUND_A.key, body: { note: 'Ended' } })
    expect(call(0)).toMatchObject({
      url: '/api/financial-aid/funds/community_fund_a/archive',
      method: 'POST',
      body: { note: 'Ended' },
    })
    await runs(() => useAidRestoreFund(), { key: FUND_A.key, body: {} })
    expect(call(1)).toMatchObject({
      url: '/api/financial-aid/funds/community_fund_a/restore',
      method: 'POST',
      body: {},
    })
  })
})
