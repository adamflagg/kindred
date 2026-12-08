/** Money › Funders' who-pays write: the wire, and what it refreshes (who-pays spec §5: every reader, next load). */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'

import { LINE_B } from '../../components/camperships/money/fundsFixtures'
import { useAidSetPayer } from './useWhoPaysWrites'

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
      Promise.resolve(new Response(JSON.stringify(LINE_B), { status: 200 }))
    )
})
afterEach(() => fetchSpy.mockRestore())

/**
 * The season (Remaining, Rounds & budget, the grid), the Ledger, the register (grants), Today, the reports, and
 * Money › Funders' own reads (sources, funds, the grantor directory).
 */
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
  'jump-index',
]

describe("Money › Funders' who-pays write", () => {
  it('PUTs the payer and the note, and refreshes every reader of who pays', async () => {
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const { result } = renderHook(() => useAidSetPayer(), { wrapper })
    const body = { payer: 'community_fund_b', note: 'Their grant letter' }
    let out: unknown
    await act(async () => {
      out = await result.current.mutateAsync({ sourceId: LINE_B.id, body })
    })
    const [url, options] = fetchSpy.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(`/api/financial-aid/sources/${LINE_B.id}/payer`)
    expect(options.method).toBe('PUT')
    expect(JSON.parse(options.body as string)).toEqual(body)
    expect(new Headers(options.headers).get('Authorization')).toBe('Bearer test-jwt')
    expect(out).toEqual(LINE_B)
    for (const key of REFRESHED) {
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['financial-aid', key] })
    }
  })

  it("keeps a refusal's words (422 detail, 403) and still refreshes, since the data may have moved", async () => {
    fetchSpy.mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ detail: 'That fund is archived' }), { status: 422 })
      )
    )
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const { result } = renderHook(() => useAidSetPayer(), { wrapper })
    let caught: unknown
    await act(async () => {
      try {
        await result.current.mutateAsync({ sourceId: LINE_B.id, body: { payer: 'gone' } })
      } catch (error) {
        caught = error
      }
    })
    expect(caught).toMatchObject({ status: 422, message: expect.stringContaining('archived') })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['financial-aid', 'sources'] })
  })
})
